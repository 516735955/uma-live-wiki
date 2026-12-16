/* Keep the current record and its existing section actions available on long pages,
   and orchestrate mobile tab scroll-centering, collapsible filter bars, and long cast folds. */
(function () {
  const app = document.getElementById('app');
  const bar = document.createElement('nav');
  bar.className = 'context-navigation';
  bar.setAttribute('aria-label', '当前条目与栏目');
  bar.hidden = true;
  document.body.appendChild(bar);

  const mobileQuery = window.matchMedia('(max-width: 767px)');
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DEFAULT_FILTER_LABELS = new Set(['全部', '全部类型', '发售时间', '最新公开', '默认排序', '出生日期（新→老）']);
  const CAST_SELECTORS = [
    '.album-track-list .performer-chip-list',
    'td[data-label="歌手"] .performer-chip-list',
    'td[data-label="赛马娘角色"] .performer-chip-list',
    '.event-entity-detail td.setlist-perf',
  ].join(',');

  let current = null, signature = '', pending = false, contentChanged = true;
  const boundTabs = new WeakSet();
  const lastActiveTab = new WeakMap();

  function headerHeight() {
    const header = document.querySelector('.sub-header');
    if (header && bar.parentElement !== header) header.appendChild(bar);
    if (!header && bar.parentElement !== document.body) document.body.appendChild(bar);
    const height = header ? Math.ceil(header.getBoundingClientRect().height) : 0;
    document.documentElement.style.setProperty('--context-header-height', height + 'px');
    document.documentElement.style.setProperty('--page-width', document.documentElement.clientWidth + 'px');
    return height;
  }

  function updateTabFades(el) {
    if (!el || !el.isConnected) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll <= 3) {
      el.dataset.fade = 'none';
      return;
    }
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft < maxScroll - 4;
    el.dataset.fade = left && right ? 'both' : left ? 'left' : right ? 'right' : 'none';
  }

  function centerActiveTab(tabBar, force) {
    if (!tabBar || !tabBar.isConnected) return;
    if (!boundTabs.has(tabBar)) {
      boundTabs.add(tabBar);
      tabBar.addEventListener('scroll', () => updateTabFades(tabBar), { passive: true });
    }
    updateTabFades(tabBar);
    if (!mobileQuery.matches) return;
    const active = tabBar.querySelector(':scope > button.active');
    if (!active) return;
    const prev = lastActiveTab.get(tabBar);
    if (!force && prev === active) return;
    lastActiveTab.set(tabBar, active);
    const maxScroll = tabBar.scrollWidth - tabBar.clientWidth;
    if (maxScroll <= 3) return;
    const target = Math.max(0, Math.min(maxScroll, active.offsetLeft - (tabBar.clientWidth - active.offsetWidth) / 2));
    tabBar.scrollTo({ left: target, behavior: prev && !reducedMotion() ? 'smooth' : 'auto' });
    requestAnimationFrame(() => updateTabFades(tabBar));
  }

  function syncMobileFilterBars() {
    const toolbars = app.querySelectorAll('.archive-toolbar');
    toolbars.forEach((toolbar) => {
      const controls = toolbar.querySelector(':scope > .archive-controls');
      const search = toolbar.querySelector(':scope > .ui-search');
      if (!controls || !search) return;
      const visibleSelects = Array.from(controls.querySelectorAll(':scope > .ui-select-control'))
        .filter((el) => el.style.display !== 'none');
      const shouldCollapse = visibleSelects.length >= 3;
      toolbar.classList.toggle('has-mobile-filter-drawer', shouldCollapse);
      let toggle = toolbar.querySelector(':scope > .mobile-filter-toggle');
      if (!shouldCollapse) {
        if (toggle) toggle.remove();
        toolbar.classList.remove('mobile-filters-open');
        return;
      }
      if (!toggle) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'mobile-filter-toggle';
        toggle.innerHTML =
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>' +
          '<span class="mobile-filter-label">筛选</span>' +
          '<em class="mobile-filter-badge" hidden>0</em>';
        toggle.addEventListener('click', () => {
          const next = !toolbar.classList.contains('mobile-filters-open');
          toolbar.classList.toggle('mobile-filters-open', next);
          toggle.setAttribute('aria-expanded', String(next));
          requestAnimationFrame(headerHeight);
        });
        search.insertAdjacentElement('afterend', toggle);
      }
      let activeCount = 0;
      visibleSelects.forEach((sel) => {
        const text = (sel.querySelector('.ui-select-trigger > span')?.textContent || '').trim();
        if (text && !DEFAULT_FILTER_LABELS.has(text)) activeCount += 1;
      });
      const badge = toggle.querySelector('.mobile-filter-badge');
      if (badge) {
        if (badge.textContent !== String(activeCount)) badge.textContent = String(activeCount);
        badge.hidden = activeCount === 0;
      }
      toggle.classList.toggle('has-active', activeCount > 0);
      toggle.setAttribute('aria-expanded', String(toolbar.classList.contains('mobile-filters-open')));
    });
  }

  function syncMobileCastFolds() {
    if (!mobileQuery.matches) return;
    const containers = app.querySelectorAll(CAST_SELECTORS);
    containers.forEach((container) => {
      if (container.closest('.event-entity-detail td.setlist-perf') && !container.matches('td.setlist-perf')) return;
      const chipHost = container.matches('td.setlist-perf')
        ? (container.querySelector('.performer-chip-list, .perf-list') || container)
        : container;
      const chips = Array.from(chipHost.querySelectorAll(':scope > .performer-chip, :scope > .perf-item, :scope > .setlist-performer-link, :scope > a.performer-chip'));
      if (chips.length <= 8) {
        if (chipHost.classList.contains('mobile-cast-collapsible')) {
          chipHost.classList.remove('mobile-cast-collapsible', 'is-expanded');
          if (chipHost.nextElementSibling?.classList.contains('mobile-cast-toggle')) chipHost.nextElementSibling.remove();
        }
        return;
      }
      if (!chipHost.classList.contains('mobile-cast-collapsible')) {
        chipHost.classList.add('mobile-cast-collapsible');
        if (!chipHost.dataset.castExpanded) chipHost.dataset.castExpanded = 'false';
      }
      let btn = chipHost.nextElementSibling;
      if (!btn || !btn.classList.contains('mobile-cast-toggle')) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mobile-cast-toggle';
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const expanded = chipHost.dataset.castExpanded === 'true';
          chipHost.dataset.castExpanded = expanded ? 'false' : 'true';
          chipHost.classList.toggle('is-expanded', !expanded);
          const count = Number(btn.dataset.count) || chips.length;
          btn.textContent = !expanded ? '收起阵容' : `展开全部 ${count} 位`;
          btn.setAttribute('aria-expanded', String(!expanded));
        });
        chipHost.insertAdjacentElement('afterend', btn);
      }
      const isExpanded = chipHost.dataset.castExpanded === 'true';
      btn.dataset.count = String(chips.length);
      chipHost.classList.toggle('is-expanded', isExpanded);
      const label = isExpanded ? '收起阵容' : `展开全部 ${chips.length} 位`;
      if (btn.textContent !== label) btn.textContent = label;
      btn.setAttribute('aria-expanded', String(isExpanded));
    });
  }

  function syncNavOverlayState() {
    const hasOpenNav = Boolean(document.querySelector('.site-nav-sub .site-nav-item.open'));
    document.body.classList.toggle('mobile-nav-open', mobileQuery.matches && hasOpenNav);
  }

  function sync() {
    pending = false;
    if (contentChanged) {
      contentChanged = false;
      syncNavOverlayState();
      if (mobileQuery.matches) {
        syncMobileFilterBars();
        syncMobileCastFolds();
      }
      app.querySelectorAll('.entity-tabs').forEach((tabBar) => centerActiveTab(tabBar, false));
    }

    const detail = app.querySelector('.entity-detail');
    const hero = detail?.querySelector('.entity-hero');
    const height = headerHeight();
    if (hero !== current) {
      current = hero; signature = ''; bar.hidden = true;
      document.body.classList.remove('has-context-nav');
    }
    if (!hero) {
      document.body.classList.remove('has-context-nav');
      return;
    }
    const title = hero.querySelector('h1')?.textContent.trim() || '';
    const image = hero.querySelector('.entity-cover img');
    const tabBar = detail.querySelector('.entity-tabs');
    const tabs = Array.from(tabBar?.querySelectorAll(':scope > button') || []);
    const shouldHide = (tabBar || hero).getBoundingClientRect().bottom > height;
    bar.hidden = shouldHide;
    document.body.classList.toggle('has-context-nav', mobileQuery.matches && !shouldHide);
    const next = JSON.stringify([title, image?.src, ...tabs.map((tab) => [tab.textContent.trim(), tab.classList.contains('active')])]);
    if (next === signature) {
      if (!bar.hidden) {
        const ctxSections = bar.querySelector('.context-sections');
        if (ctxSections) centerActiveTab(ctxSections, false);
      }
      return;
    }
    signature = next;
    const focused = bar.contains(document.activeElement) ? document.activeElement.textContent.trim() : '';
    const identity = document.createElement('button');
    identity.type = 'button'; identity.className = 'context-identity';
    identity.setAttribute('aria-label', '返回' + title + '顶部');
    if (image) {
      const preview = document.createElement('img');
      preview.src = image.src; preview.alt = ''; identity.appendChild(preview);
    }
    const label = document.createElement('span'); label.textContent = title;
    identity.appendChild(label);
    identity.onclick = () => hero.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    const actions = document.createElement('div'); actions.className = 'context-sections';
    tabs.forEach((tab) => {
      const button = document.createElement('button'); button.type = 'button';
      button.textContent = tab.textContent.trim();
      button.classList.toggle('active', tab.classList.contains('active'));
      button.setAttribute('aria-pressed', String(tab.classList.contains('active')));
      button.onclick = () => {
        tab.click();
        requestAnimationFrame(() => {
          let section = tabBar.nextElementSibling;
          while (section && !section.getClientRects().length) section = section.nextElementSibling;
          section?.scrollIntoView({
            behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start'
          });
        });
      };
      actions.appendChild(button);
    });
    bar.replaceChildren(identity, actions);
    centerActiveTab(actions, true);
    if (focused) Array.from(bar.querySelectorAll('button')).find((button) => button.textContent.trim() === focused)?.focus({ preventScroll: true });
  }

  function schedule() { if (!pending) { pending = true; requestAnimationFrame(sync); } }
  function refreshContent() { contentChanged = true; schedule(); }
  new MutationObserver(refreshContent).observe(app, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'src'] });
  window.addEventListener('uma-page-rendered', () => {
    refreshContent();
    requestAnimationFrame(() => {
      app.querySelectorAll('.entity-tabs').forEach((tabBar) => centerActiveTab(tabBar, true));
    });
  });
  addEventListener('resize', () => {
    current = null;
    app.querySelectorAll('.entity-tabs').forEach((tabBar) => centerActiveTab(tabBar, true));
    refreshContent();
  });
  addEventListener('scroll', schedule, { passive: true });
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--context-navigation-height', bar.offsetHeight + 'px');
  }).observe(bar);
  schedule();
})();
