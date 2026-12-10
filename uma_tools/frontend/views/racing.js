import { hubTemplate, directoryTemplate } from "/uma_tools/frontend/views/racing/hub-and-directory.js";
import { awardsTemplate } from "/uma_tools/frontend/views/racing/awards.js";
import { heroTemplate, profileTabTemplate } from "/uma_tools/frontend/views/racing/hero-and-profile.js";
import { tabsTemplate } from "/uma_tools/frontend/views/racing/tables-and-tabs.js";
import { entrantSheetTemplate } from "/uma_tools/frontend/views/racing/entrant-sheet.js";

export const bindings = [
  'racingHorseImage', 'racingHorseId', 'racingAwardLink', 'racingAwardYears', 'racingAwardHref', 'racingUpdateAwardUrl',
  'racingActive', 'racingKind', 'racingAccountKind', 'racingDetail', 'racingContent', 'racingList', 'racingTotal',
  'racingPage', 'racingPageCount', 'racingPages', 'racingQuery', 'racingQueryInput', 'racingTab',
  'racingRole', 'racingRow', 'racingCard', 'racingError', 'racingLoading', 'racingFilters',
  'racingFilter', 'racingLabel', 'racingTabs', 'racingHref', 'racingLink', 'racingSetTab',
  'racingSetRole', 'racingToggleRow', 'racingResultDetails', 'racingOpenCard', 'racingCloseCard',
  'racingSearch', 'racingNumber', 'racingHonor', 'loadRacingPedigree', 'characterImage', 'characterName',
  'characterColor', 'routes', 'racingHubSections', 'racingHubData',
  'racingAwardsData', 'racingAwardTab', 'racingAwardYear', 'racingAwardTitle', 'racingAwardOrg', 'racingAwardDecade', 'racingAwardDecades', 'racingAwardOrgClass', 'racingAwardQuery', 'racingAwardFiltered', 'racingAwardGroups', 'racingAwardVisibleGroups', 'racingAwardMoreCount', 'racingAwardShowMore', 'racingHallScope', 'racingHallCounts',
  'racingIsCardDirectory', 'racingListBusy', 'racingCheckPhoto', 'coverStyle', 'sampleCover',
  'racingGradeClass', 'racingWinClass', 'racingPlaceKind', 'racingSurfaceKind', 'racingMarginKind', 'racingMoneyParts',
  'racingPodium', 'racingCareerBar', 'racingHeroBadges', 'racingHorseVideos',
  'racingSimpleHonors', 'racingDetailedHonors', 'racingProfileExtraImages',
  'racingCardPedigreeFilter', 'racingToggleCardPedigreeExpand',
  'racingCardGraph', 'racingCardHoverKey', 'racingCardActiveNodeSet', 'racingCardEdgeActive',
  'racingCardSex', 'racingCardCoreFacts',
  'racingRecordQuery', 'racingRecordHorse', 'racingRecordYear', 'racingRecordDecade', 'racingRecordDecades', 'racingRecordPlace', 'racingRecordPage',
  'racingRecordOptions', 'racingRecordFiltered', 'racingRecordCount', 'racingRecords', 'racingRecordPages',
  'racingRecordSearch', 'racingRecordInput', 'racingCourseGroups', 'racingCourseSingles',
  'racingCourseGroupOpen', 'racingToggleCourseGroup', 'racingRecordHref', 'racingAnime',
  'loadRacingRoute', 'racingFactHref', 'racingCardId', 'racingCardError',
  'racingCardLoading', 'racingCardStack', 'racingCardBack',
  'racingPedigreeError', 'racingFiltered', 'racingRecordsFiltered',
  'racingSectionLabel', 'racingClearQuery', 'racingClearSearch', 'racingClearRecords',
  'racingMoney', 'racingResultMissing', 'racingCardParents', 'racingPrizesOpen', 'racingTogglePrizes',
  'racingSummaryOpen', 'racingToggleSummary', 'racingTargetId',
  'racingDirectoryTags', 'racingOriginalNameList',
  'racingThumbFallback', 'racingTrackModel', 'racingReplaySources', 'racingReferenceSources',
  'racingRecordFinishInput', 'racingFailedCover', 'racingCover',
  'racingHeroFacts', 'racingProfileFacts', 'racingProfileParagraphs', 'racingProfileChapters',
  'pedigreeStatus', 'pedigreeError',
];

export const template = `
<content-state v-if="racingTargetId && racingLoading" state="loading" subject="资料"></content-state>
<content-state v-else-if="racingError" state="error" subject="资料" retry @retry="loadRacingRoute()"></content-state>
${hubTemplate}
${awardsTemplate}
${directoryTemplate}
<article v-else-if="racingDetail && !racingLoading && !racingError" class="entity-detail horse-entity-detail racing-detail" :class="{'racing-race-detail':racingKind==='races'}">
  ${heroTemplate}
  <nav class="entity-tabs" aria-label="资料栏目">
    <button v-for="tab in racingTabs" :key="tab.id" :class="{active:racingTab===tab.id}" @click="racingSetTab(tab.id)">{{ tab.label }}</button>
  </nav>
  <content-state v-if="!racingTabs.some(tab=>tab.id===racingTab)" state="uncollected" :subject="racingSectionLabel"></content-state>
  <template v-else>
    ${profileTabTemplate}
    ${tabsTemplate}
  </template>
</article>
${entrantSheetTemplate}
`;
