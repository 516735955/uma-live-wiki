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
  function remember(data, accountId) {
    if (!data?.ticket) return;
    const allowed = [data.full, data.image, ...(data.alternatives || []).map(a=>a.asset),
      ...(data.lines || []).map(line=>line.voiceUrl),
      ...(data.outfits || []).map(look=>look.full)].filter(Boolean).map(routed);
    if (!allowed.length) return;
    const current = reviews.get(data.ticket);
    if (current) for (const url of current.allowed) if (!allowed.includes(url)) allowed.push(url);
    reviews.set(data.ticket, {allowed, accountId, expires:now()+7200000});
    if (reviews.size > 12000) reviews.delete(reviews.keys().next().value);
  }
  function sweep() {
    for (const [key, record] of reviews) if (record.expires < now()) reviews.delete(key);
  }
  const roster = store.identificationRoster();
  const names = new Map(roster.map(row => [row.id, row.zh || row.ja || row.id]));
  const character = id => ({ id, label: names.get(id) });
  const summaries = {};
  const playable = new Map();
  for (const type of Object.keys(kinds)) {
    const eligible = roster.filter(({id}) => visual.includes(type) ? compareVisual(type, id) :
      ['match', 'quote', 'reverse'].includes(type) ? hasLines(id) : true);
    const answers = eligible.map(row => character(row.id));
    playable.set(type, new Set(answers.map(row => row.id)));
    summaries['identify-' + type] = { recordings:answers.length, count:answers.length, answers }; // Same pool contract.
  }

  function validAnswer(question, id) {
    const { type, bank } = question.clue;
    return type === 'reverse' ? (bank || question.options).some(row => row.id === id) : playable.get(type)?.has(id) === true;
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
    const source = { identify:true, asset:picture?.asset || null, look:item.reveal?.costumeId, part:type };
    const clue = { type, kind:picture?.kind || 'text' };
    if (picture?.colors) clue.colors = picture.colors;
    if (profile) clue.profile = profile;
    if (type === 'history') Object.assign(clue, {
      clues:clues.slice(0, 1), clueCount:clues.length, stepMs:config.timeLimit * 1000 / clues.length,
    });
    if (reverse) {
      clue.target = target;
      if (blind) {
        clue.bank = options.map(({id, label, ja}) => ({id, zh:label, ja}));
        clue.prompt = '搜索她说过的那句话';
      }
    } else if (lines?.length) clue.lines = lines.map(anonymous);
    const correct = type === 'match' ? answer.map(character) : [reverse ? options[item.correctIndex] : character(answer)];
    return {
      id:randomUUID(), work:type === 'match' ? answer.join(',') : answer, correct,
      picked:correct.map(row => ({ ...row, source:{ ...source, id:reverse ? answer : row.id } })),
      ...(type === 'match' ? { orderedMatch:true } : {}),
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
        if (item && !excluded.includes(type === 'match' ? item.answer.join(',') : item.answer)) return question(config, item);
      }
      fail(409, 'pool_too_small');
    }
    draw.snapshot = () => ({ seed, index });
    return draw;
  }

  const url = (ticket, endpoint, values) => prefix + endpoint + '?' +
    new URLSearchParams({ ticket, ...values, ...(release ? { battle_release:release } : {}) });
  const art = (ticket, id, look, part) => url(ticket, 'art', { id, look, part });

  function detail(mode, q, answers = []) {
    const { type, reveal, answer, choiceLooks, lines, correctIndex } = q.item;
    const { bank, ...clue } = q.clue;
    const ticket = q.reviewTicket ??= randomUUID();
    const data = { ...clue, answer, correctIndex, ticket };
    if (q.item.visual) {
      const { costumeId, locator, outfit } = reveal;
      Object.assign(data, { locator, costumeId, outfit, full:art(ticket, answer, costumeId, 'portrait') });
      if (type !== 'colors') data.image = art(ticket, answer, costumeId, type);
      const id = answers[0];
      const look = id && id !== answer && compareVisual(type, id, choiceLooks?.[id]);
      if (look) data.alternatives = [{ id, outfit:look.outfit, colors:look.colors,
        asset:look.asset ? art(ticket, id, look.costumeId, type) : undefined }];
    } else {
      if (type === 'history') Object.assign(data, reveal, { clues:q.item.clues });
      if (type === 'match' && Array.isArray(answer)) data.pairResults = answer.map((id, i) => id === answers[i]);
      if (type === 'profile') data.profiles = reveal.profiles;
      if (lines?.length) {
        const visible = lines.map((_, i)=>i).filter(i => !bank || i === correctIndex || answers.includes(lineId(i)));
        data.lines = visible.map(i => {
          const {ja, zh, characterId, voiceId} = lines[i];
          return { id:lineId(i), ja, zh, characterId, voiceUrl:url(ticket, 'voice', {voice:voiceId}) };
        });
      }
    }
    remember(data);
    return data;
  }

  const examples = new Map();
  function example({ type, character:id }, owner) {
    if (!visual.includes(type)) fail(400, 'invalid_config');
    let look;
    const personal = id != null;
    if (personal) {
      if (!owner.accountId) fail(401, 'account_required');
      if (!names.has(id)) fail(400, 'invalid_character');
      const found = store.discoveries(owner.accountId)[id];
      if (!found?.parts?.includes(type)) fail(403, 'part_locked');
      for (const key of [found.lastByPart?.[type], ...(found.outfits || [])]) {
        if (key && (look = compareVisual(type, id, key))) break;
      }
    } else {
      if (!examples.has(type)) examples.set(type, buildVisual({type, seed:'club', count:1})[0]);
      const sample = examples.get(type);
      if (!sample) fail(404, 'image_unavailable');
      id = sample.answer;
      look = compareVisual(type, id, sample.reveal.costumeId);
    }
    if (!look) fail(404, 'image_unavailable');
    const ticket = randomUUID();
    const { costumeId, outfit, box, colors, samples } = look;
    const locator = box ? { box } : { colors, samples };
    const data = { id, type, costumeId, outfit, ...locator, locator,
      full:art(ticket, id, costumeId, 'portrait'),
      image:look.asset ? art(ticket, id, costumeId, type) : undefined };
    remember({ ticket, ...data }, personal ? owner.accountId : undefined);
    return data;
  }

  function album({ character:id }, owner) {
    if (!names.has(id)) fail(400, 'invalid_character');
    const { parts, outfits } = visualOptions(id);
    const found = owner.accountId ? store.discoveries(owner.accountId)[id] : null;
    const ticket = randomUUID();
    const data = { id, parts, unlockedParts:parts.filter(part => found?.parts?.includes(part)),
      outfits:outfits.map(({ id:look, name }) => {
        const unlocked = Boolean(found?.outfits?.includes(look));
        return { id:look, name, unlocked, ...(unlocked ? { full:art(ticket, id, look, 'portrait') } : {}) };
      }) };
    remember({ ticket, ...data }, owner.accountId);
    return data;
  }

  function media(req, res, source, grant) {
    const { id, look, part } = source;
    if (!names.has(id) || !visualOptions(id).outfits.some(row => row.id === look) ||
        !(part === 'portrait' || (visual.includes(part) && compareVisual(part, id, look)?.asset)))
      fail(404, 'image_unavailable');
    const file = path.join(root, id, look, part+'.webp');
    const stat = fs.statSync(file, {throwIfNoEntry:false});
    if (!stat?.isFile() || !stat.size) fail(404, 'image_unavailable');
    return serveAsset(req, res, {file, size:stat.size, type:'image/webp'}, grant?.onFirstByte,
      { unavailable:'image_unavailable', cacheControl:grant ? undefined : 'private, max-age=3600' });
  }

  function handle(req, res, endpoint, params, owner) {
    if (!['GET','HEAD'].includes(req.method)) fail(405,'method_not_allowed');
    const review = reviews.get(params.get('ticket'));
    const request = new URLSearchParams(params);
    request.delete('battle_release');
    if (!review || review.expires < now() || (review.accountId && owner?.accountId !== review.accountId) ||
        !review.allowed.includes(prefix+endpoint+'?'+request))
      fail(404, 'media_unavailable');
    if (endpoint === 'art') return media(req, res, {
      id:params.get('id'), look:params.get('look'), part:params.get('part'),
    });
    if (endpoint === 'voice') {
      const file = getVoice(params.get('voice'));
      const asset = file && assetPath(store.assetsDir, file);
      if (asset) return serveAsset(req, res, asset, null, { unavailable:'media_unavailable' });
    }
    fail(404, 'media_unavailable');
  }

  return { pool, pools:() => summaries, deck, detail, media, handle, remember, sweep, validAnswer, example, album };
}

module.exports = { createProvider };
