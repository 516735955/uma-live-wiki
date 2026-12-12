import { buildCardPedigreeGraph } from "/uma_tools/frontend/domains/racing-card-graph.js";
import { racingRequestPath } from "/uma_tools/frontend/requests.js";

const paths = { hub: 'racing', awards: 'awards', events: 'race-series', races: 'races', people: 'racing-people', farms: 'farms', clubs: 'clubs', courses: 'racecourses', horses: 'horses' };
const labels = { hub: '赛场', awards: '年度表彰', events: '赛事', races: '赛事', people: '人物', farms: '牧场', clubs: '俱乐部', courses: '赛马场', horses: '原型马' };
const accountKinds = { horses: 'horse', events: 'racing_event', people: 'racing_person',
  farms: 'racing_farm', clubs: 'racing_club', courses: 'racing_course' };
const defaultTab = kind => kind === 'races' ? 'results' : kind === 'events' ? 'records' : 'profile';
const isRaceReplay = source => /回放|视频|映像/.test(source.label || '');

const HUB_SECTIONS = [
  { key: 'horses', kind: 'horses', label: '原型马', ratio: 'wide' },
  { key: 'events', kind: 'events', label: '赛事', ratio: 'wide' },
  { key: 'awards', kind: 'awards', label: '年度表彰与殿堂', ratio: 'wide' },
  { key: 'jockeys', kind: 'people', role: 'jockey', label: '骑手', ratio: 'std' },
  { key: 'trainers', kind: 'people', role: 'trainer', label: '调教师', ratio: 'std' },
  { key: 'courses', kind: 'courses', label: '赛马场', ratio: 'std' },
  { key: 'farms', kind: 'farms', label: '牧场', ratio: 'std' },
  { key: 'clubs', kind: 'clubs', label: '俱乐部', ratio: 'std' },
];

