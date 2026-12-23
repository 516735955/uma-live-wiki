import { account, accountRequest, openAccountModal, askAccount } from '/src/web/frontend/account-state.js';
import { icon } from '/src/web/frontend/player-icons.js';
import { trackDrag } from '/src/web/frontend/track-drag.js';

const guestKey = 'uma-music-guest-playlists-v1';
function errorText(error) {
  if (error.name === 'QuotaExceededError') return '本机存储空间不足，未保存更改';
  if (error instanceof TypeError) return '连接失败，请检查网络后重试';
  return error.message?.replace(/。$/, '') || '操作失败，请重试';
}
const readGuest = () => {
  let lists;
  try {
    lists = JSON.parse(localStorage.getItem(guestKey) || '[]');
  } catch {
    throw new Error('无法读取本机歌单，原始数据已保留');
  }
  if (!Array.isArray(lists)) throw new Error('本机歌单无法读取');
  for (const list of lists) {
    if (!list?.id || !Array.isArray(list.items) || list.items.some((item) => !item?.id || !item.track?.name))
      throw new Error('部分本机歌单无法读取，原始数据已保留');
  }
  return lists;
};
const writeGuest = (lists) => localStorage.setItem(guestKey, JSON.stringify(lists));
const guestId = () => 'g-' + crypto.randomUUID();
const post = (path, body, method = 'POST') => accountRequest(path, { method, body });
const itemsOf = (tracks) => tracks.map((track) => ({ id: guestId(), track }));
const imageOf = (list) => list?.cover || list?.items?.find((i) => i?.track?.cover)?.track.cover;
const uniquePeople = (tracks, key, name) => {
  const entries = tracks
    .flatMap((t) => t.vocalists || [])
    .filter((v) => v[key])
    .map((v) => [v[key], v[name] || v[key]]);
  return Array.from(new Map(entries)).sort((a, b) => a[1].localeCompare(b[1], 'zh'));
};

