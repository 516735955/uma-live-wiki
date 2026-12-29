// application service. Dependencies are explicit live ports.
const { albumEntry } = require('./album-entry.js');
const { gzip } = require('node:zlib');
const { promisify } = require('node:util');
const routes = require('../shared/route-utils.js');
const dataSync = require('./server-data-sync.js');
const { legacyUrl } = require('../../deploy/release/layout');
const gzipHtml = promisify(gzip);
exports.createService = function (deps) {
  let server;
  let albumPage;

  async function serveAlbumPage(req, res) {
    const index = deps.path.join(deps.ROOT, deps.INDEX_FILE);
    try {
      const params = new URLSearchParams({ page: '1', page_size: '30', sort: 'newest' });
      const [stat, { data, revision: editorialRevision }] = await Promise.all([
        deps.fs.promises.stat(index),
        deps.albumListing ? deps.albumListing(params) : deps.catalogStore.albums(params).then(data => ({ data, revision: '' })),
      ]);
      const revision = stat.mtimeMs + ':' + stat.size + ':' + data.build_id + ':' + editorialRevision;
      if (albumPage?.revision !== revision) {
        const body = deps.fs.promises.readFile(index, 'utf8').then(html => Buffer.from(albumEntry(html, data)));
        albumPage = { revision, body, gzip: undefined };
        const current = albumPage;
        body.catch(() => { if (albumPage === current) albumPage = undefined; });
      }
      const current = albumPage;
      const compressed = !!deps.requestAcceptsGzip?.(req);
      const tag = deps.crypto.createHash('sha256').update(revision).digest('hex').slice(0, 20);
      const etag = '"' + tag + (compressed ? '-gzip' : '') + '"';
      const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding', ETag: etag };
      if (String(req.headers['if-none-match'] || '').split(',').some(value => ['*', etag].includes(value.trim().replace(/^W\//, '')))) {
        res.writeHead(304, headers);
        return res.end();
      }
      const body = compressed ? await (current.gzip ||= current.body.then(gzipHtml)) : await current.body;
      if (res.destroyed) return;
      headers['Content-Length'] = body.length;
      if (compressed) headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) return deps.serveFile(index, req, res);
      if (!res.destroyed) res.destroy(error);
    }
  }

  async function serveBattlePage(req, res, identify = false) {
    const index = deps.path.join(deps.ROOT, 'src/battle/client/index.html');
    let html;
    try {
      html = await deps.fs.promises.readFile(index, 'utf8');
      if (identify) {
        html = html.replaceAll('托雷纳听音挑战', '托雷纳识马挑战')
          .replace('<html lang="zh-Hans" data-theme="light">', '<html lang="zh-Hans" data-theme="light" class="is-identify">')
          .replaceAll(' media="not all" data-identify-style', '')
          .replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="/src/battle/client/identify-mark.svg" type="image/svg+xml">')
          .replace(/<link rel="apple-touch-icon"[^>]*>/, '<link rel="apple-touch-icon" sizes="any" href="/src/battle/client/identify-mark.svg">')
          .replace('/src/battle/client/manifest.webmanifest', '/src/battle/client/identify.webmanifest')
          .replace('content="#f3f5fa"', 'content="#f6f9f6"')
          .replace('class="beat-symbol"', 'class="identify-symbol"');
      } else {
        html = html.replace(/<link [^>]*data-identify-style>/g, '');
      }
      let entry = null;
      try { entry = await deps.initialBattlePageData?.(req) || null; } catch (_) { entry = null; }
      // The payload is intentionally before the loader script: it starts the
      // preferred model fetch in parallel with BattleApiClient.bootstrap().
      // Escape characters which could terminate the inert JSON element.
      const serialized = JSON.stringify(entry).replace(/[<\u2028\u2029]/g, ch =>
        ({ '<': '\\u003c', '\u2028': '\\u2028', '\u2029': '\\u2029' }[ch]));
      html = html.replace('<script id="uma-battle-entry" type="application/json">null</script>',
        '<script id="uma-battle-entry" type="application/json">' + serialized + '</script>');
      const body = Buffer.from(html);
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Vary': 'Cookie, Accept-Encoding',
        'Content-Length': body.length,
      };
      if (res.destroyed) return;
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : body);
    } catch (_) {
      if (!res.headersSent && !res.destroyed) return deps.serveFile(index, req, res);
      if (!res.destroyed) res.destroy();
    }
  }

  function start() {
    server = deps.http.createServer((req, res) => {
      Promise.resolve().then(() => {
      let urlObj;
      let urlPath;
      try {
        urlObj = new URL(req.url, "http://x");
        urlPath = decodeURIComponent(urlObj.pathname || "/");
        if (urlPath.indexOf("\0") !== -1) throw new Error("null byte in path");
      } catch (e) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("400 Bad Request");
        return;
      }
      const params = urlObj.searchParams;
      if (req.method === 'GET' || req.method === 'HEAD') {
        const target = legacyUrl(urlPath);
        if (target) {
          res.writeHead(302, {Location: encodeURI(target) + urlObj.search, 'Cache-Control':'no-cache'});
          res.end();
          return;
        }
        if (urlPath === '/api/image' && params.has('path')) {
          const canonical = legacyUrl(params.get('path'));
          if (canonical) params.set('path', canonical);
        }
      }
      if (/(?:^|\/)(?:\.[^/]+|baidu\.conf\.json)(?:\/|$)/i.test(urlPath) ||
          /^\/(?:data\/sources\/battle|android|deploy|pipelines|tests|src\/(?:server|battle\/server|shared\/tool-data))(?:\/|$)/i.test(urlPath) ||
          /^\/data\/(?:auto_update|horses_cache|news_image_cache|battle|battle_assets|sources\/battle)(?:\/|$)/i.test(urlPath) ||
          /\.(?:sqlite3?|db)(?:-wal|-shm)?$/i.test(urlPath)) {
        res.writeHead(404, { "Cache-Control": "no-store" });
        res.end("Not Found");
        return;
      }

      if (deps.handleSubscriptions && /^\/(?:api\/v1(?:\/|$)|feeds\/|calendar\/|rss\.xml$|zh-Hans\/developers\/?$)/.test(urlPath))
        return deps.handleSubscriptions(req,res,urlPath,params);
      if (urlPath === '/api/video-notification' && process.env.UMA_EXTERNAL_CATALOG_SYNC === '1')
        return dataSync.notify(deps.ROOT, req, res, params);
      if (req.method === "GET" && urlPath === "/api/release" &&
          (params.get('drain') === '1' || params.get('warmup') === 'done') &&
          ['127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && req.headers.host === '127.0.0.1:' + deps.PORT &&
          !req.headers['x-forwarded-proto'] && deps.hasBattleSessions) {
        if (params.get('warmup') === 'done') {
          deps.finishWarmup?.();
          return deps.sendJson(res, 200, { commit: deps.releaseInfo.commit }, { cacheControl: 'no-store' });
        }
        // The probe itself is the only connection allowed on an idle instance.
        return server.getConnections((err, count) => {
          const idle = !err && count === 1;
          const canRetire = idle && !deps.hasBattleSessions();
          if (idle && !canRetire) deps.releaseDrainingCaches?.();
          deps.sendJson(res, 200, { commit: deps.releaseInfo.commit, canRetire }, { cacheControl: 'no-store' });
        });
      }
      if (req.method === "GET" && urlPath === "/api/release")
        return params.get('data') === '1' ? Promise.allSettled([
          deps.catalogStore.get(),
          deps.animeStore.load().then(snapshot => snapshot.build_id),
          dataSync.status(deps.ROOT)
        ]).then(([catalog, anime, data]) => deps.sendJson(res, 200, {
          commit: deps.releaseInfo.commit,
          data_sync: data.status === 'fulfilled' ? data.value : null,
          catalog_build_id: catalog.status === 'fulfilled' ? catalog.value.buildId : null,
          catalog_storage: catalog.status === 'fulfilled' ? catalog.value.storage_source : null,
          anime_build_id: anime.status === 'fulfilled' ? anime.value : null
        }, { cacheControl: 'no-store' })) : deps.sendJson(
          res,
          200,
          { commit: deps.releaseInfo.commit },
          { cacheControl: "no-store" },
        );
      if (deps.handleAccount && urlPath.startsWith('/api/account/'))
        return deps.handleAccount(req, res, urlPath, params);
      if (req.method === "GET" && urlPath === "/api/news-index")
        return deps.handleNewsIndex(res, params);
      if (req.method === "GET" && urlPath === "/api/home-summary")
        return deps.handleHomeSummary(res);
      if (["GET", "HEAD"].includes(req.method) && urlPath.startsWith("/api/catalog/"))
        return deps.handleCatalogApi(req, res, urlPath, params);
      if (req.method === 'GET' && (urlPath === '/api/character-gallery' || urlPath === '/api/character-gallery/image'))
        return deps.handleCharacterGallery(req, res, params, deps.sendJson);
      if (req.method === "GET" && urlPath === "/api/news-detail")
        return deps.handleNewsDetail(req, res, params);
      if (req.method === "GET" && urlPath === "/api/news-topics")
        return deps.handleNewsTopics(res, params);
      if (req.method === "GET" && ["/api/news-image", "/api/image"].includes(urlPath)) {
        const controller = new AbortController();
        const cancel = () => { if (!res.writableEnded) controller.abort(); };
        res.once('close', cancel);
        let original;
        (async () => {
          if (urlPath === '/api/image' && !params.has('url')) return deps.loadLocalPreview(params.get('path'), params.has('w') ? params.get('w') : undefined, { signal: controller.signal, ifNoneMatch: req.headers['if-none-match'] });
          original = await (urlPath === '/api/image' ? deps.loadRemoteImage : deps.loadNewsImage)(params.get('url'), { deferBytes: params.has('w'), signal: controller.signal });
          if (!params.has('w')) return original;
          const identity = original.identity || deps.crypto.createHash('sha256').update(original.bytes).digest('hex');
          return deps.previewImage(identity, params.get('w'), original.read || (() => original.bytes), { signal: controller.signal, invalidate: original.invalidate, ifNoneMatch: req.headers['if-none-match'] });
        })()
          .then(({ bytes, extension, etag }) => {
            const imagePath = params.get('path');
            const version = imagePath && new URL(imagePath, 'http://local').searchParams.get('v');
            const cacheControl = /^[a-f0-9]{40}$/.test(version || '')
              ? 'public, max-age=3600' : 'public, max-age=0, must-revalidate';
            if (res.destroyed || res.writableEnded) return;
            if (etag && req.headers['if-none-match'] === etag) {
              res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
              return res.end();
            }
            res.writeHead(200, {
              "Content-Type": deps.MIME[extension],
              "Content-Length": bytes.length,
              "Cache-Control": cacheControl,
              ...(etag ? { ETag: etag } : {}),
            });
            res.end(bytes);
          })
          .catch((error) =>
            deps.sendJson(
              res,
              /unsupported|invalid preview/.test(error.message) ? 400 : error.code === 'ENOENT' ? 404 : 502,
              { error: error.message },
            ),
          ).finally(async () => {
            res.removeListener('close', cancel);
            if (original?.dispose) await original.dispose().catch(() => {});
          });
        return;
      }
      if (req.method === "GET" && urlPath === "/api/lantis-news")
        return deps.handleLantisNews(res);
      if (req.method === "GET" && urlPath === "/api/lantis-detail")
        return deps.handleLantisDetail(req, res, params);
      if (req.method === "GET" && urlPath === "/api/audio")
        return deps.handleAudioProxy(req, res, params);
      if (urlPath.startsWith("/api/battle/") && deps.handleBattle)
        return deps.handleBattle(req, res, urlPath, params);
      if (urlPath.startsWith("/api/"))
        return deps.sendJson(res, 404, { error: "unknown api endpoint" });

      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end();
      }
      if (deps.characterScript && (/^\/data\/character_(?:index|detail)_data\.js$/.test(urlPath) ||
          /^\/data\/sources\/characters\/character-(?:index|detail)-data\.js$/.test(urlPath))) {
        const characterFile = urlPath.includes('/sources/characters/')
          ? 'sources/characters/' + deps.path.basename(urlPath)
          : deps.path.basename(urlPath);
        return deps.characterScript(characterFile).then(body => {
          if (body === null) return deps.serveFile(deps.path.join(deps.ROOT, urlPath), req, res);
          res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff', 'Content-Length': Buffer.byteLength(body),
          });
          res.end(req.method === 'HEAD' ? undefined : body);
        });
      }
      if (urlPath.startsWith("/assets/battle/") && deps.serveBattleAsset)
        return deps.serveBattleAsset(req, res, urlPath);
      if (/^\/zh-Hans\/games\/identify\/?$/.test(urlPath))
        return serveBattlePage(req, res, true);
      if (/^\/zh-Hans\/games\/preview\/?$/.test(urlPath))
        return deps.serveFile(deps.path.join(deps.ROOT, 'src/battle/client/preview.html'), req, res);
      if (/^\/zh-Hans\/games\/(cup|grid|diner|coach|poster)\/?$/.test(urlPath))
        return deps.serveFile(deps.path.join(deps.ROOT, 'src/battle/client/club.html'), req, res);
      if (routes.isBattlePath(urlPath))
        return serveBattlePage(req, res);
      if (urlPath === '/data/pinyin_dict.js')
        return deps.serveFile(deps.path.join(deps.ROOT, 'src/web/search-pronunciations-ui.js'), req, res);

      if (urlPath === "/" || urlPath === "/zh-Hans") {
        res.writeHead(urlPath === "/" ? 302 : 301, {
          Location: "/zh-Hans/" + urlObj.search,
          "Cache-Control": "no-cache",
        });
        res.end();
        return;
      }
      const songPage = /^\/zh-Hans\/music\/songs\/([^/]+)(?:\/|$)/.exec(urlPath);
      if (songPage && routes.isPagePath(urlPath) && deps.catalogStore?.song) {
        return deps.catalogStore.song(songPage[1]).then(song => deps.serveFile(
          deps.path.join(deps.ROOT, deps.INDEX_FILE), req, res, song ? 200 : 404));
      }
      if (urlPath.replace(/\/+$/, '') === routes.albums() &&
          [...params].every(([key, value]) => (key === 'sort' && value === 'newest') || (key === 'page' && value === '1')) &&
          typeof deps.catalogStore?.albums === 'function') {
        return serveAlbumPage(req, res);
      }
      let filePath = deps.path.normalize(deps.path.join(deps.ROOT, urlPath));
      if (!deps.isInsideRoot(filePath)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      deps.fs.stat(filePath, (err, st) => {
        if (err || !st.isFile()) {
          // Localized client routes may contain dots in entity names and IDs.
          // Serve the SPA for that namespace, including direct opens and refreshes.
          if (urlPath.startsWith("/zh-Hans/") || !deps.path.extname(urlPath)) {
            return deps.serveFile(deps.path.join(deps.ROOT, deps.INDEX_FILE), req, res, routes.isPagePath(urlPath) ? 200 : 404);
          }
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("404 Not Found: " + urlPath);
          return;
        }
        deps.serveFile(filePath, req, res);
      });
      }).catch(error => {
        console.error('[request]', error.message);
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) return res.destroy();
        deps.sendJson(res, 503, { error: 'request temporarily unavailable' });
      });
    });
    server.listen(deps.PORT, deps.bindHost, () => {
      console.log(
        "Serving " + deps.ROOT + "  ->  http://localhost:" + deps.PORT + "/",
      );
      console.log(
        "News proxy ready: /api/news-index  /api/news-detail?id=xxx  /api/lantis-news  /api/audio?url=...",
      );
      deps.reloadLantis();
      if (deps.AUTO_CRAWL_DISABLED ?? deps.NO_AUTO_CRAWL) {
        console.log("Automatic data refresh disabled (--no-crawl).");
        return;
      }
      const refreshNews = () => {
        if (deps.NO_AUTO_CRAWL) return;
        deps.refreshNewsIndex().catch((error) => {
          console.error(
            "[news] startup refresh failed:",
            (error && error.message) || error,
          );
        });
      };
      refreshNews();
      // The active-release check runs on every tick, including after a slot switch.
      setTimeout(() => deps.runCatalogRefresh("recent"), 15 * 1000);
      setInterval(() => deps.runCatalogRefresh("recent"), 60 * 1000);
      setTimeout(() => deps.ensureLantisFresh(), 5 * 1000);
      if (deps.runNewsSourceRefresh) {
        setTimeout(deps.runNewsSourceRefresh, 10000);
        setInterval(deps.runNewsSourceRefresh, 15 * 60 * 1000);
      }
      setTimeout(() => deps.runCatalogRefresh("startup"), 60 * 1000);
      setInterval(() => deps.runCatalogRefresh("scheduled"), 30 * 60 * 1000);
      let newsTicks = 0;
      setInterval(
        () => {
          if (deps.NO_AUTO_CRAWL) return;
          deps.ensureLantisFresh();
          deps.refreshNewsIndex({ recent: ++newsTicks % 6 !== 0 }).catch((error) => {
            console.error(
              "[news] scheduled refresh failed:",
              (error && error.message) || error,
            );
          });
        },
        5 * 60 * 1000,
      );
    });
  }
  return {
    start,
    get server() {
      return server;
    },
  };
};
