'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { createService } = require('../../src/server/server-translation.js');
const { createTerms } = require('../../src/server/translation-terms.js');
const { NewsContent } = require('../../src/server/news-content.js');

function fixtureData() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-translation-data-'));
  fs.mkdirSync(path.join(directory, 'auto_update'), { recursive: true });
  fs.mkdirSync(path.join(directory, 'anime'), { recursive: true });
  for (const name of ['sources/characters/character-index-data.js', 'generated/voice-actor-profiles.json', 'generated/events-catalog.json', 'sources/anime/works.json']) {
    const target = path.join(directory, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '../../data', name), target);
  }
  return directory;
}

function serviceFor(dataDir, cacheValues, onRequest, responseBody = { error_code: '54004' }) {
  class Cache {
    constructor() { this.values = { ...cacheValues }; }
    get(key) { return this.values[key]; }
    findBySuffix(suffix, prefix) {
      return Object.entries(this.values).find(([key]) => key.startsWith(prefix) && key.endsWith(suffix))?.[1] || '';
    }
    async set() {}
    async setMany() {}
  }
  return createService({
    fs, path, crypto, ROOT: path.resolve(__dirname, '../..'), DATA_DIR: dataDir,
    TranslationCache: Cache, NewsContent,
    createTerms, loadTerms: () => [{ ja: '架空名', zh: '名称' }],
    https: { request(url, options, callback) { onRequest(); const request = new EventEmitter(); request.setTimeout = () => request; request.destroy = error => request.emit('error', error); request.end = () => setImmediate(() => { const response = new EventEmitter(); callback(response); response.emit('data', JSON.stringify(responseBody)); response.emit('end'); }); return request; } }
  });
}

