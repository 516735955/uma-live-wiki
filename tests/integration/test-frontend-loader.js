"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');

// The VM supplies a DOM fixture and real Vue reactivity. Only module loading is
// adapted; every state transition executes the same factory used by the browser.
function loadFrontend(context) {
  context.preloadPage = async () => {};
  context.installNavigationPrefetch = () => () => {};
  context.installUiMotion = () => () => {};
  context.installInstallPrompt = () => {};
  context.accountFeatures = { account: { user: null } };
  context.registerAccountControls = () => {};
  const directory = path.join(__dirname, "../../src/web/frontend");
  const signals = read(path.join(directory, "request-signal.js")).replace(/export function /g, "function ");
  context.timeoutSignal = vm.runInContext('(function(){' + signals + ';return timeoutSignal;})()', context, { filename: 'request-signal.js' });
  const campaignSource = read(path.join(directory, "hero-campaign.js")).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + campaignSource + ';return {DARING_TACT_HERO_CONFIG,daringTactCharacterHref,isDaringTactHeroActive,getDaringTactCrowned,setDaringTactCrowned,syncDaringTactBodyTheme,syncDaringTactRouteTheme,triggerDaringTactTransition};})()', context));
  const shaderSource = read(path.join(directory, "campaigns", "daring-tact-shaders.js")).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + shaderSource + ';return {VERT_QUAD,FRAG_FLOW,FRAG_MAIN,createGlyphAtlasCanvas,createLoreAtlasCanvas,createProgram,createTexture,createFlowFbo};})()', context));
  const particleSource = read(path.join(directory, "campaigns", "daring-tact-particles.js")).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + particleSource + ';return {createDaringTactParticles,stepDaringTactParticles};})()', context));
  const heroSource = read(path.join(directory, "daring-tact-hero.js"))
    .replace(/^import[\s\S]*?from "[^"]+";\n/gm, "")
    .replace("export const DaringTactHero", "const DaringTactHero");
  context.DaringTactHero = vm.runInContext('(function(){' + heroSource + ';return DaringTactHero;})()', context);
  const requestSource = read(path.join(directory, 'requests.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + requestSource + ';return {catalogPath,catalogPageSize,createCatalogList,newsIndexPath,newsDetailPath,newsPageSize,racingRequestPath};})()', context));
  const performers = read(path.join(directory, 'performer-groups.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + performers + ';return {castGroups,performanceGroups,groupSetlistPerformers,CastChip,PerformanceCast};})()', context));
  const wiring = read(path.join(directory, "domains.js"));
  const labels = read(path.join(directory, 'anime-labels.js')).replace(/export function /g, 'function ');
  Object.assign(context, vm.runInContext('(function(){' + labels + ';return {animeFormatLabel,animeStatusLabel,animePlatformLabel};})()', context));
  for (const [file, name] of [['anime-participation', 'createAnimeParticipation'], ['anime-music', 'createAnimeMusic']]) {
    const source = read(path.join(directory, file + '.js')).replace('export function ' + name, 'function ' + name);
    context[name] = vm.runInContext('(function(){' + source + ';return ' + name + ';})()', context, { filename: file + '.js' });
  }
  const contentStateSource = read(path.join(directory, 'content-state.js'))
    .replace('export const ContentState', 'const ContentState');
  context.ContentState = vm.runInContext('(function(){' + contentStateSource + ';return ContentState;})()', context, { filename: 'content-state.js' });
  const venueMapSource = read(path.join(directory, 'venue-map.js')).replace('export const VenueMap', 'const VenueMap');
  context.VenueMap = vm.runInContext('(function(){' + venueMapSource + ';return VenueMap;})()', context, { filename: 'venue-map.js' });
  const carouselSource = read(path.join(directory, 'feature-carousel.js')).replace('export const FeatureCarousel', 'const FeatureCarousel');
  context.FeatureCarousel = vm.runInContext('(function(){' + carouselSource + ';return FeatureCarousel;})()', context);
  const topicSource = read(path.join(directory, 'news-topics.js')).replace(/export const /g, 'const ');
  Object.assign(context, vm.runInContext('(function(){' + topicSource + ';return {NewsTopics,RelatedNews};})()', context));
  const newsTypes = read(path.join(directory, 'news-taxonomy.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + newsTypes + ';return {isNewsArchiveYear,recentNewsRanges,normalizeNewsRange,newsTimestamp,newsTypeOptions,newsTypeOf,newsTypeLabel};})()', context));
  const activitySource = read(path.join(directory, 'activity-components.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + activitySource + ';return {ActivityTime,ActivityHistory};})()', context, { filename: 'activity-components.js' }));
  const routingUrlSource = read(path.join(directory, 'domains', 'routing-url.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + routingUrlSource + ';return {buildCanonicalRoutePath,currentUrlPath,pendingLayout,routeWillBeAtomic};})()', context, { filename: 'routing-url.js' }));
  const cardGraphSource = read(path.join(directory, 'domains', 'racing-card-graph.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + cardGraphSource + ';return {buildCardPedigreeGraph};})()', context, { filename: 'racing-card-graph.js' }));
  const racingFallbackSource = read(path.join(directory, 'domains', 'racing-fallback.js')).replace(/export (const|function) /g, '$1 ');
  Object.assign(context, vm.runInContext('(function(){' + racingFallbackSource + ';return {buildMagazineFallback};})()', context, { filename: 'racing-fallback.js' }));
  const imports = Array.from(
    wiring.matchAll(
      /import\s*\{\s*(\w+)\s*\}\s*from "\/src\/web\/frontend\/domains\/([\w-]+)\.js";/g,
    ),
  );
  imports.push(['', 'createRacing', 'racing']);
  for (const [, name, file] of imports) {
    const source = read(path.join(directory, "domains", file + ".js"))
      .replace("export function " + name, "function " + name).replace(/import\s+[\s\S]*?\sfrom\s+"[^"]+";\n/g, '');
    context[name] = vm.runInContext('(function(){' + source + ';return ' + name + ';})()', context, { filename: file + '.js' });
  }
  vm.runInContext(
    wiring
      .replace(/^import .*;\n/gm, "")
      .replace("export function createDomains(env, racingFactory)", "function createDomains(env, racingFactory = createRacing)"),
    context,
    { filename: "domains.js" },
  );
  context.location = context.window.location;
  context.account = context.accountFeatures.account;
  context.openAccountModal = () => {};
  for (const name of ['player-icons', 'player-controls', 'track-drag', 'playlist-cover', 'music-library', 'music', 'music-rows', 'music-lyrics', 'playback-queue', 'immersive-player']) {
    const source = read(path.join(directory, name + '.js')).replace(/^import\s+[^;]+;\n/gm, '');
    const names = Array.from(source.matchAll(/^export (?:const|function) (\w+)/gm), match => match[1]);
    const code = '(function(){' + source.replace(/^export /gm, '') + ';return {' + names.join(',') + '};})()';
    Object.assign(context, vm.runInContext(code, context, {filename:name + '.js'}));
  }
  for (const name of ["view-model", "pages", "components"]) {
    const module = read(path.join(directory, name + ".js"))
      .replace(/^import .*;\n/gm, "")
      .replace(/export function /g, "function ");
    const exported = { 'view-model': 'createViewModel', pages: 'registerPages', components: 'registerComponents' }[name];
    context[exported] = vm.runInContext('(function(){' + module + ';return ' + exported + ';})()', context, { filename: name + '.js' });
  }
  const entry = read(path.join(__dirname, "../../src/web/app.js"))
    .replace(/^import .*;\n/gm, "");
  vm.runInContext(entry, context, { filename: "app.js" });
}
module.exports = { loadFrontend };
