'use strict';

const fs = require('node:fs');
const { nameKey, validName, moderateText: sharedModerateText } = require('../shared/display-name.js');
const { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } = require('node:crypto');
const { dirname } = require('node:path');

const day = 86_400;
const sessionSeconds = 30 * day;
const codeSeconds = 10 * 60;
const dummyPassword = 'scrypt:' + randomBytes(16).toString('hex') + ':' + '0'.repeat(128);
const favoriteFilter = "favorite=1 AND kind IN ('character','voice','event')";
const profileColumns = ['nickname', 'game_nickname', 'oshi_character', 'avatar_kind', 'avatar_value'];
const submissionStatuses = ['received', 'checking', 'needs_info', 'accepted', 'closed'];
const queries = {
  favorites: "SELECT kind, entity, favorite FROM personal WHERE user_id=? AND " + favoriteFilter + " ORDER BY updated DESC, kind, entity",
  submissions: "SELECT id, page, category, entry, field, description, status, reply, created, updated FROM submissions WHERE user_id=? ORDER BY updated DESC, id DESC",
  evidence: "SELECT e.id, e.submission_id, e.description, e.source, e.created FROM evidence e JOIN submissions s ON s.id=e.submission_id",
};

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return 'scrypt:' + salt + ':' + key;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function openAccountStore(file, secret, clock = () => Math.floor(Date.now() / 1000)) {
  const { DatabaseSync } = require('node:sqlite');
  if (file !== ':memory:') {
    fs.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    fs.closeSync(fs.openSync(file, 'a', 0o600));
    fs.chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file, { timeout: 1000, enableForeignKeyConstraints: true });
  db.exec(`
    PRAGMA busy_timeout=1000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, created INTEGER NOT NULL,
      password_hash TEXT NOT NULL DEFAULT '', nickname TEXT NOT NULL DEFAULT '', game_nickname TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_user ON sessions(user_id, expires);
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS codes (
      email_key TEXT PRIMARY KEY, digest TEXT NOT NULL, expires INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS throttle (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS used_challenges (nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS challenge_expiry ON used_challenges(expires);
    CREATE TABLE IF NOT EXISTS password_failures (
      email_key TEXT PRIMARY KEY, count INTEGER NOT NULL, locked_until INTEGER NOT NULL, expires INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS password_failure_expiry ON password_failures(expires);
    CREATE TABLE IF NOT EXISTS personal (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
      entity TEXT NOT NULL, favorite INTEGER NOT NULL DEFAULT 0, follow INTEGER NOT NULL DEFAULT 0,
      progress TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL,
      PRIMARY KEY (user_id, kind, entity)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS subscriptions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
      entity TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(user_id,kind,entity)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS subscription_settings (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS calendar_links (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, digest TEXT UNIQUE NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notice_reads (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, event TEXT NOT NULL,
      version TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (user_id, event)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_key TEXT NOT NULL, page TEXT NOT NULL, category TEXT NOT NULL, entry TEXT NOT NULL, field TEXT NOT NULL,
      description TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'received', reply TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(user_id, client_key)
    );
    CREATE INDEX IF NOT EXISTS submissions_queue ON submissions(status, updated DESC);
    CREATE TABLE IF NOT EXISTS evidence (
      id INTEGER PRIMARY KEY, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
      client_key TEXT NOT NULL, description TEXT NOT NULL, source TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(submission_id, client_key)
    );
    CREATE TABLE IF NOT EXISTS editorial_overrides (
      kind TEXT NOT NULL, entity TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL,
      updated INTEGER NOT NULL, editor_email TEXT NOT NULL, PRIMARY KEY(kind, entity, field)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS editorial_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, entity TEXT NOT NULL, field TEXT NOT NULL,
      old_value TEXT NOT NULL, new_value TEXT NOT NULL, editor_email TEXT NOT NULL, created INTEGER NOT NULL,
      old_override INTEGER, new_override INTEGER
    );
    CREATE INDEX IF NOT EXISTS editorial_history ON editorial_audit(kind, entity, id DESC);
    CREATE TABLE IF NOT EXISTS playlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL, updated INTEGER NOT NULL, import_id TEXT NOT NULL DEFAULT '', system_key TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS playlists_user ON playlists(user_id, updated DESC, id DESC);
    CREATE TABLE IF NOT EXISTS playlist_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, track_json TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS playlist_item_position ON playlist_items(playlist_id, position);
    CREATE TABLE IF NOT EXISTS music_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, song_id TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES music_comments(id) ON DELETE CASCADE, content TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'visible', timestamp_ms INTEGER, recording_id TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL, updated INTEGER NOT NULL, likes INTEGER NOT NULL DEFAULT 0, submission_id TEXT
    );
    CREATE INDEX IF NOT EXISTS music_comments_song ON music_comments(song_id, status, created DESC, id DESC);
    CREATE INDEX IF NOT EXISTS music_comments_user ON music_comments(user_id, created DESC);
    CREATE TABLE IF NOT EXISTS music_comment_likes (
      comment_id INTEGER NOT NULL REFERENCES music_comments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL,
      PRIMARY KEY(comment_id,user_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS music_comment_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT, comment_id INTEGER NOT NULL REFERENCES music_comments(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(comment_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS music_comment_reports_queue ON music_comment_reports(created DESC);
    CREATE TABLE IF NOT EXISTS music_user_mutes (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS music_comment_moderation (
      id INTEGER PRIMARY KEY AUTOINCREMENT, comment_id INTEGER NOT NULL REFERENCES music_comments(id) ON DELETE CASCADE,
      moderator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
    );
  `);
  const statements = new Map();
  const sql = source => {
    if (!statements.has(source)) statements.set(source, db.prepare(source));
    return statements.get(source);
  };
  const mac = (kind, value) => createHmac('sha256', secret).update(kind + '\0' + value).digest('hex');
  const emailKey = email => mac('email', email);

  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => {
    const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map(col => col.name));
    for (const column of ['password_hash', ...profileColumns]) {
      if (!userColumns.has(column)) db.exec("ALTER TABLE users ADD COLUMN " + column + " TEXT NOT NULL DEFAULT ''");
    }
    // Give legacy accounts a non-sensitive, editable display name immediately; users can replace it in settings.
    db.exec("UPDATE users SET nickname=game_nickname, game_nickname='' WHERE game_nickname<>''");
    db.exec("UPDATE users SET nickname='用户' || substr(CAST(id AS TEXT), -6) WHERE nickname=''");
    const playlistColumns = new Set(db.prepare('PRAGMA table_info(playlists)').all().map(col => col.name));
    if (!playlistColumns.has('import_id')) db.exec("ALTER TABLE playlists ADD COLUMN import_id TEXT NOT NULL DEFAULT ''");
    if (!playlistColumns.has('system_key')) db.exec("ALTER TABLE playlists ADD COLUMN system_key TEXT NOT NULL DEFAULT ''");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS playlists_user_import ON playlists(user_id, import_id) WHERE import_id<>''");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS playlists_user_system ON playlists(user_id, system_key) WHERE system_key<>''");
    if (!db.prepare('PRAGMA table_info(music_comments)').all().some(col => col.name === 'submission_id'))
      db.exec('ALTER TABLE music_comments ADD COLUMN submission_id TEXT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS music_comments_submission ON music_comments(user_id, submission_id) WHERE submission_id IS NOT NULL');
  });

  // Writers hold BEGIN IMMEDIATE across both name columns, including first registration.
  function nameTaken(value, exceptId = -1) {
    const key = nameKey(value);
    return sql('SELECT nickname,game_nickname FROM users WHERE id<>?').all(exceptId)
      .some(row => nameKey(row.nickname) === key || nameKey(row.game_nickname) === key);
  }
  function defaultNickname(id) {
    const taken = new Set();
    for (const row of sql('SELECT nickname,game_nickname FROM users WHERE id<>?').iterate(id)) {
      taken.add(nameKey(row.nickname));
      if (row.game_nickname) taken.add(nameKey(row.game_nickname));
    }
    // Choose a random start and a stride coprime to 90,000 so a busy range always terminates.
    const start = randomInt(90000);
    for (const prefix of ['用户', '训练员']) {
      for (let i = 0; i < 90000; i++) {
        const name = prefix + (10000 + (start + i * 7919) % 90000);
        if (!taken.has(name)) return name;
      }
    }
    throw new Error('昵称已用尽');
  }
  function battlePlayers(ids) {
    return sql('SELECT id,nickname,game_nickname,oshi_character,avatar_kind,avatar_value FROM users WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(ids.map(Number))).map(row => ({
        id: String(row.id), nickname: row.game_nickname || row.nickname, oshi: row.oshi_character || '',
        avatarKind: row.avatar_kind || '', avatarValue: row.avatar_value || ''
      }));
  }

  function publicUser(row) {
    const { id, email, created, password_hash, nickname, game_nickname, oshi_character, avatar_kind, avatar_value } = row;
    return { id, email, created, has_password: Boolean(password_hash), nickname: nickname || '', game_nickname: game_nickname || '',
      oshi_character, avatar_kind, avatar_value };
  }

  function spend(key, limit, seconds, now) {
    return Boolean(sql(`INSERT INTO throttle VALUES (?,1,?)
      ON CONFLICT(key) DO UPDATE SET
        count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
        expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
      WHERE expires<=? OR count<? RETURNING count`).get(key, now + seconds, now, now, now, limit));
  }

  function issueCode(email, peer) {
    const now = clock();
    const key = emailKey(email);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const hash = mac('code', key + ':' + code);
    return transaction(() => {
      sql('DELETE FROM throttle WHERE expires<=?').run(now);
      sql('DELETE FROM codes WHERE expires<=?').run(now);
      sql('DELETE FROM sessions WHERE expires<=?').run(now);
      const limits = [['send-ip:' + mac('peer', peer), 24, 3600], ['send-all', 120, 3600],
        ['send-wait:' + key, 1, 60], ['send-email:' + key, 5, 3600]];
      if (limits.some(([bucket, limit]) => sql('SELECT count FROM throttle WHERE key=?').get(bucket)?.count >= limit)) return null;
      for (const [bucket, limit, seconds] of limits) spend(bucket, limit, seconds, now);
      sql('INSERT OR REPLACE INTO codes(email_key,digest,expires) VALUES (?,?,?)').run(key, hash, now + codeSeconds);
      return { code, hash, key };
    });
  }

  function createSessionForUser(user, now, previousToken) {
    if (previousToken) sql('DELETE FROM sessions WHERE digest=?').run(digest(previousToken));
    const token = randomBytes(32).toString('base64url');
    sql('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), user.id, now + sessionSeconds);
    sql(`DELETE FROM sessions WHERE user_id=? AND digest NOT IN
      (SELECT digest FROM sessions WHERE user_id=? ORDER BY expires DESC, rowid DESC LIMIT 12)`).run(user.id, user.id);
    return { token, user: publicUser(user) };
  }

  function seedAccounts(emails, initialPassword = '') {
    const now = clock();
    transaction(() => {
      for (const raw of emails) {
        const email = String(raw || '').trim().toLowerCase();
        if (!email) continue;
        const existing = sql('SELECT id, password_hash FROM users WHERE email=?').get(email);
        if (!existing) {
          sql('INSERT INTO users(email,created,password_hash) VALUES (?,?,?)')
            .run(email, now, initialPassword ? hashPassword(initialPassword) : '');
          const created = sql('SELECT id FROM users WHERE email=?').get(email);
          sql('UPDATE users SET nickname=? WHERE id=?').run(defaultNickname(created.id), created.id);
        } else if (initialPassword && !existing.password_hash) {
          sql('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(initialPassword), existing.id);
        }
      }
    });
  }

  function verifyCode(email, code, peer, previousToken, initialPassword = '') {
    const now = clock();
    const key = emailKey(email);
    return transaction(() => {
      const stored = sql('SELECT * FROM codes WHERE email_key=? AND expires>? AND attempts<5').get(key, now);
      if (!stored) return null;
      if (!spend('verify-ip:' + mac('peer', peer), 60, 3600, now)) return { limited: true };
      const actual = mac('code', key + ':' + code);
      if (!timingSafeEqual(Buffer.from(stored.digest), Buffer.from(actual))) {
        sql('UPDATE codes SET attempts=attempts+1 WHERE email_key=?').run(key);
        return null;
      }
      sql('DELETE FROM codes WHERE email_key=?').run(key);
      sql('INSERT INTO users(email,created,password_hash) VALUES (?,?,?) ON CONFLICT(email) DO NOTHING')
        .run(email, now, initialPassword ? hashPassword(initialPassword) : '');
      let user = sql('SELECT * FROM users WHERE email=?').get(email);
      if (!user.nickname) {
        const nickname = defaultNickname(user.id);
        sql('UPDATE users SET nickname=? WHERE id=?').run(nickname, user.id);
        user = { ...user, nickname };
      }
      if (initialPassword && !user.password_hash) {
        const nextHash = hashPassword(initialPassword);
        sql('UPDATE users SET password_hash=? WHERE id=?').run(nextHash, user.id);
        user = { ...user, password_hash: nextHash };
      }
      return createSessionForUser(user, now, previousToken);
    });
  }

  function loginWithPassword(email, password, peer, previousToken) {
    const now = clock();
    const key = emailKey(email);
    return transaction(() => {
      sql('DELETE FROM throttle WHERE expires<=?').run(now);
      sql('DELETE FROM password_failures WHERE expires<=?').run(now);
      const failed = sql('SELECT count,locked_until FROM password_failures WHERE email_key=?').get(key);
      if (failed?.locked_until > now) return { limited: true, retryAfter: failed.locked_until - now };
      const bucket = 'pwd-ip:' + mac('peer', peer);
      if (!spend(bucket, 30, 3600, now)) return { limited: true };
      const user = sql('SELECT * FROM users WHERE email=?').get(email);
      const matches = verifyPassword(password, user?.password_hash || dummyPassword);
      if (!matches || !user?.password_hash) {
        const count = (failed?.count || 0) + 1;
        const wait = count < 5 ? 0 : Math.min(1800, 300 * 2 ** (count - 5));
        sql('INSERT OR REPLACE INTO password_failures VALUES (?,?,?,?)').run(key, count, now + wait, now + day);
        return null;
      }
      sql('DELETE FROM password_failures WHERE email_key=?').run(key);
      return createSessionForUser(user, now, previousToken);
    });
  }

  function setPassword(userId, token, currentPassword, newPassword) {
    return transaction(() => {
      const now = clock();
      const user = sql(`SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id
        WHERE u.id=? AND s.digest=? AND s.expires>?`).get(userId, digest(token), now);
      if (!user) return null;
      if (user.password_hash && !verifyPassword(currentPassword || '', user.password_hash)) {
        return 'mismatch';
      }
      const password_hash = hashPassword(newPassword);
      sql('UPDATE users SET password_hash=? WHERE id=?').run(password_hash, userId);
      sql('DELETE FROM sessions WHERE user_id=?').run(userId);
      sql('DELETE FROM password_failures WHERE email_key=?').run(emailKey(user.email));
      return createSessionForUser({ ...user, password_hash }, now);
    });
  }

  function userForToken(token) {
    if (!token) return null;
    const row = sql(`SELECT u.* FROM users u
      JOIN sessions s ON s.user_id=u.id WHERE s.digest=? AND s.expires>?`).get(digest(token), clock());
    return row ? publicUser(row) : null;
  }

  function updateProfile(userId, patch, publishAvatar) {
    return transaction(() => {
      const existing = sql('SELECT * FROM users WHERE id=?').get(userId);
      if (!existing) return null;
      const nickname = patch.game_nickname || patch.nickname || existing.game_nickname || existing.nickname;
      const [, , oshi, kind, value] = profileColumns.map(column => patch[column] ?? existing[column]);
      for (const field of ['nickname', 'game_nickname']) {
        const value = patch[field];
        if (value == null || value === existing[field] || (!value && field === 'game_nickname')) continue;
        if (!validName(value) || nameTaken(value, userId)) {
          throw Object.assign(new Error('该昵称不可用，请换一个。'), { code: 'nickname_unavailable' });
        }
      }
      publishAvatar?.();
      const row = sql(`UPDATE users SET nickname=?, game_nickname=?, oshi_character=?, avatar_kind=?, avatar_value=? WHERE id=? RETURNING *`)
        .get(nickname, '', oshi, kind, value, userId);
      const previousUpload = existing.avatar_kind === 'upload' && (kind !== 'upload' || value !== existing.avatar_value)
        ? existing.avatar_value : '';
      return { user: publicUser(row), previousUpload };
    });
  }

  function removeUnusedAvatar(filename, remove) {
    transaction(() => {
      if (!sql("SELECT 1 FROM users WHERE avatar_kind='upload' AND avatar_value=? LIMIT 1").get(filename)) remove();
    });
  }

  function addFavorite(user, kind, entity) {
    // Songs are represented by the user's fixed liked playlist. Keep the old
    // personal row as a read-only migration source, but never create one for a
    // new like.
    if (kind === 'song') {
      updateLikedSong(user, entity, true, null, true);
      return true;
    }
    if (sql('SELECT 1 FROM personal WHERE user_id=? AND kind=? AND entity=? AND favorite=1').get(user, kind, entity)) return true;
    if (sql('SELECT count(*) AS count FROM personal WHERE user_id=? AND ' + favoriteFilter).get(user).count >= 2000) return false;
    sql(`INSERT INTO personal(user_id,kind,entity,favorite,updated) VALUES (?,?,?,1,?)
      ON CONFLICT(user_id,kind,entity) DO UPDATE SET favorite=1, updated=excluded.updated`).run(user, kind, entity, clock());
    return true;
  }

  function updateFavorite(user, kind, entity, value) {
    return transaction(() => {
      if (value) return addFavorite(user, kind, entity);
      if (kind === 'song') {
        updateLikedSong(user, entity, false, null, true);
        return true;
      }
      sql('DELETE FROM personal WHERE user_id=? AND kind=? AND entity=?').run(user, kind, entity);
      sql('DELETE FROM subscriptions WHERE user_id=? AND kind=? AND entity=?').run(user, kind, entity);
      return true;
    });
  }

  function normalizePlaylistTrack(track) {
    const value = track && typeof track === 'object' ? track : {};
    const clean = {};
    for (const key of [
      'id',
      'songId',
      'versionId',
      'versionLabel',
      'durationMs',
      'releaseId',
      'albumId',
      'album',
      'trackNumber',
      'discNumber',
      'url',
      'sourceUrl',
      'artist',
      'name',
      'cover',
      'vocalists',
      'performanceId',
      'sessionId',
      'setlistNo',
      'sourceContext',
      'recordingLabel',
      'playable',
      'unplayable',
    ]) {
      if (value[key] !== undefined && value[key] !== null) clean[key] = value[key];
    }
    return clean;
  }
  function ensureLikedPlaylist(user) {
    let row = sql("SELECT id FROM playlists WHERE user_id=? AND system_key='liked'").get(user);
    if (!row) {
      const now = clock();
      sql('INSERT OR IGNORE INTO playlists(user_id,name,description,cover,created,updated,import_id,system_key) VALUES (?,?,?,?,?,?,?,?)')
        .run(user, '我喜欢的音乐', '', '', now, now, '', 'liked');
      row = sql("SELECT id FROM playlists WHERE user_id=? AND system_key='liked'").get(user);
    }
    const favorites = sql("SELECT entity FROM personal WHERE user_id=? AND kind='song' AND favorite=1 ORDER BY updated ASC,entity ASC").all(user);
    if (!favorites.length) return row.id;
    const existing = new Set(sql("SELECT json_extract(track_json,'$.songId') AS song FROM playlist_items WHERE playlist_id=?").all(row.id).map(item => String(item.song || '')));
    let position = Number(sql('SELECT max(position) AS position FROM playlist_items WHERE playlist_id=?').get(row.id)?.position || 0) + 1;
    const now = clock();
    for (const favorite of favorites) {
      const songId = String(favorite.entity);
      if (existing.has(songId)) continue;
      sql('INSERT INTO playlist_items(playlist_id,position,track_json,created,updated) VALUES (?,?,?,?,?)').run(
        row.id, position++, JSON.stringify({ id: songId, songId, name: songId, sourceContext: '我喜欢的音乐' }), now, now,
      );
    }
    return row.id;
  }
  function likedSongRows(user) {
    const playlistId = ensureLikedPlaylist(user);
    return sql("SELECT json_extract(track_json,'$.songId') AS songId, json_extract(track_json,'$.versionId') AS versionId FROM playlist_items WHERE playlist_id=? AND json_extract(track_json,'$.songId') IS NOT NULL ORDER BY position,id").all(playlistId);
  }
  function updateLikedSong(user, songId, value, rawTrack = null, managed = false) {
    const work = () => {
      const playlistId = ensureLikedPlaylist(user);
      const existing = sql("SELECT id,track_json FROM playlist_items WHERE playlist_id=? AND json_extract(track_json,'$.songId')=? ORDER BY position,id LIMIT 1").get(playlistId, songId);
      if (!value) {
        sql("DELETE FROM personal WHERE user_id=? AND kind='song' AND entity=?").run(user, songId);
        sql("DELETE FROM playlist_items WHERE playlist_id=? AND json_extract(track_json,'$.songId')=?").run(playlistId, songId);
        sql('UPDATE playlists SET updated=? WHERE id=?').run(clock(), playlistId);
        return likedSongRows(user);
      }
      if (existing && !rawTrack) return likedSongRows(user);
      const track = normalizePlaylistTrack(rawTrack || { id: songId, songId, name: songId, sourceContext: '我喜欢的音乐' });
      track.songId = songId;
      if (!track.id) track.id = songId;
      const now = clock();
      if (existing) sql('UPDATE playlist_items SET track_json=?,updated=? WHERE id=?').run(JSON.stringify(track), now, existing.id);
      else {
        const position = Number(sql('SELECT max(position) AS position FROM playlist_items WHERE playlist_id=?').get(playlistId)?.position || 0) + 1;
        sql('INSERT INTO playlist_items(playlist_id,position,track_json,created,updated) VALUES (?,?,?,?,?)').run(playlistId, position, JSON.stringify(track), now, now);
      }
      sql('UPDATE playlists SET updated=? WHERE id=?').run(now, playlistId);
      return likedSongRows(user);
    };
    return managed ? work() : transaction(work);
  }
  function importLikedSongs(user, tracks = []) {
    return transaction(() => {
      const playlistId = ensureLikedPlaylist(user);
      const existing = new Set(likedSongRows(user).map(row => String(row.songId)));
      let position = Number(sql('SELECT max(position) AS position FROM playlist_items WHERE playlist_id=?').get(playlistId)?.position || 0) + 1;
      const now = clock();
      for (const raw of tracks) {
        const track = normalizePlaylistTrack(raw);
        const songId = String(track.songId || '');
        if (!songId || existing.has(songId)) continue;
        track.songId = songId;
        if (!track.id) track.id = songId;
        sql('INSERT INTO playlist_items(playlist_id,position,track_json,created,updated) VALUES (?,?,?,?,?)').run(playlistId, position++, JSON.stringify(track), now, now);
        existing.add(songId);
      }
      sql('UPDATE playlists SET updated=? WHERE id=?').run(now, playlistId);
      return likedSongRows(user);
    });
  }
  function playlistRows(user) {
    ensureLikedPlaylist(user);
    return sql(
      'SELECT id,name,description,cover,created,updated,import_id,system_key FROM playlists WHERE user_id=? ORDER BY system_key DESC,updated DESC,id DESC',
    )
      .all(user)
      .map((row) => ({
        ...row,
        items: sql(
          'SELECT id,position,track_json,created,updated FROM playlist_items WHERE playlist_id=? ORDER BY position,id',
        )
          .all(row.id)
          .map((item) => ({
            id: item.id,
            position: item.position,
            track: parsePlaylistTrack(item.track_json, item.id),
            created: item.created,
            updated: item.updated,
          })),
      }));
  }
  function parsePlaylistTrack(value, itemId) {
    try {
      const track = JSON.parse(value);
      return track && typeof track === 'object' && !Array.isArray(track)
        ? track
        : { id: 'playlist-item-' + itemId, name: '资料暂不可用', unplayable: true };
    } catch {
      return { id: 'playlist-item-' + itemId, name: '资料暂不可用', unplayable: true };
    }
  }
  function playlist(user, id) {
    const row = sql(
      'SELECT id,name,description,cover,created,updated,import_id,system_key FROM playlists WHERE user_id=? AND id=?',
    ).get(user, id);
    if (!row) return null;
    row.items = sql(
      'SELECT id,position,track_json,created,updated FROM playlist_items WHERE playlist_id=? ORDER BY position,id',
    )
      .all(id)
      .map((item) => ({
        id: item.id,
        position: item.position,
        track: parsePlaylistTrack(item.track_json, item.id),
        created: item.created,
        updated: item.updated,
      }));
    return row;
  }
  function createPlaylist(user, fields = {}) {
    return transaction(() => {
      const now = clock();
      const name =
        String(fields.name || '')
          .trim()
          .slice(0, 80) || '我的歌单';
      const row = sql(
        'INSERT INTO playlists(user_id,name,description,cover,created,updated,import_id,system_key) VALUES (?,?,?,?,?,?,?,?) RETURNING id',
      ).get(
        user,
        name,
        String(fields.description || '')
          .trim()
          .slice(0, 240),
        String(fields.cover || '').slice(0, 400000),
        now,
        now,
        String(fields.importId || '').slice(0, 120),
        '',
      );
      let position = 1;
      for (const raw of Array.isArray(fields.tracks) ? fields.tracks : []) {
        const track = normalizePlaylistTrack(raw);
        if (!track.id && !track.songId) continue;
        sql('INSERT INTO playlist_items(playlist_id,position,track_json,created,updated) VALUES (?,?,?,?,?)').run(
          row.id,
          position++,
          JSON.stringify(track),
          now,
          now,
        );
      }
      return playlist(user, row.id);
    });
  }
  // Imports are keyed by the guest browser's stable playlist id. A retry returns
  // the existing account playlist and never replaces edits made after import.
  function importPlaylist(user, fields = {}) {
    const importId = String(fields.importId || '').slice(0, 120);
    if (!importId) return { playlist: createPlaylist(user, fields), created: true };
    const existing = sql('SELECT id FROM playlists WHERE user_id=? AND import_id=?').get(user, importId);
    if (existing) return { playlist: playlist(user, existing.id), created: false };
    try {
      return { playlist: createPlaylist(user, { ...fields, importId }), created: true };
    } catch (error) {
      if (!String(error?.message || '').includes('UNIQUE')) throw error;
      const retry = sql('SELECT id FROM playlists WHERE user_id=? AND import_id=?').get(user, importId);
      if (!retry) throw error;
      return { playlist: playlist(user, retry.id), created: false };
    }
  }
  function updatePlaylist(user, id, fields = {}) {
    return transaction(() => {
      const old = playlist(user, id);
      if (!old) return null;
      const now = clock();
      sql('UPDATE playlists SET name=?,description=?,cover=?,updated=? WHERE id=? AND user_id=?').run(
        fields.name == null ? old.name : String(fields.name).trim().slice(0, 80) || old.name,
        fields.description == null ? old.description : String(fields.description).trim().slice(0, 240),
        fields.cover == null ? old.cover : String(fields.cover).slice(0, 400000),
        now,
        id,
        user,
      );
      return playlist(user, id);
    });
  }
  function deletePlaylist(user, id) {
    return Boolean(sql("DELETE FROM playlists WHERE id=? AND user_id=? AND system_key='' ").run(id, user).changes);
  }
  function addPlaylistItems(user, id, tracks = [], { replace = false, restorePositions, previousIds } = {}) {
    return transaction(() => {
      const row = playlist(user, id);
      if (!row) return null;
      if (restorePositions) {
        if (replace || !Array.isArray(previousIds) || previousIds.length !== row.items.length ||
            row.items.some((item, i) => item.id !== previousIds[i])) return { conflict: true };
        const occupied = new Set(row.items.map(item => item.position));
        if (restorePositions.some(pos => occupied.has(pos))) return { conflict: true };
      }
      if (replace) sql('DELETE FROM playlist_items WHERE playlist_id=?').run(id);
      let position = replace ? 1 : Number(row.items.at(-1)?.position || 0) + 1;
      const now = clock();
      for (const [index, raw] of tracks.entries()) {
        const track = normalizePlaylistTrack(raw);
        if (!track.id && !track.songId) continue;
        sql('INSERT INTO playlist_items(playlist_id,position,track_json,created,updated) VALUES (?,?,?,?,?)').run(
          id,
          restorePositions ? restorePositions[index] : position++,
          JSON.stringify(track),
          now,
          now,
        );
      }
      sql('UPDATE playlists SET updated=? WHERE id=? AND user_id=?').run(now, id, user);
      return playlist(user, id);
    });
  }
  function reorderPlaylist(user, id, ids = [], previousIds, { minimal = false } = {}) {
    return transaction(() => {
      if (!sql('SELECT 1 FROM playlists WHERE id=? AND user_id=?').get(id, user)) return null;
      const current = sql('SELECT id,position FROM playlist_items WHERE playlist_id=? ORDER BY position').all(id);
      const currentIds = current.map(item => String(item.id));
      if (previousIds !== undefined && (
        !Array.isArray(previousIds) || previousIds.length !== currentIds.length ||
        previousIds.some((value, index) => String(value) !== currentIds[index])
      )) return { conflict: true, currentIds };

      const requested = ids.map(String);
      const selected = new Set(requested);
      const byId = new Map(current.map(item => [String(item.id), item]));
      if (selected.size !== requested.length || requested.some(key => !byId.has(key))) return { invalid: true };
      const ordered = requested.concat(currentIds.filter(key => !selected.has(key)));
      const changes = [];
      for (const [index, key] of ordered.entries()) {
        if (key !== currentIds[index]) changes.push({ id: byId.get(key).id, position: current[index].position });
      }
      if (changes.length) {
        const now = clock();
        // Vacate only the changed positions before swapping them under the unique position index.
        const vacate = sql('UPDATE playlist_items SET position=-position WHERE id=? AND playlist_id=?');
        const move = sql('UPDATE playlist_items SET position=?,updated=? WHERE id=? AND playlist_id=?');
        for (const item of changes) vacate.run(item.id, id);
        for (const item of changes) move.run(item.position, now, item.id, id);
        sql('UPDATE playlists SET updated=? WHERE id=?').run(now, id);
      }
      return minimal ? { id } : playlist(user, id);
    });
  }
  function removePlaylistItems(user, id, ids = [], returnRemoved = false) {
    return transaction(() => {
      const row = playlist(user, id);
      if (!row) return null;
      const list = [...new Set(ids.map(Number).filter(Number.isInteger))];
      if (list.length)
        sql(
          'DELETE FROM playlist_items WHERE playlist_id=? AND id IN (' + list.map(() => '?').join(',') + ')',
        ).run(id, ...list);
      const now = clock();
      sql('UPDATE playlists SET updated=? WHERE id=?').run(now, id);
      const result = playlist(user, id);
      if (!returnRemoved) return result;
      const selected = new Set(list);
      return { playlist: result, removed: row.items.filter(item => selected.has(item.id)) };
    });
  }
  function movePlaylistItems(user, sourceId, targetId, ids = []) {
    return transaction(() => {
      if (sourceId === targetId) return { conflict: true };
      const source = playlist(user, sourceId);
      const target = playlist(user, targetId);
      if (!source || !target || source.system_key || target.system_key) return null;
      const wanted = new Set(ids.map(Number).filter(Number.isInteger));
      const selected = source.items.filter(item => wanted.has(item.id));
      if (!selected.length || selected.length !== wanted.size) return { invalid: true };
      const now = clock();
      let position = Number(target.items.at(-1)?.position || 0) + 1;
      for (const item of selected) {
        sql('INSERT INTO playlist_items(playlist_id,position,track_json,created,updated) VALUES (?,?,?,?,?)')
          .run(targetId, position++, JSON.stringify(normalizePlaylistTrack(item.track)), now, now);
      }
      sql('DELETE FROM playlist_items WHERE playlist_id=? AND id IN (' + selected.map(() => '?').join(',') + ')').run(sourceId, ...selected.map(item => item.id));
      sql('UPDATE playlists SET updated=? WHERE id IN (?,?)').run(now, sourceId, targetId);
      return { source: playlist(user, sourceId), target: playlist(user, targetId) };
    });
  }

  const moderateText = (value) => sharedModerateText(value, 2000);
  function comments(songId, { before = Number.MAX_SAFE_INTEGER, limit = 30, user = 0, sort = 'new' } = {}) {
    const pageSize = Math.min(50, Math.max(1, Number(limit) || 30));
    const hot = sort === 'hot';
    const legacyBefore = typeof before !== 'string' || !before.includes(':');
    const cursor =
      typeof before === 'string' && before.includes(':')
        ? before.split(':').map(Number)
        : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
    const cursorLikes = hot ? (Number.isFinite(cursor[0]) ? cursor[0] : Number.MAX_SAFE_INTEGER) : null;
    const cursorId = legacyBefore
      ? (Number(before) || Number.MAX_SAFE_INTEGER)
      : (Number.isFinite(cursor[1]) ? cursor[1] : Number.MAX_SAFE_INTEGER);
    const cursorCreated = hot ? null : (
      typeof before === 'string' && before.includes(':')
        ? (Number.isFinite(cursor[0]) ? cursor[0] : Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER
    );
    const order = hot ? 'c.likes DESC,c.id DESC' : 'c.created DESC,c.id DESC';
    const predicate = hot
      ? '(c.likes<? OR (c.likes=? AND c.id<?))'
      : legacyBefore ? 'c.id<?' : '(c.created<? OR (c.created=? AND c.id<?))';
    const rows =
      sql(`SELECT c.id,c.song_id,c.user_id,c.parent_id,c.content,c.timestamp_ms,c.recording_id,c.created,c.updated,c.likes,
      u.nickname,u.avatar_kind,u.avatar_value,p.content AS parent_content,pu.nickname AS parent_nickname,
      EXISTS(SELECT 1 FROM music_comment_likes l WHERE l.comment_id=c.id AND l.user_id=?) AS liked
      FROM music_comments c JOIN users u ON u.id=c.user_id
      LEFT JOIN music_comments p ON p.id=c.parent_id AND p.song_id=c.song_id AND p.status='visible'
        AND NOT EXISTS(SELECT 1 FROM music_user_mutes pm WHERE pm.user_id=p.user_id)
      LEFT JOIN users pu ON pu.id=p.user_id
      WHERE c.song_id=? AND c.status='visible' AND NOT EXISTS(SELECT 1 FROM music_user_mutes m WHERE m.user_id=c.user_id) AND ${predicate}
      ORDER BY ${order} LIMIT ?`).all(
        ...(hot
          ? [user, songId, cursorLikes, cursorLikes, cursorId, pageSize + 1]
          : (legacyBefore
            ? [user, songId, cursorId, pageSize + 1]
            : [user, songId, cursorCreated, cursorCreated, cursorId, pageSize + 1])),
      );
    const hasNext = rows.length > pageSize;
    rows.splice(pageSize);
    const total = sql(
      "SELECT COUNT(*) AS n FROM music_comments c WHERE c.song_id=? AND c.status='visible' AND NOT EXISTS(SELECT 1 FROM music_user_mutes m WHERE m.user_id=c.user_id)",
    ).get(songId).n;
    const last = rows.at(-1);
    return {
      items: rows.map((row) => ({ ...row, liked: Boolean(row.liked) })),
      total,
      next: hasNext ? (hot ? `${last.likes}:${last.id}` : `${last.created}:${last.id}`) : null,
    };
  }
  function addComment(user, fields = {}) {
    return transaction(() => {
      if (sql('SELECT 1 FROM music_user_mutes WHERE user_id=?').get(user))
        return { rejected: '此账号暂时无法发表评论。' };
      const checkText = moderateText(fields.content);
      if (!checkText.ok) return { rejected: checkText.reason };
      const now = clock();
      const songId = String(fields.songId || '').slice(0, 160);
      if (!songId) return { rejected: '歌曲不存在。' };
      const parent = fields.parentId == null ? null : Number(fields.parentId);
      if (parent != null && (!Number.isSafeInteger(parent) || parent < 1)) return { rejected: '回复目标不存在。' };
      if (
        parent &&
        !sql("SELECT 1 FROM music_comments WHERE id=? AND song_id=? AND status='visible'").get(parent, songId)
      )
        return { rejected: '回复目标不存在。' };
      const timestamp =
        fields.timestampMs == null ? null : Math.max(0, Math.min(86_400_000, Number(fields.timestampMs) || 0));
      const recording = String(fields.recordingId || '').slice(0, 180);
      const submission = fields.submissionId ?? null;
      // A lost response can cause the same submission to be sent twice.
      if (submission !== null) {
        if (typeof submission !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(submission))
          return { rejected: '评论提交编号无效。' };
        const saved = sql('SELECT id,song_id,parent_id,content,timestamp_ms,recording_id FROM music_comments WHERE user_id=? AND submission_id=?').get(user, submission);
        if (saved) {
          if (saved.song_id !== songId || saved.parent_id !== parent || saved.content !== checkText.text ||
              saved.timestamp_ms !== timestamp || saved.recording_id !== recording)
            return { rejected: '评论内容已更改，请重新提交。' };
          return { id: saved.id };
        }
      }
      if (sql('SELECT COUNT(*) n FROM music_comments WHERE user_id=? AND created>?').get(user, now - 60).n >= 6)
        return { limited: true };
      const row = sql(
        'INSERT INTO music_comments(song_id,user_id,parent_id,content,timestamp_ms,recording_id,created,updated,submission_id) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
      ).get(
        songId,
        user,
        parent,
        checkText.text,
        timestamp,
        recording,
        now,
        now,
        submission,
      );
      return { id: row.id };
    });
  }
  function deleteComment(user, id) {
    return Boolean(
      sql(
        "UPDATE music_comments SET status='deleted',updated=? WHERE id=? AND user_id=? AND status='visible'",
      ).run(clock(), id, user).changes,
    );
  }
  function likeComment(user, id, value) {
    return transaction(() => {
      const exists = sql("SELECT 1 FROM music_comments WHERE id=? AND status='visible'").get(id);
      if (!exists) return false;
      if (value) {
        const added = sql('INSERT OR IGNORE INTO music_comment_likes VALUES (?,?,?)').run(
          id,
          user,
          clock(),
        ).changes;
        if (added) sql('UPDATE music_comments SET likes=likes+1 WHERE id=?').run(id);
      } else {
        const removed = sql('DELETE FROM music_comment_likes WHERE comment_id=? AND user_id=?').run(
          id,
          user,
        ).changes;
        if (removed) sql('UPDATE music_comments SET likes=MAX(0,likes-1) WHERE id=?').run(id);
      }
      return true;
    });
  }
  function reportComment(user, id, reason = '') {
    return transaction(() => {
      if (!sql("SELECT 1 FROM music_comments WHERE id=? AND status='visible'").get(id)) return false;
      return Boolean(
        sql('INSERT OR IGNORE INTO music_comment_reports(comment_id,user_id,reason,created) VALUES (?,?,?,?)').run(
          id,
          user,
          String(reason).slice(0, 200),
          clock(),
        ).changes,
      );
    });
  }
  function moderateComment(id, status, moderator = 0, reason = '') {
    return transaction(() => {
      const now = clock();
      const changed = Boolean(
        sql("UPDATE music_comments SET status=?,updated=? WHERE id=? AND status<>'deleted'").run(status, now, id)
          .changes,
      );
      if (changed && status === 'visible') sql('DELETE FROM music_comment_reports WHERE comment_id=?').run(id);
      if (changed && moderator)
        sql(
          'INSERT INTO music_comment_moderation(comment_id,moderator_id,status,reason,created) VALUES (?,?,?,?,?)',
        ).run(id, moderator, status, String(reason).slice(0, 500), now);
      return changed;
    });
  }
  function muteUser(id, reason = '') {
    if (!sql('SELECT 1 FROM users WHERE id=?').get(id)) return false;
    const now = clock();
    return Boolean(
      sql(`INSERT INTO music_user_mutes(user_id,reason,created,updated) VALUES (?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET reason=excluded.reason,updated=excluded.updated`).run(
        id,
        String(reason).slice(0, 200),
        now,
        now,
      ),
    );
  }
  function unmuteUser(id) {
    return Boolean(sql('DELETE FROM music_user_mutes WHERE user_id=?').run(id).changes);
  }
  function mutedUsers() {
    return sql('SELECT user_id,reason,created,updated FROM music_user_mutes ORDER BY updated DESC').all();
  }
  function moderationQueue({ limit = 50 } = {}) {
    return sql(`SELECT c.id,c.song_id,c.parent_id,c.content,c.status,c.timestamp_ms,c.recording_id,c.created,c.updated,c.likes,
      c.user_id,u.nickname,COUNT(r.id) AS reports,GROUP_CONCAT(DISTINCT r.reason) AS reasons FROM music_comments c JOIN users u ON u.id=c.user_id
      LEFT JOIN music_comment_reports r ON r.comment_id=c.id WHERE c.status='hidden'
      GROUP BY c.id ORDER BY reports DESC,c.updated DESC LIMIT ?`).all(
      Math.min(100, Math.max(1, Number(limit) || 50)),
    );
  }
  function reportedComments({ limit = 50 } = {}) {
    return sql(`SELECT c.id,c.song_id,c.user_id,c.content,c.status,c.created,c.updated,c.likes,u.nickname,
      COUNT(r.id) AS reports,GROUP_CONCAT(DISTINCT r.reason) AS reasons FROM music_comments c JOIN users u ON u.id=c.user_id
      JOIN music_comment_reports r ON r.comment_id=c.id WHERE c.status='visible' GROUP BY c.id
      ORDER BY reports DESC,c.updated DESC LIMIT ?`).all(Math.min(100, Math.max(1, Number(limit) || 50)));
  }
  function userComments(user) {
    return sql(
      'SELECT id,song_id,parent_id,content,status,timestamp_ms,recording_id,created,updated,likes FROM music_comments WHERE user_id=? ORDER BY created DESC,id DESC',
    ).all(user);
  }

  let cachedEditorial;
  function editorialSnapshot() {
    const version = sql('PRAGMA data_version').get().data_version;
    if (cachedEditorial?.version === version) return cachedEditorial;
    const rows = sql('SELECT kind,entity,field,value FROM editorial_overrides ORDER BY kind,entity,field').all();
    const revision = digest(JSON.stringify(rows)).slice(0, 24);
    const entities = new Map();
    for (const { kind, entity, field, value } of rows) {
      const key = kind + ':' + entity;
      if (!entities.has(key)) entities.set(key, {});
      entities.get(key)[field] = value;
    }
    return (cachedEditorial = { version, revision, rows, entities });
  }

  function editorialState(kind, entity) {
    return {
      overrides: Object.fromEntries(sql('SELECT field,value FROM editorial_overrides WHERE kind=? AND entity=? ORDER BY field')
        .all(kind, entity).map(row => [row.field, row.value])),
      history: sql('SELECT * FROM editorial_audit WHERE kind=? AND entity=? ORDER BY id DESC LIMIT 30').all(kind, entity),
    };
  }

  function writeEditorial(kind, entity, patch, base, editor, auditUnchanged = false) {
    for (const [field, value] of Object.entries(patch)) {
      const previous = sql('SELECT value FROM editorial_overrides WHERE kind=? AND entity=? AND field=?').get(kind, entity, field)?.value ?? null;
      if (previous === value && !auditUnchanged) continue;
      const now = clock();
      if (value === null) sql('DELETE FROM editorial_overrides WHERE kind=? AND entity=? AND field=?').run(kind, entity, field);
      else sql(`INSERT INTO editorial_overrides VALUES (?,?,?,?,?,?) ON CONFLICT(kind,entity,field) DO UPDATE SET
        value=excluded.value,updated=excluded.updated,editor_email=excluded.editor_email`).run(kind, entity, field, value, now, editor);
      sql(`INSERT INTO editorial_audit(kind,entity,field,old_value,new_value,editor_email,created,old_override,new_override)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(kind, entity, field, previous ?? base[field] ?? '', value ?? base[field] ?? '',
        editor, now, Number(previous !== null), Number(value !== null));
    }
    cachedEditorial = undefined;
    return editorialState(kind, entity);
  }

  function withEvidence(rows, items) {
    const byId = Map.groupBy(items, item => item.submission_id);
    return rows.map(row => ({ ...row, evidence: byId.get(row.id) || [] }));
  }

  function submissions(user) {
    return withEvidence(sql(queries.submissions).all(user),
      sql(queries.evidence + ' WHERE s.user_id=? ORDER BY e.id').all(user));
  }

  function submit(user, fields) {
    return transaction(() => {
      const existing = sql('SELECT id FROM submissions WHERE user_id=? AND client_key=?').get(user, fields.key);
      if (existing) return existing.id;
      if (sql('SELECT count(*) AS n FROM submissions WHERE user_id=?').get(user).n >= 200 ||
          sql('SELECT count(*) AS n FROM submissions WHERE user_id=? AND created>?').get(user, clock() - day).n >= 10) return null;
      const now = clock();
      const row = sql(`INSERT INTO submissions(user_id,client_key,page,category,entry,field,description,created,updated)
        VALUES(?,?,?,?,?,?,?,?,?) RETURNING id`).get(user, fields.key, fields.page, fields.category, fields.entry,
        fields.field, fields.description, now, now);
      if (fields.source) sql("INSERT INTO evidence(submission_id,client_key,description,source,created) VALUES (?,'initial','',?,?)").run(row.id, fields.source, now);
      return row.id;
    });
  }

  function addEvidence(user, id, fields) {
    return transaction(() => {
      const row = sql('SELECT status FROM submissions WHERE id=? AND user_id=?').get(id, user);
      if (!row) return 'missing';
      if (sql('SELECT id FROM evidence WHERE submission_id=? AND client_key=?').get(id, fields.key)) return 'ok';
      if (['accepted', 'closed'].includes(row.status)) return 'closed';
      if (sql('SELECT count(*) AS n FROM evidence WHERE submission_id=?').get(id).n >= 12) return 'limited';
      const now = clock();
      sql('INSERT INTO evidence(submission_id,client_key,description,source,created) VALUES (?,?,?,?,?)')
        .run(id, fields.key, fields.description, fields.source, now);
      sql("UPDATE submissions SET status='received',updated=? WHERE id=?").run(now, id);
      return 'ok';
    });
  }

  function queue(status, before) {
    const query = `SELECT id,page,category,entry,field,description,status,reply,created,updated FROM submissions
      WHERE (?='' OR status=?) AND id<? ORDER BY id DESC LIMIT 26`;
    const rows = sql(query).all(status, status, before);
    const next = rows.length > 25 ? rows[24].id : null;
    const items = rows.slice(0, 25);
    const counts = { all: 0, ...Object.fromEntries(submissionStatuses.map(value => [value, 0])) };
    for (const { status: value, n } of sql('SELECT status, count(*) AS n FROM submissions GROUP BY status').all()) {
      counts.all += n;
      if (submissionStatuses.includes(value)) counts[value] = n;
    }
    return { items: withEvidence(items, items.flatMap(row => sql(queries.evidence + ' WHERE e.submission_id=? ORDER BY e.id').all(row.id))), next, counts };
  }

  function review(id, status, reply) {
    return Boolean(sql('UPDATE submissions SET status=?,reply=?,updated=? WHERE id=?').run(status, reply, clock(), id).changes);
  }

  return {
    battlePlayers, nameTaken, issueCode, verifyCode, loginWithPassword, setPassword, seedAccounts, userForToken, updateProfile, removeUnusedAvatar,
    updateFavorite, submissions, submit, addEvidence, queue, review,
    playlists: playlistRows, playlist, createPlaylist, importPlaylist, updatePlaylist, deletePlaylist, addPlaylistItems, reorderPlaylist, removePlaylistItems, movePlaylistItems,
    comments, userComments, addComment, deleteComment, likeComment, reportComment, moderateComment, moderationQueue,
    reportedComments, muteUser, unmuteUser, mutedUsers,
    consumeChallenge(nonce, expiry, now) {
      return transaction(() => {
        sql('DELETE FROM used_challenges WHERE expires<=?').run(now);
        return Boolean(sql('INSERT OR IGNORE INTO used_challenges VALUES (?,?)').run(nonce, expiry).changes);
      });
    },
    editorialSnapshot, editorialState,
    auditEntry(id) { return sql('SELECT * FROM editorial_audit WHERE id=?').get(id); },
    editEditorial(kind, entity, patch, base, editor, resolution) {
      return transaction(() => {
        if (resolution && !review(resolution.id, 'accepted', resolution.reply)) return null;
        return writeEditorial(kind, entity, patch, base, editor);
      });
    },
    revertEditorial(row, base, editor) {
      return transaction(() => writeEditorial(row.kind, row.entity, {
        [row.field]: (row.old_override ?? Number(Boolean(row.old_value))) ? row.old_value : null,
      }, base, editor, true));
    },
    invalidateCode(issue) { sql('DELETE FROM codes WHERE email_key=? AND digest=?').run(issue.key, issue.hash); },
    revoke(token) { if (token) sql('DELETE FROM sessions WHERE digest=?').run(digest(token)); },
    removeAccount(user) {
      return transaction(() => {
        const previous = sql('SELECT avatar_kind,avatar_value FROM users WHERE id=?').get(user.id);
        sql('DELETE FROM codes WHERE email_key=?').run(emailKey(user.email));
        sql('DELETE FROM users WHERE id=?').run(user.id);
        return previous?.avatar_kind === 'upload' ? previous.avatar_value : '';
      });
    },
    personal(user) { return sql(queries.favorites).all(user); },
    likedSongs(user) { return likedSongRows(user); },
    updateLikedSong,
    importLikedSongs,
    subscriptions(user) {
      return sql('SELECT kind,entity,created FROM subscriptions WHERE user_id=? ORDER BY created DESC').all(user);
    },
    activeSubscriptions(user) {
      return sql(`SELECT s.kind,s.entity,s.created FROM subscriptions s
        JOIN subscription_settings flags ON flags.user_id=s.user_id AND flags.enabled=1
        LEFT JOIN personal p ON p.user_id=s.user_id AND p.kind=s.kind AND p.entity=s.entity
        WHERE s.user_id=? AND ((s.kind='category' AND s.entity='all')
          OR (s.kind IN ('character','voice','event') AND p.favorite=1))
        ORDER BY s.created DESC`).all(user);
    },
    subscriptionsEnabled(user) {
      return !!sql('SELECT enabled FROM subscription_settings WHERE user_id=?').get(user)?.enabled;
    },
    setSubscriptionsEnabled(user, enabled) {
      transaction(() => {
        sql('INSERT INTO subscription_settings(user_id,enabled) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled')
          .run(user, enabled ? 1 : 0);
        if (!enabled) sql('DELETE FROM calendar_links WHERE user_id=?').run(user);
      });
    },
    subscribe(user, items, enable) {
      return transaction(() => {
        for (const {kind,entity} of items) {
          if (enable) {
            if (kind !== 'category' && !addFavorite(user, kind, entity)) return false;
            sql('INSERT OR IGNORE INTO subscriptions VALUES (?,?,?,?)').run(user,kind,entity,clock());
          }
          else sql('DELETE FROM subscriptions WHERE user_id=? AND kind=? AND entity=?').run(user,kind,entity);
        }
        return true;
      });
    },
    hasCalendar(user) { return !!sql('SELECT 1 FROM calendar_links WHERE user_id=?').get(user); },
    calendarOwner(token) { return sql('SELECT user_id FROM calendar_links JOIN subscription_settings USING(user_id) WHERE digest=? AND enabled=1').get(digest(token))?.user_id; },
    calendarLink(user, enable) {
      if (!enable) {
        sql('DELETE FROM calendar_links WHERE user_id=?').run(user);
        return null;
      }
      const token = randomBytes(32).toString('hex');
      sql('INSERT OR REPLACE INTO calendar_links VALUES (?,?)').run(user,digest(token));
      return '/calendar/private/' + token + '.ics';
    },
    reads(user) {
      return sql('SELECT event,version,read_at FROM notice_reads WHERE user_id=? AND read_at>?').all(user, clock() - 90 * day);
    },
    markRead(user, notices) {
      transaction(() => {
        sql('DELETE FROM notice_reads WHERE user_id=? AND read_at<=?').run(user, clock() - 90 * day);
        for (const { id, version } of notices) {
          sql(`INSERT INTO notice_reads VALUES (?,?,?,?)
            ON CONFLICT(user_id,event) DO UPDATE SET version=excluded.version,read_at=excluded.read_at`).run(user, id, version, clock());
        }
      });
    },
    close() { db.close(); },
  };
}

module.exports = { openAccountStore, sessionSeconds };
