'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createNotifier } = require('./update-alerts.js');
const sourceNames = {
  images: '节目缩略图', programs: '官方节目', setlists: '活动歌单', history: '历史资料',
  voices: '声优', venues: '会场', horses: '原型马',
  'music-radio': '音乐电台', 'music-metadata': '音乐与歌词', 'music-readings': '歌词读音',
  events: '活动', catalogs: '目录发布', 'event-localization': '活动翻译', 'event-images': '活动图片',
  'voice-backfill': '声优补录', 'horse-backfill': '原型马补录', 'pedigree-build': '血统表',
  'venue-backfill': '会场补录', 'song-pool': '曲库', 'music-build': '音乐资料', 'search-pronunciations': '搜索读音',
};

const sourceName = key => sourceNames[key] || key;

const stateFile = root => path.join(root, 'data/auto_update/sync-health.json');
async function load(root) {
  try { return JSON.parse(await fs.readFile(stateFile(root), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}

async function readDelivery(root) {
  const { delivery } = await load(root);
  return delivery || null;
}

// State persists across deployments. An incident generates one notification
// until a successful check clears it. Keep addresses and API errors private.
function incidents(sync, now, blocked, delivery) {
  const issues = {};
  const sources = Object.entries(sync.sources || {});
  const incomplete = sources.filter(([, row]) => row.status === 'partial');
  const missing = sources.filter(([, row]) =>
    row.status === 'download_failed' || (!row.received && row.status !== 'partial'));
  const scheduled = sources.filter(([, row]) => row.status === 'scheduled_lag');
  const overdue = sources.filter(([, row]) => row.status === 'overdue' && row.received);
  if (sync.receiver?.status === 'receiver_stale')
    issues.receiver = '国内接收端已超过 ' + Math.round((sync.receiver.deadline || 0) / 60) +
      ' 分钟未成功检查快照，接收链路可能中断（最近检查 ' +
      (sync.receiver.received_at ? new Date(sync.receiver.received_at * 1000).toISOString() : '无') + '）。';
  if (!sync.manifest_available || !sources.length)
    issues.source_receive = '无法读取 data-sync 清单，接收端将继续重试。';
  else if (missing.length)
    issues.source_receive = '采集结果未完整接收，涉及' +
      missing.map(([key, row]) => sourceName(key) + (row.status === 'download_failed' ? '（下载或校验失败）' : '（未接收）')).join('、') + '。';
  if (incomplete.length)
    issues.source_collection = 'GitHub 采集返回异常，涉及' + incomplete.map(([key]) => sourceName(key)).join('、') + '。';
  if (sync.sources?.programs?.status === 'fallback')
    issues.source_channel = 'YouTube 节目采集受限，PakaTube 节目清单与已核实的资料相符。系统会继续重试 YouTube。';
  if (overdue.length && !issues.receiver && sync.manifest_available)
    issues.source_schedule = '采集检查已超过时限，涉及' +
      overdue.map(([key, row]) => sourceName(key) + '（' + Math.round((row.check_age || 0) / 60) + ' 分钟）').join('、') + '。';
  else if (scheduled.length)
    issues.source_schedule = 'GitHub 采集调度延迟，已接收旧快照，涉及' +
      scheduled.map(([key, row]) => sourceName(key) + '（' + Math.round((row.check_age || 0) / 60) + ' 分钟）').join('、') + '。';
  const dispatch = sync.dispatch;
  if (dispatch?.configured === false && dispatch.waiting_since && sync.manifest_available)
    issues.dispatch = '采集已逾期，服务器缺少 GitHub 补触发凭据，仍在等待上游定时任务。';
  else if (dispatch?.failures && dispatch.status === 401)
    issues.dispatch = 'GitHub 拒绝了采集补触发凭据，请检查令牌是否到期或已撤销。';
  else if (dispatch?.failures >= 2)
    issues.dispatch = 'GitHub 采集补触发连续失败，请检查仓库权限与令牌有效期。';
  else if (dispatch?.configured && dispatch.expires_soon)
    issues.dispatch_expiry = 'GitHub 采集补触发令牌将在七天内到期或已过期，请更换。';
  const catalog = sync.publication?.catalogs;
  const failed = Object.entries(sync.publication || {}).filter(([, step]) => step.status === 'failed');
  if (failed.length) issues.publication = '本地更新步骤失败，请检查' + failed.map(([name]) => sourceName(name)).join('、') + '。';
  const metadata = sync.publication?.['music-metadata'];
  if (metadata?.status === 'partial' && metadata.partial_since && now - metadata.partial_since >= 6 * 3600)
    issues.music_timeout = '音乐资料已写入，部分补充资料因来源超时已等待超过 6 小时。系统将继续重试。';
  // During a cutover, the outgoing game server can hold memory until players finish.
  const waitingForMemory = catalog?.deferred === 'memory' && catalog.status === 'ok';
  if (catalog?.pending && catalog.pending_since && now - catalog.pending_since >= (waitingForMemory ? 1800 : 600))
    issues.catalog = waitingForMemory ? '目录发布等待内存已超过 30 分钟。系统会在内存恢复后重试。' : '采集结果等待目录发布已超过 10 分钟。';
  if (delivery?.observed_at && !delivery.readable_at && now - delivery.observed_at >= 300)
    issues.delivery = '新目录生成超过 5 分钟，活动接口尚未返回同一版本。';
  if (blocked) issues.translation = blocked === '54004' ?
    '百度翻译余额不足，已暂停常规请求。原文仍可阅读，系统将低频检查恢复状态。' :
    '翻译服务已暂停，请检查额度、配置或服务状态。';
  return issues;
}

function createMonitor({ root, port, active, translation, readStatus, send, archiveRequest, clock = Date.now }) {
  const notify = createNotifier({ active, send, archiveRequest });
  let busy = false;
  async function check() {
    if (busy || !active()) return;
    busy = true;
    try {
      const now = Math.floor(clock() / 1000);
      const state = await load(root);
      const before = JSON.stringify(state);
      let issues = null;
      if (readStatus) {
        try { issues = await checkCatalog(state, now); }
        catch (error) { console.error('[sync] catalog check failed:', error.code || error.name); }
      }
      if (!active()) return;
      await notify(state, issues, now);
      if (active() && before !== JSON.stringify(state)) {
        const target = stateFile(root);
        const temporary = target + '.' + process.pid + '.tmp';
        await fs.writeFile(temporary, JSON.stringify(state), { mode: 0o600 });
        await fs.rename(temporary, target);
      }
    } finally { busy = false; }
  }

  async function checkCatalog(state, now) {
    const file = path.join(root, 'data/generated/catalog-manifest.json');
    const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
    if (manifest.build_id && state.delivery?.build_id !== manifest.build_id) {
      state.delivery = { build_id: manifest.build_id, generated_at: Date.parse(manifest.generated_at) / 1000 || null,
        observed_at: now, readable_at: null };
    }
    const delivery = state.delivery;
    if (delivery && !delivery.readable_at && active()) {
      try {
        // Exercise the same event list endpoint as the browser. No visitor
        // identifier or client telemetry is needed to confirm availability.
        const response = await fetch('http://127.0.0.1:' + port + '/api/catalog/events?page=1&page_size=1',
          { signal: AbortSignal.timeout(6000), redirect: 'error' });
        const data = await response.json();
        if (response.ok && Array.isArray(data.items) && data.items.length &&
            String(data.build_id).split('-api')[0] === delivery.build_id)
          delivery.readable_at = Math.floor(clock() / 1000);
      } catch { /* Retry on the next active tick. */ }
    }
    if (!active()) return;
    await translation.probeTranslation();
    const sync = await readStatus(root, now);
    if (!sync || !active()) return;
    if (delivery) {
      delivery.translation_paused = !!translation.translationBlockCode;
      delivery.alerts_configured = !!send;
    }
    return incidents(sync, now, translation.translationBlockCode, delivery);
  }
  return { check, start() {
    const tick = () => check().catch(error => console.error('[sync] health check failed:', error.code || error.name));
    setTimeout(tick, 10000).unref();
    setInterval(tick, 30000).unref();
  } };
}

module.exports = { createMonitor, readDelivery, incidents };
