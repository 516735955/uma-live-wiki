// translation service. Dependencies are explicit live ports.
exports.createService = function (deps) {
  const TRANS_CACHE_FILE = deps.path.join(
    deps.ROOT,
    "data",
    "auto_update",
    "trans_cache.json",
  );

  function loadBaiduCreds() {
    const fromEnv = {
      appid: process.env.BAIDU_APPID || "",
      secret: process.env.BAIDU_SECRET || "",
    };
    if (fromEnv.appid && fromEnv.secret) return fromEnv;
    try {
      const f = JSON.parse(
        deps.fs.readFileSync(
          deps.path.join(__dirname, "baidu.conf.json"),
          "utf8",
        ),
      );
      return { appid: f.appid || "", secret: f.secret || "" };
    } catch (e) {
      return { appid: "", secret: "" };
    }
  }

  const _baiduCreds = loadBaiduCreds();

  const BAIDU_APPID = _baiduCreds.appid;

  const BAIDU_SECRET = _baiduCreds.secret;
  const statusFile = deps.path.join(deps.DATA_DIR, 'auto_update', 'translation_status.json');
  let blockedUntil = 0;
  let blockedCode = '';
  const probeInterval = 6 * 60 * 60 * 1000;
  let probing = false;

  function persistPause(status) {
    const temp = statusFile + '.' + process.pid + '.tmp';
    deps.fs.mkdirSync(deps.path.dirname(statusFile), { recursive: true });
    deps.fs.writeFileSync(temp, JSON.stringify(status), { mode: 0o600 });
    deps.fs.renameSync(temp, statusFile);
  }

  function refreshTranslationStatus() {
    try {
      const status = JSON.parse(deps.fs.readFileSync(statusFile, 'utf8'));
      blockedCode = String(status.code || '');
      // Older releases also paused the whole account after a content rejection.
      blockedUntil = blockedCode === '54004' ? Infinity : blockedCode === '20003' ? 0 : Number(status.blocked_until || 0);
      return status;
    } catch (error) {
      if (error.code === 'ENOENT') { blockedCode = ''; blockedUntil = 0; }
      else if (blockedCode !== 'unreadable') {
        console.error('[translation] unreadable provider state, pausing requests');
        blockedCode = 'unreadable';
        blockedUntil = Infinity;
      }
    }
  }

  // Only the active site's maintenance loop can make a single short probe.
  // Persist the next retry before I/O so a restart cannot multiply requests.
  async function probeTranslation() {
    if (probing || !BAIDU_APPID || !BAIDU_SECRET) return false;
    const status = refreshTranslationStatus();
    if (blockedCode !== '54004' || !status || Number(status.retry_at || 0) > Date.now()) return false;
    probing = true;
    try {
      const retryAt = Date.now() + probeInterval;
      persistPause({ ...status, retry_at: retryAt });
      const result = await fetchTranslation('お知らせ', null, 'jp', true);
      const current = refreshTranslationStatus();
      if (String(current?.code) !== '54004' || current.retry_at !== retryAt) return false;
      if (result?.error_code || !result?.trans_result?.[0]?.dst?.trim()) {
        persistPause({ ...current, last_probe_at: Date.now(),
          retry_at: result ? retryAt : Date.now() + 30 * 60 * 1000 });
        return false;
      }
      deps.fs.unlinkSync(statusFile);
      refreshTranslationStatus();
      console.log('[translation] provider recovered; resuming queued work');
      return true;
    } finally {
      probing = false;
    }
  }

  const translations = new deps.TranslationCache(
    TRANS_CACHE_FILE,
    deps.path.join(__dirname, "trans-cache.json"),
  );
  function rejection(key) {
    try {
      const row = JSON.parse(translations.get(key) || 'null');
      // Old validation failures used a seven-day TTL. Retry them on the next job.
      const remaining = row?.retryAt - Date.now();
      return remaining > 0 && (row.code || remaining <= 1800000) ? row : null;
    } catch (_) { return null; }
  }

  function retainRejection(key, row) {
    const ttl = row.code === '20003' ? 86400000 : 1800000;
    return translations.set(key, JSON.stringify({ ...row, retryAt: Date.now() + ttl }));
  }

  let termStamp = "",
    translationTerms;
  let termsCheckedAt = 0;

  function currentTerms() {
    if (translationTerms && Date.now() - termsCheckedAt < 1000) return translationTerms;
    termsCheckedAt = Date.now();
    const stamp = ["sources/characters/character-index-data.js", "generated/voice-actor-profiles.json", "generated/events-catalog.json", "sources/anime/works.json"]
      .map(
        (file) => deps.fs.statSync(deps.path.join(deps.DATA_DIR, file)).mtimeMs,
      )
      .concat(deps.fs.statSync(deps.path.join(__dirname, '..', 'shared', 'tool-data', 'translation-glossary.json')).mtimeMs)
      .join(":");
    if (stamp !== termStamp) {
      translationTerms = deps.createTerms(deps.loadTerms(deps.ROOT));
      termStamp = stamp;
    }
    return translationTerms;
  }

  function translationKeyWithTerms(source, terms, lang = "jp") {
    const key = terms.protect(source).count
      ? "terms_" + terms.revision + ":" + source
      : source;
    return lang === "jp" ? key : lang + ":" + key;
  }

  function cachedTranslation(source) {
    const terms = currentTerms();
    const key = translationKeyWithTerms(source, terms);
    let cached = translations.get(key) || translations.get('fragment:' + key) || translations.get(source) || translations.get('fragment:' + source);
    if (!cached && terms.protect(source).count && typeof translations.findBySuffix === 'function') {
      cached = translations.findBySuffix(':' + source, 'terms_') || translations.findBySuffix(':' + source, 'fragment:terms_');
    }
    if (!cached) return '';
    const { translationFactsMatch, starFactsMatch, untranslatedJapanese } = require('./translation-facts.js');
    const value = terms.normalize(cached);
    return value && value !== source && terms.matchesSource(source, value) && translationFactsMatch(source, value) &&
      starFactsMatch(source, value) && !untranslatedJapanese(source, value)
      ? value : '';
  }

  const newsContent = new deps.NewsContent(
    deps.path.join(__dirname, '..', 'shared', 'tool-data', 'news-overrides.json'),
    (source) => cachedTranslation(source),
    (source) => translations.get(source),
    (source, value) => {
      const { translationFactsMatch, starFactsMatch, untranslatedJapanese } = require('./translation-facts.js');
      return currentTerms().matchesSource(source, value) && translationFactsMatch(source, value) &&
        starFactsMatch(source, value) && !untranslatedJapanese(source, value);
    },
  );

  let transQueue = [];

  let transRunning = false;
  const titlePending = new Map();

  const translationScheduler =
    new (require("./translation-queue.js").TranslationQueue)();

  let nextTranslationAt = 0;
  const translationUsage = { requests: 0, characters: 0 };

  function fetchTranslation(text, signal, lang = "jp", probe = false) {
    refreshTranslationStatus();
    if (!probe && Date.now() < blockedUntil) return Promise.resolve(null);
    const result = translationScheduler.run(
      async (signal) => {
        refreshTranslationStatus();
        if (signal?.aborted || (probe ? blockedCode !== '54004' : Date.now() < blockedUntil)) return null;
        const delay = nextTranslationAt - Date.now();
        if (delay > 0)
          await new Promise((resolve) => setTimeout(resolve, delay));
        if (signal && signal.aborted) return null;
        nextTranslationAt = Date.now() + 1100;
        return new Promise((resolve) => {
          const salt = String(Date.now());
          const sign = deps.crypto
            .createHash("md5")
            .update(BAIDU_APPID + text + salt + BAIDU_SECRET)
            .digest("hex");
          const form = new URLSearchParams({
            q: text,
            from: lang,
            to: "zh",
            appid: BAIDU_APPID,
            salt,
            sign,
          }).toString();
          let settled = false;
          const abort = () => request.destroy(new Error("cancelled"));
          const finish = (data) => {
            if (settled) return;
            settled = true;
            if (signal) signal.removeEventListener("abort", abort);
            resolve(data);
          };
          const request = deps.https.request(
            "https://fanyi-api.baidu.com/api/trans/vip/translate",
            {
              method: "POST",
              family: 4,
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                "Content-Length": Buffer.byteLength(form),
              },
            },
            (response) => {
              let body = "";
              response.on("data", (chunk) => {
                body += chunk;
              });
              response.on("end", () => {
                try {
                  const result = JSON.parse(body);
                  if (!probe && ['54004', '52003', '54001', '58000', '58002', '90107'].includes(String(result.error_code))) {
                    blockedCode = String(result.error_code);
                    blockedUntil = blockedCode === '54004' ? Infinity : Date.now() + 3600000;
                    try {
                      persistPause({ code: blockedCode, blocked_until: blockedCode === '54004' ? null : blockedUntil,
                        retry_at: blockedCode === '54004' ? Date.now() + probeInterval : blockedUntil });
                    } catch (_) { console.error('[translation] cannot save API retry status'); }
                  }
                  finish(result);
                } catch (error) {
                  finish(null);
                }
              });
              response.on("error", () => finish(null));
              response.on("aborted", () => finish(null));
            },
          );
          request.on("error", () => finish(null));
          request.setTimeout(20000, () =>
            request.destroy(new Error("translation timeout")),
          );
          if (signal) {
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
          }
          translationUsage.requests++;
          translationUsage.characters += Array.from(text).length;
          request.end(form);
        });
      },
      signal,
      signal ? 0 : 1,
    );
    return result;
  }

  // Retry only the rejected line. Use literal glossary names when tokens were
  // lost, or protect the numbers when the provider rewrote numeric prose.
  async function recoverLine(source, query, terms, signal, lang, namesRestored) {
    if (signal?.aborted || /ZXQINLINE|https?:\/\//i.test(source)) return '';
    const literal = terms.normalize(source);
    // A name and a quantity can occur on the same line. If the first
    // request exposed digits, retry with the quantities protected too.
    const protectedLine = terms.protect(source);
    const alternate = literal !== source && !(namesRestored && /\d/.test(query) && !/\d/.test(protectedLine.text))
      ? { text: literal, restore: value => value }
      : protectedLine;
    if (alternate.text === query || alternate.text.length > 950 ||
        alternate.text.replace(/ZXQNAME[A-Z]+QXZ/g, '#') === query.replace(/ZXQNAME[A-Z]+QXZ/g, '#')) return '';
    const reply = await fetchTranslation(alternate.text, signal, lang);
    if (reply?.trans_result?.length !== 1) return '';
    const [row] = reply.trans_result;
    if (row.src !== alternate.text || !row.dst) return '';
    const { restoreDateBoundaries, translationFactsMatch, starFactsMatch, untranslatedJapanese } = require('./translation-facts.js');
    const candidate = alternate.restore(restoreDateBoundaries(alternate.text, row.dst));
    return candidate && candidate !== literal && !/ZXQ|QXZ/i.test(candidate) &&
      terms.matchesSource(source, candidate) && translationFactsMatch(source, candidate) &&
      starFactsMatch(source, candidate) && !untranslatedJapanese(source, candidate) &&
      /[\u3400-\u9fff]/u.test(candidate) ? candidate : '';
  }

  function translateOne(text, attempt, signal, terms = currentTerms(), failure = {}, lang = "jp") {
    if (signal && signal.aborted) return Promise.resolve("");
    const local = lang === 'jp' && terms.localJapanese(text);
    if (local) return Promise.resolve(local);
    const rejectedKey = 'rejected:' + translationKeyWithTerms(text, terms, lang);
    const rejected = rejection(rejectedKey);
    if (rejected) {
      failure.reason = rejected.code || 'validation';
      return Promise.resolve('');
    }
    return new Promise((resolve) => {
      const protectedText = terms.forTranslation(text);
      fetchTranslation(protectedText.text, signal, lang)
        .then(async (j) => {
          try {
            if (j && j.trans_result && j.trans_result.length) {
              const t = j.trans_result
                .map(function (x) {
                  return x.dst;
                })
                .join("");
              const restored = protectedText.restore(require('./translation-facts.js').restoreDateBoundaries(protectedText.text, t));
              const rating = text.match(/^★+/);
              const candidate = restored && (rating ? restored.replace(/^★+/, rating[0]) : restored);
              const {
                translationFactsMatch,
                starFactsMatch,
                untranslatedJapanese,
              } = require("./translation-facts.js");
              const accepted = candidate && j.trans_result.map(row => row.src).join('') === protectedText.text &&
                  !/ZXQNAME|QXZ/i.test(candidate) &&
                  translationFactsMatch(protectedText.text, t) &&
                  starFactsMatch(text, candidate) &&
                  !untranslatedJapanese(protectedText.text, t);
              const value = accepted ? candidate : await recoverLine(text, protectedText.text, terms, signal, lang, !!restored);
              if (!value) {
                failure.reason = 'validation';
                await retainRejection(rejectedKey, { source: text, candidate: restored || t });
              }
              resolve(value);
              return;
            }
            const code = String(j?.error_code || 'network');
            failure.reason = code;
            if (code === '20003') await retainRejection(rejectedKey, { code });

            if ((code === "54003" || code === "54000") && (attempt || 0) < 3) {
              // rate-limited: wait and retry
              setTimeout(
                function () {
                  translateOne(text, (attempt || 0) + 1, signal, terms, failure, lang).then(resolve);
                },
                1200 * ((attempt || 0) + 1),
              );
              return;
            }
            resolve("");
          } catch (e) {
            resolve("");
          }
        })
        .catch(() => resolve(""));
    });
  }

  async function pumpTranslations() {
    if (transRunning) return;
    transRunning = true;
    try { while (transQueue.length) {
      const item = transQueue.shift();
      // Baidu free tier is ~1 QPS; translate serially with a small delay.
      let zh = '';
      try {
        item.failure = {};
        zh = await translateOne(item.text, 0, item.signal, item.terms, item.failure, item.lang);
        if (zh && zh !== item.text) await translations.set(item.key, zh);
      } catch (error) { console.error('[translation]', error.message); }
      finally {
        if (titlePending.get(item.key) === item) titlePending.delete(item.key);
        item.callbacks.forEach(({ cb, signal, abort }) => {
          if (signal) signal.removeEventListener('abort', abort);
          try { cb(signal?.aborted ? item.text : zh || item.text, item.failure?.reason); }
          catch (error) { console.error('[translation callback]', error.message); }
        });
      }
      await new Promise((r) => setTimeout(r, 250));
    } } finally { transRunning = false; }
  }

  function translateTitle(text, cb, signal, background = false, articleTerms = null, lang = "jp") {
    if (!text) return cb(text || "");
    const terms = articleTerms || currentTerms();
    const key = translationKeyWithTerms(text, terms, lang);
    const cached = terms.normalize(lang === "jp" ? newsContent.title(text) : translations.get(key) || "");
    if (cached) return cb(cached);
    if (!BAIDU_APPID || !BAIDU_SECRET) return cb(text);
    if (signal?.aborted) return cb(text);
    let item = titlePending.get(key);
    if (item?.signal.aborted) item = null;
    const duplicate = !!item;
    if (!item) {
      const controller = new AbortController();
      item = { text, key, terms, lang, controller, signal: controller.signal, callbacks: [] };
      titlePending.set(key, item);
    }
    const abort = () => { if (item.callbacks.every(row => row.signal?.aborted)) item.controller.abort(); };
    item.callbacks.push({ cb, signal, abort });
    if (signal) signal.addEventListener('abort', abort, { once: true });
    if (duplicate) return;
    if (background) transQueue.push(item);
    else transQueue.unshift(item);
    pumpTranslations();
  }

  function hasCjk(s) {
    return /[ぁ-ゖァ-ヺ\u3400-\u4dbf\u4e00-\u9fff]/.test(s);
  }

  function translateBatchLines(lines, cb, signal, attempt = 0, terms = currentTerms(), lang = "jp") {
    let completed = false;
    const finish = (out, dirty, reason) => {
      if (!completed) {
        completed = true;
        cb(out, dirty, reason);
      }
    };
    const fallback = (reason = 'validation') => finish(lines.slice(), true, reason);
    // translate multiple short text runs in one Baidu request (newline-joined)
    if (!lines.length) return finish([], false);
    const protectedLines = lines.map((line, index) =>
      terms.forTranslation(line, String(index)),
    );
    const text = protectedLines.map((line) => line.text).join("\n");
    if (text.length > 950 || Buffer.byteLength(text) > 5500) return fallback();
    const batchKey = terms.revision + ':' + text;
    const rejectedBatchKey = 'rejected:batch:' + deps.crypto.createHash('sha256').update(lang === 'jp' ? batchKey : lang + ':' + batchKey).digest('hex');
    async function splitBatch(reason) {
      if (lines.length < 2 || signal?.aborted) return fallback(reason);
      const middle = Math.ceil(lines.length / 2);
      const retry = group => new Promise(resolve => translateBatchLines(group, (out, dirty) => resolve({ out, dirty }), signal, 0, terms, lang));
      const left = await retry(lines.slice(0, middle));
      const right = await retry(lines.slice(middle));
      return finish(left.out.concat(right.out), left.dirty || right.dirty, reason);
    }
    const previous = rejection(rejectedBatchKey);
    if (previous) return splitBatch(previous.code || 'validation');
    fetchTranslation(text, signal, lang)
      .then(async (j) => {
        try {
          if (j && j.trans_result && j.trans_result.length) {
            if (j.trans_result.length !== lines.length) {
              await retainRejection(rejectedBatchKey, { sources: lines, candidates: j.trans_result });
              return splitBatch('validation');
            }
            const out = [];
            let dirty = false;
            for (let i = 0; i < lines.length; i++) {
              let value = "";
              let namesRestored = false;
              if (j.trans_result[i].src === protectedLines[i].text) {
                  const restored = protectedLines[i].restore(
                    require('./translation-facts.js').restoreDateBoundaries(protectedLines[i].text, j.trans_result[i].dst),
                );
                if (restored && !/ZXQNAME|QXZ/i.test(restored.replace(/ZXQINLINE[A-Z]QXZ/g, ''))) {
                  namesRestored = true;
                  // Ratings are facts. Baidu sometimes adds a star to a leading ★★★.
                  const rating = lines[i].match(/^★+/);
                  const candidate = rating
                    ? restored.replace(/^★+/, rating[0])
                    : restored;
                  const {
                    translationFactsMatch,
                    starFactsMatch,
                    untranslatedJapanese,
                  } = require("./translation-facts.js");
                  if (
                    translationFactsMatch(
                      protectedLines[i].text,
                      j.trans_result[i].dst,
                    ) &&
                    starFactsMatch(lines[i], candidate) &&
                    !untranslatedJapanese(
                      protectedLines[i].text,
                      j.trans_result[i].dst,
                    )
                  )
                    value = candidate;
                }
              }
              if (!value) value = await recoverLine(lines[i], protectedLines[i].text, terms, signal, lang, namesRestored);
              if (!value) {
                await retainRejection('rejected:' + translationKeyWithTerms(lines[i], terms, lang), { source: lines[i], candidate: j.trans_result[i].dst });
                value = lines[i];
                dirty = true;
              }
              out.push(value);
            }
            return finish(out, dirty);
          }
          const code = String(j?.error_code || 'network');
          if (code === '20003') {
            await retainRejection(rejectedBatchKey, { code });
            return splitBatch(code);
          }
          if (
            (code === "54003" || code === "54000") &&
            attempt < 2 &&
            !(signal && signal.aborted)
          ) {
            setTimeout(
              () => translateBatchLines(lines, finish, signal, attempt + 1, terms, lang),
              1200 * (attempt + 1),
            );
            return;
          }
          fallback(code);
        } catch (e) {
          fallback();
        }
      })
      .catch(() => fallback());
  }

  function translateHtmlMessage(html, cb, signal, archivedFragments = {}, articleTerms = null, lang = "jp", reviewed = false, reviewedFragments = {}) {
    const { splitHtmlText, escapeText, decodeEntities } = require('../shared/html-text.js');
    const work = async () => {
    const src = String(html || "");
    if (signal && signal.aborted) return { value: '', dirty: true };
    if (!src) return { value: '', dirty: false };
    const terms = articleTerms || currentTerms();
    const hash = deps.crypto.createHash("md5").update(src).digest("hex");
    const originalKey = "msg_" + hash;
    const baseKey = terms.protect(src).count
      ? "msg_html2_terms_" + terms.revision + "_" + hash
      : "msg_html2_" + hash;
    const key = lang === "jp" ? baseKey : lang + ":" + baseKey;
    let cached = newsContent.message(originalKey) || translations.get(key);
    if (!cached && lang === "jp" && terms.protect(src).count && typeof translations.findBySuffix === 'function') {
      cached = translations.findBySuffix('_' + hash, 'msg_html2_terms_');
    }
    if (cached) {
      const { translationFactsMatch, starFactsMatch, untranslatedJapanese } = require('./translation-facts.js');
      const normalized = terms.normalize(cached);
      cached = normalized && normalized !== src && terms.matchesSource(src, normalized) && translationFactsMatch(src, normalized) &&
        starFactsMatch(src, normalized) && !untranslatedJapanese(src, normalized) ? normalized : '';
    }
    if (cached && cached !== src && !reviewed) return { value: terms.normalize(cached), dirty: false };
    if (!BAIDU_APPID || !BAIDU_SECRET) return { value: '', dirty: true };
    const parsed = await splitHtmlText(src, signal);
    // Multi-line notices often put every card name and rarity in a single DOM text node.
    const tokens = parsed.flatMap(token => {
      // The archive indexes whole text nodes, including multi-line lists.
      // Look up the exact, unambiguous original before splitting or chunking.
      if (token.text?.trim() && (reviewed || lang === 'jp')) {
        const original = token.source.trim().replace(/\s*\r?\n\s*/g, ' ');
        const own = Object.hasOwn(archivedFragments, original);
        const saved = own ? reviewed && archivedFragments[original] :
          !reviewed && Object.hasOwn(reviewedFragments, original) && reviewedFragments[original];
        if (saved && !/ZXQNAME|ZXQINLINE|QXZ/i.test(saved)) {
          const { starFactsMatch, translationFactsMatch, untranslatedJapanese } = require('./translation-facts.js');
          const target = own ? decodeEntities(saved) : terms.normalize(decodeEntities(saved));
          const source = decodeEntities(original);
          if (target && starFactsMatch(source, target) && (own || (source !== target &&
              terms.matchesSource(source, target) && translationFactsMatch(source, target) &&
              !untranslatedJapanese(source, target)))) {
            return [{ markup: escapeText(token.text.match(/^\s*/)[0] + target + token.text.match(/\s*$/)[0]) }];
          }
        }
      }
      if (!token.text || !/\n[ \t]*[・▼※★]/u.test(token.text)) return [token];
      return token.text.split(/(\r?\n)/u).filter(Boolean).map(part =>
        /^\r?\n$/.test(part) ? { markup: part } : { text: part, source: escapeText(part) });
    });
    const runs = []; // Each text node retains its index and ordered fragments.
    tokens.forEach(function (tok, i) {
      if (tok.text && (lang === "en" ? /[A-Za-z]/.test(tok.text) : hasCjk(tok.text)) && tok.text.trim()) {
        const text = tok.text.trim().replace(/\s*\r?\n\s*/g, " ");
        for (let start = 0; start < text.length;) {
          let end = Math.min(start + 600, text.length);
          if (end < text.length) {
            const boundary = Math.max(
              ...["。", "！", "？", ". ", " "].map((mark) =>
                text.lastIndexOf(mark, end - 1),
              ),
            );
            if (boundary > start + 300) end = boundary + 1;
          }
          while (
            end > start + 1 &&
            terms.protect(text.slice(start, end), "99").text.length >
              900
          )
            end = start + Math.floor((end - start) / 2);
          runs.push({ idx: i, text: text.slice(start, end),
            archiveText: start === 0 && end === text.length ? tok.source.trim().replace(/\s*\r?\n\s*/g, ' ') : '' });
          start = end;
        }
      }
    });
    if (!runs.length) {
      return { value: tokens.map(tok => tok.markup ?? tok.source).join(''), dirty: false };
    }
    // Limits apply to the protected query, not to the shorter original Japanese.
    const translated = new Map();
    let dirty = false;
    let failure = '';
    runs.forEach((run) => {
      const archived = Object.hasOwn(archivedFragments, run.text) || Object.hasOwn(archivedFragments, run.archiveText);
      let cachedFragment = archivedFragments[run.text] || archivedFragments[run.archiveText] || translations.get(
        "fragment:" + translationKeyWithTerms(run.text, terms, lang),
      );
      if (!cachedFragment && lang === "jp" && terms.protect(run.text).count && typeof translations.findBySuffix === 'function') {
        cachedFragment = translations.findBySuffix(':' + run.text, 'fragment:terms_');
      }
      if (!cachedFragment && lang === "jp") cachedFragment = cachedTranslation(run.text);
      if (cachedFragment) {
        const { translationFactsMatch, starFactsMatch, untranslatedJapanese } = require('./translation-facts.js');
        const normalized = terms.normalize(cachedFragment);
        cachedFragment = normalized && (archived || terms.matchesSource(run.text, normalized)) && translationFactsMatch(run.text, normalized) &&
          starFactsMatch(run.text, normalized) &&
          ((archived && normalized === run.text) || (normalized !== run.text && !untranslatedJapanese(run.text, normalized))) ? normalized : '';
      }
      if (cachedFragment) translated.set(run, terms.normalize(cachedFragment));
      else {
        const local = lang === 'jp' && terms.localJapanese(run.text);
        if (local) translated.set(run, local);
        else if (rejection('rejected:' + translationKeyWithTerms(run.text, terms, lang))) {
          translated.set(run, run.text);
          failure ||= 'node ' + (run.idx + 1) + ' ' + (rejection('rejected:' + translationKeyWithTerms(run.text, terms, lang))?.code || 'validation');
          dirty = true;
        }
      }
    });
    // Send short runs separated only by inline markup as one sentence. Keep
    // the original tags and accept a contextual result only if every boundary
    // survives in order, so links and emphasis keep their original scope.
    const inlineMarkup = /^(?:\s*<\/?(?:a|abbr|b|em|i|small|span|strong|u)\b[^>]*>\s*)+$/i;
    for (let start = 0; start < runs.length && !signal?.aborted;) {
      const first = runs[start++];
      if (translated.has(first)) continue;
      const group = [first];
      let size = first.text.length;
      while (start < runs.length && group.length < 6) {
        const next = runs[start];
        const previous = group.at(-1);
        if (translated.has(next) || next.idx !== previous.idx + 2 ||
            !inlineMarkup.test(tokens[previous.idx + 1]?.markup || '') || size + next.text.length > 360) break;
        size += next.text.length;
        group.push(next);
        start++;
      }
      if (group.length < 2) continue;
      const markers = group.slice(1).map((_, index) => 'ZXQINLINE' + String.fromCharCode(65 + index) + 'QXZ');
      const sentence = group.map((run, index) => index ? markers[index - 1] + run.text : run.text).join('');
      if (group.some(run => /ZXQINLINE[A-Z]QXZ/.test(run.text))) continue;
      const value = await new Promise(resolve => {
        translateBatchLines([sentence], (out, failed) => resolve(failed ? '' : out?.[0] || ''), signal, 0, terms, lang);
      });
      const found = value.match(/ZXQINLINE[A-Z]QXZ/g) || [];
      if (found.join(' ') !== markers.join(' ')) continue;
      const parts = value.split(/ZXQINLINE[A-Z]QXZ/).map(part => part.trim());
      if (parts.some(part => !part)) continue;
      group.forEach((run, index) => translated.set(run, parts[index]));
    }
    const chunks = [];
    const uniqueRuns = new Map();
    let cur = [];
    runs.forEach(function (r) {
      if (translated.has(r)) return;
      if (uniqueRuns.has(r.text)) return;
      uniqueRuns.set(r.text, r);
      const query = cur
        .concat(r)
        .map(
            (run, index) => terms.forTranslation(run.text, String(index)).text,
        )
        .join("\n");
      if (
        (query.length > 950 || Buffer.byteLength(query) > 5500) &&
        cur.length
      ) {
        chunks.push(cur);
        cur = [];
      }
      cur.push(r);
    });
    if (cur.length) chunks.push(cur);
    for (const chunk of chunks) {
      if (signal?.aborted) return { value: '', dirty: true, failure: 'timeout' };
      const { outs, chunkDirty, reason } = await new Promise(resolve => {
        translateBatchLines(chunk.map(run => run.text), (outs, chunkDirty, reason) => {
          resolve({ outs, chunkDirty, reason });
        }, signal, 0, terms, lang);
      });
      if (chunkDirty || !outs) {
        dirty = true;
        const failed = chunk.find((run, index) => !outs?.[index] || outs[index] === run.text);
        failure ||= 'node ' + ((failed || chunk[0]).idx + 1) + ' ' + (reason || 'validation');
      }
      const fragments = {};
      chunk.forEach((run, index) => {
        const zh = outs?.[index] || run.text;
        translated.set(run, zh);
        if (zh !== run.text) fragments['fragment:' + translationKeyWithTerms(run.text, terms, lang)] = zh;
      });
      if (Object.keys(fragments).length) {
        try { await translations.setMany(fragments); }
        catch (error) { console.error('[translation cache]', error.message); }
      }
    }
    if (signal?.aborted) return { value: '', dirty: true, failure: 'timeout' };
    runs.forEach(run => {
      if (!translated.has(run) && uniqueRuns.has(run.text))
        translated.set(run, translated.get(uniqueRuns.get(run.text)));
    });
    const textNodes = new Map();
      runs.forEach((run) =>
        textNodes.set(
          run.idx,
          (textNodes.get(run.idx) || "") + (translated.get(run) || run.text),
        ),
      );
      const out = tokens
        .map(function (tok, i) {
          if (textNodes.has(i)) {
            const leading = tok.text.match(/^\s*/)[0];
            const trailing = tok.text.match(/\s*$/)[0];
            return escapeText(leading + textNodes.get(i) + trailing);
          }
          return tok.markup ?? tok.source;
        })
        .join("");
      if (!dirty) {
        try { await translations.set(key, out); }
        catch (error) { console.error('[translation cache]', error.message); }
      }
    return { value: out, dirty, failure };
    };
    return work().then(({ value, dirty, failure }) => { cb(value, dirty, failure); return value; }, error => {
      if (!signal?.aborted) console.error('[translation HTML]', error.message);
      cb('', true);
      return '';
    });
  }

  function translateArticle(detail, signal, finish) {
    Object.assign(detail, newsContent.apply(detail));
    const lang = detail.original_language === "en" ? "en" : "jp";
    let terms = currentTerms();
    if (lang === 'en') {
      if (!terms.english) terms.english = deps.createTerms(deps.loadTerms(deps.ROOT, { english: true }));
      terms = terms.english;
    } else if (/シンデレラグレイ/.test(detail.title || '') && /クール/.test((detail.title || '') + (detail.message || ''))) {
      if (!terms.cinderellaGray) terms.cinderellaGray = deps.createTerms([
        ...deps.loadTerms(deps.ROOT), { ja: '第1クール', zh: '上半季' }, { ja: '第2クール', zh: '下半季' },
      ].sort((a, b) => b.ja.length - a.ja.length));
      terms = terms.cinderellaGray;
    } else if (/ぱかライブ|PakaLive/.test(detail.title || '') || /公式生配信番組/.test(detail.message || '')) {
      if (!terms.broadcast) terms.broadcast = deps.createTerms([
        ...deps.loadTerms(deps.ROOT), { ja: '出走者', zh: '出演阵容' },
        { ja: '参赛者', zh: '出演阵容' }, { ja: '扭蛋更新', zh: '招募更新' },
        { ja: "波或'谈话！", zh: "Paka' Talk!" },
      ].sort((a, b) => b.ja.length - a.ja.length));
      terms = terms.broadcast;
    }
    let incomplete = false;
    let remaining = 2;
    const complete = () => {
      if (--remaining) return;
      detail.translation_state = incomplete ? "partial" : "complete";
      finish(200, { response_code: 1, detail });
    };
    const translateBody = () => {
      if (detail.message_zh || !detail.message) return complete();
      translateHtmlMessage(
        detail.message,
        (zh, dirty, reason) => {
          if (dirty) detail.translation_error ||= 'body ' + (reason || 'validation');
          detail.message_zh = zh || detail.message;
          if (
            dirty ||
            !zh ||
            (zh === detail.message && (lang === "en" || /[\u3040-\u30ff]/.test(detail.message))) ||
            (lang === "en" && !/[\u3400-\u9fff]/.test(zh))
          )
            incomplete = true;
          complete();
        },
        signal,
        detail.archive_fragments,
        terms,
        lang,
        detail.translator === 'assistant',
        detail.reviewed_fragments,
      );
    };
    if (detail.title_zh || !detail.title) { complete(); translateBody(); }
    else translateTitle(detail.title, (zh, reason) => {
      detail.title_zh = !reason && zh && (lang === "en" ? /[\u3400-\u9fff]/.test(zh) :
        !(zh === detail.title && /[\u3040-\u30ff]/.test(detail.title))) ? zh : '';
      if (!detail.title_zh) {
        incomplete = true;
        detail.translation_error = 'title ' + (reason || 'validation');
      }
      complete();
      translateBody();
    }, signal, false, terms, lang);
  }
  return { newsContent, translateTitle, translateArticle, probeTranslation,
    translateHtmlMessage,
    get translationUsage() { return { ...translationUsage }; },
    get translationBlockCode() { refreshTranslationStatus(); return Date.now() < blockedUntil ? blockedCode : ''; },
    get translationAvailable() { refreshTranslationStatus(); return !!BAIDU_APPID && !!BAIDU_SECRET && blockedCode !== '54004' && Date.now() >= blockedUntil; } };
};
