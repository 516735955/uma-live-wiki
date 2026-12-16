'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const { imageStore } = require('../../src/server/news-images.js');
const { TranslationCache } = require('../../src/server/translation-cache.js');
const { translationFactsMatch } = require('../../src/server/translation-facts.js');
const { AnimeStore } = require('../../src/server/anime-store.js');

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-recovery-'));
  const get = https.get, now = Date.now;
  const interfaceMedia = path.join(__dirname, '../../media/interface/backgrounds');
  let clock = now(), offline = false, bytes = fs.readFileSync(path.join(interfaceMedia, 'news-card-default.webp')), failedRequests = 0;
  async function until(check) {
    const deadline = now() + 15000;
    while (!(await check())) {
      if (now() >= deadline) throw new Error('cache recovery did not complete within 15 seconds');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  Date.now = () => clock;
  https.get = (url, options, callback) => {
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = error => { request.emit('error', error); request.emit('close'); };
    setImmediate(() => {
      if (offline) { failedRequests++; return request.destroy(new Error('offline')); }
      const response = new EventEmitter();
      response.resume = () => {};
      response.statusCode = url.pathname.endsWith('/maxresdefault.jpg') ? 404 : 200;
      response.headers = {'content-type':'image/webp'};
      callback(response); response.emit('data', bytes); response.emit('end'); request.emit('close');
    });
    return request;
  };
  try {
    const load = imageStore(path.join(directory, 'images'));
    const url = 'https://prd-info-umamusume.akamaized.net/announce/1/Header/test.webp';
    const first = await load(url);
    const firstIdentity = first.identity;
    assert.strictEqual((await load(url)).identity, first.identity, 'cold and warm source identities are identical');
    const file = path.join(directory, 'images', fs.readdirSync(path.join(directory, 'images'))[0]);
    fs.utimesSync(file, new Date(0), new Date(0));
    clock += 61000;
    offline = true;
    assert.strictEqual((await load(url)).identity, firstIdentity, 'stale preview survives source failure');
    await until(() => failedRequests === 1);
    clock += 61000; offline = false; bytes = fs.readFileSync(path.join(interfaceMedia, 'bg-blue.webp'));
    await load(url);
    // Let the background writer replace the file before opening another
    // preview handle; repeated readers can prevent rename on Windows.
    await until(async () => (await fs.promises.stat(file)).size === bytes.length);
    assert.notStrictEqual((await load(url)).identity, firstIdentity, 'source recovery replaces actual cache content');
    const lazy = await load(url, {deferBytes:true});
    assert.strictEqual(lazy.bytes, undefined, 'preview lookup does not read the original bytes');
    assert.notStrictEqual((await lazy.read()).length, 0);
    const held = await load(url, {deferBytes:true});
    fs.unlinkSync(file);
    assert.notStrictEqual((await held.read()).length, 0, 'queued preview readers survive cache eviction');
    const thumbnails = imageStore(path.join(directory, 'thumbnails'), {validateUrl:require('../../src/shared/media-url.js').remoteImage});
    assert.notStrictEqual((await thumbnails('https://i.ytimg.com/vi/example/maxresdefault.jpg')).bytes.length, 0, 'a video without max-resolution artwork uses its available standard thumbnail');

    const cacheFile = path.join(directory, 'translations.json');
    fs.writeFileSync(cacheFile, '{"accepted":"译文"}');
    const translations = new TranslationCache(cacheFile);
    fs.writeFileSync(cacheFile, '{broken');
    fs.utimesSync(cacheFile, new Date(clock), new Date(clock));
    assert.strictEqual(translations.get('accepted'), '译文');
    await translations.set('recovered', '恢复');
    assert.strictEqual(JSON.parse(fs.readFileSync(cacheFile)).accepted, '译文');

    assert(!translationFactsMatch('1.5倍', '15倍'));
    assert(!translationFactsMatch('-12', '12'));
    assert(translationFactsMatch('2026-10-18', '2026年10月18日'));
    assert(!translationFactsMatch('12元，3人', '1元，23人'));
    assert(translationFactsMatch('9/28 17:50', '9/2817：50'));
    const animeFile = path.join(directory, 'generated/anime-catalog.json');
    const valid = {build_id:'one',works:[],units:[],people:[],staff:[],relations:[],watch_resources:[]};
    fs.mkdirSync(path.dirname(animeFile), { recursive: true });
    fs.writeFileSync(animeFile, JSON.stringify(valid));
    const anime = new AnimeStore(directory);
    await anime.load();
    fs.writeFileSync(animeFile, '{bad');
    assert.strictEqual((await anime.load()).build_id, 'one');
    fs.writeFileSync(animeFile, JSON.stringify({...valid,build_id:'recovered'}));
    assert.strictEqual((await anime.load()).build_id, 'recovered');
  } finally {
    https.get = get; Date.now = now;
    fs.rmSync(directory, {recursive:true,force:true});
  }
  console.log('resource timeouts, stale-cache recovery and snapshot recovery passed');
}
main().catch(error => {console.error(error);process.exitCode=1;});
