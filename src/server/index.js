const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { pipeline } = require("stream");
const { CatalogStore } = require("./catalog-store.js");
const { createNetEaseAudio } = require("./netease-audio.js");
const { AnimeStore } = require("./anime-store.js");
const { mergeNews, NewsContent } = require("./news-content.js");
const { TranslationCache } = require("./translation-cache.js");
const { loadTerms, createTerms } = require("./translation-terms.js");
const { imageStore } = require("./news-images.js");
const PYTHON_BIN =
  process.env.PYTHON_BIN ||
  (process.platform === "win32" ? "python" : "python3");
const CLI_ARGS = process.argv.slice(2);
const NO_AUTO_CRAWL = CLI_ARGS.includes("--no-crawl");
const POSITIONAL_ARGS = CLI_ARGS.filter((arg) => arg !== "--no-crawl");
const PORT = parseInt(POSITIONAL_ARGS[0] || "8080", 10);
const ROOT = fs.realpathSync(
  path.resolve(POSITIONAL_ARGS[1] || path.join(__dirname, "../..")),
);
function autoCrawlDisabled() {
  if (NO_AUTO_CRAWL) return true;
  if (!process.env.UMA_ACTIVE_FILE) return false;
  try { return fs.readFileSync(process.env.UMA_ACTIVE_FILE, 'utf8').trim() !== ROOT + ':' + PORT; }
  catch (_) { return true; }
}
const releaseInfo = fs.existsSync(path.join(ROOT, "release.json"))
  ? JSON.parse(fs.readFileSync(path.join(ROOT, "release.json"), "utf8"))
  : { commit: "development" };
const DATA_DIR = path.join(ROOT, "data");
const catalogStore = new CatalogStore(DATA_DIR);
const animeStore = new AnimeStore(DATA_DIR);
const horseStore = new (require("./horse-store.js").HorseStore)(DATA_DIR);
const racingStore = new (require("./racing-store.js").RacingStore)(DATA_DIR);
const { accountConfig, createAccountService } = require('./server-account.js');
const accountOptions = accountConfig(process.env, ROOT);
const loadNewsImage = imageStore(path.join(DATA_DIR, "news_image_cache"));
const loadRemoteImage = imageStore(path.join(DATA_DIR, 'news_image_cache'), { validateUrl: require('../shared/media-url.js').remoteImage });
const { previewStore, localImageLoader } = require('./image-previews.js');
const previewImage = previewStore(path.join(DATA_DIR, 'news_image_cache', 'previews'), PYTHON_BIN);
const loadLocalPreview = localImageLoader(ROOT, previewImage);
const services = {};
services.account = createAccountService({ config: accountOptions, catalogStore, animeStore, horseStore, racingStore,
  updates: () => services.updates,
  dataDir: DATA_DIR, loadNews: key => services.news.editorialBase(key) });
