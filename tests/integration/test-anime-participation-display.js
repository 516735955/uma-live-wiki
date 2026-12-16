'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../..', 'data/generated/anime-catalog.json'), 'utf8'));
const characterId = 'naritatoproad';
const units = new Map(data.units.map(unit => [unit.id, unit]));
const works = new Map(data.works.map(work => [work.id, work]));
const relationRows = data.relations
  .filter(row => row.target_type === 'character' && row.target_id === characterId)
  .map(relation => {
    const unit = relation.source_type === 'anime_unit' ? units.get(relation.source_id) : null;
    return {
      relation,
      unit,
      work: works.get(unit ? unit.work_id : relation.source_id),
    };
  })
  .filter(row => row.work && ['anime-rttt', 'anime-movie-beginning-new-era'].includes(row.work.id));

const participationSource = fs.readFileSync(path.join(__dirname, '../../src/web/frontend/anime-participation.js'), 'utf8')
  .replace('export function createAnimeParticipation', 'function createAnimeParticipation');
const participationContext = vm.createContext({ window: { UmaAnimeStaff: { compareRoles: (a, b) => a.localeCompare(b) } } });
vm.runInContext(participationSource + '\nglobalThis.createAnimeParticipation = createAnimeParticipation;', participationContext);
const computed = fn => ({ get value() { return fn(); } });
const participation = participationContext.createAnimeParticipation({
  computed,
  animeCatalog: { value: { relations: data.relations } },
  charDetail: { value: { id: characterId } },
  voiceDetail: { value: null }, songDetail: { value: null }, albumDetail: { value: null }, eventDetail: { value: null },
  findAnimeUnit: id => units.get(id),
  findAnimeWork: id => works.get(id),
  animeRowEditions: row => row.editions || (row.edition ? [row.edition] : []),
  characterName: () => '成田路', animeRelationTargetLabel: () => '', animeMusicUsageLabel: () => '',
  routes: { query: (url, params) => url + '?' + new URLSearchParams(params).toString(), anime: (id, unit) => `/anime/${id}${unit ? '/' + unit : ''}` },
});
const grouped = participation.groupAnimeParticipation(relationRows);
const rttt = grouped.find(group => group.work.id === 'anime-rttt');
const movie = grouped.find(group => group.work.id === 'anime-movie-beginning-new-era');
assert(rttt.roles.some(role => role.scopes.some(scope => scope.edition === 'film' && !scope.units.length)),
  'RTTT film credit remains represented by its confirmed work-level edition relation');
assert(rttt.roles.some(role => role.scopes.some(scope => scope.edition === 'web' && scope.units.some(unit => unit.id === 'anime-rttt-e01'))),
  'RTTT web episode credits remain individually grouped');
assert(movie.roles.some(role => role.scopes.some(scope => scope.units.some(unit => unit.id === 'anime-movie-beginning-new-era-e01'))),
  'the movie credit exposes its existing movie unit');

const registered = new Map();
const noop = {};
const context = vm.createContext({
  routes: {
    query: (url, params) => url + '?' + new URLSearchParams(params).toString(),
    anime: (id, unit) => `/anime/${id}${unit ? '/' + unit : ''}`,
  },
  window: {
    UmaUi: { UiSelect: noop, UiTableScroll: noop, UiDisclosure: noop, EntityActions: noop, AudioDock: noop },
    UmaCreatorNetwork: { CreatorNetwork: noop },
    UmaAnimeStaff: { compareRoles: () => 0, groupInstitutions: () => [] },
  },
  FeatureCarousel: noop, DaringTactHero: noop, ContentState: noop, ActivityTime: noop, ActivityHistory: noop,
  PerformanceCast: noop, CastChip: noop, VenueMap: noop, NewsTopics: noop, RelatedNews: noop,
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../src/web/vendor/vue.global.prod.js'), 'utf8'), context);
const componentsSource = fs.readFileSync(path.join(__dirname, '../../src/web/frontend/components.js'), 'utf8')
  .replace(/^import .*;\n/gm, '')
  .replace('export function registerComponents', 'function registerComponents');
vm.runInContext(componentsSource + '\nglobalThis.registerComponents = registerComponents;', context);
context.registerComponents({ component(name, definition) { registered.set(name, definition); } }, context.routes);
const component = registered.get('anime-participation');
const roleLabel = component.methods.roleLabel;
const editionGroups = component.methods.editionGroups;
const filmGroup = editionGroups.call({}, rttt).find(group => group.edition === 'film');
const filmRole = filmGroup.roles.find(role => !role.scopes[0].units.length);
assert.strictEqual(roleLabel.call({ selfCharacterId: characterId }, filmRole, rttt), '剧场版出演',
  'self-character hiding retains a readable marker for confirmed film-only work credits');
const filmHref = component.methods.editionHref.call({ section: 'characters' }, rttt.work, 'film');
assert(filmHref.includes('edition=film'), 'RTTT film edition click opens the film edition');
const webRole = rttt.roles.find(role => role.scopes.some(scope => scope.edition === 'web' && scope.units.some(unit => unit.id === 'anime-rttt-e01')));
const webScope = webRole.scopes.find(scope => scope.units.some(unit => unit.id === 'anime-rttt-e01'));
const webHref = component.methods.scopeHref.call({ section: 'characters' }, rttt.work, webScope.units[0], webScope.edition, webScope);
assert(webHref.includes('/anime/anime-rttt/anime-rttt-e01?') && webHref.includes('edition=web'),
  'RTTT episode click opens the matching web episode');
assert.strictEqual(roleLabel.call({ selfCharacterId: '' }, filmRole, rttt), filmRole.label,
  'voice and other shared-component displays retain the original role label');

const movieRole = movie.roles.find(role => role.scopes.some(scope => scope.units.length));
const movieScope = movieRole.scopes.find(scope => scope.units.length);
const movieHref = component.methods.scopeHref.call({
  section: 'characters',
}, movie.work, movieScope.units[0], movieScope.edition, movieScope);
assert(movieHref.startsWith('/anime/anime-movie-beginning-new-era?'), 'movie unit click opens the movie work detail route');
assert(movieHref.includes('section=characters'), 'movie unit click preserves the participation section');

console.log('anime participation display checks passed');
