import { CLEAR_SVG } from "/src/web/frontend/views/racing/hub-and-directory.js";

export const awardsTemplate = `
<section v-else-if="racingKind==='awards'" class="racing-awards-page">
  <!-- Editorial Honors Masthead -->
  <header class="racing-awards-masthead">
    <div class="racing-awards-masthead-copy">
      <span class="racing-hub-eyebrow">JAPANESE RACING HONORS</span>
      <h1>日本赛马年度表彰与殿堂</h1>
    </div>
    <dl v-if="racingAwardsData.counts" class="racing-hub-kpis">
      <div><dt>年度表彰</dt><dd class="racing-num">{{ racingNumber(racingAwardsData.counts.award) }}</dd></div>
      <div><dt>历年届次</dt><dd class="racing-num">{{ racingAwardsData.counts.years }} 届</dd></div>
      <div><dt>JRA 显彰马</dt><dd class="racing-num">{{ racingAwardsData.counts.hall }} 匹</dd></div>
    </dl>
  </header>

  <nav class="entity-tabs" aria-label="年度表彰分类">
    <button :class="{active: racingAwardTab==='award'}" @click="racingAwardTab='award';racingAwardYear='';racingAwardDecade='';racingUpdateAwardUrl()">年度表彰</button>
    <button :class="{active: racingAwardTab==='hall'}" @click="racingAwardTab='hall';racingAwardYear='';racingAwardDecade='';racingUpdateAwardUrl()">殿堂马</button>
  </nav>

  <form class="archive-toolbar racing-toolbar" @submit.prevent>
    <label class="ui-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
      <input v-model.trim="racingAwardQuery" @input="racingUpdateAwardUrl()" type="search" :placeholder="racingAwardTab==='hall' ? '搜索显彰马名或入选年份' : '搜索获奖马名、奖项、机构或年份'" aria-label="搜索年度表彰" autocomplete="off">
      <button v-if="racingAwardQuery" type="button" aria-label="清空搜索" @click.prevent="racingAwardQuery='';racingUpdateAwardUrl()">${CLEAR_SVG}</button>
    </label>
    <div class="archive-controls">
      <ui-select v-if="racingAwardTab==='award' && racingAwardsData.orgs?.length" v-model="racingAwardOrg" @update:modelValue="racingUpdateAwardUrl()" label="机构" :options="[{value:'',label:'全部'},...racingAwardsData.orgs.map(o=>({value:o,label:o}))]"></ui-select>
      <ui-select v-if="racingAwardYears.length" v-model="racingAwardYear" @update:modelValue="racingUpdateAwardUrl()" label="年份" :options="[{value:'',label:'全部'},...racingAwardYears.map(y=>({value:String(y),label:String(y)+' 年'}))]"></ui-select>
      <ui-select v-if="racingAwardTab==='award' && racingAwardsData.titles?.length" v-model="racingAwardTitle" @update:modelValue="racingUpdateAwardUrl()" label="奖项" :options="[{value:'',label:'全部'},...racingAwardsData.titles.map(t=>({value:t,label:t}))]"></ui-select>
      <button v-if="racingAwardQuery || racingAwardYear || (racingAwardTab==='award' && (racingAwardTitle || racingAwardOrg || racingAwardDecade)) || (racingAwardTab==='hall' && racingHallScope!=='all')" type="button" class="horse-link-chip" @click="racingAwardQuery='';racingAwardYear='';racingAwardTitle='';racingAwardOrg='';racingAwardDecade='';racingHallScope='all';racingUpdateAwardUrl()">重置</button>
    </div>
  </form>

  <!-- Decade Quick-Jump Strip for 72-Year Annual Awards Archive -->
  <div v-if="racingAwardTab==='award' && racingAwardDecades.length > 1" class="racing-decade-bar" role="group" aria-label="按年代筛选">
    <button type="button" :class="{active: !racingAwardDecade}" @click="racingAwardDecade='';racingAwardYear='';racingUpdateAwardUrl()">全部年代</button>
    <button v-for="dec in racingAwardDecades" :key="dec" type="button" class="racing-num" :class="{active: String(racingAwardDecade)===String(dec)}" @click="racingAwardDecade=String(dec);racingAwardYear='';racingUpdateAwardUrl()">{{ dec }}s</button>
  </div>

  <!-- Scope Filter Strip for JRA Hall of Fame (39 Horses: Prototype vs Historical Legend) -->
  <div v-if="racingAwardTab==='hall' && racingHallCounts.all > 0" class="racing-decade-bar racing-hall-scope-bar" role="group" aria-label="按档案范围筛选">
    <button type="button" :class="{active: racingHallScope==='all'}" @click="racingHallScope='all'">全部显彰马 <span class="racing-num">{{ racingHallCounts.all }}</span></button>
    <button type="button" :class="{active: racingHallScope==='prototype'}" @click="racingHallScope='prototype'">原型马档案 <span class="racing-num">{{ racingHallCounts.prototype }}</span></button>
    <button type="button" :class="{active: racingHallScope==='legend'}" @click="racingHallScope='legend'">历史名马 <span class="racing-num">{{ racingHallCounts.legend }}</span></button>
  </div>

  <content-state v-if="racingLoading && !racingAwardsData.items?.length" state="loading" subject="年度表彰"></content-state>
  <content-state v-else-if="!racingAwardFiltered.length" state="filtered" subject="表彰记录" :clear="true" @clear="racingAwardQuery='';racingAwardYear='';racingAwardTitle='';racingAwardOrg='';racingAwardDecade='';racingHallScope='all';racingUpdateAwardUrl()"></content-state>

  <!-- TAB 2: Museum-Grade JRA Hall of Fame Portrait Gallery (39/39 Official Photos, 4-Col CSS Subgrid) -->
  <div v-else-if="racingAwardTab==='hall'" class="albums-grid album-database-grid racing-hall-grid">
    <a v-for="(item,index) in racingAwardFiltered" :key="item.key" class="album-card racing-hall-card" :style="item.photo ? coverStyle({cover:item.photo, cover_tint:item.cover_tint}) : undefined" :href="item.card_id ? racingAwardHref(item.card_id) : racingHref('horses', item.horse_id)" @click="racingAwardLink($event,item)">
      <div class="racing-card-art">
        <img v-if="item.photo" class="album-cover" v-media-src="item.photo" :alt="item.horse_zh" :loading="index < 8 ? 'eager' : 'lazy'" decoding="async" @load="!item.cover_tint && sampleCover($event, item.photo)">
        <img v-else class="album-cover racing-fallback-cover" :src="racingThumbFallback(item.horse_zh, 'horse')" :alt="item.horse_zh" loading="lazy">
        <div class="card-veil" aria-hidden="true"><p>View more</p><span class="card-veil-arrow">&gt;</span></div>
      </div>
      <span v-if="item.year" class="racing-hall-year racing-num">{{ item.year }}</span>
      <div class="album-info">
        <div class="album-name">{{ item.horse_zh }}</div>
        <div class="racing-card-alt">
          <span v-if="item.horse_ja && item.horse_ja !== item.horse_zh">{{ item.horse_ja }}</span>
        </div>
        <div class="racing-card-tags">
          <span class="racing-award-badge is-gold">JRA 显彰马</span>
          <span v-if="item.horse_id" class="horse-badge">原型马档案</span>
          <span v-else-if="item.card_id" class="horse-badge">马匹资料卡</span>
        </div>
      </div>
    </a>
  </div>

  <!-- TAB 1: Structured Japanese Annual Awards Timeline (Progressive 10-Year Window + Aligned 3-Col Ledger) -->
  <div v-else class="racing-awards-timeline">
    <section v-for="group in racingAwardVisibleGroups" :key="group.year" class="racing-award-year-row">
      <div class="racing-award-year-col">
        <span class="racing-award-year racing-num">{{ group.year }}</span>
        <span class="racing-award-year-count racing-num">{{ group.items.length }} 项</span>
      </div>
      <div class="racing-award-year-body">
        <!-- Grand Champion Spotlight (annual representative horse) -->
        <div v-if="group.spotlights.length" class="racing-award-spotlights">
          <a v-for="item in group.spotlights" :key="item.key" class="racing-spotlight-card" :href="item.card_id ? racingAwardHref(item.card_id) : racingHref('horses', item.horse_id)" @click="racingAwardLink($event,item)">
            <div class="racing-spotlight-main">
              <div class="racing-spotlight-tags">
                <span class="racing-award-badge is-gold">年度代表马</span>
                <span v-if="item.organization" class="racing-org-pill" :class="racingAwardOrgClass(item.organization)">{{ item.organization }}</span>
              </div>
              <div class="racing-spotlight-horse">{{ item.horse_zh }}</div>
              <div class="racing-spotlight-sub">
                <span v-if="item.horse_ja && item.horse_ja !== item.horse_zh">{{ item.horse_ja }}</span>
                <span v-else>{{ item.horse_id ? '原型马档案' : '参赛马档案' }}</span>
              </div>
            </div>
            <div v-if="item.photo" class="racing-spotlight-photo">
              <img v-media-src="item.photo" :alt="item.horse_zh" loading="lazy">
            </div>
          </a>
        </div>

        <!-- Aligned Departmental Awards Ledger (3-Col CSS Subgrid, Zero Empty Letter Placeholders) -->
        <div v-if="group.departments.length" class="racing-award-ledger">
          <component v-for="item in group.departments" :key="item.key" :is="item.vacant ? 'div' : 'a'" class="racing-ledger-card" :class="{'is-vacant': item.vacant}" :href="item.vacant ? undefined : item.card_id ? racingAwardHref(item.card_id) : racingHref('horses', item.horse_id)" @click="!item.vacant && racingAwardLink($event,item)">
            <div class="racing-ledger-head">
              <span v-if="item.organization" class="racing-org-pill" :class="racingAwardOrgClass(item.organization)">{{ item.organization }}</span>
              <span class="racing-ledger-title">{{ item.title }}</span>
            </div>
            <div class="racing-ledger-horse">
              <span class="racing-ledger-name">{{ item.horse_zh }}</span>
              <img v-if="item.photo && !item.vacant" class="racing-ledger-thumb" v-media-src="item.photo" alt="" loading="lazy">
            </div>
            <div class="racing-ledger-alt">
              <span v-if="!item.vacant && item.horse_ja && item.horse_ja !== item.horse_zh">{{ item.horse_ja }}</span>
            </div>
          </component>
        </div>
      </div>
    </section>
    <div v-if="racingAwardMoreCount > 0" class="racing-awards-more">
      <button type="button" class="racing-awards-more-btn" @click="racingAwardShowMore(false)">加载更早年份（其余 <span class="racing-num">{{ racingAwardMoreCount }}</span> 届）</button>
      <button type="button" class="text-link racing-awards-all-btn" @click="racingAwardShowMore(true)">展开全部年份</button>
    </div>
  </div>
</section>
`;
