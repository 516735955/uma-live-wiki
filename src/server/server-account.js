'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { isIP } = require('node:net');
const routes = require('../shared/route-utils.js');
const { openAccountStore, sessionSeconds } = require('./account-store.js');
const { createAccountCatalog, validEntity, validEntityId } = require('./account-catalog.js');
const { battleRoster, characterAliases } = require('../battle/server/battle-catalog.js');
const { accountChallenges, solveAccountChallenge } = require('./account-challenge.js');
const { createEditorial, schema, validatePatch } = require('./editorial-overrides.js');

const API = '/api/account';
const maxBody = 96 * 1024;
const maxPlaylistBody = 512 * 1024;
const avatarRaw = 12 * 1024 * 1024;
const avatarBody = Math.ceil(avatarRaw / 3) * 4 + 1024;
const avatarFilename = /^[a-f0-9]{32}\.webp$/;
const reviewStatuses = new Set(['received', 'checking', 'needs_info', 'accepted', 'closed']);
const categories = new Set(['k1', 'k2', 'k3', 'k4', 'k5', 'k6']);
const defaultMaintainers = ['516735955@qq.com', 'alaemiryoung@163.com'];

class AccountError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function check(condition, status, message) {
  if (!condition) throw new AccountError(status, message);
}

function clean(value, max) {
  check(value == null || typeof value === 'string' && value.length <= max && !value.includes('\0'), 400, '请检查填写内容和长度。');
  return value?.trim() || '';
}

// Display names are deliberately narrow: Unicode letters/numbers (including Han), 1–8 code points.
// Whitespace, punctuation, emoji and control characters are rejected instead of silently rewritten.
const { nicknamePattern: displayNamePattern } = require('../web/frontend/nickname.js');
function displayName(value, { optional = false } = {}) {
  if (optional && value === '') return '';
  check(typeof value === 'string' && displayNamePattern.test(value), 400, '名称需为 1 到 8 个中文、字母或数字，不能包含空格或符号。');
  return value;
}

function emailAddress(value) {
  const email = clean(value, 254).toLowerCase();
  check(/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email), 400, '请填写有效的邮箱地址。');
  return email;
}

function sourceLink(value) {
  const raw = clean(value, 1000);
  if (!raw) return '';
  let url;
  try { url = new URL(raw); } catch {}
  check(url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, 400, '来源请填写完整的网页链接。');
  return url.href;
}

function validatePlaylistTracks(tracks) {
  check(tracks == null || Array.isArray(tracks), 400, '曲目列表格式无效。');
  if (!tracks) return;
  check(tracks.length <= 1000, 400, '一次添加的曲目过多。');
  for (const track of tracks) {
    check(track && typeof track === 'object' && !Array.isArray(track), 400, '曲目资料无效。');
    check(String(track.songId || track.id || '').length <= 160 && String(track.versionId || '').length <= 180, 400, '曲目编号无效。');
    check(JSON.stringify(track).length <= 16 * 1024, 400, '单首曲目资料过大。');
    for (const key of ['url', 'sourceUrl', 'cover']) if (track[key]) {
      let parsed;
      try {
        const value = String(track[key]);
        parsed = value.startsWith('/') && !value.startsWith('//')
          ? new URL(value, 'https://wiki.invalid') : new URL(value);
      } catch { /* Reject malformed track resources below. */ }
      check(parsed && ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password, 400, '资源地址无效。');
    }
  }
}

function validateLikedTracks(tracks) {
  check(Array.isArray(tracks) && tracks.length <= 1000, 400, '喜欢歌曲列表无效。');
  validatePlaylistTracks(tracks);
  for (const track of tracks) check(typeof track.songId === 'string' && track.songId.length > 0, 400, '歌曲编号无效。');
}
function validateLikedRecording(snapshot, songId, track) {
  const song = snapshot.songsById.get(songId);
  check(song, 404, '该歌曲已调整。');
  if (track) {
    check(track.songId === songId, 400, '歌曲编号不一致。');
    check(!track.versionId || song.versions?.some(version => version.id === track.versionId),
      400, '这段录音不属于当前歌曲。');
  }
}
function validatePlaylistCover(value) {
  if (value == null || value === '') return;
  check(typeof value === 'string' && value.length <= 170000, 400, '歌单封面过大。');
  if (value.startsWith('data:')) {
    const match = value.match(/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/);
    check(match, 400, '歌单封面格式无效。');
    check(Buffer.byteLength(match[2], 'base64') <= 120 * 1024, 400, '歌单封面不能超过 120 KB。');
    return;
  }
  let url;
  try { url = new URL(value, 'https://wiki.invalid'); } catch {}
  check(url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password, 400, '歌单封面地址无效。');
}

function validatePlaylistImportId(value) {
  if (value == null || value === '') return '';
  check(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(value), 400, '导入来源编号无效。');
  return value;
}

function sitePage(value, origin) {
  const raw = clean(value, 1500);
  let url;
  try { url = new URL(raw, origin); } catch {}
  check(raw && url && url.origin === origin && (routes.isPagePath(url.pathname) || parseAtomicTarget(url.pathname)) &&
    !url.username && !url.password && !url.pathname.startsWith('/zh-Hans/account'),
  400, '请填写本站的相关资料页面地址。');
  return url.pathname + url.search + url.hash;
}

const atomicKinds = {
  'database/characters': 'character', 'database/voice-actors': 'voice',
  'music/songs': 'song', 'music/albums': 'album', events: 'event',
  'database/anime': 'anime', 'database/horses': 'horse', 'database/venues': 'venue', news: 'news',
  'database/race-series': 'racing_event', 'database/racing-people': 'racing_person',
  'database/jockeys': 'racing_person', 'database/trainers': 'racing_person',
  'database/farms': 'racing_farm', 'database/clubs': 'racing_club', 'database/racecourses': 'racing_course',
};

