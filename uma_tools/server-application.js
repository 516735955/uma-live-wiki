// application service. Dependencies are explicit live ports.
const { albumEntry } = require('./album-entry');
const { gzip } = require('node:zlib');
const { promisify } = require('node:util');
const gzipHtml = promisify(gzip);
exports.createService = function (deps) {
  let server;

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
      if (/(?:^|\/)(?:\.[^/]+|baidu\.conf\.json)(?:\/|$)/i.test(urlPath) ||
          /^\/data\/(?:auto_update|horses_cache|news_image_cache)(?:\/|$)/i.test(urlPath) ||
          /\.(?:sqlite3?|db)(?:-wal|-shm)?$/i.test(urlPath)) {
        res.writeHead(404, { "Cache-Control": "no-store" });
        res.end("Not Found");
        return;
      }

      if (req.method === "GET" && urlPath === "/api/release")
        return deps.sendJson(
          res,
          200,
          { commit: deps.releaseInfo.commit },
          { cacheControl: "no-store" },
        );
      if (req.method === "GET" && urlPath === "/api/news-index")
        return deps.handleNewsIndex(res, params);
      if (req.method === "GET" && urlPath === "/api/home-summary")
        return deps.handleHomeSummary(res);
      if (["GET", "HEAD"].includes(req.method) && urlPath.startsWith("/api/catalog/"))
        return deps.handleCatalogApi(req, res, urlPath, params);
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
          if (urlPath === '/api/image' && !params.has('url')) return deps.loadLocalPreview(params.get('path'), params.has('w') ? params.get('w') : undefined, { signal: controller.signal });
          original = await (urlPath === '/api/image' ? deps.loadRemoteImage : deps.loadNewsImage)(params.get('url'), { deferBytes: params.has('w'), signal: controller.signal });
          if (!params.has('w')) return original;
          const identity = original.identity || deps.crypto.createHash('sha256').update(original.bytes).digest('hex');
          return deps.previewImage(identity, params.get('w'), original.read || (() => original.bytes), { signal: controller.signal, invalidate: original.invalidate });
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
      if (urlPath.startsWith("/api/"))
        return deps.sendJson(res, 404, { error: "unknown api endpoint" });

      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' });
        return res.end();
      }

      if (urlPath === "/") {
        res.writeHead(302, {
          Location: "/zh-Hans/",
          "Cache-Control": "no-cache",
        });
        res.end();
        return;
      }
      if (urlPath === "/zh-Hans") {
        res.writeHead(301, {
          Location: "/zh-Hans/",
          "Cache-Control": "no-cache",
        });
        res.end();
        return;
      }
      if (req.method === 'GET' && urlPath === '/zh-Hans/music/albums' && !urlObj.search && typeof deps.catalogStore?.albums === 'function') {
        return (async () => {
          const index = deps.path.join(deps.ROOT, deps.INDEX_FILE);
          try {
            const template = await deps.fs.promises.readFile(index, 'utf8');
            const html = await albumEntry(template, deps.catalogStore);
            const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
            const body = deps.requestAcceptsGzip?.(req) ? await gzipHtml(html) : html;
            if (Buffer.isBuffer(body)) headers['Content-Encoding'] = 'gzip';
            res.writeHead(200, headers);
            res.end(body);
          } catch (error) {
            if (!res.headersSent && !res.destroyed) deps.serveFile(index, req, res);
            else res.destroy(error);
          }
        })();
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
            filePath = deps.path.join(deps.ROOT, deps.INDEX_FILE);
            return deps.serveFile(filePath, req, res);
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
    server.listen(deps.PORT, () => {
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
      setTimeout(() => deps.runCatalogRefresh("startup"), 60 * 1000);
      setTimeout(() => deps.ensureLantisFresh(), 5 * 1000);
      // The persistent runner selects daily jobs and retries only failed sources.
      setInterval(() => deps.runCatalogRefresh("scheduled"), 60 * 60 * 1000);
      // 定时自愈：访客触发之外每 30 分钟主动刷一次新闻/CD相关，挂死/失败也能自行恢复
      setInterval(
        () => {
          if (deps.NO_AUTO_CRAWL) return;
          deps.ensureLantisFresh();
          deps.refreshNewsIndex().catch((error) => {
            console.error(
              "[news] scheduled refresh failed:",
              (error && error.message) || error,
            );
          });
        },
        30 * 60 * 1000,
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
