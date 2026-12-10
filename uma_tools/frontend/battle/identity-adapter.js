import { account, openAccountModal, updateAccountProfile } from '../account-state.js';
import { BattleApiClient } from './api-client.js';

const storageKey = 'uma.battle.profile.v1';
const shared = ['achievements', 'collection', 'confusion', 'best', 'stats'];
const fields = [...shared, 'nickname', 'mistakes', 'stageModel'];
const copy = value => JSON.parse(JSON.stringify(value));
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, copy(value[key])]));
const blank = () => ({ nickname: '', achievements: {}, collection: {}, confusion: {}, mistakes: [],
  stageModel: null, best: {}, stats: {} });
const nicknamePattern = /^[\p{L}\p{N}]{1,8}$/u;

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
    this.versions = new Map();
    this.guest = this.read(storageKey);
    Object.assign(this.profile, this.guest);
    this.stopWatching = Vue.watch(() => this.account.user?.id, id => {
      this.currentId = id == null ? null : String(id);
      const value = this.currentId ? this.read(this.key(this.currentId)) : this.guest;
      Object.assign(this.profile, blank(), value);
      if (this.currentId) {
        this.changed(this.currentId);
        void this.mergeGuestDataToAccount().catch(() => {});
      }
    }, { immediate: true, flush: 'sync' });
    if (Vue.getCurrentScope?.()) Vue.onScopeDispose(this.stopWatching);
  }

  key(id) { return storageKey + '.account.' + id; }

  read(key) {
    try {
      const saved = JSON.parse(this.storage?.getItem(key) ?? 'null');
      return saved && typeof saved === 'object' ? pick(saved, [...fields, 'mergedAccounts']) : {};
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

  openAccount() { this._openAccount(); }

  load() { return this.profile; }

  changed(id) { this.versions.set(id, (this.versions.get(id) ?? 0) + 1); }

  save(changes) {
    const values = pick(changes, fields);
    Object.assign(this.profile, values);
    if (this.currentId) {
      this.changed(this.currentId);
      this.write(this.key(this.currentId), pick(this.profile, fields));
      if (shared.some(key => Object.hasOwn(values, key))) void this.mergeGuestDataToAccount().catch(() => {});
    } else {
      Object.assign(this.guest, values);
      this.write(storageKey, this.guest);
    }
    return this.load();
  }

  setNickname(value) {
    const nickname = String(value ?? '').trim();
    if (nickname && !nicknamePattern.test(nickname)) return '';
    this.save({ nickname });
    if (this.account.user) void updateAccountProfile({ gameNickname: nickname }).catch(() => {});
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
        const merged = await this.api.syncProfile(pick(this.guest, shared), id);
        if (merged.account_id !== id) return { status: 'rejected' };
        this.guest.mergedAccounts = [...(this.guest.mergedAccounts ?? []), id];
        this.write(storageKey, this.guest);
        if (this.currentId !== id) return { status: 'switched' };
      }
      const merged = await this.api.syncProfile(pick(this.profile, shared), id);
      if (merged.account_id !== id) return { status: 'rejected' };
      if (this.currentId !== id) return { status: 'switched' };
      if (version !== this.versions.get(id)) continue;
      Object.assign(this.profile, pick(merged, shared));
      this.write(this.key(id), pick(this.profile, fields));
      return { status: 'merged' };
    }
    return { status: 'switched' };
  }
}
