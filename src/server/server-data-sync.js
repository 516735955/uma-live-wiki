'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const channel = 'UCAWxPGGuIfWME2KTLUmSCHw';
const topic = 'https://www.youtube.com/feeds/videos.xml?channel_id=' + channel;
let nextHint = 0;

async function status(root, now = Math.floor(Date.now() / 1000)) {
  const state = JSON.parse(await fs.readFile(path.join(root, 'data/auto_update/runner.json'), 'utf8'));
  const upstream = state.overseas;
  if (!upstream) return null;
  const sources = {};
  for (const [name, row] of Object.entries(upstream.manifest || {})) {
    if (!/^[a-z-]+$/.test(name)) continue;
    const checked = row.checked_at || 0;
    const stale = now - checked >= (['programs','images','setlists'].includes(name) ? 1200 : 108000);
    sources[name] = {
      checked_at: checked, success_at: row.success_at || null, updated_at: row.updated_at || null,
      status: upstream.failures?.[name] ? 'download_failed' : stale ? 'overdue' : row.error ? 'partial' : 'ok',
      received: !!row.sha256 && row.sha256 === upstream.installed?.[name],
      installed_at: upstream.installed_at?.[name] || null,
    };
  }
  const publication = {};
  for (const name of ['events','programs','setlists','catalogs','event-localization','event-images',
    'voice-backfill','horse-backfill','pedigree-build','venue-backfill','song-pool','music-build','search-pronunciations']) {
    const row = state.steps?.[name];
    const pending = !!state.pending_dependencies?.includes(name);
    if (row || pending) publication[name] = {
      status: row?.status || 'waiting', finished_at: row?.finished_at || null,
      changed_at: row?.changed_at || null, last_success_at: row?.last_success_at || null, pending,
      pending_since: pending ? state.pending_since?.[name] || null : null,
      deferred: pending && state.deferred?.[name] === 'memory' ? 'memory' : null,
    };
  }
  const delivery = await require('./sync-health.js').readDelivery(root);
  return {ref: upstream.ref, received_at: upstream.received_at,
    manifest_available: !!Object.keys(sources).length && !upstream.failures?.manifest,
    alerts_configured: !!(process.env.UMA_ACCOUNT_MAIL_KEY && process.env.UMA_ACCOUNT_MAIL_FROM),
    manifest_changed_at: upstream.manifest_changed_at || null, sources, publication, delivery,
    dispatch: { configured: !!upstream.dispatcher, last_at: upstream.dispatch_at || null,
      status: upstream.dispatch_status || null, next_at: upstream.dispatch_due || null,
      waiting_since: upstream.dispatch_waiting_since || null, failures: upstream.dispatch_failures || 0 }};
}

// An unauthenticated notification can only bring forward one routine portal
// check. Never persist a request body, follow links or dispatch a workflow.
async function notify(root, req, res, params) {
  const reply = (status, text = '') => {
    res.writeHead(status, {'Cache-Control':'no-store', 'Content-Type':'text/plain; charset=utf-8'});
    res.end(text);
  };
  if (req.method === 'GET') {
    const challenge = params.get('hub.challenge');
    if (params.get('hub.mode') !== 'subscribe' || params.get('hub.topic') !== topic ||
        !challenge || challenge.length > 1024) return reply(404);
    return reply(200, challenge);
  }
  if (req.method !== 'POST') return reply(405);
  if (Date.now() < nextHint) { req.resume(); return reply(204); }
  if (!/^(?:application\/(?:atom\+)?xml|text\/xml)\b/i.test(req.headers['content-type'] || '')) return reply(415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > 65536) return reply(413);
    chunks.push(chunk);
  }
  if (!Buffer.concat(chunks).toString().includes('<yt:channelId>' + channel + '</yt:channelId>')) return reply(204);
  if (Date.now() >= nextHint) {
    nextHint = Date.now() + 300000;
    await fs.writeFile(path.join(root, 'data/auto_update/.video-hint'), '');
  }
  return reply(204);
}

module.exports = {status, notify};
