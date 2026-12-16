'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { decodeEntities, escapeText } = require('../shared/html-text.js');

const racingKinds = {
  horses: 'horse', events: 'racing_event', people: 'racing_person',
  farms: 'racing_farm', clubs: 'racing_club', courses: 'racing_course',
};
const racingDirectories = Object.fromEntries(Object.entries(racingKinds).map(([key, kind]) => [kind, key]));
const racingNames = [
  ['name_zh', '中文名', 'zh'], ['name_ja', '日文名', 'ja'], ['name_en', '英文名', 'en'],
  ['description', '简介', 'description', true],
];
const racingLocation = [['country', '国家／地区', 'country'], ['region', '地区', 'region']];
const racingStatus = ['status', '状态', 'status'];

// Each definition names the persisted API key, its editor label, and the base data path.
const fields = {
  character: [
    ['name_zh', '中文名', 'zh'], ['name_ja', '日文名', 'ja'], ['name_en', '英文名', 'en'],
    ['birthday', '生日', 'birth'], ['height', '身高', 'height'], ['weight', '体重', 'weight'],
    ['three_sizes', '三围', 'sankak'], ['profile', '角色简介', 'summary_zh', true],
  ],
  voice: [
    ['name_zh', '中文名', 'identity.zh'], ['name_ja', '日文名', 'identity.ja'],
    ['kana', '假名', 'identity.kana'], ['birthday', '生日', 'profile.birthday'],
    ['birthplace', '出身地', 'profile.birthplace'], ['agency', '事务所', 'profile.agency'],
  ],
  song: [
    ['title', '原曲名', 'title'], ['title_zh', '中文曲名', 'title_zh'],
    ['release_date', '首发日期', 'release_date'],
  ],
  album: [
    ['name', '原专辑名', 'name'], ['name_zh', '中文专辑名', 'name_zh'],
    ['type', '类型', 'type'], ['release_date', '发行日期', 'release'],
    ['catalog_no', '商品编号', 'catalog'], ['company', '发行公司', 'company'],
  ],
  event: [
    ['title', '日文活动标题', 'title_ja'], ['title_zh', '中文活动标题', 'title_zh'],
    ['kind', '活动类别', 'kind'], ['mode', '形式', 'mode'],
    ['date', '活动日期', 'date'], ['end_date', '结束日期', 'end_date'],
    ['doors_time', '开场', 'doors_time'], ['start_time', '开演', 'start_time'],
    ['end_time', '结束', 'end_time'], ['broadcast_date', '播出日期', 'broadcast_date'],
    ['broadcast_time', '播出', 'broadcast_time'], ['published_date', '公开日期', 'published_date'],
    ['published_time', '公开', 'published_time'], ['schedule_note', '安排', 'schedule_note', true],
    ['venue', '地点', 'venue'], ['note', '活动简介', 'summary_zh', true],
    ['status_note', '取消说明', 'status_note', true],
  ],
  anime: [
    ['title', '日文标题', 'title_ja'], ['title_zh', '中文标题', 'title_zh'],
    ['format', '动画类型', 'format'], ['air_date', '首播日期', 'start_date'],
    ['duration', '片长', 'duration'], ['synopsis', '作品简介', 'summary_zh', true],
  ],
  horse: [
    ['name_zh', '中文名', 'zh'], ['name_ja', '日文名', 'ja'], ['name_en', '英文名', 'en'],
    ['sex', '性别', 'sex'], ['birth_year', '出生年份', 'born'], ['birthdate', '出生日期', 'birthdate'],
    ['coat', '毛色', 'colour'], ['country', '产地', 'country'], ['death', '卒', 'death'],
    ['sire', '父系', 'facts.sire'], ['dam', '母系', 'facts.dam'], ['damsire', '外祖父', 'facts.damsire'],
    ['owner', '马主', 'facts.owner'], ['breeder', '生产牧场', 'facts.breeder'], ['farm', '牧场', 'facts.farm'],
    ['trainer', '调教师', 'facts.trainer'], ['stable', '厩舍', 'facts.stable'], ['record', '战绩', 'facts.record'],
    ['earnings', '总赏金', 'facts.earnings'], ['registration', '登记', 'facts.registration'],
    ['facts_country', '资料产地', 'facts.country'],
    ['summary', '简介', 'intro', true], ['career', '竞赛生涯', 'career', true], ['retirement', '退役后的生活', 'retirement', true],
    ['breeding', '繁育记录', 'breeding', true], ['blood', '血统背景', 'blood', true],
  ],
  racing_event: [...racingNames, ...racingLocation],
  racing_person: [...racingNames, ...racingLocation, racingStatus],
  racing_farm: [...racingNames, ...racingLocation, racingStatus],
  racing_club: [...racingNames, ...racingLocation],
  racing_course: [...racingNames, ...racingLocation, racingStatus],
  venue: [
    ['name', '原场馆名', 'localization.name_original'], ['name_zh', '中文场馆名', 'name_zh'],
    ['name_en', '英文名', 'name_en'], ['country', '国家或地区', 'country'], ['prefecture', '城市或都道府县', 'city'],
    ['type', '类型', 'localization.venue_type'], ['description', '简介', 'localization.description_zh', true],
    ['note', '备注', 'localization.notes_zh', true], ['aliases', '别名', 'localization.display_aliases', true],
    ['name_history', '名称沿革', 'localization.name_history_zh', true], ['capacity', '容量', 'localization.capacity_zh', true],
    ['screen_count', '影厅数', 'profile.screen_count'], ['address', '地址', 'profile.address'],
    ['access', '交通', 'localization.access_zh', true], ['parking', '停车', 'localization.parking_zh', true],
    ['phone', '电话', 'profile.phone'],
  ],
  news: [['title_zh', '中文标题', 'title_zh'], ['title', '原文标题', 'title']],
};

