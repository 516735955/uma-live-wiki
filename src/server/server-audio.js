const { LEVELS, neteaseCdn } = require('./netease-audio.js');

// audio service. Dependencies are explicit live ports.
exports.createService = function (deps) {
  const AUDIO_UA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1";

  const METING_HOSTS = new Set([
    "api.injahow.cn",
    "met.liiiu.cn",
    "api.baka.plus",
    "meting.mikus.ink",
  ]);

  function isAllowedAudioUrl(value) {
    let u;
    try {
      u = new URL(value);
    } catch (e) {
      return false;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    if (u.port && u.port !== "80" && u.port !== "443") return false;
    const host = u.hostname.toLowerCase().replace(/\.$/, "");
    return (
      METING_HOSTS.has(host) ||
      host === "music.163.com" ||
      host === "music.126.net" ||
      host.endsWith(".music.126.net")
    );
  }

  function metingCandidates(target) {
    let u;
    try {
      u = new URL(target);
    } catch (e) {
      return [target];
    }
    const q = u.searchParams;
    const server = q.get("server") || "netease";
    const type = q.get("type") || "url";
    const id = q.get("id");
    if (!id) return [target];
    const mirrorTpl = [
      { host: "api.injahow.cn", path: "/meting/" },
      { host: "met.liiiu.cn", path: "/meting/api" },
      { host: "api.baka.plus", path: "/meting/" },
      { host: "meting.mikus.ink", path: "/api" },
    ];
    const seen = [];
    const out = [];
    [target].forEach(function (t) {
      seen.push(t);
      out.push(t);
    });
    mirrorTpl.forEach(function (m) {
      const cand =
        "https://" +
        m.host +
        m.path +
        "?server=" +
        encodeURIComponent(server) +
        "&type=" +
        encodeURIComponent(type) +
        "&id=" +
        encodeURIComponent(id);
      if (seen.indexOf(cand) === -1) {
        seen.push(cand);
        out.push(cand);
      }
    });
    return out;
  }

  function audioFetchOnce(url, headers, cb, hops, onRequest) {
    hops = hops || 0;
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      cb(new Error("bad url"));
      return null;
    }
    if (!isAllowedAudioUrl(u.href) || (headers.Cookie && (!neteaseCdn(u.href) || u.protocol !== 'https:'))) {
      cb(new Error("audio host not allowed"));
      return null;
    }
    const mod = u.protocol === "http:" ? deps.http : deps.https;
    let called = false;
    const done = (err, r, pref) => {
      if (called) return;
      called = true;
      cb(err, r, pref);
    };
    const pref = mod.get(u, { headers: headers, family: 4 }, (r) => {
      // Meting mirrors answer type=url with a 302 to the real CDN audio; follow it.
      if (
        hops < 5 &&
        r.statusCode >= 300 &&
        r.statusCode < 400 &&
        r.headers.location
      ) {
        r.resume();
        try {
          const next = new URL(r.headers.location, u).href;
          audioFetchOnce(next, headers, done, hops + 1, onRequest);
        } catch (error) { done(error, null, pref); }
        return;
      }
      done(null, r, pref);
    });
    if (onRequest) onRequest(pref);
    pref.on("error", (e) => done(e, null, pref));
    pref.setTimeout(5000, function () {
      try {
        pref.destroy(new Error("timeout"));
      } catch (e) {}
    });
    return pref;
  }

  async function handleAudioProxy(req, res, params, options = {}) {
    let target = params.get("url");
    let selected = null;
    let retrySource;
    if (params.has('track')) {
      const id = params.get('track');
      const quality = params.get('quality') || 'auto';
      const info = params.get('info') === '1';
      if (!/^\d{1,16}$/.test(id) || !['auto', ...LEVELS].includes(quality)) {
        res.writeHead(400);
        return res.end('invalid recording or quality');
      }
      let track;
      try { track = await deps.catalogAudioTrack(id); }
      catch { res.writeHead(503); return res.end('recording catalog unavailable'); }
      if (res.destroyed) return;
      if (!track) {
        res.writeHead(404);
        return res.end('recording not in catalog');
      }
      const expectedDuration = track.duration || (options.playToEnd ? Math.round(options.durationSec * 1000) || 0 : 0);
      selected = await deps.neteaseAudio.lookup(id, quality, expectedDuration, info, info && params.get('levels') === '1').catch(() => null);
      if (selected && !info) {
        retrySource = async () => {
          deps.neteaseAudio.failed?.(selected);
          // Byte positions from different encodings cannot be spliced. A seek
          // after an upstream failure must reload at the player's media time.
          if (req.headers.range && !/^bytes=0-/.test(req.headers.range)) return null;
          const replacement = await deps.neteaseAudio.lookup(id, quality, expectedDuration, false, false);
          return replacement?.status === 'full' && replacement.url !== selected.url ? replacement : null;
        };
      }
      if (res.destroyed) return;
      if (options.playToEnd && selected?.status === 'preview') {
        res.writeHead(404, { 'Cache-Control': 'private, no-store' });
        return res.end('recording unavailable');
      }
      const fallback = ['auto', 'exhigh'].includes(quality) && isAllowedAudioUrl(track.url) ? track.url : '';
      if (info) {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify(selected ? {
          actual: selected.actual, status: selected.status, duration: selected.duration, levels: selected.levels,
          source: selected.program ? 'radio' : 'album', hasAlternative: !!selected.hasAlternative
        } : { actual: '', status: fallback ? 'unknown' : 'unavailable', duration: 0, levels: [] }));
      }
      target = selected?.url || fallback;
      if (!target) {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        return res.end('recording unavailable');
      }
    }
    if (!target || !isAllowedAudioUrl(target)) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("bad audio url");
      return;
    }
    const candidates = selected ? [target] : metingCandidates(target);
    let idx = 0;
    let trySlice = options.trySlice;
    let activeUpstream = null;
    let activeResponse = null;
    let clientClosed = false;
    const deadline = setTimeout(() => {
      clientClosed = true;
      if (activeUpstream) activeUpstream.destroy(new Error('audio deadline'));
      if (!res.headersSent) { res.writeHead(504); res.end('audio source timed out'); }
      else res.destroy();
    }, 18000);

    async function tryNext() {
      if (clientClosed) return;
      if (idx >= candidates.length && retrySource) {
        const retry = retrySource;
        retrySource = null;
        const replacement = await retry().catch(() => null);
        if (clientClosed) return;
        if (replacement) {
          selected = replacement;
          candidates.push(replacement.url);
        }
      }
      if (idx >= candidates.length) {
        clearTimeout(deadline);
        try {
          res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("audio proxy failed");
        } catch (e) {}
        return;
      }
      const url = candidates[idx++];
      const headers = {
        "User-Agent": AUDIO_UA,
        Referer: "https://music.163.com/",
      };
      if (selected?.cookie) headers.Cookie = selected.cookie;
      if (req.headers.range) headers.Range = req.headers.range;
      audioFetchOnce(
        url,
        headers,
        async (err, r, pref) => {
          if (clientClosed) {
            try {
              if (pref) pref.destroy();
            } catch (e) {}
            return;
          }
          if (err || !r) {
            try {
              if (pref) pref.destroy();
            } catch (e) {}
            tryNext();
            return;
          }
          const ct = String(r.headers["content-type"] || "");
          if (options.playToEnd && req.headers.range && r.statusCode === 416 && r.headers["content-range"]) {
            clearTimeout(deadline);
            r.resume();
            res.writeHead(416, { 'Cache-Control': 'private, no-store', 'Content-Range': r.headers['content-range'],
              'Accept-Ranges': r.headers['accept-ranges'] || 'bytes' });
            return res.end();
          }
          const isAudio = /audio\//i.test(ct) || /octet-stream/i.test(ct);
          const bad =
            ![200, 206].includes(r.statusCode) || !isAudio;
          const invalidRange =
            r.statusCode === 206 && !r.headers["content-range"];
          if (bad || invalidRange) {
            r.resume(); // drain
            try {
              if (pref) pref.destroy();
            } catch (e) {}
            tryNext();
            return;
          }
          if (trySlice) {
            const attempt = trySlice({ stream: r });
            if (attempt) {
              activeResponse = r;
              pref.setTimeout(20000);
              const bytes = await attempt;
              if (clientClosed) return;
              activeResponse = null;
              pref.destroy();
              if (bytes) {
                clearTimeout(deadline);
                return options.sliced(bytes);
              }
              // The slicer consumed the upstream. Reopen the same recording for the original response.
              trySlice = null;
              idx--;
              return tryNext();
            }
          }
          const h = {
            ...(options.privateStream ? { "Cross-Origin-Resource-Policy": "same-origin" } : { "Access-Control-Allow-Origin": "*" }),
            "Cache-Control": selected || options.privateStream ? "private, no-store" : "private, max-age=3600",
          };
          if (r.headers["content-type"])
            h["Content-Type"] = options.privateStream ? ct.split(';', 1)[0] : r.headers["content-type"];
          else h["Content-Type"] = "application/octet-stream";
          if (r.headers["accept-ranges"] || !options.playToEnd || r.statusCode === 206)
            h["Accept-Ranges"] = r.headers["accept-ranges"] || "bytes";
          if (r.headers["content-length"])
            h["Content-Length"] = r.headers["content-length"];
          if (r.headers["content-range"])
            h["Content-Range"] = r.headers["content-range"];
          try {
            clearTimeout(deadline);
            pref.setTimeout(20000);
            res.writeHead(r.statusCode || 200, h);
            activeResponse = r;
            if (options.onFirstByte) r.once("data", options.onFirstByte);
            deps.pipeline(r, res, function (streamError) {
              activeResponse = null;
              if (streamError && !clientClosed && !res.writableEnded) {
                if (selected && !res.destroyed) deps.neteaseAudio.failed?.(selected);
                try {
                  res.destroy(streamError);
                } catch (e) {}
              }
            });
          } catch (e) {
            try {
              if (pref) pref.destroy();
            } catch (e2) {}
          }
        },
        0,
        function (pref) {
          activeUpstream = pref;
        },
      );
    }
    res.on("close", () => {
      clearTimeout(deadline);
      clientClosed = true;
      try {
        if (activeResponse) activeResponse.destroy();
      } catch (e) {}
      try {
        if (activeUpstream) activeUpstream.destroy();
      } catch (e) {}
    });
    tryNext();
  }
  return { handleAudioProxy };
};
