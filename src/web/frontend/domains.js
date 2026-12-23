import { createNavigation } from "/src/web/frontend/domains/navigation.js";
import { createPlayer } from "/src/web/frontend/domains/player.js";
import { createAlbums } from "/src/web/frontend/domains/albums.js";
import { createRouting } from "/src/web/frontend/domains/routing.js";
import { createSongs } from "/src/web/frontend/domains/songs.js";
import { createCharacters } from "/src/web/frontend/domains/characters.js";
import { createEvents } from "/src/web/frontend/domains/events.js";
import { createNews } from "/src/web/frontend/domains/news.js";
import { createCreators } from "/src/web/frontend/domains/creators.js";
import { createVoices } from "/src/web/frontend/domains/voices.js";
import { createHorses } from "/src/web/frontend/domains/horses.js";
import { createVenues } from "/src/web/frontend/domains/venues.js";
import { createAnime } from "/src/web/frontend/domains/anime.js";
import { createStaff } from "/src/web/frontend/domains/staff.js";
export function createDomains(env, racingFactory) {
  const domains = {};
  domains.navigation = createNavigation(
    ports(
      env,
      domains,
      {
        albums: [
          "albumDetail",
          "coverThumb",
          "loadAlbums",
          "relPage",
          "relPageCount",
        ],
        anime: ["animeDetail", "animeSection", "animeUnitDetail"],
        environment: ["accountFeatures", "api", "computed", "reactive", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "navigateTo",
          "navigationRevision",
          "pushUrl",
        ],
        characters: ["charDetail", "charSection"],
        creators: ["creatorDetail", "creatorRoleLabel", "creatorSection"],
        events: [
          "evKind",
          "evMode",
          "evSeries",
          "evTime",
          "evYear",
          "eventDetail",
          "eventsAll",
          "eventsPage",
          "homeNextEvent",
          "nextUpcomingEvent",
          "openEvent",
        ],
        horses: ["horseDetail", "otherSection", "renderCharBlood"],
        venues: ["venueDetail", "venueLabel", "venueListPath"],
        racing: ["racingDetail", "racingContent", "racingActive", "racingTargetId", "racingLabel", "racingKind", "racingRole", "racingTab", "racingRow", "racingCard", "racingHref"],
        news: ["newsDetail", "newsTitle"],
        player: ["playerController"],
        songs: ["songDetail", "songSection"],
        staff: ["staffDetail"],
        voices: ["voiceDetail", "voiceProfileForName", "voiceSection"],
      },
    ),
  );
  domains.albums = createAlbums(
    ports(
      env,
      domains,
      {
        navigation: ["activeTab", "dbView", "homeStats", "resetPageScroll"],
        environment: ["api", "computed", "reactive", "ref", "routes", "watch"],
        characters: ["appearanceSongs", "charDetail"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "navigationError",
          "navigationRetry",
          "notFound",
          "pushUrl",
          "restoringRoute",
        ],
        player: [
          "buildPlayerTrack",
          "isActive",
          "mergePlayerVocalists",
          "player",
          "playerController",
          "playerVocalistsFromArtist",
          "playerVocalistsFromRelease",
        ],
        songs: ["findSong", "mergeSong", "songCatalog", "songsById"],
        voices: ["findVaBySlug", "loadMusicPeople", "voiceDetail", "voiceName"],
        anime: ["loadAnimeCatalogOptional"],
      },
    ),
  );
  domains.routing = createRouting(
    ports(
      env,
      domains,
      {
        environment: ["LANG_PREFIX", "ref", "routes", "watch"],
        racing: ["racingActive", "racingDetail", "racingPath", "racingIsRoute", "loadRacingRoute", "restoreRacingState", "resetRacing"],
        navigation: [
          "activeTab",
          "dbView",
          "fixDone",
          "resetFixState",
          "home",
          "isAtomicView",
          "listParamsFromUrl",
          "resetPageScroll",
          "routeSegments",
        ],
        albums: [
          "albumDetail",
          "albumSection",
          "albumYears",
          "loadAlbums",
          "openAlbum",
          "relFilter",
          "relPage",
          "relPageCount",
          "relQuery",
          "relSort",
          "relWork",
          "relSeries",
          "relYear",
        ],
        anime: [
          "animeCatalog",
          "animeDetail",
          "animeEdition",
          "animeEpisodeQuery",
          "animeFormat",
          "animeQuery",
          "animeSection",
          "animeSingle",
          "animeSort",
          "animeStatus",
          "animeStillUnit",
          "animeUnitDetail",
          "findAnimeUnit",
          "findAnimeWork",
          "loadAnimeCatalog",
          "loadAnimeCatalogOptional",
          "loadAnimeRelatedMedia",
        ],
        staff: [
          "animeStaffQuery",
          "staffDetail",
          "staffPage",
          "staffPageCount",
          "staffQuery",
        ],
        news: [
          "cancelNewsDetailRequest",
          "loadNews",
          "newsDetail",
          "newsDetailBody",
          "newsDetailLoading",
          "newsDetailRequest",
          "newsPage",
          "newsPageCount",
          "newsRange",
          "newsQuery",
          "newsType",
          "openNews",
        ],
        characters: [
          "charDetail",
          "charSection",
          "charSort",
          "characterGallery",
          "galleryRevealed",
          "galleryCategory",
          "galleryCategoryOptions",
          "galleryEntries",
          "findCharById",
          "loadCharacterDetailData",
          "loadCharacterIndexData",
          "loadCharacterGallery",
          "loadCharacterUi",
          "setCharSection",
        ],
        creators: [
          "creatorDetail",
          "creatorPage",
          "creatorPageCount",
          "creatorQuery",
          "creatorSection",
          "loadCreatorCatalog",
          "openCreator",
        ],
        events: [
          "evKind",
          "evMode",
          "evSeries",
          "evTime",
          "evYear",
          "eventDetail",
          "eventSeriesMap",
          "eventsPage",
          "eventsPageCount",
          "eventsQuery",
          "liveView",
          "loadEvents",
          "openEvent",
          "selectedEventSessionId",
          "eventSection",
          "defaultEventSection",
        ],
        voices: [
          "findVaBySlug",
          "loadVoiceData",
          "setVoiceSection",
          "voiceDetail",
          "voiceError",
          "voiceProfiles",
          "voiceSection",
        ],
        horses: [
          "horseDetail",
          "horsePage",
          "horsePageCount",
          "horseQuery",
          "horseSex",
          "horseSort",
          "loadHorsesData",
          "loadHorsesListData",
          "loadPedigreeMeta",
          "otherSection",
          "renderCharBlood",
        ],
        venues: [
          "loadVenueData",
          "loadVenuesListData",
          "venueDetail",
          "venueEvents",
          "venuePage",
          "venuePageCount",
          "venueQuery",
        ],
        songs: [
          "loadSongCatalog",
          "openSong",
          "restoreSongRecording",
          "songDbPage",
          "songDbPageCount",
          "songDbQuery",
          "songDetail",
          "songLinkRelease",
          "songLinkVersion",
          "songSection",
        ],
      },
    ),
  );
  domains.songs = createSongs(
    ports(
      env,
      domains,
      {
        navigation: [
          "activeTab",
          "dbView",
          "decodeHtml",
          "homeStats",
          "normName",
          "pagerList",
          "resetPageScroll",
        ],
        player: [
          "addSongTrack",
          "buildReleasePlayerTrack",
          "isActive",
          "playableSongRelease",
          "playerController",
        ],
        albums: ["albums"],
        environment: ["api", "computed", "reactive", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "navigationError",
          "navigationRetry",
          "notFound",
          "pushUrl",
          "restoringRoute",
        ],
        events: ["eventPerformanceKey", "eventSongs"],
        characters: [
          "characterPerformanceImage",
          "findCharById",
          "findCharByAvatar",
          "findCharByDisplayName",
        ],
        voices: ["findVaBySlug", "loadMusicPeople", "voiceProfileForName"],
        anime: ["loadAnimeCatalogOptional"],
      },
    ),
  );
  domains.player = createPlayer(
    ports(
      env,
      domains,
      {
        voices: ["findVaBySlug", "voiceName", "voiceProfileForName"],
        songs: ["openSong", "proxySongUrl", "songDetail", "songSingerLabel"],
        environment: ["reactive", "ref", "watch"],
      },
    ),
  );
  domains.characters = createCharacters(
    ports(
      env,
      domains,
      {
        navigation: [
          "activeTab",
          "dbView",
          "loadDataScript",
          "normName",
          "resetPageScroll",
        ],
        environment: ["api", "computed", "reactive", "ref", "routes", "watch"],
        routing: ["beginEntityNavigation", "clearEntityDetails", "pushUrl", "navigationError", "navigationRetry"],
        horses: [
          "charHasPedigree",
          "loadPedigreeData",
          "loadPedigreeMeta",
          "loadHorsesListData",
          "renderCharBlood",
        ],
        songs: ["expandedRelationSongId"],
        anime: ["loadAnimeCatalogOptional"],
        voices: ["loadVoiceData"],
      },
    ),
  );
  domains.events = createEvents(
    ports(
      env,
      domains,
      {
        navigation: [
          "activeTab",
          "fixAvatarSrc",
          "hideEncorePerf",
          "resetPageScroll",
        ],
        environment: ["api", "computed", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "navigateTo",
          "navigationError",
          "navigationRetry",
          "notFound",
          "pushUrl",
          "restoringRoute",
        ],
        player: [
          "buildReleasePlayerTrack",
          "playableSongRelease",
          "playerController",
        ],
        characters: [
          "charAppearance",
          "charHistoryKind",
          "charHistoryQuery",
          "loadCharacterIndexData",
          "openCharacter",
        ],
        songs: ["findSong", "linkSetlistSongs", "openSong"],
        anime: ["loadAnimeCatalogOptional"],
        voices: ["loadVoiceData", "openVoice"],
      },
    ),
  );
  domains.news = createNews(
    ports(
      env,
      domains,
      {
        navigation: ["activeTab", "resetPageScroll"],
        environment: ["api", "computed", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clampLocalPages",
          "clearEntityDetails",
          "currentUrlPath",
          "navigationRevision",
          "pushUrl",
          "restoringRoute",
        ],
        creators: ["creatorPageCount"],
        horses: ["horsePageCount"],
        albums: ["relPageCount"],
      },
    ),
  );
  domains.creators = createCreators(
    ports(
      env,
      domains,
      {
        navigation: ["activeTab", "dbView", "pagerList", "resetPageScroll"],
        environment: ["api", "computed", "reactive", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "navigateTo",
          "navigationError",
          "navigationRetry",
          "notFound",
          "pushUrl",
          "restoringRoute",
        ],
        songs: ["findSong", "mergeSong"],
        anime: ["loadAnimeCatalogOptional"],
      },
    ),
  );
  domains.voices = createVoices(
    ports(
      env,
      domains,
      {
        navigation: ["activeTab", "dbView", "resetPageScroll"],
        environment: ["api", "computed", "ref", "routes", "watch"],
        characters: [
          "appearanceIndex",
          "loadCharacterIndexData",
          "loadCharacterUi",
          "loadRelationshipData",
          "openCharacter",
        ],
        routing: ["beginEntityNavigation", "clearEntityDetails", "pushUrl", "currentUrlPath", "navigationRevision", "retryCurrentRoute"],
        songs: ["expandedRelationSongId"],
        anime: ["loadAnimeCatalogOptional"],
      },
    ),
  );
  domains.horses = createHorses(
    ports(
      env,
      domains,
      {
        navigation: [
          "activeTab",
          "dataScriptPromises",
          "dbView",
          "loadDataScript",
          "pagerList",
          "resetPageScroll",
          "routeSegments",
        ],
        environment: ["api", "computed", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "currentUrlPath",
          "navigationRevision",
          "navigateTo",
          "pushUrl",
          "restoringRoute",
        ],
        characters: [
          "charDetail",
          "charSection",
          "findCharById",
          "loadCharacterUi",
        ],
      },
    ),
  );
  domains.venues = createVenues(
    ports(
      env,
      domains,
      {
        navigation: [
          "activeTab",
          "dbView",
          "pagerList",
          "resetPageScroll",
          "routeSegments",
        ],
        environment: ["api", "computed", "ref", "routes", "watch"],
        routing: [
          "beginEntityNavigation",
          "clearEntityDetails",
          "currentUrlPath",
          "navigationRevision",
          "notFound",
          "navigationError",
          "navigationRetry",
          "pushUrl",
          "restoringRoute",
        ],
      },
    ),
  );
  domains.anime = createAnime(
    ports(
      env,
      domains,
      {
        navigation: ["activeTab", "dbView", "resetPageScroll", "routeSegments"],
        albums: ["albumDetail", "albums", "findAlbumById"],
        staff: [
          "animeCurrentStaff",
          "animeStaffAggregate",
          "animeStaffQuery",
          "creatorAnimeStaff",
        ],
        environment: ["api", "computed", "reactive", "ref", "routes", "watch"],
        characters: ["charDetail", "characterName", "loadCharacterIndexData"],
        creators: ["creatorDetail"],
        routing: [
          "currentUrlPath",
          "navigateTo",
          "navigationRevision",
          "pushUrl",
          "routeError",
          "routeReady",
          "syncFromUrl",
        ],
        events: ["eventDetail", "eventsAll"],
        songs: ["findSong", "mergeSong", "songDetail"],
        voices: ["voiceDetail", "voiceName", "loadVoiceData"],
      },
    ),
  );
  domains.staff = createStaff(
    ports(
      env,
      domains,
      {
        navigation: ["activeTab", "dbView", "pagerList"],
        anime: [
          "animeCatalog",
          "animeContentUnit",
          "animeDetail",
          "animeEdition",
          "animeRowMatchesEdition",
          "animeSingle",
          "animeUnitDetail",
          "findAnimeUnit",
          "findAnimeWork",
          "groupAnimeParticipation",
        ],
        environment: ["computed", "ref", "routes", "watch"],
        creators: ["creatorDetail", "creatorsPerPage"],
        routing: ["pushUrl", "restoringRoute", "routeReady"],
      },
    ),
  );
  const racingPorts = ports(env, domains, {
    environment: ["ref", "computed", "api", "routes"],
    horses: ["loadPedigreeData", "pedigreeStatus", "pedigreeError", "horseVideosForCharacter", "horseIndex", "loadHorsesListData"],
    characters: ["loadCharacterIndexData", "characterName", "characterImage", "characterColor"],
    navigation: ["pagerList"],
    routing: ["navigateTo", "pushUrl"],
  }, []);
  domains.racing = racingFactory ? racingFactory(racingPorts) : lazyRacing(env, racingPorts);
  Object.values(domains).forEach((domain) => domain.start());
  return domains;
}

