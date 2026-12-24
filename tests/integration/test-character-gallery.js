'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createService } = require('../../src/server/server-character-gallery');

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'uma-gallery-'));
  const manifest = path.join(root, 'manifest.json');
  const service = createService({ root });
  const read = view => service.handle({}, {}, new URLSearchParams({ id:'yukinobijin', view }),
    (_, status, body) => ({ status, ...body }));
  const entries = {
    tea: { category: 'stand', asset_stem: 'chara_stand_1029_102913', caption: 'Snowy Girl of Tea and Cake' },
    full: { category: 'stand', caption: 'Snowy Girl of Tea and Cake (Full Body)' },
    autumn: { category: 'stand', asset_stem: 'chara_stand_1029_102902' },
    comic: { category: '1koma', caption: '1koma - Yukino Bijin 2 (EN)' },
    reaction: { category: 'stamp', caption: 'In-game stamp (EN)', source_file: '100063GL.png' },
    story: { category: 'story', caption: 'Story Still - 幻想世界ウマネスト' },
    mainStory: { category: 'story', caption: 'Story Still - Main Story Act 1 Dream in the Making' },
    mainStoryPart2: { category: 'story', caption: 'Story Still - Main Story Act 2 種を貴方に、希望は巡る' },
    card: { category: 'support', caption: 'Yukino Bijin SSR Support Card', source_file: 'Support Card 30031.png' },
    post: { category: 'socials', caption: 'New Years 2022', source_file: 'Uma musu anime-1344659609970114565-20201231 070008-img1.jpg' },
    unknownYear: { category: 'socials', caption: 'New Years 2024', source_file: 'new-years-artwork.png' },
  };
  for (const [id, row] of Object.entries(entries)) {
    Object.assign(row, { path: id + '.webp', source_key: id, char_ids: ['yukinobijin'], timestamp: '2030-01-01' });
  }
  try {
    await fs.writeFile(manifest, JSON.stringify({ entries }));
    const [gallery, stickers] = await Promise.all([read('gallery'), read('stickers')]);
    assert.equal(gallery.status, 200);
    const byId = Object.fromEntries(gallery.entries.map(entry => [entry.id, entry]));
    assert.equal(gallery.entries[0].id, 'autumn');
    assert.equal(byId.tea.title, '茶の子雪ん子');
    assert.equal(byId.full.published, '2024-01-31');
    assert.equal(byId.comic.version, 'en');
    assert.equal(byId.comic.published, '');
    assert.equal(byId.story.spoiler, true);
    assert.equal(byId.story.published, '2021-06-29');
    assert.equal(byId.mainStory.published, '2022-03-18');
    assert.match(byId.mainStory.title, /第一部 终章前篇/);
    assert.equal(byId.mainStoryPart2.published, '2025-07-22');
    assert.match(byId.mainStoryPart2.title, /第二部 后篇/);
    assert.equal(byId.post.published, '2021-01-01');
    assert.equal(byId.unknownYear.published, '');
    assert.ok(gallery.entries.every(e => !/[a-zA-Z]/.test(e.title)));
    assert.deepEqual(stickers.entries.map(e => e.id), ['reaction']);
    await fs.writeFile(manifest, '{');
    assert.equal((await read('gallery')).entries.length, gallery.entries.length);
    await fs.writeFile(manifest + '.new', JSON.stringify({ entries: { tea: entries.tea } }));
    await fs.rename(manifest + '.new', manifest);
    assert.deepEqual((await read('gallery')).entries.map(e => e.id), ['tea']);
    console.log('gallery editions, releases and manifest replacement ok');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
