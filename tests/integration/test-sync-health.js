'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createMonitor } = require('../../src/server/sync-health');
const { status } = require('../../src/server/server-data-sync');

async function test() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'uma-sync-health-'));
  let active = false, time = 200000, revision = 'previous', reads = 0;
  const server = http.createServer((req, res) => {
    reads++;
    res.setHeader('Connection', 'close');
    res.end(JSON.stringify({ build_id: revision + '-api14', items: [{ id: 'event' }] }));
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const updates = path.join(root, 'data/auto_update');
    await fs.mkdir(updates, {recursive:true});
    await fs.mkdir(path.join(root, 'data/generated'));
    await fs.writeFile(path.join(root, 'data/generated/catalog-manifest.json'), '{"build_id":"live"}');
    const state = {steps: { catalogs: { status: 'ok', finished_at: time - 900 } },
      pending_dependencies: ['catalogs'], deferred: {catalogs:'memory'}, pending_since: {catalogs:time-700},
      overseas: {manifest: {setlists: {checked_at: time-1200, sha256:'abc'}}, installed: {setlists:'abc'}}};
    await fs.writeFile(path.join(updates, 'runner.json'), JSON.stringify(state));
    const alerts = [];
    const monitor = createMonitor({root, port: server.address().port, active: () => active,
      translation: {probeTranslation: async () => {}, translationBlockCode: ''},
      readStatus: status, clock: () => time*1000, send: async (text,id) => alerts.push(id)});
    await monitor.check();
    assert.equal(reads,0);
    active = true;
    await monitor.check();
    const waiting = await status(root, time);
    assert.equal(waiting.publication.catalogs.deferred, 'memory');
    assert.equal(waiting.sources.setlists.status, 'overdue');
    assert.equal(waiting.delivery.readable_at, null);
    assert.deepEqual(alerts, ['sync-catalog-200000']);
    time += 610;
    revision = 'live';
    await monitor.check();
    await monitor.check();
    assert.equal((await status(root,time)).delivery.readable_at, time);
    assert.equal(reads,2);
    assert.deepEqual(alerts, ['sync-catalog-200000','sync-sources-200000']);
  } finally {
    server.close();
    await fs.rm(root, {force:true,recursive:true});
  }
}
test().catch(err => { console.error(err); process.exitCode = 1; });
