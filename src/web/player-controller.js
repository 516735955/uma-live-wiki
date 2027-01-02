(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.UmaPlayer = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const STORAGE_KEY = 'uma-live-player-v2';
  const PROGRESS_KEY = STORAGE_KEY + '-progress';
  const PLAYING_STATES = new Set(['playing', 'buffering']);
  const PLAYBACK_MODES = ['list', 'one', 'shuffle'];

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, Number(value) || 0));
  }

  // Long tracks are streamed. Track programme level with a slow energy
  // average; raise gain slowly and lower it quickly so a quiet intro or a
  // breath cannot boost the gain right before louder music enters.
  function followStream(context, input, level, stem = 1, volume = () => 1, options = {}) {
    const meter = context.createAnalyser();
    meter.fftSize = 8192;
    const samples = new Float32Array(meter.fftSize);
    input.connect(meter);
    const upTime = Number(options.upTimeConstant) > 0 ? Number(options.upTimeConstant) : .8;
    const downTime = Number(options.downTimeConstant) > 0 ? Number(options.downTimeConstant) : .09;
    // Seed with the level that maps to the starting gain; starting from a
    // quiet intro's first reading would immediately target maximum gain.
    let energy = Number(options.initialEnergy) > 0 ? Number(options.initialEnergy) : 0, crest = 0;
    const timer = setInterval(() => {
      const scale = volume();
      if (!scale || context.state !== 'running') return;
      meter.getFloatTimeDomainData(samples);
      let power = 0, peak = 0;
      for (const x of samples) { power += x*x; peak = Math.max(peak,Math.abs(x)); }
      power /= samples.length * scale * scale;
      peak /= scale;
      if (power < 0.0001 || (!options.initialEnergy && energy && power < energy*.06)) return;
      energy = energy ? energy + (power-energy)*(power > energy ? .17 : .035) : power;
      crest = Math.max(peak,crest*.985);
      const target = Math.min(3, .085/Math.sqrt(energy), .75/crest)*stem;
      const current = level.gain.value;
      level.gain.setTargetAtTime(target, context.currentTime, target < current ? downTime : upTime);
    },120);
    return () => { clearInterval(timer); input.disconnect(meter); meter.disconnect(); };
  }

  function uniqueVocalists(rows) {
    const seen = new Set();
    return (Array.isArray(rows) ? rows : []).map(function (row) {
      if (!row) return null;
      const id = String(row.id || row.voice_actor_id || '');
      const name = String(row.name || row.voice_actor_name || '');
      const key = [id || name, row.characterId || row.character_id || ''].join(':');
      if (!key || seen.has(key)) return null;
      seen.add(key);
      return {
        id: id,
        name: name || id,
        characterId: String(row.characterId || row.character_id || ''),
        characterName: String(row.characterName || row.character_name || ''),
        image: String(row.image || row.photo || ''),
        color: String(row.color || row.color_main || '#3558d8')
      };
    }).filter(Boolean);
  }

  const AUDIO_QUALITIES = ['standard', 'higher', 'exhigh', 'lossless', 'hires'];
  const DEFAULT_QUALITY = 'exhigh';

  function normalizeTrack(track) {
    if (!track || !track.url) return null;
    const name = String(track.name || track.title || '未命名曲目');
    return {
      id: String(track.versionId && track.id === track.versionId ? track.versionId + ':' + track.url : (track.id || track.url)),
      songId: String(track.songId || ''),
      versionId: String(track.versionId || ''),
      url: String(track.url),
      name: name,
      artist: String(track.artist || '—'),
      cover: String(track.cover || track.pic || ''),
      album: String(track.album || track.albumTitle || ''),
      albumId: String(track.albumId || ''),
      trackNumber: Number(track.trackNumber) || 0,
      discNumber: Number(track.discNumber) || 0,
      versionLabel: String(track.versionLabel || ''),
      performanceId: String(track.performanceId || ''),
      sessionId: String(track.sessionId || ''),
      setlistNo: String(track.setlistNo || ''),
      durationMs: Number(track.durationMs) || 0,
      recordingLabel: String(track.recordingLabel || ''),
      sourceUrl: String(track.sourceUrl || ''),
      vocalists: uniqueVocalists(track.vocalists),
      sourceContext: String(track.sourceContext || '')
    };
  }

  function safeStorage(storage) {
    try {
      if (!storage || typeof storage.getItem !== 'function') return null;
      return storage;
    } catch (error) {
      return null;
    }
  }

  function restoreSnapshot(storage) {
    if (!storage) return null;
    try {
      const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
      if (!parsed) return null;
      const queue = [];
      const queueIds = new Set();
      for (const candidate of Array.isArray(parsed.queue) ? parsed.queue : []) {
        const track = normalizeTrack(candidate);
        if (!track || queueIds.has(track.id)) continue;
        queueIds.add(track.id);
        queue.push(track);
      }
      const current = normalizeTrack(parsed.current);
      if (!queue.length && !current && parsed.playbackMode == null) return null;
      let index = Number(parsed.queueIndex);
      if (current && (!Number.isInteger(index) || index < 0 || index >= queue.length || queue[index].id !== current.id)) {
        index = queue.findIndex(function (track) { return track.id === current.id; });
      }
      if (current && !queueIds.has(current.id)) {
        queue.unshift(current);
        index = 0;
      } else if (current && index < 0) {
        index = queue.findIndex(function (track) { return track.id === current.id; });
      }
      if (current && index >= 0 && queue[index].url !== current.url) queue[index] = current;
      if (!current) index = -1;
      let progress;
      try { progress = JSON.parse(storage.getItem(PROGRESS_KEY) || 'null'); }
      catch (_) {}
      return {
        current: current,
        queue: queue,
        queueIndex: index,
        currentTime: Math.max(0, Number(progress && progress.savedAt === parsed.savedAt && progress.id === current?.id
          ? progress.time : parsed.currentTime) || 0),
        contextLabel: String(parsed.contextLabel || ''),
        visible: parsed.visible !== false,
        playbackMode: PLAYBACK_MODES.includes(parsed.playbackMode) ? parsed.playbackMode : 'list',
        volume: clamp(parsed.volume == null ? 1 : parsed.volume, 0, 1),
        muted: !!parsed.muted,
        quality: AUDIO_QUALITIES.includes(parsed.quality) ? parsed.quality : DEFAULT_QUALITY
      };
    } catch (error) {
      return null;
    }
  }

  function createPlayerController(options) {
    options = options || {};
    const reactive = options.reactive || function (value) { return value; };
    const getAudio = options.getAudio || function () { return null; };
    const proxyUrl = options.proxyUrl || function (url) { return url; };
    const describeAudio = options.describeAudio;
    const random = options.random || Math.random;
    const schedule = options.setTimeout || setTimeout;
    const cancelSchedule = options.clearTimeout || clearTimeout;
    const now = options.now || Date.now;
    const stallTimeout = Number(options.stallTimeout) || 12000;
    const initialTimeout = Number(options.initialTimeout) || (options.stallTimeout ? stallTimeout : 22000);
    const stablePlaybackWindow = Number(options.stablePlaybackWindow) || 8000;
    const retryDelays = Array.isArray(options.retryDelays) ? options.retryDelays : [1500, 3000, 6000];
    const storage = safeStorage(options.storage);
    const restored = restoreSnapshot(storage);
    const state = reactive({
      current: restored ? restored.current : null,
      queue: restored ? restored.queue : [],
      queueIndex: restored ? restored.queueIndex : -1,
      contextLabel: restored ? restored.contextLabel : '',
      status: restored?.current || restored?.queue.length ? 'paused' : 'idle',
      panelOpen: false,
      visible: restored ? restored.visible : false,
      playbackMode: restored ? restored.playbackMode : 'list',
      playbackRate: 1,
      sleepUntil: 0,
      volume: restored ? restored.volume : 1,
      muted: restored ? restored.muted : false,
      quality: restored ? restored.quality : DEFAULT_QUALITY,
      qualityOptions: [],
      qualityLoading: false,
      actualQuality: '',
      sourceStatus: '',
      currentTime: restored ? restored.currentTime : 0,
      duration: 0,
      buffered: 0,
      error: '',
      pendingSeek: restored ? restored.currentTime : 0
    });
    let boundAudio = null;
    let graph;
    function normalizePlayback(audio) {
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context || !audio.src || new URL(audio.src, location.href).origin !== location.origin) return;
      if (!graph) {
        const context = new Context();
        const level = context.createGain();
        level.gain.value = .6;
        const input = context.createMediaElementSource(audio);
        input.connect(level);
        level.connect(context.destination);
        graph = {context,input,level};
      }
      if (graph.context.state !== 'running') void graph.context.resume().catch(() => {});
      if (graph.generation !== sourceGeneration) {
        graph.stop?.();
        graph.generation = sourceGeneration;
        graph.level.gain.cancelScheduledValues(graph.context.currentTime);
        graph.level.gain.value = .6;
        graph.stop = followStream(graph.context,graph.input,graph.level,1,
          () => audio.paused || audio.muted ? 0 : audio.volume,
          {initialEnergy:(.085/.6)*(.085/.6),upTimeConstant:2,downTimeConstant:.05});
      }
    }
    let handlers = [];
    let lastPersistSecond = -1;
    let savedAt = 0;
    let shuffleHistory = [];
    let prefetchAudio = null;
    let sourceGeneration = 0;
    const knownPreviews = new Set();
    let intendedPlay = false;
    let recoveryTimer = null;
    let stableTimer = null;
    let retryCount = 0;
    let lastProgressAt = now();
    let lastProgressTime = 0;
    let lastBufferedEnd = 0;

    function scheduleTask(callback, delay) {
      const timer = schedule(callback, delay);
      if (timer && typeof timer.unref === 'function') timer.unref();
      return timer;
    }

    function isPlaying() {
      return PLAYING_STATES.has(state.status);
    }

    function clearRecoveryTimer() {
      if (recoveryTimer !== null) cancelSchedule(recoveryTimer);
      recoveryTimer = null;
    }

    function clearStableTimer() {
      if (stableTimer !== null) cancelSchedule(stableTimer);
      stableTimer = null;
    }

    function resetRecovery() {
      clearRecoveryTimer();
      clearStableTimer();
      retryCount = 0;
      lastProgressAt = now();
      lastProgressTime = state.currentTime || 0;
    }

    function persist(force) {
      if (!storage || (!force && !state.current && !state.queue.length)) return;
      const second = Math.floor(state.currentTime || 0);
      if (!force && second === lastPersistSecond) return;
      lastPersistSecond = second;
      try {
        if (!force && savedAt) {
          storage.setItem(PROGRESS_KEY, JSON.stringify({ savedAt, id: state.current?.id, time: state.currentTime }));
          return;
        }
        savedAt = Math.max(Date.now(), savedAt + 1);
        storage.setItem(STORAGE_KEY, JSON.stringify({
          savedAt,
          current: state.current,
          queue: state.queue,
          queueIndex: state.queueIndex,
          currentTime: state.currentTime,
          contextLabel: state.contextLabel,
          visible: state.visible,
          playbackMode: state.playbackMode,
          volume: state.volume,
          muted: state.muted,
          quality: state.quality
        }));
      } catch (error) {}
    }

    function updateMediaSession() {
      if (typeof navigator === 'undefined' || !navigator.mediaSession || !state.current) return;
      const track = state.current;
      try {
        if (typeof MediaMetadata !== 'undefined') {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.name,
            artist: track.artist,
            album: track.album,
            artwork: track.cover ? [{ src: track.cover }] : []
          });
        }
      } catch (error) {}
    }

    function updatePositionState() {
      if (typeof navigator === 'undefined' || !navigator.mediaSession || typeof navigator.mediaSession.setPositionState !== 'function') return;
      if (!state.duration || !Number.isFinite(state.duration)) return;
      try {
        navigator.mediaSession.setPositionState({
          duration: state.duration,
          playbackRate: (boundAudio && boundAudio.playbackRate) || 1,
          position: clamp(state.currentTime, 0, Math.max(0, state.duration - 0.001))
        });
      } catch (error) {}
    }

    function nextQueueIndex() {
      if (!state.queue.length) return -1;
      if (state.playbackMode === 'shuffle') return randomQueueIndex();
      return state.queueIndex < 0 ? 0 : (state.queueIndex + 1) % state.queue.length;
    }

    function prefetchNextMetadata() {
      clearPrefetch();
      if (state.playbackMode !== 'list') return;
      const connection = typeof navigator !== 'undefined' && navigator.connection;
      if (connection && connection.saveData) return;
      const index = nextQueueIndex();
      const track = index >= 0 ? state.queue[index] : null;
      if (!track || (state.current && track.id === state.current.id) || typeof Audio === 'undefined') return;
      try {
        prefetchAudio = new Audio();
        prefetchAudio.preload = 'metadata';
        prefetchAudio.src = proxyUrl(track.url, state.quality);
        if (typeof prefetchAudio.load === 'function') prefetchAudio.load();
      } catch (error) { prefetchAudio = null; }
    }

    function clearPrefetch() {
      if (!prefetchAudio) return;
      prefetchAudio.pause();
      prefetchAudio.removeAttribute('src');
      prefetchAudio.load();
      prefetchAudio = null;
    }

    function bufferedEnd(audio) {
      const position = Number(audio.currentTime) || 0;
      for (let i = 0; i < audio.buffered.length; i += 1) {
        if (audio.buffered.start(i) <= position && audio.buffered.end(i) >= position) return audio.buffered.end(i);
      }
      return position;
    }

    function markError(message) {
      clearRecoveryTimer();
      clearStableTimer();
      intendedPlay = false;
      const audio = getAudio();
      if (audio) audio.pause();
      state.status = 'error';
      state.error = message || '音源暂时无法播放，请稍后重试。';
      persist(true);
    }

    function requestPlay() {
      const audio = getAudio();
      if (!audio || !state.current) return Promise.resolve(false);
      const generation = sourceGeneration;
      intendedPlay = true;
      state.visible = true;
      state.error = '';
      if (state.status === 'ended' && state.duration) audio.currentTime = 0;
      state.status = audio.readyState >= 3 ? 'ready' : 'loading';
      let result;
      try { normalizePlayback(audio); } catch { /* Native playback on unsupported devices. */ }
      try { result = audio.play(); }
      catch (error) {
        markError('浏览器未能启动播放，请重试。');
        return Promise.resolve(false);
      }
      // Initial play can remain pending without emitting waiting/stalled.
      if (!recoveryTimer) {
        lastProgressAt = now();
        lastProgressTime = audio.currentTime || 0;
        scheduleStallCheck('initial-play');
      }
      return Promise.resolve(result).then(function () {
        if (generation !== sourceGeneration) return false;
        return true;
      }).catch(function (error) {
        if (generation !== sourceGeneration) return false;
        if (error && error.name === 'AbortError') return false;
        markError('播放启动失败，请检查网络后重试。');
        return false;
      });
    }

    function loadCurrent(autoplay, recovery) {
      const audio = getAudio();
      if (!audio || !state.current) return Promise.resolve(false);
      if (!boundAudio) bind(false);
      sourceGeneration += 1;
      clearPrefetch();
      clearRecoveryTimer();
      clearStableTimer();
      if (!recovery || recovery.qualityChange) retryCount = 0;
      if (!recovery?.qualityChange) state.qualityOptions = [];
      state.qualityLoading = false;
      state.actualQuality = '';
      state.sourceStatus = '';
      intendedPlay = autoplay !== false;
      state.error = '';
      const resumeTime = recovery ? Math.max(0, Number(recovery.resumeTime) || 0) : 0;
      state.currentTime = resumeTime;
      state.duration = 0;
      state.buffered = 0;
      state.pendingSeek = resumeTime;
      lastBufferedEnd = 0;
      state.status = 'loading';
      audio.pause();
      audio.volume = state.volume;
      audio.muted = state.muted;
      audio.preload = 'auto';
      const source = proxyUrl(state.current.url, state.quality);
      audio.src = source;
      if (typeof audio.load === 'function') audio.load();
      audio.playbackRate = state.playbackRate;
      updateMediaSession();
      persist(true);
      const result = autoplay ? requestPlay() : Promise.resolve(true);
      const generation = sourceGeneration;
      refreshAudioInfo(false, source, generation);
      // Next-track metadata must not compete with an unbuffered current track.
      Promise.resolve(result).then(function () { if (generation === sourceGeneration) updatePositionState(); });
      return result;
    }

    let infoSerial = 0;
    function refreshAudioInfo(includeLevels, source, generation) {
      if (!describeAudio || !state.current) return;
      const trackUrl = state.current.url;
      const requested = source || proxyUrl(trackUrl, state.quality);
      const active = generation ?? sourceGeneration;
      const serial = ++infoSerial;
      if (includeLevels) state.qualityLoading = true;
      Promise.resolve(describeAudio(requested, includeLevels)).then(info => {
        if (!info || active !== sourceGeneration || serial !== infoSerial) return;
        state.sourceStatus = info.status;
        if (AUDIO_QUALITIES.includes(info.actual)) state.actualQuality = info.actual;
        if (info.status === 'preview') knownPreviews.add(trackUrl);
        if (info.status === 'full') knownPreviews.delete(trackUrl);
        if (includeLevels && Array.isArray(info.levels)) {
          const audio = getAudio();
          const flacSupported = typeof audio?.canPlayType !== 'function' || Boolean(audio.canPlayType('audio/flac'));
          state.qualityOptions = info.levels.filter(level => AUDIO_QUALITIES.includes(level) &&
            (flacSupported || !['lossless', 'hires'].includes(level)));
        }
      }).catch(() => {}).finally(() => {
        if (includeLevels && active === sourceGeneration) state.qualityLoading = false;
      });
    }

    function loadQualityOptions() {
      if (!state.qualityLoading && !state.qualityOptions.length) refreshAudioInfo(true);
    }

    function setQuality(quality) {
      if (!state.current || state.quality === quality ||
          (quality !== DEFAULT_QUALITY && !state.qualityOptions.includes(quality))) return;
      const resumeTime = state.currentTime;
      const autoplay = intendedPlay;
      state.quality = quality;
      return loadCurrent(autoplay, { resumeTime, qualityChange: true });
    }

    function uniqueTracks(tracks) {
      const seen = new Set();
      return (Array.isArray(tracks) ? tracks : []).map(normalizeTrack).filter(function (track) {
        if (!track || seen.has(track.id)) return false;
        seen.add(track.id);
        return true;
      });
    }

    function setQueue(tracks, selectedIndex, contextLabel, autoplay) {
      nextIds = [];
      const raw = (Array.isArray(tracks) ? tracks : []).map(normalizeTrack);
      const selected = raw[clamp(selectedIndex, 0, Math.max(0, raw.length - 1))];
      const playable = uniqueTracks(raw);
      if (!playable.length) {
        markError('当前列表没有可播放的曲目。');
        return Promise.resolve(false);
      }
      let index = selected ? playable.findIndex(function (track) { return track.id === selected.id; }) : -1;
      if (index < 0) index = 0;
      state.queue = playable;
      state.queueIndex = index;
      state.contextLabel = String(contextLabel || '播放列表');
      state.current = playable[index];
      state.visible = true;
      state.panelOpen = false;
      shuffleHistory = [];
      return loadCurrent(autoplay !== false);
    }

    let nextIds = [];
    function playNext(tracks) {
      const incoming = uniqueTracks(tracks).filter(track => track.id !== state.current?.id);
      if (!incoming.length) return false;
      if (!state.current) return setQueue(incoming, 0, '播放列表', false);
      const ids = new Set(incoming.map(track => track.id));
      state.queue = state.queue.filter(track => !ids.has(track.id));
      state.queueIndex = state.queue.findIndex(track => track.id === state.current.id);
      state.queue.splice(state.queueIndex + 1, 0, ...incoming);
      nextIds = [...ids, ...nextIds.filter(id => !ids.has(id))];
      shuffleHistory = [];
      clearPrefetch();
      persist(true);
      return true;
    }

    function enqueueTracks(tracks, contextLabel) { return appendBlock(tracks, contextLabel); }

    function appendBlock(tracks, contextLabel) {
      const incoming = uniqueTracks(tracks);
      if (!incoming.length) {
        return Promise.resolve(false);
      }
      const currentId = state.current && state.current.id;
      const incomingIds = new Set(incoming.map(function (track) { return track.id; }));
      nextIds = nextIds.filter(id => !incomingIds.has(id));
      const retained = state.queue.filter(function (track) { return !incomingIds.has(track.id); });
      const nextQueue = retained.concat(incoming);
      const oldCurrent = state.current;
      const wasPlaying = intendedPlay;
      const resumeTime = state.currentTime;
      state.queue = nextQueue;
      state.queueIndex = currentId ? state.queue.findIndex(function (track) { return track.id === currentId; }) : -1;
      if (currentId && state.queueIndex >= 0) state.current = state.queue[state.queueIndex];
      if (!state.current) {
        state.queueIndex = -1;
        state.panelOpen = true;
        state.contextLabel = String(contextLabel || incoming[0].sourceContext || '播放列表');
      } else if (contextLabel && state.contextLabel !== contextLabel) {
        state.contextLabel = '播放列表';
      }
      state.visible = true;
      shuffleHistory = [];
      persist(true);
      if (oldCurrent && state.current && oldCurrent.url !== state.current.url) return loadCurrent(wasPlaying, { resumeTime: resumeTime });
      if (state.current) updateMediaSession();
      return Promise.resolve(true);
    }

    function playTrack(track) {
      const normalized = normalizeTrack(track);
      if (!normalized) return Promise.resolve(false);
      const queuedIndex = state.queue.findIndex(function (queued) { return queued.id === normalized.id; });
      if (state.current && state.current.id === normalized.id && state.current.url === normalized.url) return requestPlay();
      if (queuedIndex >= 0) {
        state.queue[queuedIndex] = normalized;
        if (queuedIndex === state.queueIndex) {
          state.current = normalized;
          return loadCurrent(true);
        }
        return playQueueAt(queuedIndex);
      }
      const insertAt = state.queueIndex >= 0 ? state.queueIndex + 1 : state.queue.length;
      state.queue.splice(insertAt, 0, normalized);
      clearPrefetch();
      state.queueIndex = insertAt;
      state.current = normalized;
      state.contextLabel = state.queue.length === 1 ? (normalized.sourceContext || '单曲播放') : '播放列表';
      state.visible = true;
      state.panelOpen = false;
      shuffleHistory = [];
      return loadCurrent(true);
    }

    function playQueueAt(index, rememberShuffle) {
      if (!state.queue.length) return Promise.resolve(false);
      const next = clamp(index, 0, state.queue.length - 1);
      nextIds = nextIds.filter(id => id !== state.queue[next].id);
      if (state.current && next === state.queueIndex && state.current.url === state.queue[next].url) return togglePlay();
      if (rememberShuffle !== false && state.playbackMode === 'shuffle' && state.queueIndex >= 0) {
        shuffleHistory.push(state.queueIndex);
        if (shuffleHistory.length > 100) shuffleHistory.shift();
      }
      state.queueIndex = next;
      state.current = state.queue[next];
      state.visible = true;
      return loadCurrent(true);
    }

    function togglePlay() {
      const audio = getAudio();
      if (!audio || !state.current) return Promise.resolve(false);
      state.visible = true;
      if (isPlaying() || !audio.paused) {
        pauseNow();
        return Promise.resolve(true);
      }
      return requestPlay();
    }

    function randomQueueIndex() {
      if (state.queue.length < 2) return state.queueIndex;
      const offset = 1 + Math.floor(clamp(random(), 0, 0.999999) * (state.queue.length - 1));
      return (state.queueIndex + offset) % state.queue.length;
    }

    function advance(automatic) {
      if (state.queueIndex < 0 || !state.queue.length) return Promise.resolve(false);
      while (nextIds.length) {
        const id = nextIds.shift();
        const index = state.queue.findIndex(track => track.id === id);
        if (index >= 0 && index !== state.queueIndex) return playQueueAt(index);
      }
      if (automatic && state.playbackMode === 'one') {
        const audio = getAudio();
        if (audio) audio.currentTime = 0;
        state.currentTime = 0;
        return requestPlay();
      }
      if (state.playbackMode === 'shuffle') {
        const nextIndex = randomQueueIndex();
        if (nextIndex === state.queueIndex) {
          const audio = getAudio();
          if (audio) audio.currentTime = 0;
          state.currentTime = 0;
          return requestPlay();
        }
        shuffleHistory.push(state.queueIndex);
        if (shuffleHistory.length > 100) shuffleHistory.shift();
        return playQueueAt(nextIndex, false);
      }
      const nextIndex = (state.queueIndex + 1) % state.queue.length;
      if (nextIndex === state.queueIndex) {
        const audio = getAudio();
        if (audio) audio.currentTime = 0;
        state.currentTime = 0;
        return requestPlay();
      }
      return playQueueAt(nextIndex, false);
    }

    function next() {
      return advance(false);
    }

    function previous() {
      const audio = getAudio();
      if (audio && audio.currentTime > 3) {
        audio.currentTime = 0;
        state.currentTime = 0;
        persist(true);
        return Promise.resolve(true);
      }
      if (state.playbackMode === 'shuffle' && shuffleHistory.length) {
        return playQueueAt(shuffleHistory.pop(), false);
      }
      if (!state.queue.length || state.queueIndex < 0) return Promise.resolve(false);
      const previousIndex = (state.queueIndex - 1 + state.queue.length) % state.queue.length;
      if (previousIndex === state.queueIndex) {
        if (audio) audio.currentTime = 0;
        state.currentTime = 0;
        persist(true);
        return Promise.resolve(true);
      }
      return playQueueAt(previousIndex, false);
    }

    let sleepTimer;
    function setRate(rate) {
      state.playbackRate = clamp(Number(rate) || 1, 0.5, 2);
      const audio = getAudio();
      if (audio) {
        audio.playbackRate = state.playbackRate;
        audio.preservesPitch = true;
      }
      updatePositionState();
    }

    function pauseNow() {
      intendedPlay = false;
      clearRecoveryTimer();
      clearStableTimer();
      getAudio()?.pause();
      if (state.current && state.status !== 'error') state.status = 'paused';
    }

    function setSleep(minutes) {
      cancelSchedule(sleepTimer);
      state.sleepUntil = minutes === 'end' ? -1 : Number(minutes) > 0
        ? now() + Math.min(1440, Number(minutes)) * 60000 : 0;
      if (state.sleepUntil > 0) sleepTimer = schedule(() => {
        state.sleepUntil = 0;
        pauseNow();
      }, state.sleepUntil - now());
    }

    function seekTo(seconds) {
      const audio = getAudio();
      if (!audio || !state.current || !Number.isFinite(seconds)) return;
      if (!state.duration) {
        state.pendingSeek = Math.max(0, seconds);
        return;
      }
      const target = clamp(seconds, 0, state.duration);
      audio.currentTime = target;
      state.currentTime = target;
      lastProgressTime = target;
      lastProgressAt = now();
      clearRecoveryTimer();
      if (intendedPlay) scheduleStallCheck('seek');
      updatePositionState();
      persist(true);
    }

    function seekBy(seconds) {
      if (!state.current) return;
      seekTo((state.currentTime || 0) + Number(seconds || 0));
    }

    let volumeTimer;
    function setVolume(value) {
      const audio = getAudio();
      state.volume = clamp(value, 0, 1);
      if (state.volume > 0) state.muted = false;
      if (audio) {
        audio.volume = state.volume;
        audio.muted = state.muted;
      }
      clearTimeout(volumeTimer);
      volumeTimer = setTimeout(() => { volumeTimer = null; persist(true); }, 180);
    }

    function toggleMute() {
      const audio = getAudio();
      state.muted = !state.muted;
      if (audio) audio.muted = state.muted;
      persist(true);
      return state.muted;
    }

    function retry() {
      if (!state.current) return Promise.resolve(false);
      state.visible = true;
      retryCount = 0;
      return loadCurrent(true, { resumeTime: state.currentTime });
    }

    function cyclePlaybackMode() {
      clearPrefetch();
      const index = PLAYBACK_MODES.indexOf(state.playbackMode);
      state.playbackMode = PLAYBACK_MODES[(index + 1) % PLAYBACK_MODES.length];
      if (state.playbackMode !== 'shuffle') shuffleHistory = [];
      persist(true);
      return state.playbackMode;
    }

    function dismiss() {
      setSleep(0);
      const audio = getAudio();
      intendedPlay = false;
      clearRecoveryTimer();
      clearStableTimer();
      if (audio) audio.pause();
      state.visible = false;
      state.panelOpen = false;
      if (state.current && state.status !== 'error') state.status = 'paused';
      persist(true);
    }

    function removeQueueItem(index) {
      if (index < 0 || index >= state.queue.length) return;
      const removed = state.queue[index];
      const context = state.contextLabel;
      nextIds = nextIds.filter(id => id !== removed.id);
      const wasCurrent = index === state.queueIndex;
      const wasPlaying = intendedPlay;
      state.queue.splice(index, 1);
      clearPrefetch();
      if (!state.queue.length) {
        clearQueue();
      } else {
        if (index < state.queueIndex) state.queueIndex -= 1;
        shuffleHistory = [];
        if (wasCurrent) {
          state.queueIndex = Math.min(index, state.queue.length - 1);
          state.current = state.queue[state.queueIndex];
          loadCurrent(wasPlaying);
        } else {
          persist(true);
        }
      }
      // Undo an individual removal without replacing a subsequently edited queue.
      const remaining = state.queue.slice();
      return function restoreRemoved() {
        if (state.queue.length !== remaining.length || remaining.some((item, i) => item !== state.queue[i])) return false;
        if (!remaining.length) {
          setQueue([removed], 0, context, false);
        } else {
          state.queue.splice(index, 0, removed);
          if (index <= state.queueIndex) state.queueIndex++;
          shuffleHistory = [];
          clearPrefetch();
          persist(true);
        }
        return true;
      };
    }

    function clearQueue() {
      nextIds = [];
      setSleep(0);
      state.qualityOptions = [];
      state.qualityLoading = false;
      state.sourceStatus = '';
      state.actualQuality = '';
      clearPrefetch();
      const audio = getAudio();
      if (audio) {
        audio.pause();
        audio.removeAttribute && audio.removeAttribute('src');
        if (typeof audio.load === 'function') audio.load();
      }
      state.queue.splice(0, state.queue.length);
      state.current = null;
      state.queueIndex = -1;
      state.status = 'idle';
      state.panelOpen = false;
      state.visible = false;
      state.currentTime = 0;
      state.duration = 0;
      state.buffered = 0;
      state.error = '';
      intendedPlay = false;
      sourceGeneration += 1;
      if (typeof navigator !== 'undefined' && navigator.mediaSession) {
        navigator.mediaSession.metadata = null;
        try { navigator.mediaSession.setPositionState?.(); } catch (_) {}
      }
      resetRecovery();
      shuffleHistory = [];
      if (storage) {
        try {
          persist(true);
          storage.removeItem(PROGRESS_KEY);
        }
        catch (error) {}
      }
    }

    function moveQueueItem(index, direction) {
      moveQueueItemTo(index, index + direction);
    }

    function moveQueueItemTo(index, target) {
      if (index === target || index < 0 || target < 0 || index >= state.queue.length || target >= state.queue.length) return;
      const currentId = state.current && state.current.id;
      const row = state.queue.splice(index, 1)[0];
      state.queue.splice(target, 0, row);
      clearPrefetch();
      state.queueIndex = state.queue.findIndex(function (track) { return currentId && track.id === currentId; });
      nextIds = [];
      shuffleHistory = [];
      persist(true);
    }

    function openPanel() {
      if (state.current || state.queue.length) {
        state.visible = true;
        state.panelOpen = true;
      }
    }
    function closePanel() { state.panelOpen = false; }
    function togglePanel() { state.panelOpen ? closePanel() : openPanel(); }

    function scheduleStableReset() {
      clearStableTimer();
      if (!retryCount) return;
      stableTimer = scheduleTask(function () {
        stableTimer = null;
        if (intendedPlay && state.status === 'playing') retryCount = 0;
      }, stablePlaybackWindow);
    }

    function recoverPlayback(reason) {
      const audio = getAudio();
      if (!audio || !state.current || !intendedPlay) return;
      if (retryCount >= retryDelays.length) {
        markError('播放连接多次中断，请点击重试。');
        return;
      }
      const generation = sourceGeneration;
      const delay = Number(retryDelays[retryCount]) || 0;
      retryCount += 1;
      clearRecoveryTimer();
      state.status = 'buffering';
      recoveryTimer = scheduleTask(function () {
        recoveryTimer = null;
        if (!intendedPlay || generation !== sourceGeneration || !state.current) return;
        const resumeTime = Math.max(0, Number(audio.currentTime) || state.currentTime || 0);
        const bufferedAhead = state.buffered - resumeTime;
        if (reason !== 'error' && bufferedAhead > 0.75) {
          try { audio.currentTime = Math.min(resumeTime + 0.05, state.duration || resumeTime + 0.05); }
          catch (error) {}
          requestPlay().then(function (played) {
            if (played) scheduleStallCheck('resume');
          });
          return;
        }
        loadCurrent(true, { resumeTime: resumeTime });
      }, delay);
    }

    function scheduleStallCheck(reason) {
      clearRecoveryTimer();
      if (!intendedPlay || !state.current) return;
      const generation = sourceGeneration;
      const elapsed = Math.max(0, now() - lastProgressAt);
      const timeout = state.duration ? stallTimeout : initialTimeout;
      const delay = Math.max(1, timeout - elapsed);
      recoveryTimer = scheduleTask(function () {
        recoveryTimer = null;
        if (!intendedPlay || generation !== sourceGeneration || !state.current) return;
        const audio = getAudio();
        const position = audio ? Number(audio.currentTime) || 0 : state.currentTime;
        if (position > lastProgressTime + 0.2) {
          lastProgressTime = position;
          lastProgressAt = now();
          scheduleStallCheck('progress');
          return;
        }
        if (now() - lastProgressAt < (state.duration ? stallTimeout : initialTimeout)) {
          scheduleStallCheck('download-progress');
          return;
        }
        recoverPlayback(reason || 'stalled');
      }, delay);
    }

    let mediaActions = [];
    function bind(restore = true) {
      const audio = getAudio();
      if (!audio || audio === boundAudio) return;
      boundAudio = audio;
      function on(type, handler) {
        const guarded = function () { if (state.current) handler(); };
        audio.addEventListener(type, guarded);
        handlers.push([type, guarded]);
      }
      on('loadstart', function () { state.status = 'loading'; state.error = ''; });
      on('loadedmetadata', function () {
        state.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        audio.playbackRate = state.playbackRate;
        if (state.pendingSeek) {
          audio.currentTime = clamp(state.pendingSeek, 0, state.duration || state.pendingSeek);
          state.currentTime = audio.currentTime;
          state.pendingSeek = 0;
        }
        if (audio.paused && state.status !== 'error') state.status = 'paused';
        updatePositionState();
      });
      on('durationchange', function () { state.duration = Number.isFinite(audio.duration) ? audio.duration : 0; });
      on('play', function () { state.status = 'playing'; state.error = ''; intendedPlay = true; persist(true); });
      on('playing', function () {
        state.status = 'playing';
        state.error = '';
        lastProgressAt = now();
        lastProgressTime = audio.currentTime || 0;
        scheduleStallCheck('playing');
        scheduleStableReset();
      });
      on('pause', function () {
        if (state.status !== 'loading' && state.status !== 'buffering') intendedPlay = false;
        if (!intendedPlay) {
          clearRecoveryTimer();
          clearStableTimer();
        }
        if (state.status !== 'ended' && state.status !== 'error' && state.current) state.status = 'paused';
        persist(true);
      });
      on('waiting', function () {
        if (!audio.paused) {
          state.status = 'buffering';
          lastProgressTime = Number(audio.currentTime) || state.currentTime || 0;
          lastProgressAt = now();
          scheduleStallCheck('waiting');
        }
      });
      on('stalled', function () {
        if (!audio.paused) {
          state.status = 'buffering';
          lastProgressTime = Number(audio.currentTime) || state.currentTime || 0;
          lastProgressAt = now();
          scheduleStallCheck('stalled');
        }
      });
      on('canplay', function () { if (!audio.paused) { state.status = 'playing'; scheduleStallCheck('canplay'); } else if (state.status !== 'error') state.status = 'paused'; });
      on('timeupdate', function () {
        state.currentTime = audio.currentTime || 0;
        if (state.currentTime > lastProgressTime + 0.2) {
          lastProgressTime = state.currentTime;
          lastProgressAt = now();
          if (intendedPlay) scheduleStallCheck('timeupdate');
        }
        state.buffered = bufferedEnd(audio);
        updatePositionState();
        persist(false);
      });
      on('progress', function () {
        state.buffered = bufferedEnd(audio);
        if (state.buffered > lastBufferedEnd + 0.2) {
          lastBufferedEnd = state.buffered;
          lastProgressAt = now();
        }
        if (!prefetchAudio && state.buffered - state.currentTime >= 20) prefetchNextMetadata();
      });
      on('seeked', function () { state.currentTime = audio.currentTime || 0; lastProgressTime = state.currentTime; lastProgressAt = now(); if (intendedPlay) scheduleStallCheck('seeked'); persist(true); });
      on('error', function () {
        if (intendedPlay && state.current) recoverPlayback('error');
        else markError('音源暂时无法载入，请稍后重试。');
      });
      on('abort', function () {
        if (intendedPlay && state.current && state.status !== 'loading') recoverPlayback('abort');
      });
      on('ended', function () {
        clearRecoveryTimer();
        clearStableTimer();
        if (state.sleepUntil === -1) {
          setSleep(0);
          intendedPlay = false;
          state.status = 'ended';
          return;
        }
        advance(true);
      });
      if (typeof navigator !== 'undefined' && navigator.mediaSession) {
        const actions = {
          play: requestPlay,
          pause: pauseNow,
          previoustrack: previous,
          nexttrack: next,
          seekto: function (details) { if (details && Number.isFinite(details.seekTime)) seekTo(details.seekTime); },
          seekbackward: function (details) { seekTo(state.currentTime - ((details && details.seekOffset) || 15)); },
          seekforward: function (details) { seekTo(state.currentTime + ((details && details.seekOffset) || 15)); }
        };
        Object.keys(actions).forEach(function (action) {
          try { navigator.mediaSession.setActionHandler(action, actions[action]); mediaActions.push(action); }
          catch (error) {}
        });
      }
      if (typeof document !== 'undefined') {
        const onVisibility = function () {
          if (!document.hidden && intendedPlay && state.current) scheduleStallCheck('visibility');
        };
        document.addEventListener('visibilitychange', onVisibility);
        handlers.push(['document:visibilitychange', onVisibility]);
      }
      if (restore && state.current) {
        audio.volume = state.volume;
        audio.muted = state.muted;
        audio.src = proxyUrl(state.current.url, state.quality);
        refreshAudioInfo(false, audio.src, sourceGeneration);
        if (typeof audio.load === 'function') audio.load();
        updateMediaSession();
      }
    }

    function destroy() {
      setSleep(0);
      graph?.stop?.();
      if (graph) void graph.context.close().catch(() => {});
      graph = null;
      if (volumeTimer) { clearTimeout(volumeTimer); persist(true); }
      for (const action of mediaActions) {
        try { navigator.mediaSession.setActionHandler(action, null); } catch {}
      }
      mediaActions = [];
      clearPrefetch();
      clearRecoveryTimer();
      clearStableTimer();
      if (boundAudio) handlers.forEach(function (entry) {
        if (entry[0] === 'document:visibilitychange') {
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', entry[1]);
        } else {
          boundAudio.removeEventListener(entry[0], entry[1]);
        }
      });
      handlers = [];
      boundAudio = null;
    }

    return {
      state: state,
      bind: bind,
      destroy: destroy,
      isPlaying: isPlaying,
      isKnownPreview: url => knownPreviews.has(url),
      playTrack: playTrack,
      playNext, setRate, setSleep,
      setQueue: setQueue,
      enqueueTracks: enqueueTracks,
      appendBlock: appendBlock,
      playQueueAt: playQueueAt,
      togglePlay: togglePlay,
      next: next,
      previous: previous,
      seekTo: seekTo,
      seekBy: seekBy,
      setVolume: setVolume,
      setQuality: setQuality,
      loadQualityOptions: loadQualityOptions,
      toggleMute: toggleMute,
      retry: retry,
      cyclePlaybackMode: cyclePlaybackMode,
      dismiss: dismiss,
      removeQueueItem: removeQueueItem,
      clearQueue: clearQueue,
      moveQueueItem: moveQueueItem,
      moveQueueItemTo: moveQueueItemTo,
      openPanel: openPanel,
      closePanel: closePanel,
      togglePanel: togglePanel
    };
  }

  return {
    followStream,
    createPlayerController: createPlayerController,
    normalizeTrack: normalizeTrack
  };
});
