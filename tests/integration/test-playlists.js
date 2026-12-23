'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openAccountStore } = require('../../src/server/account-store.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-playlists-'));
const file = path.join(dir, 'accounts.sqlite');
try {
  const store = openAccountStore(file, 'playlist-test-secret');
  store.seedAccounts(['playlist@example.invalid']);

  const first = store.importPlaylist(1, {
    importId: 'g-12345678',
    name: '现场歌单',
    description: '首次导入',
    tracks: [{ id: 'song-a' }, { id: 'song-b' }, { id: 'song-c' }],
  });
  assert.equal(first.created, true);
  assert.deepEqual(first.playlist.items.map(item => item.track.id), ['song-a', 'song-b', 'song-c']);

  const retry = store.importPlaylist(1, {
    importId: 'g-12345678',
    name: '被修改的本地名称',
    description: '不同内容',
    tracks: [{ id: 'song-x' }],
  });
  assert.equal(retry.created, false);
  assert.equal(retry.playlist.id, first.playlist.id);
  assert.deepEqual(retry.playlist.items.map(item => item.track.id), ['song-a', 'song-b', 'song-c']);

  const renamed = store.updatePlaylist(1, first.playlist.id, { name: '账号内修改' });
  const afterAccountEdit = store.importPlaylist(1, {
    importId: 'g-12345678', name: '再次变化', tracks: [{ id: 'song-z' }],
  });
  assert.equal(afterAccountEdit.created, false);
  assert.equal(afterAccountEdit.playlist.name, renamed.name);
  assert.deepEqual(afterAccountEdit.playlist.items.map(item => item.track.id), ['song-a', 'song-b', 'song-c']);

  const id = first.playlist.id;
  const deleted = store.removePlaylistItems(1, id, [first.playlist.items[1].id], true);
  const restore = {
    restorePositions: deleted.removed.map(item => item.position),
    previousIds: deleted.playlist.items.map(item => item.id),
  };
  const tracks = deleted.removed.map(item => item.track);
  const recovered = store.addPlaylistItems(1, id, tracks, restore);
  assert.deepEqual(recovered.items.map(item => item.track.id), ['song-a', 'song-b', 'song-c']);
  assert.equal(recovered.items[2].id, first.playlist.items[2].id);
  assert.equal(store.addPlaylistItems(1, id, tracks, restore).conflict, true);

  const ordinaryOne = store.createPlaylist(1, { name: '普通歌单', tracks: [{ id: 'same' }] });
  const ordinaryTwo = store.createPlaylist(1, { name: '普通歌单', tracks: [{ id: 'same' }] });
  assert.notEqual(ordinaryOne.id, ordinaryTwo.id);
  store.close();
  console.log('playlist import idempotency, order preservation and account edit protection passed');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