function parseAtomicTarget(pagePath) {
  if (typeof pagePath !== 'string' || !pagePath.startsWith('/') || pagePath.startsWith('//')) return null;
  const pathname = pagePath.split(/[?#]/, 1)[0].replace(/\/+$/, '');
  const localized = pathname.startsWith(routes.prefix + '/') ? pathname : routes.prefix + pathname;
  const segments = localized.slice(routes.prefix.length + 1).split('/');
  const groupSize = ['database', 'music'].includes(segments[0]) ? 2 : 1;
  const group = segments.slice(0, groupSize).join('/');
  const kind = Object.hasOwn(atomicKinds, group) ? atomicKinds[group] : null;
  if (!kind || !segments[groupSize] || !routes.isPagePath(localized)) return null;
  let entity;
  try { entity = decodeURIComponent(segments[groupSize]); } catch { return null; }
  return validEntityId(entity) ? { kind, entity } : null;
}

function withTargets(rows) {
  return rows.map(row => ({ ...row, target: parseAtomicTarget(row.page) }));
}

function clientKey(value) {
  check(typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value), 400, '请重新提交表单。');
  return value;
}

async function jsonBody(req, limit = maxBody, overflowStatus = 413) {
  check(req.headers['content-type']?.split(';')[0].trim() === 'application/json', 415, '请使用本站表单提交。');
  check(Number(req.headers['content-length'] || 0) <= limit, overflowStatus, '提交内容过长。');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) {
      req.resume();
      throw new AccountError(overflowStatus, '提交内容过长。');
    }
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  check(body && typeof body === 'object' && !Array.isArray(body), 400, '请求内容格式错误。');
  return body;
}

async function normalizeAvatar(image) {
  const match = typeof image === 'string' && /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/]+={0,2})$/i.exec(image);
  check(match, 400, '请选择有效的图片。');
  const bytes = Buffer.from(match[1], 'base64');
  check(bytes.length && bytes.length <= avatarRaw && bytes.toString('base64') === match[1],
    400, '请选择不超过 12 MB 的有效图片。');
  const filename = createHash('sha256').update(bytes).digest('hex').slice(0, 32) + '.webp';
  const webp = await new Promise((resolve, reject) => {
    const child = execFile('python3', [path.join(__dirname, '..', '..', 'pipelines', 'media', 'account_avatar.py')],
      { encoding: 'buffer', timeout: 10000, maxBuffer: 512 * 1024 }, (error, stdout) => {
        if (!error) resolve(stdout);
        else reject(error.code === 2 ? new AccountError(400, '请选择有效的图片。') : error);
      });
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
  return { filename, webp };
}

function escapeMailHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function renderMailShell({ badge, title, summary, content, footer }) {
  return `<!doctype html>
<html lang="zh-Hans">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:28px 16px;background:#f3f5fb;font-family:'PingFang SC','Hiragino Sans GB','Microsoft YaHei',system-ui,-apple-system,sans-serif;color:#161f3d;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e1e6f4;box-shadow:0 12px 32px rgba(22,36,92,0.08);">
    <tr>
      <td style="padding:22px 28px;background:linear-gradient(135deg,#3157ed 0%,#213aa8 100%);color:#ffffff;">
        <div style="font-size:17px;font-weight:800;letter-spacing:0.08em;line-height:1.25;">赛马娘演出综合站</div>
        <div style="margin-top:4px;font-size:11px;font-weight:700;letter-spacing:0.18em;color:rgba(255,255,255,0.82);">UMAMUSUME LIVE WIKI</div>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 28px 24px;">
        ${badge ? `<div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#edf2fc;color:#213aa8;font-size:12px;font-weight:700;">${badge}</div>` : ''}
        <h1 style="margin:14px 0 8px;font-size:21px;font-weight:700;color:#161f3d;line-height:1.35;">${title}</h1>
        <p style="margin:0 0 20px;font-size:14px;line-height:1.7;color:#525f7d;">${summary}</p>
        ${content}
      </td>
    </tr>
    <tr>
      <td style="padding:14px 28px 18px;border-top:1px solid #eef1f8;background:#fafbfe;font-size:12px;color:#7b87a3;text-align:center;">
        ${footer}
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function renderVerificationEmail(code) {
  return renderMailShell({
    badge: '邮箱安全验证',
    title: '你的登录验证码',
    summary: '请在页面中输入以下 6 位数字验证码完成登录或首次注册。验证码将在 <strong style="color:#161f3d;">10 分钟</strong> 内有效。',
    content: `<div style="padding:20px 16px;border-radius:14px;background:#f7f9fe;border:1px solid #d5dff8;text-align:center;">
          <span style="font-size:34px;font-weight:800;letter-spacing:10px;color:#3157ed;font-variant-numeric:tabular-nums;padding-left:10px;">${escapeMailHtml(code)}</span>
        </div>
        <p style="margin:20px 0 0;font-size:13px;line-height:1.65;color:#7b87a3;">请勿向任何人转发此验证码。若非本人操作，直接忽略本邮件即可，你的账号安全不受影响。</p>`,
    footer: '赛马娘演出综合站 · 非官方演出与音乐资料库',
  });
}

function renderUpdateEmail({ title, summary, items, footer }) {
  const safeItems = Array.isArray(items) ? items : [];
  const list = safeItems.map(item => `<div style="margin:0 0 10px;padding:14px 16px;border-radius:14px;background:#f7f9fe;border:1px solid #d5dff8;">
          <div style="font-size:13px;font-weight:700;line-height:1.5;color:#213aa8;">${escapeMailHtml(item?.label)}</div>
          <div style="margin-top:4px;font-size:14px;line-height:1.7;color:#525f7d;overflow-wrap:anywhere;word-break:break-word;">${escapeMailHtml(item?.text).replace(/\n/g, '<br>')}</div>
        </div>`).join('');
  return renderMailShell({
    badge: '站内更新',
    title: escapeMailHtml(title),
    summary: escapeMailHtml(summary),
    content: list,
    footer: escapeMailHtml(footer || '赛马娘演出综合站 · 非官方演出与音乐资料库'),
  });
}

async function sendSiteMail(key, from, message, idempotencyKey) {
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', headers, body: JSON.stringify({ from, ...message }),
    signal: AbortSignal.timeout(9000),
  });
  if (response.body) await response.body.cancel();
  if (!response.ok) throw new Error('mail delivery unavailable');
}

