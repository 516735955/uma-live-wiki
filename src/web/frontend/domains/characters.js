/* characters state and behavior; external dependencies are explicit live ports. */
export function createCharacters(deps) {
  const characterIndex = deps.ref(window.CHAR_INDEX || []);
  const appearanceSongs = deps.reactive({});

  const appearanceIndex = deps.ref({ voice_actors: {}, characters: {} });

  const appearanceLoading = deps.reactive({});

  const appearanceErrors = deps.reactive({});

  const charDetail = deps.ref(null);
  const characterGallery = deps.ref({ id: '', entries: [], loading: false, error: '' });
  const galleryRevealed = deps.reactive({});
  const gallerySections = [
    ['stand', '游戏素材'], ['1koma', '一格漫画'], ['story', '剧情插画'],
    ['anime', '动画美术'], ['socials', '官方插画'], ['support', '支援卡'],
    ['merch', '官方周边'], ['other', '其他作品'], ['valentines', '情人节巧克力'], ['stamp', '游戏表情'],
  ];
  const costumes = ['决胜服', '校服', '私服', '舞台服', '其他服装', '人物立绘', '角色原案', '迷你角色'];
  const galleryGroups = deps.computed(() => {
    const groups = new Map();
    for (const item of characterGallery.value.entries) {
      const key = item.section;
      if (!groups.has(key)) groups.set(key, new Map());
      const rows = groups.get(key);
      const name = key === 'stand' ? item.subgroup : key === 'story' ? item.title : '';
      if (!rows.has(name)) rows.set(name, { name, items: [], key: key + '-' + name });
      const compact = key === 'stamp' || name === '迷你角色';
      const wide = ['story','socials','anime','other','merch','1koma','valentines'].includes(key);
      const sizes = compact ? '(max-width: 620px) 23vw, 155px'
        : wide ? '(max-width: 620px) 92vw, (max-width: 980px) 45vw, 400px'
          : '(max-width: 620px) 43vw, 264px';
      const widths = compact || item.width <= 480 ? [160, 480] : [160, 480, 960];
      const srcset = widths.map(w => item.url + '&w=' + w + ' ' + w + 'w').join(', ');
      const label = item.title + (item.version === 'en' ? '（英文版）' : '');
      rows.get(name).items.push({ ...item, label, srcset, sizes });
    }
    return gallerySections.filter(([key]) => groups.has(key)).map(([key, label]) => {
      const parts = Array.from(groups.get(key).values());
      if (key === 'stand') {
        parts.sort((a,b) => costumes.indexOf(a.name) - costumes.indexOf(b.name));
        for (const part of parts) {
          // Keep each full illustration next to its portrait, retaining release order.
          if (part.name === '决胜服') {
            const base = row => row.title.replace(/（全身立绘）$/, '');
            part.items.sort((a,b) => (b.published || '').localeCompare(a.published || '') ||
              base(a).localeCompare(base(b), 'zh-Hans') || a.title.length - b.title.length);
          } else if (part.name === '校服') {
            const order = row => row.title === '夏季校服' ? 0 : row.visual === 'uniform' ? 1 : 2;
            part.items.sort((a,b) => order(a) - order(b));
          }
        }
      }
      return { key, label, parts };
    });
  });
  let galleryLoad;
  function cancelGallery() {
    galleryLoad?.abort();
    galleryLoad = null;
    Object.keys(galleryRevealed).forEach(key => delete galleryRevealed[key]);
  }
  async function loadCharacterGallery(id, force = false) {
    if (!id || (!force && characterGallery.value.id === id && galleryLoad)) return;
    cancelGallery();
    const controller = galleryLoad = new AbortController();
    characterGallery.value = { id, entries: [], loading: true, error: '' };
    try {
      const data = await deps.api.request('/api/character-gallery' + deps.api.query({ id, view: 'gallery' }),
        { signal: controller.signal, fresh: force });
      if (galleryLoad !== controller) return;
      if (data?.characterId !== id || !Array.isArray(data.entries)) throw new Error('Invalid gallery');
      characterGallery.value = { id, entries: data.entries, loading: false, error: '' };
    } catch {
      if (galleryLoad === controller) characterGallery.value = { id, entries: [], loading: false, error: '图库暂时无法载入，请重试。' };
    } finally {
      if (galleryLoad === controller) galleryLoad = null;
    }
  }

  const charSort = deps.ref("default");

  const charSection = deps.ref("profile");

  const charHistoryQuery = deps.ref("");

  const charHistoryKind = deps.ref("all");

  const charAppearance = deps.computed(function () {
    const id = charDetail.value && charDetail.value.id;
    return (
      (id &&
        appearanceIndex.value.characters &&
        appearanceIndex.value.characters[id]) || { events: [], songs: [] }
    );
  });

  function loadCharacterUi() {
    return deps
      .loadDataScript("/src/web/character-ui.js", "UmaCharacterUi")
      .then(function () {
        if (window.UmaCharacterUi) Vue.nextTick(window.UmaCharacterUi.init);
      });
  }

  function loadCharacterIndexData() {
    return deps.loadDataScript("/data/sources/characters/character-index-data.js", "CHAR_INDEX").then(function () {
      characterIndex.value = window.CHAR_INDEX || [];
    });
  }

  function loadCharacterDetailData(id) {
    const legacy = () => deps.loadDataScript("/data/sources/characters/character-detail-data.js", "CHAR_DETAIL", id);
    const detail = !id ? legacy() : deps.api.request('/api/catalog/character?id=' + encodeURIComponent(id))
      .then(data => {
        if (!data || !Object.hasOwn(data, 'detail')) return legacy();
        window.CHAR_DETAIL = { ...window.CHAR_DETAIL, [id]: data.detail };
      }).catch(legacy);
    return Promise.all([loadCharacterIndexData(), detail]);
  }

  const appearanceLoads = {};

  function loadRelationshipData(type, id) {
    if (!type || !id) return Promise.resolve();
    const key = type + ":" + id;
    if (appearanceLoads[key]) return appearanceLoads[key];
    appearanceErrors[key] = "";
    appearanceLoading[key] = true;
    appearanceLoads[key] = deps.api
      .request(
        "/api/catalog/appearance" + deps.api.query({ type: type, id: id }),
      )
      .then(function (data) {
        const table =
          type === "voice_actor"
            ? appearanceIndex.value.voice_actors
            : appearanceIndex.value.characters;
        table[id] = (data && data.appearance) || {
          events: [],
          songs: [],
          performed_songs: [],
        };
        appearanceSongs[key] = (data && data.songs) || [];
      })
      .catch(function () {
        delete appearanceLoads[key];
        appearanceErrors[key] = "资料暂时无法载入，请重试。";
      })
      .finally(function () {
        delete appearanceLoads[key];
        appearanceLoading[key] = false;
      });
    return appearanceLoads[key];
  }

  function appearanceIsLoading(type, id) {
    return !!appearanceLoading[type + ":" + id];
  }

  function appearanceError(type, id) {
    return appearanceErrors[type + ":" + id] || "";
  }

  function retryAppearance(type, id) {
    return loadRelationshipData(type, id);
  }

  function appearanceSessionLabel(event) {
    if (!event.session_id && event.end_date && event.end_date !== event.date)
      return "场次未明确";
    const label = String(event.session_label || "").trim();
    return label &&
      !["本公演", "本期节目"].includes(label) &&
      !String(event.title || "")
        .toLowerCase()
        .includes(label.toLowerCase())
      ? label
      : "";
  }

  function appearanceDateLabel(event) {
    return event.date
      ? event.date +
          (!event.session_id && event.end_date && event.end_date !== event.date
            ? " – " + event.end_date
            : "")
      : "待公布";
  }

  const characterSortOptions = [
    { value: "default", label: "默认顺序" },
    { value: "zh", label: "按中文名" },
    { value: "en", label: "按英文名" },
    { value: "cv", label: "按声优" },
  ];

  function setCharSection(section) {
    if (!deps.routes.sections.character.includes(section)) return;
    charSection.value = section;
    deps.pushUrl(true);
    if (section === "pedigree") {
      deps.loadPedigreeData().then(function () {
        Vue.nextTick(deps.renderCharBlood);
      });
    }
    if (section === "anime") deps.loadAnimeCatalogOptional();
    if ((section === "songs" || section === "events") && charDetail.value) {
      loadRelationshipData("character", charDetail.value.id);
    }
  }

  function openCharacter(id) {
    deps.loadHorsesListData({scope: "index"}).catch(() => {});
    const isCurrent = deps.beginEntityNavigation();
    const show = function () {
      if (!isCurrent()) return;
      const found = findCharById(id);
      if (!found) return;
      deps.clearEntityDetails("character");
      deps.activeTab.value = "database";
      deps.dbView.value = "characters";
      charDetail.value = found;
      charSection.value = "profile";
      characterGallery.value = { id: found.id, entries: [], loading: false, error: '' };
      cancelGallery();
      if (!isCurrent.fromRoute) deps.resetPageScroll();
      deps.pushUrl(isCurrent.fromRoute);
      deps.loadAnimeCatalogOptional('character', found.id);
      Vue.nextTick(function () {
        if (typeof window.renderCharacterDetail === "function")
          window.renderCharacterDetail(null);
      });
    };
    return Promise.all([
      loadCharacterDetailData(id),
      deps.loadVoiceData(),
      deps.loadPedigreeMeta(),
    ])
      .then(loadCharacterUi)
      .then(show, function () {
        if (!isCurrent()) return;
        show();
        deps.navigationError.value = "角色完整资料暂时无法载入，请重试。";
        deps.navigationRetry.value = () => openCharacter(id);
      });
  }

  function openCharDetail(id) {
    return openCharacter(id);
  }

  function characterName(characterId) {
    const character = findCharById(characterId);
    return character ? character.zh : "—";
  }

  function characterImage(characterId) {
    const character = findCharById(characterId);
    return character ? character.img : "";
  }

  function characterPerformanceImage(characterId) {
    const character = findCharById(characterId);
    return character ? character.av : "";
  }

  function characterColor(characterId) {
    const character = findCharById(characterId);
    return character ? character.main : "#3157ed";
  }

  function findCharById(id) {
    if (!id) return null;
    var arr = characterIndex.value;
    var norm = String(id).toLowerCase();
    for (var i = 0; i < arr.length; i++) {
      if (String(arr[i].id || "").toLowerCase() === norm) {
        var c = arr[i];
        return {
          id: c.id,
          zh: c.zh,
          ja: c.ja || c.name,
          en: c.en || c.name,
          img: c.img || c.av || "",
          av: c.av || "",
          illustration: c.illustration || "",
          cv: c.cv || "",
          cv_zh: c.cv_zh || c.cv || "",
          main: c.main || "#8c83ff",
          sub: c.sub || "#ece9ff",
          role_type: c.role_type || "",
          summary_zh: c.summary_zh || "",
          readMore: c.page
            ? c.page.replace("zh.moegirl.org.cn", "mobile.moegirl.org.cn")
            : "https://mobile.moegirl.org.cn/" +
              encodeURIComponent("赛马娘_Pretty_Derby/登场人物"),
          birth: c.birth || "",
          height: c.height || "",
          weight: c.weight || "",
          sankak: c.sankak || "",
        };
      }
    }
    return null;
  }

  function findCharByDisplayName(name) {
    var target = deps.normName(name);
    if (!target) return null;
    var arr = characterIndex.value;
    for (var i = 0; i < arr.length; i++) {
      var candidate = arr[i];
      var names = [candidate.zh, candidate.ja, candidate.name, candidate.en];
      if (
        names.some(function (value) {
          return deps.normName(value) === target;
        })
      ) {
        return findCharById(candidate.id);
      }
    }
    return null;
  }

  function findCharByAvatar(src) {
    var path = String(src || "").split("?")[0];
    var base = path
      .split("/")
      .pop()
      .replace(/\.[A-Za-z0-9]+$/, "");
    if (!base) return null;
    return (
      findCharById(base.replace(/\s+/g, "").toLowerCase()) ||
      findCharByDisplayName(base)
    );
  }
  function start() {
    deps.watch(() => deps.activeTab.value === 'database' && deps.dbView.value === 'characters' &&
      charSection.value === 'gallery' && charDetail.value?.id, id => {
      if (id) loadCharacterGallery(id);
      else cancelGallery();
    }, { immediate: true });
    window.addEventListener?.('uma-catalog-change', () => {
      if (charSection.value === 'gallery' && charDetail.value && deps.dbView.value === 'characters' &&
          deps.activeTab.value === 'database') loadCharacterGallery(charDetail.value.id, true);
      Object.keys(appearanceSongs).forEach(key => delete appearanceSongs[key]);
      appearanceIndex.value = {voice_actors:{},characters:{}};
      if (charDetail.value && ['songs','events'].includes(charSection.value))
        loadRelationshipData('character', charDetail.value.id);
    });
    deps.watch(
      function () {
        return charDetail.value && charDetail.value.id;
      },
      function () {
        charHistoryQuery.value = "";
        charHistoryKind.value = "all";
        deps.expandedRelationSongId.value = "";
      },
    );
    deps.watch(charSort, function () {
      window.dispatchEvent(new CustomEvent("uma-character-sort"));
    });
  }
  return {
    start,
    appearanceDateLabel,
    appearanceError,
    appearanceIndex,
    appearanceIsLoading,
    appearanceSessionLabel,
    appearanceSongs,
    charAppearance,
    characterGallery,
    galleryGroups,
    galleryRevealed,
    charDetail,
    charHistoryKind,
    charHistoryQuery,
    charSection,
    charSort,
    characterColor,
    characterImage,
    characterPerformanceImage,
    characterName,
    characterSortOptions,
    findCharByAvatar,
    findCharByDisplayName,
    findCharById,
    loadCharacterDetailData,
    loadCharacterIndexData,
    loadCharacterGallery,
    loadCharacterUi,
    loadRelationshipData,
    openCharDetail,
    openCharacter,
    retryAppearance,
    setCharSection,
  };
}
