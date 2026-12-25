'use strict';

const { renderUpdateEmail } = require('./server-account.js');

const HOUR = 3600;
const urgent = new Set(['dispatch', 'receiver', 'catalog', 'delivery']);
const labels = {
  dispatch: '自动补采', dispatch_expiry: '令牌有效期', receiver: '国内接收',
  source_receive: '资料下载', source_collection: '上游采集', source_channel: '节目来源',
  source_schedule: '采集调度', publication: '本地更新', catalog: '目录发布',
  delivery: '页面同步', translation: '自动翻译', music_timeout: '音乐资料补全',
};

function translationItem(rows, blocked) {
  const lines = rows.slice(0, 3).map(row => {
    const title = String(row.title || '').replace(/\s+/g, ' ').trim();
    return row.key + ' · ' + (title.length > 60 ? title.slice(0, 60) + '…' : title);
  });
  if (rows.length > lines.length) lines.push('另有 ' + (rows.length - lines.length) + ' 篇等待翻译。');
  if (blocked) lines.unshift(blocked);
  return { label: rows.length + ' 篇新闻等待翻译超过 2 小时', text: lines.join('\n') };
}

function digest(items, critical) {
  const title = critical ? '站点更新需要检查' : '资料更新提醒';
  const summary = '有 ' + items.length + ' 项更新需要关注。' +
    (critical ? '请优先检查影响资料发布的问题。' : '普通提醒每 12 小时最多发送一次。');
  const footer = '赛马娘演出综合站 · 非官方演出与音乐资料库';
  return {
    subject: '赛马娘演出综合站 · ' + title,
    text: [title, summary, ...items.map(item => item.label + '\n' + item.text), footer].join('\n\n'),
    html: renderUpdateEmail({ title, summary, items, footer }),
  };
}

// Re-evaluate live conditions when the cooldown ends. No stale mail is queued.
function createNotifier({ active, send, archiveRequest }) {
  let nextNewsCheck = 0;
  return async function notify(state, issues, now) {
    const alerts = state.alerts ||= {};
    const mail = state.mail ||= {};
    if (issues) {
      for (const key of Object.keys(alerts)) if (!issues[key]) delete alerts[key];
      for (const key of Object.keys(issues)) alerts[key] ||= { since: now };
    }
    if (!send || !active() || now < (mail.retry || 0)) return;

    const normalDue = !mail.last || now - mail.last >= 12 * HOUR;
    const urgentDue = !mail.urgent || now - mail.urgent >= HOUR;
    const keys = Object.keys(issues || {}).filter(key => {
      const alert = alerts[key];
      if (alert.sent || now < (alert.retry || 0)) return false;
      // A brief recovery between two slow runs must not generate hourly mail.
      if (key === 'receiver' && mail.receiver && now - mail.receiver < 12 * HOUR) return false;
      if (urgent.has(key)) return urgentDue;
      // A partial collection can recover on the next dispatch (12 minutes
      // plus collection and receipt). Missing downloads keep the usual grace.
      const grace = key === 'source_channel' ? 24 * HOUR : key === 'source_collection' ? 1200 : 600;
      return normalDue && now - alert.since >= grace;
    });

    let rows = [];
    if (normalDue && archiveRequest && (keys.length || now >= nextNewsCheck)) {
      nextNewsCheck = now + 300;
      try { rows = await archiveRequest('overdue_translations'); }
      catch { console.error('[news] overdue translation check unavailable'); }
    }
    if ((!keys.length && !rows.length) || !active()) return;

    const critical = keys.some(key => urgent.has(key));
    const items = keys.filter(key => key !== 'translation' || !rows.length)
      .sort((a, b) => Number(urgent.has(b)) - Number(urgent.has(a)))
      .map(key => ({ label: labels[key], text: issues[key] }));
    if (rows.length) items.push(translationItem(rows, issues?.translation));
    const first = keys[0];
    const id = first ? 'sync-' + first + '-' + alerts[first].since :
      'news-translation-' + rows[0].key + '-' + rows[0].first_revision;
    try {
      await send(digest(items, critical), id);
    } catch {
      mail.retry = now + 900;
      console.error('[sync] update mail unavailable');
      return;
    }
    delete mail.retry;
    if (critical) mail.urgent = now;
    if (keys.includes('receiver')) mail.receiver = now;
    if (rows.length || keys.some(key => !urgent.has(key))) mail.last = now;
    for (const key of keys) alerts[key].sent = now;
    if (rows.length) {
      if (issues?.translation) alerts.translation.sent ||= now;
      try {
        await archiveRequest('alert_sent', {
          rows: rows.map(({ key, first_revision }) => ({ key, first_revision })),
        });
      } catch { console.error('[news] failed to record translation notification'); }
    }
  };
}

module.exports = { createNotifier };