const choices = {
  event: { kind: ['concert', 'onsite', 'official_program'], mode: ['onsite', 'online'] },
  anime: { format: ['tv', 'movie', 'short', 'web', 'special', 'unknown'] },
  horse: { sex: ['male', 'female', 'gelding'] },
};
const listFields = {
  horse: ['summary', 'career', 'retirement', 'breeding', 'blood'],
  venue: ['aliases', 'name_history', 'capacity'],
};
const eventTimes = ['doors_time', 'start_time', 'end_time', 'broadcast_date', 'broadcast_time',
  'published_date', 'published_time', 'schedule_note'];
const lines = value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const dayMs = 86_400_000;

const schema = Object.fromEntries(Object.entries(fields).map(([kind, definitions]) => [kind,
  definitions.map(([key, label, , multiline = false]) => {
    const chapter = kind === 'horse' && listFields.horse.includes(key);
    return { key, label, multiline, maxLength: chapter ? 16000 : multiline ? 4000 : 300 };
  })]));

function validatePatch(kind, patch) {
  if (!Object.hasOwn(schema, kind)) return false;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) return false;
  return Object.entries(patch).every(([key, value]) => {
    const field = schema[kind].find(row => row.key === key);
    const options = choices[kind]?.[key];
    return field && (value === null || typeof value === 'string' && value.length <= field.maxLength && !value.includes('\0') &&
      (!options || value === '' || options.includes(value)));
  });
}

function setPath(row, target, value) {
  const [parent, key] = target.split('.');
  if (key) row[parent] = { ...row[parent], [key]: value };
  else row[parent] = value;
}

function shiftAnimeStart(channels, previous, next) {
  const shift = Date.parse(next) - Date.parse(previous);
  return channels.map(channel => {
    const date = channel.date;
    if (!date) return channel;
    const hour = /[ T](\d{1,2}):\d{2}/.exec(channel.display || channel.value || '')?.[1];
    const displayed = Date.parse(date) + Math.floor(Number(hour || 0) / 24) * dayMs;
    if (displayed !== Date.parse(previous)) return channel;
    const shifted = Number.isFinite(shift) ? new Date(Date.parse(date) + shift).toISOString().slice(0, 10) : next;
    return { ...channel, date: shifted,
      ...Object.fromEntries(['display', 'value'].filter(key => typeof channel[key] === 'string')
        .map(key => [key, channel[key].replace(date, () => shifted)])),
    };
  });
}

