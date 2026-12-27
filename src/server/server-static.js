// static service. Dependencies are explicit live ports.
exports.createService = function (deps) {
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".svg": "image/svg+xml",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
  };

  const COMPRESSIBLE_EXTENSIONS = new Set([
    ".html",
    ".htm",
    ".json",
    ".js",
    ".mjs",
    ".css",
    ".svg",
  ]);
  const racingModule = '/src/web/frontend/views/racing.js';
  const metadataBodies = new Map();

  function requestAcceptsGzip(req) {
    const values = new Map(String(req.headers['accept-encoding'] || '').split(',').map(entry => {
      const [name, ...parameters] = entry.trim().toLowerCase().split(';');
      const quality = parameters.find(value => value.trim().startsWith('q='));
      return [name, quality ? Number(quality.trim().slice(2)) : 1];
    }));
    return (values.has('gzip') ? values.get('gzip') : values.get('*') || 0) > 0;
  }

  function isInsideRoot(filePath) {
    const relativePath = deps.path.relative(deps.ROOT, filePath);
    return (
      relativePath === "" ||
      (relativePath !== ".." &&
        !relativePath.startsWith(".." + deps.path.sep) &&
        !deps.path.isAbsolute(relativePath))
    );
  }

  const INDEX_CANDIDATES = ["index.html", "src/web/index.html"];

  let INDEX_FILE = "index.html";

  function serveFile(filePath, req, res, status = 200) {
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    deps.fs.open(filePath, 'r', (openError, fd) => {
      if (openError) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); res.end("404 Not Found"); return;
      }
      deps.fs.fstat(fd, async (err2, st2) => {
      if (req.aborted || res.destroyed || res.writableEnded) {
        deps.fs.close(fd, () => {});
        return;
      }
      if (err2 || !st2.isFile()) {
        deps.fs.close(fd, () => {});
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("404 Not Found");
        return;
      }
      const ext = deps.path.extname(filePath).toLowerCase();
      const requestUrl = new URL(req.url, "http://x");
      const versioned = /^\/assets\/[a-f0-9]{16}\.(?:js|css|png|jpe?g|webp|avif|gif|svg|ico)$/.test(
        requestUrl.pathname,
      );
      const isHtml = ext === ".html" || ext === ".htm";
      const isMedia = [
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".avif",
        ".svg",
        ".gif",
        ".ico",
      ].includes(ext);
      const cacheControl = isHtml
        ? "no-cache"
        : requestUrl.pathname.startsWith("/data/") && ext !== ".js"
          ? "public, max-age=3600, stale-while-revalidate=86400"
          : versioned
            ? "public, max-age=31536000, immutable"
          : isMedia
            ? (/^[a-f0-9]{40}$/.test(requestUrl.searchParams.get('v') || '') ? "public, max-age=2592000" : "no-cache")
              : "no-cache";
      const shouldCompress = st2.size >= 1024 && COMPRESSIBLE_EXTENSIONS.has(ext) && requestAcceptsGzip(req);
      const headers = {
        "ETag": '"' + st2.size.toString(16) + '-' + st2.mtimeMs.toString(16) + (shouldCompress ? '-gzip"' : '"'),
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": cacheControl,
        "Last-Modified": st2.mtime.toUTCString(),
        "Vary": "Accept-Encoding",
      };
      if (isHtml && /^\/zh-Hans\/database\/(?:racing|awards|race-series|races|racing-people|jockeys|trainers|farms|clubs|racecourses|horses\/[^/]+)(?:\/|$)/.test(requestUrl.pathname)) {
        headers.Link = '<' + (deps.releaseAssets?.[racingModule] || racingModule) + '>; rel=modulepreload';
        if (req.method === 'GET' && requestUrl.searchParams.has('q') && requestUrl.search.length < 1500 &&
            /^\/zh-Hans\/database\/(?:race-series|races)\/?$/.test(requestUrl.pathname)) {
          const {routeRequest} = await import('../web/frontend/requests.js');
          const first = routeRequest(requestUrl.pathname + requestUrl.search);
          if (first && new URL(first.path, 'https://uma.invalid').searchParams.has('year')) {
            headers.Link += ', <' + first.path + '>; rel=preload; as=fetch; crossorigin=anonymous';
          }
        }
      }
      const isRacingAtom = isHtml && deps.racingStore &&
        /^\/zh-Hans\/database\/(?:race-series|races|racing-people|farms|clubs|racecourses|horses|jockeys|trainers)\/[^/]+\/?$/.test(requestUrl.pathname);
      let metadata;
      try {
        metadata = isRacingAtom ? await deps.racingStore.metadata(req.url) : null;
        if (isRacingAtom && !metadata) status = 404;
      } catch (error) {
        deps.fs.close(fd, () => {});
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Page unavailable');
        return;
      }
      if(metadata) {
        try {
          const variant = require('node:crypto').createHash('sha256').update(JSON.stringify(metadata)).digest('hex').slice(0,24);
          headers.ETag = 'W/' + headers.ETag.slice(0,-1) + '-' + variant + '"';
          delete headers['Last-Modified'];
          const validators = String(req.headers['if-none-match'] || '').split(',').map(value => value.trim().replace(/^W\//,''));
          if (validators.includes('*') || validators.includes(headers.ETag.slice(2))) {
            res.writeHead(304, headers); res.end(); return;
          }
          const key = filePath + ':' + headers.ETag;
          let representation = metadataBodies.get(key);
          metadataBodies.delete(key);
          if (!representation) {
            representation = metadataBody(fd, metadata, shouldCompress).catch(error => {
              if (metadataBodies.get(key) === representation) metadataBodies.delete(key);
              throw error;
            });
          }
          metadataBodies.set(key, representation);
          if (metadataBodies.size > 64) metadataBodies.delete(metadataBodies.keys().next().value);
          const body = await representation;
          if (shouldCompress) headers['Content-Encoding'] = 'gzip';
          headers['Content-Length']=body.length;
          res.writeHead(200,headers);res.end(req.method==='HEAD'?undefined:body);return;
        } catch(error) {
          res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'});res.end('Page unavailable');return;
        } finally { deps.fs.close(fd, () => {}); }
      }
      const ifModifiedSince = Date.parse(
        req.headers["if-modified-since"] || "",
      );
      if (status === 200 && (
        req.headers['if-none-match']
          ? req.headers['if-none-match'].split(',').map(value => value.trim().replace(/^W\//, '')).some(value => value === '*' || value === headers.ETag)
          : !isNaN(ifModifiedSince) && Math.floor(st2.mtimeMs / 1000) * 1000 <= ifModifiedSince
      )) {
        deps.fs.close(fd, () => {});
        res.writeHead(304, headers);
        res.end();
        return;
      }
      if (shouldCompress) {
        headers["Content-Encoding"] = "gzip";
        headers.Vary = "Accept-Encoding";
      } else {
        headers["Content-Length"] = st2.size;
      }
      res.writeHead(status, headers);
      if (req.method === "HEAD") {
        deps.fs.close(fd, () => {});
        res.end();
        return;
      }
      const input = deps.fs.createReadStream(null, { fd, autoClose: true });
      const streams = shouldCompress
        ? [input, deps.zlib.createGzip(), res]
        : [input, res];
      deps.pipeline(...streams, (error) => {
        if (error && !res.destroyed) res.destroy(error);
      });
      });
    });
  }
  async function metadataBody(fd, metadata, gzip) {
    const escape = value => String(value || '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
    let content = await new Promise((resolve, reject) =>
      deps.fs.readFile(fd, 'utf8', (error, html) => error ? reject(error) : resolve(html)));
    content = content.replace(/<title>[\s\S]*?<\/title>/i, () => '<title>' + escape(metadata.title) + '</title>');
    const replacedKeys = new Set(['description', 'og:title', 'og:description', 'og:url', 'og:type', 'og:image']);
    content = content.replace(/<meta\b[^>]*>/gi, tag => {
      const attribute = tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i);
      return attribute && replacedKeys.has(attribute[1].toLowerCase()) ? '' : tag;
    });
    const tags = [
      ['name', 'description', metadata.description], ['property', 'og:title', metadata.title],
      ['property', 'og:description', metadata.description], ['property', 'og:url', metadata.url],
      ['property', 'og:type', 'article'],
    ];
    if (metadata.image) tags.push(['property', 'og:image', new URL(metadata.image, metadata.url).href]);
    const markup = tags.map(([attribute, key, value]) =>
      '<meta ' + attribute + '="' + key + '" content="' + escape(value) + '">').join('\n');
    content = content.replace('</head>', () => markup + '\n</head>');
    const body = Buffer.from(content);
    return gzip
      ? new Promise((resolve, reject) => deps.zlib.gzip(body, (error, result) => error ? reject(error) : resolve(result)))
      : body;
  }
  function start() {
    try {
      INDEX_FILE =
        INDEX_CANDIDATES.find((f) =>
          deps.fs.existsSync(deps.path.join(deps.ROOT, f)),
        ) || "index.html";
    } catch (e) {
      /* keep default */
    }
  }
  return {
    start,
    requestAcceptsGzip,
    isInsideRoot,
    MIME,
    serveFile,
    get INDEX_FILE() {
      return INDEX_FILE;
    },
    set INDEX_FILE(value) {
      INDEX_FILE = value;
    },
  };
};
