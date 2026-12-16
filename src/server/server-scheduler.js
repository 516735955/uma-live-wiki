// scheduler service. Dependencies are explicit live ports.
exports.createService = function (deps) {
  const { execFile } = require("child_process");

  const KNOWLEDGE_SCRIPT = deps.path.join(__dirname, '..', '..', 'pipelines', 'synchronization', 'sync_knowledge.py');
  const manifest = deps.path.join(deps.DATA_DIR, 'generated/catalog-manifest.json');
  const publishedAt = () => require('fs').statSync(manifest, { throwIfNoEntry: false })?.mtimeMs;

  let catalogRefreshRunning = false;
  let fullRefreshPending = false;
  let indexedAt = publishedAt();

  function runCatalogRefresh(reason) {
    if (deps.NO_AUTO_CRAWL) return;
    if (process.env.UMA_EXTERNAL_CATALOG_SYNC === '1') {
      const current = publishedAt();
      if (catalogRefreshRunning || !current || current === indexedAt) return;
      if (require('fs').existsSync(deps.path.join(deps.DATA_DIR, '.catalog-pending.json'))) return;
      catalogRefreshRunning = true;
      deps.updateNewsTopics()
        .then(() => { indexedAt = current; })
        .catch(error => console.error('[news:topic-update]', error.message))
        .finally(() => { catalogRefreshRunning = false; });
      return;
    }
    if (catalogRefreshRunning) {
      if (reason !== 'recent') fullRefreshPending = true;
      return;
    }
    catalogRefreshRunning = true;
    const previous = publishedAt();
    execFile(
      deps.PYTHON_BIN,
      reason === 'recent' ? [KNOWLEDGE_SCRIPT, '--recent'] : [KNOWLEDGE_SCRIPT],
      { windowsHide: true, timeout: 6 * 60 * 60 * 1000, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        catalogRefreshRunning = false;
        if (fullRefreshPending) {
          fullRefreshPending = false;
          runCatalogRefresh('scheduled');
        }
        if (!deps.NO_AUTO_CRAWL && publishedAt() !== previous)
          deps.updateNewsTopics().catch(error => console.error('[news:topic-update]', error.message));
        if (stdout.trim())
          console.log("[knowledge " + reason + "]\n" + stdout.trim());
        if (err)
          console.error(
            "[knowledge " + reason + "] incomplete:",
            String(stderr || err.message || "")
              .trim()
              .split("\n")
              .pop(),
          );
      },
    );
  }

  const LANTIS_SCRIPT = deps.path.join(__dirname, '..', '..', 'pipelines', 'collectors', 'crawl_lantis_news.py');

  let lantisRunning = false;
  let newsSourcesRunning = false;

  function runNewsSourceRefresh() {
    if (newsSourcesRunning || deps.NO_AUTO_CRAWL) return;
    newsSourcesRunning = true;
    execFile(deps.PYTHON_BIN, [deps.path.join(__dirname, '..', '..', 'pipelines', 'synchronization', 'sync_news_sources.py')], {
      windowsHide: true, timeout: 180000,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    }, (error, stdout, stderr) => {
      newsSourcesRunning = false;
      if (stdout.trim()) console.log('[news:sources]\n' + stdout.trim());
      if (stderr.trim()) console.error('[news:sources]', stderr.trim().slice(0, 1200));
      if (error) console.error('[news:sources] refresh incomplete');
      if (stdout.trim()) deps.updateNewsTopics()
        .then(deps.translateArchivedNews)
        .catch(failure => console.error('[news:sources]', failure.message));
    });
  }

  function runLantisCrawl(reason) {
    if (lantisRunning || deps.NO_AUTO_CRAWL) return;
    lantisRunning = true;
    const t0 = Date.now();
    execFile(
      deps.PYTHON_BIN,
      [LANTIS_SCRIPT],
      { windowsHide: true, timeout: deps.LANTIS_CRAWL_TIMEOUT, env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } },
      (err, stdout, stderr) => {
        lantisRunning = false;
        const tag = "[lantis-crawl " + reason + "]";
        if (err)
          console.log(
            tag,
            "FAILED:",
            String(stderr || err.message || "")
              .trim()
              .split("\n")
              .pop(),
          );
        else
          console.log(tag, "done in " + (((Date.now() - t0) / 1000) | 0) + "s");
        deps.lantisCrawlFinished(!err);
      },
    );
  }
  return {
    get lantisRunning() {
      return lantisRunning;
    },
    set lantisRunning(value) {
      lantisRunning = value;
    },
    runLantisCrawl,
    runCatalogRefresh,
    runNewsSourceRefresh,
  };
};
