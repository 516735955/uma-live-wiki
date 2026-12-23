import { createMusicLibrary } from '/src/web/frontend/music-library.js';
import { sampleCover } from '/src/web/frontend/player-controls.js';

export function createMusic(domains, account, api, routes) {
  const { player: playback, songs, albums, events } = domains;
  const { player, playerController: controller } = playback;
  const initial = new URL(location.href);
  const recent = new Map();
  const lookup = new Map();
  let noticeTimer,
    menuRevision = 0;
  const music = Vue.reactive({
    player,
    controller: Vue.markRaw(controller),
    performers: Vue.computed(() =>
      (player.current?.vocalists || []).map(v => ({
        ...v,
        name: domains.voices.voiceName(v.id, v.name),
        image: domains.voices.voicePhoto(v.id) || v.image,
        characterImage: domains.characters.characterImage(v.characterId),
      }))),
    get singerLine() {
      return this.performers.map(v => v.name).join(' / ') || this.player.current?.artist || '';
    },
    coverTone: null,
    sampleCover(img) { sampleCover(music, img); },
    get lighting() {
      const tone = this.coverTone?.cover === this.player.current?.cover ? this.coverTone : null;
      return { '--mix': tone?.mix || '#514660', '--tint': tone?.tint || '#344761' };
    },
    expanded: false,
    startWithLyrics: false,
    tab: 'lyrics',
    focusLine: '',
    song: null,
    related: [],
    loading: false,
    relatedLoading: false,
    relatedError: '',
    error: '',
    popup: null,
    notice: '',
    noticeAction: null,
    sleepText: '',
    rates: [.75, 1, 1.25, 1.5, 2],
    qualityNames: { standard: '标准', higher: '较高', exhigh: '极高', lossless: '无损', hires: 'Hi-Res' },
    playbackMenu(event, selection = '') {
      if (selection === 'quality') controller.loadQualityOptions();
      menu(event, player.current, [], { nowPlaying: true, selection });
    },
    library: null,
    selection: [],
    selecting: false,
    anchor: -1,
    routes: Vue.markRaw(routes),
    version: Vue.computed(() => music.song?.versions?.find((v) => v.id === player.current?.versionId)),
    detailTrack: Vue.computed(() => {
      const song = songs.songDetail.value;
      const version = songs.songSection.value === 'lyrics' ? songs.selectedSongLyricVersion.value : undefined;
      return song && trackFor(song, version);
    }),
    songTracks: Vue.computed(() => songs.songDbCurrentPage.value.map((song) => trackFor(song))),
    albumTracks: Vue.computed(() => albums.buildAlbumPlayerTracks(albums.albumDetail.value)),
    sessionTracks: Vue.computed(sessionTracks),
    open,
    close,
    restore,
    back,
    menu,
    trackFor,
    select,
    resetSelection,
    notify,
    get maintainer() { return !!account.account.user?.maintainer; },
    async inspectSource(track) {
      if (!track.url) return notify('该版本尚无确认的音源');
      try {
        const url = new URL(songs.proxySongUrl(track.url, 'exhigh'), location.origin);
        if (url.origin !== location.origin || url.pathname !== '/api/audio' || !url.searchParams.has('track'))
          return notify('该版本使用外部音源');
        url.searchParams.set('info', '1');
        url.searchParams.set('levels', '1');
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (response.status === 404) return notify('录音未收录，待核对版本');
        if (!response.ok) throw new Error();
        const info = await response.json();
        if (info.status === 'preview') return notify('当前只返回了试听片段');
        if (info.status !== 'full') return notify('暂未确认完整音源，请稍后复查');
        const source = info.source === 'radio' ? '使用电台备源' : info.hasAlternative ? '专辑音轨，已匹配电台' : '专辑音轨';
        notify([source, ...info.levels.map(id => music.qualityNames[id])].join('  '));
      } catch { notify('检查音源失败，请稍后重试'); }
    },
    play,
    playAll,
    playAt,
    playStamp,
    showAlbum,
    showSong,
    like,
    liked,
    share,
    copy,
    comment,
    playMatch,
    getSong,
    loadDetails,
    loadRelated,
    visit(path) {
      if (!path) return;
      leave();
      return domains.routing.navigateTo(path);
    },
    dismissMenu() {
      const anchor = music.popup?.anchor;
      music.popup = null;
      anchor?.focus({ preventScroll: true });
    },
    rowAction(event, track, tracks) {
      if (!track || event.target.closest('a, button, input, select, textarea, [role="button"]')) return;
      const tap = event.pointerType === 'touch' || matchMedia('(max-width:760px),(pointer:coarse)').matches;
      if (tap ? event.type !== 'click' || event.detail > 1 : event.type !== 'dblclick') return;
      play(track, tracks);
    },
    setlistAction(e) {
      if (e.type === 'click' && e.target.closest('a,button:not([data-performance-key])'))
        return events.onEventSetlistClick(e);
      const button = e.target.closest('tr')?.querySelector('[data-performance-key]');
      if (!button) return;
      const key = decodeURIComponent(button.dataset.performanceKey);
      const track = music.sessionTracks.find((t) => String(t.performanceId) === key);
      if (e.type !== 'contextmenu' && !e.target.closest('[data-performance-key]'))
        return music.rowAction(e, track, music.sessionTracks);
      if (e.type === 'dblclick') return;
      menu(e, track, music.sessionTracks);
    },
    openVoice(id) {
      if (id) return music.visit(routes.voiceActors(id));
    },
    origin(track) {
      if (!track.sourceUrl?.startsWith(routes.events() + '/')) return;
      leave();
      domains.routing.navigateTo(track.sourceUrl);
    },
    currentTime: () => player.pendingSeek || (playback.audio.value?.currentTime ?? player.currentTime),
    seek: controller.seekTo,
    rate: controller.setRate,
    setSleep: controller.setSleep,
    next(tracks) {
      if (controller.playNext([].concat(tracks))) notify('已设为下一首');
      else notify('没有可插入的其他录音');
    },
    enqueue(tracks) {
      const playable = [].concat(tracks).filter((t) => t.url);
      if (!playable.length) return notify('暂无可播放的录音');
      const before = player.queue.length;
      controller.enqueueTracks(playable, '播放列表');
      const added = player.queue.length - before;
      notify(added ? '已加入 ' + added + ' 首' : '已在播放列表中');
    },
  });
  music.library = createMusicLibrary({ music, playStamp });
  Vue.watch(() => player.sleepUntil, (until, _old, cleanup) => {
    const render = () => {
      music.sleepText = until === -1 ? '播完这首' : until > Date.now()
        ? Math.ceil((until - Date.now()) / 60000) + ' 分钟' : '';
    };
    render();
    if (until > 0) {
      const tick = setInterval(render, 1000);
      cleanup(() => clearInterval(tick));
    }
  });
  function notify(message, action = null) {
    clearTimeout(noticeTimer);
    music.notice = message;
    music.noticeAction = action;
    noticeTimer = setTimeout(() => {
      music.notice = '';
      music.noticeAction = null;
    }, action ? 5500 : 2200);
  }
  async function getSong(id, recording) {
    if (!id) return null;
    if (songs.songDetail.value?.id === id && songs.songDetail.value.detail_complete) return songs.songDetail.value;
    const key = new URLSearchParams({ id });
    if (recording) key.set('recording', recording);
    const path = '/api/catalog/song?' + key;
    if (recent.has(path)) return recent.get(path);
    if (!lookup.has(path)) {
      lookup.set(
        path,
        api
          .request(path)
          .then(({ song }) => {
            if (recent.size >= 12) recent.delete(recent.keys().next().value);
            if (song) recent.set(path, song);
            return song;
          })
          .finally(() => lookup.delete(path)),
      );
    }
    return lookup.get(path);
  }
  let revision = 0,
    relatedRevision = 0;
  async function loadDetails() {
    const ticket = ++revision;
    const track = player.current;
    music.error = music.relatedError = '';
    music.related = [];
    music.song = null;
    music.relatedLoading = false;
    music.loading = !!track?.songId;
    if (!track?.songId) return;
    try {
      const song = await getSong(track.songId, track.versionId);
      if (ticket !== revision) return;
      if (!song) throw new Error('Missing song');
      music.song = song;
      music.related = (song.versions || [])
        .filter((v) => v.id !== track.versionId)
        .map((v) => trackFor(song, v))
        .filter((t) => t.url);
      if (music.tab === 'related') loadRelated();
    } catch {
      if (ticket === revision) music.error = '歌曲资料加载失败，点击重试';
    } finally {
      if (ticket === revision) music.loading = false;
    }
  }
  async function loadRelated() {
    const ticket = revision;
    const track = player.current;
    if (!music.song || !track?.albumId || !music.expanded || music.relatedLoading || relatedRevision === ticket)
      return;
    music.relatedLoading = true;
    music.relatedError = '';
    try {
      const data = await api.request('/api/catalog/album?id=' + encodeURIComponent(track.albumId));
      if (ticket !== revision) return;
      const rows = [];
      for (const song of data.catalog_songs || []) {
        if (song.id === track.songId) continue;
        for (const version of song.versions || []) {
          const release = version.releases?.find((r) => r.album_id === track.albumId && r.audio_url);
          if (release && version.content_type !== 'spoken') rows.push(trackFor(song, version, release));
        }
      }
      rows.sort((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber);
      music.related.push(...rows);
      relatedRevision = ticket;
    } catch {
      if (ticket === revision) music.relatedError = '同专辑曲目加载失败，点击重试';
    } finally {
      if (ticket === revision) music.relatedLoading = false;
    }
  }
  function trackFor(song, version, release) {
    const id = typeof version === 'string' ? song?.legacy_recordings?.[version] || version : version?.id;
    const found = release ? null : playback.playableSongRelease(song, id);
    const v = found?.version ||
      (typeof version === 'object' && version) ||
      song?.versions?.find((row) => row.id === (id || song.original_version_id)) || { id };
    const r = release || found?.release || v?.releases?.[0] || {};
    const track = playback.buildReleasePlayerTrack(song || {}, v, r);
    track.id =
      track.versionId && track.url
        ? track.versionId + ':' + track.url
        : [track.versionId || track.songId || track.name, track.albumId, track.discNumber, track.trackNumber].join(
            ':',
          );
    return track;
  }
  function sessionTracks() {
    const session = events.selectedEventSession.value;
    const event = events.eventDetail.value;
    if ([event, session].some((item) => item?.schedule_status === 'cancelled')) return [];
    return (session?.performances || []).map((p, index) => {
      const song = songs.findSong(p.song_id || p.song);
      const track = trackFor(song || { id: p.song_id, title: p.song }, p.version_id);
      const key = events.eventPerformanceKey(p, index);
      return {
        ...track,
        id: 'show:' + session.id + ':' + key + ':' + index,
        performanceId: key,
        setlistNo: String(p.setlist_no ?? index + 1),
        sessionId: session.id,
        sourceContext: [event.title || event.name, session.label].filter(Boolean).join(' '),
        recordingLabel: [typeof p.performance_variant === 'string' ? p.performance_variant : p.performance_variant?.label, track.url ? '收录音源' : '现场曲目 暂无音源']
          .filter(Boolean)
          .join(' '),
        sourceUrl: routes.events(event.id, session.id),
      };
    });
  }
  function play(track, tracks) {
    if (!track?.url) return notify('这个版本暂无音源');
    if (music.library.shown) music.library.close();
    if (tracks?.length) {
      const index = tracks.findIndex((t) => t.id === track.id);
      if (index >= 0) return controller.setQueue(tracks, index, track.sourceContext, true);
    }
    return controller.playTrack(track);
  }
  function playAll(tracks, label) {
    if (!tracks.some((t) => t.url)) return notify('暂无可播放的录音');
    if (music.library.shown) music.library.close();
    return controller.setQueue(tracks, 0, label || '播放列表', true);
  }
  function playAt(track, seconds) {
    if (!track?.url) return notify('这个版本暂无音源');
    const same = player.current?.versionId === track.versionId && player.current?.url === track.url;
    if (!same) controller.playTrack(track);
    if (Number.isFinite(seconds)) controller.seekTo(seconds);
    if (same && !controller.isPlaying()) controller.togglePlay();
  }
  async function playStamp(songId, versionId, seconds) {
    try {
      const song = await getSong(songId, versionId);
      const track = trackFor(song, versionId);
      if (!track.url || (versionId && track.versionId !== versionId)) return notify('该条评论对应的录音暂不可用');
      playAt(track, Number(seconds));
      open('lyrics');
      return true;
    } catch {
      notify('无法加载对应录音');
    }
  }
  function playMatch(song, match) {
    const track = trackFor({ ...song, playable: song.lyric_recordings?.[match.version_id] }, match.version_id);
    if (!track.url) return showSong(track, 'lyrics', match.line_id);
    if (match.start_ms == null) return showSong(track, 'lyrics', match.line_id);
    playAt(track, match.start_ms / 1000);
    music.focusLine = match.line_id;
    open();
  }
  function open(tab = 'lyrics') {
    if (!player.current) return;
    controller.closePanel();
    if (!music.expanded) {
      if (!history.state?.musicOverlay)
        history.pushState({ ...history.state, musicOverlay: true }, '', location.href);
      music.expanded = true;
      loadDetails();
    }
    music.tab = tab;
    player.visible = true;
  }
  function collapse() {
    controller.closePanel();
    ++revision;
    music.expanded = false;
    music.startWithLyrics = false;
    music.focusLine = '';
    music.popup = null;
  }
  function close() {
    if (!music.expanded) return;
    if (history.state?.musicOverlay) history.back();
    collapse();
  }
  function leave() {
    music.library.close();
    controller.closePanel();
    collapse();
    if (history.state?.musicOverlay) {
      const { musicOverlay, ...state } = history.state;
      history.replaceState(state, '', location.href);
    }
  }
  function back(event) {
    if (event?.type !== 'popstate') return false;
    if (
      music.expanded &&
      !event.state?.musicOverlay &&
      (music.popup || music.library.shown || music.library.commentsTrack || player.panelOpen)
    ) {
      if (music.popup) music.dismissMenu();
      else if (music.library.commentsTrack) music.library.commentsTrack = null;
      else if (music.library.shown) music.library.close();
      else controller.closePanel();
      history.pushState({ ...history.state, musicOverlay: true }, '', location.href);
      return true;
    }
    music.dismissMenu();
    if (event.state?.musicOverlay && player.current) {
      music.expanded = true;
      loadDetails();
      return true;
    }
    if (music.expanded) {
      collapse();
      return true;
    }
    resetSelection();
    return false;
  }
  function showAlbum(track) {
    leave();
    if (track.albumId) domains.routing.navigateTo(routes.albums(track.albumId));
  }
  async function showSong(track, section = 'releases', line = '') {
    if (!track.songId) return;
    leave();
    await domains.routing.navigateTo(link(track, section));
    if (songs.songDetail.value?.id === track.songId) music.focusLine = line;
  }
  function link(track, section) {
    const url = new URL(routes.songs(track.songId, section), location.origin);
    if (track.versionId) url.searchParams.set('version', track.versionId);
    if (track.albumId) url.searchParams.set('release', track.albumId);
    return url.href;
  }
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      notify('已复制');
    } catch {
      notify('请允许浏览器访问剪贴板');
    }
  }
  async function share(track) {
    const url = link(track);
    if (navigator.share && matchMedia('(pointer:coarse)').matches) {
      try {
        await navigator.share({ title: track.name, url });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    return copy(url);
  }
  function liked(track) {
    return !!track?.songId && !!music.library?.likes.has(track.songId);
  }
  function like(track, prefer = false) {
    return music.library.updateLike(track, prefer || !liked(track));
  }
  function comment(track) {
    if (player.current?.songId === track.songId && !music.library.shown) return open('comments');
    controller.closePanel();
    return music.library.openComments(track.songId, track);
  }
  function menu(event, track, tracks = [], actions = {}) {
    if (!track) return;
    music.notice = '';
    music.noticeAction = null;
    event.preventDefault?.();
    event.stopPropagation?.();
    const rect = event.currentTarget?.getBoundingClientRect?.();
    const items =
      tracks === music.songTracks && music.selection.some((t) => t.id === track.id) ? music.selection : [track];
    const popup = {
      track,
      tracks,
      actions,
      items,
      x: event.clientX || rect?.left || 16,
      y: event.clientY || rect?.bottom || 40,
      anchor: actions.selection || actions.commands ? event.currentTarget : null,
      revision: ++menuRevision,
      count: null,
      versions: [],
    };
    music.popup = popup;
    if (items.length > 1 || !track.songId || actions.nowPlaying) return;
    const current = music.popup;
    Promise.resolve(music.library.count(track.songId))
      .then((n) => {
        current.count = n;
      })
      .catch(() => {});
    getSong(track.songId, track.versionId)
      .then((song) => {
        current.versions = (song?.versions || [])
          .filter((v) => v.id !== track.versionId)
          .map((v) => trackFor(song, v));
      })
      .catch(() => {});
  }
  function resetSelection() {
    music.selection = [];
    music.selecting = false;
    music.anchor = -1;
  }
  function select(event, track, tracks, index) {
    const multi = event.metaKey || event.ctrlKey || music.selecting;
    if (event.shiftKey && music.anchor >= 0) {
      music.selection = tracks.slice(Math.min(index, music.anchor), Math.max(index, music.anchor) + 1);
    } else {
      music.anchor = index;
      if (!multi) music.selection = [track];
      else if (music.selection.some((t) => t.id === track.id))
        music.selection = music.selection.filter((t) => t.id !== track.id);
      else music.selection.push(track);
    }
  }
  async function restore() {
    const q = initial.searchParams;
    if (q.has('listen') || q.has('library')) {
      const clean = new URL(initial);
      for (const key of ['listen', 'recording', 'panel', 'library', 't']) clean.searchParams.delete(key);
      history.replaceState(history.state, '', clean);
    }
    if (q.has('library') && !q.has('listen')) return music.library.open();
    if (!q.get('listen')) return;
    const start = player.current;
    try {
      const song = await getSong(q.get('listen'), q.get('recording'));
      if (start !== player.current || !song || !location.href.startsWith(initial.origin + initial.pathname))
        return;
      const track = trackFor(song, q.get('recording') || undefined);
      if (!track.url) return notify('该录音不可用');
      if (player.current?.url !== track.url || player.current?.versionId !== track.versionId)
        controller.setQueue([track], 0, '歌曲', false);
      const seconds = Number(q.get('t'));
      if (Number.isFinite(seconds) && seconds > 0 && seconds <= (track.durationMs / 1000 || 86400))
        controller.seekTo(seconds);
      music.startWithLyrics = q.get('panel') === 'lyrics';
      open(['comments', 'info', 'related'].includes(q.get('panel')) ? q.get('panel') : 'lyrics');
    } catch {
      notify('暂时无法打开这首歌');
    }
  }
  Vue.watch(
    () => player.current,
    (current) => {
      music.focusLine = '';
      if (music.popup?.actions?.nowPlaying) music.popup = null;
      if (!current) close();
      if (music.expanded) loadDetails();
      else ++revision;
    },
    { flush: 'sync' },
  );
  Vue.watch(
    () => music.tab,
    (tab) => {
      if (tab === 'related') loadRelated();
      if (tab === 'info') domains.voices.loadMusicPeople();
    },
  );
  Vue.watch([songs.songDbQuery, songs.songDbCurrentPage], resetSelection);
  return music;
}