const editorial = accountOptions ? services.account.editorial : undefined;
racingStore.editorial = editorial;
services.static = require("./server-static.js").createService({
  path, ROOT, fs, zlib, pipeline,
  racingStore, releaseAssets: releaseInfo.assets,
});
services.transport = require("./server-transport.js").createService({
  https, zlib, requestAcceptsGzip: services.static.requestAcceptsGzip,
});
services.translation = require("./server-translation.js").createService({
  path, ROOT, fs, TranslationCache, DATA_DIR, createTerms, loadTerms, NewsContent, crypto, https,
});
services.catalog = require("./server-catalog.js").createService({
  catalogStore, crypto, horseStore, animeStore, racingStore, editorial, characterDetail: services.account.editorial.characterDetail, sendJson: services.transport.sendJson,
});
services.characterGallery = require('./server-character-gallery.js').createService({ previewImage });
services.news = require("./server-news.js").createService({
  path, DATA_DIR, fs, mergeNews, crypto, editorial,
  updateNewsTopics: () => services.newsTopics.update(),
  articleNewsTopics: key => services.newsTopics.article(key),
  articleNewsStory: key => services.newsTopics.story(key),
  relatedNewsArticles: key => services.newsTopics.relatedArticles(key),
  searchNewsTopics: query => services.newsTopics.topicSearch(query),
  newsFeatureGroups: () => services.newsTopics.featureGroups(),
  matchNewsTopics: (key, detail) => services.newsTopics.matchArticle(key, detail),
  AUTO_CRAWL_DISABLED: NO_AUTO_CRAWL,
  get translationAvailable() { return services.translation.translationAvailable; },
  newsContent: services.translation.newsContent,
  httpsGet: services.transport.httpsGet,
  get NO_AUTO_CRAWL() {
    return autoCrawlDisabled();
  },
  translateTitle: services.translation.translateTitle,
  sendJson: services.transport.sendJson,
  translateArticle: services.translation.translateArticle,
  get lantisRunning() {
    return services.scheduler.lantisRunning;
  },
  get runLantisCrawl() {
    return services.scheduler.runLantisCrawl;
  },
  httpsGetHtml: services.transport.httpsGetHtml,
});
services.newsTopics = require("./news-topics.js").createNewsTopics({
  DATA_DIR, catalogStore, animeStore, newsContent: services.translation.newsContent,
  sendJson: services.transport.sendJson, archiveRequest: services.news.archiveRequest,
});
services.audio = require("./server-audio.js").createService({
  http, https, pipeline,
  catalogAudioTrack: async id => (await catalogStore.get()).audioTracks.get(id),
  neteaseAudio: createNetEaseAudio({
    radioFile: path.join(DATA_DIR, 'sources/music/radio.json'),
    sessionFile: process.env.UMA_NETEASE_SESSION_FILE ||
      (process.env.NEWS_RUNTIME_DIR && path.join(process.env.NEWS_RUNTIME_DIR, 'netease-audio-session'))
  })
});
services.battle = require("./server-battle.js").createService({
  catalogStore,
  standPortraits: services.characterGallery.standPortraits,
  DATA_DIR,
  release: releaseInfo.commit,
  resolveAccount: services.account.resolveAccount,
  battlePlayers: services.account.battlePlayers,
  nameTaken: services.account.nameTaken,
  isDraining: () => Boolean(process.env.UMA_ACTIVE_FILE && autoCrawlDisabled()),
  dailySecret: process.env.UMA_IDENTIFY_DAILY_SECRET || '',
  devAssets: process.env.NODE_ENV !== 'production',
});
services.scheduler = require("./server-scheduler.js").createService({
  path, DATA_DIR, PYTHON_BIN,
  get NO_AUTO_CRAWL() { return autoCrawlDisabled(); },
  LANTIS_CRAWL_TIMEOUT: services.news.LANTIS_CRAWL_TIMEOUT,
  translateArchivedNews: services.news.translateArchivedNews,
  updateNewsTopics: services.newsTopics.update,
  lantisCrawlFinished: services.news.lantisCrawlFinished,
});
services.updates = require('./public-updates').createUpdates({ catalogStore, animeStore, horseStore,
  editorial, news:services.news, newsTopics:services.newsTopics, active:() => !autoCrawlDisabled() });
