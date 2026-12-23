'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { execFileSync, fork } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createServer } = require('node:net');
const http = require('node:http');
const { Duplex } = require('node:stream');
const os = require('node:os');
const path = require('node:path');
const { snapshotAccountDatabase } = require('../../deploy/release/backup-accounts');
const { createAccountCatalog } = require('../../src/server/account-catalog.js');
const { solveAccountChallenge, validProof } = require('../../src/server/account-challenge.js');
const { NewsArchive } = require('../../src/server/news-archive.js');
const { parseAtomicTarget } = require('../../src/server/server-account.js');

const root = path.resolve(__dirname, '..', '..');
const fixtureSecret = 'local-only-test-secret-for-account-review';
const userEmail = 'fan@example.invalid';
const adminEmail = 'maintainer@example.invalid';
const eventId = 'eventernote-2026-12-12';
const characterPath = '/zh-Hans/database/characters/specialweek';
const eventPath = '/zh-Hans/events/' + eventId;
const animePath = '/zh-Hans/database/anime/anime-s1';
const fixtureStarted = Number(process.env.UMA_ACCOUNT_TEST_STARTED) || Date.now();

// Run the real Node HTTP parser and server routes through IPC when a sandbox
// denies loopback sockets. Browser and interactive review still use TCP.
function memorySocket(onBytes, onEnd) {
  const socket = new Duplex({
    read() {},
    write(bytes, _, callback) { onBytes(bytes); callback(); },
    final(callback) { onEnd?.(); callback(); },
  });
  socket.remoteAddress = '127.0.0.1';
  return socket;
}

if (process.env.UMA_ACCOUNT_TEST_WORKER === '1' && process.send) {
  const NativeDate = Date;
  const timestamp = NativeDate.parse('2026-12-08T12:00:00+08:00') + Number(process.env.UMA_ACCOUNT_TEST_OFFSET || 0);
  const fixtureNow = () => timestamp + NativeDate.now() - fixtureStarted;
  global.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [fixtureNow()])); }
    static now() { return fixtureNow(); }
  };
  const fetchNormal = global.fetch;
  global.fetch = async (url, options) => {
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      assert.equal(options.body.get('secret'), 'test-turnstile-secret');
      return Response.json({ success: options.body.get('response') === 'test-passed', hostname: 'wiki.example.invalid' });
    }
    if (url !== 'https://api.resend.com/emails') return fetchNormal(url, options);
    const email = JSON.parse(options.body);
    assert.equal(options.headers.Authorization, 'Bearer offline-test');
    assert.match(email.to[0], /@example\.invalid$/);
    process.send({ email: email.to[0], code: email.text.match(/\b\d{6}\b/)[0] });
    return Response.json({ id: 'mail-preview' });
  };
  if (process.env.UMA_ACCOUNT_TEST_IPC === '1') {
    http.Server.prototype.listen = function (_port, _host, ready) {
      const server = this;
      process.on('message', message => {
        const { requestId, bytes } = message;
        const socket = memorySocket(chunk => {
          process.send({ requestId, bytes: chunk.toString('base64') });
        }, () => process.send({ requestId, end: true }));
        server.emit('connection', socket);
        socket.push(Buffer.from(bytes, 'base64'));
      });
      queueMicrotask(ready);
      return this;
    };
  }
  require(path.join(process.argv[3], 'src', 'server', 'index.js'));
} else if (require.main === module) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}

