'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { kinds, visual } = require('../../web/frontend/identify/rules.js');
const { buildVisual, compareVisual, visualOptions } = require('./identify-visual');
const { buildQuestions, getVoice, hasLines } = require('./identify-questions');
const { fail, assetPath } = require('./battle-store');

const prefix = '/api/battle/identify/';
const root = process.env.UMA_IDENTIFY_HD_DIR || path.join(
  process.env.UMA_CHARACTER_ASSETS_DIR || '/var/www/umamusume/shared/character_assets', 'identify-hd-v2');
const anonymous = ({ ja, zh }) => ({ ja, zh });
const lineId = i => 'line-' + i;

function createProvider({ store, serveAsset, release, now = Date.now }) {
  // Issue separate unpredictable review URLs only for disclosed media. A
  // guessed character ID must never act as a clue or voice lookup endpoint.
  const reviews = new Map();
  function routed(url) {
    if (!url) return url;
    const [base, query] = url.split('?');
    const params = new URLSearchParams(query);
    params.delete('battle_release');
    return base + '?' + params;
  }
  function remember(data) {
    if (!data?.ticket) return;
    const allowed = [data.full, data.image, ...(data.alternatives || []).map(a=>a.asset),
      ...(data.lines || []).map(line=>line.voiceUrl)].filter(Boolean).map(routed);
    const current = reviews.get(data.ticket);
    if (current) for (const url of current.allowed) if (!allowed.includes(url)) allowed.push(url);
    reviews.set(data.ticket, {allowed, expires:now()+7200000});
    if (reviews.size > 12000) reviews.delete(reviews.keys().next().value);
  }
  function sweep() {
    for (const [key, record] of reviews) if (record.expires < now()) reviews.delete(key);
  }
  const roster = store.identificationRoster();
  const names = new Map(roster.map(row => [row.id, row.zh || row.ja || row.id]));
  const character = id => ({ id, label: names.get(id) });
  const summaries = {};
  for (const type of Object.keys(kinds)) {
    const eligible = roster.filter(({id}) => visual.includes(type) ? compareVisual(type, id) :
      ['match', 'quote', 'reverse'].includes(type) ? hasLines(id) : true);
    const answers = eligible.map(row => character(row.id));
    summaries['identify-' + type] = { recordings:answers.length, count:answers.length, answers }; // Same pool contract.
  }

  function pool(config) {
    const summary = summaries[config.mode];
    if (!summary) fail(400, 'invalid_config');
    return summary.answers;
  }

  function question(config, item) {
    const { type, answer, visual:picture, lines, target, profile, clues } = item;
    const reverse = type === 'reverse';
    const blind = config.answerMode === 'blind';
    const options = reverse ? lines.map((line, i) => ({ id:lineId(i), label:line.zh || line.ja, ja:line.ja })) :
      item.choices.map(character);
    const source = { identify:true, asset:picture?.asset || null, id:answer, look:item.reveal?.costumeId, part:type };
    const clue = { type, kind:picture?.kind || 'text' };
    if (picture?.colors) clue.colors = picture.colors;
    if (profile) clue.profile = profile;
    if (clues?.length) clue.clues = clues;
    if (reverse) {
      clue.target = target;
      if (blind) {
        clue.bank = options.map(({id, label, ja}) => ({id, zh:label, ja}));
        clue.prompt = '搜索她说过的那句话';
      }
    } else if (lines?.length) clue.lines = lines.map(anonymous);
    const correct = reverse ? options[item.correctIndex] : character(answer);
    return {
      id:randomUUID(), work:answer, picked:[{ ...correct, source }], correct:[correct],
      options:blind ? [] : options, stageCandidates:blind || reverse ? [] : item.choices,
      startSec:0, durationSec:config.timeLimit, playToEnd:!config.timeLimit, clue, item,
    };
  }

  // The shared solo and room engines own the round, score, clocks, and resume state.
  // Persist the shuffle seed and cursor, keeping the unanswered deck server-side.
  function deck(config, saved) {
    if (pool(config).length < 4) fail(409, 'pool_too_small');
    const type = config.mode.slice('identify-'.length);
    const build = visual.includes(type) ? buildVisual : buildQuestions;
    const count = config.play === 'challenge' ? Math.min(50, pool(config).length) : config.count || 10;
    let { seed = randomUUID(), index = 0 } = saved || {};
    const batch = () => build({ type, count, seed, blind:config.answerMode === 'blind' });
    let items = batch();
    function draw(excluded = []) {
      for (let attempt = 0; attempt < 8; attempt++) {
        if (index >= items.length) {
          seed = randomUUID();
          index = 0;
          items = batch();
        }
        const item = items[index++];
        if (item && !excluded.includes(item.answer)) return question(config, item);
      }
      fail(409, 'pool_too_small');
    }
    draw.snapshot = () => ({ seed, index });
    return draw;
  }

  function detail(mode, q, answers = []) {
    const { type, reveal, answer, choiceLooks, lines, correctIndex } = q.item;
    const { bank, ...clue } = q.clue;
    const ticket = q.reviewTicket ??= randomUUID();
    const url = (endpoint, values) => prefix + endpoint + '?' +
      new URLSearchParams({ ticket, ...values, ...(release ? { battle_release:release } : {}) });
    const artUrl = (id, look, part) => url('art', { id, look, part });
    const data = { ...clue, answer, correctIndex, ticket };
    if (q.item.visual) {
      const { costumeId, locator, outfit } = reveal;
      Object.assign(data, { locator, outfit, full:artUrl(answer, costumeId, 'portrait') });
      if (type !== 'colors') data.image = artUrl(answer, costumeId, type);
      const id = answers[0];
      const look = id && id !== answer && compareVisual(type, id, choiceLooks?.[id]);
      if (look) data.alternatives = [{ id, outfit:look.outfit, colors:look.colors,
        asset:look.asset ? artUrl(id, look.costumeId, type) : undefined }];
    } else {
      if (type === 'history') Object.assign(data, reveal);
      if (type === 'profile') data.profiles = reveal.profiles;
      if (lines?.length) {
        const visible = lines.map((_, i)=>i).filter(i => !bank || i === correctIndex || answers.includes(lineId(i)));
        data.lines = visible.map(i => {
          const {ja, zh, characterId, voiceId} = lines[i];
          return { id:lineId(i), ja, zh, characterId, voiceUrl:url('voice', {voice:voiceId}) };
        });
      }
    }
    remember(data);
    return data;
  }

  function media(req, res, source, grant) {
    const { id, look, part } = source;
    if (!names.has(id) || !visualOptions(id).outfits.some(row => row.id === look) ||
        !(part === 'portrait' || (visual.includes(part) && compareVisual(part, id, look)?.asset)))
      fail(404, 'media_unavailable');
    const file = path.join(root, id, look, part+'.webp');
    const stat = fs.statSync(file, {throwIfNoEntry:false});
    if (!stat?.isFile()) fail(404, 'media_unavailable');
    return serveAsset(req, res, {file, size:stat.size, type:'image/webp'}, grant?.onFirstByte,
      grant ? {} : { cacheControl:'private, max-age=3600' });
  }

  function handle(req, res, endpoint, params) {
    if (!['GET','HEAD'].includes(req.method)) fail(405,'method_not_allowed');
    const review = reviews.get(params.get('ticket'));
    const request = new URLSearchParams(params);
    request.delete('battle_release');
    if (!review || review.expires < now() || !review.allowed.includes(prefix+endpoint+'?'+request))
      fail(404, 'media_unavailable');
    if (endpoint === 'art') return media(req, res, {
      id:params.get('id'), look:params.get('look'), part:params.get('part'),
    });
    if (endpoint === 'voice') {
      const file = getVoice(params.get('voice'));
      if (file) return serveAsset(req, res, assetPath(store.assetsDir, file));
    }
    fail(404, 'media_unavailable');
  }

  return { pool, pools:() => summaries, deck, detail, media, handle, remember, sweep,
    validAnswer:({clue}, id) => (clue.bank || summaries['identify-' + clue.type]?.answers || []).some(row => row.id === id) };
}

module.exports = { createProvider };
