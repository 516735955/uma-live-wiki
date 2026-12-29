import { checkCancelled, timeoutSignal } from '../request-signal.js';
import { gameApi, gameName } from './game-mode.js';

export class BattleApiError extends Error {
  constructor(status, data) {
    super(data?.message ?? gameName + '请求失败');
    this.status = status;
    this.code = data?.error;
  }
}

// An online event wakes a pending retry immediately. Leaving the round cancels it.
export function retryDelay(attempt, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    let timer;
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener('online', finish);
      signal?.removeEventListener('abort', finish);
      resolve(!signal?.aborted);
    };
    timer = setTimeout(finish, Math.min(8000, 300 * 2 ** Math.min(5, attempt)));
    window.addEventListener('online', finish, { once: true });
    signal?.addEventListener('abort', finish, { once: true });
  });
}

export class BattleApiClient {
  constructor({ base = gameApi, fetcher = globalThis.fetch?.bind(globalThis),
    EventSourceClass = globalThis.EventSource } = {}) {
    this.base = base.replace(/\/$/, '');
    this.fetcher = fetcher;
    this.EventSourceClass = EventSourceClass;
  }

  url(path, query = {}) {
    const values = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null));
    return this.base + '/' + path + (values.size ? '?' + values : '');
  }

  async request(path, options = {}) {
    // Only repeat read-only lobby requests. In-game writes have their own acknowledgement rules.
    const read = options.body === undefined && (['bootstrap','profile','history','card','credits','rooms','leaderboard','voice-summary'].includes(path)
      || (path === 'solo/state' && options.query?.recover === 1));
    try {
      return await this.send(path, options);
    } catch (error) {
      if (!read || options.signal?.aborted || error?.name === 'AbortError' ||
          (error.status && error.status < 500 && error.code !== 'invalid_response')) throw error;
      if (globalThis.navigator?.onLine === false || !await retryDelay(0, options.signal)) throw error;
      return this.send(path, options);
    }
  }

  async send(path, { query, body, signal, release, begin = false }) {
    const request = new AbortController();
    const cancel = () => request.abort();
    if (signal?.aborted) cancel();
    else signal?.addEventListener('abort', cancel, { once: true });
    const urgent = ['rooms/action','solo/answer','solo/ready','solo/state'].includes(path);
    const roomPress = path === 'rooms/action' && body?.action === 'submit';
    const quickState = path === 'solo/state' && !query?.resume && !body?.takeOver;
    const timeoutMs = roomPress ? 550 : path === 'solo/answer' ? 2200 : quickState ? 4000 : 15_000;
    const timeout = setTimeout(() => request.abort(new DOMException('Request timeout', 'TimeoutError')),
      timeoutMs);
    const sent = performance.now();
    let response, received, data;
    try {
      response = await this.fetcher(this.url(path, { ...query, battle_release: release }), {
        method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
        priority: urgent ? 'high' : 'auto', signal: request.signal,
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      });
      received = performance.now();
      data = await response.json().catch(() => null);
      checkCancelled(request.signal);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
    if (!response.ok) throw new BattleApiError(response.status, data);
    if (!data || typeof data !== 'object') throw new BattleApiError(response.status, {
      error: 'invalid_response', message: '游戏数据格式异常，请重试',
    });
    if (Number.isFinite(data.serverTime)) {
      data.clockOffset = data.serverTime - (sent + received) / 2;
      data.roundTripMs = received - sent;
    }
    if (begin || path === 'history/replay' || path === 'room' || path === 'rooms' || path === 'solo/state' || path === 'bootstrap') {
      const serving = response.headers?.get('X-Uma-Battle-Release');
      const version = /^[a-f0-9]{40}$/.test(serving || '') ? serving : undefined;
      data.mediaRelease = version;
    }
    return data;
  }

  bootstrap(signal) { return this.request('bootstrap', { query: { shape: 'compact', deferVoice: 1 }, signal }); }
  profile(signal) { return this.request('profile', { signal }); }
  identifyRequest(path, query, release = this.sessionRelease) {
    const route = this.base.endsWith('/identify') ? path : 'identify/' + path;
    return this.request(route, { query, release, signal: timeoutSignal(path === 'clue' ? 5000 : 10000) });
  }
  identifyClue(params, release) { return this.identifyRequest('clue', params, release); }
  identifyExample(type, character, release) { return this.identifyRequest('example', { type, character }, release); }
  identifyAlbum(character, release) { return this.identifyRequest('album', { character }, release); }
  async soloRound(path, body) {
    const begin = path === 'solo/start';
    return this.request(path, { body, begin, release: begin ? undefined : this.sessionRelease });
  }
  startSolo(body) { return this.soloRound('solo/start', body); }
  readySolo(body) { return this.request('solo/ready', { body, release: this.sessionRelease }); }
  skipSolo(body) { return this.soloRound('solo/skip', body); }
  soloState(runId, pulse = false) { return this.request('solo/state', { query: { runId, ...(pulse ? { pulse: 1 } : {}) }, release: this.sessionRelease }); }
  soloRecovery(runId, release) { return this.request('solo/state', { query: { runId, recover: 1 }, release }); }
  resumeSolo(snapshot, release, takeOver) {
    return this.request('solo/state', takeOver ? { body: { ...snapshot, takeOver: true }, release } :
      { query: { runId: snapshot.runId, resume: 1 }, release });
  }
  checkSolo(runId, release) { return this.request('solo/state', { query: { runId, check: 1 }, release }); }
  answerSolo(body) { return this.soloRound('solo/answer', body); }
  replaySolo(body) { return this.soloRound('solo/replay', body); }
  finishSolo(body, release = this.sessionRelease) { return this.request('solo/finish', { body, release }); }
  dismissSolo(runId, release = this.sessionRelease) {
    // Losing the notification simply retains the replay until its normal expiry.
    void this.request('solo/dismiss', { body: { runId }, release }).catch(() => {});
  }
  audioUrl(tok, { playToEnd = false, release = this.sessionRelease } = {}) {
    return playToEnd ? this.url('audio/' + encodeURIComponent(tok), { battle_release: release }) :
      this.url('stream', { tok, battle_release: release });
  }
  renewAudio(body) { return this.request('stream/token', { body, release: this.sessionRelease }); }
  listRooms(signal) { return this.request('rooms', { signal }); }
  getRoom(room, signal, release = this.sessionRelease) { return this.request('room', { query: { room, compact:1 }, signal, release }); }
  createRoom(body) { return this.request('rooms/create', { body, begin: true }); }
  joinRoom(body) { return this.request('rooms/join', { body, begin: true }); }
  roomAction(body, release = this.sessionRelease) { return this.request('rooms/action', { body: { ...body, compact: true }, release }); }
  setRoomBot(room, enabled) {
    return this.roomAction({ room, action: enabled ? 'add-bot' : 'remove-bot' });
  }
  leaderboard(query, signal) { return this.request('leaderboard', { query, signal }); }

  subscribeRoom({ room, clientId, onState, onError = () => {}, onRemoved = () => {}, pollMs = 2000 }) {
    const release = this.sessionRelease;
    let closed = false;
    let source;
    let pollTimer;
    let reconnectTimer;
    let openTimer;
    let request;
    let attempt = 0;
    let version = -1;
    const accept = state => {
      if (closed || !state || state.version <= version) return;
      onState(state);
      version = state.version;
    };
    const close = () => {
      closed = true;
      source?.close();
      clearTimeout(pollTimer);
      clearTimeout(reconnectTimer);
      clearTimeout(openTimer);
      request?.abort();
    };
    const removed = stream => {
      if (closed || (stream && source !== stream)) return;
      close(); onRemoved();
    };
    const poll = async () => {
      pollTimer = null;
      if (closed || request) return;
      const current = new AbortController();
      request = current;
      try { accept(await this.getRoom(room, current.signal, release)); }
      catch (error) {
        if (closed || current.signal.aborted) return;
        if ([403, 404].includes(error.status)) return removed();
        onError(error);
      } finally {
        if (request === current) request = null;
        if (!closed && !current.signal.aborted) pollTimer = setTimeout(poll, pollMs);
      }
    };
    const connect = () => {
      if (closed) return;
      let stream;
      try { stream = new this.EventSourceClass(this.url('rooms/stream', { room, clientId, battle_release: release })); }
      catch (error) {
        onError(error);
        if (!closed) poll();
        return;
      }
      source = stream;
      openTimer = setTimeout(() => {
        stream.onerror(new Error('房间状态接收超时'));
      }, 8000);
      stream.addEventListener('room', event => {
        if (source !== stream || closed) return;
        let data;
        try {
          data = JSON.parse(event.data);
          if (!Number.isInteger(data?.version)) throw new Error('房间状态异常');
        } catch (error) { stream.onerror(error); return; }
        attempt = 0;
        clearTimeout(openTimer);
        clearTimeout(pollTimer);
        pollTimer = null;
        request?.abort();
        request = null;
        try { accept(data); }
        catch (error) { stream.onerror(error); }
      });
      stream.addEventListener('removed', () => removed(stream));
      stream.onerror = event => {
        if (closed || source !== stream) return;
        clearTimeout(openTimer);
        stream.close();
        source = null;
        if (!pollTimer && !request) poll();
        reconnectTimer = setTimeout(connect, Math.min(15_000, 1000 * 2 ** attempt++));
        onError(event);
      };
    };
    if (this.EventSourceClass) connect();
    else poll();
    return close;
  }
}
