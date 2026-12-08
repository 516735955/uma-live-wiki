import { prefetchBattleAudio } from './audio-engine.js';

export class BattleApiError extends Error {
  constructor(status, data) {
    super(data?.message ?? '听音大作战请求失败');
    this.status = status;
    this.code = data?.error;
  }
}

export class BattleApiClient {
  constructor({ base = '/api/battle', fetcher = globalThis.fetch?.bind(globalThis),
    EventSourceClass = globalThis.EventSource } = {}) {
    this.base = base.replace(/\/$/, '');
    this.fetcher = fetcher;
    this.EventSourceClass = EventSourceClass;
  }

  url(path, query = {}) {
    const values = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null));
    return this.base + '/' + path + (values.size ? '?' + values : '');
  }

  async request(path, { query, body, signal } = {}) {
    const response = await this.fetcher(this.url(path, query), {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store', signal,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new BattleApiError(response.status, data);
    return data;
  }

  bootstrap(signal) { return this.request('bootstrap', { signal }); }
  profile(signal) { return this.request('profile', { signal }); }
  syncProfile(body, accountId) { return this.request('profile/sync', { body: { ...body, accountId } }); }
  async soloRound(path, body) {
    const data = await this.request(path, { body });
    const next = data.nextPrefetch;
    if (next) prefetchBattleAudio([...next.audioTokens, next.okeToken].filter(Boolean).map(token => this.audioUrl(token)));
    return data;
  }
  startSolo(body) { return this.soloRound('solo/start', body); }
  answerSolo(body) { return this.soloRound('solo/answer', body); }
  finishSolo(body) { return this.request('solo/finish', { body }); }
  audioUrl(tok) { return this.url('stream', { tok }); }
  renewAudio(body) { return this.request('stream/token', { body }); }
  listRooms(signal) { return this.request('rooms', { signal }); }
  getRoom(room, signal) { return this.request('room', { query: { room }, signal }); }
  createRoom(body) { return this.request('rooms/create', { body }); }
  joinRoom(body) { return this.request('rooms/join', { body }); }
  roomAction(body) { return this.request('rooms/action', { body }); }
  leaderboard(query, signal) { return this.request('leaderboard', { query, signal }); }

  subscribeRoom({ room, clientId, onState, onError = () => {}, onRemoved = () => {}, pollMs = 2000 }) {
    let closed = false;
    let source;
    let pollTimer;
    let reconnectTimer;
    let request;
    let attempt = 0;
    let version = -1;
    const accept = state => {
      if (closed || !state || state.version <= version) return;
      version = state.version;
      onState(state);
    };
    const close = () => {
      closed = true;
      source?.close();
      clearTimeout(pollTimer);
      clearTimeout(reconnectTimer);
      request?.abort();
    };
    const removed = () => { close(); onRemoved(); };
    const poll = async () => {
      pollTimer = null;
      if (closed || request) return;
      const current = new AbortController();
      request = current;
      try { accept(await this.getRoom(room, current.signal)); }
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
      const stream = new this.EventSourceClass(this.url('rooms/stream', { room, clientId }));
      source = stream;
      stream.addEventListener('room', event => {
        if (source !== stream || closed) return;
        attempt = 0;
        clearTimeout(pollTimer);
        request?.abort();
        request = null;
        try { accept(JSON.parse(event.data)); }
        catch (error) { onError(error); }
      });
      stream.addEventListener('removed', removed);
      stream.onerror = event => {
        if (closed || source !== stream) return;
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
