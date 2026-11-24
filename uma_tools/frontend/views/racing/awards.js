import { CLEAR_SVG } from "/uma_tools/frontend/views/racing/hub-and-directory.js";

export const awardsTemplate = `
<section v-else-if="racingKind==='awards'" class="racing-awards-page">
  <nav class="entity-tabs" aria-label="年度表彰分类">
    <button :class="{active: racingAwardTab==='award'}" @click="racingAwardTab='award'">年度表彰</button>
    <button :class="{active: racingAwardTab==='hall'}" @click="racingAwardTab='hall'">殿堂马</button>
  </nav>

  <form class="archive-toolbar racing-toolbar" @submit.prevent>
    <label class="ui-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
      <input v-model.trim="racingAwardQuery" type="search" placeholder="搜索获奖马名、奖项或年份" aria-label="搜索年度表彰" autocomplete="off">
      <button v-if="racingAwardQuery" type="button" aria-label="清空搜索" @click.prevent="racingAwardQuery=''">${CLEAR_SVG}</button>
    </label>
    <div class="archive-controls">
      <ui-select v-if="racingAwardYears.length" v-model="racingAwardYear" label="年份" :options="[{value:'',label:'全部'},...racingAwardYears.map(y=>({value:String(y),label:String(y)+' 年'}))]"></ui-select>
      <ui-select v-if="racingAwardTab==='award' && racingAwardsData.titles?.length" v-model="racingAwardTitle" label="奖项" :options="[{value:'',label:'全部'},...racingAwardsData.titles.map(t=>({value:t,label:t}))]"></ui-select>
      <button v-if="racingAwardQuery || racingAwardYear || racingAwardTitle" type="button" class="horse-link-chip" @click="racingAwardQuery='';racingAwardYear='';racingAwardTitle=''">重置</button>
    </div>
  </form>

  <content-state v-if="racingLoading && !racingAwardsData.items?.length" state="loading" subject="年度表彰"></content-state>
  <content-state v-else-if="!racingAwardGroups.length" state="filtered" subject="表彰记录" :clear="true" @clear="racingAwardQuery='';racingAwardYear='';racingAwardTitle=''"></content-state>

  <div v-else class="racing-awards-timeline">
    <div v-for="group in racingAwardGroups" :key="group.year" class="racing-award-year-row">
      <div class="racing-award-year-col">
        <span class="racing-award-year racing-num">{{ group.year }}</span>
      </div>
      <div class="racing-award-cards">
        <a v-for="item in group.items" :key="item.key" class="racing-award-card" :class="{'is-grand': item.title==='年度代表马' || item.category==='hall'}" :href="item.vacant ? undefined : item.card_id ? racingHref('awards','',{cat:racingAwardTab==='hall'?'hall':'',year:racingAwardYear,title:racingAwardTitle,q:racingAwardQuery,card:item.card_id}) : racingHref('horses', item.horse_id)" @click="racingAwardLink($event,item)">
          <div class="racing-award-thumb">
            <img v-if="item.photo" v-media-src="item.photo" :alt="item.horse_zh" loading="lazy">
            <img v-else :src="racingThumbFallback(item.horse_zh, 'horse')" :alt="item.horse_zh">
          </div>
          <div class="racing-award-body">
            <span class="racing-award-badge" :class="{'is-gold': item.title==='年度代表马' || item.category==='hall'}">{{ item.organization ? item.organization+' · ' : '' }}{{ item.title }}</span>
            <div class="racing-award-horse">
              <img v-if="item.photo" class="racing-award-avatar" v-media-src="item.photo" alt="" :style="{'border-color': characterColor(item.cid)}">
              <span class="racing-award-name">{{ item.horse_zh }}</span>
              <span v-if="item.cid && characterName(item.cid) && characterName(item.cid) !== item.horse_zh" class="racing-award-alias">{{ characterName(item.cid) }}</span>
            </div>
          </div>
        </a>
      </div>
    </div>
  </div>
</section>
`;