function createCodeMailer(key, from) {
  return (email, code) => sendSiteMail(key, from, {
    to: [email], subject: '赛马娘演出综合站 · 登录验证码', html: renderVerificationEmail(code),
    text: '你的赛马娘演出综合站登录验证码是 ' + code + '，10 分钟内有效。若非本人操作，可忽略本邮件。',
  });
}

function accountConfig(env, root) {
  if (env.UMA_ACCOUNT_ENABLED !== '1') return null;
  const config = {
    origin: env.UMA_ACCOUNT_ORIGIN,
    file: env.UMA_ACCOUNT_DB,
    secret: env.UMA_ACCOUNT_SECRET,
    mailKey: env.UMA_ACCOUNT_MAIL_KEY,
    from: env.UMA_ACCOUNT_MAIL_FROM,
    initialMaintainerPassword: env.NODE_ENV === 'production' ? '' : env.UMA_ACCOUNT_DEFAULT_ADMIN_PASSWORD || '',
    turnstileSiteKey: env.UMA_ACCOUNT_TURNSTILE_SITE_KEY || '',
    turnstileSecret: env.UMA_ACCOUNT_TURNSTILE_SECRET || '',
    maintainers: new Set([
      ...defaultMaintainers,
      ...(env.UMA_ACCOUNT_MAINTAINERS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean),
    ]),
    production: env.NODE_ENV === 'production',
  };
  let url;
  try { url = new URL(config.origin); } catch {}
  const secure = url?.protocol === 'https:';
  const local = url?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if (Boolean(config.turnstileSiteKey) !== Boolean(config.turnstileSecret)) throw new Error('Turnstile requires both site key and secret');
  if (Boolean(config.mailKey) !== Boolean(config.from)) throw new Error('Account mail requires both the API key and sender');
  if (url?.origin !== config.origin || !(secure || !config.production && local) ||
      !config.file || !path.isAbsolute(config.file) || !config.secret || Buffer.byteLength(config.secret) < 32) {
    throw new Error('Account service configuration is incomplete');
  }
  fs.mkdirSync(path.dirname(config.file), { recursive: true, mode: 0o700 });
  const filePath = path.join(fs.realpathSync(path.dirname(config.file)), path.basename(config.file));
  const relative = path.relative(root, fs.existsSync(filePath) ? fs.realpathSync(filePath) : filePath);
  if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
    throw new Error('Account database must be outside the public site tree');
  }
  if (fs.existsSync(filePath) && fs.lstatSync(filePath).isSymbolicLink()) throw new Error('Account database must not be a symlink');
  return { ...config, file: filePath, secure };
}

