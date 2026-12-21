// news service. Dependencies are explicit live ports.
exports.createService = function (deps) {
  const SearchText = require('../shared/search-text.js');
  const { newsTimestamp, newsTypeOf, newsTypeOptions, normalizeNewsRange, isNewsArchiveYear } = require('../web/frontend/news-taxonomy.js');
  const archive = new (require('./news-archive.js').NewsArchive)(deps.DATA_DIR);
  const sourceNamesFile = deps.path.join(deps.DATA_DIR, 'sources/news/news-sources.json');
  const sourceNames = Object.fromEntries(JSON.parse(deps.fs.readFileSync(sourceNamesFile, 'utf8')).sources.map(row => [row.id, row.name]));
  const archiveLoads = new Map();
  let archiveRefreshRunning = false;
  let translationRunning = false;
  let indexRepresentation;
  let archiveSearchIndex;
  const searchableTitles = new WeakMap();

  function articleKey(item) {
    return ['lantis', 'supplemental'].includes(item.source)
      ? String(item.announce_id) : 'official-' + item.announce_id;
  }

  function archiveSignature() {
    return [archive.file, archive.file + '-wal'].map(file => {
      try { const stat = deps.fs.statSync(file); return stat.mtimeMs + ':' + stat.size; }
      catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
    }).join('|');
  }

  async function fillArchive(key, load) {
    if (deps.newsContent.isRemoved(key)) return;
    if (archiveLoads.has(key)) return archiveLoads.get(key);
    const task = archive.request('source_status', { key }).then(failure => {
      if (failure && failure.next_at > Date.now() / 1000) return { status: 0 };
      return new Promise(resolve => load(new AbortController().signal, (status, data) => resolve({ status, data })));
    })
      .then(async ({ status, data }) => {
        if (status === 0) return;
        if (status !== 200) return archive.request('source_failure', { key, status, error: 'upstream article HTTP ' + status });
        await archive.request('put', { key, data, owner: 'baidu', track_topics: true });
      }).catch(error => console.error('[news:archive]', error.message))
      .finally(() => archiveLoads.delete(key));
    archiveLoads.set(key, task);
    return task;
  }

  async function serveArchivedOnly(key, res, statusOnly = false) {
    const options = { cacheControl: 'no-store' };
    try {
      const data = !deps.newsContent.isRemoved(key) && await archive.request('public_article', { key });
      if (!data) return deps.sendJson(res, 404, { error: 'news not found' }, options);
      const result = statusOnly === true
        ? { archive_revision: data.detail.archive_revision, translation_state: data.detail.translation_state }
        : await withArticleTopics(key, data);
      deps.sendJson(res, 200, result, options);
    } catch (error) {
      console.error('[news:archive]', error.message);
      deps.sendJson(res, 503, { error: 'news archive unavailable' }, options);
    }
  }

  const serveArticleStatus = (key, res) => serveArchivedOnly(key, res, true);

  let alertRunning = false;
  async function notifyOverdueTranslations() {
    const { UMA_ACCOUNT_MAIL_KEY: key, UMA_ACCOUNT_MAIL_FROM: from } = process.env;
    if (alertRunning || deps.NO_AUTO_CRAWL || !key || !from) return;
    alertRunning = true;
    try {
      for (const row of await archive.request('overdue_translations')) {
        const text = [row.title, '新闻编号：' + row.key, '首次未完成版本：' + row.first_revision,
          '当前版本：' + row.revision, '开始时间：' + row.started_at, '原因：' + (row.error || '译文尚未完成')].join('\n');
        await require('./server-account.js').sendSiteMail(key, from, {
          to: ['alaemiryoung@163.com'], subject: '新闻纠错 · 中文译文已等待超过两小时', text,
        }, 'news-translation-' + row.key + '-' + row.first_revision);
        await archive.request('alert_sent', row);
      }
    } catch (error) { console.error('[news:translation-alert]', error.message); }
    finally { alertRunning = false; }
  }

  async function translateArchivedNews() {
    if (translationRunning || deps.NO_AUTO_CRAWL || deps.translationAvailable === false) return;
    translationRunning = true;
    try {
      for (let index = 0; index < 10; index++) {
        const [job] = await archive.request('jobs', { owner: 'baidu', limit: 1, claim: true });
        if (!job) break;
        try {
          await translateJob(job);
        } catch (error) {
          console.error('[news:translation]', job.key, error.message);
          await archive.request('retry', { key: job.key, revision: job.data.detail.archive_revision,
            delay: 300, error: 'translation processing error' });
        }
      }
    } catch (error) { console.error('[news:translation]', error.message); }
    finally { translationRunning = false; }
  }

  async function translateJob(job) {
    const detail = applyArticleEdits(job.data).detail;
    const reviewed = detail.translator === 'assistant' && detail.translation_state === 'complete';
    const controller = new AbortController();
    let timer;
    const result = await new Promise(resolve => {
      timer = setTimeout(() => { controller.abort(); resolve(null); }, 240000);
      deps.translateArticle(detail, controller.signal, (status, data) => {
        resolve(status === 200 ? data?.detail : null);
      });
    }).finally(() => clearTimeout(timer));
    if (result?.translation_state === 'complete') {
      const topics = await deps.matchNewsTopics?.(job.key, result);
      await archive.request('translate', { key: job.key, revision: detail.archive_revision, detail: result,
        translator: reviewed ? 'assistant' : 'baidu', topics });
      await deps.updateNewsTopics();
    } else {
      const reason = result?.translation_error || (controller.signal.aborted ? 'timeout' : 'incomplete');
      await archive.request('retry', { key: job.key, revision: detail.archive_revision, delay: 3600, error: 'translation ' + reason });
    }
  }

  async function refreshArchivedNews(recentRows) {
    if (archiveRefreshRunning || deps.NO_AUTO_CRAWL) return;
    archiveRefreshRunning = true;
    try {
      await deps.updateNewsTopics().catch(error => console.error('[news:topic-update]', error.message));
      const rows = (recentRows || newsIndexCache.data?.information_list || []).filter(item => !deps.newsContent.isRemoved(articleKey(item)));
      for (let index = 0; index < rows.length; index += 3) {
        await Promise.all(rows.slice(index, index + 3).map(async item => {
          const key = articleKey(item);
          const data = await archive.request('get', { key });
          if (data && Date.now() / 1000 - data.detail.archive_checked_at < 86400 &&
            (data.detail.update_at || data.detail.post_at) === (item.update_at || item.post_at)) return;
          // Reuse the source loader; this response is an archive sink, never a visitor.
          const sink = { destroyed: false, writableEnded: false, archiveLoad: true,
            writeHead() {}, end() {}, once() {} };
          const params = new URLSearchParams({ id: String(item.announce_id) });
          const handler = item.source === 'lantis' ? handleLantisDetail : handleNewsDetail;
          handler(null, sink, params);
          if (archiveLoads.has(key)) await archiveLoads.get(key);
        }));
      }
      await deps.updateNewsTopics().catch(error => console.error('[news:topic-update]', error.message));
      await translateArchivedNews();
    } catch (error) { console.error('[news:archive-refresh]', error.message); }
    finally { archiveRefreshRunning = false; }
  }

  const NEWS_INDEX_URL =
    "https://umamusume.jp/api/ajax/pr_info_index?format=json";

  const NEWS_DETAIL_URL =
    "https://umamusume.jp/api/ajax/pr_info_detail?format=json";

  const NEWS_TTL = 15 * 60 * 1000;

  const NEWS_MAX_CONC = 3;

  const NEWS_SNAPSHOT_FILE = deps.path.join(
    process.env.NEWS_RUNTIME_DIR || deps.DATA_DIR,
    "sources/news/news-snapshot.json",
  );

  const LANTIS_FILE = deps.path.join(process.env.NEWS_RUNTIME_DIR || deps.DATA_DIR, "sources/news/lantis-news.json");

  const LANTIS_TTL = 30 * 60 * 1000;

  const LANTIS_CRAWL_TIMEOUT = 10 * 60 * 1000;

  let lantisList = [];

  let lantisAt = 0;

  let lantisSnapshotMtime = 0;

  function normalizeLantisDate(d) {
    if (!d) return "";
    const m = String(d).match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})/);
    if (m)
      return (
        m[1] +
        "-" +
        String(m[2]).padStart(2, "0") +
        "-" +
        String(m[3]).padStart(2, "0")
      );
    return String(d);
  }

  function lantisNewsItems() {
    return lantisList.map(function (it) {
      return {
        announce_id: it.id,
        title: it.title,
        title_zh: deps.newsContent.title(it.title, it.title_zh),
        post_at: normalizeLantisDate(it.date),
        announce_label: 4,
        source: "lantis",
        url: it.url,
        news_type_display: "CD相关",
        image: it.image || "",
      };
    });
  }

  function mergeLantis(list) {
    lantisNewsItems().forEach(function (n) {
      list.push(n);
    });
    return list;
  }

  function reloadLantis() {
    let stat = null;
    try {
      stat = deps.fs.statSync(LANTIS_FILE);
    } catch (e) {
      return;
    }
    try {
      const parsed = JSON.parse(deps.fs.readFileSync(LANTIS_FILE, "utf8"));
      if (Array.isArray(parsed)) lantisList = parsed;
    } catch (e) {
      /* keep the last good list */
    }
    lantisSnapshotMtime = stat.mtimeMs;
  }

  let newsIndexCache = { at: 0, data: null };
  let newsRetryAfter = 0;
  let lantisRetryAfter = 0;

  let newsRefreshPromise = null;

  let newsRefreshRevision = 0;

  let newsSnapshotMtime = 0;

  function adoptNewsSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.information_list)) return false;
    const currentAt =
      Date.parse(
        (newsIndexCache.data && newsIndexCache.data.generated_at) || "",
      ) || 0;
    const incomingAt = Date.parse(snapshot.generated_at || "") || 0;
    const sameTimestampChanged = incomingAt === currentAt && newsIndexCache.data &&
      JSON.stringify(newsIndexCache.data.information_list) !== JSON.stringify(snapshot.information_list);
    if (!newsIndexCache.data || incomingAt > currentAt || sameTimestampChanged) {
      newsIndexCache = {
        at: Math.max(newsIndexCache.at || 0, Date.parse(snapshot.official_generated_at || '') || incomingAt),
        data: snapshot,
      };
      return true;
    }
    return false;
  }

  function reloadNewsSnapshotIfNewer() {
    try {
      const stat = deps.fs.statSync(NEWS_SNAPSHOT_FILE);
      if (stat.mtimeMs <= newsSnapshotMtime) return;
      newsSnapshotMtime = stat.mtimeMs;
      if (
        adoptNewsSnapshot(
          JSON.parse(deps.fs.readFileSync(NEWS_SNAPSHOT_FILE, "utf8")),
        )
      ) {
        console.log(
          "[news] adopted snapshot",
          newsIndexCache.data.generated_at,
        );
      }
    } catch (error) {
      /* keep serving the in-memory cache */
    }
  }

  function fetchNewsPage(page, cb, signal) {
    deps.httpsGet(NEWS_INDEX_URL + "&page=" + page, (err, json) => {
      if (err || !json || json.response_code !== 1) {
        cb(err || new Error("bad page"));
        return;
      }
      cb(null, json);
    }, signal);
  }

  function fetchNewsPageRetry(page, cb, signal, attempt = 0) {
    if (signal.aborted) return;
    fetchNewsPage(page, (err, json) => {
      if (signal.aborted) return;
      if (!err) {
        cb(null, json);
        return;
      }
      if (attempt < 2) {
        require('node:timers/promises').setTimeout(800 * (attempt + 1), undefined, { signal })
          .then(() => fetchNewsPageRetry(page, cb, signal, attempt + 1), () => {});
        return;
      }
      cb(new Error("page " + page + ": " + ((err && err.message) || err)));
    }, signal);
  }

  function extractFirstImage(html) {
    if (!html || typeof html !== "string") return "";
    const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    return m ? m[1] : "";
  }

  const BACKFILL_CONC = 3;

  const BACKFILL_TIMEOUT = 10000;

  function backfillNewsImages(list, cb) {
    const need = list.filter(
      (n) => n.announce_label === 3 && !n.image && n.announce_id,
    );
    if (!need.length) {
      cb();
      return;
    }
    const controller = new AbortController();
    let idx = 0,
      active = 0,
      done = 0,
      finished = false;
    let timer;
    const finish = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        controller.abort();
        cb();
      }
    };
    function pump() {
      while (active < BACKFILL_CONC && idx < need.length) {
        const item = need[idx++];
        active++;
        deps.httpsGet(
          NEWS_DETAIL_URL + "&announce_id=" + item.announce_id,
          (err, json) => {
            active--;
            if (finished) return;
            if (!err && json && json.detail) {
              const d = json.detail;
              const img =
                d.image || d.image_big || extractFirstImage(d.message) || "";
              if (img) item.image = img;
            }
            done++;
            if (done === need.length) finish();
            else pump();
          },
          controller.signal,
        );
      }
    }
    pump();
    timer = setTimeout(() => {
      if (!finished) finish();
    }, BACKFILL_TIMEOUT);
  }

  let newsSnapshotWrite = Promise.resolve();

  function persistNewsSnapshot(data) {
    const body = JSON.stringify(data);
    newsSnapshotWrite = newsSnapshotWrite.then(async () => {
      const tempPath = NEWS_SNAPSHOT_FILE + "." + process.pid + ".tmp";
      try {
        await deps.fs.promises.writeFile(tempPath, body, { mode: 0o644 });
        await deps.fs.promises.rename(tempPath, NEWS_SNAPSHOT_FILE);
      } catch (error) {
        console.error("[news] snapshot write failed:", error.message || error);
        await deps.fs.promises.unlink(tempPath).catch(() => {});
      }
    });
    return newsSnapshotWrite;
  }

  function publishLantisMerge() {
    const current = newsIndexCache.data;
    if (!current || !Array.isArray(current.information_list)) return false;
    const merged = deps
      .mergeNews(current.information_list, lantisNewsItems())
      .map((item) => deps.newsContent.apply(item));
    merged.sort((a, b) =>
      String(b.update_at || b.post_at).localeCompare(
        String(a.update_at || a.post_at),
      ),
    );
    if (JSON.stringify(merged) === JSON.stringify(current.information_list))
      return false;
    const data = Object.assign({}, current, {
      information_list: merged,
      official_generated_at: current.official_generated_at || current.generated_at,
      generated_at: new Date().toISOString(),
    });
    newsIndexCache = { at: newsIndexCache.at, data };
    // --no-crawl previews update memory only; automatic refresh mode persists and publishes files.
    if (!deps.NO_AUTO_CRAWL) persistNewsSnapshot(data);
    console.log(
      "[lantis] merged",
      lantisList.length,
      "cd items into news snapshot",
      data.generated_at,
    );
    return true;
  }

  function reloadLantisIfNewer() {
    try {
      const stat = deps.fs.statSync(LANTIS_FILE);
      if (stat.mtimeMs <= lantisSnapshotMtime) return;
      reloadLantis();
      // Treat a deployed snapshot as freshly crawled so another TTL backfill does not start immediately.
      lantisAt = Math.max(lantisAt, stat.mtimeMs);
      console.log("[lantis] adopted snapshot", lantisList.length, "items");
      publishLantisMerge();
    } catch (e) {
      /* keep serving the in-memory list */
    }
  }

  function refreshNewsIndex(options = {}) {
    const recent = options && options.recent === true;
    if (newsRefreshPromise) return newsRefreshPromise;
    if (Date.now() < newsRetryAfter) return Promise.reject(new Error('upstream news refresh in backoff'));
    const revision = ++newsRefreshRevision;
    const controller = new AbortController();
    let watchdog;
    const refresh = new Promise((resolve, reject) => {
      const fail = (err) => {
        if (revision !== newsRefreshRevision) return;
        newsRefreshRevision += 1;
        newsRetryAfter = Date.now() + (recent ? 5 * 60 * 1000 : NEWS_TTL);
        controller.abort();
        reject(err);
      };
      watchdog = setTimeout(() => fail(new Error('news refresh watchdog (180s)')), 180000);
      fetchNewsPageRetry(1, (err, first) => {
        if (revision !== newsRefreshRevision) return;
        if (err) {
          fail(err);
          return;
        }
        const total = recent ? 1 : parseInt(first.total_page_count, 10) || 1;
        const slots = new Array(total);
        slots[0] = first.information_list || [];
        let done = 1;
        let failed = false;
        let active = 0;
        let cursor = total;

        function pump() {
          if (done === total) {
            publish();
            return;
          }
          while (active < NEWS_MAX_CONC && cursor >= 2) {
            const page = cursor--;
            active++;
            fetchNewsPageRetry(page, (pageError, json) => {
              active--;
              if (failed || revision !== newsRefreshRevision) return;
              if (pageError) {
                failed = true;
                fail(pageError);
                return;
              }
              slots[page - 1] = json.information_list || [];
              done++;
              if (done !== total) {
                pump();
                return;
              }
              publish();
            }, controller.signal);
          }
        }

        function publish() {
          if (revision !== newsRefreshRevision) return;
          const seen = new Set();
          const incoming = [];
          for (let index = 1; index <= total; index++) {
            (slots[index - 1] || []).forEach((item) => {
              if (!seen.has(String(item.announce_id))) {
                seen.add(String(item.announce_id));
                incoming.push(item);
              }
            });
          }
          mergeLantis(incoming);
          const list = deps
            .mergeNews(
              (newsIndexCache.data && newsIndexCache.data.information_list) ||
                [],
              incoming,
            )
            .filter(item => !deps.newsContent.isRemoved(item.source === 'lantis' ? String(item.announce_id) : 'official-' + item.announce_id))
            .map((item) => deps.newsContent.apply(item));
          list.sort((a, b) =>
            String(b.update_at || b.post_at).localeCompare(
              String(a.update_at || a.post_at),
            ),
          );
          const data = {
            response_code: 1,
            information_list: list,
            total_page_count: recent ? newsIndexCache.data?.total_page_count || first.total_page_count || 1 : total,
            generated_at: new Date().toISOString(),
          };
          data.official_generated_at = recent ? newsIndexCache.data?.official_generated_at || data.generated_at : data.generated_at;
          newsIndexCache = { at: Date.now(), data };
          persistNewsSnapshot(data);
          console.log(
            "[news] refreshed",
            list.length,
            "items",
            data.generated_at,
          );
          resolve(data);
          if (typeof refreshArchivedNews === 'function') refreshArchivedNews(recent ? slots[0] : undefined);

          // Image discovery and translation improve the next response but never
          // delay the list currently being read by a visitor.
          const imageRows = (recent ? list.filter(item => seen.has(String(item.announce_id))) : list)
            .map((item) => Object.assign({}, item));
          backfillNewsImages(imageRows, () => {
            const current = newsIndexCache.data;
            if (!current) return;
            const images = new Map(
              imageRows
                .filter((item) => item.image)
                .map((item) => [String(item.announce_id), item.image]),
            );
            let changed = false;
            const items = current.information_list.map((item) => {
              const image = images.get(String(item.announce_id));
              if (item.image || !image) return item;
              changed = true;
              return Object.assign({}, item, { image });
            });
            if (changed) {
              const updated = Object.assign({}, current, {
                information_list: items,
              });
              newsIndexCache = { at: newsIndexCache.at, data: updated };
              persistNewsSnapshot(updated);
            }
          });
          // Titles are translated with their archived article by the background worker.
        }
        pump();
      }, controller.signal);
    }).finally(() => {
      clearTimeout(watchdog);
      if (newsRefreshPromise === refresh) newsRefreshPromise = null;
    });
    newsRefreshPromise = refresh;
    return refresh;
  }

  function newsResponseSnapshot() {
    reloadNewsSnapshotIfNewer();
    reloadLantisIfNewer();
    if (!newsIndexCache.data) return null;
    return { ...newsIndexCache.data,
      information_list: deps.mergeNews(newsIndexCache.data.information_list || [], lantisNewsItems()),
    };
  }

  async function archivedTitles(items, includeSupplemental = true, strict = false) {
    let titles = {};
    let additional = [];
    let groups = new Map();
    try {
      [titles, additional, groups] = await Promise.all([
        archive.request('public_titles'), includeSupplemental ? archive.request('source_index') : [],
        deps.newsFeatureGroups?.() || groups,
      ]);
    }
    catch (error) {
      if (strict) throw error;
      console.error('[news:archive:titles]', error.message);
    }
    const candidates = [...items, ...additional].filter(item => {
      const key = articleKey(item);
      return titles[key] && !deps.newsContent.isRemoved(key) && !deps.newsContent.isListDuplicate?.(key);
    });
    const duplicateKeys = new Set();
    const seen = new Map();
    for (const item of candidates) {
      const key = articleKey(item);
      const fingerprint = titles[key].same_announcement;
      if (!fingerprint) continue;
      const previous = seen.get(fingerprint);
      if (!previous) {
        seen.set(fingerprint, { key, id: Number(item.announce_id) || 0 });
      } else if (key === previous.key) {
        continue;
      } else if ((Number(item.announce_id) || 0) > previous.id) {
        duplicateKeys.add(previous.key);
        seen.set(fingerprint, { key, id: Number(item.announce_id) || 0 });
      } else {
        duplicateKeys.add(key);
      }
    }
    return candidates.filter(item => !duplicateKeys.has(articleKey(item))).map(item => {
      const key = articleKey(item);
      const archived = titles[key];
      if (groups.has(key)) item = { ...item, feature_groups: groups.get(key) };
      const { decodeEntities } = require('../shared/html-text.js');
      const title = decodeEntities(archived.title);
      const titleZh = archived.title_zh || title;
      const result = deps.newsContent.apply({ ...item, title, title_zh: titleZh });
      if (archived.reviewed) result.title_zh = deps.newsContent.reviewedTitle?.(item) || archived.title_zh;
      return { ...result, title, title_zh: decodeEntities(result.title_zh || title) };
    });
  }

  async function filterNewsIndex(data, params) {
    const edits = deps.editorial?.snapshot();
    const apply = (item, key = articleKey(item)) => deps.editorial.apply('news', item, key, edits);
    if (edits?.rows.length) data = { ...data, information_list: data.information_list.map(item => apply(item)) };
    const query = params && params.get('q');
    if (!query) return data;
    const copy = { ...data };
    const terms = SearchText.variants(query).filter(Boolean);
    const matches = text => terms.some(term => text.includes(term));
    copy.information_list = (data.information_list || []).filter(item => {
      let title = searchableTitles.get(item);
      if (title === undefined) {
        title = SearchText.fields([item.title, item.title_zh, item.title_ja, item.source,
          item.post_at, item.update_at, item.type, item.announce_id]);
        searchableTitles.set(item, title);
      }
      return matches(title);
    });
    // Search the persisted bilingual archive as well. This is read-only: it
    // never fetches an article or starts translation work.
    try {
      const signature = archiveSignature();
      if (!archiveSearchIndex || archiveSearchIndex.signature !== signature) {
        const pending = (async () => {
          const documents = [];
          let after = '';
          for (;;) {
            const batch = await archive.request('search_documents', { after, limit: 128, published_only: true });
            if (!batch.length) break;
            for (const row of batch) {
              const body = SearchText.normalize([row.japanese_text, row.chinese_text].join('\n'));
              documents.push({ ...row, search: body + ' ' + body.replace(/[\s·'-]/g, ''),
                titleSearch: SearchText.fields([row.original_title, row.translated_title]) });
            }
            after = batch[batch.length - 1].key;
          }
          return documents;
        })();
        archiveSearchIndex = { signature, pending };
      }
      const documents = await archiveSearchIndex.pending;
      let topics = new Map();
      try { if (deps.searchNewsTopics) topics = await deps.searchNewsTopics(query); }
      catch (error) { console.error('[news:topics:search]', error.message); }
      const indexed = new Map((data.information_list || []).map(item => [String(item.announce_id), item]));
      const hits = new Map(copy.information_list.map(item => [String(item.announce_id), { ...item, rank: 0 }]));
      for (const [id, name] of topics) {
        if (!hits.has(id) && indexed.has(id)) hits.set(id, { ...indexed.get(id), rank: 1, match_excerpt: '关联话题：' + name });
      }
      let scanned = 0;
      for (const row of documents) {
        if (++scanned % 64 === 0) await new Promise(resolve => setImmediate(resolve));
        if (!matches(row.search) && !matches(row.titleSearch)) {
          if (!/[a-z\u3040-\u30ff]/i.test(query)) continue;
          row.phoneticSearch ??= SearchText.fields([row.japanese_text, row.chinese_text]);
          if (!matches(row.phoneticSearch)) continue;
        }
        const key = row.key;
        const id = key.replace(/^official-/, '');
        if (hits.has(id) || deps.newsContent.isRemoved(key) || deps.newsContent.isListDuplicate?.(key)) continue;
        const archived = { announce_id: id, title: row.original_title, title_zh: row.translated_title, ...row.metadata };
        const item = indexed.get(id) || (edits?.rows.length ? apply(archived, key) : archived);
        let excerpt = '';
        for (const [body, prefix] of [[row.chinese_text, ''], [row.japanese_text, '原文：']]) {
          const lines = (body || '').split(/[\n。！？]/u);
          const line = lines.find(line => line && matches(SearchText.normalize(line))) ||
            (row.phoneticSearch && lines.find(line => line && SearchText.includes([line], query)));
          if (!line) continue;
          const at = Math.max(0, line.toLowerCase().indexOf(query.toLowerCase()) - 30);
          excerpt = prefix + (at ? '…' : '') + line.slice(at, at + 115).trim() + (line.length > at + 115 ? '…' : '');
          break;
        }
        hits.set(id, { ...item, rank: 2, match_excerpt: excerpt });
      }
      copy.information_list = [...hits.values()].sort((a,b) => a.rank - b.rank || String(b.post_at).localeCompare(String(a.post_at)));
    } catch (error) {
      archiveSearchIndex = null;
      copy.search_scope = 'titles';
      console.error('[news:archive:search]', error.message);
    }
    return copy;
  }

  function newsIndexOptions(data, params, options) {
    if (!deps.editorial && !params?.get('q') && !params?.has('page')) return options;
    return { ...options, ...(deps.editorial && { cacheControl: 'public, max-age=0, must-revalidate' }),
      etag: '"news-' + deps.crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex').slice(0, 12) + '"' };
  }

  function newsListing(data, params, now) {
    if (!params?.has('page')) return data;
    const type = params.get('type') || 'all';
    const range = normalizeNewsRange(params.get('range'));
    const query = params.get('q');
    const byDate = (a, b) => (newsTimestamp(b.post_at) || 0) - (newsTimestamp(a.post_at) || 0);
    let rows = data.information_list;
    if (range !== 'all') {
      const year = isNewsArchiveYear(range);
      const cutoff = now - Number(range) * 86400000;
      rows = rows.filter(item => year ? String(item.post_at).startsWith(range) : newsTimestamp(item.post_at) >= cutoff);
    }
    if (type !== 'all' && newsTypeOptions.some(option => option.value === type)) {
      rows = rows.filter(item => newsTypeOf(item) === type);
    }
    if (!query) rows = rows.slice().sort(byDate);
    const hero = [];
    if (!query && range === 'all' && type === 'all') {
      const covered = rows.filter(item => item.image && !item.image.includes('news-card-default.'));
      for (const group of ['media', 'cd', 'game']) {
        const item = covered.find(row => {
          const type = newsTypeOf(row);
          return (type === 'cd' || type === 'game' ? type : 'media') === group;
        });
        if (item) hero.push(item);
      }
    }
    const total = rows.length;
    const size = Math.max(1, Math.min(50, parseInt(params.get('page_size'), 10) || 20));
    const pages = Math.max(1, Math.ceil(total / size));
    const page = Math.min(pages, Math.max(1, parseInt(params.get('page'), 10) || 1));
    return { ...data, information_list: rows.slice((page - 1) * size, page * size),
      total, page, page_size: size, total_page_count: pages, hero };
  }

  async function handleNewsIndex(res, params) {
    reloadNewsSnapshotIfNewer();
    reloadLantisIfNewer();
    const signature = archiveSignature();
    const now = Date.now();
    deps.newsContent.reload?.();
    if (indexRepresentation && indexRepresentation.source === newsIndexCache.data &&
        indexRepresentation.lantis === lantisList && indexRepresentation.edits === deps.newsContent.edits &&
        indexRepresentation.signature === signature && now - indexRepresentation.at < 15000) {
      const filtered = newsListing(await filterNewsIndex(indexRepresentation.data, params), params, now);
      deps.sendJson(res, 200, filtered, newsIndexOptions(filtered, params, indexRepresentation.options));
      return;
    }
    const cached = newsResponseSnapshot();
    const source = newsIndexCache.data;
    if (cached) {
      cached.information_list = await archivedTitles(cached.information_list);
      const options = {
        cacheControl: "public, max-age=60, stale-while-revalidate=300",
        etag:
          '"news-' +
          deps.crypto
            .createHash("sha1")
            .update(JSON.stringify(cached))
            .digest("hex")
            .slice(0, 12) +
          '"',
      };
      indexRepresentation = { source, signature, at: now, data: cached, options, lantis: lantisList, edits: deps.newsContent.edits };
      const filtered = newsListing(await filterNewsIndex(cached, params), params, now);
      deps.sendJson(res, 200, filtered, newsIndexOptions(filtered, params, options));
      if (!deps.NO_AUTO_CRAWL && params?.get('prefetch') !== '1') {
        // CD news and official-site news backfill independently on their own TTLs.
        ensureLantisFresh();
        if (Date.now() - newsIndexCache.at >= NEWS_TTL && Date.now() >= newsRetryAfter) {
          refreshNewsIndex().catch((error) => {
            console.error(
              "[news] background refresh failed:",
              (error && error.message) || error,
            );
          });
        }
      }
      return;
    }
    if (deps.NO_AUTO_CRAWL || params?.get('prefetch') === '1') {
      deps.sendJson(res, 503, { error: "news snapshot unavailable" });
      return;
    }
    refreshNewsIndex()
      .then(async (data) => {
        const listed = await archivedTitles(data.information_list || []);
        const response = { ...data, information_list: listed };
        const filtered = newsListing(await filterNewsIndex(response, params), params, now);
        deps.sendJson(res, 200, filtered, newsIndexOptions(filtered, params, {
          cacheControl: "public, max-age=60, stale-while-revalidate=300",
        }));
      })
      .catch((error) => {
        console.error(
          "[news] refresh failed:",
          (error && error.message) || error,
        );
        deps.sendJson(res, 502, { error: "upstream news index failed" });
      });
  }

  function applyArticleEdits(data) {
    if (!data.detail) return data;
    const detail = deps.newsContent.apply(data.detail);
    if (detail.message && !(detail.translator === 'assistant' && detail.translation_state === 'complete')) {
      const key =
        "msg_" +
        deps.crypto.createHash("md5").update(detail.message).digest("hex");
      const edited = deps.newsContent.message(key);
      if (edited) detail.message_zh = edited;
    }
    return { ...data, detail };
  }

  async function withArticleTopics(key, data) {
    const result = applyArticleEdits(data);
    if (result.detail && deps.articleNewsTopics) {
      try {
        const [topics, sources] = await Promise.all([
          deps.articleNewsTopics(key), archive.request('source_links', { key, names: sourceNames }),
        ]);
        result.detail.news_topics = topics;
        if (sources?.length) result.detail.source_links = [...new Map(
          [...(result.detail.source_links || []), ...sources].map(source => [source.url, source]),
        ).values()];
      }
      catch (error) { console.error('[news:topics]', error.message); }
    }
    const peers = result.detail && deps.articleNewsStory?.(key);
    if (peers?.length) {
      try {
        const updates = await archive.request('source_story', { keys: peers });
        result.detail.story_updates = updates.filter(item => !deps.newsContent.isRemoved(articleKey(item)));
      }
      catch (error) { console.error('[news:story]', error.message); }
    }
    if (result.detail && deps.relatedNewsArticles) {
      try {
        const updates = (result.detail.story_updates || []).map(item => ({
          id: String(item.announce_id), title: item.title_zh || item.title, date: item.post_at, source_name: item.source_name,
        }));
        const recommendations = await deps.relatedNewsArticles(key);
        const signature = archiveSignature();
        const reusable = indexRepresentation?.signature === signature &&
          indexRepresentation.source === newsIndexCache.data && indexRepresentation.lantis === lantisList &&
          indexRepresentation.edits === deps.newsContent.edits && Date.now() - indexRepresentation.at < 15000;
        const rows = reusable ? indexRepresentation.data.information_list :
          await archivedTitles(newsResponseSnapshot()?.information_list || []);
        const available = new Map(rows.map(row => [String(row.announce_id), row]));
        const id = String(result.detail.announce_id);
        const type = newsTypeOf(available.get(id) || result.detail);
        const fallback = rows.slice().sort((a,b) => Number(newsTypeOf(b) === type) - Number(newsTypeOf(a) === type)
          || newsTimestamp(b.post_at) - newsTimestamp(a.post_at));
        const ids = new Set([...updates, ...recommendations].map(row => String(row.id)));
        for (const row of fallback) ids.add(String(row.announce_id));
        ids.delete(id);
        result.detail.related_news = [...ids].filter(peer => available.has(peer)).slice(0, 3).map(peer => {
          const item = available.get(peer);
          return { id: peer, date: item.post_at, title: item.title_zh, source_name: item.source_name };
        });
      } catch (error) { console.error('[news:related]', error.message); }
    }
    if (result.detail && deps.editorial) result.detail = deps.editorial.apply('news', result.detail, key);
    return result;
  }

  async function editorialBase(key) {
    if (!/^(?:(?:official|lantis)-[1-9]\d*|update-[a-z0-9-]{1,120})$/.test(key) || deps.newsContent.isRemoved(key)) return null;
    const data = await archive.request(key.startsWith('update-') ? 'get_published_source_article' : 'get', { key });
    if (data?.detail) return applyArticleEdits(data).detail;
    reloadNewsSnapshotIfNewer();
    reloadLantisIfNewer();
    const listed = newsIndexCache.data?.information_list.find(item => articleKey(item) === key) ||
      lantisNewsItems().find(item => articleKey(item) === key);
    return listed && deps.newsContent.apply(listed);
  }

  function handleNewsDetail(req, res, params) {
    const rawId = params.get("id") || "";
    if (/^update-[a-z0-9-]{1,120}$/.test(rawId))
      return params.get('status') === '1' ? serveArticleStatus(rawId, res) : serveArchivedOnly(rawId, res);
    const id = /^[1-9]\d*$/.test(rawId) && Number.isSafeInteger(Number(rawId)) ? Number(rawId) : 0;
    if (!id) {
      deps.sendJson(res, 400, { error: "missing id" });
      return;
    }
    if (params.get('status') === '1') return serveArticleStatus('official-' + id, res);
    const serve = res.archiveLoad ? (key, response, load) => fillArchive(key, load) : serveArchivedOnly;
    serve(
      "official-" + id,
      res,
      (signal, finish) => {
        deps.httpsGet(
          NEWS_DETAIL_URL + "&announce_id=" + id,
          (err, json) => {
            if (
              !err &&
              json &&
              json.detail &&
              Number(json.detail.announce_id) === 0
            ) {
              finish(404, { error: "news not found" });
              return;
            }
            if (err || !json || json.response_code !== 1) {
              finish(502, { error: "upstream detail failed" });
              return;
            }
            if (!json.detail)
              return finish(502, { error: "missing upstream detail" });
            finish(200, json);
          },
          signal,
        );
      },
      true,
    );
  }

  function ensureLantisFresh() {
    if (deps.NO_AUTO_CRAWL || deps.lantisRunning) return;
    if (Date.now() - lantisAt < LANTIS_TTL || Date.now() < lantisRetryAfter) return;
    deps.runLantisCrawl("auto");
  }

  function lantisCrawlFinished(success) {
    if (success) {
      reloadLantis();
      lantisAt = Date.now();
      lantisRetryAfter = 0;
      publishLantisMerge();
    } else {
      lantisRetryAfter = Date.now() + LANTIS_TTL;
    }
  }

  async function handleLantisNews(res) {
    reloadLantisIfNewer();
    ensureLantisFresh();
    // Serve the last complete CD snapshot immediately (same shape as the news index).
    const listed = await archivedTitles(lantisNewsItems(), false);
    const edits = deps.editorial?.snapshot();
    const items = edits?.rows.length ? listed.map(item => deps.editorial.apply('news', item, articleKey(item), edits)) : listed;
    deps.sendJson(
      res,
      200,
      { response_code: 1, information_list: items },
      {
        cacheControl: deps.editorial ? 'public, no-cache' : "public, max-age=60, stale-while-revalidate=300",
        etag:
          '"lantis-' +
          deps.crypto
            .createHash("sha1")
            .update(JSON.stringify(items))
            .digest("hex")
            .slice(0, 12) +
          '"',
      },
    );
  }

  function handleLantisDetail(req, res, params) {
    const raw = (params.get("id") || "").toString();
    const match = raw.match(/^(?:lantis-)?([1-9]\d*)$/);
    const digits = match ? match[1] : '';
    if (!digits) {
      deps.sendJson(res, 400, { error: "missing id" });
      return;
    }
    if (params.get('status') === '1') return serveArticleStatus('lantis-' + digits, res);
    const it = lantisList.find(function (x) {
      return x.id === "lantis-" + digits || x.id === raw;
    });
    const url =
      (it && it.url) || "https://umamusume.lantis.jp/news/" + digits + "/";
    const serve = res.archiveLoad ? (key, response, load) => fillArchive(key, load) : serveArchivedOnly;
    serve(
      "lantis-" + digits,
      res,
      (signal, finish) => {
        deps.httpsGetHtml(
          url,
          function (err, body) {
            if (err || !body) {
              finish(502, { error: "upstream lantis detail failed" });
              return;
            }
            const detail = {
              announce_id: "lantis-" + digits,
              title: "",
              title_zh: "",
              message: "",
              message_zh: "",
              post_at: it ? normalizeLantisDate(it.date) : "",
              image: (it && it.image) || "",
              source: "lantis",
              url: url,
            };
            try {
              Object.assign(detail, require('./news-content.js').extractLantisArticle(body, url));
            } catch (_) {
              return finish(502, { error: "unrecognized lantis article" });
            }
            finish(200, { response_code: 1, detail });
          },
          0,
          signal,
        );
      },
      true,
    );
  }

  function start() {
    if (!(deps.AUTO_CRAWL_DISABLED ?? deps.NO_AUTO_CRAWL)) {
      setTimeout(refreshArchivedNews, 10000);
      setInterval(translateArchivedNews, 15000);
      setTimeout(notifyOverdueTranslations, 60000);
      setInterval(notifyOverdueTranslations, 5 * 60 * 1000);
      setInterval(refreshArchivedNews, 30 * 60 * 1000);
    }
    try {
      lantisList = JSON.parse(deps.fs.readFileSync(LANTIS_FILE, "utf8"));
      lantisSnapshotMtime = deps.fs.statSync(LANTIS_FILE).mtimeMs;
    } catch (e) {
      lantisList = [];
    }
    try {
      const stat = deps.fs.statSync(NEWS_SNAPSHOT_FILE);
      newsSnapshotMtime = stat.mtimeMs;
      adoptNewsSnapshot(
        JSON.parse(deps.fs.readFileSync(NEWS_SNAPSHOT_FILE, "utf8")),
      );
    } catch (e) {
      /* the first successful refresh creates the snapshot */
    }
  }
  return {
    start,
    archiveRequest: (operation, args) => archive.request(operation, args),
    async publicNews() {
      const items = await archivedTitles(newsResponseSnapshot()?.information_list || lantisNewsItems(), true, true);
      const summaries = await archive.request('public_summaries');
      const { information_list } = await filterNewsIndex({ information_list: items });
      return information_list.map(item => ({ item, key: articleKey(item), ...summaries[articleKey(item)] }));
    },
    translateArchivedNews,
    notifyOverdueTranslations,
    close() { archive.close(); },
    releaseCaches() {
      if (!archive.pending.size && !archiveRefreshRunning && !translationRunning) archive.close();
      indexRepresentation = undefined;
      archiveSearchIndex = undefined;
      newsIndexCache = { at: 0, data: null };
    },
    handleNewsIndex,
    handleNewsDetail, editorialBase,
    handleLantisNews,
    handleLantisDetail,
    reloadLantis,
    lantisCrawlFinished,
    refreshNewsIndex,
    ensureLantisFresh,
    LANTIS_CRAWL_TIMEOUT,
    get lantisAt() {
      return lantisAt;
    },
    set lantisAt(value) {
      lantisAt = value;
    },
    publishLantisMerge,
  };
};