async function main() {
  let dataDir;
  const previous = [process.env.BAIDU_APPID, process.env.BAIDU_SECRET];
  process.env.BAIDU_APPID = process.env.BAIDU_SECRET = 'fixture';
  try {
    dataDir = fixtureData();
    let calls = 0;
    const oldTerms = 'terms_previous:架空名新闻';
    const service = serviceFor(dataDir, { [oldTerms]: '名称新闻' }, () => { calls++; });
    await new Promise(resolve => service.translateTitle('架空名新闻', () => resolve(), new AbortController().signal));
    assert.strictEqual(calls, 0, 'a successful translation under an older terms revision is reused');
    const shared = serviceFor(dataDir, { 'fragment:terms_previous:架空名新闻': '名称新闻' }, () => { calls++; });
    await new Promise(resolve => shared.translateTitle('架空名新闻', resolve, new AbortController().signal));
    assert.strictEqual(calls, 0, 'entity copy reuses an already translated news text fragment');

    let successfulCalls = 0;
    const diskRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-translation-restart-'));
    try {
      const actualCache = require('../../src/server/translation-cache.js').TranslationCache;
      let providerError = '';
      const makePersistentService = () => createService({
        fs, path, crypto, ROOT: diskRoot, DATA_DIR: dataDir,
        TranslationCache: actualCache, NewsContent, createTerms, loadTerms: () => [{ ja: '架空名', zh: '名称' }],
        https: { request(url, options, callback) {
          successfulCalls++;
          const request = new EventEmitter();
          request.setTimeout = () => request;
          request.destroy = error => request.emit('error', error);
          request.end = body => setImmediate(() => {
            const response = new EventEmitter();
            callback(response);
            const src = new URLSearchParams(body).get('q');
            response.emit('data', JSON.stringify(providerError ? { error_code: providerError } : { trans_result: [{ src, dst: '新增说明' }] }));
            response.emit('end');
          });
          return request;
        } }
      });
      const first = makePersistentService();
      const get = service => new Promise(resolve => service.translateTitle('新しい説明', resolve, new AbortController().signal));
      assert.strictEqual(await get(first), '新增说明');
      assert.strictEqual(await get(first), '新增说明');
      assert.strictEqual(await get(makePersistentService()), '新增说明');
      assert.strictEqual(successfulCalls, 1, 'a successful provider result survives service recreation and repeated collection');
      assert(fs.existsSync(path.join(diskRoot, 'data/auto_update/trans_cache.json')), 'translation is stored on disk before returning');
      const invalid = service => new Promise(resolve => service.translateTitle('新しい2件', resolve, new AbortController().signal));
      assert.strictEqual(await invalid(first), '新しい2件');
      assert.strictEqual(await invalid(first), '新しい2件');
      assert.strictEqual(await invalid(makePersistentService()), '新しい2件');
      assert.strictEqual(successfulCalls, 2, 'a rejected numeric result is retained for repair without paying again for unchanged text');
      const statusFile = path.join(dataDir, 'auto_update/translation_status.json');
      fs.writeFileSync(statusFile, JSON.stringify({ code: '20003', blocked_until: Date.now() + 3600000 }));
      assert.strictEqual(first.translationAvailable, true);
      providerError = '20003';
      const title = text => new Promise(resolve => first.translateTitle(text, resolve, new AbortController().signal));
      assert.strictEqual(await title('原稿の確認'), '原稿の確認');
      assert.strictEqual(first.translationBlockCode, '');
      providerError = '';
      assert.strictEqual(await title('記事の説明'), '新增说明');
    } finally { fs.rmSync(diskRoot, { recursive: true, force: true }); }

    let quotaCalls = 0;
    const quotaService = serviceFor(dataDir, {}, () => { quotaCalls++; });
    const translate = () => new Promise(resolve => quotaService.translateTitle('新しいタイトル', resolve, new AbortController().signal));
    await translate();
    const status = JSON.parse(fs.readFileSync(path.join(dataDir, 'auto_update/translation_status.json'), 'utf8'));
    assert.strictEqual(status.code, '54004');
    assert.strictEqual(status.blocked_until, null);
    assert.strictEqual(quotaService.translationAvailable, false);
    await translate();
    assert.strictEqual(quotaCalls, 1, 'quota exhaustion does not probe Baidu again in the same process');
    const restarted = serviceFor(dataDir, {}, () => { quotaCalls++; });
    await new Promise(resolve => restarted.translateTitle('新しい別のタイトル', resolve, new AbortController().signal));
    assert.strictEqual(quotaCalls, 1, 'quota exhaustion also survives process recreation');
    fs.unlinkSync(path.join(dataDir, 'auto_update/translation_status.json'));
    assert.strictEqual(restarted.translationAvailable, true, 'an explicit balance-restored action resumes the existing service');
    await new Promise(resolve => restarted.translateTitle('新しい別のタイトル', resolve, new AbortController().signal));
    assert.strictEqual(quotaCalls, 2, 'resume makes one real attempt and persists a new quota failure if necessary');
    const statusPath = path.join(dataDir, 'auto_update/translation_status.json');
    assert.strictEqual(await restarted.probeTranslation(), false);
    assert.strictEqual(quotaCalls, 2);
    fs.writeFileSync(statusPath, JSON.stringify({ code: '54004', blocked_until: null }));
    const retrying = serviceFor(dataDir, {}, () => quotaCalls++);
    await Promise.all([retrying.probeTranslation(), retrying.probeTranslation()]);
    assert.strictEqual(quotaCalls, 3);
    assert.strictEqual(retrying.translationAvailable, false);
    assert.ok(JSON.parse(fs.readFileSync(statusPath)).retry_at > Date.now());
    const recovered = serviceFor(dataDir, {}, () => quotaCalls++, { trans_result: [{ dst: '公告' }] });
    assert.strictEqual(await recovered.probeTranslation(), false);
    fs.writeFileSync(statusPath, JSON.stringify({ code: '54004', retry_at: 1 }));
    assert.strictEqual(await recovered.probeTranslation(), true);
    assert.strictEqual(quotaCalls, 4);
    assert.strictEqual(restarted.translationAvailable, true);
    console.log('translation cache version reuse and persistent 54004 blocking passed');
  } finally {
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
    for (const [index, name] of ['BAIDU_APPID', 'BAIDU_SECRET'].entries()) {
      if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index];
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