export function createMusicLibrary({ music }) {
  const state = Vue.reactive({
    shown: false,
    standalone: false,
    dialog: null,
    detail: false,
    saving: false,
    loading: false,
    error: '',
    lists: [],
    selectedId: null,
    pending: [],
    importCount: 0,
    commentsTrack: null,
    drafts: new Map(),
    selected: Vue.computed(() => state.lists.find((x) => x.id === state.selectedId)),
    account,
    open,
    openStandalone,
    leavePage,
    selectList,
    choose,
    backToLists() {
      if (history.state?.playlistEntry) history.back();
      else state.detail = false;
    },
    close,
    refresh,
    save,
    saveSession,
    rename,
    create,
    add,
    remove,
    removeItems,
    reorder,
    importGuest,
    openComments(id, track) {
      state.commentsTrack = track || { songId: id };
    },
    async count(id) {
      const result = await accountRequest('/music-comments?song_id=' + encodeURIComponent(id) + '&limit=1');
      return result.total || 0;
    },
  });
  const saves = new Map();
  let revision = 0;
  async function refresh(id = state.selectedId) {
    const ticket = ++revision;
    state.loading = true;
    state.error = '';
    try {
      if (saves.size) await Promise.all(saves.values());
      if (ticket !== revision) return;
      const lists = account.user ? (await accountRequest('/playlists')).items : readGuest();
      if (ticket !== revision) return;
      state.lists = lists;
      state.selectedId = lists.find((x) => x.id === id)?.id ?? lists[0]?.id ?? null;
      state.importCount = account.user ? readGuest().length : 0;
    } catch (e) {
      if (ticket === revision) state.error = errorText(e);
    } finally {
      if (ticket === revision) state.loading = false;
    }
  }
  Vue.watch(
    () => account.user?.id,
    () => {
      ++revision;
      state.drafts.clear();
      state.lists = [];
      state.selectedId = null;
      state.dialog = null;
      state.pending = [];
      state.shown = state.detail = false;
      state.importCount = 0;
      if (state.standalone) restoreList();
    },
    { flush: 'sync' },
  );
  let requestedId = null;
  function open(id = null) {
    if (state.standalone) {
      music.close();
      close();
      if (id != null) selectList(id);
      return;
    }
    requestedId = id;
    return music.visit(music.routes.playlists());
  }
  function selectList(id) {
    if (id == null) return;
    state.selectedId = id;
    const compact = matchMedia('(max-width:760px)').matches;
    const push = compact && !state.detail && !history.state?.playlistEntry;
    state.detail = true;
    history[push ? 'pushState' : 'replaceState']({
      ...history.state, playlistId: id, playlistEntry: push || history.state?.playlistEntry,
    }, '', location.href);
    if (compact) window.scrollTo(0, 0);
  }
  async function restoreList() {
    const target = requestedId ?? history.state?.playlistId;
    requestedId = null;
    await refresh(target);
    if (state.standalone && target != null && target === state.selectedId && !history.state?.musicOverlay) selectList(target);
  }
  function onHistory() {
    if (location.pathname !== music.routes.playlists() || history.state?.musicOverlay) return;
    const id = history.state?.playlistId;
    state.detail = id != null && state.lists.some((row) => row.id === id);
    if (state.detail) state.selectedId = id;
  }
  function openStandalone() {
    state.standalone = true;
    window.addEventListener('popstate', onHistory);
    return restoreList();
  }
  function leavePage() {
    window.removeEventListener('popstate', onHistory);
    state.standalone = state.detail = false;
    close();
  }
  function close() {
    state.shown = false;
    state.dialog = null;
    state.commentsTrack = null;
    state.pending = [];
    state.error = '';
  }
  function choose(dialog) {
    state.shown = true;
    state.dialog = dialog;
    state.error = '';
  }
  function save(tracks) {
    if (!tracks?.length) return;
    state.pending = tracks;
    choose('add');
    return refresh();
  }
  function saveSession(event, session, tracks) {
    if (!tracks.length) return;
    const name = [event.title || event.name, session.label].filter(Boolean).join(' ').slice(0, 80);
    return create(name, tracks, session.date || event.date || '');
  }
  async function change(fn, message, action = null) {
    if (state.saving) return;
    const user = account.user?.id;
    state.saving = true;
    state.error = '';
    try {
      if (saves.size) await Promise.all(saves.values());
      if (user !== account.user?.id) return;
      const lists = user ? null : readGuest();
      const id = await fn(lists);
      if (user !== account.user?.id) return;
      if (lists) writeGuest(lists);
      const saved = !!state.pending.length || !state.standalone;
      const dialog = state.dialog;
      await refresh(saved && state.standalone ? state.selectedId : id);
      if (!saved && state.standalone && id != null && !music.expanded && dialog) selectList(id);
      if (dialog === 'remove' && state.standalone) {
        const { playlistId, playlistEntry, ...rest } = history.state || {};
        history.replaceState(rest, '', location.href);
        state.detail = false;
      }
      state.dialog = null;
      state.pending = [];
      state.shown = false;
      if (saved && id != null) action = { label: '查看', run: () => open(id) };
      if (message) music.notify(message, action);
      return true;
    } catch (e) {
      if (user === account.user?.id) {
        state.error = errorText(e);
        if (!state.shown && !state.standalone) music.notify(state.error);
      }
      return false;
    } finally {
      state.saving = false;
    }
  }
  function create(name, tracks = state.pending, description = '') {
    const title = name.trim().slice(0, 80);
    if (!title) return;
    return change(
      async (lists) => {
        if (!lists) return (await post('/playlists', { name: title, description, tracks })).playlist.id;
        const row = { id: guestId(), name: title, description, items: itemsOf(tracks) };
        lists.unshift(row);
        return row.id;
      },
      tracks.length ? '已保存 ' + tracks.length + ' 首到歌单' : '歌单已创建',
    );
  }
  function add(row) {
    const tracks = state.pending;
    if (!row?.id || !tracks.length) return;
    return change(
      async (lists) => {
        if (lists) {
          guestPlaylist(lists, row.id).items.push(...itemsOf(tracks));
        } else await post('/playlists/' + row.id + '/items', { tracks });
        return row.id;
      },
      '已收藏到「' + row.name + '」',
    );
  }
  function guestPlaylist(lists, id) {
    const row = lists.find((x) => x.id === id);
    if (!row) throw new Error('歌单已更新，请重新打开');
    return row;
  }
  function rename(name) {
    const id = state.selectedId;
    return change(async (lists) => {
      if (lists) guestPlaylist(lists, id).name = name;
      else await post('/playlists/' + id, { name }, 'PATCH');
      return id;
    });
  }
  function remove() {
    const id = state.selectedId;
    if (!id) return;
    return change(async (lists) => {
      if (lists) {
        const index = lists.findIndex((x) => x.id === id);
        if (index >= 0) lists.splice(index, 1);
      } else await post('/playlists/' + id, {}, 'DELETE');
    }, '歌单已删除');
  }
  function removeItems(ids) {
    const id = state.selectedId;
    if (!id || !ids?.length) return;
    const user = account.user?.id;
    let previousIds, removed, original;
    function undo() {
      if (user !== account.user?.id || !state.standalone || state.selectedId !== id || state.saving)
        return music.notify('歌单已切换，无法撤销');
      return change(async (lists) => {
        if (lists) {
          const row = guestPlaylist(lists, id);
          if (row.items.length !== previousIds.length || row.items.some((item, i) => item.id !== previousIds[i]))
            throw new Error('歌单已更新，无法撤销');
          row.items = original;
        } else {
          await post('/playlists/' + id + '/items', {
            tracks: removed.map(item => item.track),
            restorePositions: removed.map(item => item.position),
            previousIds,
          });
        }
        return id;
      }, '已恢复原顺序');
    }
    return change(async (lists) => {
      if (lists) {
        const row = guestPlaylist(lists, id);
        original = row.items;
        row.items = row.items.filter((x) => !ids.includes(x.id));
        previousIds = row.items.map(item => item.id);
      } else {
        const result = await post('/playlists/' + id + '/items', { ids }, 'DELETE');
        previousIds = result.playlist.items.map(item => item.id);
        removed = result.removed;
      }
      return id;
    }, '已移出歌单', { label: '撤销', run: undo });
  }
  function reorder(visible, from, to) {
    const list = state.selected;
    if (!list || state.saving || state.loading || from === to || !visible[from] || !visible[to]) return;
    const user = account.user?.id;
    const previous = list.items;
    const byId = new Map(previous.map((item) => [item.id, item]));
    const slots = new Set(visible);
    if (slots.size !== visible.length || visible.some((id) => !byId.has(id))) return;
    visible.splice(to, 0, ...visible.splice(from, 1));
    // Filtered-out tracks keep their exact positions, even when versions repeat.
    let index = 0;
    list.items = previous.map((item) => (slots.has(item.id) ? byId.get(visible[index++]) : item));
    state.error = '';
    if (!user) {
      try {
        const lists = readGuest();
        const local = guestPlaylist(lists, list.id);
        if (local.items.length !== previous.length || !local.items.every((item, i) => item.id === previous[i].id))
          throw new Error('歌单已在其他页面更新');
        local.items = list.items;
        writeGuest(lists);
      } catch (error) {
        list.items = previous;
        refresh();
        state.error = errorText(error);
      }
      return;
    }
    // Drop immediately. While a save is in flight, coalesce further drops into the latest order.
    if (saves.has(list)) return;
    const save = async () => {
      let committed = previous;
      try {
        while (committed !== list.items && user === account.user?.id) {
          const target = list.items;
          const result = await post(
            '/playlists/' + list.id + '/reorder',
            {
              minimal: true,
              previousIds: committed.map((row) => row.id),
              ids: target.map((row) => row.id),
            },
            'PUT',
          );
          if (!result.playlist) throw new Error('歌单已被删除');
          committed = target;
        }
      } catch (error) {
        if (user !== account.user?.id) return;
        list.items = committed;
        saves.delete(list);
        const message = errorText(error);
        if (state.shown || state.standalone) {
          await refresh();
          if (user === account.user?.id) state.error = message;
        } else music.notify(message);
      } finally {
        saves.delete(list);
      }
    };
    saves.set(list, save());
  }
  async function importGuest() {
    if (!account.user) return;
    const user = account.user.id;
    await change(async () => {
      for (const row of readGuest()) {
        if (user !== account.user?.id) return;
        const tracks = row.items.map((i) => i.track);
        const res = await post('/playlists', { importId: row.id, name: row.name, description: row.description, tracks });
        const saved = res.playlist;
        const sameOrder = saved?.items?.length === tracks.length && saved.items.every(({ track }, index) =>
          ['id', 'songId', 'versionId', 'url', 'sourceUrl', 'performanceId'].every(key =>
            (track[key] ?? '') === (tracks[index][key] ?? '')));
        if (!sameOrder || saved.name !== row.name || (saved.description || '') !== (row.description || ''))
          throw new Error('账号中已有不同内容的歌单，本机副本已保留');
        if (user !== account.user?.id) return;
        const latest = readGuest();
        const copy = latest.find((x) => x.id === row.id);
        if (!copy) continue;
        if (JSON.stringify(row) !== JSON.stringify(copy))
          throw new Error('导入期间歌单已在其他页面修改，已保留本机的最新版本');
        writeGuest(latest.filter((x) => x.id !== row.id));
        state.importCount = latest.length - 1;
      }
    }, '本机歌单已移入账号');
  }
  return state;
}