const fallbackSvgCache = new Map();
function buildMagazineFallback(name, variant = 'place') {
  const key = variant + ':' + (name || '赛');
  if (fallbackSvgCache.has(key)) return fallbackSvgCache.get(key);
  const glyph = (Array.from(String(name || '赛').trim())[0] || '赛').toUpperCase();
  const safe = glyph.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
  const isPortrait = variant === 'person';
  const w = isPortrait ? 300 : 400;
  const h = isPortrait ? 400 : 250;
  const cx = w / 2, cy = h / 2 + (isPortrait ? 18 : 16);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#eef2fc"/><stop offset="100%" stop-color="#e3eaf9"/></linearGradient>
      <linearGradient id="acc" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3157ed"/><stop offset="100%" stop-color="#213aa8"/></linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <path d="M0 0 L${Math.round(w * 0.34)} 0 L${Math.round(w * 0.18)} ${h} L0 ${h} Z" fill="url(#acc)" opacity="0.11"/>
    <path d="M${Math.round(w * 0.82)} 0 L${w} 0 L${w} ${Math.round(h * 0.42)} Z" fill="#ff7b16" opacity="0.16"/>
    <circle cx="${cx}" cy="${cy - 16}" r="${isPortrait ? 58 : 48}" fill="#ffffff" fill-opacity="0.72"/>
    <text x="${cx}" y="${cy + (isPortrait ? 8 : 4)}" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="${isPortrait ? 64 : 54}" font-weight="700" fill="#213aa8">${safe}</text>
  </svg>`;
  const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  fallbackSvgCache.set(key, uri);
  return uri;
}

export function createRacing(deps, active) {
  const racingActive = active || deps.ref(false), racingKind = deps.ref('events'), racingDetail = deps.ref(null), racingTargetId = deps.ref('');
  const racingList = deps.ref([]), racingTotal = deps.ref(0), racingPage = deps.ref(1), racingQuery = deps.ref('');
  const racingListBusy = deps.ref(false), racingHubData = deps.ref({ showcase: [], counts: {}, covers: {} }), racingAwardsData = deps.ref({ items: [], years: [], titles: [] });
  const racingAwardTab = deps.ref('award'), racingAwardYear = deps.ref(''), racingAwardTitle = deps.ref(''), racingAwardOrg = deps.ref('');
  const racingAwardDecade = deps.ref(''), racingAwardQuery = deps.ref(''), racingAwardLimit = deps.ref(10), racingHallScope = deps.ref('all');
  const racingTab = deps.ref('profile'), racingRole = deps.ref(''), racingRow = deps.ref(''), racingCard = deps.ref(null);
  const racingCardId = deps.ref(''), racingCardError = deps.ref(''), racingCardLoading = deps.ref(false), racingPedigreeError = deps.ref('');
  const racingCardStack = deps.ref([]), racingCardPedigreeFilter = deps.ref('all'), racingCardPedigreeExpanded = deps.ref({});

  const positivePage = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 1;
  const searchText = value => (window.UmaSearch?.normalize ? window.UmaSearch.normalize(value) : String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()).replace(/[‘’]/g, "'").replace(/[‐‑‒–—−－]/g, '-').replace(/・/g, '·');
  const racingFiltered = deps.computed(() => Boolean(racingQuery.value || Object.values(racingFilter.value).some(Boolean)));
  const racingRecordsFiltered = deps.computed(() => Boolean(racingRecordQuery.value || racingRecordHorse.value || racingRecordYear.value || racingRecordDecade.value || racingRecordPlace.value));
  const racingSectionLabel = deps.computed(() => racingTabs.value.find(tab => tab.id === racingTab.value)?.label || '栏目资料');
  const racingNode = deps.ref(''), racingHonorId = deps.ref(''), racingPrizesOpen = deps.ref(false), racingSummaryOpen = deps.ref(false), racingFailedCover = deps.ref('');
  const racingError = deps.ref(''), racingLoading = deps.ref(false), racingFilters = deps.ref({}), racingFilter = deps.ref({}), racingCourseOpen = deps.ref([]);
  const racingRecordQuery = deps.ref(''), racingRecordHorse = deps.ref(''), racingRecordYear = deps.ref(''), racingRecordDecade = deps.ref(''), racingRecordPlace = deps.ref(''), racingRecordPage = deps.ref(1);
  let recordInputActive = false, searchDebounceTimer = null, request = 0, cardRequest = 0;
  function finishRecordInput() { recordInputActive = false; }

  const racingHubSections = HUB_SECTIONS;
  const horsesById = deps.computed(() => {
    const index = new Map();
    for (const horse of deps.horseIndex?.value || window.HORSES || []) {
      for (const key of [horse.id, ...(horse.cids || [])]) if (!index.has(key)) index.set(key, horse);
    }
    return index;
  });
  const racingHorseId = id => horsesById.value.get(id)?.id || id;
  const racingHorseImage = id => horsesById.value.get(id)?.photo || '';
  const racingIsCardDirectory = deps.computed(() => ['people', 'farms', 'clubs', 'courses'].includes(racingKind.value));
  const racingLabel = deps.computed(() => racingKind.value === 'people' && racingRole.value ? (racingRole.value === 'trainer' ? '调教师' : '骑手') : labels[racingKind.value]);
  const racingAccountKind = deps.computed(() => accountKinds[racingKind.value] || '');

  const racingContent = deps.computed(() => {
    const item = racingDetail.value;
    const identity = item?.identities?.[racingRole.value];
    if (!identity) return item;
    const profile = { ...item, ...identity };
    if (item.paragraphs?.length && identity.paragraphs) {
      const seen = new Set();
      profile.paragraphs = [...identity.paragraphs, ...item.paragraphs].filter(part => {
        const text = (typeof part === 'string' ? part : part.text || '').trim();
        if (text && seen.has(text)) return false;
        if (text) seen.add(text);
        return true;
      });
    }
    return profile;
  });
  const racingCover = deps.computed(() => {
    const item = racingContent.value || {};
    const image = item.images?.find(image => image.url === item.photo) || {};
    return { label: image.label || item.zh, original: image.original || item.photo, source: image.source || '' };
  });

  const racingNumber = (value, missing = '—') => value === null || value === undefined || value === '' ? missing : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 3 });

  /* --- Semantic Visual Encoders (Full Grade Coverage) --- */
  function racingGradeClass(grade) {
    const g = String(grade || '').normalize('NFKC').trim();
    const u = g.toUpperCase();
    if (!g) return '';
    if (/^(?:G\s*I|G1|JPN\s*I|JPN1|J[.・·-]?G\s*I|J[.・·-]?G1)$/.test(u)) return 'horse-grade-g1';
    if (/^(?:G\s*II|G2|JPN\s*II|JPN2|J[.・·-]?G\s*II|J[.・·-]?G2)$/.test(u)) return 'horse-grade-g2';
    if (/^(?:G\s*III|G3|JPN\s*III|JPN3|J[.・·-]?G\s*III|J[.・·-]?G3)$/.test(u)) return 'horse-grade-g3';
    if (u === 'L' || /地方重赏|S[I1-3]|SP[I1-3]/.test(g)) return 'horse-grade-listed';
    if (u === 'OP' || /特别/.test(g)) return 'horse-grade-open';
    return 'horse-grade-other';
  }
  function racingPlaceKind(place) {
    const s = String(place ?? '').trim();
    if (s === '1') return 'gold'; if (s === '2') return 'silver'; if (s === '3') return 'bronze';
    if (s === '4' || s === '5') return 'board';
    return s && !/^\d+$/.test(s) && s !== '—' && s !== '-' ? 'status' : 'plain';
  }
  function racingSurfaceKind(surface) {
    const s = String(surface || '');
    return /障|jump|hurdle|steeple/i.test(s) ? 'jump' : /草|芝|turf/i.test(s) ? 'turf' : /泥|ダ|dirt|砂|全天候|人工赛道|人工/i.test(s) ? 'dirt' : 'neutral';
  }
  function racingMarginKind(margin) {
    const s = String(margin || '').normalize('NFKC').trim()
      .replace(/^(\d+)([13])⁄([24])/, '$1 $2/$3').replace(/⁄/g, '/')
      .replace(/\s*马?身$/, '').trimEnd();
    if (!s || s === '—' || s === '-' || s === '暂缺') return '';
    if (/^(?:短)?(?:鼻|头|頭|颈|頸|首)(?:差)?$|^(?:ハナ|アタマ|クビ|同着|并列|dead heat|nose|head|neck|shd|nk)$/i.test(s)) return 'photo';
    if (/^(?:大差?|dist(?:ance)?)$/i.test(s)) return 'wide';
    const fraction = s.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*([1-9]\d*)$/);
    if (fraction) {
      const amount = Number(fraction[1] || 0) + Number(fraction[2]) / Number(fraction[3]);
      return amount >= 2 ? 'wide' : 'close';
    }
    if (!/^\d+(?:\.\d+)?$/.test(s)) return '';
    return Number(s) >= 2 ? 'wide' : 'close';
  }
  function racingWinClass(grade) {
    const gradeClass = racingGradeClass(grade);
    return ({ 'horse-grade-g1': 'horse-win-g1', 'horse-grade-g2': 'horse-win-g2', 'horse-grade-g3': 'horse-win-g3' }[gradeClass] || 'horse-win-other');
  }
  function racingMoneyParts(value, currency = 'JPY', unit = 10000, missing = '—') {
    if (value === null || value === undefined || value === '') return { text: missing, amount: '', unit: '', empty: true };
    const unitLabels = { JPY: '日元', USD: '美元', EUR: '欧元', GBP: '英镑', HKD: '港元', AUD: '澳元', NZD: '新西兰元', CAD: '加元', FRF: '法国法郎', DEM: '德国马克', AED: '迪拉姆', SAR: '里亚尔' };
    const amount = Number(value) * (unit || 1);
    if (currency === 'JPY' && amount >= 10000) {
      const formatted = racingNumber(amount / 10000);
      return { text: formatted + ' 万日元', amount: formatted, unit: '万日元', currency: 'JPY', empty: false };
    }
    const formatted = racingNumber(amount);
    const label = unitLabels[currency] || currency || '';
    return { text: formatted + (label ? ' ' + label : ''), amount: formatted, unit: label, currency, empty: false };
  }
  function racingMoney(value, currency = 'JPY', unit = 10000, missing = '—') {
    return racingMoneyParts(value, currency, unit, missing).text;
  }

  function cleanSeparatorText(text) {
    return String(text || '').replace(/\s*·\s*/g, '、').trim();
  }
  function formatFactValue(label, raw) {
    if (raw === null || raw === undefined || raw === '') return '';
    let value = String(raw).trim();
    if (label === '距离') {
      const m = value.match(/^(\d{4,})\s*米$/);
      if (m) return racingNumber(Number(m[1])) + ' 米';
    }
    if (/赏金/.test(label)) {
      const m = value.match(/^(\d+(?:\.\d+)?)\s*(万日元|日元|美元|欧元|英镑|港元)$/);
      if (m) return racingNumber(Number(m[1])) + ' ' + m[2];
    }
    if (value.includes(' · ')) value = cleanSeparatorText(value);
    return value;
  }

  /* --- Sync Prototype Horse Videos (from character videos map) --- */
  const racingHorseVideos = deps.computed(() => {
    if (racingKind.value !== 'horses' || !racingContent.value || typeof deps.horseVideosForCharacter !== 'function') return [];
    const seen = new Set();
    const out = [];
    const ids = [...(racingContent.value.cids || []), racingContent.value.id].filter(Boolean);
    for (const id of ids) {
      for (const v of (deps.horseVideosForCharacter(id) || [])) {
        if (!v?.id || seen.has(v.id)) continue;
        seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  });

  const racingHeroFacts = deps.computed(() => {
    const raw = racingKind.value === 'horses'
      ? (racingContent.value?.facts || []).filter(([label]) => ['生日', '出生年份', '性别', '毛色', '生涯成绩'].includes(label))
      : racingKind.value === 'races'
        ? (racingContent.value?.hero_facts || []).filter(([label]) => !['级别', '场地'].includes(label))
        : racingKind.value === 'events'
          ? (racingContent.value?.hero_facts || []).filter(([label]) => !['级别', '场地', '国家／地区'].includes(label))
          : (racingContent.value?.hero_facts || []);
    if (racingKind.value !== 'people') return raw.map(([label, value]) => [label, formatFactValue(label, value)]);
    const verified = new Map(racingDetail.value?.identities?.[racingRole.value]?.facts || []);
    const grouped = new Map();
    for (const [label, value] of raw) {
      const formatted = formatFactValue(label, verified.get(label) || value);
      if (!grouped.has(label)) grouped.set(label, new Set());
      grouped.get(label).add(formatted);
    }
    return [...grouped].map(([label, values]) => [label, [...values].join('、')]);
  });

  const racingHeroBadges = deps.computed(() => {
    const item = racingContent.value || {};
    const facts = new Map(racingHeroFacts.value);
    const out = [];
    const grade = item.grade || facts.get('级别');
    const surface = item.surface || facts.get('场地');
    const country = item.country || facts.get('国家／地区') || facts.get('地区');
    if (grade) out.push({ kind: 'grade', label: grade, cls: racingGradeClass(grade) });
    if (surface) out.push({ kind: 'surface', label: surface, cls: 'racing-surface-' + racingSurfaceKind(surface) });
    if (country && !['horses', 'people'].includes(racingKind.value)) out.push({ kind: 'geo', label: cleanSeparatorText(country) });
    return out;
  });

  const racingProfileFacts = deps.computed(() => {
    const raw = (racingContent.value?.facts || []).filter(([label, value]) =>
      !racingHeroFacts.value.some(fact => fact[0] === label && fact[1] === formatFactValue(label, value)));
    const formatted = raw.map(([label, value]) => [label, formatFactValue(label, value)]);
    if (racingKind.value !== 'people') return formatted;
    const byLabel = new Map(formatted);
    const seenRetire = byLabel.get('退役');
    const aff = [byLabel.get('所属'), byLabel.get('所属厩舍')].filter(Boolean).join('、');
    return formatted.filter(([label, value]) => {
      if ((label === '骑手退役' || label === '调教师退役') && seenRetire && value === seenRetire) return false;
      if (label === '历史所属' && aff && value === aff) return false;
      return true;
    });
  });

  const racingProfileParagraphs = deps.computed(() => {
    const desc = String(racingContent.value?.description || '').trim();
    const list = racingContent.value?.paragraphs || [];
    if (list.length) return list;
    return desc ? [{ text: desc }] : [];
  });

  const racingProfileChapters = deps.computed(() => {
    const imgs = racingContent.value?.images || [], heroPhoto = racingContent.value?.photo || '', used = new Set(heroPhoto ? [heroPhoto] : []);
    const chapters = [];
    for (const raw of racingProfileParagraphs.value) {
      const title = typeof raw === 'object' ? String(raw.title || '').trim() : '';
      const text = typeof raw === 'object' ? String(raw.text || '').trim() : String(raw || '').trim();
      let image = null;
      if (typeof raw === 'object' && raw.image) {
        const found = imgs.find(img => [img.url, img.download_url].includes(raw.image));
        if (found && !used.has(found.url)) { used.add(found.url); image = found; }
      }
      if (!text && !image) continue;
      if (title || !chapters.length) chapters.push({ title, items: [{ text, image }] });
      else chapters[chapters.length - 1].items.push({ text, image });
    }
    return chapters;
  });

  const racingProfileExtraImages = deps.computed(() => {
    const imgs = racingContent.value?.images || [], heroPhoto = racingContent.value?.photo || '';
    const inlineUrls = new Set(heroPhoto ? [heroPhoto] : []);
    for (const ch of racingProfileChapters.value) for (const it of ch.items) if (it.image?.url) inlineUrls.add(it.image.url);
    return imgs.filter(img => img?.url && !inlineUrls.has(img.url));
  });

  /* Compact flat honor separation (kills silly 1-line disclosures like Figure 3) */
  const racingSimpleHonors = deps.computed(() =>
    (racingContent.value?.honors || []).filter(h => (h.races?.length || 0) <= 1 && h.category !== 'hall' && (!h.definition || h.definition.length <= 28))
  );
  const racingDetailedHonors = deps.computed(() =>
    (racingContent.value?.honors || []).filter(h => !((h.races?.length || 0) <= 1 && h.category !== 'hall' && (!h.definition || h.definition.length <= 28)))
  );

  const racingPodium = deps.computed(() => {
    if (racingKind.value !== 'races') return [];
    const entrants = racingContent.value?.entrants || [];
    const top = entrants.filter(r => ['1', '2', '3'].includes(String(r.place || '').trim()));
    return top.length >= 2 ? top : [];
  });

  const racingCareerBar = deps.computed(() => {
    if (racingKind.value !== 'horses') return null;
    const records = racingContent.value?.records || [];
    if (!records.length) return null;
    let starts = 0, wins = 0, seconds = 0, thirds = 0;
    for (const r of records) {
      const p = String(r.place ?? '').trim();
      if (['取消', '除外', '竞走除外', '出走取消', '未出赛', '退赛'].includes(p) || r.started === false) continue;
      starts++;
      if (p === '1') wins++;
      else if (p === '2') seconds++;
      else if (p === '3') thirds++;
    }
    if (!starts) return null;
    const others = Math.max(0, starts - wins - seconds - thirds);
    const pct = n => Math.round((n / starts) * 1000) / 10;
    return {
      starts, wins, seconds, thirds, others,
      winPct: pct(wins), secondPct: pct(seconds), thirdPct: pct(thirds), otherPct: pct(others),
      top3Pct: Math.round(((wins + seconds + thirds) / starts) * 100),
    };
  });

  const racingSources = deps.computed(() => {
    const sources = [...(racingContent.value?.sources || [])];
    if (racingKind.value === 'races') {
      const replay = sources.findIndex(source => source.label?.includes('官方') && isRaceReplay(source));
      if (replay > 1) sources.splice(1, 0, sources.splice(replay, 1)[0]);
    }
    return sources;
  });
  const racingReplaySources = deps.computed(() => racingKind.value === 'races' ? racingSources.value.filter(isRaceReplay) : []);
  const racingReferenceSources = deps.computed(() => racingSources.value.filter(source =>
    racingKind.value !== 'races' || !isRaceReplay(source)));

  const racingAnime = deps.computed(() => {
    const groups = new Map();
    for (const entry of racingContent.value?.anime || []) {
      const key = entry.work_id + ':' + entry.unit_id + ':' + (entry.edition || '');
      if (!groups.has(key)) groups.set(key, { ...entry, races: [] });
      const group = groups.get(key);
      if (entry.race_id && !group.races.some(race => race.id === entry.race_id)) group.races.push({ id: entry.race_id, title: entry.race });
    }
    return [...groups.values()];
  });

  /* --- Annual Awards & Hall of Fame Page --- */
  const racingAwardOrgClass = org => !org ? '' : /JRA/.test(org) ? 'is-jra' : /NAR/.test(org) ? 'is-nar' : /优骏/.test(org) ? 'is-yushun' : 'is-keishu';
  function readAwardFilters(params) {
    racingAwardTab.value = params.get('cat') === 'hall' ? 'hall' : 'award';
    racingAwardQuery.value = params.get('q') || '';
    racingAwardYear.value = params.get('year') || '';
    racingAwardTitle.value = params.get('title') || '';
    racingAwardOrg.value = params.get('org') || '';
    racingAwardDecade.value = params.get('decade') || '';
  }
  function racingAwardHref(card = '') {
    const hall = racingAwardTab.value === 'hall';
    return racingHref('awards', '', {cat: hall ? 'hall' : '', year: racingAwardYear.value,
      title: hall ? '' : racingAwardTitle.value, org: hall ? '' : racingAwardOrg.value,
      decade: hall ? '' : racingAwardDecade.value, q: racingAwardQuery.value, card});
  }
  const racingAwardFiltered = deps.computed(() => {
    const q = searchText(racingAwardQuery.value);
    const dec = racingAwardDecade.value ? Number(racingAwardDecade.value) : 0;
    const scope = racingHallScope.value;
    return (racingAwardsData.value.items || []).filter(item =>
      item.category === racingAwardTab.value &&
      (item.category !== 'hall' || scope === 'all' || (scope === 'prototype' ? Boolean(item.horse_id) : !item.horse_id)) &&
      (item.category === 'hall' || !racingAwardOrg.value || item.organization === racingAwardOrg.value) &&
      (!racingAwardYear.value || String(item.year) === String(racingAwardYear.value)) &&
      (item.category === 'hall' || !dec || (item.year >= dec && item.year < dec + 10)) &&
      (item.category === 'hall' || !racingAwardTitle.value || item.title === racingAwardTitle.value) &&
      (!q || searchText([item.horse_zh, item.horse_ja, item.title, item.year, item.organization].filter(Boolean).join(' ')).includes(q))
    );
  });
  const racingHallCounts = deps.computed(() => {
    const all = (racingAwardsData.value.items || []).filter(i => i.category === 'hall');
    const prototype = all.filter(i => Boolean(i.horse_id)).length;
    return { all: all.length, prototype, legend: all.length - prototype };
  });
  const racingAwardGroups = deps.computed(() => {
    const map = new Map();
    const orgRank = o => ({ 'JRA 奖': 0, 'NAR 大奖': 1, '优骏奖': 2, '启众社奖': 3 }[o] ?? 9);
    for (const item of racingAwardFiltered.value) {
      const yr = item.year || '历年';
      if (!map.has(yr)) map.set(yr, []);
      map.get(yr).push(item);
    }
    return [...map.entries()].map(([year, items]) => {
      const sorted = [...items].sort((a, b) => (a.vacant ? 1 : 0) - (b.vacant ? 1 : 0) || orgRank(a.organization) - orgRank(b.organization) || a.title.localeCompare(b.title, 'zh-Hans'));
      const spotlights = sorted.filter(i => i.title === '年度代表马' && !i.vacant);
      const departments = sorted.filter(i => !(i.title === '年度代表马' && !i.vacant));
      return { year, items: sorted, spotlights, departments };
    });
  });
  const racingAwardWindowed = deps.computed(() => !(racingAwardQuery.value || racingAwardYear.value || racingAwardDecade.value || racingAwardTitle.value || racingAwardOrg.value));
  const racingAwardVisibleGroups = deps.computed(() => racingAwardWindowed.value ? racingAwardGroups.value.slice(0, racingAwardLimit.value) : racingAwardGroups.value);
  const racingAwardMoreCount = deps.computed(() => Math.max(0, racingAwardGroups.value.length - racingAwardVisibleGroups.value.length));
  function racingAwardShowMore(all = false) { racingAwardLimit.value = all ? racingAwardGroups.value.length : racingAwardLimit.value + 15; }
  const racingAwardYears = deps.computed(() => [...new Set((racingAwardsData.value.items || [])
    .filter(item => item.category === racingAwardTab.value).map(item => item.year).filter(Boolean))].sort((a,b) => b-a));
  const racingAwardDecades = deps.computed(() => [...new Set(racingAwardYears.value.map(y => Math.floor(y / 10) * 10))].sort((a, b) => b - a));

  /* --- Centered-on-Subject Pedigree Tree Inside Entrant Sheet --- */
  const racingCardHoverKey = deps.ref('');

  const racingCardGraph = deps.computed(() => buildCardPedigreeGraph(racingCard.value, {
    filter: racingCardPedigreeFilter.value,
    expanded: racingCardPedigreeExpanded.value,
    sex: racingCardSex.value,
    characterName: deps.characterName,
    characterImage: deps.characterImage,
    characterColor: deps.characterColor,
  }));

  const racingCardActiveNodeSet = deps.computed(() => {
    const key = racingCardHoverKey.value;
    const graph = racingCardGraph.value;
    if (!key || !graph) return null;
    const node = graph.nodes.find(n => n.key === key);
    return node ? new Set(node.pathNodes || ['root', key]) : null;
  });

  function racingCardEdgeActive(edge) {
    const key = racingCardHoverKey.value;
    if (!key) return false;
    return (edge.triggers || []).includes(key);
  }

  function centerCardPedigreeViewport() {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
    Vue.nextTick(() => window.requestAnimationFrame(() => {
      const vp = document.querySelector('.racing-ped-viewport');
      const root = vp?.querySelector('.racing-ped-node.is-root');
      if (vp && root && vp.scrollWidth > vp.clientWidth) {
        vp.scrollLeft = Math.max(0, root.offsetLeft + root.offsetWidth / 2 - vp.clientWidth / 2);
      }
    }));
  }
  function racingToggleCardPedigreeExpand(key) {
    racingCardPedigreeExpanded.value = { ...racingCardPedigreeExpanded.value, [key]: !racingCardPedigreeExpanded.value[key] };
    centerCardPedigreeViewport();
  }

  const racingTabs = deps.computed(() => {
    if (!racingContent.value) return [];
    const profile = { id: 'profile', label: '资料' };
    const related = { id: 'related', label: '关联原型马' };
    const anime = { id: 'anime', label: '关联动画' };
    switch (racingKind.value) {
      case 'horses': return [profile, { id: 'records', label: '赛绩' }, { id: 'pedigree', label: '血统' }];
      case 'people':
        return racingRole.value === 'trainer'
          ? [profile, { id: 'related', label: '相关赛马' }]
          : [profile, { id: 'records', label: '骑乘记录' }];
      case 'farms': return [profile, related, { id: 'visits', label: '见学' }];
      case 'clubs': return [profile, related];
      case 'courses':
        return [profile, { id: 'tracks', label: '赛道' }, { id: 'records', label: '相关赛事' }, related];
      case 'events': return [{ id: 'records', label: '历届比赛' }, profile, related, anime];
      case 'races': return [{ id: 'results', label: '赛果' }, anime];
      default: return [profile];
    }
  });

  function racingHref(kind, id = '', values = {}) {
    return deps.routes.query(deps.routes.racing(kind, id), values);
  }
  function racingIsRoute(seg) {
    return seg[0] === 'database' && (
      seg[1] === 'racing' ||
      seg[1] === 'awards' ||
      Object.values(paths).filter(p => !['horses', 'racing', 'awards'].includes(p)).includes(seg[1]) ||
      ['jockeys', 'trainers'].includes(seg[1]) ||
      (seg[1] === 'horses' && seg.length === 3)
    );
  }
  function resetRacing() {
    clearTimeout(searchDebounceTimer);
    request++; cardRequest++;
    racingActive.value = false; racingDetail.value = null; racingCard.value = null;
    racingCardId.value = ''; racingCardError.value = ''; racingCardLoading.value = false;
    racingCardStack.value = [];
  }

  async function racingRefreshList(page = 1, push = false) {
    clearTimeout(searchDebounceTimer);
    const current = ++request;
    racingPage.value = positivePage(page);
    const nextUrl = racingHref(racingKind.value, '', { q: racingQuery.value, page: racingPage.value, role: racingRole.value, ...racingFilter.value });
    if (window.history && nextUrl !== window.location.pathname + window.location.search) {
      if (push) window.history.pushState(window.history.state, '', nextUrl);
      else window.history.replaceState(window.history.state, '', nextUrl);
    }
    racingListBusy.value = true;
    racingError.value = '';
    try {
      const response = await deps.api.request(racingRequestPath(racingKind.value, {
        q: racingQuery.value,
        page: racingPage.value,
        ...racingFilter.value,
        ...(racingRole.value ? { role: racingRole.value } : {}),
      }));
      if (current !== request) return;
      racingList.value = response.items || [];
      racingTotal.value = response.total || 0;
      racingPage.value = response.page || 1;
      racingFilters.value = response.filters || {};
      const normalizedUrl = racingHref(racingKind.value, '', { q: racingQuery.value, page: racingPage.value, role: racingRole.value, ...racingFilter.value });
      if (window.history && normalizedUrl !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', normalizedUrl);
    } catch {
      if (current === request) racingError.value = '资料暂时无法载入';
    } finally {
      if (current === request) racingListBusy.value = false;
    }
  }

  function normalizeDetailTab() {
    if (racingTabs.value.some(item => item.id === racingTab.value)) return;
    const oldJockeyTab = racingKind.value === 'people' && racingRole.value === 'jockey' && racingTab.value === 'related';
    racingTab.value = oldJockeyTab ? 'records' : defaultTab(racingKind.value);
  }

  async function loadRacingRoute() {
    clearTimeout(searchDebounceTimer);
    finishRecordInput();
    if (returnScroll?.path !== window.location.pathname) restoreCardFocus = false;
    racingFailedCover.value = '';
    cardRequest++; racingCard.value = null; racingCardId.value = ''; racingCardError.value = ''; racingCardLoading.value = false; racingPedigreeError.value = '';
    const current = ++request, url = new URL(window.location.href), seg = url.pathname.split('/').filter(Boolean).slice(1);
    const path = seg[1], id = decodeURIComponent(seg[2] || '');

    // Merge /database/races directory into /database/race-series (Events)
    if (path === 'races' && !id) {
      const filters = Object.fromEntries([...url.searchParams].filter(([key]) =>
        ['q','page','country','region','grade','surface','distance','type','status','affiliation'].includes(key)));
      deps.navigateTo(racingHref('events', '', filters), true);
      return;
    }

    const previousKind = racingKind.value, previousRole = racingRole.value;
    racingTargetId.value = id;
    racingKind.value = path === 'racing' ? 'hub' : path === 'awards' ? 'awards' : (Object.keys(paths).find(kind => paths[kind] === path) || 'people');
    racingRole.value = url.searchParams.get('role') || (path === 'trainers' ? 'trainer' : path === 'jockeys' ? 'jockey' : '');
    if (previousKind !== racingKind.value || previousRole !== racingRole.value) {
      racingList.value = [];
      racingTotal.value = 0;
      racingFilters.value = {};
      racingListBusy.value = false;
    }
    racingQuery.value = url.searchParams.get('q') || '';
    racingPage.value = positivePage(url.searchParams.get('page'));
    racingFilter.value = Object.fromEntries(['country', 'region', 'grade', 'surface', 'distance', 'type', 'status', 'affiliation'].map(k => [k, url.searchParams.get(k) || '']));
    racingTab.value = url.searchParams.get('tab') || defaultTab(racingKind.value);
    if (racingTab.value === 'images') racingTab.value = 'profile';
    racingRow.value = url.searchParams.get('row') || '';
    racingPrizesOpen.value = url.searchParams.get('prizes') === '1';
    racingSummaryOpen.value = url.searchParams.get('summary') === '1';
    racingNode.value = url.searchParams.get('node') || '';
    racingHonorId.value = url.searchParams.get('honor') || '';
    racingRecordQuery.value = url.searchParams.get('rq') || '';
    racingRecordHorse.value = url.searchParams.get('horse') || '';
    racingRecordYear.value = url.searchParams.get('year') || '';
    racingRecordDecade.value = url.searchParams.get('decade') || '';
    racingRecordPlace.value = url.searchParams.get('result') || '';
    racingRecordPage.value = positivePage(url.searchParams.get('rp'));
    racingCourseOpen.value = (url.searchParams.get('groups') || '').split(',').filter(Boolean);
    racingError.value = '';
    racingActive.value = true;

    if (racingKind.value === 'hub') {
      racingDetail.value = null;
      racingCardStack.value = [];
      racingLoading.value = !racingHubData.value.showcase?.length;
      try {
        const hub = await deps.api.request('/api/catalog/racing?kind=hub');
        if (current === request && hub) racingHubData.value = hub;
      } catch { if (current === request) racingError.value = '资料暂时无法载入'; }
      finally { if (current === request) racingLoading.value = false; }
      return;
    }

    if (racingKind.value === 'awards') {
      racingDetail.value = null;
      racingCardStack.value = [];
      if (previousKind !== 'awards') { racingAwardLimit.value = 10; racingHallScope.value = 'all'; }
      readAwardFilters(url.searchParams);
      racingLoading.value = !racingAwardsData.value.items?.length;
      try {
        const data = await deps.api.request('/api/catalog/racing?kind=awards');
        if (current === request && data) racingAwardsData.value = Object.freeze(data);
        if (current === request && url.searchParams.get('card')) await racingLoadCard(url.searchParams.get('card'));
      } catch { if (current === request) racingError.value = '资料暂时无法载入'; }
      finally { if (current === request) racingLoading.value = false; }
      return;
    }

    racingDetail.value = null;
    if (id || !racingList.value.length) racingLoading.value = true;
    else racingListBusy.value = true;
    try {
      if (id) loadRacingIndexes();
      const response = await deps.api.request(racingRequestPath(racingKind.value, {
        id, q:racingQuery.value, page:racingPage.value, role:racingRole.value, ...racingFilter.value,
      }));
      const data = response.racing ? { item: response.racing } : response;
      if (current !== request) return;
      if (response.card_id) {
        deps.navigateTo(racingHref('races', response.race_id || '', { card: response.card_id }), true);
        return;
      }
      racingDetail.value = data.item || null; racingList.value = data.items || []; racingTotal.value = data.total || 0;
      racingPage.value = data.page || 1; racingFilters.value = data.filters || {};
      if (!id) {
        const normalizedUrl = racingHref(racingKind.value, '', { q: racingQuery.value, page: racingPage.value, role: racingRole.value, ...racingFilter.value });
        if (window.history && normalizedUrl !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', normalizedUrl);
      }
      if (id && !data.item) throw new Error('未找到这条资料');
      if (data.item?.roles?.length && !data.item.roles.includes(racingRole.value)) racingRole.value = data.item.roles[0];
      if (racingKind.value === 'people' && racingRole.value !== 'jockey') {
        racingRecordQuery.value = ''; racingRecordHorse.value = ''; racingRecordYear.value = ''; racingRecordDecade.value = ''; racingRecordPlace.value = ''; racingRecordPage.value = 1;
      }
      if (data.item) normalizeDetailTab();
      if (racingKind.value !== 'horses' || racingTab.value !== 'profile' || !data.item?.honors?.some(honor => honor.id === racingHonorId.value)) racingHonorId.value = '';
      racingRecordPage.value = Math.min(racingRecordPage.value, racingRecordCount.value);
      const card = url.searchParams.get('card');
      if (card) {
        const loaded = await racingLoadCard(card);
        if (loaded === false) return;
      } else {
        racingCardStack.value = [];
      }
    } catch {
      if (current === request) racingError.value = '资料暂时无法载入';
    } finally {
      if (current === request) {
        racingLoading.value = false;
        racingListBusy.value = false;
        if (!racingError.value && (racingRow.value || racingHonorId.value || restoreCardFocus)) racingRestoreLocation();
      }
    }
  }

  async function restoreRacingState() {
    const sourceUrl = window.location.href;
    const url = new URL(window.location.href), params = url.searchParams;
    finishRecordInput();
    if (racingKind.value === 'awards') {
      readAwardFilters(params);
    } else if (!racingTargetId.value && racingKind.value !== 'hub') {
      racingQuery.value = params.get('q') || '';
      racingRole.value = params.get('role') || (url.pathname.endsWith('/trainers') ? 'trainer' : url.pathname.endsWith('/jockeys') ? 'jockey' : '');
      racingFilter.value = Object.fromEntries(['country', 'region', 'grade', 'surface', 'distance', 'type', 'status', 'affiliation'].map(key => [key, params.get(key) || '']));
      await racingRefreshList(positivePage(params.get('page')));
      if (window.location.href !== sourceUrl) return;
    } else if (racingDetail.value) {
      racingTab.value = params.get('tab') || defaultTab(racingKind.value);
      if (racingTab.value === 'images') racingTab.value = 'profile';
      racingRole.value = params.get('role') || racingDetail.value.roles?.[0] || '';
      if (racingDetail.value.roles?.length && !racingDetail.value.roles.includes(racingRole.value)) racingRole.value = racingDetail.value.roles[0];
      racingRow.value = params.get('row') || '';
      racingNode.value = params.get('node') || '';
      racingHonorId.value = params.get('honor') || '';
      if (racingKind.value !== 'horses' || racingTab.value !== 'profile' ||
          !racingDetail.value.honors?.some(honor => honor.id === racingHonorId.value)) racingHonorId.value = '';
      racingPrizesOpen.value = params.get('prizes') === '1';
      racingSummaryOpen.value = params.get('summary') === '1';
      racingRecordQuery.value = params.get('rq') || '';
      racingRecordHorse.value = params.get('horse') || '';
      racingRecordYear.value = params.get('year') || '';
      racingRecordPlace.value = params.get('result') || '';
      racingRecordPage.value = positivePage(params.get('rp'));
      racingCourseOpen.value = (params.get('groups') || '').split(',').filter(Boolean);
      normalizeDetailTab();
      racingRecordPage.value = Math.min(racingRecordPage.value, racingRecordCount.value);
    }
    const card = params.get('card') || '';
    if (card !== racingCardId.value) {
      if (card) await racingLoadCard(card);
      else {
        cardRequest++; racingCardId.value = ''; racingCard.value = null;
        racingCardError.value = ''; racingCardLoading.value = false; racingCardStack.value = [];
      }
    }
    if (window.location.href === sourceUrl && (racingHonorId.value || racingRow.value || restoreCardFocus)) racingRestoreLocation();
  }

  const racingPath = deps.computed(() => {
    if (racingKind.value === 'hub') return racingHref('hub');
    if (racingKind.value === 'awards') return racingAwardHref(racingCardId.value);
    return racingHref(racingKind.value, racingDetail.value?.id, {
      role: racingRole.value, tab: racingDetail.value && racingTab.value !== defaultTab(racingKind.value) ? racingTab.value : '',
      q: racingDetail.value ? '' : racingQuery.value, page: racingDetail.value ? '' : racingPage.value,
      ...(!racingDetail.value ? racingFilter.value : {}), row: racingRow.value, card: racingCardId.value, node: racingNode.value, honor: racingHonorId.value, prizes: racingPrizesOpen.value ? '1' : '',
      ...(racingDetail.value ? { rq: racingRecordQuery.value, horse: racingRecordHorse.value, year: racingRecordYear.value, decade: racingRecordDecade.value, result: racingRecordPlace.value, rp: racingRecordPage.value } : {}),
      summary: racingKind.value === 'horses' && racingSummaryOpen.value ? '1' : '',
      groups: racingKind.value === 'courses' && racingTab.value === 'records' ? racingCourseOpen.value.join(',') : '',
    });
  });

  function racingLink(event, href) {
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button)) return;
    event?.preventDefault(); deps.navigateTo(href);
  }
  function racingAwardLink(event, item) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
    if (item.vacant) { event.preventDefault(); return; }
    if (item.card_id) { event.preventDefault(); return racingOpenCard(item.card_id); }
    racingLink(event, event.currentTarget.href);
  }
  function racingSetTab(tab) { finishRecordInput(); racingTab.value = tab; if (tab !== 'profile') racingHonorId.value = ''; deps.pushUrl(); }
  function racingFactHref(label) {
    const links = racingContent.value?.links || {};
    if (label === '赛事' && racingContent.value?.event_id) return racingHref('events', racingContent.value.event_id);
    if (label === '对应比赛' && links.edition) return racingHref('races', links.edition);
    if (label === '赛马场' && racingContent.value?.course_id) return racingHref('courses', racingContent.value.course_id);
    if (label === '调教师' && links.trainer) return racingHref('people', links.trainer, { role: 'trainer' });
    if (label === '生产者' && links.farm) return racingHref('farms', links.farm);
    if (label === '俱乐部' && links.club) return racingHref('clubs', links.club);
    return '';
  }
  function racingSetRole(role) {
    if (role === racingRole.value) return;
    finishRecordInput();
    racingRole.value = role;
    if (role !== 'jockey') { racingRecordQuery.value = ''; racingRecordHorse.value = ''; racingRecordYear.value = ''; racingRecordPlace.value = ''; racingRecordPage.value = 1; }
    normalizeDetailTab();
    deps.pushUrl();
  }
  function racingToggleRow(id) { finishRecordInput(); racingRow.value = racingRow.value === id ? '' : id; deps.pushUrl(); }
  function racingTogglePrizes() { finishRecordInput(); racingPrizesOpen.value = !racingPrizesOpen.value; deps.pushUrl(); }
  function racingToggleSummary() { finishRecordInput(); racingSummaryOpen.value = !racingSummaryOpen.value; deps.pushUrl(); }

  function loadRacingIndexes(options = {}) {
    Promise.resolve().then(() => deps.loadCharacterIndexData()).catch(() => {});
    if (options.horses) Promise.resolve().then(() => deps.loadHorsesListData?.({ scope: 'index' })).catch(() => {});
  }

  async function racingLoadCard(id) {
    loadRacingIndexes({ horses: true });
    const current = ++cardRequest, pageRequest = request;
    const isCurrent = () => current === cardRequest && pageRequest === request && racingActive.value;
    racingCardId.value = id; racingCard.value = null; racingCardError.value = ''; racingCardLoading.value = true;
    racingCardPedigreeFilter.value = 'all';
    racingCardPedigreeExpanded.value = {};
    try {
      const data = await deps.api.request('/api/catalog/racing?' + new URLSearchParams({ kind: 'cards', id }));
      if (!isCurrent()) return false;
      if (data?.prototype_id) {
        deps.navigateTo(racingHref('horses', data.prototype_id), true);
        return false;
      }
      if (!data?.item?.id) throw new Error('Missing horse card');
      racingCard.value = data.item;
      centerCardPedigreeViewport();
      return true;
    } catch {
      if (!isCurrent()) return false;
      racingCardError.value = '马匹资料加载失败';
      return true;
    } finally { if (isCurrent()) racingCardLoading.value = false; }
  }
  async function racingOpenCard(id, followRelation = false) {
    finishRecordInput();
    const replacing = Boolean(racingCardId.value);
    const following = replacing && followRelation && racingCardId.value !== id;
    const history = window.history;
    const depth = history?.state?.racingCardDepth || (history?.state?.racingCardEntry ? 1 : 0);
    if (!replacing) {
      racingCardStack.value = [];
      returnFocus = document.activeElement;
      returnScroll = { x: window.scrollX, y: window.scrollY, path: window.location.pathname };
      returnFocusTarget = { row: returnFocus?.closest?.('tr[id]')?.id || '', text: returnFocus?.textContent?.trim() || '' };
    } else if (following && racingCard.value?.id) {
      racingCardStack.value = [...racingCardStack.value, { id: racingCard.value.id, zh: racingCard.value.zh || '上一匹马' }];
    }
    const pending = racingLoadCard(id);
    deps.pushUrl(replacing && !following);
    if ((!replacing || (following && depth)) && history?.replaceState) {
      history.replaceState({ ...history.state, racingCardEntry: true, racingCardDepth: replacing ? depth + 1 : 1 }, '', window.location.href);
    }
    Vue.nextTick(() => document.querySelector('.racing-sheet .sheet-close')?.focus({ preventScroll: true }));
    return pending;
  }
  function racingCardBack() {
    if (!racingCardStack.value.length) return;
    const prev = racingCardStack.value[racingCardStack.value.length - 1];
    racingCardStack.value = racingCardStack.value.slice(0, -1);
    const depth = window.history?.state?.racingCardDepth || 0;
    if (depth > 1) window.history.back();
    else { racingLoadCard(prev.id); deps.pushUrl(true); }
  }
  let returnFocus = null, returnFocusTarget = null, returnScroll = null, restoreCardFocus = false;
  function racingCloseCard() {
    const depth = window.history?.state?.racingCardDepth || (window.history?.state?.racingCardEntry ? 1 : 0);
    cardRequest++; racingCard.value = null; racingCardId.value = ''; racingCardError.value = ''; racingCardLoading.value = false;
    racingCardStack.value = [];
    if (depth) {
      restoreCardFocus = true;
      if (depth === 1) window.history.back();
      else window.history.go(-depth);
    } else {
      deps.pushUrl(true);
      Vue.nextTick(() => {
        if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
        if (returnScroll?.path === window.location.pathname) window.scrollTo({ left: returnScroll.x, top: returnScroll.y, behavior: 'instant' });
      });
    }
  }
  function racingClearQuery() { racingQuery.value = ''; racingRefreshList(1, false); }
  function racingClearSearch() { racingQuery.value = ''; racingFilter.value = {}; racingRefreshList(1, false); }
  function racingClearRecords() { racingRecordQuery.value = ''; racingRecordHorse.value = ''; racingRecordYear.value = ''; racingRecordDecade.value = ''; racingRecordPlace.value = ''; racingRecordSearch(); }
  function racingSearch(page = 1) { racingRefreshList(page, page !== racingPage.value); }
  function racingQueryInput() {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      if (racingActive.value && !racingTargetId.value && !['hub', 'awards'].includes(racingKind.value)) racingRefreshList(1, false);
    }, 220);
  }
  function racingCheckPhoto(event, item) {
    const img = event?.currentTarget;
    if (!img || !item) return;
    if (img.naturalWidth <= 2 || img.naturalHeight <= 2) item.photo = '';
  }

  const racingPageCount = deps.computed(() => Math.max(1, Math.ceil(racingTotal.value / 30)));
  const racingPages = deps.computed(() => deps.pagerList(racingPage.value, racingPageCount.value));
  const racingResultMissing = row => row.started === false || ['取消', '除外', '竞走除外', '出走取消', '未出赛', '退赛'].includes(row.place) ? '—' : '暂缺';
  const racingCardParents = deps.computed(() => ['父亲', '母亲'].map(label =>
    racingCard.value?.parents.find(parent => parent.label === label) || { label }));
  const racingCardSex = deps.computed(() => {
    const f = (racingCard.value?.facts || []).find(([k]) => k === '性别');
    return f ? f[1] : '';
  });
  const racingCardCoreFacts = deps.computed(() =>
    (racingCard.value?.facts || []).filter(([k]) => k !== '性别').map(([k, v]) => [k, formatFactValue(k, v)])
  );

  function racingOriginalNameList(item) {
    if (!item) return [];
    const seen = new Set(), out = [];
    const zhNorm = String(item.zh || '').replace(/[\s　]+/g, '').toLowerCase();
    for (const raw of [item.ja, item.en]) {
      const text = String(raw || '').trim();
      const key = text.replace(/[\s　]+/g, '').toLowerCase();
      if (!text || key === zhNorm || seen.has(key)) continue;
      seen.add(key); out.push(text);
    }
    return out;
  }
  function racingDirectoryTags(item) {
    const out = [];
    if (item.grade) out.push({ kind: 'grade', label: item.grade, cls: racingGradeClass(item.grade) });
    if (item.surface) out.push({ kind: 'surface', label: item.surface, cls: 'racing-surface-' + racingSurfaceKind(item.surface) });
    if (item.distance) out.push({ kind: 'dist', label: racingNumber(item.distance) + ' 米' });
    for (const [k, kind] of [['country', 'geo'], ['region', 'geo'], ['affiliation', 'geo'], ['function', 'meta'], ['type', 'meta'], ['status', 'meta']]) {
      if (item[k]) out.push({ kind, label: item[k] });
    }
    return out;
  }
  function racingThumbFallback(name, variant = 'place') { return buildMagazineFallback(name, variant); }

  function racingTrackModel(track) {
    const matrixMap = new Map(), columns = [], plain = [];
    for (const [rawLabel, rawValue] of (track.facts || [])) {
      const label = String(rawLabel || '').trim();
      const value = formatFactValue(label, rawValue);
      const match = label.match(/^([A-Za-z0-9\u4e00-\u9fa5]+)\s*[·・]\s*(.+)$/);
      if (match) {
        const rowKey = match[1].trim(), colKey = match[2].trim();
        if (!columns.includes(colKey)) columns.push(colKey);
        if (!matrixMap.has(rowKey)) matrixMap.set(rowKey, {});
        matrixMap.get(rowKey)[colKey] = value;
      } else {
        plain.push([cleanSeparatorText(label), value]);
      }
    }
    const maxByCol = {};
    for (const col of columns) {
      let max = 0;
      for (const cells of matrixMap.values()) {
        const m = String(cells[col] || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
        if (m) max = Math.max(max, Number(m[0]));
      }
      maxByCol[col] = max;
    }
    const rows = [...matrixMap.entries()].map(([course, cells]) => {
      const pct = {};
      for (const col of columns) {
        const m = String(cells[col] || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
        pct[col] = m && maxByCol[col] ? Math.round((Number(m[0]) / maxByCol[col]) * 100) : 0;
      }
      return { course, cells, pct };
    });
    return { columns, rows, plain };
  }

  const racingRecordSource = deps.computed(() => {
    const rows = racingContent.value?.records || [];
    if (racingKind.value !== 'people' || racingRole.value !== 'jockey') return rows;
    return rows.filter(row => row.started !== false &&
      !['取消', '除外', '竞走除外', '出走取消', '未出赛', '退赛'].includes(String(row.place || '').trim()));
  });
  const racingRecordOptions = deps.computed(() => ({
    year: [...new Set(racingRecordSource.value.map(row => (row.date || '').slice(0, 4)).filter(Boolean))].sort().reverse(),
    horse: [...new Map(racingRecordSource.value.filter(row => row.horse_id).map(row => [row.horse_id, { value: row.horse_id, label: row.horse }])).values()],
    result: [...new Set(racingRecordSource.value.map(row => String(row.place ?? '').trim()).filter(value => value && !['-', '—'].includes(value)))].sort((a, b) => {
      const an = /^\d+$/.test(a), bn = /^\d+$/.test(b);
      return an && bn ? Number(a) - Number(b) : an ? -1 : bn ? 1 : a.localeCompare(b, 'zh-Hans');
    }).map(value => ({ value, label: /^\d+$/.test(value) ? `第 ${value} 名` : value })),
  }));
  const racingRecordDecades = deps.computed(() => [...new Set(racingRecordOptions.value.year.map(y => Math.floor(Number(y) / 10) * 10).filter(Boolean))].sort((a, b) => b - a));
  const racingRecordFiltered = deps.computed(() => {
    const dec = racingRecordDecade.value ? Number(racingRecordDecade.value) : 0;
    return racingRecordSource.value.filter(row => {
      const yr = Number((row.date || '').slice(0, 4)) || 0;
      return (!searchText(racingRecordQuery.value) || (window.UmaSearch?.includes
        ? window.UmaSearch.includes([row.race, row.event_name, row.horse, row.winner, row.course, row.jockey].map(searchText), searchText(racingRecordQuery.value))
        : searchText([row.race, row.event_name, row.horse, row.winner, row.course, row.jockey].join(' ')).includes(searchText(racingRecordQuery.value)))) &&
      (!racingRecordHorse.value || row.horse_id === racingRecordHorse.value) &&
      (!racingRecordYear.value || (row.date || '').startsWith(racingRecordYear.value)) &&
      (!dec || (yr >= dec && yr < dec + 10)) &&
      (!racingRecordPlace.value || String(row.place ?? '').trim() === racingRecordPlace.value);
    });
  });
  const racingRecordCount = deps.computed(() => Math.max(1, Math.ceil(racingRecordFiltered.value.length / 30)));
  const racingRecords = deps.computed(() => racingRecordFiltered.value.slice((racingRecordPage.value - 1) * 30, racingRecordPage.value * 30));
  const racingRecordPages = deps.computed(() => deps.pagerList(racingRecordPage.value, racingRecordCount.value));
  function racingRecordSearch(page = 1) { finishRecordInput(); racingRecordPage.value = Math.min(positivePage(page), racingRecordCount.value); deps.pushUrl(); }
  function racingRecordInput() { racingRecordPage.value = 1; deps.pushUrl(recordInputActive); recordInputActive = true; }
  const racingCourseGroups = deps.computed(() => {
    const groups = new Map(), totals = new Map();
    for (const row of racingRecordFiltered.value) if (row.event_id) totals.set(row.event_id, (totals.get(row.event_id) || 0) + 1);
    for (const row of racingRecords.value) {
      if (!row.event_id) continue;
      if (!groups.has(row.event_id)) groups.set(row.event_id, { id: row.event_id, title: row.event_name || row.race, total: totals.get(row.event_id), rows: [] });
      groups.get(row.event_id).rows.push(row);
    }
    for (const group of groups.values()) group.rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return [...groups.values()].sort((a, b) => (b.rows[0]?.date || '').localeCompare(a.rows[0]?.date || ''));
  });
  const racingCourseSingles = deps.computed(() => racingRecords.value.filter(row => !row.event_id).slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')));
  const racingCourseGroupOpen = id => racingCourseOpen.value.includes(id);
  function racingToggleCourseGroup(id) { finishRecordInput(); racingCourseOpen.value = racingCourseGroupOpen(id) ? racingCourseOpen.value.filter(value => value !== id) : [...racingCourseOpen.value, id]; deps.pushUrl(); }
  const racingRecordHref = row => racingHref('races', row.id || row.race_id, row.row_id ? { row: String(row.row_id) } : {});
  const racingResultDetails = deps.computed(() => {
    const result = racingKind.value === 'races' ? racingContent.value : null;
    return Object.fromEntries((result?.entrants || []).map(row => {
      const labels = {
        frame: result.country === '日本' ? '框号' : '档位', number: '马号',
        weight: row.weight_unit === 'lb' ? '负重（磅）' : '负重（公斤）',
        sex_age: '性龄', passing: '通过顺序', last_3f: '末段用时（秒）',
        bodyweight: row.bodyweight_unit === 'lb' ? '马体重（磅）' : '马体重（公斤）',
        trainer_name: '调教师', result_note: '结果说明',
      };
      const fields = Object.entries(labels).filter(([key]) => row[key] != null && !['', '-', '—'].includes(row[key]));
      if (row.odds_format === 'fractional' && row.odds_fractional) fields.unshift(['odds_fractional', '赔率制式']);
      return [row.row_id, fields];
    }));
  });
  function racingRestoreLocation() {
    Vue.nextTick(() => {
      if (racingCardId.value) document.querySelector('.racing-sheet .sheet-close')?.focus({ preventScroll: true });
      else if (racingRow.value && !restoreCardFocus) document.getElementById('race-row-' + racingRow.value)?.scrollIntoView({ block: 'center' });
      else if (racingHonorId.value) {
        const id = racingHonorId.value;
        const element = document.getElementById('honor-' + id);
        if (element) {
          if ('open' in element) element.open = true;
          window.requestAnimationFrame(() => {
            if (racingHonorId.value === id && element.isConnected !== false) element.scrollIntoView({ block: 'start', behavior: 'smooth' });
          });
        }
      }
      if (restoreCardFocus && !racingCardId.value && returnFocusTarget?.text && returnScroll?.path === window.location.pathname) {
        const root = (returnFocusTarget.row && document.getElementById(returnFocusTarget.row)) || document;
        const target = [...root.querySelectorAll('button')].find(button => button.textContent.trim() === returnFocusTarget.text);
        if (target) {
          target.focus({ preventScroll: true });
          if (returnScroll) window.scrollTo({ left: returnScroll.x, top: returnScroll.y, behavior: 'instant' });
          restoreCardFocus = false;
        }
      }
    });
  }
  function racingHonor(id) {
    racingHonorId.value = id;
    racingSetTab('profile');
    Vue.nextTick(() => {
      const element = document.getElementById('honor-' + id);
      if (element) element.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }
  async function loadRacingPedigree() {
    racingPedigreeError.value = '';
    const cid = racingDetail.value?.cid;
    if (!cid) return;
    await deps.loadHorsesListData?.({ scope: 'index' });
    if (deps.pedigreeStatus.value !== 'ready') await deps.loadPedigreeData();
    await Vue.nextTick();
    if (!racingActive.value || racingTab.value !== 'pedigree' || racingDetail.value?.cid !== cid || deps.pedigreeStatus.value !== 'ready') return;
    const box = document.getElementById('racing-pedigree');
    if (!box) return;
    if (typeof window.renderBloodGraphInDetail !== 'function') { racingPedigreeError.value = '血统资料加载失败'; return; }
    box.replaceChildren();
    window.renderBloodGraphInDetail(box, cid, { selected: racingNode.value, realHorses: true });
    box.querySelector('iframe')?.classList.add('racing-pedigree');
  }

  return {
    racingHorseImage, racingHorseId, racingAwardLink, racingAwardHref, racingUpdateAwardUrl: () => Vue.nextTick(() => deps.pushUrl(true)),
    racingHubSections, racingHubData, racingAwardsData, racingAwardTab, racingAwardYear, racingAwardTitle, racingAwardOrg, racingAwardDecade, racingAwardDecades, racingAwardOrgClass, racingAwardQuery, racingAwardFiltered, racingAwardGroups, racingAwardVisibleGroups, racingAwardMoreCount, racingAwardShowMore, racingHallScope, racingHallCounts, racingAwardYears,
    racingIsCardDirectory, racingListBusy, racingCheckPhoto,
    racingGradeClass, racingWinClass, racingPlaceKind, racingSurfaceKind, racingMarginKind, racingMoneyParts,
    racingPodium, racingCareerBar, racingHeroBadges, racingHorseVideos,
    racingSimpleHonors, racingDetailedHonors, racingProfileExtraImages,
    racingCardPedigreeFilter, racingToggleCardPedigreeExpand,
    racingCardGraph, racingCardHoverKey, racingCardActiveNodeSet, racingCardEdgeActive,
    racingCardSex, racingCardCoreFacts,
    racingFailedCover, racingHeroFacts, racingProfileFacts, racingProfileParagraphs, racingProfileChapters, racingSources, racingReplaySources, racingReferenceSources,
    racingDirectoryTags, racingOriginalNameList, racingThumbFallback, racingTrackModel,
    racingCardId, racingCardError, racingCardLoading, racingCardStack, racingCardBack,
    racingPedigreeError, racingFiltered, racingRecordsFiltered, racingSectionLabel, racingClearQuery, racingClearSearch, racingClearRecords,
    racingSummaryOpen, racingToggleSummary, racingPrizesOpen, racingTogglePrizes,
    racingActive, racingKind, racingAccountKind, racingDetail, racingTargetId, racingContent, racingCover, racingAnime, racingList, racingTotal,
    racingPage, racingPageCount, racingPages, racingQuery, racingQueryInput, racingTab, racingRole, racingRow, racingCard,
    racingError, racingLoading, racingFilters, racingFilter, racingLabel, racingTabs, racingPath, racingHref,
    racingIsRoute, loadRacingRoute, restoreRacingState, resetRacing, racingLink, racingSetTab, racingFactHref, racingSetRole,
    racingToggleRow, racingResultDetails, racingResultMissing, racingCardParents, racingOpenCard, racingCloseCard, racingSearch, racingNumber, racingMoney, racingHonor, loadRacingPedigree,
    racingRecordQuery, racingRecordHorse, racingRecordYear, racingRecordDecade, racingRecordDecades, racingRecordPlace, racingRecordPage, racingRecordOptions,
    racingRecordFiltered, racingRecordCount, racingRecords, racingRecordPages, racingRecordSearch, racingRecordInput,
    racingRecordFinishInput: finishRecordInput,
    racingCourseGroups, racingCourseSingles, racingCourseGroupOpen, racingToggleCourseGroup, racingRecordHref, racingRestoreLocation,
    start() {
      window.addEventListener('keydown', event => {
        if (!racingCardId.value) return;
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          racingCloseCard();
          return;
        }
        if (event.key !== 'Tab') return;
        const panel = document.querySelector('.racing-sheet .sheet-panel');
        if (!panel) return;
        const stops = [...panel.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')]
          .filter(node => node.tabIndex >= 0 && !node.matches(':disabled') && node.getClientRects().length);
        const active = document.activeElement;
        const first = stops[0], last = stops.at(-1);
        if (!stops.includes(active) || active === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last || panel : first || panel).focus();
        }
      });
      window.addEventListener('message', event => {
        const frame = document.querySelector('.racing-pedigree');
        if (!racingActive.value || event.origin !== window.location.origin || event.source !== frame?.contentWindow || event.data?.sample !== racingDetail.value?.cid) return;
        if (event.data.type === 'uma-pedigree-selection' && racingNode.value !== String(event.data.node || '')) {
          racingNode.value = String(event.data.node || ''); deps.pushUrl();
        }
      });
    },
  };
}
