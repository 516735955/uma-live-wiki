'use strict';

const assert = require('node:assert/strict');
const { openAccountStore } = require('../../src/server/account-store.js');

const store = openAccountStore(':memory:', 'music-library-test-secret', () => 1_700_000_000);
try {
  const email = 'library@example.invalid';
  store.seedAccounts([email]);
  const issued = store.issueCode(email, '127.0.0.1');
  const session = store.verifyCode(email, issued.code, '127.0.0.1', '');
  assert.ok(session?.user?.id);
  const userId = session.user.id;
  const secondEmail = 'library-second@example.invalid';
  store.seedAccounts([secondEmail]);
  const secondCode = store.issueCode(secondEmail, '127.0.0.1');
  const secondSession = store.verifyCode(secondEmail, secondCode.code, '127.0.0.1', '');
  const secondUserId = secondSession.user.id;

  const playlist = store.createPlaylist(userId, { name: '演出现场', description: '完整顺序' });
  const saved = store.addPlaylistItems(userId, playlist.id, [
    {
      songId: 'song-a',
      versionId: 'live-a',
      versionLabel: '现场版',
      sourceUrl: 'https://example.invalid/source',
      recordingLabel: '首演',
      trackNumber: 1,
      discNumber: 1,
      name: 'A',
      url: 'https://example.invalid/a.ogg',
      vocalists: [{ characterId: 'c1' }],
    },
    { songId: 'song-a', versionId: 'live-a', name: 'A encore', unplayable: true },
  ]);
  assert.equal(saved.items.length, 2);
  const originalIds = saved.items.map((item) => item.id);
  const guarded = store.reorderPlaylist(userId, playlist.id, [originalIds[1], originalIds[0]], originalIds);
  assert.equal(guarded.conflict, undefined);
  const order = [...originalIds].reverse();
  assert.deepEqual(store.reorderPlaylist(userId, playlist.id, order, order, { minimal: true }), { id: playlist.id });
  assert.equal(store.reorderPlaylist(userId, playlist.id, [order[0], order[0]], order).invalid, true);
  assert.equal(store.reorderPlaylist(secondUserId, playlist.id, order, order), null);
  const stale = store.reorderPlaylist(userId, playlist.id, originalIds, originalIds);
  assert.equal(stale.conflict, true);
  const reordered = store.reorderPlaylist(userId, playlist.id, [saved.items[1].id, saved.items[0].id]);
  assert.equal(reordered.items[0].track.name, 'A encore');
  assert.equal(store.removePlaylistItems(userId, playlist.id, [reordered.items[0].id]).items.length, 1);

  const submission = {
    submissionId: 'test-retry',
    songId: 'song-a',
    content: '现场很棒',
    timestampMs: 1200,
    recordingId: 'live-a',
  };
  const comment = store.addComment(userId, submission);
  assert.ok(comment.id);
  assert.equal(store.addComment(userId, submission).id, comment.id);
  assert.ok(store.addComment(userId, { ...submission, content: '不同的内容' }).rejected);
  assert.equal(store.comments('song-a').total, 1);
  assert.equal(store.likeComment(userId, comment.id, true), true);
  assert.equal(store.reportComment(userId, comment.id, '测试'), true);
  assert.equal(store.reportedComments()[0].reasons, '测试');
  assert.equal(store.muteUser(999999), false);
  assert.equal(store.moderateComment(comment.id, 'hidden'), true);
  assert.equal(store.moderationQueue().length, 1);
  assert.equal(store.moderateComment(comment.id, 'visible'), true);
  assert.equal(store.comments('song-a').items[0].likes, 1);
  store.addComment(userId, { songId: 'song-a', content: '第二条' });
  store.addComment(userId, { songId: 'song-a', content: '第三条' });
  const firstPage = store.comments('song-a', { limit: 2 });
  assert.equal(firstPage.items.length, 2);
  assert.ok(firstPage.next);
  const secondPage = store.comments('song-a', { limit: 2, before: firstPage.next });
  assert.equal(secondPage.items.length, 1);
  assert.equal(new Set([...firstPage.items, ...secondPage.items].map((row) => row.id)).size, 3);
  assert.equal(store.comments('song-a', { limit: 2, before: firstPage.items[1].id }).items.length, 1);
  assert.equal(reordered.items[1].track.versionLabel, '现场版');

  const other = store.addComment(userId, { songId: 'song-b', content: '另一首歌' });
  assert.deepEqual(store.addComment(userId, { songId: 'song-a', content: '错误回复', parentId: other.id }), {
    rejected: '回复目标不存在。',
  });
  store.muteUser(userId, '测试静音');
  assert.equal(store.comments('song-a').total, 0);
  assert.equal(store.mutedUsers().length, 1);
  assert(store.addComment(userId, { songId: 'song-a', content: '暂时不可见' }).rejected);
  store.unmuteUser(userId);
  assert.equal(store.comments('song-a').total, 3);
  assert.ok(store.comments('song-a', { sort: 'hot', limit: 1 }).next);
  const parent = store.addComment(secondUserId, { songId: 'song-c', content: '父评论' });
  const child = store.addComment(userId, { songId: 'song-c', content: '子评论', parentId: parent.id });
  const thread = store.comments('song-c').items.find((row) => row.id === child.id);
  assert.equal(thread.parent_content, '父评论');
  assert.equal(thread.parent_nickname, store.comments('song-c').items.find((row) => row.id === parent.id).nickname);
  store.moderateComment(parent.id, 'hidden');
  const hiddenParentReply = store.comments('song-c').items.find((row) => row.id === child.id);
  assert.equal(hiddenParentReply.parent_content, null);
  assert.equal(hiddenParentReply.parent_nickname, null);
  store.moderateComment(parent.id, 'visible');
  store.muteUser(secondUserId, '测试静音父评论作者');
  const mutedParentReply = store.comments('song-c').items.find((row) => row.id === child.id);
  assert.equal(mutedParentReply.parent_content, null);
  assert.equal(mutedParentReply.parent_nickname, null);
  console.log('music library integration: ok');
} finally {
  store.close();
}
