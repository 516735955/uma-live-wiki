import { account, openAccountModal, updateAccountProfile } from '../account-state.js';
import { BattleApiClient } from './api-client.js';

const storageKey = 'uma.battle.profile.v1';
const shared = ['achievements', 'collection', 'confusion', 'best', 'stats'];
const fields = [...shared, 'nickname', 'mistakes', 'stageModel'];
const copy = value => JSON.parse(JSON.stringify(value));
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, copy(value[key])]));
const blank = () => ({ nickname: '', achievements: {}, collection: {}, confusion: {}, mistakes: [],
  stageModel: null, best: {}, stats: {} });
import { nicknamePattern } from '../nickname.js';

function browserStorage() {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

export class BattleIdentityAdapter {
  constructor({ storage = browserStorage(), api = new BattleApiClient(), accountState = account, openAccount = openAccountModal } = {}) {
    this.storage = storage;
    this.api = api;
    this.account = accountState || account;
    this._openAccount = openAccount || openAccountModal;
    this.profile = Vue.reactive(blank());
    this.currentId = null;
    this.pending = new Map();
    this.dirty = new Set();
    this.flush = () => {
      clearTimeout(this.saveTimer);
      if (this.guestDirty) {
        this.write(storageKey, this.guest);
        this.guestDirty = false;
      }
      if (!this.currentId || !this.dirty.size) return;
      this.write(this.key(this.currentId), this.profile);
      if (shared.some(key => this.dirty.has(key))) void this.mergeGuestDataToAccount().catch(() => {});
      else this.dirty.clear();
    };
    globalThis.addEventListener?.('pagehide', this.flush);
    this.versions = new Map();
    this.guest = this.read(storageKey);
    this.stopWatching = Vue.watch(() => this.account.user?.id, id => {
      if (this.guestDirty) this.flush();
      if (this.currentId && this.dirty.size) this.write(this.key(this.currentId), this.profile);
      clearTimeout(this.saveTimer);
      this.dirty.clear();
      this.currentId = id == null ? null : String(id);
      const value = this.currentId ? this.read(this.key(this.currentId)) : this.guest;
      Object.assign(this.profile, blank(), pick(value, fields));
      if (this.currentId) {
        this.dirty = new Set(shared);
        this.changed(this.currentId);
        void this.mergeGuestDataToAccount().catch(() => {});
      }
    }, { immediate: true, flush: 'sync' });
    if (Vue.getCurrentScope?.()) Vue.onScopeDispose(() => {
      this.flush();
      clearTimeout(this.guestTimer);
      globalThis.removeEventListener?.('pagehide', this.flush);
      this.stopWatching();
    });
  }

  key(id) { return storageKey + '.account.' + id; }

  read(key) {
    try {
      const saved = JSON.parse(this.storage?.getItem(key) ?? 'null');
      return saved && typeof saved === 'object' ? pick(saved, [...fields, 'mergedAccounts', 'guestTotals', 'guestConfusions', 'guestBatch']) : {};
    } catch { return {}; }
  }

  write(key, value) {
    try { this.storage?.setItem(key, JSON.stringify(value)); }
    catch { /* An unavailable store leaves the active profile in memory. */ }
  }

  identity(server = {}) {
    const user = this.account.user;
    return {
      kind: user ? 'account' : 'guest', account_id: user?.id == null ? null : String(user.id),
      guest_id: server.guest_id ?? null,
      nickname: user?.gameNickname || user?.nickname || this.profile.nickname,
      accountNickname: user?.nickname || '', gameNickname: user?.gameNickname || '',
      avatarUrl: user?.avatar ?? '', favoriteCharacterId: user?.oshi?.id ?? null,
      accountAvailable: this.account.enabled,
    };
  }

  openAccount() { this._openAccount(this.account.user ? 'settings' : ''); }

  load() { return this.profile; }

  changed(id) { this.versions.set(id, (this.versions.get(id) ?? 0) + 1); }

  save(changes) {
    const values = pick(changes, fields.filter(key => changes[key] !== this.profile[key]));
    Object.assign(this.profile, values);
    if (this.currentId) {
      this.changed(this.currentId);
      for (const key of Object.keys(values)) this.dirty.add(key);
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(this.flush, 250);
    } else {
      if (shared.some(key => Object.hasOwn(values, key))) {
        this.guest.guestTotals ??= {};
        this.guest.guestConfusions ??= {};
        for (const id of this.guest.mergedAccounts || []) {
          this.guest.guestTotals[id] = this.guest.stats || {};
          this.guest.guestConfusions[id] = this.guest.confusion || {};
        }
        this.guest.mergedAccounts = [];
        this.guest.guestBatch = crypto.randomUUID?.() || Array.from(
          crypto.getRandomValues(new Uint8Array(18)), byte => byte.toString(16).padStart(2, '0')).join('');
      }
      Object.assign(this.guest, values);
      this.guestDirty = true;
      if (Object.hasOwn(values, 'nickname')) this.flush();
      else if (!this.guestTimer) this.guestTimer = setTimeout(() => {
        this.guestTimer = null;
        if (this.guestDirty) this.flush();
      }, 10_000);
    }
    return this.load();
  }

  async setNickname(value) {
    const nickname = String(value ?? '').trim();
    if (nickname && !nicknamePattern.test(nickname)) return '';
    if (this.account.user) {
      const user = await updateAccountProfile({ gameNickname: nickname });
      return user.gameNickname;
    }
    this.save({ nickname });
    return nickname;
  }

  validateNickname(value) { return !value || nicknamePattern.test(String(value)); }

  mergeGuestDataToAccount() {
    const id = this.currentId;
    if (!id) return Promise.resolve({ status: 'guest' });
    if (!this.pending.has(id)) {
      const work = this.sync(id).finally(() => this.pending.delete(id));
      this.pending.set(id, work);
    }
    return this.pending.get(id);
  }

  async sync(id) {
    while (this.currentId === id) {
      const version = this.versions.get(id);
      if (!this.guest.mergedAccounts?.includes(id)) {
        const payload = pick(this.guest, shared);
        const batch = this.guest.guestBatch;
        if (batch) {
          payload.guestBatch = batch;
          payload.guestBaseline = this.guest.guestTotals?.[id] || {};
          payload.guestConfusionBaseline = this.guest.guestConfusions?.[id] || {};
        }
        const merged = await this.api.syncProfile(payload, id);
        if (merged.account_id !== id) return { status: 'rejected' };
        if (batch !== this.guest.guestBatch) {
          (this.guest.guestTotals ??= {})[id] = payload.stats || {};
          (this.guest.guestConfusions ??= {})[id] = payload.confusion || {};
          this.write(storageKey, this.guest);
          continue;
        }
        this.guest.mergedAccounts = [...(this.guest.mergedAccounts ?? []), id];
        this.write(storageKey, this.guest);
        if (this.currentId !== id) return { status: 'switched' };
      }
      const changed = shared.filter(key => this.dirty.has(key));
      if (!changed.length) return { status: 'merged' };
      const merged = await this.api.syncProfile(pick(this.profile, changed), id);
      if (merged.account_id !== id) return { status: 'rejected' };
      if (this.currentId !== id) return { status: 'switched' };
      if (version !== this.versions.get(id)) continue;
      this.dirty.clear();
      Object.assign(this.profile, pick(merged, shared));
      this.write(this.key(id), this.profile);
      return { status: 'merged' };
    }
    return { status: 'switched' };
  }
}