const defaultFilters = () => ({
  character: '',
  voice: '',
  album: '',
  mode: '',
  query: '',
  marked: [],
  batch: false,
  filtersOpen: false,
  managing: false,
});
export const MusicLibrary = {
  props: ['library', 'music', 'inline'],
  directives: { trackDrag },
  data: () => ({ ...defaultFilters(), name: '' }),
  computed: {
    list() {
      return this.library.selected;
    },
    tracks() {
      return (this.list?.items || []).map(({ track, id }) => ({
        ...track,
        id: 'playlist:' + this.list.id + ':' + id,
        itemId: id,
        sourceContext: track.sourceUrl && track.sourceContext ? track.sourceContext : this.list.name,
      }));
    },
    visible() {
      const q = this.query.trim().toLocaleLowerCase();
      return this.tracks.filter((track) => {
        const vocals = track.vocalists || [];
        if (
          q &&
          ![track.name, track.artist, track.versionLabel, track.recordingLabel]
            .join(' ')
            .toLocaleLowerCase()
            .includes(q)
        )
          return false;
        if (this.album && this.album !== track.album) return false;
        if (this.character && !vocals.some((v) => v.characterId === this.character)) return false;
        if (this.voice && !vocals.some((v) => v.id === this.voice)) return false;
        if (this.mode === 'solo') return vocals.length === 1;
        if (this.mode === 'group') return vocals.length > 1;
        return this.mode !== 'unavailable' || !track.url;
      });
    },
    filterCount() {
      return [this.character, this.voice, this.album, this.mode].filter(Boolean).length;
    },
    source() {
      const first = this.tracks[0];
      return first?.sourceUrl && this.tracks.every((t) => t.sourceUrl === first.sourceUrl) ? first : null;
    },
    playable() {
      return this.visible.filter((t) => t.url);
    },
    batchItems() {
      return this.visible.filter((t) => this.marked.includes(t.itemId));
    },
    characters() {
      return uniquePeople(this.tracks, 'characterId', 'characterName');
    },
    voices() {
      return uniquePeople(this.tracks, 'id', 'name');
    },
    albums() {
      return [...new Set(this.tracks.map((t) => t.album).filter(Boolean))];
    },
    formTitle() {
      return {
        create: '新建歌单',
        rename: '修改名称',
        duplicate: '复制歌单',
        remove: '删除歌单',
        import: '导入本机歌单',
        add: '收藏到歌单',
      }[this.library.dialog];
    },
  },
  watch: {
    'library.selectedId'() {
      Object.assign(this, defaultFilters());
      this.$nextTick(() => this.$refs.content?.scrollTo({ top: 0 }));
    },
    'library.dialog'(value) {
      if (this.inline) return;
      this.name = value === 'rename' ? this.list?.name : value === 'duplicate' ? this.list?.name + '（副本）' : '';
      this.$nextTick(() => this.$refs.name?.focus());
    },
  },
  mounted() {
    if (!this.inline) window.addEventListener('keydown', this.key, true);
  },
  beforeUnmount() {
    window.removeEventListener('keydown', this.key, true);
  },
  methods: {
    imageOf,
    displayName(name) {
      return String(name || '').replace(/\s+\u00b7\s+/g, ' ');
    },
    reorderVisible(from, to) {
      this.library.reorder(
        this.visible.map((t) => t.itemId),
        from,
        to,
      );
    },
    key(e) {
      if (
        e.key !== 'Escape' ||
        document.querySelector('.track-sorting') ||
        this.music.popup ||
        !(this.library.shown || this.library.commentsTrack)
      )
        return;
      e.stopImmediatePropagation();
      this.cancel();
    },
    cancel() {
      const l = this.library;
      if (l.commentsTrack) l.commentsTrack = null;
      else if (!this.inline && !l.saving) l.close();
    },
    confirm() {
      const l = this.library;
      if (l.dialog === 'remove') return l.remove();
      if (l.dialog === 'import') return l.importGuest();
      const name = this.name.trim().slice(0, 80);
      if (!name) return;
      if (l.dialog === 'rename') return l.rename(name);
      if (l.dialog === 'duplicate') return l.create(name, this.tracks, this.list.description);
      return l.create(name);
    },
    remove(ids) {
      this.library.removeItems(ids).then((ok) => {
        if (ok) this.marked = [];
      });
    },
    more(event, track) {
      this.music.menu(event, track, this.visible, {
        label: '从歌单移除',
        remove: () => this.remove([track.itemId]),
      });
    },
    variant(track) {
      const label = (track.recordingLabel || '').replace(/(?:\s*\u00b7?\s*)(?:收录音源|现场曲目.*)$/, '').trim();
      return label && label !== track.versionLabel && !track.name.includes(label) ? label : '';
    },
    select(track) {
      if (this.batch) {
        const id = track.itemId;
        this.marked = this.marked.includes(id) ? this.marked.filter((key) => key !== id) : [...this.marked, id];
      } else if (track.url) this.music.play(track, this.visible);
    },
  },
  template: `
    <div v-if="inline || library.shown || library.commentsTrack" :class="inline?'ml-page-body':'ml-mask'" @click.self="cancel">
      <section v-if="!inline && library.commentsTrack" class="ml-box ml-thread" role="dialog" aria-label="歌曲评论">
        <header><h2>{{library.commentsTrack.name}}</h2><button aria-label="关闭" @click="cancel"><music-icon name="close"/></button></header>
        <song-comments :song-id="library.commentsTrack.songId" :music="music"/>
      </section>
      <section v-else-if="!inline && library.dialog" class="ml-box ml-chooser" role="dialog" :aria-label="formTitle">
        <header><h2>{{formTitle}}</h2><button aria-label="关闭" @click="cancel"><music-icon name="close"/></button></header>
        <p v-if="library.error" class="ml-error">{{library.error}}</p>
        <div v-if="library.dialog==='add'" class="ml-choices">
          <button @click="library.dialog='create'"><i><music-icon name="plus"/></i>新建歌单</button>
          <button v-for="row in library.lists" :key="row.id" :disabled="library.saving" @click="library.add(row)">
            <img v-if="imageOf(row)" v-media-src="imageOf(row)" alt=""><i v-else><music-icon name="song"/></i>
            <b>{{displayName(row.name)}}<small>{{row.items.length}} 首</small></b>
          </button>
        </div>
        <form v-else @submit.prevent="confirm">
          <p v-if="library.dialog==='remove'">确定删除「{{list?.name}}」及其中的 {{tracks.length}} 首曲目吗？</p>
          <p v-else-if="library.dialog==='import'">将 {{library.importCount}} 份本机歌单移入当前账号</p>
          <input v-else v-model="name" ref="name" maxlength="80" placeholder="输入歌单名称" required>
          <div class="music-tools"><button type="button" @click="cancel">取消</button><button class="primary" :disabled="library.saving" type="submit">确认</button></div>
        </form>
      </section>
      <section v-else-if="inline" class="ml-box ml-shelf ml-standalone" :class="{'ml-detail':library.detail}" aria-label="歌单内容">
        <button class="ml-return" @click="library.backToLists()"><music-icon name="library"/>全部歌单</button>
        <p v-if="library.error && !library.shown" class="ml-error">{{library.error}} <button @click="library.refresh()">刷新</button></p>
        <div class="ml-columns">
          <aside class="ml-choices">
            <div class="ml-choice-head">
              <h1>歌单</h1>
              <button type="button" class="ml-new" aria-label="新建歌单" title="新建歌单" @click="library.choose('create')"><music-icon name="plus"/></button>
            </div>
            <button v-if="library.importCount" type="button" class="ml-import" @click="library.choose('import')">导入本机歌单</button>
            <button v-for="row in library.lists" class="ml-choice-row" :key="row.id" :class="{active:row.id===library.selectedId}" @click="library.selectList(row.id)">
              <img v-if="imageOf(row)" v-media-src="imageOf(row)" alt=""><i v-else><music-icon name="song"/></i>
              <b>{{displayName(row.name)}}<small>{{row.items.length}} 首</small></b>
            </button>
          </aside>
          <div v-if="!library.lists.length && !library.error" class="ml-empty">
            <music-icon name="song"/><b>{{library.loading?'正在读取':'还没有歌单'}}</b>
            <button v-if="!library.loading" @click="music.visit(music.routes.songs())">去选歌</button>
          </div>
          <div v-else-if="list" ref="content" class="ml-content" data-track-scroll>
            <div class="ml-heading">
              <h3>{{displayName(list.name)}}</h3>
              <button class="ml-manage" aria-label="管理歌单" :aria-expanded="managing" @click="managing=!managing"><music-icon :name="managing?'close':'more'"/></button>
            </div>
            <div class="ml-summary">
              <span><span v-if="list.description">{{list.description}}</span><span>{{visible.length===tracks.length?'':visible.length+' / '}}{{tracks.length}} 首</span><span v-if="playable.length!==visible.length">{{playable.length}} 首可播放</span></span>
              <button v-if="source" class="ml-show" @click="music.origin(source)">原场次</button>
              <div class="ml-summary-actions" :class="{open:managing}">
                <button aria-label="重命名歌单" @click="library.choose('rename')">改名</button>
                <button aria-label="复制歌单" @click="library.choose('duplicate')">复制</button>
                <button aria-label="删除歌单" @click="library.choose('remove')">删除</button>
              </div>
            </div>
            <div class="ml-filters" :class="{open:filtersOpen}" v-if="tracks.length">
              <div class="ml-search">
                <input type="search" v-model="query" aria-label="搜索歌单" placeholder="搜索歌单">
                <button class="ml-filter-toggle" :aria-expanded="filtersOpen" :class="{active:filterCount}" @click="filtersOpen=!filtersOpen">
                  <music-icon name="filter"/>{{filtersOpen?'收起':'筛选'}}{{filterCount||''}}
                </button>
              </div>
              <select v-if="characters.length" v-model="character" aria-label="角色"><option value="">全部角色</option><option v-for="[key,text] in characters" :value="key">{{text}}</option></select>
              <select v-if="voices.length" v-model="voice" aria-label="声优"><option value="">全部声优</option><option v-for="[key,text] in voices" :value="key">{{text}}</option></select>
              <select v-if="albums.length" v-model="album" aria-label="专辑"><option value="">全部专辑</option><option v-for="text in albums" :value="text">{{text}}</option></select>
              <select v-model="mode" aria-label="演唱形式"><option value="">全部形式</option><option value="solo">独唱</option><option value="group">合唱</option><option value="unavailable">暂无音源</option></select>
            </div>
            <div class="music-tools ml-batch-tools" data-track-toolbar v-if="tracks.length">
              <button class="primary music-action" :aria-label="batch?'播放所选':'播放全部'" :title="batch?'播放所选':'播放全部'" :disabled="batch?!batchItems.some(t=>t.url):!playable.length" @click="music.playAll(batch?batchItems:visible,list.name)"><music-icon name="play" :filled="true"/></button>
              <button class="music-action" aria-label="加入队列" title="加入队列" :disabled="batch?!batchItems.some(t=>t.url):!playable.length" @click="music.enqueue(batch?batchItems:visible)"><music-icon name="queue"/></button>
              <button @click="batch=!batch;marked=[]">{{batch?'完成':'多选'}}</button>
              <button v-if="batch" :disabled="!batchItems.length" @click="remove(batchItems.map(t=>t.itemId))">移除 {{batchItems.length}}</button>
            </div>
            <ol v-track-drag="reorderVisible">
              <li v-for="(track,i) in visible" :key="track.itemId" :data-track-id="track.itemId" :class="{current:music.player.current?.id===track.id}" @contextmenu.prevent="more($event,track)">
                <input v-if="batch" type="checkbox" v-model="marked" :value="track.itemId">
                <span v-else>{{String(i+1).padStart(2,'0')}}</span>
                <img v-if="track.cover" v-media-src="track.cover" alt="" loading="lazy" draggable="false">
                <button class="ml-title" @click="select(track)">
                  <b>{{track.name}}</b><small><span v-if="!track.url" class="ml-missing">暂无音源</span><span v-if="track.versionLabel && !track.name.includes(track.versionLabel)">{{track.versionLabel}}</span><span v-if="variant(track)">{{variant(track)}}</span><span>{{track.artist}}</span></small>
                </button>
                <button v-if="track.sourceUrl && !source" class="ml-origin" @click="music.origin(track)">出处</button>
                <button v-if="visible.length>1" class="ml-drag-handle" data-drag-handle :disabled="library.saving||library.loading" aria-label="拖动调整顺序" title="拖动调整顺序">${icon('grip')}</button>
                <button class="music-more" aria-label="更多操作" @click="more($event,track)"><music-icon name="more"/></button>
              </li>
              <li v-if="!visible.length" class="ml-list-empty">
                <music-icon name="search" v-if="tracks.length"/>
                <b>{{tracks.length?'未找到匹配的曲目':'还没有添加曲目'}}</b>
                <button v-if="tracks.length" @click="query=character=album=mode=voice=''">清除搜索和筛选条件</button>
              </li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  `,
};