function createAccountService({ config, catalogStore, animeStore, horseStore, racingStore, dataDir, loadNews, sendCode, updates,
  clock = () => Math.floor(Date.now() / 1000) }) {
  const store = config ? openAccountStore(config.file, config.secret, clock) : null;
  if (store) store.seedAccounts(defaultMaintainers, config.initialMaintainerPassword);
  const editorial = createEditorial({ store, dataDir, catalogStore, animeStore, horseStore, racingStore, loadNews });
  const challenges = store && accountChallenges(config.secret, clock, store.consumeChallenge);
  const catalog = config ? createAccountCatalog({ catalogStore, editorial }) : null;
  const deliver = sendCode || (config?.mailKey && createCodeMailer(config.mailKey, config.from));
  const cookieName = config?.secure ? '__Host-uma_session' : 'uma_local_session';
  const avatarDir = config && path.join(path.dirname(config.file), 'avatars');
  const { canPick } = battleRoster(dataDir);
  const character = row => ({
    id: row.id, zh: row.zh || '', ja: row.ja || '', image: row.av || row.img || '', color: row.main || '',
    role: row.role_type || '', en:row.en, aliases:characterAliases(row), cv:row.cv, cv_zh:row.cv_zh,
  });
  const characterFor = (characters, id) => {
    const row = characters.get(id);
    return row && character(editorial.apply('character', row));
  };
  async function profile(user) {
    if (!user) return null;
    const avatarKind = user.avatar_kind;
    const avatarValue = user.avatar_value;
    const characters = user.oshi_character || avatarKind === 'character' ? (await catalogStore.get()).charactersById : null;
    const oshi = characters && characterFor(characters, user.oshi_character);
    const { id, zh, image, color, role } = oshi || {};
    const avatar = avatarKind === 'upload' && avatarFilename.test(avatarValue) ? API + '/avatar/' + avatarValue
      : avatarKind === 'character' ? characterFor(characters, avatarValue)?.image || '' : '';
    return { id: user.id, email: user.email, nickname: user.game_nickname || user.nickname || '', gameNickname: user.game_nickname || user.nickname || '',
      subscriptionsEnabled: store.subscriptionsEnabled(user.id),
      maintainer: config.maintainers.has(user.email), hasPassword: user.has_password,
      avatar, avatarKind, avatarValue, oshi: oshi ? { id, zh, image, color, role } : null };
  }

  function cleanupAvatar(filename) {
    if (!avatarFilename.test(filename)) return;
    try {
      store.removeUnusedAvatar(filename, () => fs.rmSync(path.join(avatarDir, filename), { force: true }));
    } catch (error) {
      console.error('[account] avatar cleanup unavailable', error.code || 'error');
    }
  }

  function publishAvatar(filename, webp) {
    fs.mkdirSync(avatarDir, { recursive: true, mode: 0o700 });
    const destination = path.join(avatarDir, filename);
    if (fs.existsSync(destination)) return;
    const temporary = path.join(avatarDir, '.' + randomUUID());
    try {
      fs.writeFileSync(temporary, webp, { mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, destination);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  const tokenFor = req => {
    const values = (req.headers.cookie || '').split(';').map(part => part.trim())
      .filter(part => part.startsWith(cookieName + '=')).map(part => part.slice(cookieName.length + 1));
    return values.length === 1 && /^[a-zA-Z0-9_-]{43}$/.test(values[0]) ? values[0] : '';
  };
  async function resolveAccount(req) {
    const user = store?.userForToken(tokenFor(req));
    if (!user) return null;
    const details = await profile(user);
    return { id: user.id, nickname: details.gameNickname || details.nickname || '', accountNickname: details.nickname || '',
      gameNickname: details.gameNickname || '', avatarUrl: details.avatar, favoriteCharacterId: details.oshi?.id ?? null };
  }
  const cookie = (token, seconds) => cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds +
    (config.secure ? '; Secure' : '');

  function eligible({kind, entity}) {
    return kind === 'event' || kind === 'character' || kind === 'voice' ||
      (kind === 'category' && entity === 'all');
  }

  async function personalState(user) {
    const likedSongs = store.likedSongs(user.id);
    const stored = store.personal(user.id);
    const subscriptionsEnabled = store.subscriptionsEnabled(user.id);
    if (!stored.length && !subscriptionsEnabled) return { items: [], likedSongs, notifications: [], newsSubscribed:false };
    const data = await catalog.snapshot();
    const rows = stored.filter(row => row.kind !== 'event' || data.find('event', row.entity));
    const subscriptions = subscriptionsEnabled ? store.activeSubscriptions(user.id) : [];
    const subscribed = new Set(subscriptions.map(row => row.kind + ':' + row.entity));
    const newsSubscribed = subscriptionsEnabled && subscribed.has('category:all');

    const now = new Date(clock() * 1000);
    const reads = store.reads(user.id);
    const notifications = data.notices(rows, reads, now);
    if (subscriptions.length) {
      const extra = await updates().notices(subscriptions,reads,now);
      const existing = new Set(notifications.map(n => n.id));
      notifications.push(...extra.filter(n => !existing.has(n.forItem)));
      notifications.sort((a,b) => {
        if (a.status === 'news' && b.status === 'news') return b.date.localeCompare(a.date);
        if (a.status === 'news' || b.status === 'news') return a.status === 'news' ? 1 : -1;
        return a.date.localeCompare(b.date);
      });
    }
    return {
      items: rows.map(row => ({ ...row, subscribed: subscriptionsEnabled && subscribed.has(row.kind + ':' + row.entity),
        ...(data.find(row.kind, row.entity) || { title: '资料已调整', href: '', image: '', subtitle: '' }) })),
      likedSongs,
      notifications,
      newsSubscribed,
    };
  }

  async function handle(req, res, pathname, query) {
    const route = pathname.slice(API.length);
    const send = (status, data) => {
      if (res.destroyed) return;
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify(data));
    };
    try {
      const token = tokenFor(req);
      const method = req.method;
      if (route === '/session' && method === 'GET') return send(200, {
        enabled: !!store, emailLogin: Boolean(deliver), user: await profile(store?.userForToken(token)),
        turnstileSiteKey: config?.turnstileSiteKey || '',
      });
      if (route === '/editorial/all' && method === 'GET') {
        return send(200, { overrides: editorial.snapshot().rows });
      }
      // Music comments are readable without an account. Writes remain behind the
      // normal account session below so the public player can render immediately.
      if (method === 'GET' && route === '/music-comments') {
        const songId = clean(query.get('song_id'), 160);
        check(songId, 400, '歌曲编号无效。');
        return send(200, store ? store.comments(songId, {
          before: query.get('before') || Number.MAX_SAFE_INTEGER,
          limit: Number(query.get('limit') || 30), sort: query.get('sort') === 'hot' ? 'hot' : 'new', user: store.userForToken(token)?.id || 0,
        }) : { items: [], next: null });
      }
      check(store, 503, '登录功能暂未开放。');
      if (method === 'POST' && (route === '/send-code' || route === '/verify')) {
        check(deliver, 503, '邮箱验证码登录暂未开放。');
      }
      if (method === 'GET' && route === '/characters') {
        const { charactersById } = await catalogStore.get();
        const state = editorial.snapshot();
        return send(200, { items: [...charactersById.values()].map(row =>
          ({ ...character(editorial.apply('character', row, row.id, state)), canPick: canPick(row) })) });
      }
      if (method === 'GET' && route.startsWith('/avatar/')) {
        const filename = route.slice('/avatar/'.length);
        check(filename.length === 37 && avatarFilename.test(filename), 404, '头像不存在。');
        let webp;
        try { webp = await fs.promises.readFile(path.join(avatarDir, filename)); } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          throw new AccountError(404, '头像不存在。');
        }
        res.writeHead(200, {
          'Content-Type': 'image/webp',
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        });
        return res.end(webp);
      }
      const forwarded = req.headers['x-real-ip'];
      const peer = config.production && ['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(req.socket.remoteAddress) &&
        typeof forwarded === 'string' && isIP(forwarded) ? forwarded : req.socket.remoteAddress || 'unknown';
      if (method === 'GET' && route === '/challenge') return send(200, challenges.issue(peer));
      let body = {};
      if (method !== 'GET') {
        check(req.headers.origin === config.origin &&
          (req.headers['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'same-origin'), 403, '请从本站页面提交。');
        if (method === 'POST' && route === '/avatar') {
          check(store.userForToken(token), 401, '请先登录。');
          body = await jsonBody(req, avatarBody, 400);
        } else {
          body = await jsonBody(req, route.startsWith('/playlists') || route === '/likes/import' ? maxPlaylistBody : maxBody);
        }
      }
      if (method === 'POST' && ['/send-code', '/verify', '/login-password'].includes(route)) {
        check(challenges.verify(body.proof, peer), 400, '安全验证未通过或已过期，请重试。');
        if (config.turnstileSecret) {
          const response = body.turnstileToken;
          check(typeof response === 'string' && response.length > 0 && response.length <= 2048, 400, '请完成安全验证。');
          let result;
          try {
            const verification = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
              method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
              body: new URLSearchParams({ secret: config.turnstileSecret, response, remoteip: peer }),
            });
            if (!verification.ok) throw new Error('Siteverify unavailable');
            result = await verification.json();
          } catch {
            throw new AccountError(503, '安全验证暂时不可用，请稍后重试。');
          }
          check(result?.success === true && result.hostname === new URL(config.origin).hostname, 400, '安全验证未通过，请重试。');
        }
      }
      if (method === 'POST' && route === '/send-code') {
        const email = emailAddress(body.email);
        const issue = store.issueCode(email, peer);
        check(issue, 429, '请求过于频繁，请稍后再试。');
        try { await deliver(email, issue.code); } catch {
          store.invalidateCode(issue);
          throw new AccountError(503, '验证码暂时无法发送，请稍后重试。');
        }
        return send(200, { sent: true });
      }
      if (method === 'POST' && route === '/verify') {
        const email = emailAddress(body.email);
        check(typeof body.code === 'string' && /^\d{6}$/.test(body.code), 400, '请输入六位验证码。');
        check(body.password == null || typeof body.password === 'string', 400, '密码格式不正确。');
        const initialPassword = body.password ?? '';
        if (initialPassword) check(initialPassword.length >= 6 && initialPassword.length <= 128 && !initialPassword.includes('\0'), 400, '密码长度需在 6 到 128 位之间。');
        const result = store.verifyCode(email, body.code, peer, token, initialPassword);
        check(!result?.limited, 429, '请求过于频繁，请稍后再试。');
        check(result, 400, '验证码错误、已过期或已用过。');
        res.setHeader('Set-Cookie', cookie(result.token, sessionSeconds));
        return send(200, { user: await profile(result.user) });
      }
      if (method === 'POST' && route === '/login-password') {
        const email = emailAddress(body.email);
        const password = typeof body.password === 'string' ? body.password : '';
        check(password.length >= 1 && password.length <= 128 && !password.includes('\0'), 400, '请输入密码。');
        const result = store.loginWithPassword(email, password, peer, token);
        if (result?.retryAfter) res.setHeader('Retry-After', result.retryAfter);
        check(!result?.limited, 429, '密码尝试次数过多，请稍后再试。');
        check(result, 401, '邮箱或密码不正确。');
        res.setHeader('Set-Cookie', cookie(result.token, sessionSeconds));
        return send(200, { user: await profile(result.user) });
      }
      if (method === 'POST' && route === '/logout') {
        store.revoke(token);
        res.setHeader('Set-Cookie', cookie('', 0));
        return send(200, { ok: true });
      }
      const user = store.userForToken(token);
      check(user, 401, '请先登录。');
      if (route === '/playlists' && method === 'GET') return send(200, { items: store.playlists(user.id) });
      if (route === '/playlists' && method === 'POST') {
        check(
          typeof body.name === 'string' && body.name.trim() && body.name.trim().length <= 80,
          400,
          '歌单名称无效。',
        );
        validatePlaylistTracks(body.tracks);
        validatePlaylistCover(body.cover);
        const importId = validatePlaylistImportId(body.importId);
        if (importId) {
          const result = store.importPlaylist(user.id, { ...body, importId });
          return send(result.created ? 201 : 200, { playlist: result.playlist, imported: result.created });
        }
        return send(201, { playlist: store.createPlaylist(user.id, body) });
      }
      const playlistMatch = route.match(/^\/playlists\/(\d+)$/);
      const playlistItemsMatch = route.match(/^\/playlists\/(\d+)\/items$/);
      const playlistReorderMatch = route.match(/^\/playlists\/(\d+)\/reorder$/);
      const playlistMoveMatch = route.match(/^\/playlists\/(\d+)\/move$/);
      if (playlistMatch) {
        const id = Number(playlistMatch[1]);
        const existing = store.playlist(user.id, id);
        check(existing, 404, '歌单不存在。');
        check(!existing.system_key || method === 'GET', 409, '系统歌单只能通过喜欢操作维护。');
        if (method === 'GET') return send(200, { playlist: existing });
        if (method === 'PATCH') {
          validatePlaylistCover(body.cover);
          return send(200, { playlist: store.updatePlaylist(user.id, id, body) });
        }
        if (method === 'DELETE') {
          check(store.deletePlaylist(user.id, id), 404, '歌单不存在。');
          return send(200, { ok: true });
        }
      }
      if (playlistItemsMatch || playlistReorderMatch) {
        const targetPlaylist = store.playlist(user.id, Number((playlistItemsMatch || playlistReorderMatch)[1]));
        check(targetPlaylist, 404, '歌单不存在。');
        check(!targetPlaylist.system_key, 409, '系统歌单只能通过喜欢操作维护。');
      }
      if (playlistMoveMatch && method === 'POST') {
        check(Number.isInteger(body.targetId) && body.targetId > 0, 400, '目标歌单无效。');
        check(Array.isArray(body.ids) && body.ids.length > 0 && body.ids.length <= 1000, 400, '曲目编号无效。');
        const result = store.movePlaylistItems(user.id, Number(playlistMoveMatch[1]), body.targetId, body.ids);
        check(result, 404, '歌单不存在。');
        check(!result.conflict, 409, '不能移动到同一歌单。');
        check(!result.invalid, 409, '曲目已更新，请刷新后重试。');
        return send(200, result);
      }
      if (playlistItemsMatch && method === 'POST') {
        const tracks = Array.isArray(body.tracks) ? body.tracks : [];
        validatePlaylistTracks(tracks);
        const { restorePositions, previousIds } = body;
        if (restorePositions !== undefined) {
          check(Array.isArray(restorePositions) && restorePositions.length === tracks.length &&
            restorePositions.every((pos, i) => Number.isInteger(pos) && pos > 0 && pos <= 2147483647 &&
              (!i || pos > restorePositions[i - 1])), 400, '曲目位置无效。');
        }
        const result = store.addPlaylistItems(user.id, Number(playlistItemsMatch[1]), tracks, {
          replace: body.replace === true, restorePositions, previousIds,
        });
        check(result, 404, '歌单不存在。');
        check(!result.conflict, 409, '歌单已更新，无法撤销。');
        return send(200, { playlist: result });
      }
      if (playlistItemsMatch && method === 'DELETE') {
        check(Array.isArray(body.ids) && body.ids.length <= 1000, 400, '曲目编号无效。');
        const result = store.removePlaylistItems(user.id, Number(playlistItemsMatch[1]), body.ids, true);
        check(result, 404, '歌单不存在。');
        return send(200, result);
      }
      if (playlistReorderMatch && method === 'PUT') {
        check(Array.isArray(body.ids) && body.ids.length <= 1000, 400, '排序编号无效。');
        if (body.previousIds !== undefined)
          check(Array.isArray(body.previousIds) && body.previousIds.length <= 1000, 400, '原始排序编号无效。');
        const result = store.reorderPlaylist(
          user.id,
          Number(playlistReorderMatch[1]),
          body.ids,
          body.previousIds,
          { minimal: body.minimal === true },
        );
        check(result, 404, '歌单已删除');
        check(!result.conflict, 409, '歌单已在其他设备更新，未保存本次排序');
        check(!result?.invalid, 400, '排序编号无效。');
        return send(200, { playlist: result });
      }
      if (route === '/music-comments' && method === 'POST') {
        const snapshot = await catalogStore.get();
        check(typeof body.songId === 'string' && snapshot.songsById?.has(body.songId), 404, '歌曲不存在。');
        if (body.recordingId) {
          const song = snapshot.songsById.get(body.songId);
          check(
            song.versions?.some((version) => version.id === body.recordingId),
            400,
            '这段录音不属于当前歌曲。',
          );
        }
        const result = store.addComment(user.id, body);
        check(!result.rejected, 400, result.rejected || '评论未通过安全检查。');
        check(!result.limited, 429, '评论过于频繁，请稍后再试。');
        return send(201, result);
      }
      const commentLike = route.match(/^\/music-comments\/(\d+)\/like$/);
      const commentReport = route.match(/^\/music-comments\/(\d+)\/report$/);
      const commentDelete = route.match(/^\/music-comments\/(\d+)$/);
      if (commentLike && method === 'PUT')
        return send(200, { ok: store.likeComment(user.id, Number(commentLike[1]), body.value !== false) });
      if (commentReport && method === 'POST')
        return send(201, { ok: store.reportComment(user.id, Number(commentReport[1]), clean(body.reason, 200)) });
      if (commentDelete && method === 'DELETE')
        return send(200, { ok: store.deleteComment(user.id, Number(commentDelete[1])) });
      if (route === '/music-comments/moderation' && method === 'PUT') {
        check(config.maintainers.has(user.email), 403, '仅维护者可以审核评论。');
        check(['visible', 'hidden', 'deleted'].includes(body.status), 400, '审核状态无效。');
        check(Number.isInteger(Number(body.id)), 400, '评论编号无效。');
        return send(200, {
          ok: store.moderateComment(Number(body.id), body.status, user.id, clean(body.reason, 500)),
        });
      }
      if (route === '/music-comments/moderation' && method === 'GET') {
        check(config.maintainers.has(user.email), 403, '仅维护者可以审核评论。');
        const limit = Number(query.get('limit') || 50);
        return send(200, {
          items: store.moderationQueue({ limit }),
          reported: store.reportedComments({ limit }),
          muted: store.mutedUsers(),
        });
      }
      const muteMatch = route.match(/^\/music-comments\/moderation\/users\/(\d+)$/);
      if (muteMatch && method === 'PUT') {
        check(config.maintainers.has(user.email), 403, '仅维护者可以管理静音用户。');
        const target = Number(muteMatch[1]);
        check(target > 0 && target !== user.id, 400, '静音目标无效。');
        if (body.muted === false) return send(200, { ok: store.unmuteUser(target) });
        check(store.muteUser(target, clean(body.reason, 500)), 404, '用户不存在。');
        return send(200, { ok: true });
      }
      if (route === '/editorial' || route.startsWith('/editorial/')) {
        check(config.maintainers.has(user.email), 403, '仅维护者可以编辑。');
        if (method === 'GET' && route === '/editorial/schema') return send(200, schema);
        if (route === '/editorial' && ['GET', 'PUT'].includes(method)) {
          const kind = method === 'GET' ? query.get('kind') : body.kind;
          const rawEntity = method === 'GET' ? query.get('entity') : body.entity;
          check(typeof kind === 'string' && Object.hasOwn(schema, kind) && validEntityId(rawEntity), 400, '资料条目无效。');
          const requested = kind === 'news' && /^[1-9]\d*$/.test(rawEntity) ? 'official-' + rawEntity : rawEntity;
          const base = await editorial.base(kind, requested);
          const entity = kind.startsWith('racing_') || base?.kind === 'horses' ? base?.id || requested : requested;
          if (method === 'GET') {
            return send(200, {
              kind, entity, allowedFields: schema[kind],
              base: editorial.baseValues(kind, base),
              ...store.editorialState(kind, entity),
            });
          }
          check(validatePatch(kind, body.patch), 400, '请检查字段、文字格式和长度。');
          let resolution;
          if (Object.hasOwn(body, 'resolveSubmissionId')) {
            const id = body.resolveSubmissionId;
            check(Number.isSafeInteger(id) && id > 0, 400, '订正记录编号无效。');
            resolution = { id, reply: clean(body.resolveReply, 2000) };
          }
          check(base, 404, '该资料条目不存在。');
          check(store.userForToken(token), 401, '请先登录。');
          const edited = store.editEditorial(kind, entity, body.patch, editorial.baseValues(kind, base), user.email, resolution);
          check(edited, 404, '订正记录不存在。');
          return send(200, { ok: true, ...edited });
        }
        if (method === 'POST' && route === '/editorial/revert') {
          check(Number.isSafeInteger(body.auditId) && body.auditId > 0, 400, '历史记录编号无效。');
          const row = store.auditEntry(body.auditId);
          check(row, 404, '历史记录不存在。');
          check(schema[row.kind]?.some(field => field.key === row.field), 400, '该字段已停止编辑。');
          const base = await editorial.base(row.kind, row.entity);
          check(store.userForToken(token), 401, '请先登录。');
          return send(200, { ok: true, ...store.revertEditorial(row, editorial.baseValues(row.kind, base), user.email) });
        }
      }
      if (method === 'POST' && route === '/password') {
        const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
        check(newPassword.length >= 6 && newPassword.length <= 128 && !newPassword.includes('\0'), 400, '新密码长度需在 6 到 128 位之间。');
        check(currentPassword.length <= 128 && !currentPassword.includes('\0'), 400, '当前密码不正确。');
        const result = store.setPassword(user.id, token, currentPassword, newPassword);
        check(result !== 'mismatch', 400, '当前密码不正确。');
        check(result, 401, '请先登录。');
        res.setHeader('Set-Cookie', cookie(result.token, sessionSeconds));
        return send(200, { ok: true, hasPassword: true });
      }
      if (method === 'GET' && route === '/state') return send(200, await personalState(user));
      if (method === 'GET' && route === '/likes') return send(200, { likedSongs: store.likedSongs(user.id) });
      if (method === 'PUT' && route === '/likes') {
        check(typeof body.songId === 'string' && body.songId.length > 0 && body.songId.length <= 160, 400, '歌曲编号无效。');
        check(typeof body.value === 'boolean', 400, '喜欢状态无效。');
        if (body.track !== undefined) validateLikedTracks([body.track]);
        if (body.value) validateLikedRecording(await catalogStore.get(), body.songId, body.track);
        return send(200, { likedSongs: store.updateLikedSong(user.id, body.songId, body.value, body.track || null) });
      }
      if (method === 'POST' && route === '/likes/import') {
        validateLikedTracks(body.tracks);
        const snapshot = await catalogStore.get();
        for (const track of body.tracks) validateLikedRecording(snapshot, track.songId, track);
        return send(200, { likedSongs: store.importLikedSongs(user.id, body.tracks) });
      }
      if (method === 'PUT' && route === '/subscription-settings') {
        check(typeof body.enabled === 'boolean', 400, '订阅开关无效。');
        store.setSubscriptionsEnabled(user.id, body.enabled);
        return send(200, { user: await profile(store.userForToken(token)) });
      }
      if (route === '/subscriptions' && ['GET','PUT','POST'].includes(method)) {
        const enabled = store.subscriptionsEnabled(user.id);
        if (!enabled && method === 'GET') return send(200, { items: [], calendar: false, enabled: false });
        check(enabled, 409, '订阅功能未启用。');
        const { topicsByKey } = await updates().snapshot();
        check(store.subscriptionsEnabled(user.id), 409, '订阅功能未启用。');
        if (method === 'PUT') {
          const { kind, entity, enabled } = body;
          const allowed = eligible({kind,entity});
          check(typeof kind === 'string' && validEntityId(entity) && typeof enabled === 'boolean' && allowed &&
            (!enabled || topicsByKey.has(kind + ':' + entity)), 400, '订阅对象无效。');
          check(store.subscribe(user.id, [{kind,entity}], enabled), 409, '个人资料已达上限，请先移除不需要的条目。');
        } else if (method === 'POST') {
          check(body.importFavorites === true, 400, '请选择导入收藏。');
          const items = store.personal(user.id);
          store.subscribe(user.id,items.filter(x => x.favorite === 1 && eligible(x) && topicsByKey.has(x.kind + ':' + x.entity)),true);
        }
        const items = store.activeSubscriptions(user.id).map(row => ({
          ...row, title: topicsByKey.get(row.kind + ':' + row.entity) || row.entity
        }));
        return send(200,{ items, calendar:store.hasCalendar(user.id), enabled:true });
      }
      if (method === 'GET' && route === '/calendar') {
        check(store.subscriptionsEnabled(user.id), 409, '订阅功能未启用。');
        const month = query.get('month');
        check(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month), 400, '请选择有效月份。');
        const items = await updates().calendarMonth(store.activeSubscriptions(user.id),month);
        return send(200,{ items, calendarEnabled:store.hasCalendar(user.id) });
      }
      if (method === 'POST' && route === '/calendar') {
        check(typeof body.enabled === 'boolean',400,'请选择生成或撤销。');
        check(body.enabled === false || store.subscriptionsEnabled(user.id), 409, '订阅功能未启用。');
        return send(200,{ path:store.calendarLink(user.id,body.enabled) });
      }
      if (method === 'GET' && route === '/subscription-updates') {
        if (!store.subscriptionsEnabled(user.id)) return send(200, { news: [], calendar: [], enabled: false, calendarEnabled: false });
        const topics = store.activeSubscriptions(user.id);
        return send(200, { ...(await updates().subscriptionUpdates(topics, new Date(clock() * 1000))), enabled: true,
          calendarEnabled: store.hasCalendar(user.id) });
      }
      if (method === 'PUT' && route === '/profile') {
        const patch = {};
        const { charactersById } = await catalogStore.get();
        if (Object.hasOwn(body, 'nickname')) patch.nickname = displayName(body.nickname);
        if (Object.hasOwn(body, 'gameNickname')) patch.game_nickname = displayName(body.gameNickname, { optional: true });
        for (const field of ['oshi', 'avatarCharacter']) {
          if (!Object.hasOwn(body, field)) continue;
          const id = body[field];
          check(id === null || typeof id === 'string' && charactersById.has(id) &&
            (field !== 'oshi' || canPick(charactersById.get(id))), 400, '角色不存在。');
          if (field === 'oshi') patch.oshi_character = id ?? '';
          else Object.assign(patch, { avatar_kind: id === null ? '' : 'character', avatar_value: id ?? '' });
        }
        check(store.userForToken(token), 401, '请先登录。');
        const updated = store.updateProfile(user.id, patch);
        check(updated, 401, '请先登录。');
        cleanupAvatar(updated.previousUpload);
        return send(200, { user: await profile(updated.user) });
      }
      if (method === 'POST' && route === '/avatar') {
        const { filename, webp } = await normalizeAvatar(body.image);
        check(store.userForToken(token), 401, '请先登录。');
        const updated = store.updateProfile(user.id, { avatar_kind: 'upload', avatar_value: filename },
          () => publishAvatar(filename, webp));
        check(updated, 401, '请先登录。');
        cleanupAvatar(updated.previousUpload);
        return send(200, { user: await profile(updated.user) });
      }
      if (method === 'DELETE' && route === '/profile') {
        check(emailAddress(body.email) === user.email, 400, '请填写当前账号的邮箱确认删除。');
        cleanupAvatar(store.removeAccount(user));
        res.setHeader('Set-Cookie', cookie('', 0));
        return send(200, { ok: true });
      }
      if (method === 'GET' && route === '/export') {
        res.setHeader('Content-Disposition', 'attachment; filename="uma-account-data.json"');
        return send(200, { schema: 2, email: user.email, created: user.created, items: store.personal(user.id),
          playlists: store.playlists(user.id), comments: store.userComments(user.id),
          subscriptions:store.subscriptions(user.id), subscriptionsEnabled:store.subscriptionsEnabled(user.id), readNotifications: store.reads(user.id), submissions: store.submissions(user.id) });
      }
      if (method === 'PUT' && route === '/item') {
        const { kind, entity, field, value } = body;
        check(kind !== 'album', 400, '专辑不支持收藏。');
        check(validEntity(kind, entity), 400, '资料条目无效。');
        check(field === 'favorite' && typeof value === 'boolean' && !Object.hasOwn(body, 'follow') &&
          !Object.hasOwn(body, 'progress'), 400, '此条目不支持该操作。');
        const data = await catalog.snapshot();
        const target = value && data.find(kind, entity);
        if (value) {
          check(target, 404, '该资料条目已调整。');
        }
        check(store.updateFavorite(user.id, kind, entity, value),
          409, '个人资料已达上限，请先移除不需要的条目。');
        const state = await personalState(user);
        const item = value ? state.items.find(row => row.kind===kind && row.entity===entity) : null;
        return send(200, { ok: true, item, likedSongs: state.likedSongs, notifications: state.notifications });
      }
      if (method === 'POST' && route === '/notifications/read') {
        const { notifications } = await personalState(user);
        const matches = notifications.filter(item => body.all === true && !item.read || item.id === body.id && item.version === body.version);
        store.markRead(user.id, matches);
        return send(200, { ok: true });
      }
      if (method === 'GET' && route === '/submissions') return send(200, { items: withTargets(store.submissions(user.id)) });
      if (method === 'POST' && route === '/submissions') {
        const description = clean(body.description, 2000);
        check(description && body.agree === true && categories.has(body.category), 400, '请描述订正并勾选使用条款。');
        const id = store.submit(user.id, { key: clientKey(body.key), page: sitePage(body.page, config.origin),
          category: body.category, entry: clean(body.entry, 250), field: clean(body.field, 250),
          description, source: sourceLink(body.source) });
        check(id, 429, '提交数量已达上限，请稍后再试。');
        return send(201, { id });
      }
      const evidence = route.match(/^\/submissions\/(\d{1,14})\/evidence$/);
      if (method === 'POST' && evidence) {
        const description = clean(body.description, 2000);
        const source = sourceLink(body.source);
        check(description || source, 400, '请填写补充说明或来源链接。');
        const status = store.addEvidence(user.id, Number(evidence[1]), { key: clientKey(body.key), description, source });
        check(status !== 'missing', 404, '订正记录不存在。');
        check(status !== 'closed', 409, '此条订正已经结案。');
        check(status !== 'limited', 429, '此条订正的补充记录已达上限。');
        return send(201, { ok: true });
      }
      if (route.startsWith('/review')) {
        check(config.maintainers.has(user.email), 403, '仅维护者可以查看。');
        if (method === 'GET' && route === '/review') {
          const status = query.get('status') || '';
          check(!status || reviewStatuses.has(status), 400, '筛选状态无效。');
          const before = Number(query.get('before') || Number.MAX_SAFE_INTEGER);
          check(Number.isSafeInteger(before) && before > 0, 400, '分页位置无效。');
          const queue = store.queue(status, before);
          return send(200, { ...queue, items: withTargets(queue.items) });
        }
        const review = route.match(/^\/review\/(\d{1,14})$/);
        if (method === 'PUT' && review) {
          check(reviewStatuses.has(body.status), 400, '处理状态无效。');
          check(store.review(Number(review[1]), body.status, clean(body.reply, 2000)), 404, '订正记录不存在。');
          return send(200, { ok: true });
        }
      }
      return send(404, { error: '此账号操作不存在。' });
    } catch (error) {
      if (error.code === 'nickname_unavailable') return send(409, { error: error.message });
      if (error instanceof AccountError) return send(error.status, { error: error.message });
      console.error('[account] request unavailable', error.code || 'error');
      return send(503, { error: '账号服务暂时不可用，请稍后重试。' });
    }
  }
  return { handle, editorial, resolveAccount,
    calendarSubscriptions(token) {
      const owner = store?.calendarOwner(token);
      return owner ? store.activeSubscriptions(owner) : null;
    },
    battlePlayers: store?.battlePlayers, nameTaken: store?.nameTaken, close: () => store?.close() };
}

module.exports = { sendSiteMail, accountConfig, createAccountService, renderVerificationEmail, renderUpdateEmail,
  defaultMaintainers, solveAccountChallenge, parseAtomicTarget };
