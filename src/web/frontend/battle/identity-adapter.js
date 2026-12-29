import { account, openAccountModal, closeAccountModal, updateAccountProfile } from '../account-state.js';
import { BattleApiClient } from './api-client.js';

const storageKey = 'uma.battle.profile.v1';
const shared = ['achievements', 'collection', 'discoveries', 'confusion', 'best', 'stats'];
const fields = [...shared, 'nickname', 'mistakes', 'stageModel'];
const copy = value => JSON.parse(JSON.stringify(value));
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.prototype.hasOwnProperty.call(value, key)).map(key => [key, copy(value[key])]));
const blank = () => ({ nickname: '', guestFavorite: '', achievements: {}, collection: {}, confusion: {}, mistakes: [],
  stageModel: null, best: {}, stats: {}, discoveries: null });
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
    this.epoch = 0;
    this.stopWatching = Vue.watch(() => this.account.user?.id, id => {
      this.epoch++;
      this.currentId = id == null ? null : String(id);
      Object.assign(this.profile, blank());
      if (this.currentId) this.flush();
      else {
        try {
          const saved = JSON.parse(this.storage?.getItem(storageKey) || '{}');
          if (typeof saved.nickname === 'string' && nicknamePattern.test(saved.nickname)) this.profile.nickname = saved.nickname;
          const favorite = saved.guestFavorite?.id ?? saved.guestFavorite?.character_id ?? saved.guestFavorite;
          if (typeof favorite === 'string' && /^[a-z0-9_-]{1,64}$/i.test(favorite)) this.profile.guestFavorite = favorite;
          if (saved.guestFavorite && saved.guestFavorite !== this.profile.guestFavorite)
            this.storage.setItem(storageKey, JSON.stringify({ nickname: this.profile.nickname, guestFavorite: this.profile.guestFavorite }));
        } catch { /* A guest can play without local storage. */ }
      }
    }, { immediate: true, flush: 'sync' });
    if (Vue.getCurrentScope?.()) Vue.onScopeDispose(() => this.stopWatching());
  }

  async flush() {
    if (!this.currentId) return;
    const epoch = ++this.epoch;
    try {
      const summary = await this.api.profile();
      if (epoch === this.epoch && summary.account_id === this.currentId) Object.assign(this.profile, pick(summary, shared));
    } catch { /* Refresh again on the next visit to the display. */ }
  }

  identity(server = {}) {
    const user = this.account.user;
    return {
      kind: user ? 'account' : 'guest', account_id: user?.id == null ? null : String(user.id),
      guest_id: server.guest_id ?? null,
      nickname: user?.gameNickname || user?.nickname || this.profile.nickname,
      accountNickname: user?.nickname || '', gameNickname: user?.gameNickname || '',
      avatarUrl: user?.avatar ?? '', favoriteCharacterId: user ? user.oshi?.id ?? null : this.profile.guestFavorite || null,
      accountAvailable: this.account.enabled,
    };
  }

  openAccount(player) {
    this._openAccount(this.account.user ? 'settings' : '', '', player ? action => {
      closeAccountModal();
      if (action === 'card') player.card();
      else player.recent();
    } : null);
  }

  load() { return this.profile; }

  save(changes) {
    if (this.currentId) {
      this.epoch++;
      Object.assign(this.profile, pick(changes,fields));
    } else if (Object.prototype.hasOwnProperty.call(changes,'nickname')) {
      const { nickname, guestFavorite = this.profile.guestFavorite } = changes;
      Object.assign(this.profile, { nickname, guestFavorite });
      try { this.storage?.setItem(storageKey, JSON.stringify({ nickname, guestFavorite })); } catch {}
    }
    return this.profile;
  }

  async setNickname(value, guestFavorite) {
    const nickname = String(value ?? '').trim();
    if (nickname && !nicknamePattern.test(nickname)) return '';
    if (this.account.user) {
      const user = await updateAccountProfile({ nickname });
      return user.nickname;
    }
    if (nickname) await this.api.request('nickname/check', { body: { nickname } });
    if (this.account.user) return '';
    this.save({ nickname, guestFavorite });
    return nickname;
  }

  validateNickname(value) { return !value || nicknamePattern.test(String(value)); }

}
