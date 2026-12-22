'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createMonitor, incidents } = require('../../src/server/sync-health');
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
    assert.equal(waiting.sources.setlists.received_age, null);
    assert.equal(waiting.receiver.status, 'waiting');
    assert.equal(waiting.delivery.readable_at, null);
    assert.deepEqual(alerts, ['sync-catalog-200000']);
    time += 610;
    revision = 'live';
    await monitor.check();
    await monitor.check();
    assert.equal((await status(root,time)).delivery.readable_at, time);
    assert.equal(reads,2);
    assert.deepEqual(alerts, ['sync-catalog-200000','sync-source_schedule-200000']);
    const scheduled = { ...waiting, sources: {
      ...waiting.sources,
      setlists: { ...waiting.sources.setlists, status: 'scheduled_lag', check_age: 2400, received: true }
    }};
    assert.match(incidents(scheduled, time, '', scheduled.delivery).source_schedule, /GitHub/);
    const dispatchIssues = dispatch => incidents({ ...scheduled, dispatch }, time, '', null);
    assert.match(dispatchIssues({ configured: false, waiting_since: time - 30 }).dispatch, /缺少/);
    assert.match(dispatchIssues({ configured: true, status: 401, failures: 1 }).dispatch, /撤销/);
    assert.match(dispatchIssues({ configured: true, expires_soon: true }).dispatch_expiry, /七天/);
    assert.equal(dispatchIssues({ configured: true, status: 200, failures: 0 }).dispatch, undefined);
    const failed = { ...waiting, manifest_available: true, sources: {
      programs: { status: 'partial', received: true, check_age: 30 }
    }};
    assert.match(incidents(failed, time, '', null).source_collection, /返回异常/);
    const stalled = { ...waiting, receiver: { status: 'receiver_stale', deadline: 720,
      received_at: time - 721 } };
    assert.match(incidents(stalled, time, '', null).receiver, /接收端/);
    state.overseas.received_at = time;
    state.overseas.failures = {setlists:'ValueError'};
    await fs.writeFile(path.join(updates, 'runner.json'), JSON.stringify(state));
    const incomplete = await status(root, time);
    assert.equal(incomplete.sources.images.status, 'not_received');
    assert.match(incidents(incomplete, time, '', null).source_receive, /setlists（下载或校验失败）/);
    delete state.overseas.failures;
    state.overseas.manifest.programs = {checked_at: time, success_at: time-1550, sha256:'xyz', fallback:'pakatube'};
    state.overseas.installed.programs = 'xyz';
    await fs.writeFile(path.join(updates, 'runner.json'), JSON.stringify(state));
    const recovered = await status(root, time);
    assert.equal(recovered.sources.programs.status, 'fallback');
    assert.equal(recovered.sources.programs.success_at, time-1550);
    assert.match(incidents(recovered, time, '', null).source_channel, /PakaTube/);
    assert.equal(incidents(recovered, time, '', null).source_collection, undefined);
    assert.equal((await status(root, time+1200)).sources.programs.status, 'overdue');
    assert.equal((await status(root,time)).sources.setlists.status, 'scheduled_lag');
    const stopped = await status(root, time+721);
    assert.equal(stopped.receiver.status, 'receiver_stale');
    assert(!incidents(stopped, time+721, '', null).source_schedule);
  } finally {
    server.close();
    await fs.rm(root, {force:true,recursive:true});
  }
}
test().catch(err => { console.error(err); process.exitCode = 1; });