function lazyRacing(env, deps) {
  const active = env.ref(false);
  let pending;
  let generation = 0;
  const domain = {
    racingActive: active, racingDetail: env.ref(null), start() {},
    racingIsRoute: seg => seg[0] === 'database' && (
      ['racing', 'awards', 'race-series', 'races', 'racing-people', 'farms', 'clubs', 'racecourses', 'jockeys', 'trainers'].includes(seg[1]) ||
      (seg[1] === 'horses' && seg.length === 3)),
    resetRacing() { generation++; },
    async loadRacingRoute() {
      const ticket = ++generation;
      pending ??= import("/src/web/frontend/domains/racing.js").catch(error => { pending = null; throw error; });
      const { createRacing } = await pending;
      if (ticket !== generation) return;
      Object.assign(domain, createRacing(deps, active));
      domain.start();
      return domain.loadRacingRoute();
    },
  };
  return domain;
}

// Domains receive only declared dependencies. Getters preserve mutable route and
// request state without copying it or exposing another domain's private fields.
function ports(env, domains, dependencies) {
  const result = {};
  for (const [owner, names] of Object.entries(dependencies)) {
    for (const name of names) {
      const target = () => (owner === "environment" ? env : domains[owner]);
      Object.defineProperty(result, name, {
        get: () => target()[name],
      });
    }
  }
  return result;
}