async function freePort() {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function startServer(db, options = {}) {
  let ipc = false;
  const port = options.port || await freePort().catch(error => {
    if (!['EPERM', 'EACCES'].includes(error.code) || process.argv.includes('--review') || process.argv.includes('--browser')) throw error;
    ipc = true;
    return 8080;
  });
  const base = 'http://127.0.0.1:' + port;
  const origin = options.origin || base;
  const emails = new Map();
  let stderr = '';
  const worker = fork(__filename, [String(port), options.root || root, '--no-crawl'], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env, NODE_ENV: options.secure ? 'production' : 'test',
      UMA_ACCOUNT_TEST_WORKER: '1', UMA_ACCOUNT_ENABLED: options.disabled ? '0' : '1',
      UMA_ACCOUNT_TEST_IPC: ipc ? '1' : '0',
      UMA_ACCOUNT_TEST_STARTED: String(fixtureStarted),
      UMA_ACCOUNT_TEST_OFFSET: String(options.offset || 0),
      UMA_ACCOUNT_ORIGIN: origin, UMA_ACCOUNT_DB: db, UMA_ACCOUNT_SECRET: fixtureSecret,
      UMA_ACCOUNT_MAIL_KEY: options.noMail ? '' : 'offline-test',
      UMA_ACCOUNT_MAIL_FROM: options.noMail ? '' : 'wiki@example.invalid',
      UMA_ACCOUNT_DEFAULT_ADMIN_PASSWORD: '123456',
      UMA_ACCOUNT_MAINTAINERS: adminEmail,
      UMA_ACCOUNT_TURNSTILE_SITE_KEY: options.turnstile ? 'test-turnstile-site' : '',
      UMA_ACCOUNT_TURNSTILE_SECRET: options.turnstile ? 'test-turnstile-secret' : '',
      NEWS_ARCHIVE_FILE: options.newsFile || db + '.news.sqlite',
    },
  });
  worker.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-1500); });
  worker.on('message', ({ email, code }) => {
    if (!email) return;
    emails.set(email, code);
    options.showMail?.(email, code);
  });
  async function stop() {
    if (worker.exitCode === null && worker.signalCode === null) {
      const done = once(worker, 'exit');
      worker.kill();
      await done;
    }
  }
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server start timed out: ' + stderr)), 10_000);
      worker.on('error', error => { clearTimeout(timer); reject(error); });
      worker.on('exit', (code, signal) => { clearTimeout(timer); reject(new Error('Server stopped: ' + (code ?? signal) + ' ' + stderr)); });
      worker.stdout.on('data', data => {
        if (data.toString().includes('Serving ')) { clearTimeout(timer); resolve(); }
      });
    });
  } catch (error) {
    await stop();
    throw error;
  }
  function requestPublic(endpoint, options = {}) {
    if (!ipc) return fetch(base + endpoint, options);
    return new Promise((resolve, reject) => {
      const requestId = randomUUID();
      const chunks = [];
      const socket = memorySocket(bytes => chunks.push(bytes));
      const receive = message => {
        if (message.requestId !== requestId) return;
        socket.push(message.end ? null : Buffer.from(message.bytes, 'base64'));
      };
      worker.on('message', receive);
      socket.on('close', () => worker.off('message', receive));
      const body = options.body;
      const request = http.request(base + endpoint, {
        method: options.method, signal: options.signal || AbortSignal.timeout(10_000), agent: null,
        createConnection: () => socket,
        headers: { Connection: 'close', ...options.headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
      }, response => {
        const chunks = [];
        response.on('data', bytes => chunks.push(bytes));
        response.on('error', reject);
        response.on('end', () => resolve(new Response(response.statusCode === 304 ? null : Buffer.concat(chunks), {
          status: response.statusCode, headers: response.headers,
        })));
      });
      request.on('error', reject);
      request.end(body, () => worker.send({ requestId, bytes: Buffer.concat(chunks).toString('base64') }));
    });
  }
  async function request(endpoint, { cookie, method = 'GET', body, requestOrigin = origin, code = 200, headers = {}, prove = true } = {}) {
    if (prove && method === 'POST' && ['/send-code', '/verify', '/login-password'].includes(endpoint)) {
      const challenge = (await request('/challenge')).data;
      body = { ...body, proof: solveAccountChallenge(challenge) };
    }
    const response = await requestPublic('/api/account' + endpoint, {
      method, headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json', Origin: requestOrigin } : {}),
        ...headers,
      }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    assert.equal(response.status, code, method + ' ' + endpoint + ' ' + JSON.stringify(data).slice(0, 220) +
      (response.status >= 500 ? '\n' + stderr : ''));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
  }
  async function emailCode(email) {
    for (let n = 0; n < 80 && !emails.has(email); n++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(emails.has(email), 'local test email received');
    const code = emails.get(email);
    emails.delete(email);
    return code;
  }
  const close = async () => { await stop(); };
  return { base, request, requestPublic, close, emailCode };
}

async function signIn(server, email) {
  await server.request('/send-code', { method: 'POST', body: { email } });
  const code = await server.emailCode(email);
  const session = await server.request('/verify', { method: 'POST', body: { email, code } });
  return { ...session, otp: code };
}

async function testGeneratedNickname(server) {
  const first = await signIn(server, 'random-name-one@example.invalid');
  const second = await signIn(server, 'random-name-two@example.invalid');
  for (const session of [first, second]) {
    assert.match(session.data.user.nickname, /^用户[1-9]\d{4}$/);
  }
  assert.notEqual(first.data.user.nickname, second.data.user.nickname);
  const chosen = await server.request('/profile', {
    cookie: first.cookie, method: 'PUT', body: { nickname: '自定义训练员' },
  });
  assert.equal(chosen.data.user.nickname, '自定义训练员');
  const again = await server.request('/session', { cookie: first.cookie });
  assert.equal(again.data.user.nickname, '自定义训练员');
}

async function profileTest(first, other, fan, secondDevice, dir) {
  const defaults = { avatar: '', avatarKind: '', avatarValue: '', oshi: null };
  const identity = ({ avatar, avatarKind, avatarValue, oshi }) => ({ avatar, avatarKind, avatarValue, oshi });
  const picker = (await first.request('/characters')).data.items;
  const specialWeek = picker.find(row => row.id === 'specialweek');
  assert.ok(specialWeek.zh && specialWeek.ja && specialWeek.image && specialWeek.color);
  const putProfile = (body, code = 200) => first.request('/profile', { cookie: fan.cookie, method: 'PUT', body, code });
  assert.deepEqual(identity(fan.data.user), defaults);
  await putProfile({ oshi: 'invalid-id', avatarCharacter: 'specialweek' }, 400);
  await putProfile({ avatarCharacter: 'invalid-id' }, 400);
  assert.deepEqual(identity((await other.request('/session', fan)).data.user), defaults);
  const { ja, en, aliases, cv, cv_zh, canPick, ...oshi } = specialWeek;
  assert.equal(cv, '和氣あず未');
  assert.equal(cv_zh, '和气杏未');
  assert.equal(en, 'Special Week');
  assert.ok(aliases.includes('小特'));
  assert.equal(canPick, true);
  assert.equal(picker.filter(row => row.canPick).length, 155);
  const staff = picker.find(row => row.role !== 'uma');
  await putProfile({ oshi: staff.id }, 400);
  await putProfile({ avatarCharacter: staff.id });
  const selected = { avatar: specialWeek.image, avatarKind: 'character', avatarValue: specialWeek.id, oshi };
  assert.deepEqual(identity((await putProfile({ oshi: 'specialweek', avatarCharacter: 'specialweek' })).data.user), selected);
  assert.deepEqual(identity((await other.request('/session', fan)).data.user), selected);
  assert.deepEqual(identity((await putProfile({ oshi: null, avatarCharacter: null })).data.user), defaults);

  const fixtures = JSON.parse(execFileSync('python3', ['-c', [
    'import base64, io, json',
    'from PIL import Image',
    'out = {}',
    'for fmt in ("png", "jpeg", "webp"):',
    '    f = io.BytesIO()',
    '    Image.new("RGB", (160, 320), (200, 70, 10)).save(f, fmt)',
    '    out[fmt] = base64.b64encode(f.getvalue()).decode()',
    'print(json.dumps(out))',
  ].join('\n')], { encoding: 'utf8' }));
  const upload = (session, image, code = 200) => first.request('/avatar', { ...session, method: 'POST', body: { image }, code });
  const dataUrl = (format, base64) => 'data:image/' + format + ';base64,' + base64;
  const png = dataUrl('png', fixtures.png);
  await upload({}, png, 401);
  await upload(fan, dataUrl('svg+xml', Buffer.from('<svg/>').toString('base64')), 400);
  await upload(fan, dataUrl('png', Buffer.from('<html>hello</html>').toString('base64')), 400);
  await upload(fan, dataUrl('png', Buffer.from(fixtures.png, 'base64').subarray(0, 48).toString('base64')), 400);
  await upload(fan, dataUrl('png', Buffer.alloc(12 * 1024 * 1024 + 1).toString('base64')), 400);
  let previousUrl;
  for (const [format, base64] of Object.entries(fixtures)) {
    const { user } = (await upload(fan, dataUrl(format, base64))).data;
    const filename = createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex').slice(0, 32) + '.webp';
    assert.deepEqual(identity(user), { ...defaults, avatar: '/api/account/avatar/' + filename, avatarKind: 'upload', avatarValue: filename });
    if (previousUrl) assert.equal((await other.requestPublic(previousUrl)).status, 404);
    const response = await other.requestPublic(user.avatar);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'");
    const probe = 'import sys, io; from PIL import Image; im=Image.open(io.BytesIO(sys.stdin.buffer.read())); im.load(); print(im.format, im.width, im.height, bool({"exif", "icc_profile", "xmp"} & im.info.keys()))';
    assert.equal(execFileSync('python3', ['-c', probe], { input: Buffer.from(await response.arrayBuffer()), encoding: 'utf8' }).trim(),
      'WEBP 256 256 False');
    assert.deepEqual(identity((await other.request('/session', fan)).data.user), identity(user));
    previousUrl = user.avatar;
  }
  const sameImage = dataUrl('webp', fixtures.webp);
  await upload(secondDevice, sameImage);
  await putProfile({ avatarCharacter: 'specialweek' });
  assert.equal((await other.requestPublic(previousUrl)).status, 200);
  await other.request('/profile', { cookie: secondDevice.cookie, method: 'PUT', body: { avatarCharacter: null } });
  assert.equal((await other.requestPublic(previousUrl)).status, 404);
  assert.deepEqual(await fs.readdir(path.join(dir, 'avatars')), []);
  for (const invalid of ['ABC.webp', '0123456789abcdef0123456789abcdef.png', '%2e%2e%2faccounts.sqlite']) {
    assert.equal((await other.requestPublic('/api/account/avatar/' + invalid)).status, 404);
  }
}

async function apiTest(dir) {
  const db = path.join(dir, 'accounts.sqlite');
  const oldDatabase = new DatabaseSync(db);
  oldDatabase.exec("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, created INTEGER NOT NULL)");
  oldDatabase.prepare('INSERT INTO users(email,created) VALUES (?,?)').run(userEmail, 17);
  oldDatabase.close();
  const origin = 'https://wiki.example.invalid';
  const newsFile = db + '.news.sqlite';
  const archive = new NewsArchive(dir);
  archive.file = newsFile;
  try {
    const detail = { announce_id: 155, title: 'Base test news', message: '<p>Test article</p>' };
    const saved = await archive.request('put', { key: 'official-155', owner: 'assistant', data: { response_code: 1, detail } });
    await archive.request('translate', { key: 'official-155', revision: saved.detail.archive_revision,
      translator: 'assistant', detail: { ...detail, title_zh: '原始新闻', message_zh: '<p>测试正文</p>' } });
  } finally { archive.close(); }
  const handles = [];
  const start = async (file, options = {}) => {
    const server = await startServer(file, { ...options, origin, secure: true });
    handles.push(server);
    return server;
  };
  try {
    const first = await start(db);
    const other = await start(db);
    await testGeneratedNickname(first);
    const off = await start(path.join(dir, 'disabled.sqlite'), { disabled: true });
    assert.deepEqual((await off.request('/session')).data, { enabled: false, emailLogin: false, user: null, turnstileSiteKey: '' });
    assert.equal((await off.requestPublic(characterPath)).status, 200);
    const passwordOnly = await start(path.join(dir, 'password-only.sqlite'), { noMail: true });
    assert.equal((await passwordOnly.request('/session')).data.emailLogin, false);
    await passwordOnly.request('/send-code', { method: 'POST', prove: false, body: { email: userEmail }, code: 503 });
    await first.request('/state', { code: 401 });
    await first.request('/send-code', { method: 'POST', body: { email: userEmail }, requestOrigin: 'https://other.example.invalid', code: 403 });
    const challenge = (await first.request('/challenge')).data;
    assert.equal(challenge.difficulty, 16);
    assert.match(challenge.salt, /^[a-f0-9]{32}$/);
    const solved = solveAccountChallenge(challenge);
    const invalidNonce = [0, 1, 2].find(nonce => !validProof(challenge.salt, nonce, challenge.difficulty));
    const passwordAttempt = { method: 'POST', prove: false, body: { email: 'missing@example.invalid', password: 'wrong' } };
    await first.request('/login-password', { ...passwordAttempt, body: { ...passwordAttempt.body, proof: { ...solved, nonce: invalidNonce } }, code: 400 });
    await first.request('/login-password', { ...passwordAttempt, body: { ...passwordAttempt.body, proof: solved }, headers: { 'Sec-Fetch-Site': 'cross-site' }, code: 403 });
    await first.request('/login-password', { ...passwordAttempt, body: { ...passwordAttempt.body, proof: solved }, code: 401 });
    await other.request('/login-password', { ...passwordAttempt, body: { ...passwordAttempt.body, proof: solved }, code: 400 });
    const badSignature = solved.token.slice(0, -1) + (solved.token.endsWith('0') ? '1' : '0');
    await other.request('/login-password', { ...passwordAttempt, body: { ...passwordAttempt.body, proof: { ...solved, token: badSignature } }, code: 400 });
    const expired = await start(db, { offset: 181_000 });
    await expired.request('/login-password', { ...passwordAttempt, body: { ...passwordAttempt.body, proof: solveAccountChallenge((await first.request('/challenge')).data) }, code: 400 });
    await expired.close();

    const turnstile = await start(path.join(dir, 'turnstile.sqlite'), { turnstile: true });
    assert.equal((await turnstile.request('/session')).data.turnstileSiteKey, 'test-turnstile-site');
    await turnstile.request('/send-code', { method: 'POST', body: { email: userEmail }, code: 400 });
    await turnstile.request('/send-code', { method: 'POST', body: { email: userEmail, turnstileToken: 'test-failed' }, code: 400 });
    await turnstile.request('/send-code', { method: 'POST', body: { email: userEmail, turnstileToken: 'test-passed' } });

    const fan = await signIn(first, userEmail);
    assert.match(fan.headers.get('set-cookie'), /^__Host-uma_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
    await first.request('/verify', { method: 'POST', body: { email: userEmail, code: fan.otp }, code: 400 });
    await first.request('/send-code', { method: 'POST', body: { email: userEmail }, code: 429 });
    assert.equal((await other.request('/session', fan)).data.user.email, userEmail);
    await first.request('/review', { cookie: fan.cookie, code: 403 });
    const imported = await first.request('/playlists', {
      cookie: fan.cookie,
      method: 'POST',
      body: {
        importId: 'g-http-import',
        name: 'HTTP 导入歌单',
        tracks: [{ id: 'song-a' }, { id: 'song-b' }],
      },
      code: 201,
    });
    assert.equal(imported.data.imported, true);
    assert.deepEqual(imported.data.playlist.items.map(item => item.track.id), ['song-a', 'song-b']);
    const retriedImport = await first.request('/playlists', {
      cookie: fan.cookie,
      method: 'POST',
      body: { importId: 'g-http-import', name: '不应覆盖', tracks: [{ id: 'song-x' }] },
    });
    assert.equal(retriedImport.data.imported, false);
    assert.equal(retriedImport.data.playlist.id, imported.data.playlist.id);
    assert.deepEqual(retriedImport.data.playlist.items.map(item => item.track.id), ['song-a', 'song-b']);
    const admin = await signIn(first, adminEmail);
    assert.equal(admin.data.user.maintainer, true);
    const secondDevice = await signIn(other, 'device@example.invalid');
    const toggle = enabled => other.request('/subscription-settings', {
      method: 'PUT', cookie: secondDevice.cookie, body: { enabled }
    });
    const subscribe = (kind, entity, enabled, code = 200) => other.request('/subscriptions', {
      method: 'PUT', cookie: secondDevice.cookie, body: { kind, entity, enabled }, code
    });
    assert.equal((await other.request('/session', secondDevice)).data.user.subscriptionsEnabled, false);
    await subscribe('character','specialweek',true,409);
    assert.equal((await toggle(true)).data.user.subscriptionsEnabled, true);
    const month = async ym => (await other.request('/calendar?month=' + ym, secondDevice)).data.items;
    assert.deepEqual(await month('2026-12'), []);
    await subscribe('category','all',true);
    assert.deepEqual(await month('2026-12'), [], 'all news does not include a calendar');
    await subscribe('category','all',false);
    await subscribe('character','tmoperao',true);
    const birthdays = async ym => (await month(ym)).filter(row => row.collection === 'birthdays').map(row => row.id);
    assert.deepEqual(await birthdays('2026-12'), []);
    assert.deepEqual(await birthdays('2025-03'), ['character-tmoperao']);
    await other.request('/item', {method:'PUT',cookie:secondDevice.cookie,body:{kind:'character',entity:'tmoperao',field:'favorite',value:false}});
    await subscribe('category','event',true,400);
    await subscribe('song','song-special-record-088b617bc8',true,400);
    await subscribe('event',eventId,true);
    const concertId = 'live-numbered-7th-event-2027-01-19';
    await subscribe('event',concertId,true);
    assert.equal((await other.request('/state',secondDevice)).data.items[0].subscribed,true);
    await other.request('/item', {method:'PUT',cookie:secondDevice.cookie,body:{kind:'event',entity:concertId,field:'favorite',value:false}});
    await subscribe('category','all',true);
    await subscribe('character','specialweek',true);
    const followed = (await other.request('/state', secondDevice)).data;
    assert.equal(followed.newsSubscribed, true);
    assert.deepEqual(followed.items.map(x => [x.kind,x.entity,x.favorite,x.subscribed]).sort(),
      [['character','specialweek',1,true], ['event',eventId,1,true]].sort());
    const agenda = (await other.request('/subscription-updates', secondDevice)).data;
    assert.ok(agenda.calendar.some(x => x.id === 'character-specialweek'));
    assert.ok((await month('2026-12')).every(x => x.subscribed));
    await other.request('/calendar?month=2026-13', { ...secondDevice, code:400 });
    const history = await month('2017-05');
    assert.ok(history.some(x => x.collection === 'events'));
    assert.ok(history.some(x => x.id === 'character-specialweek' && x.date === '2017-05-02'));
    assert.ok(agenda.calendar.every(row => row.date >= '2026-12-08'));
    assert.ok(followed.notifications.every(row => row.date >= '2026-12-08' || row.status === 'news'));
    const birthdayRange = await other.requestPublic('/api/v1/calendar?topic=character:specialweek&from=2024-05-02&to=2025-05-02&limit=50');
    assert.deepEqual((await birthdayRange.json()).items.filter(x => x.collection === 'birthdays').map(x => x.date),
      ['2024-05-02','2025-05-02']);
    const sessions = (await month('2026-12')).filter(x => x.id.startsWith(eventId));
    assert.equal(sessions.length,1);
    assert.equal(sessions[0].subscribed,true);
    const privateCalendar = (await other.request('/calendar', { method:'POST', cookie:secondDevice.cookie, body:{enabled:true} })).data.path;
    const ics = await (await other.requestPublic(privateCalendar)).text();
    assert.ok(ics.includes('UID:' + sessions[0].id + '@'));
    assert.match(ics,/DTSTART;VALUE=DATE:20160502\r\nRRULE:FREQ=YEARLY/);
    await toggle(false);
    await other.request('/calendar?month=2026-12',{ ...secondDevice, code:409 });
    assert.equal((await other.requestPublic(privateCalendar)).status,404);
    assert.equal((await other.request('/state',secondDevice)).data.items[0].subscribed,false);
    await toggle(true);
    assert.equal((await other.request('/state',secondDevice)).data.items[0].subscribed,true);
    await subscribe('character','specialweek',false);
    assert.equal((await other.request('/state',secondDevice)).data.items[0].favorite,1);
    await subscribe('character','specialweek',true);
    await other.request('/item', {method:'PUT',cookie:secondDevice.cookie,body:{kind:'character',entity:'specialweek',field:'favorite',value:false}});
    await subscribe('category','all',false);
    await subscribe('event',eventId,false);
    assert.equal((await other.request('/subscriptions',secondDevice)).data.items.length,0);
    await toggle(false);
    await profileTest(first, other, fan, secondDevice, dir);

    const legacy = new DatabaseSync(db);
    try {
      const { id } = legacy.prepare('SELECT id FROM users WHERE email=?').get(userEmail);
      const insert = legacy.prepare('INSERT INTO personal VALUES (?,?,?,?,?,?,?)');
      insert.run(id, 'character', 'specialweek', 0, 1, '', 1);
      insert.run(id, 'event', eventId, 1, 1, 'planned', 1);
    } finally { legacy.close(); }
    const legacyState = (await other.request('/state', fan)).data;
    assert.equal(legacyState.newsSubscribed, false);
    assert.deepEqual(legacyState.items.map(row => row.kind), ['event']);
    assert.deepEqual(legacyState.notifications.map(row => row.kind), ['event']);

    const songId = 'song-special-record-088b617bc8';
    const albumId = 'album-laca-15859';
    const set = (server, kind, entity, field, value, code = 200) => server.request('/item', {
      cookie: fan.cookie, method: 'PUT', body: { kind, entity, field, value }, code,
    });
    await Promise.all([
      set(first, 'character', 'espoircity', 'favorite', true),
      set(other, 'voice', 'va-0020', 'favorite', true),
      set(first, 'song', songId, 'favorite', true),
      set(other, 'album', albumId, 'favorite', true, 400),
    ]);
    await set(first, 'event', eventId, 'favorite', true);
    await set(first, 'event', concertId, 'favorite', true);
    for (const kind of ['anime', 'horse']) await set(first, kind, eventId, 'favorite', true, 400);
    await set(first, 'character', 'espoircity', 'follow', true, 400);
    await set(first, 'character', 'espoircity', 'progress', 'planned', 400);
    const state = (await other.request('/state', fan)).data;
    assert.deepEqual(state.items.map(row => row.kind).sort(), ['character', 'event', 'event', 'voice']);
    assert.deepEqual(state.likedSongs, [{ songId, versionId: null }]);
    const preferred = await other.request('/likes', { cookie: fan.cookie, method: 'PUT', body: {
      songId, value: true, track: { id: songId + ':live', songId, versionId: songId + '-v-088b617bc8', name: '首选版本' },
    } });
    assert.deepEqual(preferred.data.likedSongs, [{ songId, versionId: songId + '-v-088b617bc8' }]);
    const importedLikes = await other.request('/likes/import', { cookie: fan.cookie, method: 'POST', body: {
      tracks: [{ id: songId + ':other', songId, name: '重复歌曲' }],
    } });
    assert.deepEqual(importedLikes.data.likedSongs, [{ songId, versionId: songId + '-v-088b617bc8' }]);
    for (const row of state.items) {
      assert.equal(row.favorite, 1);
      assert.equal(typeof row.image, 'string');
      assert.equal(typeof row.subtitle, 'string');
      assert.ok(!('follow' in row) && !('progress' in row));
    }
    assert.equal(state.notifications.length, 1);
    assert.equal(state.notifications[0].date, '2026-12-12');
    assert.equal(state.notifications[0].read, false);
    await first.request('/notifications/read', { cookie: fan.cookie, method: 'POST',
      body: { id: state.notifications[0].id, version: state.notifications[0].version } });
    assert.equal((await other.request('/state', fan)).data.notifications[0].read, true);
    assert.deepEqual((await first.request('/state', secondDevice)).data.items.map(row => row.kind), ['event']);
    await other.request('/merge-favorites', { method: 'POST', cookie: fan.cookie, body: { items: [] }, code: 404 });
    await other.request('/likes', { cookie: fan.cookie, method: 'PUT', body: { songId, value: false } });
    assert.equal((await first.request('/state', fan)).data.likedSongs.some(row => row.songId === songId), false);

    const getEvent = (server, headers) => server.requestPublic('/api/catalog/event?id=' + eventId, { headers });
    const before = await getEvent(other);
    const baseEvent = (await before.json()).event;
    const editEntity = (kind, entity, patch, options = {}) => first.request('/editorial', {
      cookie: admin.cookie, method: 'PUT', body: { kind, entity, patch }, ...options,
    });
    const edit = (patch, options) => editEntity('event', eventId, patch, options);
    await edit({ date: '2026-12-13' }, { cookie: fan.cookie, code: 403 });
    await first.request('/editorial/schema', { cookie: fan.cookie, code: 403 });
    const schema = (await first.request('/editorial/schema', admin)).data;
    assert.deepEqual(schema.character.find(field => field.key === 'profile'), {
      key: 'profile', label: '角色简介', multiline: true, maxLength: 4000,
    });
    await edit({ html: '<script>' }, { code: 400 });
    await edit({ date: 'x'.repeat(301) }, { code: 400 });
    await edit({ note: 'a\0b' }, { code: 400 });
    await editEntity('bad', eventId, { date: 'x' }, { code: 400 });
    const changed = (await edit({ date: '2026-12-13' })).data;
    assert.equal(changed.overrides.date, '2026-12-13');
    assert.equal(changed.history[0].old_value, baseEvent.date);
    const changedPublic = await getEvent(other, { 'If-None-Match': before.headers.get('etag') });
    assert.equal(changedPublic.status, 200);
    assert.equal((await changedPublic.json()).event.date, '2026-12-13');
    const changedNotice = (await other.request('/state', fan)).data.notifications[0];
    assert.equal(changedNotice.date, '2026-12-13');
    assert.equal(changedNotice.read, false);
    const saved = (await other.request('/editorial?kind=event&entity=' + eventId, admin)).data;
    assert.equal(saved.history[0].id, changed.history[0].id);
    assert.deepEqual((await other.request('/editorial/all')).data.overrides, [
      { kind: 'event', entity: eventId, field: 'date', value: '2026-12-13' },
    ]);
    const reopened = await start(db);
    assert.equal((await (await getEvent(reopened)).json()).event.date, '2026-12-13');
    await reopened.close();
    const reverted = (await other.request('/editorial/revert', { cookie: admin.cookie, method: 'POST',
      body: { auditId: saved.history[0].id } })).data;
    assert.deepEqual(reverted.overrides, {});
    assert.equal(reverted.history.length, 2);
    assert.equal(reverted.history[0].new_value, baseEvent.date);
    assert.equal((await (await getEvent(first)).json()).event.date, baseEvent.date);

    const readEdit = async (kind, entity) => (await other.request('/editorial?kind=' + kind + '&entity=' + encodeURIComponent(entity), admin)).data;
    const characterBase = await readEdit('character', 'specialweek');
    assert.deepEqual(Object.keys(characterBase.base), schema.character.map(field => field.key));
    assert.equal(characterBase.base.name_en, 'Special Week');
    assert.equal(characterBase.base.three_sizes, 'B81·W56·H81');
    for (const field of ['tagline', 'school_year', 'dorm'])
      await editEntity('character', 'specialweek', { [field]: 'obsolete' }, { code: 400 });
    const characterPatch = { profile: '<img src=x onerror=alert(1)>', name_zh: '特别周改', name_ja: 'テスト',
      name_en: 'Special Week Edited', birthday: '1月2日', height: '159', weight: '测试体重', three_sizes: 'B82 W57 H82' };
    const changedCharacter = (await editEntity('character', 'specialweek', characterPatch)).data;
    const characterSource = async file => {
      const js = await (await other.requestPublic('/data/' + file)).text();
      return JSON.parse(js.slice(js.indexOf('=') + 1).trim().replace(/;$/, ''));
    };
    const specialWeekIndex = (await characterSource('sources/characters/character-index-data.js')).find(row => row.id === 'specialweek');
    assert.deepEqual([specialWeekIndex.zh, specialWeekIndex.ja, specialWeekIndex.en, specialWeekIndex.birth,
      specialWeekIndex.height, specialWeekIndex.weight, specialWeekIndex.sankak],
    ['特别周改', 'テスト', 'Special Week Edited', '1月2日', '159', '测试体重', 'B82 W57 H82']);
    assert.equal(specialWeekIndex.summary_zh, characterPatch.profile);
    const characterHtml = (await characterSource('sources/characters/character-detail-data.js')).specialweek.html;
    for (const value of ['特别周改', 'テスト', 'Special Week Edited', '生日：1月2日', '身高：159cm', '体重：测试体重',
      '三围：B82 W57 H82', '&lt;img src=x onerror=alert(1)&gt;']) assert.ok(characterHtml.includes(value), value);
    const rollback = id => other.request('/editorial/revert', { cookie: admin.cookie, method: 'POST', body: { auditId: id } });
    assert.deepEqual((await readEdit('character', 'specialweek')).overrides, characterPatch);
    for (const { id } of changedCharacter.history) await rollback(id);
    assert.deepEqual((await readEdit('character', 'specialweek')).overrides, {});
    const get = async endpoint => {
      const response = await other.requestPublic(endpoint);
      assert.equal(response.status, 200, endpoint);
      return response.json();
    };
    const venues = await get('/api/catalog/venues');
    const venueId = venues.items[0].id;
    const racingTargets = [
      ['racing_event', 'events', 'race-series', 'event-ミモザ賞'],
      ['racing_person', 'people', 'racing-people', 'person-手塚貴久'],
      ['racing_farm', 'farms', 'farms', 'farm-0000001016'],
      ['racing_club', 'clubs', 'clubs', 'yushun'],
      ['racing_course', 'courses', 'racecourses', 'course-105'],
    ];
    const routeTargets = [
      ['character', 'specialweek', '/database/characters/specialweek/songs'],
      ['voice', 'va-0020', '/database/voice-actors/va-0020'],
      ['song', songId, '/music/songs/' + songId + '/lyrics'],
      ['album', albumId, '/music/albums/' + albumId + '/credits'],
      ['event', eventId, '/events/' + eventId + '/sessions/first'],
      ['anime', 'anime-s1', '/database/anime/anime-s1/episodes/episode-1'],
      ['horse', 'saintlite', '/database/horses/saintlite'],
      ['venue', venueId, '/database/venues/' + encodeURIComponent(venueId)],
      ['news', '155', '/news/155'],
      ...racingTargets.map(([kind, , route, id]) => [kind, id, '/database/' + route + '/' + encodeURIComponent(id)]),
    ];
    for (const [kind, entity, pathname] of routeTargets) {
      assert.deepEqual(parseAtomicTarget(pathname + '/?test=1#fragment'), { kind, entity });
      assert.deepEqual(parseAtomicTarget('/zh-Hans' + pathname), { kind, entity });
    }
    for (const pathname of ['/news', '/music/songs', '/database/characters/%2F', '/events/%zz', '//wiki.invalid/news/155']) {
      assert.equal(parseAtomicTarget(pathname), null, pathname);
    }
    const mappings = [
      ['voice', 'va-0020', { kana: 'てすと', agency: '测试事务所' }, '/api/catalog/voice-actors?id=va-0020',
        data => [data.voice_actors[0].identity.kana, data.voice_actors[0].profile.agency], ['てすと', '测试事务所']],
      ['song', songId, { title_zh: '测试歌曲' }, '/api/catalog/song?id=' + songId, data => data.song.title, '测试歌曲'],
      ['album', albumId, { catalog_no: 'TEST-CATALOG', company: '测试发行公司' }, '/api/catalog/album?id=' + albumId,
        data => [data.album.catalog, data.album.company], ['TEST-CATALOG', '测试发行公司']],
      ['anime', 'anime-s1', { synopsis: '测试简介', air_date: '2026-12-08' }, '/api/catalog/anime?scope=work&id=anime-s1',
        data => [data.works[0].summary_zh, data.works[0].start_date, data.works[0].dates[0].date], ['测试简介', '2026-12-08', '2026-12-07']],
      ['horse', 'saintlite', { summary: '第一段\n第二段' }, '/api/catalog/horse?id=saintlite', data => data.horse.intro, ['第一段', '第二段']],
      ['venue', venueId, { capacity: '约 123 席' }, '/api/catalog/venue?id=' + venueId, data => data.venue.localization.capacity_zh, ['约 123 席']],
      ['news', '155', { title_zh: '测试新闻', title: 'Edited original' }, '/api/news-detail?id=155',
        data => [data.detail.title_zh, data.detail.title], ['测试新闻', 'Edited original']],
    ];
    for (const [kind, id, patch, endpoint, select, want] of mappings) {
      const original = select(await get(endpoint));
      const prior = await readEdit(kind, id);
      assert.deepEqual(Object.keys(prior.base), prior.allowedFields.map(field => field.key), kind);
      const edited = (await editEntity(kind, id, patch)).data;
      assert.deepEqual(select(await get(endpoint)), want, kind);
      assert.deepEqual((await readEdit(kind, id)).overrides, patch, kind);
      for (const { id: auditId } of edited.history) await rollback(auditId);
      assert.deepEqual((await readEdit(kind, id)).overrides, {}, kind);
      assert.deepEqual(select(await get(endpoint)), original, kind);
    }
    const racingEndpoint = (kind, args) => '/api/catalog/racing?' + new URLSearchParams({ kind, ...args });
    const horseEndpoint = racingEndpoint('horses', { id: 'saintlite' });
    const horseOriginal = (await get(horseEndpoint)).item;
    const horseEditor = await readEdit('horse', horseOriginal.id);
    assert.equal(horseEditor.base.birthdate, new Map(horseOriginal.facts).get('生日'));
    assert.ok(horseEditor.base.summary);
    const horsePatch = { name_zh: '原型马修订样本', birthdate: '1940-04-03', sex: 'gelding', coat: '栗毛',
      country: '测试产地', death: '1965-10-01', summary: '简介修订\n第二段' };
    const horseSaved = (await editEntity('horse', horseOriginal.id, horsePatch)).data;
    const horseEdited = (await get(horseEndpoint)).item;
    const horseFacts = new Map(horseEdited.facts);
    assert.equal(horseEdited.born, '1940');
    assert.equal(horseFacts.get('生日'), horsePatch.birthdate);
    assert.equal(horseFacts.get('性别'), '阉马');
    assert.equal(horseFacts.get('毛色'), horsePatch.coat);
    assert.equal(horseFacts.get('产地'), horsePatch.country);
    assert.equal(horseFacts.get('去世'), horsePatch.death);
    assert.equal(horseEdited.paragraphs.find(row => row.title === '简介').text, '简介修订');
    assert.deepEqual(horseEdited.records, horseOriginal.records);
    const horseIndex = await get('/api/catalog/horses?' + new URLSearchParams({ q: horsePatch.name_zh }));
    assert.equal(horseIndex.items[0].id, horseOriginal.id);
    for (const { id } of horseSaved.history.filter(row => Object.hasOwn(horsePatch, row.field)).slice(0, Object.keys(horsePatch).length)) await rollback(id);
    assert.deepEqual((await get(horseEndpoint)).item, horseOriginal);

    for (const [kind, directory, route, id] of racingTargets) {
      const endpoint = racingEndpoint(directory, { id });
      const original = await get(endpoint);
      const before = await other.requestPublic(endpoint);
      const patch = { name_zh: '赛场修订样本', name_ja: '編集名', name_en: 'Archive edit', description: '档案首段修订', country: '测试地区' };
      assert.equal((await readEdit(kind, id)).base.name_zh, original.item.zh);
      await editEntity(kind, id, { records: '禁止编辑的赛果' }, { code: 400 });
      const edited = (await editEntity(kind, id, patch)).data;
      const response = await other.requestPublic(endpoint, { headers: { 'If-None-Match': before.headers.get('etag') } });
      assert.equal(response.status, 200, kind);
      const { item } = await response.json();
      assert.deepEqual([item.zh, item.ja, item.en, item.description, item.country],
        [patch.name_zh, patch.name_ja, patch.name_en, patch.description, patch.country], kind);
      assert.deepEqual(item.records, original.item.records, kind);
      const list = await get(racingEndpoint(directory, { q: patch.name_zh, country: patch.country }));
      assert.equal(list.items[0].id, id, kind);
      const page = await other.requestPublic('/zh-Hans/database/' + route + '/' + encodeURIComponent(id));
      assert.equal(page.status, 200, kind);
      assert.match(await page.text(), /赛场修订样本/, kind);
      for (const { id } of edited.history) await rollback(id);
      assert.deepEqual((await get(endpoint)).item, original.item, kind);
      const refreshed = await get(racingEndpoint(directory, { q: patch.name_zh }));
      assert.equal(refreshed.total, 0, kind);
    }
    await editEntity('song', songId, { title_zh: '测试歌曲' });
    const overwritten = (await editEntity('song', songId, { title_zh: '第二次修改' })).data;
    assert.equal((await rollback(overwritten.history[0].id)).data.overrides.title_zh, '测试歌曲');
    const reset = (await editEntity('song', songId, { title_zh: null })).data;
    assert.deepEqual(reset.overrides, {});
    assert.equal((await rollback(reset.history[0].id)).data.overrides.title_zh, '测试歌曲');

    const submission = { cookie: fan.cookie, method: 'POST', code: 201,
      body: { key: randomUUID(), page: characterPath + '?from=test#profile', category: 'k1', entry: '特别周',
        description: '核对称呼和资料日期。', source: 'https://source.example.invalid/page', agree: true } };
    const { id } = (await first.request('/submissions', submission)).data;
    assert.equal((await other.request('/submissions', submission)).data.id, id);
    assert.deepEqual((await other.request('/submissions', secondDevice)).data.items, []);
    await other.request('/submissions/' + id + '/evidence', { cookie: secondDevice.cookie, method: 'POST', code: 404,
      body: { key: randomUUID(), description: '追加说明' } });
    await other.request('/review/' + id, { cookie: admin.cookie, method: 'PUT',
      body: { status: 'needs_info', reply: '请补官网公告。' } });
    assert.equal((await first.request('/submissions', fan)).data.items[0].status, 'needs_info');
    const evidence = { cookie: fan.cookie, method: 'POST', code: 201,
      body: { key: randomUUID(), description: '已和第二条来源对照。' } };
    await first.request('/submissions/' + id + '/evidence', evidence);
    await other.request('/submissions/' + id + '/evidence', evidence);
    assert.equal((await other.request('/review?status=received', admin)).data.items[0].evidence.length, 2);
    const target = { kind: 'character', entity: 'specialweek' };
    assert.deepEqual((await first.request('/submissions', fan)).data.items[0].target, target);
    const queue = (await other.request('/review?status=received', admin)).data;
    assert.deepEqual(queue.items[0].target, target);
    assert.deepEqual(queue.counts, { all: 1, received: 1, checking: 0, needs_info: 0, accepted: 0, closed: 0 });
    const resolve = { kind: 'character', entity: 'specialweek', patch: { name_en: 'Resolved' }, resolveReply: '已修正。' };
    await first.request('/editorial', { cookie: admin.cookie, method: 'PUT', body: { ...resolve, resolveSubmissionId: id + 1 }, code: 404 });
    assert.deepEqual((await readEdit('character', 'specialweek')).overrides, {});
    await first.request('/editorial', { cookie: admin.cookie, method: 'PUT', body: { ...resolve, resolveSubmissionId: id } });
    const accepted = (await other.request('/review?status=received', admin)).data;
    assert.deepEqual(accepted.items, []);
    assert.deepEqual(accepted.counts, { ...queue.counts, received: 0, accepted: 1 });
    const resolved = (await other.request('/review?status=accepted', admin)).data.items[0];
    assert.equal(resolved.id, id);
    assert.equal(resolved.reply, '已修正。');
    const exported = await first.request('/export', fan);
    assert.match(exported.headers.get('content-disposition'), /^attachment/);
    assert.equal(exported.data.submissions.length, 1);
    assert.equal(exported.data.readNotifications.length, 1);
    assert.ok(!('sessions' in exported.data));

    const snapshot = path.join(dir, 'snapshot.sqlite');
    await snapshotAccountDatabase(db, snapshot);
    await assert.rejects(snapshotAccountDatabase(db, snapshot), { code: 'EEXIST' });
    const restored = await start(snapshot);
    assert.deepEqual((await restored.request('/state', fan)).data, (await other.request('/state', fan)).data);
    assert.deepEqual((await restored.request('/submissions', fan)).data, (await other.request('/submissions', fan)).data);
    await first.close();
    assert.equal((await other.request('/session', fan)).data.user.email, userEmail);
    await other.request('/profile', { cookie: fan.cookie, method: 'DELETE', body: { email: adminEmail }, code: 400 });
    await other.request('/profile', { cookie: fan.cookie, method: 'DELETE', body: { email: userEmail } });
    assert.equal((await other.request('/session', fan)).data.user, null);
    assert.equal((await other.request('/review', admin)).data.items.length, 0);
    assert.equal((await other.requestPublic('/shared/private/accounts.sqlite')).status, 404);

    // Production pre-creates maintainers without enabling the test password.
    const { renderVerificationEmail, renderUpdateEmail, defaultMaintainers } = require('../../src/server/server-account.js');
    const { openAccountStore } = require('../../src/server/account-store.js');
    const htmlMail = renderVerificationEmail('849201');
    assert.ok(htmlMail.includes('赛马娘演出综合站') && htmlMail.includes('#3157ed') && htmlMail.includes('849201'));
    const updateMail = renderUpdateEmail({ title: '资料更新', summary: '本周有新的资料变更。',
      items: [{ label: '活动', text: '新增 <活动> 条目。' }], footer: '查看站内消息' });
    assert.match(updateMail, /站内更新/);
    assert.match(updateMail, /新增 &lt;活动&gt; 条目。/);
    assert.match(updateMail, /查看站内消息/);
    assert.doesNotMatch(updateMail, /<活动>/);
    assert.match(updateMail, /#f7f9fe/);
    for (const seededEmail of defaultMaintainers) {
      await other.request('/login-password', { method: 'POST', body: { email: seededEmail, password: '123456' }, code: 401 });
    }
    const provisioning = openAccountStore(db, fixtureSecret, () => Math.floor(Date.now() / 1000));
    try { provisioning.seedAccounts(defaultMaintainers, '123456'); } finally { provisioning.close(); }
    for (const seededEmail of defaultMaintainers) {
      const seeded = await other.request('/login-password', { method: 'POST', body: { email: seededEmail, password: '123456' } });
      assert.equal(seeded.data.user.email, seededEmail);
      assert.equal(seeded.data.user.maintainer, true);
      assert.equal(seeded.data.user.hasPassword, true);
    }
    const passwordLogin = (server, email, password, code = 200) =>
      server.request('/login-password', { method: 'POST', body: { email, password }, code });
    const adminLogin = await passwordLogin(other, 'alaemiryoung@163.com', '123456');
    await other.request('/profile', { cookie: adminLogin.cookie, method: 'PUT',
      body: { oshi: 'silencesuzuka', avatarCharacter: 'specialweek' } });
    const adminOther = await passwordLogin(other, 'alaemiryoung@163.com', '123456');
    assert.equal(adminOther.data.user.oshi.id, 'silencesuzuka');
    assert.equal(adminOther.data.user.avatarValue, 'specialweek');
    const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
    await other.request('/password', { cookie: adminCookie, method: 'POST', body: { currentPassword: 'wrong', newPassword: 'newpass99' }, code: 400 });
    const rotated = await other.request('/password', { cookie: adminCookie, method: 'POST', body: { currentPassword: '123456', newPassword: 'newpass99' } });
    assert.notEqual(rotated.cookie, adminCookie);
    for (const invalid of [adminLogin, adminOther]) assert.equal((await other.request('/session', invalid)).data.user, null);
    assert.equal((await other.request('/session', rotated)).data.user.email, 'alaemiryoung@163.com');
    const restart = await start(db);
    for (let i = 0; i < 5; i++) {
      const mismatch = await passwordLogin(restart, 'alaemiryoung@163.com', '123456', 401);
      assert.equal(mismatch.data.error, '邮箱或密码不正确。');
    }
    const locked = await passwordLogin(other, 'alaemiryoung@163.com', 'newpass99', 429);
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    const later = await start(db, { offset: 301_000 });
    assert.equal((await passwordLogin(later, 'alaemiryoung@163.com', 'newpass99')).data.user.email, 'alaemiryoung@163.com');
    await passwordLogin(later, 'alaemiryoung@163.com', 'wrong', 401);
    console.log('Account API: authentication, profiles, review, editorial overrides and racing index refresh, export/delete, snapshot and restore passed.');
  } finally { await Promise.all(handles.map(server => server.close())); }
}

async function reminderTest() {
  const now = new Date('2026-12-08T12:00:00+08:00');
  const dated = { id: 'event', title: '官方节目', date: '2026-12-12',
    cast: [{ character_id: 'specialweek', voice_actor_id: 'va-0001' }] };
  const releaseEvent = { id: 'release', title: 'WINNING LIVE 37 发售纪念活动', series_id: 'winning-live-release', date: '2026-12-15' };
  const pending = { ...dated, id: 'tba', date: '' };
  const far = { ...dated, id: 'far', date: '2026-12-16' };
  const albumId = 'album-test';
  const fixture = (data, release = '2026-12-08') => ({ eventRows: data.map(row => ({ data: row })),
    voicesDoc: { voice_actors: [] }, albumsById: new Map([[albumId, { name: 'WINNING LIVE 37', release }]]) });
  let index = fixture([dated, pending, far, releaseEvent]);
  const catalog = createAccountCatalog({ catalogStore: { get: async () => index } });
  const favorites = [{ kind: 'character', entity: 'specialweek', favorite: 1 },
    { kind: 'voice', entity: 'va-0001', favorite: 1 }, { kind: 'album', entity: albumId, favorite: 1 }];
  const initial = (await catalog.snapshot()).notices(favorites, [], now);
  assert.deepEqual(initial.map(row => row.id), ['album-release:' + albumId, 'event', 'release']);
  const reads = initial.map(row => ({ event: row.id, version: row.version }));
  assert.ok((await catalog.snapshot()).notices(favorites, reads, now).every(row => row.read));
  index = fixture([{ ...dated, date: '2026-12-13', schedule_status: 'cancelled' }], '2026-12-14');
  const updated = (await catalog.snapshot()).notices(favorites, reads, now);
  assert.deepEqual(updated.map(row => [row.id, row.read, row.status]), [
    ['event', false, 'cancelled'], ['album-release:' + albumId, false, 'scheduled'],
  ]);
  console.log('Reminder versions: deduplication, unavailable date, date window and changed schedule passed.');
}

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'uma-accounts-'));
  try {
    if (process.argv.includes('--review')) {
      const server = await startServer(path.join(dir, 'review.sqlite'), {
        showMail(email, code) { console.log('本地模拟信箱', email, code); },
      });
      console.log('本地审阅', server.base + '/zh-Hans/');
      console.log('初始管理员账号 516735955@qq.com / alaemiryoung@163.com（密码 123456）| Ctrl+C 结束并清理测试数据');
      try {
        await new Promise(resolve => {
          process.once('SIGINT', resolve);
          process.once('SIGTERM', resolve);
        });
      } finally { await server.close(); }
    } else if (process.argv.includes('--browser')) await require('../browser/test-accounts-browser.js').browserTest(dir, startServer);
    else {
      await reminderTest();
      await apiTest(dir);
    }
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

module.exports = { startServer, characterPath, eventPath, animePath, userEmail, adminEmail };
