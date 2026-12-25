'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {run} = require('../../pipelines/localization/localize-events.js');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-event-translations-'));
  const write = (name, value) => { const p = path.join(root, 'data', name); fs.mkdirSync(path.dirname(p), {recursive:true}); fs.writeFileSync(p, JSON.stringify(value)); };
  try {
    for (const dir of ['src/shared/tool-data', 'data/sources/characters', 'data/sources/horses', 'data/generated']) fs.mkdirSync(path.join(root, dir), {recursive:true});
    fs.copyFileSync(path.join(__dirname, '../../src/shared/tool-data/translation-glossary.json'), path.join(root, 'src/shared/tool-data/translation-glossary.json'));
    fs.mkdirSync(path.join(root, 'data'), {recursive:true});
    fs.writeFileSync(path.join(root, 'data/sources/characters/character-index-data.js'),
      'window.CHAR_INDEX = [{"id":"blast","ja":"ブラストワンピース","zh":"防爆装束"},{"id":"kita","ja":"キタサンブラック","zh":"北部玄驹"}];');
    write('sources/events/overrides.json', {character_aliases:{'ブラスト':'blast','キタサン':'kita'}});
    write('sources/anime/works.json', {works:[]});
    write('sources/music/albums.json', []);
    write('generated/voice-actor-profiles.json', {voice_actors:[]});
    write('generated/events-catalog.json', {series:[], events:[
      {id:'reviewed', title_ja:'番組の紹介', summary_ja:'紹介です'},
      {id:'source', title:'中文标题', summary:'保留人工说明和备注。'},
      {id:'roster', cast_status:'character_only', character_ids:['blast','kita'], title:'【游戏】ブラスト、キタサン'},
      {id:'cached', title_ja:'過去の番組', summary_ja:'説明です'},
      {id:'changed', title:'已改原文', summary_ja:'変更された新しい説明'},
      {id:'deferred', title:'更新标题', summary_ja:'新しい紹介文'},
    ]});
    write('sources/events/localizations.json', {records:{reviewed:{title_ja:'番組の紹介', title_zh:'人工标题', summary_ja:'紹介です', summary_zh:'人工介绍', translator:'assistant'}, changed:{summary_ja:'古い説明', summary_zh:'原人工修订说明', summary_translator:'assistant'}}});
    write('auto_update/event_localizations.json', {records:{
      cached:{title_ja:'過去の番組', title_zh:'已有标题', title_translator:'baidu', summary_ja:'説明です', summary_zh:'已有介绍', summary_translator:'baidu'},
      changed:{summary_ja:'変更された新しい説明', summary_zh:'缓存机器改写', summary_translator:'baidu'},
      deferred:{summary_ja:'以前の紹介文', summary_zh:'之前的介绍', summary_translator:'baidu'},
    }});
    const first = await run(root, {noApi:true, rebuild:false});
    assert.equal(first.pending, 2);
    assert.equal(first.deferredOwner, 2);
    const records = JSON.parse(fs.readFileSync(path.join(root, 'data/auto_update/event_localizations.json'))).records;
    assert.equal(records.reviewed.title_zh, '人工标题');
    assert.equal(records.reviewed.summary_translator, 'assistant');
    assert.equal(records.source.summary_zh, '保留人工说明和备注。');
    assert.equal(records.source.summary_translator, 'source');
    assert.equal(records.roster.title_zh, '【游戏】防爆装束、北部玄驹');
    assert.equal(records.roster.title_ja, '【游戏】ブラスト、キタサン');
    assert.equal(records.cached.title_translator, 'baidu');
    assert.equal(records.changed.summary_zh, '原人工修订说明', 'a machine cache cannot replace the reviewed archive after source changes');
    assert.equal(records.changed.summary_ja, '古い説明', 'the retained translation stays bound to its original source');
    assert.equal(records.deferred.summary_ja, '以前の紹介文');
    assert.equal(records.deferred.summary_zh, '之前的介绍', 'a deferred translation keeps the previous source and copy');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data/sources/events/localizations.json'))).records.changed.summary_zh, '原人工修订说明');
    assert.equal((await run(root, {noApi:true, rebuild:false})).changed, 0);
    console.log('Event translation provenance, reviewed copy and offline cache replay passed.');
  } finally { fs.rmSync(root, {recursive:true, force:true}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