let releasedDrainingCaches = false;
let warmupFinished = false;
services.application = require("./server-application.js").createService({
  http, path, ROOT, fs, crypto, loadNewsImage, loadRemoteImage, previewImage, loadLocalPreview, PORT, catalogStore, animeStore, releaseInfo,
  AUTO_CRAWL_DISABLED: NO_AUTO_CRAWL,
  sendJson: services.transport.sendJson,
  handleAccount: services.account.handle,
  handleSubscriptions: require('./server-subscriptions').createHandler({ updates:services.updates,
    horseStore, newsTopics:services.newsTopics, account:services.account, production:accountOptions?.production }),
  characterScript: editorial?.characterScript,
  albumListing: services.catalog.albumListing,
  bindHost: accountOptions?.production ? '127.0.0.1' : undefined,
  handleNewsIndex: services.news.handleNewsIndex,
  handleNewsTopics: services.newsTopics.handle,
  handleHomeSummary: services.catalog.handleHomeSummary,
  handleCatalogApi: services.catalog.handleCatalogApi,
  handleCharacterGallery: services.characterGallery.handle,
  handleNewsDetail: services.news.handleNewsDetail,
  handleLantisNews: services.news.handleLantisNews,
  handleLantisDetail: services.news.handleLantisDetail,
  handleAudioProxy: services.audio.handleAudioProxy,
  handleBattle: services.battle.handle,
  hasBattleSessions: services.battle.hasSessions,
  finishWarmup() {
    // Collect short-lived catalog and response buffers before the two slots
    // share memory. Keep the validated snapshots warm for the first visitor.
    if (warmupFinished || !process.env.UMA_ACTIVE_FILE || !autoCrawlDisabled() ||
        services.battle.hasSessions() || !global.gc) return;
    warmupFinished = true;
    const before = process.memoryUsage.rss();
    global.gc();
    console.log('[server] standby warmup RSS (MiB)', Math.round(before / 1048576),
      Math.round(process.memoryUsage.rss() / 1048576));
  },
  releaseDrainingCaches() {
    // Keep games and replays resident. A rollback can reload these read-only catalogs.
    if (releasedDrainingCaches || !process.env.UMA_ACTIVE_FILE || !autoCrawlDisabled()) return;
    if (catalogStore.loading || animeStore.pending || racingStore.loading) return;
    releasedDrainingCaches = true;
    loadNewsImage.releaseCaches?.();
    loadRemoteImage.releaseCaches?.();
    previewImage.releaseCaches?.();
    services.transport.releaseCaches?.();
    services.news.releaseCaches?.();
    services.newsTopics.releaseCaches();
    catalogStore.snapshot = null;
    animeStore.catalog = null;
    animeStore.responses.clear();
    animeStore.staffByPerson?.clear();
    animeStore.staffByWork?.clear();
    racingStore.snapshot = null;
    horseStore.snapshots.clear();
    global.gc?.();
  },
  initialBattlePageData: services.battle.initialPageData,
  serveBattleAsset: services.battle.staticAsset,
  isInsideRoot: services.static.isInsideRoot,
  MIME: services.static.MIME,
  serveFile: services.static.serveFile,
  requestAcceptsGzip: services.static.requestAcceptsGzip,
  get INDEX_FILE() {
    return services.static.INDEX_FILE;
  },
  reloadLantis: services.news.reloadLantis,
  get NO_AUTO_CRAWL() {
    return autoCrawlDisabled();
  },
  refreshNewsIndex: services.news.refreshNewsIndex,
  runCatalogRefresh: services.scheduler.runCatalogRefresh,
  runNewsSourceRefresh: services.scheduler.runNewsSourceRefresh,
  ensureLantisFresh: services.news.ensureLantisFresh,
});
const monitorCatalog = process.env.UMA_EXTERNAL_CATALOG_SYNC === '1' && !!process.env.UMA_ACTIVE_FILE;
const { UMA_ACCOUNT_MAIL_KEY: key, UMA_ACCOUNT_MAIL_FROM: from } = process.env;
if (!NO_AUTO_CRAWL && (monitorCatalog || (key && from))) {
  services.syncHealth = require('./sync-health.js').createMonitor({
    root: ROOT, port: PORT, active: () => !autoCrawlDisabled(), translation: services.translation,
    readStatus: monitorCatalog ? require('./server-data-sync.js').status : null,
    archiveRequest: services.news.archiveRequest,
    send: key && from ? (message, id) => require('./server-account.js').sendSiteMail(key, from, {
      to: ['alaemiryoung@163.com'], ...message
    }, id) : null,
  });
}
for (const service of Object.values(services)) service.start?.();

let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] received ${signal}, closing services`);
  function finish() {
    for (const service of Object.values(services)) {
      try { service.close?.(); }
      catch (error) { console.error('[server] close failed', error?.code || error?.name); }
    }
    process.exit(0);
  }
  setTimeout(finish, 4000).unref();
  services.application.server.close(finish);
}
process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.once('SIGINT', () => gracefulShutdown('SIGINT'));
