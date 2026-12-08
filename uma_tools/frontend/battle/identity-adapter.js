const storageKey = 'uma.battle.profile.v1';
const clone = value => JSON.parse(JSON.stringify(value));

function blank() {
  return { nickname: '', achievements: {}, collection: {}, confusion: {}, mistakes: [],
    stageModel: null, best: {}, stats: {}, mergedAccounts: [] };
}

function browserStorage() {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

export class BattleIdentityAdapter {
  constructor({ storage = browserStorage(), account = () => globalThis.window?.__uma_account,
    merge } = {}) {
    this.storage = storage;
    this.getAccount = account;
    this.merge = merge;
    this.pendingMerges = new Map();
    this.profile = blank();
    try {
      const saved = JSON.parse(storage?.getItem(storageKey) ?? 'null');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) Object.assign(this.profile, saved);
    } catch { /* A blocked or unreadable local store leaves an in-memory profile. */ }
  }

  identity(server = {}) {
    const account = this.getAccount();
    return { kind: server.account_id ? 'account' : 'guest', account_id: server.account_id ?? null,
      guest_id: server.guest_id ?? null, nickname: this.profile.nickname,
      accountAvailable: Boolean(account?.id ?? account?.account_id) };
  }

  load() {
    return clone(this.profile);
  }

  save(changes) {
    for (const key of ['nickname', 'achievements', 'collection', 'confusion', 'mistakes', 'stageModel', 'best', 'stats']) {
      if (Object.hasOwn(changes, key)) this.profile[key] = clone(changes[key]);
    }
    this.persist();
    return this.load();
  }

  setNickname(value) {
    const nickname = String(value ?? '').trim().replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 24);
    this.save({ nickname });
    return nickname;
  }

  persist() {
    try { this.storage?.setItem(storageKey, JSON.stringify(this.profile)); }
    catch { /* The current tab still retains the profile. */ }
  }

  async mergeGuestDataToAccount() {
    const account = this.getAccount();
    const accountId = account?.id ?? account?.account_id;
    if (accountId == null) return { status: 'guest' };
    const id = String(accountId);
    if (this.profile.mergedAccounts.includes(id)) return { status: 'already_merged' };
    const merge = this.merge ?? account.mergeGuestDataToAccount?.bind(account);
    if (!merge) return { status: 'unavailable' };
    if (!this.pendingMerges.has(id)) {
      const { mergedAccounts, ...data } = this.load();
      this.pendingMerges.set(id, Promise.resolve().then(() => merge(data, { accountId: id })).then(result => {
        if (result === false || result?.ok === false) return { status: 'rejected' };
        this.profile.mergedAccounts.push(id);
        this.persist();
        return { status: 'merged' };
      }).finally(() => this.pendingMerges.delete(id)));
    }
    return this.pendingMerges.get(id);
  }
}