export const SongComments = {
  props: ['songId', 'music'],
  emits: ['jump'],
  data: () => ({
    account,
    rows: [],
    total: null,
    next: null,
    sort: 'new',
    draft: '',
    reply: null,
    stamp: null,
    error: '',
    loading: false,
    busy: false,
    revision: 0,
    review: null,
    notice: '',
    reporting: null,
    composerOpen: false,
    retryPayload: null,
    retryRead: false,
    retryAppend: false,
    menu: null,
    reviewLoading: false,
  }),
  computed: {
    current() {
      const t = this.music.player.current;
      return t?.songId === this.songId ? t : null;
    },
    identity() {
      return this.songId + '/' + (this.account.user?.id || 0);
    },
    byId() {
      return new Map(this.rows.map((row) => [row.id, row]));
    },
    canReview() {
      return this.account.user?.maintainer;
    },
  },
  watch: {
    identity: {
      immediate: true,
      handler() {
        this.menu = null;
        this.retryRead = false;
        this.rows = [];
        this.next = null;
        this.total = null;
        this.draft = this.music.library.drafts.get(this.identity) || '';
        this.reply = null;
        this.stamp = null;
        this.review = null;
        this.reporting = null;
        this.composerOpen = false;
        this.retryPayload = null;
        this.error = '';
        this.notice = '';
        this.refresh();
      },
    },
    draft(value) {
      if (this.retryPayload && this.retryPayload.content !== value.trim()) this.retryPayload = null;
      if (!this.retryRead) this.error = '';
      const drafts = this.music.library.drafts;
      drafts.delete(this.identity);
      if (value && this.account.user) {
        drafts.set(this.identity, value);
        if (drafts.size > 12) drafts.delete(drafts.keys().next().value);
      }
    },
    current() {
      this.stamp = null;
    },
  },
  methods: {
    openAccountModal,
    clock(ms) {
      const n = Math.floor(ms / 1000);
      return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
    },
    date(value) {
      return new Date(value * 1000).toLocaleString('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    },
    async refresh(append = false) {
      const ticket = ++this.revision;
      if (!this.songId) return;
      this.loading = true;
      this.error = '';
      this.retryRead = false;
      this.reporting = this.menu = null;
      const query = new URLSearchParams({ song_id: this.songId, sort: this.sort, limit: 20 });
      if (append && this.next) query.set('before', this.next);
      try {
        const result = await accountRequest('/music-comments?' + query);
        if (ticket !== this.revision) return;
        this.rows = append ? [...this.rows, ...result.items.filter((x) => !this.byId.has(x.id))] : result.items;
        this.next = result.next;
        this.total = result.total ?? this.rows.length;
        this.error = '';
        this.retryPayload = null;
      } catch (e) {
        if (ticket === this.revision) {
          this.retryRead = true;
          this.retryAppend = append;
          this.retryPayload = null;
          this.error = errorText(e);
        }
      } finally {
        if (ticket === this.revision) this.loading = false;
      }
    },
    async send(path, body, method = 'POST', message = '') {
      if (!this.account.user) {
        openAccountModal('login');
        return;
      }
      if (this.busy) return;
      this.busy = true;
      this.retryRead = false;
      this.menu = null;
      this.error = '';
      this.notice = '';
      if (path) this.retryPayload = null;
      const id = this.identity;
      try {
        const result = await post('/music-comments' + path, body, method);
        if (id !== this.identity) return;
        if (result.ok === false) throw new Error('操作未完成，请刷新评论');
        this.notice = message;
        this.retryPayload = null;
        return true;
      } catch (e) {
        if (id === this.identity) {
          this.error = errorText(e);
          if (e.status >= 400 && e.status < 500) this.retryPayload = null;
        }
        return false;
      } finally {
        this.busy = false;
      }
    },
    attachTime() {
      this.stamp = this.stamp == null ? Math.round(this.music.currentTime() * 1000) : null;
      this.retryPayload = null;
    },
    async playComment(row) {
      if (await this.music.playStamp(this.songId, row.recording_id, row.timestamp_ms / 1000)) {
        this.music.library.close();
        this.$emit('jump');
      }
    },
    async publish() {
      const content = this.draft.trim();
      if (!content || this.busy) return;
      const fields = { songId: this.songId, content, parentId: this.reply?.id };
      if (this.stamp != null && this.current) {
        fields.recordingId = this.current.versionId;
        fields.timestampMs = this.stamp;
      }
      const last = this.retryPayload;
      fields.submissionId = last && last.songId === fields.songId && last.content === fields.content &&
        last.parentId === fields.parentId && last.recordingId === fields.recordingId && last.timestampMs === fields.timestampMs
        ? last.submissionId : crypto.randomUUID();
      this.retryPayload = fields;
      if (!(await this.send('', fields))) return;
      if (this.music.library.drafts.get(this.identity)?.trim() === content)
        this.music.library.drafts.delete(this.identity);
      if (this.draft.trim() === content) this.draft = '';
      this.reply = null;
      this.stamp = null;
      this.composerOpen = false;
      this.retryPayload = null;
      this.sort = 'new';
      await this.refresh();
    },
    async like(row) {
      if (await this.send('/' + row.id + '/like', { value: !row.liked }, 'PUT')) {
        row.liked = !row.liked;
        row.likes += row.liked ? 1 : -1;
      }
    },
    async remove(row) {
      if (
        (await askAccount('删除评论', '删除后无法恢复', '删除')) &&
        (await this.send('/' + row.id, {}, 'DELETE'))
      )
        await this.refresh();
    },
    async report(row) {
      if (!this.account.user) return openAccountModal('login');
      this.menu = null;
      this.reporting = this.reporting === row.id ? null : row.id;
    },
    async fileReport(row, reason) {
      if (await this.send('/' + row.id + '/report', { reason }, 'POST', '已提交举报')) this.reporting = null;
    },
    quote(row) {
      this.menu = this.reporting = null;
      this.reply = row;
      this.composerOpen = true;
      this.$refs.input.focus({ preventScroll: true });
      this.$nextTick(() => this.$refs.input?.scrollIntoView({ block: 'center' }));
    },
    retryPublish() {
      if (!this.retryPayload) return;
      this.publish();
    },
    async loadReview() {
      if (this.reviewLoading) return;
      this.reviewLoading = true;
      this.retryRead = false;
      this.retryPayload = null;
      this.error = '';
      const id = this.identity;
      try {
        const data = await accountRequest('/music-comments/moderation');
        if (id !== this.identity) return;
        const rows = Array.from(new Map([...data.items, ...data.reported].map((row) => [row.id, row])).values());
        this.review = { rows, muted: data.muted };
      } catch (e) {
        if (id === this.identity) this.error = errorText(e);
      } finally {
        this.reviewLoading = false;
      }
    },
    async moderate(row, status) {
      if (await this.send('/moderation', { id: row.id, status }, 'PUT')) {
        if (this.review) await this.loadReview();
        await this.refresh();
      }
    },
    async mute(row, muted) {
      if (muted && !(await askAccount('限制发言', '该账号将无法继续发布歌曲评论', '确认'))) return;
      if (
        await this.send(
          '/moderation/users/' + row.user_id,
          { muted, reason: '评论审核' },
          'PUT',
          muted ? '已限制发言' : '已解除限制',
        )
      )
        await this.loadReview();
    },
  },
  template: `<div class="mc-thread">
    <div class="mc-head">
      <div class="mc-title"><h3>{{review?'评论审核':'评论'}}</h3><span v-if="!review && total!=null">{{total}}</span></div>
      <div class="mc-head-actions">
        <template v-if="!review">
          <button v-for="key in ['hot','new']" :class="{active:key===sort}" @click="sort=key;refresh()">{{key==='hot'?'最热':'最新'}}</button>
        </template>
        <button v-if="canReview" :disabled="reviewLoading" class="mc-review-toggle" @click="review?review=null:loadReview()">{{review?'返回评论':'审核'}}</button>
      </div>
    </div>
    <div v-if="error" class="mc-error" role="alert"><span>{{error}}</span><button v-if="retryPayload" @click="retryPublish">重新发送</button><button v-else-if="retryRead" @click="refresh(retryAppend)">重新加载</button></div>
    <p class="mc-notice" v-if="notice" role="status">{{notice}}</p>
    <div v-if="review" class="mc-review">
      <article v-for="row in review.rows" :key="row.id" class="mc-review-row">
        <div class="mc-review-meta"><b>{{row.nickname}}</b><span>{{row.status==='hidden'?'已隐藏':'收到举报'}}</span></div>
        <p>{{row.content}}</p>
        <div class="mc-review-reason" v-if="row.reports">{{row.reasons}}　{{row.reports}} 次举报</div>
        <footer class="mc-review-actions">
          <button :disabled="busy||reviewLoading" @click="moderate(row,row.status==='hidden'?'visible':'hidden')">{{row.status==='hidden'?'恢复显示':'隐藏评论'}}</button>
          <button v-if="!review.muted.some(u=>u.user_id===row.user_id)" :disabled="busy||reviewLoading" @click="mute(row,true)">限制发言</button>
        </footer>
      </article>
      <h4 v-if="review.muted.length" class="mc-review-label">已限制发言</h4>
      <article class="mc-muted-row" v-for="user in review.muted" :key="'m'+user.user_id">{{user.nickname||'用户 '+user.user_id}} <button :disabled="busy" @click="mute(user,false)">解除限制</button></article>
      <p v-if="!review.rows.length && !review.muted.length" class="mc-empty">目前没有待处理内容</p>
    </div>
    <template v-else>
      <form v-if="account.user" class="mc-composer" :class="{open:composerOpen||draft||reply}" @submit.prevent="publish">
        <button v-if="reply" class="mc-replying" type="button" @click="reply=null">回复 {{reply.nickname}}<span aria-hidden="true">×</span></button>
        <textarea ref="input" aria-label="发表评论" v-model="draft" maxlength="500" placeholder="写下你的感受" @focus="composerOpen=true" @blur="composerOpen=!!(draft || reply)" @keydown.ctrl.enter.prevent="publish" @keydown.meta.enter.prevent="publish"></textarea>
        <footer>
          <button v-if="current?.versionId" type="button" class="mc-stamp" :class="{active:stamp!=null}" :aria-pressed="stamp!=null" @click="attachTime" :title="stamp!=null?'取消时间点':'附上当前播放时间'" :aria-label="stamp!=null?'取消时间点':'附上当前播放时间'"><music-icon name="clock"/>{{clock(stamp??music.player.currentTime*1000)}}</button>
          <span v-if="draft.length>=400" class="mc-count">{{draft.length}} / 500</span><button class="mc-publish" type="submit" :disabled="busy||!draft.trim()">发布</button>
        </footer>
      </form>
      <button v-else class="mc-login" @click="openAccountModal('login')">登录后发表评论</button>
      <article v-for="row in rows" :key="row.id" class="mc-comment">
        <div class="mc-user"><i>{{Array.from(row.nickname||'听')[0]}}</i><div><b>{{row.nickname || '训练员'}}</b><small>{{date(row.created)}}</small></div></div>
        <blockquote v-if="row.parent_id"><b v-if="row.parent_nickname">{{row.parent_nickname}}</b>{{row.parent_content || '原评论不可见'}}</blockquote>
        <p class="mc-content"><button v-if="row.timestamp_ms!=null" class="mc-time" title="从这里播放" @click="playComment(row)"><music-icon name="play" :filled="true"/>{{clock(row.timestamp_ms)}}</button>{{row.content}}</p>
        <footer class="mc-actions">
          <button class="mc-options" aria-label="更多评论操作" title="更多评论操作" :aria-expanded="menu===row.id" @click="reporting=null;menu=menu===row.id?null:row.id"><music-icon name="more"/></button>
          <button v-if="menu===row.id && account.user?.id===row.user_id" :disabled="busy" @click="remove(row)">删除</button>
          <button v-else-if="menu===row.id" @click="report(row)">举报</button>
          <button aria-label="回复" title="回复" @click="account.user?quote(row):openAccountModal('login')"><music-icon name="comment"/></button>
          <button class="mc-like" :aria-label="row.liked?'取消点赞':'点赞'" :aria-pressed="row.liked" :disabled="busy" :class="{active:row.liked}" @click="like(row)"><music-icon name="heart" :filled="row.liked"/>{{row.likes||''}}</button>
        </footer>
        <div v-if="reporting===row.id" class="mc-report" aria-label="举报原因">
          <span>选择举报原因</span>
          <button v-for="reason in ['广告引流','人身攻击','不当内容','其他']" :disabled="busy" @click="fileReport(row,reason)">{{reason}}</button>
          <button @click="reporting=null">取消</button>
        </div>
      </article>
      <p v-if="loading">正在载入评论</p>
      <button v-else-if="next" class="mc-load-more" @click="refresh(true)">加载更多评论</button>
      <p v-else-if="!rows.length && !error" class="mc-empty">还没有评论</p>
    </template>
  </div>`,
};
