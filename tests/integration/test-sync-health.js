'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createMonitor, incidents } = require('../../src/server/sync-health');
const { status } = require('../../src/server/server-data-sync');
const { createNotifier } = require('../../src/server/update-alerts');

async function testDigests() {
  let active = true, fail = false;
  const sent = [], attempts = [], acknowledged = [];
  let rows = [];
  const start = 200000;
  const options = {
    active: () => active,
    send: async (message, id) => {
      attempts.push(id);
      if (fail) throw new Error('mail unavailable');
      sent.push(message);
    },
    archiveRequest: async (operation, args) => {
      if (operation === 'overdue_translations') return rows;
      assert.equal(operation, 'alert_sent');
      acknowledged.push(args.rows);
      rows = [];
    },
  };
  let notify = createNotifier(options);
  let state = { alerts: { translation: { since: start - 3600, sent: start - 3500 } } };
  const issues = { translation: '余额不足', source_schedule: '任务延迟', publication: '目录更新失败' };
  await notify(state, issues, start);
  assert.equal(sent.length, 0);
  rows = Array.from({length:19}, (_, i) => ({
    key: 'official-' + i, first_revision: 2, title: '<标题> & ' + i, error: 'private upstream error',
  }));
  await notify(state, issues, start + 610);
  assert.equal(sent.length, 1);
  assert.equal(acknowledged[0].length, 19);
  assert.deepEqual(acknowledged[0][0], { key:'official-0', first_revision:2 });
  assert.match(sent[0].html, /19 篇新闻/);
  assert.match(sent[0].html, /&lt;标题&gt; &amp; 0/);
  assert.match(sent[0].text, /任务延迟[\s\S]*目录更新失败[\s\S]*余额不足/);
  assert.doesNotMatch(JSON.stringify(sent), /private upstream error/);
  assert.doesNotMatch(JSON.stringify(state), /官方|标题|余额不足/);

  // A cutover or a brief recovery must not reset the notification clocks.
  notify = createNotifier(options);
  state = JSON.parse(JSON.stringify(state));
  await notify(state, {}, start + 620);
  await notify(state, issues, start + 630);
  await notify(state, issues, start + 1260);
  assert.equal(sent.length, 1);
  await notify(state, { dispatch:'授权失效', receiver:'接收失败' }, start + 1270);
  assert.equal(sent.length, 2);
  assert.match(sent[1].text, /授权失效[\s\S]*接收失败/);
  await notify(state, {}, start + 1280);
  await notify(state, {receiver:'接收失败'}, start + 1290);
  assert.equal(sent.length, 2);
  await notify(state, {receiver:'接收失败'}, start + 5600);
  assert.equal(sent.length, 2, 'the same receiver flapping across checks does not send hourly mail');
  await notify(state, {}, start + 5700);
  await notify(state, {}, start + 44000);
  assert.equal(sent.length, 2, 'recovered issues are not queued for later');

  rows = [{ key:'official-NEW', first_revision:1, title:'新稿' }];
  fail = true;
  await notify(state, {}, start + 45000);
  assert.equal(acknowledged.length, 1, 'delivery failure must leave news unacknowledged');
  fail = false;
  await notify(state, {}, start + 45899);
  assert.equal(attempts.length, 3);
  await notify(state, {}, start + 45900);
  assert.equal(sent.length, 3);
  assert.equal(attempts[2], attempts[3]);
  assert.equal(acknowledged.length, 2);
  const fallback = { source_channel:'PakaTube 已核实' };
  const fallbackState = {};
  await notify(fallbackState, fallback, start);
  await notify(fallbackState, fallback, start + 3600);
  assert.equal(sent.length, 3, 'verified fallback does not need an hourly alert');
  await notify(fallbackState, fallback, start + 86400);
  assert.equal(sent.length, 4, 'prolonged loss of the primary channel is still reported');
  await notify(fallbackState, fallback, start + 172800);
  assert.equal(sent.length, 4);
  const collectionState = {};
  const collection = { source_collection: '部分节目待核实' };
  await notify(collectionState, collection, start);
  await notify(collectionState, collection, start + 780);
  assert.equal(sent.length, 4, 'allow one recovery dispatch before notifying');
  await notify(collectionState, collection, start + 1200);
  assert.equal(sent.length, 5);
  active = false;
  await notify(state, {dispatch:'令牌到期'}, start + 47000);
  assert.equal(sent.length, 5);
}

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
      pending_dependencies: ['catalogs'], deferred: {catalogs:'memory'}, pending_since: {catalogs:time-1800},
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
    assert.equal(incidents(waiting, time - 1, '', null).catalog, undefined);
    assert.match(incidents(waiting, time, '', null).catalog, /30 分钟/);
    const failedBuild = { ...waiting, publication: { catalogs: { ...waiting.publication.catalogs, status: 'failed' } } };
    assert.match(incidents(failedBuild, time - 1200, '', null).catalog, /10 分钟/);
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
    const partial = { publication: { 'music-metadata': { status: 'partial', partial_since: time } } };
    assert.equal(incidents(partial, time + 600, '', null).music_timeout, undefined);
    assert.match(incidents(partial, time + 21600, '', null).music_timeout, /6 小时/);
    state.overseas.received_at = time;
    state.overseas.failures = {setlists:'ValueError'};
    await fs.writeFile(path.join(updates, 'runner.json'), JSON.stringify(state));
    const incomplete = await status(root, time);
    assert.equal(incomplete.sources.images.status, 'not_received');
    assert.match(incidents(incomplete, time, '', null).source_receive, /活动歌单（下载或校验失败）/);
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
test().then(testDigests).catch(err => { console.error(err); process.exitCode = 1; });