const horseFacts = {
  sex: ['性别'], birth_year: ['出生年份'], birthdate: ['生日'], coat: ['毛色'],
  country: ['产地'], facts_country: ['产地'], death: ['去世'],
  sire: ['父亲', '父'], dam: ['母亲', '母'], damsire: ['外祖父', '母父'],
  owner: ['马主'], breeder: ['生产者', '生产牧场'], farm: ['牧场'], trainer: ['调教师', '练马师'],
  stable: ['厩舍／训练基地', '厩舍'], record: ['生涯成绩', '战绩'],
  earnings: ['总赏金', '赏金'], registration: ['JRA 登记注销', '登记'],
};
const horseSections = {
  summary: /^简介$/, career: /^竞赛生涯$/, retirement: /^退役/,
  breeding: /^繁育记录$/, blood: /^血统背景$/,
};
const sexLabels = { male: '牡马', female: '牝马', gelding: '阉马' };
const archiveFacts = {
  country: ['国家／地区', '国家', '国籍'], region: ['地区', '活动地区', '所在地'],
  status: ['状态', '经营状态', '历史状态', '场地状态'],
};
const paragraphText = paragraph => typeof paragraph === 'string' ? paragraph : paragraph?.text;
const factValue = (row, labels) => (row.facts || []).find(([label]) => labels.includes(label))?.[1];

function horseDetailChapters(horse, paragraphs) {
  if (!Array.isArray(paragraphs)) return horse;
  const chapters = { intro: [], career: [], retirement: [], breeding: [], blood: [] };
  const subchapters = {
    '出身与血统': 'blood', '出生与育成': 'intro', '幼年与育成': 'intro',
    '晚年': 'retirement', '生前评价与追思': 'retirement', '纪念活动': 'retirement',
    '纪念赛事': 'retirement', '纪念资料': 'retirement', '生涯终点': 'retirement',
    '两岁与三岁赛季': 'career', '四岁赛季': 'career', '五岁赛季': 'career', '资料说明': 'career',
  };
  let section = 'intro';
  for (const part of paragraphs) {
    if (part.title) {
      const match = Object.entries(horseSections).find(([, pattern]) => pattern.test(part.title));
      if (match) section = match[0] === 'summary' ? 'intro' : match[0];
      else if (Object.hasOwn(subchapters, part.title)) section = subchapters[part.title];
    }
    const text = paragraphText(part);
    if (text) chapters[section].push(text);
  }
  const result = { ...horse, ...chapters };
  for (const [field, rows] of Object.entries(chapters)) {
    // An edited chapter can combine several source paragraphs. Only expose parallel
    // translation arrays when their indices refer to the displayed chapter.
    if (Array.isArray(horse[field + '_zh'])) result[field + '_zh'] = rows;
    const previous = horse[field] || [];
    if (previous.length !== rows.length || rows.some((row, i) => row !== previous[i])) {
      delete result[field + '_ja'];
    }
  }
  return result;
}

function updateFact(facts, labels, value, add = true) {
  const index = facts.findIndex(([label]) => labels.includes(label));
  if (index < 0) return value && add ? [...facts, [labels[0], value]] : facts;
  return value ? facts.map((fact, i) => i === index ? [fact[0], value] : fact) : facts.filter((_, i) => i !== index);
}

function sectionRange(paragraphs, key) {
  const index = paragraphs.findIndex(part => horseSections[key].test(part?.title));
  if (index === -1) {
    if (key === 'summary') return [0, paragraphs.length && !paragraphs[0]?.title ? 1 : 0];
    const keys = listFields.horse;
    const later = keys.slice(keys.indexOf(key) + 1);
    const insert = paragraphs.findIndex(part => later.some(field => horseSections[field].test(part?.title)));
    return [insert < 0 ? paragraphs.length : insert, 0];
  }
  const next = paragraphs.findIndex((part, i) => i > index && part?.title);
  return [index, (next === -1 ? paragraphs.length : next) - index];
}

