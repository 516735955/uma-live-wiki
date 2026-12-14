// Templates load only when their route is visible; the player stays mounted.
const pages = {
  news: "/uma_tools/frontend/views/news.js",
  events: "/uma_tools/frontend/views/events.js",
  songs: "/uma_tools/frontend/views/songs.js",
  creators: "/uma_tools/frontend/views/creators.js",
  voice: "/uma_tools/frontend/views/voice.js",
  albums: "/uma_tools/frontend/views/albums.js",
  characters: "/uma_tools/frontend/views/characters.js",
  anime: "/uma_tools/frontend/views/anime.js",
  staff: "/uma_tools/frontend/views/staff.js",
  horses: "/uma_tools/frontend/views/horses.js",
  venues: "/uma_tools/frontend/views/venues.js",
  racing: "/uma_tools/frontend/views/racing.js",
  links: "/uma_tools/frontend/views/links.js",
  games: "/uma_tools/frontend/views/games.js",
  "contribute-fix": "/uma_tools/frontend/views/contribute-fix.js",
  "contribute-contact": "/uma_tools/frontend/views/contribute-contact.js",
  "legal-privacy": "/uma_tools/frontend/views/legal-privacy.js",
  "legal-terms": "/uma_tools/frontend/views/legal-terms.js",
  account: "/uma_tools/frontend/views/account.js",
};
const modules = new Map();
const failures = new Map();
const scripts = new Map();
function preloadScript(url) {
  if (Date.now() - (scripts.get(url) || 0) < 300000) return;
  const link = document.createElement('link');
  link.rel = 'preload'; link.as = 'script'; link.href = url;
  link.onload = link.onerror = () => link.remove();
  document.head.append(link); scripts.set(url, Date.now());
}
export function pageNameForPath(path) {
  const parts = new URL(path, 'https://uma.invalid').pathname.split('/').filter(Boolean);
  if (parts[0] === 'zh-Hans') parts.shift();
  if (parts[0] === 'events') return 'events';
  if (parts[0] === 'music') return parts[1] || 'albums';
  if (parts[0] === 'database') {
    if (['racing','awards','race-series','races','racing-people','farms','clubs','racecourses','jockeys','trainers'].includes(parts[1]) || (parts[1] === 'horses' && parts.length === 3)) return 'racing';
    return ({'voice-actors':'voice', horses:'horses'})[parts[1]] || parts[1];
  }
  if (parts[0] === 'resources') return 'links';
  if (parts[0] === 'contribute' || parts[0] === 'legal') return parts.slice(0,2).join('-');
  return parts[0];
}
function loadPage(url, revision = 0) {
  revision = Math.max(revision, failures.get(url) || 0);
  const key = url + (revision ? '?retry=' + revision : '');
  if (!modules.has(key)) modules.set(key, import(key).catch(error => {
    modules.delete(key); failures.set(url, revision + 1); throw error;
  }));
  return modules.get(key);
}
const styles = new WeakMap();
function loadStyles(name) {
  const links = document.querySelectorAll?.('link[data-pages]') || [];
  return Promise.all(Array.from(links).filter(link => link.dataset.pages.split(' ').includes(name)).map(link => {
    if (!styles.has(link)) styles.set(link, new Promise((resolve, reject) => {
      const timer = setTimeout(() => link.onerror?.(), 15000);
      link.onload = () => { clearTimeout(timer); resolve(); };
      link.onerror = () => {
        clearTimeout(timer);
        link.onload = link.onerror = null;
        styles.delete(link);
        link.removeAttribute('href');
        reject(new Error('页面样式加载失败'));
      };
      link.rel = 'stylesheet';
      link.href = link.dataset.style;
    }));
    return styles.get(link);
  }));
}

export function preloadPage(path, options = {}) {
  const name = pageNameForPath(path);
  if (name === 'characters' || name === 'voice') {
    preloadScript('/uma_tools/character-ui.js');
    preloadScript('/data/character_index_data.js');
  }
  const url = pages[name];
  return url ? Promise.all([loadPage(url), options.prefetch ? null : loadStyles(name)]).then(([page]) => page) : Promise.resolve();
}
const loading = { template: '<content-state state="loading" subject="页面"></content-state>' };
const failure = {
  template: '<content-state state="error" subject="页面" :retry="true" @retry="retry"></content-state>',
};

export function registerPages(app) {
  for (const [name, url] of Object.entries(pages)) {
    let revision = 0;
    function createPage(reload) { return Vue.defineAsyncComponent({
      timeout: 25000,
      loadingComponent: loading,
      errorComponent: { template: failure.template, methods: { retry() { revision++; reload(); } } },
      async loader() {
        const [page] = await Promise.all([loadPage(url, revision), loadStyles(name)]);
        if (page.component) return page.component;
        return {
          template: page.template,
          mounted() {
            this.$nextTick(() => window.dispatchEvent(new CustomEvent('uma-page-rendered')));
            if (name === 'racing') this.$root.raceDomain.racingRestoreLocation();
            if (name === 'characters') {
              window.UmaCharacterUi?.init();
              this.$root.renderCharBlood();
            }
          },
          updated() { window.dispatchEvent(new CustomEvent('uma-page-rendered')); },
          setup() {
            const view = Vue.getCurrentInstance().proxy.$root;
            const race = name === 'racing' ? Vue.proxyRefs(view.raceDomain) : null;
            const bindings = Object.fromEntries(page.bindings.map(name => [
              name,
              Vue.computed({
                get: () => race && name in race ? race[name] : view[name],
                set: value => { if (race && name in race) race[name] = value; else view[name] = value; },
              }),
            ]));
            return { ...bindings, ...page.setup?.(view) };
          },
        };
      },
      onError(error, retry, fail, attempts) {
        if (attempts >= 3) { fail(); return; }
        revision += 1;
        setTimeout(retry, 500 * attempts);
      },
    }); }
    app.component(name + '-page', {
      setup() {
        const component = Vue.shallowRef();
        const reload = () => { component.value = createPage(reload); };
        reload();
        return () => Vue.h(component.value);
      },
    });
  }
}
