import { newsIndexPath, newsDetailPath, newsPageSize } from "/src/web/frontend/requests.js";
import { recentNewsRanges, newsTimestamp, newsTypeOf, newsTypeLabel, newsTypeOptions } from "/src/web/frontend/news-taxonomy.js";

/* news state and behavior; external dependencies are explicit live ports. */
export function createNews(deps) {
  const newsDateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });
  const newsItems = deps.ref([]);
  const newsTotal = deps.ref(0);
  const newsHero = deps.ref([]);

  const newsError = deps.ref("");

  const newsLoading = deps.ref(false);

  const newsRange = deps.ref("all");
  const newsRangeOptions = deps.computed(() => recentNewsRanges);

  const newsType = deps.ref("all");
  const newsQuery = deps.ref("");
  const newsTitleOnly = deps.ref(false);
  function clearNewsFilters() {
    if (newsQuery.value) newsQuery.value = '';
    else {
      newsRange.value = 'all';
      newsType.value = 'all';
    }
  }
  function excerptParts(text) {
    const query = newsQuery.value.trim();
    const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
    if (at < 0) return [text, '', ''];
    return [text.slice(0, at), text.slice(at, at + query.length), text.slice(at + query.length)];
  }

  const newsDetail = deps.ref(null);

  const newsDetailBody = deps.ref("");
  const newsLanguage = deps.ref('zh');
  function renderNewsBody() {
    const detail = newsDetail.value;
    const body = newsLanguage.value === 'ja' ? detail?.message : (detail?.message_zh || detail?.message);
    newsDetailBody.value = detail ? cleanNewsBody(body, detail.url) : '';
  }
  function setNewsLanguage(language) {
    if (!['zh', 'ja'].includes(language)) return;
    const blocks = () => [...document.querySelectorAll('.news-detail-body :is(p,h2,h3,li,figure)')].filter(el => !el.closest('.news-contents'));
    const current = blocks();
    const index = current.findIndex(el => el.getBoundingClientRect().bottom > 100);
    const top = current[index]?.getBoundingClientRect().top;
    newsLanguage.value = language;
    renderNewsBody();
    if (index >= 0 && top < 150) requestAnimationFrame(() => {
      const next = blocks()[index];
      if (next) window.scrollBy(0, next.getBoundingClientRect().top - top);
    });
  }

  const newsDetailLoading = deps.ref(false);

  const newsPage = deps.ref(1);

  let newsLoadPromise = null;
  let newsLoadPath = null;
  let newsLoadSerial = 0;

  let newsDetailRequest = null;

  let newsTranslationRequest = null;
  let newsSearchTimer = 0;

  const newsPageCount = deps.computed(() => Math.max(1, Math.ceil(newsTotal.value / newsPageSize)));
  const newsPageStart = deps.computed(() => newsTotal.value ? (newsPage.value - 1) * newsPageSize + 1 : 0);
  const newsPageEnd = deps.computed(() => Math.min(newsTotal.value, newsPage.value * newsPageSize));

  const newsPageList = deps.computed(function () {
    const total = newsPageCount.value;
    const cur = newsPage.value;
    const pages = [];
    const push = function (p) {
      if (pages.length && pages[pages.length - 1] === p) return;
      pages.push(p);
    };
    push(1);
    if (cur > 3) push("…");
    for (let p = Math.max(2, cur - 1); p <= Math.min(total - 1, cur + 1); p++)
      push(p);
    if (cur < total - 2) push("…");
    if (total > 1) push(total);
    return pages;
  });

  async function setNewsPage(p) {
    if (p === "…") return;
    const n = parseInt(p, 10);
    if (isNaN(n)) return;
    if (n < 1 || n > newsPageCount.value) return;
    newsPage.value = n;
    deps.pushUrl();
    await loadNews(false);
    await Vue.nextTick();
    const el = document.getElementById("news-list-top");
    if (el) el.scrollIntoView({ behavior: window.UmaUi.scrollBehavior(), block: "start" });
  }

  function goNewsPage(dir) {
    setNewsPage(newsPage.value + dir);
  }

  function newsDate(s) {
    if (!s) return "";
    const time = newsTimestamp(s);
    return Number.isFinite(time) ? newsDateFormatter.format(time) : s;
  }

  function newsTitle(n) {
    if (!n) return "";
    return n.title_zh || n.title || "";
  }

  function newsLink(event, id) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    return openNews(id);
  }

  function onNewsBodyClick(event) {
    const link = event.target?.closest?.('a[href^="#"]');
    if (!link) return;
    const raw = (link.getAttribute('href') || '').slice(1);
    if (!raw) return;
    let id = raw;
    try { id = decodeURIComponent(raw); } catch (_) {}
    const anchor = document.getElementById(id);
    if (!anchor) return;
    const target = anchor.closest('h1,h2,h3,h4,h5,h6') || anchor;
    event.preventDefault();
    target.scrollIntoView({ behavior: 'instant', block: 'start' });
  }

  function cleanNewsBody(html, articleUrl) {
    if (!html) return "";
    const doc = new DOMParser().parseFromString(String(html), "text/html");
    const allowedTags = new Set([
      "A",
      "P",
      "BR",
      "DIV",
      "SPAN",
      "STRONG",
      "B",
      "EM",
      "I",
      "U",
      "S",
      "UL",
      "OL",
      "LI",
      "DL",
      "DT",
      "DD",
      "BLOCKQUOTE",
      "H1",
      "H2",
      "H3",
      "H4",
      "H5",
      "H6",
      "HR",
      "TABLE",
      "THEAD",
      "TBODY",
      "TFOOT",
      "TR",
      "TH",
      "TD",
      "FIGURE",
      "FIGCAPTION",
      "PICTURE",
      "SOURCE",
      "IMG",
      "IFRAME",
    ]);
    const dangerousTags = new Set([
      "SCRIPT",
      "STYLE",
      "OBJECT",
      "EMBED",
      "FORM",
      "LINK",
      "META",
      "BASE",
    ]);
    const allowedAttrs = new Set([
      "href",
      "src",
      "srcset",
      "alt",
      "title",
      "width",
      "height",
      "loading",
      "colspan",
      "rowspan",
      "id",
      "start",
      "value",
      "type",
      "media",
      "sizes",
    ]);
    const iframeAttrs = new Set([
      "src",
      "title",
      "width",
      "height",
      "loading",
      "allow",
      "allowfullscreen",
      "frameborder",
      "referrerpolicy",
    ]);
    function safeUrl(value) {
      const normalized = String(value || "")
        .trim()
        .replace(/[\u0000-\u0020]+/g, "");
      return !/(?:^|,)(?:javascript|data|vbscript):/i.test(normalized);
    }
    function trustedVideoEmbed(value) {
      try {
        const url = new URL(String(value || ""), window.location.origin);
        const trustedHost = [
          "youtube.com",
          "www.youtube.com",
          "youtube-nocookie.com",
          "www.youtube-nocookie.com",
        ].includes(url.hostname);
        return (
          url.protocol === "https:" &&
          trustedHost &&
          /^\/embed\/[A-Za-z0-9_-]+/.test(url.pathname)
        );
      } catch (e) {
        return false;
      }
    }
    Array.from(doc.body.querySelectorAll("*")).forEach(function (el) {
      if (!allowedTags.has(el.tagName)) {
        if (dangerousTags.has(el.tagName)) el.remove();
        else el.replaceWith.apply(el, Array.from(el.childNodes));
        return;
      }
      if (
        el.tagName === "IFRAME" &&
        !trustedVideoEmbed(el.getAttribute("src"))
      ) {
        el.remove();
        return;
      }
      // Preserve source deletion marks before inline styles are removed.
      const decoration = el.style && (el.style.textDecorationLine || el.style.textDecoration);
      if (el.tagName !== "S" && /\bline-through\b/i.test(decoration || "")) {
        const deleted = doc.createElement("s");
        el.replaceWith(deleted);
        deleted.appendChild(el);
      }
      if (el.tagName === 'IMG' && !el.getAttribute('src') && el.getAttribute('data-src'))
        el.setAttribute('src', el.getAttribute('data-src'));
      if (el.tagName === 'SOURCE' && !el.getAttribute('srcset') && el.getAttribute('data-srcset'))
        el.setAttribute('srcset', el.getAttribute('data-srcset'));
      const attrs = el.tagName === "IFRAME" ? iframeAttrs : allowedAttrs;
      Array.from(el.attributes).forEach(function (attr) {
        const name = attr.name.toLowerCase();
        if (
          !attrs.has(name) ||
          ((name === "href" || name === "src" || name === "srcset") &&
            !safeUrl(attr.value))
        ) {
          el.removeAttribute(attr.name);
        }
      });
      if (el.tagName === "A" && el.hasAttribute("href") && !el.getAttribute('href').startsWith('#')) {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
      if (el.tagName === "IMG") {
        el.setAttribute("loading", "lazy");
        if (el.hasAttribute("src")) {
          const original = window.UmaMedia.original(newsImage(el.getAttribute('src')));
          if (!el.closest('picture')?.querySelector('source')) el.setAttribute('data-original', original);
          el.setAttribute("src", window.UmaMedia.preview(original, 960));
          el.setAttribute('srcset', [480, 960, 1440].map(width => window.UmaMedia.preview(original, width) + ' ' + width + 'w').join(', '));
          el.setAttribute('sizes', '(max-width: 768px) calc(100vw - 48px), (max-width: 1280px) calc(100vw - 80px), 1160px');
          el.setAttribute('decoding', 'async');
        }
      }
      if (el.tagName === 'SOURCE' && el.hasAttribute('srcset')) {
        const entries = el.getAttribute('srcset').split(',').map(entry => entry.trim().split(/\s+/));
        const ranked = entries.map(([src,descriptor]) => ({src,width:/^\d+w$/.test(descriptor || '') ? parseInt(descriptor) : Infinity}));
        const largest = ranked.sort((a,b) => b.width-a.width)[0];
        const widths = [160,480,960,1440].filter(width => width <= largest.width);
        if (widths.length) {
          const original = window.UmaMedia.original(newsImage(largest.src));
          el.setAttribute('srcset', widths.map(width => window.UmaMedia.preview(original,width)+' '+width+'w').join(', '));
          if (!el.hasAttribute('sizes')) el.setAttribute('sizes','(max-width: 768px) calc(100vw - 48px), 1160px');
        }
      }
      if (el.tagName === "IFRAME") {
        el.className = "news-embed";
        el.setAttribute("loading", "lazy");
        el.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      }
    });
    // Strip publisher-embedded TOC blocks, promo banners, and empty lists left by source markup.
    const tocLabels = new Set(['目次', '文章目录', '目录', 'table of contents', 'contents', 'index']);
    const promoPattern = /cgworld\.jp\/special\/subscription-plan|subscription-plan_banner/i;
    let articleOrigin = '';
    let articlePath = '';
    if (articleUrl) {
      try {
        const parsed = new URL(articleUrl);
        articleOrigin = parsed.origin;
        articlePath = parsed.pathname.replace(/\/+$/, '');
      } catch (_) {}
    }
    function isEmbeddedTocList(listEl) {
      if (!listEl || !['UL', 'OL'].includes(listEl.tagName)) return false;
      const items = Array.from(listEl.children).filter(c => c.tagName === 'LI');
      if (!items.length) return true;
      return items.every(li => {
        const link = li.querySelector('a[href]');
        if (!link) return !li.textContent.trim();
        const href = (link.getAttribute('href') || '').trim();
        if (href.startsWith('#')) return true;
        if (articleOrigin) {
          try {
            const target = new URL(href, articleUrl);
            if (target.hash && target.origin === articleOrigin && (!articlePath || target.pathname.startsWith(articlePath))) {
              return true;
            }
          } catch (_) {}
        }
        return false;
      });
    }
    Array.from(doc.body.querySelectorAll('figure, div, p')).forEach(el => {
      if (!el.isConnected) return;
      const hasPromo = Array.from(el.querySelectorAll('a[href], img[src], img[data-original]')).some(n =>
        promoPattern.test(n.getAttribute('href') || n.getAttribute('src') || n.getAttribute('data-original') || '')
      );
      if (hasPromo && !el.textContent.trim()) el.remove();
    });
    Array.from(doc.body.querySelectorAll('div, p, h2, h3, h4')).forEach(el => {
      if (!el.isConnected) return;
      const label = el.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
      if (!tocLabels.has(label) || el.querySelector('img, iframe')) return;
      const next = el.nextElementSibling;
      if (next && isEmbeddedTocList(next)) {
        const prev = el.previousElementSibling;
        if (prev && prev.tagName === 'HR') prev.remove();
        el.remove();
        next.remove();
        return;
      }
      const parent = el.parentElement;
      if (parent && parent.tagName === 'DIV') {
        const nestedList = parent.querySelector('ul, ol');
        if (nestedList && isEmbeddedTocList(nestedList) && parent.textContent.replace(/\s+/g, ' ').trim().toLowerCase() === label) {
          parent.remove();
        }
      }
    });
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      doc.body.querySelectorAll('li').forEach(li => {
        if (!li.textContent.trim() && !li.querySelector('img, iframe, picture')) { li.remove(); changed = true; }
      });
      doc.body.querySelectorAll('ul, ol').forEach(list => {
        if (!list.querySelector('li')) { list.remove(); changed = true; }
      });
      doc.body.querySelectorAll('p, div, figure').forEach(block => {
        if (!block.textContent.trim() && !block.querySelector('img, iframe, picture, hr, table')) { block.remove(); changed = true; }
      });
      if (!changed) break;
    }

    const headings = Array.from(doc.body.querySelectorAll('h2')).filter(node => node.textContent.trim());
    if (headings.length >= 3) {
      const contents = doc.createElement('details');
      contents.className = 'news-contents';
      if (typeof window !== 'undefined' && window.innerWidth > 700) {
        contents.setAttribute('open', '');
      }
      const summary = doc.createElement('summary');
      summary.className = 'news-contents-toggle';
      const titleGroup = doc.createElement('span');
      titleGroup.className = 'news-contents-title';
      const headingText = doc.createElement('span');
      headingText.className = 'news-contents-heading';
      headingText.textContent = '文章目录';
      const countBadge = doc.createElement('span');
      countBadge.className = 'news-contents-count';
      countBadge.textContent = headings.length + ' 节';
      titleGroup.append(headingText, countBadge);
      const chevronWrap = doc.createElement('span');
      chevronWrap.className = 'news-contents-chevron';
      chevronWrap.setAttribute('aria-hidden', 'true');
      chevronWrap.innerHTML = '<svg viewBox="0 0 20 20" fill="none"><path d="M5.5 7.75 10 12.25l4.5-4.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      summary.append(titleGroup, chevronWrap);
      const links = doc.createElement('ol');
      links.className = 'news-contents-list';
      headings.forEach((node, index) => {
        const anchor = doc.createElement('span');
        anchor.id = 'news-chapter-' + (index + 1);
        node.prepend(anchor);
        const link = doc.createElement('a');
        link.href = '#' + anchor.id;
        const num = doc.createElement('span');
        num.className = 'news-contents-index';
        num.textContent = String(index + 1).padStart(2, '0');
        const text = doc.createElement('span');
        text.className = 'news-contents-label';
        text.textContent = node.textContent;
        link.append(num, text);
        const item = doc.createElement('li');
        item.append(link);
        links.append(item);
      });
      contents.append(summary, links);
      doc.body.prepend(contents);
    }
    doc.body.querySelectorAll('table').forEach(table => {
      const wrapper = doc.createElement('div');
      wrapper.className = 'news-table-scroll';
      table.replaceWith(wrapper);
      wrapper.append(table);
    });
    return doc.body.innerHTML;
  }

  function loadNews(fresh, routeParams) {
    const params = routeParams || {
      q: newsQuery.value, range: newsRange.value, type: newsType.value, page: newsPage.value,
    };
    const path = newsIndexPath(params.q, params);
    if (newsLoadPromise && newsLoadPath === path) return newsLoadPromise;
    const serial = ++newsLoadSerial;
    newsLoadPath = path;
    newsError.value = "";
    newsLoading.value = true;
    newsLoadPromise = deps.api
      .request(path, { fresh: !!fresh })
      .then(function (d) {
        if (serial !== newsLoadSerial) return;
        newsItems.value = (d && d.information_list) || [];
        newsTotal.value = d?.total ?? newsItems.value.length;
        newsHero.value = d?.hero || [];
        newsTitleOnly.value = d?.search_scope === 'titles';
        newsLoading.value = false;
      })
      .catch(function () {
        if (serial !== newsLoadSerial) return;
        newsLoading.value = false;
        newsError.value = "新闻列表暂时无法载入，请稍后重试。";
      })
      .finally(function () {
        if (serial === newsLoadSerial) {
          newsLoadPromise = null;
          newsLoadPath = null;
        }
      });
    return newsLoadPromise;
  }

  function newsHeroCover(n) {
    if (!n?.image) return '';
    const src = newsImage(n.image);
    return window.UmaMedia?.preview?.(src, window.innerWidth <= 760 ? 480 : 960) || src;
  }

  function newsImage(value) {
    if (!value) return "";
    const base =
      newsDetail.value && newsDetail.value.source === "lantis"
        ? "https://umamusume.lantis.jp/"
        : "https://umamusume.jp/";
    try {
      const url = new URL(value, base);
      if (
        ["prd-info-umamusume.akamaized.net", "umamusume.lantis.jp"].includes(
          url.hostname,
        )
      ) {
        return "/api/news-image?url=" + encodeURIComponent(url.href);
      }
      return value;
    } catch (error) {
      return value;
    }
  }

  function cancelNewsDetailRequest() {
    if (newsTranslationRequest) newsTranslationRequest.abort();
    newsTranslationRequest = null;
    if (newsDetailRequest) clearTimeout(newsDetailRequest.timer);
    if (newsDetailRequest && newsDetailRequest.controller)
      newsDetailRequest.controller.abort();
    newsDetailRequest = null;
    newsDetailLoading.value = false;
  }

  async function pollNewsTranslation(request, detail) {
    clearTimeout(request.timer);
    newsDetailLoading.value = false;
    const pending = item => item && (item.archive_state === 'pending' || item.translation_state === 'pending');
    if (!pending(detail))
      return;
    const controller = new AbortController();
    newsTranslationRequest = controller;
    const endpoint = newsDetailPath(String(request.key));
    const statusEndpoint = newsDetailPath(String(request.key), true);
    let remaining = 120000;
    let deadline, started;
    const visibility = () => {
      if (deadline != null) {
        clearTimeout(deadline);
        remaining -= Date.now() - started;
        deadline = null;
      }
      if (!document.hidden) {
        started = Date.now();
        deadline = setTimeout(() => controller.abort(), Math.max(0, remaining));
      }
    };
    document.addEventListener('visibilitychange', visibility);
    visibility();
    try {
      while (
        !controller.signal.aborted &&
        deps.currentUrlPath().split("?")[0] === request.path
      ) {
        await new Promise((resolve) => {
          const done = () => {
            clearTimeout(timer);
            controller.signal.removeEventListener("abort", done);
            resolve();
          };
          const timer = setTimeout(done, 3000);
          controller.signal.addEventListener("abort", done, { once: true });
        });
        if (controller.signal.aborted) break;
        if (document.hidden) continue;
        try {
          const statusResponse = await fetch(
            statusEndpoint,
            { cache: "no-cache", signal: controller.signal },
          );
          if (!statusResponse.ok) continue;
          const status = await statusResponse.json();
          const current = newsDetail.value;
          if (!current) break;
          if (['archive_state', 'translation_state', 'archive_revision'].every(key => !status[key] && !current[key] || status[key] === current[key]))
            continue;
          const response = await fetch(endpoint, { cache: "no-cache", signal: controller.signal });
          if (!response.ok) continue;
          const data = await response.json();
          if (
            controller.signal.aborted ||
            deps.currentUrlPath().split("?")[0] !== request.path ||
            newsTranslationRequest !== controller
          )
            break;
          if (data.detail) {
            Object.assign(newsDetail.value, { archive_state: '', waiting_stopped: false }, data.detail);
            renderNewsBody();
          }
          if (data.detail && !pending(data.detail)) break;
        } catch {
          if (controller.signal.aborted) break;
        }
      }
    } catch (_) {
      /* The readable article remains available on a poll failure. */
    } finally {
      document.removeEventListener('visibilitychange', visibility);
      clearTimeout(deadline);
      if (newsTranslationRequest === controller) {
        newsTranslationRequest = null;
        if (newsDetail.value && deps.currentUrlPath().split('?')[0] === request.path && pending(newsDetail.value))
          newsDetail.value.waiting_stopped = true;
      }
    }
  }

  function newsDetailPlaceholder(id, source) {
    const key = String(id);
    const item =
      newsItems.value.find(function (candidate) {
        return String(candidate.announce_id) === key;
      }) || null;
    return {
      announce_id: id,
      title: (item && item.title) || "",
      title_zh: (item && item.title_zh) || "",
      post_at: (item && item.post_at) || "",
      source: source || (item && item.source) || "",
      url: (item && item.url) || "",
      image: (item && item.image) || "",
      image_big: (item && (item.image_big || item.image)) || "",
    };
  }

  function startNewsDetailRequest(id) {
    const key = String(id);
    const path = deps.routes.news(key);
    if (
      newsDetailRequest &&
      newsDetailRequest.key === key &&
      newsDetailRequest.path === path
    )
      return null;
    cancelNewsDetailRequest();
    const request = {
      key: key,
      path: path,
      controller:
        typeof AbortController !== "undefined" ? new AbortController() : null,
    };
    request.timer = setTimeout(function () {
      request.timedOut = true;
      leaveFailedNewsDetail(request, new Error("detail request timed out"));
      if (request.controller) request.controller.abort();
    }, 25000);
    newsDetailRequest = request;
    newsDetailLoading.value = true;
    return request;
  }

  function newsDetailRequestIsCurrent(request) {
    return (
      newsDetailRequest === request &&
      deps.currentUrlPath().split("?")[0] === request.path &&
      deps.activeTab.value === "news"
    );
  }

  function leaveFailedNewsDetail(request, error) {
    if (!newsDetailRequestIsCurrent(request)) return;
    console.error("[news] detail " + request.key + ": " + error.message);
    cancelNewsDetailRequest();
    newsDetailBody.value = "";
    newsError.value = /HTTP 404/.test(error.message) ? '这篇新闻不存在或已下架。' : '新闻暂时无法载入，请重试。';
  }

  function openNews(id) {
    if (!id) return;
    if (
      newsDetailRequest &&
      newsDetailRequest.key === String(id) &&
      newsDetailRequestIsCurrent(newsDetailRequest)
    )
      return newsDetailRequest.promise;
    deps.beginEntityNavigation();
    deps.clearEntityDetails("news");
    const isLantis = String(id).indexOf("lantis-") === 0;
    newsError.value = "";
    newsLanguage.value = 'zh';
    deps.activeTab.value = "news";
    newsDetail.value = newsDetailPlaceholder(id, isLantis ? "lantis" : "");
    newsDetailBody.value = "";
    deps.resetPageScroll();
    deps.pushUrl();
    const request = startNewsDetailRequest(id);
    if (!request) return newsDetailRequest && newsDetailRequest.promise;
    const requestOptions = { maxAge: 3000 };
    if (request.controller) requestOptions.signal = request.controller.signal;
    if (isLantis) {
      // Lantis CD-related item: crawl body via the proxy server.
      const item = newsDetail.value;
      request.promise = deps.api.request(
        newsDetailPath(String(id)),
        requestOptions,
      )
        .then(function (d) {
          if (!d || !d.detail || !d.detail.announce_id)
            throw new Error("no detail");
          if (!newsDetailRequestIsCurrent(request)) return;
          const dd = d.detail;
          newsDetail.value = {
            ...dd,
            announce_id: dd.announce_id,
            title: dd.title || (item && item.title) || "",
            title_zh: dd.title_zh || (item && item.title_zh) || dd.title || "",
            post_at: dd.post_at || (item && item.post_at) || "",
            source: "lantis",
            url: dd.url || (item && item.url) || "",
            image: dd.image || (item && item.image) || "",
          };
          renderNewsBody();
          pollNewsTranslation(request, dd);
        })
        .catch(function (error) {
          if (error && error.name === "AbortError") return;
          leaveFailedNewsDetail(request, error);
        })
        .finally(function () {
          clearTimeout(request.timer);
          if (newsDetailRequest === request) {
            newsDetailRequest = null;
            newsDetailLoading.value = false;
          }
        });
      return request.promise;
    }
    request.promise = deps.api.request(
      newsDetailPath(String(id)),
      requestOptions,
    )
      .then(function (d) {
        if (!d || !d.detail || !d.detail.announce_id)
          throw new Error("no detail");
        if (!newsDetailRequestIsCurrent(request)) return;
        newsDetail.value = d.detail;
        renderNewsBody();
        pollNewsTranslation(request, d.detail);
      })
      .catch(function (error) {
        if (!error || error.name !== "AbortError") {
          leaveFailedNewsDetail(request, error);
        }
      })
      .finally(function () {
        clearTimeout(request.timer);
        if (newsDetailRequest === request) {
          newsDetailRequest = null;
          newsDetailLoading.value = false;
        }
      });
    return request.promise;
  }
  function start() {
    deps.watch(
      newsRange,
      function () {
        if (!deps.restoringRoute) {
          newsPage.value = 1;
          deps.pushUrl(true);
          loadNews(false);
        }
      },
      { flush: "sync" },
    );
    deps.watch(
      newsType,
      function () {
        if (!deps.restoringRoute) {
          newsPage.value = 1;
          deps.pushUrl(true);
          loadNews(false);
        }
      },
      { flush: "sync" },
    );
    deps.watch(deps.navigationRevision, () => window.clearTimeout(newsSearchTimer), { flush: 'sync' });
    deps.watch(newsQuery, function () {
      if (!deps.restoringRoute) {
        newsPage.value = 1;
        deps.pushUrl(true);
        window.clearTimeout(newsSearchTimer);
        const path = deps.currentUrlPath();
        const revision = deps.navigationRevision.value;
        newsSearchTimer = window.setTimeout(function () {
          if (revision === deps.navigationRevision.value && deps.currentUrlPath() === path) loadNews(false);
        }, 300);
      }
    }, { flush: "sync" });
    deps.watch(
      [
        newsPageCount,
        deps.creatorPageCount,
        deps.horsePageCount,
        deps.relPageCount,
      ],
      function () {
        if (!deps.restoringRoute) deps.clampLocalPages();
      },
    );
  }
  return {
    start,
    cancelNewsDetailRequest,
    goNewsPage,
    loadNews,
    newsDate,
    newsDetail,
    newsDetailBody,
    newsLanguage,
    setNewsLanguage,
    newsDetailLoading,
    get newsDetailRequest() {
      return newsDetailRequest;
    },
    set newsDetailRequest(value) {
      newsDetailRequest = value;
    },
    newsError,
    newsTotal,
    newsTitleOnly,
    excerptParts,
    clearNewsFilters,
    newsHero,
    newsHeroCover,
    newsImage,
    newsItems,
    newsLoading,
    newsPage,
    newsPageCount,
    newsPageEnd,
    newsPageList,
    newsPageStart,
    newsQuery,
    newsRange,
    newsRangeOptions,
    newsTitle,
    newsLink,
    onNewsBodyClick,
    newsType,
    newsTypeLabel,
    newsTypeOf,
    newsTypeOptions,
    openNews,
    setNewsPage,
  };
}