function horseArchiveValue(row, key, value) {
  if (horseSections[key]) {
    const parts = row.paragraphs || [];
    const [start, length] = sectionRange(parts, key);
    return parts.slice(start, start + length).map(paragraphText).filter(Boolean).join('\n') ||
      (key === 'summary' ? row.description : '');
  }
  if (!horseFacts[key]) return value;
  const fact = factValue(row, horseFacts[key]);
  if (key === 'sex') return value || Object.keys(sexLabels).find(sex => sexLabels[sex] === fact);
  if (key === 'birth_year') return value || String(fact || factValue(row, horseFacts.birthdate) || '').match(/\d{4}/)?.[0];
  if (key === 'birthdate') return value || (/^\d{4}(?:\s*年)?$/.test(fact || '') ? '' : fact);
  return fact ?? value;
}

function applyHorseArchive(base, patch) {
  const row = { ...base };
  const has = key => Object.hasOwn(patch, key);
  for (const [key, label, target] of fields.horse) {
    if (!has(key)) continue;
    if (key === 'facts_country' && has('country')) continue;
    if (horseSections[key]) {
      const parts = row.paragraphs || [];
      const [start, length] = sectionRange(parts, key);
      const title = (length && parts[start]?.title) || label;
      row.paragraphs = [...parts.slice(0, start), ...lines(patch[key]).map((text, index) =>
        ({ title: index ? '' : title, text })), ...parts.slice(start + length)];
      if (key === 'summary') row.description = lines(patch[key])[0] || '';
    } else {
      if (!target.startsWith('facts.')) row[target] = patch[key];
      if (horseFacts[key] && !['birth_year', 'birthdate'].includes(key)) {
        const value = key === 'sex' ? sexLabels[patch[key]] : patch[key];
        row.facts = updateFact(row.facts || [], horseFacts[key], value);
        if (key === 'facts_country') row.country = value;
      }
    }
  }
  if (has('birth_year') || has('birthdate')) {
    if (!has('birth_year') && /^\d{4}/.test(row.birthdate)) row.born = row.birthdate.slice(0, 4);
    if (!has('birthdate')) {
      const previous = horseArchiveValue(base, 'birthdate', base.birthdate);
      row.birthdate = /^\d{4}$/.test(row.born) && /^\d{4}/.test(previous) ? previous.replace(/^\d{4}/, row.born) : '';
    }
    row.born ??= horseArchiveValue(base, 'birth_year', base.born) || '';
    row.facts = updateFact(row.facts || [], horseFacts.birthdate, row.birthdate || (row.born && row.born + ' 年'));
    row.facts = updateFact(row.facts, horseFacts.birth_year, row.born, false);
  }
  return row;
}

function racingIntro(row) {
  const profile = Object.values(row.identities || {})[0];
  return paragraphText(row.paragraphs?.[0]) || row.description || paragraphText(profile?.paragraphs?.[0]) || profile?.description;
}

function applyRacingProfile(base, patch, sharedIntro = racingIntro(base)) {
  const row = { ...base };
  for (const [key, , target] of racingNames) {
    if (Object.hasOwn(patch, key)) row[target] = patch[key];
  }
  if (Object.hasOwn(patch, 'description') && Array.isArray(base.paragraphs)) {
    const first = base.paragraphs[0];
    const replacesFirst = paragraphText(first) === sharedIntro;
    const rest = replacesFirst ? base.paragraphs.slice(1) : base.paragraphs;
    const intro = replacesFirst && typeof first === 'object' ? { ...first, text: row.description } : { text: row.description };
    row.paragraphs = row.description ? [intro, ...rest] : rest;
  }
  for (const [key, labels] of Object.entries(archiveFacts)) {
    if (!Object.hasOwn(patch, key)) continue;
    row[key] = patch[key];
    if (base.facts) row.facts = updateFact(row.facts, labels, row[key]);
    if (base.hero_facts) row.hero_facts = updateFact(row.hero_facts, labels, row[key], false);
  }
  if (base.identities) {
    row.identities = Object.fromEntries(Object.entries(base.identities).map(([role, profile]) =>
      [role, applyRacingProfile(profile, patch, sharedIntro)]));
  }
  return row;
}

