'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { artworkTitle } = require('./gallery-art.js');
const releases = require('./gallery-releases.json');
const chocolates = require('./gallery-chocolates.json');
const storyDates = require('./gallery-story-dates.json');
const supportTitles = require('./gallery-support.json');

const gameVisuals = {
  'Beyond Dreams': '超越梦想', 'Design Your Island': '设计你的岛屿', 'Gourmet Festival': '丰食祭',
  'Grand Live': '盛大演唱会', 'Grand Masters': '大师杯', 'Yukoma Onsen': '汤驹温泉乡',
  "Project L'Arc": '凯旋门计划', 'Engage! Mecha Umamusume!': '出动！机械赛马娘',
  'Tracen Ramen': '特雷森拉面', Trackblazer: '巅峰杯', 'Twinkle Legends': '闪耀传说',
  'U.A.F. Ready Go!': '运动祭', 'Umashiki Shuntaisai': '春日大祭', 'Unity Cup': '青春杯', 'URA Finale': '最终决赛',
};
const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const specialNames = {
  yayoiakikawa: '秋川弥生', aoikiryuin: '桐生院葵', meisatake: '佐岳芽衣',
  rikokashimoto: '樫本理子', teamsiriusgroup: '天狼星队', biwahiyahide: '琵琶晨光',
};

function namesIndex() {
  const names = new Map(Object.entries(specialNames));
  try {
    const text = fs.readFileSync(path.join(__dirname, '../../data/sources/characters/character-index-data.js'), 'utf8');
    for (const item of JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1))) {
      for (const key of [item.en, item.id]) if (key && item.zh) names.set(normalize(key), item.zh);
    }
  } catch (error) {
    console.warn('[gallery] character names unavailable', error.code || error.name);
  }
  return names;
}

function episodeDates() {
  const dates = new Map();
  // Only artworks actually aired as part of the episode inherit its first broadcast date.
  const series = require('../../data/sources/anime/units.json').series;
  for (const work of series) {
    if (!/^anime-(?:s\d|rttt)$/.test(work.work_id)) continue;
    for (const block of work.date_blocks) {
      for (let i = block.from; i <= block.to; i++) {
        const offset = i - block.from;
        const release = block.dates?.[offset] || (block.start && block.interval_days
          ? new Date(Date.parse(block.start) + offset * block.interval_days * 86400000).toISOString().slice(0, 10) : '');
        if (release) dates.set(work.work_id + '/' + i, release);
      }
    }
  }
  return dates;
}

function artDate(row, episodes) {
  const caption = row.caption || '';
  if (row.category === 'story') return storyDates[caption.replace(/^Story Still\s*-\s*/i, '')] || '';
  if (row.category === 'anime') {
    const episode = caption.match(/^S(\d+)E(\d+)\s+(?:Eyecatch|Endcard)/i);
    const endcard = caption.match(/^RTTT Endcard EP\.(\d+)/i);
    if (episode) return episodes.get('anime-s' + episode[1] + '/' + Number(episode[2])) || '';
    if (endcard) return episodes.get('anime-rttt/' + Number(endcard[1])) || '';
  }
  // Archived post filenames contain a Snowflake and an exporter-local timestamp.
  // Use the original post in Japan time, never the export time or a CDN file ID.
  const file = row.source_file || '';
  const post = file.match(/-(\d{17,19})-20\d{6} \d{6}-img/);
  if (post) {
    const utcMs = Number(BigInt(post[1]) >> 22n) + 1288834974657;
    return new Date(utcMs + 9 * 3600000).toISOString().slice(0, 10);
  }
  const month = file.match(/^(20\d{2})[ _-](0[1-9]|1[0-2])(?:[ _.-]|$)/);
  if (month) return month.slice(1,3).join('-');
  // An anniversary in a title may differ from the publication year.
  return '';
}

