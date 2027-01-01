(function () {
  var searchPopstate = null;
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];
    });
  }
  function syncQuery(input, render) {
    var url = new URL(window.location.href);
    var q = url.searchParams.get('q') || '';
    if (input.value !== q) input.value = q;
    if (searchPopstate) window.removeEventListener('popstate', searchPopstate);
    searchPopstate = function () {
      if (!input.isConnected) return;
      var next = new URL(window.location.href).searchParams.get('q') || '';
      if (input.value !== next) { input.value = next; render(); }
    };
    window.addEventListener('popstate', searchPopstate);
  }
  function updateQuery(input) {
    var url = new URL(window.location.href);
    if (input.value.trim()) url.searchParams.set('q', input.value.trim());
    else url.searchParams.delete('q');
    history.replaceState(Object.assign({}, history.state, {scrollY: window.scrollY}), '', url.pathname + (url.search ? url.search : ''));
  }
  var characterRender = null;
  var voiceRender = null;
  window.addEventListener('uma-character-sort', function () { if (characterRender) characterRender(); });
  window.addEventListener('uma-voice-data', function () { if (voiceRender) voiceRender(); });
  function renderIntro(root) {
    var grid = (root || document).querySelector('#cIntroGrid');
    var input = (root || document).querySelector('#cIntroSearch');
    var listBox = (root || document).querySelector('#cIntroList');
    if (!grid || !input || grid.getAttribute('data-c-inited')) return;
    grid.setAttribute('data-c-inited', '1');
    var norm = window.UmaUi.searchText;
    var search = window.UmaSearch;
    function data() {
      return (window.CHAR_INDEX && window.CHAR_INDEX.length) ? window.CHAR_INDEX : [];
    }
    const cards = new Map();
    const divider = document.createElement('li');
    divider.className = 'cio-group-title';
    divider.textContent = '非赛马娘角色';
    function render() {
      if (!grid.isConnected) { characterRender = null; return; }
      var q = norm(input.value.trim());
      var s = window.__uma_app ? window.__uma_app.charSort : 'default';
      var list = data().filter(function (c) {
        if (!q) return true;
        if (search && typeof search.includes === 'function') {
          return search.includes([c.zh, c.ja, c.en, c.cv_zh, c.cv], input.value);
        }
        return norm(c.zh).indexOf(q) >= 0 || norm(c.ja).indexOf(q) >= 0 ||
          norm(c.en).indexOf(q) >= 0 || norm(c.cv_zh).indexOf(q) >= 0 || norm(c.cv).indexOf(q) >= 0;
      });
      if (s === 'zh') { list = list.slice().sort(function (a, b) { return norm(a.zh).localeCompare(norm(b.zh), 'zh'); }); }
      else if (s === 'en') { list = list.slice().sort(function (a, b) { return norm(a.en).localeCompare(norm(b.en)); }); }
      else if (s === 'cv') { list = list.slice().sort(function (a, b) { return norm(a.cv_zh).localeCompare(norm(b.cv_zh), 'zh'); }); }
      if (q && search && search.rank) list.sort(function (a,b) { return search.rank([a.zh,a.ja,a.en,a.aliases],input.value) - search.rank([b.zh,b.ja,b.en,b.aliases],input.value); });
      var pedigreeMeta = window.CHARACTER_PEDIGREE_META || {};
      var nonUmaIds = new Set(pedigreeMeta.non_uma || []);
      var umaCharacters = list.filter(function (c) { return c.role_type !== 'human' && !nonUmaIds.has(c.id); });
      var otherCharacters = list.filter(function (c) { return c.role_type === 'human' || nonUmaIds.has(c.id); });
      list = umaCharacters.concat(otherCharacters);
      const fragment = document.createDocumentFragment();
      list.forEach(function (c, i) {
        if (otherCharacters.length && i === umaCharacters.length) {
          fragment.appendChild(divider);
        }
        const previous = cards.get(c.id);
        if (previous && previous.data === c) { fragment.appendChild(previous.element); return; }
        var li = document.createElement('li');
        var card = document.createElement('a');
        card.className = 'cio-card';
        card.href = '/zh-Hans/database/characters/' + encodeURIComponent(c.id);
        card.addEventListener('click', function (e) {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          openCharDetailGlobal(c.id);
        });
        card.style.setProperty('--color-main', c.main || '#8c83ff');
        card.style.setProperty('--color-sub', c.sub || '#ece9ff');
        var imageAttrs = (i < 2 ? ' loading="eager"' : ' loading="lazy"') + (i === 0 ? ' fetchpriority="high"' : '') + ' decoding="async"';
        card.innerHTML =
          '<dl>' +
            '<dt>' +
              (c.img || c.av ? '<div class="cio-img"><img src="' + escapeHtml(window.UmaMedia ? window.UmaMedia.preview(c.img || c.av, 480) : (c.img || c.av)) + '" alt="' + escapeHtml((c.zh || '').replace(/（[^（）]*）$/, '')) + '"' + imageAttrs + '></div>' : '<div class="cio-img cio-img-empty"><p>暂无图片</p></div>') +
              '<div class="cio-bg"><p>' + escapeHtml(c.en || c.ja || '') + '</p></div>' +
            '</dt>' +
            '<dd>' +
              '<p class="cio-name">' + escapeHtml((c.zh || '').replace(/（[^（）]*）$/, '')) + '</p>' +
              '<p class="cio-cv"><span>CV:</span>' + escapeHtml(c.cv_zh || c.cv || '') + '</p>' +
            '</dd>' +
          '</dl>' +
          '<div class="card-veil"><p>View more</p><span class="card-veil-arrow" aria-hidden="true">&gt;</span></div>';
        li.appendChild(card);
        cards.set(c.id, {data:c,element:li});
        fragment.appendChild(li);
      });
      grid.replaceChildren(fragment);
      var nodata = (root || document).querySelector('#cIntroNoData');
      if (nodata) nodata.style.display = list.length ? 'none' : 'block';
      if (listBox) listBox.classList.remove('loading');
    }
    let pendingFrame;
    input.addEventListener('input', () => {
      cancelAnimationFrame(pendingFrame);
      updateQuery(input);
      pendingFrame = requestAnimationFrame(render);
    });
    characterRender = render;
    syncQuery(input, render);
    render();
  }

  window.renderBloodGraphInDetail = renderBloodGraphInDetail;

  function renderDetail(root) {
    var box = (root || document).querySelector('#cDetailBlock');
    if (!box) return;
    function fill() {
      refreshRelIndex();
      var detail = window.__uma_app ? window.__uma_app.charDetail : null;
      if (!detail || !detail.id) return;
      if (box.getAttribute('data-d-filled') === detail.id) return;
      var d = window.CHAR_DETAIL && window.CHAR_DETAIL[detail.id];
      if (d && d.html) {
        var source = document.createElement('div');
        source.innerHTML = d.html;
        var description = source.querySelector('.uma-description');
        box.innerHTML = description && description.innerHTML.trim()
          ? '<div class="character-description">' + description.innerHTML + '</div>'
          : '';
      } else if (detail.summary_zh) {
        var fallback = document.createElement('div');
        fallback.className = 'character-description';
        var paragraph = document.createElement('p');
        paragraph.textContent = detail.summary_zh;
        fallback.appendChild(paragraph);
        box.replaceChildren(fallback);
      } else {
        box.innerHTML = '';
      }
      box.setAttribute('data-d-filled', detail.id);
    }
    fill();
  }
  window.renderCharacterDetail = renderDetail;

  /* ---------- Pedigree relationship graph below the character detail ---------- */
  var relByCid = {};
  var relSource = null;
  window.addEventListener('message', function (event) {
    var frames = document.querySelectorAll('.c-pedigree-lens-frame');
    if (!event.data) return;
    if (event.data.type === 'uma-pedigree-navigate') {
      var targetPath = String(event.data.path || '');
      var isCharacterPath = /^\/zh-Hans\/database\/(?:characters|horses)\/[^/?#]+(?:[?#].*)?$/.test(targetPath);
      var fromPedigreeFrame = Array.prototype.some.call(frames, function (frame) {
        return frame.contentWindow === event.source;
      });
      if (event.origin !== window.location.origin || !isCharacterPath || !fromPedigreeFrame || typeof window.umaNavigate !== 'function') return;
      window.umaNavigate(targetPath);
      return;
    }
    if (event.data.type !== 'uma-pedigree-height') return;
    frames.forEach(function (frame) {
      if (frame.contentWindow !== event.source) return;
      if (frame.dataset.pedigreeSample !== event.data.sample) return;
      var reportedHeight = Number(event.data.height) || 0;
      if (reportedHeight < 320 || frame.getClientRects().length === 0) return;
      var minimumHeight = window.matchMedia('(max-width: 700px)').matches ? 460 : 520;
      var height = Math.max(minimumHeight, Math.min(3200, reportedHeight));
      if (height) frame.style.height = height + 'px';
    });
  });
  function refreshRelIndex() {
    if (typeof PED_REL === 'undefined' || relSource === PED_REL) return;
    relByCid = {};
    PED_REL.forEach(function (n) { relByCid[n.cid] = n; });
    relSource = PED_REL;
  }

  function pedigreeThemeCss() {
    var dtDark = document.body && document.body.classList.contains('dt-detail-theme');
    var dtCrowned = document.body && document.body.classList.contains('dt-crowned-theme');
    return dtDark ? (
      'html,body,.lab-page,.lab-workspace,.workspace-content,.workspace-body,.graph-viewport,.graph-stage{background:' + (dtCrowned ? '#09122b' : '#070d1e') + ' !important;color:#edf6ff !important;}' +
      '.ped-node,.node-card,[class*="node"]{background:rgba(15,26,54,.92) !important;border-color:' + (dtCrowned ? 'rgba(248,212,120,.32)' : 'rgba(121,198,219,.28)') + ' !important;color:#eef7ff !important;box-shadow:0 6px 18px rgba(2,6,18,.45) !important;}' +
      '.ped-node:hover,.node-card:hover{border-color:' + (dtCrowned ? '#f8d478' : '#79c6db') + ' !important;}' +
      '.ped-name,.node-name,.horse-name,.character-link{color:#f5fbff !important;}' +
      '.ped-sub,.node-sub,.kinship,.lab-footnote{color:rgba(186,220,244,.76) !important;}' +
      'svg path,svg line{stroke:' + (dtCrowned ? 'rgba(248,212,120,.36)' : 'rgba(121,198,219,.34)') + ' !important;}' +
      '.sheet-panel,.inspector-card{background:#0b1530 !important;color:#edf6ff !important;border-color:rgba(121,198,219,.24) !important;}'
    ) : '';
  }

  function syncPedigreeTheme() {
    document.querySelectorAll('.c-pedigree-lens-frame').forEach(function (frame) {
      var style = frame.contentDocument && frame.contentDocument.getElementById('pedigree-theme');
      if (style) style.textContent = pedigreeThemeCss();
    });
  }

  document.addEventListener('uma-campaign-theme', syncPedigreeTheme);

  function renderBloodGraphInDetail(box, root, options) {
    if (!box) return;
    refreshRelIndex();

    var relation = relByCid[root];
    var message = '';
    if (relation && relation.mapping_kind === 'non_uma') {
      message = '该角色非赛马娘，无现实原型，不提供血缘关系图。';
    } else if (relation && (relation.mapping_kind === 'original' || relation.pure)) {
      message = '该角色为纯原创赛马娘，无现实原型，不提供血缘关系图。';
    }
    if (message) {
      var note = document.createElement('p');
      note.className = 'pedigree-empty';
      note.textContent = message;
      box.appendChild(note);
      return true;
    }

    if (!relation) return false;
    var lens = document.createElement('section');
    lens.className = 'c-pedigree-lens';
    var frame = document.createElement('iframe');
    var realHorse = options && options.realHorses && (window.HORSES || []).find(function (row) {
      return row.id === root || (row.cids || []).indexOf(root) !== -1;
    });
    var displayName = (realHorse && realHorse.zh) || relation.zh || root;
    var sampleId = String(root).replace(/[^a-z0-9_]/gi, '');
    frame.className = 'c-pedigree-lens-frame';
    frame.dataset.pedigreeSample = root;
    var dtPedigreeStyle = '<style id="pedigree-theme">' + pedigreeThemeCss() + '</style>';
    frame.dataset.pedigreeSelected = options && options.selected || '';
    frame.srcdoc = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<link rel="stylesheet" href="/src/web/pedigree-lab.css">' +
      dtPedigreeStyle +
      '<script>window.PEDIGREE_SAMPLE=' + JSON.stringify(sampleId) +
      ';window.PEDIGREE_EMBEDDED=true;' +
      'window.PEDIGREE_REAL_HORSES=' + JSON.stringify(Boolean(options && options.realHorses)) + ';' +
      'window.HORSES=window.parent.HORSES||[];' +
      'window.UmaMedia=window.parent.UmaMedia;' +
      'window.CHAR_INDEX=window.parent.CHAR_INDEX||[];' +
      'window.PED_REL=window.parent.PED_REL||[];<\/script>' +
      '<script defer src="/src/web/pedigree-lab.js"><\/script></head>' +
      '<body><a id="character-back-link" hidden></a><main class="lab-page">' +
      '<section class="lab-workspace" aria-label="血统关系">' +
      '<div class="workspace-content"><div class="workspace-body">' +
      '<div class="graph-viewport" id="graph-viewport" aria-label="血统关系图"><div class="graph-stage" id="graph-stage"></div></div>' +
      '</div></div></section></main>' +
      '<div class="mobile-sheet" id="mobile-sheet" aria-hidden="true">' +
      '<button type="button" class="sheet-backdrop" data-sheet-close aria-label="关闭关系详情"></button>' +
      '<section class="sheet-panel" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grip"></div><button type="button" class="sheet-close" data-sheet-close aria-label="关闭">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<div id="sheet-content"></div></section></div></body></html>';
    frame.title = displayName + '的血统关系';
    frame.loading = 'lazy';
    lens.appendChild(frame);
    box.appendChild(lens);
    return true;
  }

  function openCharDetailGlobal(id) {
    if (window.__uma_app && typeof window.__uma_app.openCharDetail === 'function') {
      window.__uma_app.openCharDetail(id);
    }
  }


  function initCharTab() {
    var tab = document.getElementById('tab-characters');
    if (tab) {
      renderIntro(tab);
      renderDetail(tab);
    }
  }

  /* ---------- Voice-actor directory ---------- */
  function renderVoiceList(root) {
    var grid = (root || document).querySelector('#vaGrid');
    var input = (root || document).querySelector('#vaSearch');
    if (!grid || !input || grid.getAttribute('data-va-inited')) return;
    grid.setAttribute('data-va-inited', '1');
    var norm = window.UmaUi.searchText;
    var search = window.UmaSearch;
    const cards = new Map();
    const pageSize = window.innerWidth <= 760 ? 12 : 24;
    let limit = pageSize;
    let previousQuery;
    function data() {
      var generated = window.__uma_app && window.__uma_app.voiceProfiles;
      if (generated && generated.length) {
        return generated.map(function (profile) {
          var identity = profile.identity || {}, photo = profile.photo || {};
          return {
            id: profile.id,
            key: identity.zh || identity.ja || profile.id,
            slug: profile.slug || profile.id,
            zh: identity.zh || identity.ja || '', ja: identity.ja || identity.zh || '',
            kana: identity.kana || '', aliases: identity.aliases || [],
            photo: photo.url || '',
            roles: (profile.roles || []).map(function (role) { return { id: role.character_id || '', zh: role.name || '', ja: role.name_ja || '', image: role.image || '', main: role.color_main || '#8c83ff' }; })
          };
        });
      }
      return [];
    }
    let currentList = [];
    let moreItem = null;
    let moreButton = null;
    function moreControl() {
      if (!moreItem) {
        moreItem = document.createElement('li');
        moreItem.className = 'va-more';
        moreButton = document.createElement('button');
        moreButton.type = 'button';
        moreButton.className = 'va-card';
        moreButton.addEventListener('click', loadMore);
        moreItem.appendChild(moreButton);
      }
      return moreItem;
    }
    function updateMoreControl(list) {
      if (list.length <= limit) return false;
      moreControl();
      moreButton.textContent = '显示更多声优（' + limit + ' / ' + list.length + '）';
      return true;
    }
    function createCard(v, i) {
      const signature = JSON.stringify(v);
      const previous = cards.get(v.id);
      if (previous && previous.signature === signature) return previous.element;
      var li = document.createElement('li');
      var card = document.createElement('a');
      card.className = 'va-card';
      card.href = '/zh-Hans/database/voice-actors/' + v.slug;
      card.style.setProperty('--color-main', v.roles[0] && v.roles[0].main ? v.roles[0].main : '#8c83ff');
      var ph = v.photo ? { img: v.photo } : null;
      var roleHtml = v.roles.map(function (role) {
        var roleImage = role.image ? '<img src="' + escapeHtml(window.UmaMedia ? window.UmaMedia.preview(role.image, 160) : role.image) + '" alt="" loading="lazy" decoding="async">' : '<span class="performer-chip-fallback" aria-hidden="true">' + escapeHtml((role.zh || '?').charAt(0)) + '</span>';
        return '<span class="performer-chip character-chip" style="--chip-color:' + escapeHtml(role.main) + '">' + roleImage + '<span>' + escapeHtml(role.zh) + '</span></span>';
      }).join('');
      var imageAttrs = (i < 2 ? ' loading="eager"' : ' loading="lazy"') + (i === 0 ? ' fetchpriority="high"' : '') + ' decoding="async"';
      var imgHtml = ph
        ? '<img class="va-card-img" src="' + escapeHtml(window.UmaMedia ? window.UmaMedia.preview(ph.img, 480) : ph.img) + '" alt="' + escapeHtml(v.zh) + '"' + imageAttrs + '>'
        : '<span class="va-ph-fb">' + escapeHtml((v.zh || v.ja || '?').charAt(0)) + '</span>';
      card.innerHTML =
        imgHtml +
        '<span class="va-card-txt">' +
          '<p class="va-name">' + escapeHtml(v.zh) + '</p>' +
          '<p class="va-kana">' + escapeHtml(v.ja) + '</p>' +
          '<span class="performer-chip-list compact va-card-roles">' + roleHtml + '</span>' +
        '</span>';
      card.addEventListener('click', function (e) {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (window.__uma_app && typeof window.__uma_app.openVa === 'function') window.__uma_app.openVa(v.slug);
      });
      li.appendChild(card);
      cards.set(v.id, {signature, element:li});
      return li;
    }
    function loadMore() {
      if (limit >= currentList.length) return;
      const start = limit;
      limit = Math.min(limit + pageSize, currentList.length);
      const fragment = document.createDocumentFragment();
      for (let i = start; i < limit; i++) fragment.appendChild(createCard(currentList[i], i));
      if (moreItem && moreItem.parentNode === grid) {
        grid.insertBefore(fragment, moreItem);
      } else {
        grid.appendChild(fragment);
      }
      if (!updateMoreControl(currentList) && moreItem && moreItem.parentNode === grid) {
        moreItem.remove();
      }
    }
    function render() {
      if (!grid.isConnected) { voiceRender = null; return; }
      var q = norm(input.value.trim());
      if (q !== previousQuery) { previousQuery = q; limit = pageSize; }
      const voices = data();
      var list = voices.filter(function (v) {
        if (!q) return true;
        if (search && typeof search.includes === 'function') {
          var values = [v.zh, v.ja, v.kana].concat(v.aliases);
          v.roles.forEach(function (role) { values.push(role.zh, role.ja); });
          return search.includes(values, input.value);
        }
        if ([v.zh, v.ja, v.kana].concat(v.aliases).some(name => norm(name).includes(q))) return true;
        for (var i = 0; i < v.roles.length; i++) {
          if ([v.roles[i].zh, v.roles[i].ja].some(name => norm(name).includes(q))) return true;
        }
        return false;
      });
      if (q && search && search.rank) list.sort(function (a,b) { return search.rank([a.zh,a.ja,a.kana,a.aliases],input.value) - search.rank([b.zh,b.ja,b.kana,b.aliases],input.value); });
      currentList = list;
      const available = new Set(voices.map(voice => voice.id));
      for (const id of cards.keys()) if (!available.has(id)) cards.delete(id);
      const fragment = document.createDocumentFragment();
      list.slice(0, limit).forEach(function (v, i) {
        fragment.appendChild(createCard(v, i));
      });
      grid.replaceChildren(fragment);
      if (updateMoreControl(list)) grid.appendChild(moreItem);
      var nodata = (root || document).querySelector('#vaNoData');
      if (nodata) nodata.style.display = list.length ? 'none' : 'block';
    }
    let pendingFrame;
    input.addEventListener('input', () => {
      cancelAnimationFrame(pendingFrame);
      updateQuery(input);
      pendingFrame = requestAnimationFrame(render);
    });
    voiceRender = function () { if (grid.isConnected) render(); else voiceRender = null; };
    syncQuery(input, render);
    render();
  }

  function initVoiceTab() {
    var tab = document.getElementById('tab-db-voice');
    if (!tab) return;
    renderVoiceList(tab);
  }

  function init() {
    initCharTab();
    initVoiceTab();
  }

  var mo = new MutationObserver(init);
  mo.observe(document.body, { childList: true, subtree: true });
  window.UmaCharacterUi = Object.freeze({ init: init });
  init();
})();