function applyFields(kind, base, patch) {
  if (!patch) return base;
  if (kind === 'horse' && base.kind === 'horses') return applyHorseArchive(base, patch);
  if (kind !== 'horse' && Object.hasOwn(racingDirectories, kind)) return applyRacingProfile(base, patch);
  const row = { ...base };
  for (const [key, , target] of fields[kind]) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = listFields[kind]?.includes(key) ? lines(patch[key]) : patch[key];
    setPath(row, target, value);
  }
  const has = key => Object.hasOwn(patch, key);
  if (kind === 'album' && (has('name') || has('name_zh'))) {
    const original = patch.name ?? base.name_ja ?? base.name;
    const translated = patch.name_zh ?? base.name_zh ?? (base.name_ja ? base.name : '');
    row.name = translated || original;
    row.name_ja = original;
    row.name_zh = translated;
  }
  if (kind === 'song') {
    if (has('title_zh')) row.title = patch.title_zh || row.title;
    if (base.versions?.length && (has('title') || has('release_date'))) {
      row.versions = base.versions.map(version => ({
        ...version,
        ...(has('title') && version.title === base.title ? { title: patch.title } : {}),
        ...(has('release_date') ? {
          releases: (version.releases || []).map(release => release.release_date === base.release_date
            ? { ...release, release_date: row.release_date } : release),
        } : {}),
      }));
    }
  }
  if (kind === 'event') {
    if (has('title_zh') || has('title') && !base.title_zh) {
      row.title = row.title_zh || row.title_ja || base.title;
      row.display_title = row.title;
    }
    if (has('note')) row.summary = row.summary_zh;
    if (has('date') && !has('end_date') && base.end_date === base.date) row.end_date = row.date;
    if (base.sessions?.length && ['date', 'end_date', 'venue', 'note', 'status_note', ...eventTimes].some(has)) {
      const shared = (session, key) => base.sessions.length === 1 || !session[key] || session[key] === base[key];
      row.sessions = base.sessions.map(session => {
        const next = { ...session };
        for (const key of ['date', 'end_date', 'venue', 'status_note', ...eventTimes]) {
          if ((has(key) || key === 'end_date' && row.end_date !== base.end_date) && shared(session, key)) next[key] = row[key];
        }
        if (has('note') && shared(session, 'summary') && shared(session, 'summary_zh')) {
          next.summary = row.summary;
          next.summary_zh = row.summary_zh;
        }
        return next;
      });
    }
  }
  if (kind === 'venue' && has('name_zh')) row.display_name = row.name_zh;
  if (kind === 'venue' && has('capacity') && !row.localization.capacity_zh.length) setPath(row, 'profile.capacity', '');
  if (kind === 'anime') {
    if (has('duration') && row.id === 'anime-rttt') row.film_duration = row.duration;
    if (has('air_date') && base.start_date && row.dates?.length) {
      row.dates = shiftAnimeStart(row.dates, base.start_date, row.start_date);
    }
  }
  if (kind === 'horse' && has('birth_year') && !has('birthdate')) {
    row.birthdate = /^\d{4}$/.test(row.born) && /^\d{4}-/.test(base.birthdate || '')
      ? base.birthdate.replace(/^\d{4}/, row.born) : '';
  }
  if (kind === 'horse' && has('birthdate') && !has('birth_year') && /^\d{4}-/.test(row.birthdate)) row.born = row.birthdate.slice(0, 4);
  return row;
}

const characterScripts = {
  'sources/characters/character-index-data.js': 'CHAR_INDEX',
  'sources/characters/character-detail-data.js': 'CHAR_DETAIL',
};
const characterDescription = /(<div\b[^>]*class="uma-description"[^>]*>)([\s\S]*?)(<\/div>)/i;
const characterFacts = [
  ['birthday', 'birth', '生日'], ['height', 'height', '身高'],
  ['weight', 'weight', '体重'], ['three_sizes', 'sankak', '三围'],
];
const factCell = label => new RegExp('(<td\\b[^>]*>\\s*' + label + '[：:])([\\s\\S]*?)(</td>)', 'i');
const plainText = html => decodeEntities(html.replace(/<[^>]+>/g, '')).trim();