const dressId = row => row.asset_stem?.match(/_(\d{6})(?:_\d{4})?$/)?.[1];
const outfitKey = (row, title) => row.char_ids?.[0] + '/' + normalize(title);
function createLabels(manifest) {
  const names = namesIndex();
  const episodes = episodeDates();
  const owner = row => names.get(normalize(row.char_ids?.[0])) || '';
  const outfits = { ...releases.outfits, ...manifest.releases?.outfits };
  const cards = { ...releases.cards, ...manifest.releases?.cards };
  const fullBody = new Map();
  const primaryDress = new Map();
  for (const row of Object.values(manifest.entries)) {
    const stand = row.asset_stem?.match(/^chara_stand_(\d{4})_(\d{6})$/);
    if (stand && stand[2] === stand[1] + '01' && row.char_ids?.length === 1) {
      primaryDress.set(row.char_ids[0], stand[2]);
    }
    if (row?.category === 'stand' && row.caption && outfits[dressId(row)]) {
      fullBody.set(outfitKey(row, row.caption), dressId(row));
    }
  }

  function describe(row) {
    const caption = (row.caption || '').replace(/\s*\(EN\)\s*$/i, '').trim();
    let section = row.category;
    let subgroup = '', title = '', published = '';
    if (section === 'stand' || section === 'chibi') {
      section = 'stand';
      const body = caption.replace(/\s*(\(Full Body\)|Fullbody)$/i,'').replace(/^Fuji Kiseki /,'')
        .replace('Scratching Override','迷光オーヴァライド');
      const id = row.visual_kind === 'racewear' ? primaryDress.get(row.char_ids[0])
        : dressId(row) || fullBody.get(outfitKey(row, body));
      const outfit = outfits[id];
      if (row.visual_kind === 'portrait') {
        subgroup = '人物立绘';
        title = owner(row) + '（全身立绘）';
      } else if (row.visual_kind === 'uniform') {
        subgroup = '校服';
        title = '校服（全身立绘）';
      } else if (row.visual_kind === 'stage') {
        subgroup = '舞台服';
        title = '启程未来（全身立绘）';
      } else if (caption.endsWith('Key Visual')) {
        section = 'other';
        title = (gameVisuals[caption.replace(/ Key Visual$/,'')] || '游戏企划') + '主视觉图';
      } else if (row.category === 'chibi') {
        subgroup = '迷你角色';
        title = outfit?.[1] || (id === '000101' ? '启程未来' : owner(row) || '迷你角色');
        if (/_(0010|0011)$/.test(row.asset_stem)) title += row.asset_stem.endsWith('_0011') ? '（姿势二）' : '（姿势一）';
      } else if (/uniform|校服/i.test(caption) && !outfit) {
        subgroup = '校服';
        title = /summer/i.test(caption) ? '夏季校服' : /winter/i.test(caption) ? '冬季校服' : '特雷森学园校服';
      } else if (/casual|私服/i.test(caption) && !outfit) {
        subgroup = '私服';
        title = body === caption ? '私服' : '私服全身立绘';
      } else if (/original design|原案/i.test(caption)) {
        subgroup = title = '角色原案';
      } else if (/Glorious Azure|Gates? of Infinity|Starting Future|舞台服/i.test(caption)) {
        subgroup = '舞台服';
        title = /Azure/.test(caption) ? '辉煌蔚蓝' : /Infinity/.test(caption) ? '无限之门' : '启程未来';
      } else if (outfit || /racing outfit|决胜服|勝負服/i.test(caption) || id?.startsWith('1')) {
        subgroup = '决胜服';
        title = outfit?.[1] || (owner(row) + '决胜服');
        if (!row.asset_stem) title += '（全身立绘）';
      } else {
        subgroup = '其他服装';
        title = ({'911007':'黄金船上校','900101':'秘书服','900201':'理事长服','905001':'温泉服','000001':'训练服'})[id] || owner(row) + '角色立绘';
      }
      published = outfit?.[0] || '';
    } else if (section === 'support') {
      const id = row.source_file?.match(/Support Card (\d+)/i)?.[1];
      const name = names.get(normalize(caption.replace(/ [SR]+ Support Card$/i,''))) || owner(row);
      published = cards[id] || '';
      title = supportTitles[id] ? name + '「' + supportTitles[id] + '」' : name + '支援卡';
    } else if (section === '1koma') {
      const match = caption.match(/^1koma - (.+?) (\d+)$/i);
      title = match ? (names.get(normalize(match[1])) || owner(row)) + ' 第 ' + Number(match[2]) + ' 话' : '一格漫画';
    } else if (section === 'valentines') {
      const match = caption.match(/#(\d+)(?: - (.+))?$/);
      title = (chocolates[match?.[2]] || '情人节巧克力') + (match ? '（款式' + Number(match[1]) + '）' : '');
    } else if (section === 'stamp') {
      title = /LINE/.test(caption) ? '聊天贴图' : '游戏表情';
    } else if (['anime','socials','story'].includes(section)) {
      title = artworkTitle(row);
      published = artDate(row, episodes);
      if (/^New Year/i.test(caption) && published.length === 10) title = title.replace(/^20\d\d/, published.slice(0, 4));
    } else {
      section = section === 'merch' ? 'merch' : 'other';
      title = (owner(row) || '官方') + (section === 'merch' ? '周边' : '插画');
    }
    return { section, subgroup, title, published };
  }
  return describe;
}

module.exports = { createLabels };