function renderCharacterDetail(detail, patch) {
  const row = applyFields('character', detail || {}, patch);
  let html = row.html || '';
  if (['name_zh', 'name_ja', 'name_en'].some(key => Object.hasOwn(patch, key))) {
    const names = [row.zh, row.ja, row.en].map((name, index) =>
      name ? '<span lang="' + ['zh-Hans', 'ja', 'en'][index] + '">' + escapeText(name) + '</span>' : '').filter(Boolean).join('<br>');
    const block = /(<div\b[^>]*class="uma-name"[^>]*>)[\s\S]*?(<\/div>)/i;
    const content = '<p>' + names + '</p>';
    html = block.test(html) ? html.replace(block, (_, open, close) => open + content + close)
      : html + '<div class="uma-name">' + content + '</div>';
  }
  const extraFacts = [];
  for (const [key, target, label] of characterFacts) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = escapeText(row[target]) + (key === 'height' && row[target] ? 'cm' : '');
    const cell = factCell(label);
    if (cell.test(html)) html = html.replace(cell, (_, open, previous, close) => open + value + close);
    else if (value) extraFacts.push('<tr><td>' + label + '：' + value + '</td></tr>');
  }
  if (extraFacts.length) html += '<table class="uma-info-table">' + extraFacts.join('') + '</table>';
  if (Object.hasOwn(patch, 'profile')) {
    const content = lines(row.summary_zh).map(line => '<p>' + escapeText(line) + '</p>').join('');
    html = characterDescription.test(html)
      ? html.replace(characterDescription, (_, open, previous, close) => open + content + close)
      : html + '<div class="uma-description">' + content + '</div>';
  }
  return { ...row, html };
}

const empty = { revision: '', rows: [], entities: new Map() };

function createEditorial({ store, dataDir, catalogStore, animeStore, horseStore, racingStore, loadNews }) {
  const snapshot = () => store?.editorialSnapshot() || empty;
  const sources = new Map();
  async function characterSource(file) {
    const location = path.join(dataDir, file);
    const stat = await fs.stat(location);
    const revision = [stat.ino, stat.mtimeMs, stat.size].join(':');
    let source = sources.get(file);
    if (source?.revision !== revision) {
      const text = await fs.readFile(location, 'utf8');
      const data = JSON.parse(text.slice(text.indexOf('=') + 1).trim().replace(/;$/, ''));
      source = { revision, data };
      sources.set(file, source);
    }
    return source;
  }

  async function base(kind, id) {
    if (kind === 'anime') return (await animeStore.load()).works.find(row => row.id === id);
    if (Object.hasOwn(racingDirectories, kind) && racingStore) {
      const result = await racingStore.query(new URLSearchParams({ kind: racingDirectories[kind], id }), { editorial: null });
      if (result?.item || kind !== 'horse') return result?.item;
    }
    if (kind === 'horse') return (await horseStore.detail(id))?.horse;
    if (kind === 'news') return loadNews(id);
    const catalog = await catalogStore.get();
    if (kind === 'voice') return catalog.voicesDoc.voice_actors.find(row => row.id === id);
    if (kind === 'song') return catalog.songsById.get(id);
    if (kind === 'album') return catalog.albumsById.get(id);
    if (kind === 'event') return catalog.eventRows.find(row => row.data.id === id)?.data;
    if (kind === 'venue') return catalog.venueIndex.get(id);
    const index = catalog.charactersById.get(id);
    if (!index) return null;
    const details = (await characterSource('sources/characters/character-detail-data.js')).data;
    const detail = Object.hasOwn(details, id) ? details[id] : null;
    const html = detail?.html || '';
    const description = characterDescription.exec(html)?.[2];
    const profile = description?.split(/<\/p>|<br\s*\/?>/i).map(plainText).filter(Boolean).join('\n');
    const row = { ...index, en: index.en || detail?.en, summary_zh: html ? profile : index.summary_zh };
    for (const [, key, label] of characterFacts) {
      if (!row[key]) {
        const cell = factCell(label).exec(html)?.[2];
        if (cell !== undefined) row[key] = key === 'height' ? plainText(cell).replace(/\s*cm$/i, '') : plainText(cell);
      }
    }
    return row;
  }

  function baseValues(kind, row) {
    return Object.fromEntries(fields[kind].map(([key, , target]) => {
      let value = target.split('.').reduce((obj, part) => obj?.[part], row);
      if (kind === 'horse' && row?.kind === 'horses') value = horseArchiveValue(row, key, value);
      if (kind !== 'horse' && Object.hasOwn(racingDirectories, kind) && row) {
        const profile = Object.values(row.identities || {})[0];
        if (key === 'description') value = racingIntro(row);
        if (archiveFacts[key]) value ||= factValue(row, archiveFacts[key]) || profile?.[key] ||
          (profile && factValue(profile, archiveFacts[key]));
      }
      if (kind === 'venue') {
        if (key === 'name_zh') value = row?.display_name || value || row?.name;
        if (key === 'name' && !value) value = row?.name_ja || row?.name_en || row?.name_raw;
        if (key === 'capacity' && !value?.length && row?.profile?.capacity) {
          const profile = row.profile;
          const prefix = profile.capacity_maximum ? '最多 ' : profile.capacity_approximate ? '约 ' : '';
          const unit = { seats: ' 席', people: ' 人' }[profile.capacity_unit] || '';
          value = prefix + Number(profile.capacity).toLocaleString('zh-CN') + unit;
        }
      }
      if (kind === 'event') {
        const session = row?.sessions?.[0];
        if (key === 'title_zh') value = row?.title || value;
        if (key === 'note') value = session?.summary_zh || session?.summary || value || row?.summary;
        if (key === 'venue' || eventTimes.includes(key) || key === 'status_note') value = session?.[key] || value;
        if (key === 'broadcast_time' && !value) value = session?.broadcast;
      }
      if (kind === 'voice' && key === 'name_zh' && !value) value = row?.identity?.ja;
      if (kind === 'voice' && key === 'name_ja' && !value) value = row?.identity?.zh;
      if (kind === 'anime' && key === 'synopsis' && !value) value = row?.summary_ja;
      if (kind === 'anime' && key === 'duration' && row?.id === 'anime-rttt') value = row.film_duration;
      return [key, Array.isArray(value) ? value.join('\n') : String(value ?? '')];
    }));
  }

  const apply = (kind, row, id = row?.id, state = snapshot()) =>
    row ? applyFields(kind, row, state.entities.get(kind + ':' + id)) : row;

  async function characterScript(file) {
    if (!Object.hasOwn(characterScripts, file)) return null;
    const state = snapshot();
    if (!state.rows.some(row => row.kind === 'character')) return null;
    const source = await characterSource(file);
    if (source.rendered?.revision === state.revision) return source.rendered.body;
    const index = file === 'sources/characters/character-index-data.js';
    const withEdits = index ? source.data.map(row => apply('character', row, row.id, state)) : { ...source.data };
    if (!index) {
      const characters = (await characterSource('sources/characters/character-index-data.js')).data;
      for (const character of characters) {
        const patch = state.entities.get('character:' + character.id);
        if (!patch || !fields.character.some(([key]) => Object.hasOwn(patch, key))) continue;
        const detail = source.data[character.id];
        const row = renderCharacterDetail({ ...character, ...detail }, patch);
        if (!detail?.html && !Object.hasOwn(patch, 'profile') && character.summary_zh) {
          row.html += '<div class="uma-description"><p>' + escapeText(character.summary_zh) + '</p></div>';
        }
        withEdits[character.id] = row;
      }
    }
    const body = 'window.' + characterScripts[file] + ' = ' + JSON.stringify(withEdits).replace(/</g, '\\u003c') + ';';
    source.rendered = { revision: state.revision, body, data: withEdits };
    return body;
  }

  async function characterDetail(id) {
    const file = 'sources/characters/character-detail-data.js';
    const source = await characterSource(file);
    const rows = await characterScript(file) ? source.rendered.data : source.data;
    return { detail: Object.hasOwn(rows, id) ? rows[id] : null };
  }
  return { snapshot, apply, base, baseValues, characterScript, characterDetail };
}

module.exports = { schema, validatePatch, createEditorial, racingKinds, horseDetailChapters };
