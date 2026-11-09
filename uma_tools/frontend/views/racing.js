export const bindings = ['racingActive','racingKind','racingDetail','racingContent','racingList','racingTotal','racingPage','racingPageCount','racingPages','racingQuery','racingTab','racingRole','racingRow','racingCard','racingError','racingLoading','racingFilters','racingFilter','racingLabel','racingTabs','racingHref','racingLink','racingSetTab','racingSetRole','racingToggleRow','racingResultDetails','racingOpenCard','racingCloseCard','racingSearch','racingNumber','racingHonor','loadRacingPedigree','characterImage','characterColor','routes'];
const winnerCell = `<a v-if="row.winner_id" class="text-link" :href="racingHref('horses',row.winner_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.winner }}</a>
            <button v-else-if="row.winner_card_id" class="text-link" @click="racingOpenCard(row.winner_card_id)">{{ row.winner }}</button>
            <template v-else>{{ row.winner }}</template>`;
const recordTable = rows => `
<ui-table-scroll v-if="${rows}.length">
  <table class="horse-table racing-record-table">
    <thead>
      <tr><th>{{ racingKind==='events'?'比赛日期':'日期' }}</th><th v-if="racingKind==='events'">冠军</th><th v-else>比赛</th><th>{{ racingKind==='people'?'原型马':racingKind==='courses'?'冠军':'赛马场' }}</th><th>级别</th><th>距离</th><th v-if="!['courses','events'].includes(racingKind)">名次</th><th v-if="racingKind!=='people'">骑手</th><th v-if="racingKind==='horses'">赏金</th></tr>
    </thead>
    <tbody>

      <tr v-for="row in ${rows}" :key="row.id || row.race_id || row.record_id">
        <td><template v-if="racingKind==='events'"><a class="text-link racing-edition-date" :href="racingRecordHref(row)" @click="racingLink($event,$event.currentTarget.href)">{{ row.date }}<span aria-hidden="true">→</span></a><span v-if="row.race && row.race!==racingContent.zh" class="racing-edition-name">{{ row.race }}</span></template><template v-else>{{ row.date }}</template></td>
        <td v-if="racingKind==='events'">${winnerCell}</td>
        <td v-if="racingKind!=='events'">
          <a v-if="row.id || row.race_id" class="text-link" :href="racingRecordHref(row)" @click="racingLink($event,$event.currentTarget.href)">{{ row.race }}</a>
          <a v-else-if="row.source_url" class="text-link" :href="row.source_url" target="_blank" rel="noopener" :aria-label="row.race+' · 外部来源'">{{ row.race }} ↗</a>
          <template v-else>{{ row.race }}</template>
          <span v-if="racingKind==='horses' && !row.id && !row.race_id" class="racing-edition-name">全场赛果暂缺</span>
        </td>
        <td v-if="racingKind==='people'"><a class="text-link" :href="racingHref('horses',row.horse_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.horse }}</a></td>
        <td v-else-if="racingKind==='courses'">${winnerCell}</td>
        <td v-else><a v-if="row.course_id" class="text-link" :href="racingHref('courses',row.course_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.course }}</a><template v-else>{{ row.course }}</template></td>
        <td>{{ row.grade || '—' }}</td>
        <td>{{ row.distance_text || (row.distance ? racingNumber(row.distance)+' 米' : '—') }}</td>
        <td v-if="!['courses','events'].includes(racingKind)">{{ row.place }}</td>
        <td v-if="racingKind!=='people'"><a v-if="row.jockey_id" class="text-link" :href="racingHref('people',row.jockey_id,{role:'jockey'})" @click="racingLink($event,$event.currentTarget.href)">{{ row.jockey }}</a><template v-else>{{ row.jockey }}</template></td>
        <td v-if="racingKind==='horses'" class="num">{{ racingMoney(row.earnings,row.earnings_currency,row.earnings_unit,racingResultMissing(row)) }}</td></tr>
    </tbody>
  </table>
</ui-table-scroll>
`;
export const template = `
<content-state v-if="racingTargetId && racingLoading" state="loading" subject="资料"></content-state>
<content-state v-else-if="racingError" state="error" subject="资料" retry @retry="loadRacingRoute()"></content-state>
<template v-if="!racingTargetId">
  <form class="archive-toolbar" @submit.prevent="racingSearch()">
    <label class="ui-search">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="7"/>
        <path d="m20 20-4-4"/>
      </svg>
      <input v-model.trim="racingQuery" type="search" :placeholder="['events','races'].includes(racingKind)?'搜索赛事、年份或比赛名称':'搜索名称、原名或关联赛马娘'" aria-label="搜索资料">
    </label>
    <div class="archive-controls">
      <ui-select v-for="(title,key) in {country:'国家／地区',region:'所在地',grade:'级别',surface:'场地',distance:'距离',type:'类型',status:'状态',affiliation:'所属'}" v-show="racingFilters[key]?.length" :key="key" v-model="racingFilter[key]" :label="title" :options="[{value:'',label:'全部'},...(racingFilters[key]||[]).map(value=>({value:String(value),label:String(value)}))]" @update:modelValue="racingSearch()">
      </ui-select>
      <button type="submit" class="horse-link-chip">搜索</button>
    </div>
  </form>
  <content-state v-if="racingLoading" state="loading" subject="资料"></content-state><content-state v-else-if="!racingList.length && !racingMatches.length && !racingError" :state="racingFiltered?'filtered':'uncollected'" subject="资料" :clear="racingFiltered" @clear="racingClearSearch()"></content-state>
  <div v-else-if="!racingError" class="horse-list racing-directory">
    <a v-for="item in racingList" :key="item.id" class="horse-row" :class="{'racing-text-row':['events','races'].includes(racingKind)&&!item.photo}" :href="racingHref(racingKind,item.id,{role:racingRole})" @click="racingLink($event,$event.currentTarget.href)">
      <span v-if="item.photo || !['events','races'].includes(racingKind)" class="horse-thumb" :class="{'racing-logo-thumb':item.image_type==='logo','racing-logo-light':item.image_tone==='light'}">
        <img v-if="item.photo" v-media-src="item.photo" :alt="item.zh" loading="lazy" @error="item.photo=''">
        <i v-else>{{ item.zh?.slice(0,1) }}</i>
      </span>
      <span class="horse-row-main">
        <b><template v-if="racingKind==='races'">{{ item.date }} · </template>{{ item.zh }}</b>
        <span v-if="racingOriginalNames(item)" class="horse-row-ja">{{ racingOriginalNames(item) }}</span>
        <span class="horse-row-meta">{{ racingDirectoryMeta(item) }}</span>
      </span>
      <span class="horse-row-go">{{ racingKind==='events'?'历届比赛':racingKind==='races'?'赛果':'查看' }} <em>→</em>
      </span>
    </a>
  </div>
  <div v-if="racingPageCount>1 && !racingLoading && !racingError" class="ui-pager">
    <span>{{ (racingPage-1)*30+1 }}–{{ Math.min(racingPage*30,racingTotal) }} / {{ racingTotal }}</span>
    <div>
      <button :disabled="racingPage<=1" @click="racingSearch(racingPage-1)">上一页</button>
      <button v-for="(page,index) in racingPages" :key="index" :disabled="page==='…'" :class="{active:page===racingPage}" @click="racingSearch(page)">{{ page }}</button>
      <button :disabled="racingPage>=racingPageCount" @click="racingSearch(racingPage+1)">下一页</button>
    </div>
  </div>
  <section v-if="racingMatches.length && !racingLoading && !racingError" class="racing-search-results">
    <h2>具体比赛</h2>
    <div class="horse-list">
      <a v-for="race in racingMatches" :key="race.id" class="horse-row racing-text-row" :href="racingHref('races',race.id)" @click="racingLink($event,$event.currentTarget.href)">
        <span class="horse-row-main"><b>{{ race.date }} · {{ race.zh }}</b><span class="horse-row-meta">{{ [race.course_name,race.grade,race.surface,race.distance_text || (race.distance ? racingNumber(race.distance)+' 米' : '')].filter(Boolean).join(' · ') }}</span></span>
        <span class="horse-row-go">赛果 →</span>
      </a>
    </div>
    <a v-if="racingMatchesTotal>racingMatches.length" class="text-link" :href="racingHref('races','',{q:racingQuery,...racingFilter})" @click="racingLink($event,$event.currentTarget.href)">查看全部 {{ racingMatchesTotal }} 场比赛 →</a>
  </section>
</template>
<article v-else-if="racingDetail && !racingLoading && !racingError" class="entity-detail racing-detail" :class="{'horse-entity-detail':racingKind==='horses','racing-race-detail':racingKind==='races'}">
  <div class="entity-hero" :class="{'entity-hero-text':!racingContent.photo}">
    <div v-if="racingContent.photo" class="entity-cover horse-cover" :class="{'portrait-cover':racingKind==='people','event-cover':racingKind==='courses'||racingKind==='farms','racing-logo-cover':racingContent.image_type==='logo','racing-logo-light':racingContent.image_tone==='light'}">
      <img v-if="racingFailedCover!==racingContent.photo" v-media-src="racingContent.photo" :alt="racingCover.label" :data-original="racingCover.original" :data-source="racingCover.source" fetchpriority="high" @error="racingFailedCover=racingContent.photo">
      <button v-else class="text-link racing-cover-retry" @click="racingFailedCover=''">重新加载图片</button>
    </div>
    <div class="entity-intro">
      <div class="racing-heading">
        <h1>{{ racingKind==='races' && racingContent.date ? racingContent.date.slice(0,4)+'年 '+racingContent.zh : racingContent.zh }}</h1>
        <p v-if="racingOriginalNames(racingContent)" class="entity-reading">{{ racingOriginalNames(racingContent) }}</p>
      </div>
      <p v-if="racingContent.description" class="horse-paragraph">{{ racingContent.description }}</p>
      <dl v-if="racingHeroFacts.length" class="entity-meta">
        <div v-for="fact in racingHeroFacts" :key="fact[0]">
          <dt>{{ fact[0] }}</dt>
          <dd>
            <a v-if="racingFactHref(fact[0])" class="text-link" :href="racingFactHref(fact[0])" @click="racingLink($event,$event.currentTarget.href)">{{ fact[1] }}</a>
            <template v-else>{{ fact[1] }}</template>
          </dd>
        </div>
      </dl>
      <div v-if="racingContent.roles?.length>1" class="anime-version-switch" role="group" aria-label="人物身份">
        <button v-for="role in racingContent.roles" :key="role" :aria-pressed="racingRole===role" :class="{active:racingRole===role}" @click="racingSetRole(role)">{{ role==='jockey'?'骑手':'调教师' }}</button>
      </div>
      <div v-if="racingKind==='horses' && racingContent.cids?.length" class="performer-chip-list compact">
        <a v-for="cid in racingContent.cids" :key="cid" class="performer-chip character-chip" :style="{'--chip-color':characterColor(cid)}" :href="routes.characters(cid)" @click="racingLink($event,$event.currentTarget.href)">
          <img v-media-src="characterImage(cid)" alt="">
          <span>{{ characterName(cid) }}</span>
        </a>
      </div>
      <div v-if="racingContent.honors?.length" class="horse-awards">
        <button v-for="honor in racingContent.honors.filter(h=>h.featured).slice(0,3)" :key="honor.id" class="horse-award-chip" @click="racingHonor(honor.id)">{{ honor.title }}</button>
      </div>
      <div v-if="racingReplaySources.length" class="hero-chip-row">
        <template v-for="source in racingReplaySources" :key="source.url">
          <form v-if="source.method==='POST'" :action="source.url" method="post" target="_blank" class="racing-source-form">
            <input v-for="field in source.fields" :key="field[0]" type="hidden" :name="field[0]" :value="field[1]">
            <button type="submit" class="horse-link-chip">{{ source.label }} ↗</button>
          </form>
          <a v-else class="horse-link-chip" :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.label }} ↗</a>
        </template>
      </div>
    </div>
  </div>
  <nav v-if="racingKind!=='races' || racingTabs.length>1" class="entity-tabs" aria-label="资料栏目"><button v-for="tab in racingTabs" :key="tab.id" :class="{active:racingTab===tab.id}" @click="racingSetTab(tab.id)">{{ tab.label }}</button></nav>
  <content-state v-if="!racingTabs.some(tab=>tab.id===racingTab)" state="uncollected" :subject="racingSectionLabel"></content-state>
  <template v-else>
    <section v-if="racingTab==='profile'" class="entity-section">
      <dl v-if="racingProfileFacts.length" class="profile-facts">
        <div v-for="fact in racingProfileFacts" :key="fact[0]">
          <dt>{{ fact[0] }}</dt>
          <dd>
            <a v-if="racingFactHref(fact[0])" class="text-link" :href="racingFactHref(fact[0])" @click="racingLink($event,$event.currentTarget.href)">{{ fact[1] }}</a>
            <template v-else>{{ fact[1] }}</template>
          </dd>
        </div>
      </dl>
      <template v-for="(section,index) in racingProfileParagraphs" :key="index">
        <h2 v-if="section.title" class="racing-section-title">{{ section.title }}</h2>
        <p class="horse-paragraph">{{ section.text || section }}</p>
        <figure v-if="racingProfileImages[index]" class="racing-profile-image">
          <img v-if="!racingProfileImages[index].unavailable" class="image-view-trigger" v-media-src="racingProfileImages[index].url" :data-original="racingProfileImages[index].original || racingProfileImages[index].url" :data-source="racingProfileImages[index].source" :alt="racingProfileImages[index].label" loading="lazy" @error="racingProfileImages[index].unavailable=true">
          <content-state v-else state="error" subject="图片" retry @retry="racingProfileImages[index].unavailable=false"></content-state>
          <figcaption>{{ racingProfileImages[index].label }}<span v-if="racingProfileImages[index].credit"> · {{ racingProfileImages[index].credit }}</span></figcaption>
        </figure>
      </template>
      <template v-if="racingContent.facilities?.length">
        <div class="section-toolbar">
          <span class="credit-role-tag">繁育与养老设施</span>
        </div>
        <div class="horse-list">
          <a v-for="facility in racingContent.facilities" :key="facility.id" class="horse-row" :href="racingHref('farms',facility.id)" @click="racingLink($event,$event.currentTarget.href)">
            <span class="horse-row-main">
              <b>{{ facility.zh }}</b>
              <span class="horse-row-meta">{{ [facility.relation,facility.period].filter(Boolean).join(' · ') }}</span>
            </span>
            <span class="horse-row-go">牧场 →</span>
          </a>
        </div>
      </template>
      <template v-if="racingContent.silks?.length">
        <div class="section-toolbar">
          <span class="credit-role-tag">胜负服</span>
        </div>
        <div class="racing-silks">
          <figure v-for="silk in racingContent.silks" :key="silk.url">
            <img class="image-view-trigger" v-media-src="silk.url" :data-original="silk.url" :data-source="silk.source" :alt="silk.owner+'的胜负服'">
            <figcaption>
              <span v-if="silk.owner">马主：{{ silk.owner }}</span>
              <a class="text-link" :href="silk.source" target="_blank" rel="noopener">来源 ↗</a>
            </figcaption>
          </figure>
        </div>
      </template>
      <template v-if="racingContent.major_wins?.length">
        <div class="section-toolbar">
          <span class="credit-role-tag">主要胜利</span>
        </div>
        <div class="hero-chip-row">
          <a v-for="win in racingContent.major_wins" :key="win.id" class="horse-link-chip" :href="racingHref('races',win.id)" @click="racingLink($event,$event.currentTarget.href)">{{ win.date.slice(0,4) }} · {{ win.name }}</a>
        </div>
      </template>
      <template v-for="(label,category) in {achievement:'赛事成就',award:'正式年度表彰',hall:'殿堂马'}" :key="category">
        <template v-if="racingContent.honors?.some(h=>h.category===category)">
          <div class="section-toolbar">
            <span class="credit-role-tag">{{ label }}</span>
          </div>
          <details v-for="honor in racingContent.honors.filter(h=>h.category===category)" :key="honor.id" :id="'honor-'+honor.id" class="racing-honor">
            <summary>{{ honor.title }}<span>{{ honor.period || honor.years?.join('、') }}</span>
            </summary>
            <p class="horse-paragraph">{{ honor.definition }}</p>
            <div class="hero-chip-row">
              <a v-for="race in honor.races" :key="race.id" class="horse-link-chip" :href="racingHref('races',race.id)" @click="racingLink($event,$event.currentTarget.href)">{{ race.label }}</a>
              <a v-for="source in honor.sources" :key="source.url" class="text-link" :href="source.url" target="_blank" rel="noopener">{{ source.label }} ↗</a>
            </div>
          </details>
        </template>
      </template>
    </section>
    <section v-if="racingTab==='profile' && racingContent.combinations?.length" class="entity-section">
      <div class="section-toolbar"><span class="credit-role-tag">赛事组合</span></div>
      <details v-for="combination in racingContent.combinations" :key="combination.title+combination.events.map(event=>event.id).join(',')" class="racing-honor">
        <summary>{{ combination.title }}<span>{{ combination.events.map(event=>event.label).join('／') }}</span></summary>
        <p class="horse-paragraph">{{ combination.definition }}</p>
        <div class="hero-chip-row"><a v-for="event in combination.events" :key="event.id" class="horse-link-chip" :href="racingHref('events',event.id)" @click="racingLink($event,$event.currentTarget.href)">{{ event.label }}</a></div>
      </details>
    </section>
    <section v-if="racingTab==='results'" class="entity-section racing-results-section">
      <h2 v-if="racingTabs.length===1" class="racing-section-title">赛果</h2>
      <ui-disclosure v-if="racingContent.prize_conditions?.length" :open="racingPrizesOpen" @toggle="racingTogglePrizes">
        <template #title><b>公布赏金</b></template>
        <template v-for="schedule in racingContent.prize_conditions" :key="schedule.kind+schedule.currency">
          <h3 v-if="schedule.title && schedule.title!=='公布赏金'" class="racing-section-title">{{ schedule.title }}</h3>
          <dl class="profile-facts"><div v-for="amount in schedule.amounts" :key="amount.place ?? 'total'"><dt>{{ amount.place==null?'总额':'第 '+amount.place+' 名' }}</dt><dd>{{ racingMoney(amount.amount,schedule.currency,schedule.unit) }}</dd></div></dl>
        </template>
      </ui-disclosure>
      <content-state v-if="!racingContent.entrants?.length" state="uncollected" reason="赛果暂缺"></content-state>
      <ui-table-scroll v-else class="racing-result-wrap"><table class="horse-table racing-results">
          <thead><tr><th>名次</th><th>马名</th><th>骑手</th><th>时间</th><th>着差</th><th>受欢迎度<template v-if="racingContent.popularity_market">（{{ racingContent.popularity_market }}）</template></th><th>{{ racingContent.odds_label || '单胜赔率' }}</th><th>实得赏金</th></tr></thead>
          <tbody><template v-for="row in racingContent.entrants" :key="row.row_id">
              <tr :id="'race-row-'+row.row_id">
                <td>{{ row.place || '暂缺' }}</td>
                <td class="racing-horse-name">
                  <span class="racing-name-line">
                    <a v-if="row.prototype_id" class="text-link" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.zh }}</a>
                    <button v-else class="racing-name-button" @click="racingOpenCard(row.horse_id)">{{ row.zh }}</button>
                    <button v-if="racingResultDetails[row.row_id]?.length" class="text-link racing-inline-expand" :aria-expanded="racingRow===String(row.row_id)" @click="racingToggleRow(String(row.row_id))">{{ racingRow===String(row.row_id)?'收起':'详情' }}</button>
                  </span>
                  <a v-if="row.cid" class="racing-character" :href="routes.characters(row.cid)" @click="racingLink($event,$event.currentTarget.href)">
                    <img v-if="characterImage(row.cid)" v-media-src="characterImage(row.cid)" alt="">{{ characterName(row.cid) }}</a>
                </td>
                <td><a v-if="row.jockey_id" class="text-link" :href="racingHref('people',row.jockey_id,{role:'jockey'})" @click="racingLink($event,$event.currentTarget.href)">{{ row.jockey_name }}</a><template v-else>{{ row.jockey_name || racingResultMissing(row) }}</template></td>
                <td>{{ row.time || racingResultMissing(row) }}<template v-if="row.time_note"> · {{ row.time_note }}</template></td><td>{{ row.margin || (row.place==='1'?'—':racingResultMissing(row)) }}</td><td class="num">{{ racingNumber(row.popularity,racingResultMissing(row)) }}</td>
                <td class="num">{{ row.odds_format==='fractional' ? row.odds_fractional || racingResultMissing(row) : row.odds_format==='to_one' && row.odds!=null ? racingNumber(row.odds)+':1' : racingNumber(row.odds,racingResultMissing(row)) }}</td>
                <td class="num">{{ racingMoney(row.earnings,row.earnings_currency,row.earnings_unit,racingResultMissing(row)) }}</td>
              </tr>
              <tr v-if="racingRow===String(row.row_id) && racingResultDetails[row.row_id]?.length" class="racing-row-detail"><td colspan="8"><dl class="entity-meta">
                    <div v-for="[key,label] in racingResultDetails[row.row_id]" :key="key"><dt>{{ label }}</dt><dd><a v-if="key==='trainer_name' && row.trainer_id" class="text-link" :href="racingHref('people',row.trainer_id,{role:'trainer'})" @click="racingLink($event,$event.currentTarget.href)">{{ row[key] }}</a><template v-else>{{ key==='odds_fractional'?'分数赔率':row[key] }}</template></dd></div>
                  </dl></td></tr>
            </template></tbody>
        </table></ui-table-scroll>
    </section>
    <section v-if="racingTab==='records' && racingKind==='horses' && racingContent.career_summary?.length" class="entity-section">
      <ui-disclosure :open="racingSummaryOpen" @toggle="racingToggleSummary">
        <template #title><b>年度成绩与赏金</b></template>
        <ui-table-scroll>
          <table class="horse-table">
            <thead>
              <tr>
                <th>年份</th>
                <th>范围</th>
                <th>出赛</th>
                <th>第一名</th>
                <th>第二名</th>
                <th>第三名</th>
                <th>赏金合计</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="year in racingContent.career_summary" :key="year.year+year.scope">
                <td>{{ year.year }}</td>
                <td>{{ year.scope }}</td>
                <td>{{ year.starts }}</td>
                <td>{{ year.wins }}</td>
                <td>{{ year.seconds }}</td>
                <td>{{ year.thirds }}</td>
                <td class="num">{{ year.earnings.length ? year.earnings.map(amount=>racingMoney(amount.amount,amount.currency,amount.unit)).join('；') : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </ui-table-scroll>
      </ui-disclosure>
    </section>
    <section v-if="racingTab==='results' && racingContent.achievements?.length" class="entity-section">
      <div class="section-toolbar"><span class="credit-role-tag">赛事成就</span></div>
      <div class="horse-list">
        <a v-for="honor in racingContent.achievements" :key="honor.horse_id+honor.honor_id" class="horse-row racing-text-row" :href="racingHref('horses',honor.horse_id,{honor:honor.honor_id})" @click="racingLink($event,$event.currentTarget.href)">
          <span class="horse-row-main">
            <b>{{ honor.horse }} · {{ honor.title }}</b>
            <span class="horse-row-meta">{{ honor.years.join('、') }}</span>
          </span>
          <span class="horse-row-go">荣誉记录 →</span>
        </a>
      </div>
    </section>
    <section v-if="racingTab==='records'" class="entity-section racing-record-section">
      <form class="archive-toolbar racing-record-toolbar" @submit.prevent>
        <label class="ui-search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7"/>
            <path d="m20 20-4-4"/>
          </svg>
          <input v-model.trim="racingRecordQuery" @input="racingRecordInput()" @blur="racingRecordFinishInput()" type="search" placeholder="搜索比赛、马匹或骑手" aria-label="搜索比赛记录">
        </label>
        <div class="archive-controls">
          <ui-select v-model="racingRecordYear" label="年份" :options="[{value:'',label:'全部'},...racingRecordOptions.year.map(year=>({value:year,label:year}))]" @update:modelValue="racingRecordSearch()">
          </ui-select>
          <ui-select v-if="racingKind==='people'" v-model="racingRecordHorse" label="原型马" :options="[{value:'',label:'全部'},...racingRecordOptions.horse]" @update:modelValue="racingRecordSearch()">
          </ui-select>
          <ui-select v-if="racingKind==='people' || racingKind==='horses'" v-model="racingRecordPlace" label="结果" :options="[{value:'',label:'全部'},...racingRecordOptions.result]" @update:modelValue="racingRecordSearch()">
          </ui-select>
        </div>
      </form>
      <template v-if="racingKind==='courses'">
        <ui-disclosure v-for="group in racingCourseGroups" :key="group.id" :open="racingCourseGroupOpen(group.id)" @toggle="racingToggleCourseGroup(group.id)">
          <template #title><b>{{ group.title }}</b></template>
          <template #meta>{{ group.rows.length===group.total ? group.total+' 场' : '本页 '+group.rows.length+' 场 · 筛选共 '+group.total+' 场' }}</template>
          <a class="text-link racing-course-event" :href="racingHref('events',group.id)" @click="racingLink($event,$event.currentTarget.href)">历届比赛 →</a>
          ${recordTable('group.rows')}
        </ui-disclosure>
        <div v-if="racingCourseSingles.length">
          <div class="section-toolbar"><span class="credit-role-tag">普通比赛</span><span>本页 {{ racingCourseSingles.length }} 场</span></div>
          ${recordTable('racingCourseSingles')}
        </div>
      </template>
      <template v-else>${recordTable('racingRecords')}</template>
      <content-state v-if="!racingRecords.length" :state="racingRecordsFiltered?'filtered':'uncollected'" subject="比赛记录" :clear="racingRecordsFiltered" @clear="racingClearRecords()"></content-state>

      <div v-if="racingRecordCount>1" class="ui-pager">
        <span>{{ (racingRecordPage-1)*30+1 }}–{{ Math.min(racingRecordPage*30,racingRecordFiltered.length) }} / {{ racingRecordFiltered.length }}</span>
        <div>
          <button :disabled="racingRecordPage<=1" @click="racingRecordSearch(racingRecordPage-1)">上一页</button>
          <button v-for="(page,index) in racingRecordPages" :key="index" :class="{active:page===racingRecordPage}" :disabled="page==='…'" @click="racingRecordSearch(page)">{{ page }}</button>
          <button :disabled="racingRecordPage>=racingRecordCount" @click="racingRecordSearch(racingRecordPage+1)">下一页</button>
        </div>
      </div>
    </section>
    <section v-if="racingTab==='related'" class="entity-section">
      <div class="horse-list">
        <div v-for="horse in racingContent.related_horses" :key="horse.id" class="horse-row">
          <a :href="routes.characters(horse.cid)" @click="racingLink($event,$event.currentTarget.href)" class="horse-thumb">
            <img v-media-src="characterImage(horse.cid)" :alt="horse.zh" loading="lazy">
          </a>
          <span class="horse-row-main">
            <a class="text-link" :href="routes.characters(horse.cid)" @click="racingLink($event,$event.currentTarget.href)">
              <b>{{ characterName(horse.cid,horse.zh) }}</b>
            </a>
            <span v-if="horse.zh!==characterName(horse.cid,horse.zh)" class="horse-row-meta">原型马 · {{ horse.zh }}</span>
            <span class="horse-row-meta">{{ horse.relation }}<span v-if="horse.period"> · {{ horse.period }}</span>
              <template v-if="horse.years?.length"> · {{ horse.years.join("、") }}</template>
            </span>
            <span v-if="horse.representative_races?.length" class="hero-chip-row">
              <span v-if="racingKind==='farms' || racingKind==='clubs'">原型马代表比赛</span>
              <a v-for="race in horse.representative_races" :key="race.race_id" class="text-link" :href="racingRecordHref(race)" @click="racingLink($event,$event.currentTarget.href)">{{ race.date.slice(0,4) }} · {{ race.race }} · {{ Number(race.place)>0 ? '第 '+race.place+' 名' : race.place }}</a>
            </span>
          </span>
          <a class="horse-row-go" :href="racingHref('horses',horse.id)" @click="racingLink($event,$event.currentTarget.href)">原型马 →</a>
        </div>
      </div>
    </section>
    <section v-if="racingTab==='visits'" class="entity-section">
      <div v-for="visit in racingContent.visits" :key="visit.name" class="racing-visit">
        <div class="section-toolbar">
          <span v-if="visit.type" class="credit-role-tag">{{ visit.type }}</span>
          <h2>{{ visit.name }}</h2>
        </div>
        <p v-for="text in visit.paragraphs" :key="text" class="horse-paragraph">{{ text }}</p>
        <dl v-if="visit.facts?.length" class="entity-meta">
          <div v-for="fact in visit.facts" :key="fact[0]">
            <dt>{{ fact[0] }}</dt>
            <dd>{{ fact[1] }}</dd>
          </div>
        </dl>
        <a class="horse-link-chip" :href="visit.url" target="_blank" rel="noopener">{{ visit.source_label || '官方项目介绍' }} ↗</a>
      </div>
    </section>
    <section v-if="racingTab==='tracks'" class="entity-section">
      <content-state v-if="!racingContent.tracks?.length" state="uncollected" reason="赛道资料暂缺">
      </content-state>
      <div v-for="track in racingContent.tracks" :key="[track.name,track.period,track.source].join('|')" class="racing-track">
        <div class="section-toolbar">
          <span class="credit-role-tag">{{ track.name }}</span>
          <span>{{ track.period }}</span>
        </div>
        <dl class="entity-meta">
          <div v-for="fact in track.facts" :key="fact[0]">
            <dt>{{ fact[0] }}</dt>
            <dd>{{ fact[1] }}</dd>
          </div>
        </dl>
        <p v-if="track.description" class="horse-paragraph">{{ track.description }}</p>
        <img v-if="track.image" class="racing-track-image image-view-trigger" v-media-src="track.image" :data-original="track.image" :data-source="track.source" :alt="track.name">
        <a v-if="track.source" class="text-link" :href="track.source" target="_blank" rel="noopener">赛道资料 ↗</a>
      </div>
    </section>
    <section v-if="racingTab==='pedigree'" class="entity-section" @vue:mounted="loadRacingPedigree()"><content-state v-if="pedigreeStatus==='error' || racingPedigreeError" state="error" subject="血统资料" retry @retry="loadRacingPedigree()"></content-state><content-state v-else-if="pedigreeStatus==='loading' || pedigreeStatus==='idle'" state="loading" subject="血统资料"></content-state><div v-else id="racing-pedigree"></div></section>
    <section v-if="racingTab==='anime'" class="entity-section">
      <div class="horse-list">
        <a v-for="anime in racingAnime" :key="anime.unit_id+':'+(anime.edition||'')" class="horse-row racing-text-row" :href="routes.anime(anime.work_id,anime.unit_id)" @click="racingLink($event,$event.currentTarget.href)">
          <span class="horse-row-main">
            <b>{{ anime.work }}</b>
            <span class="horse-row-meta">{{ [anime.edition,anime.episode].filter(Boolean).join(' · ') }}</span>
            <span v-if="racingKind!=='races'" class="racing-anime-races">{{ anime.races.map(race=>race.title).join('；') }}</span>
          </span>
          <span class="horse-row-go">{{ anime.unit_type==='movie'?'正片':'单集' }} →</span>
        </a>
      </div>
    </section>
    <section v-if="racingTab==='images'" class="entity-section">
      <content-state v-if="!racingContent.images?.length" state="uncollected" reason="图片暂缺"></content-state>
      <div v-else class="racing-gallery">
        <figure v-for="image in racingContent.images" :key="image.url">
          <img v-if="!image.unavailable" class="image-view-trigger" :class="{'racing-logo-light':image.tone==='light'}" v-media-src="image.url" :data-original="image.original || image.url" :data-source="image.source" :alt="image.label" loading="lazy" @error="image.unavailable=true">
          <content-state v-else class="racing-image-unavailable" state="error" subject="图片" retry @retry="image.unavailable=false"></content-state>
          <figcaption>{{ image.label }}<span v-if="image.credit"> · 图片：{{ image.credit }}</span>
            <a v-if="image.source" class="text-link" :href="image.source" target="_blank" rel="noopener">来源 ↗</a>
          </figcaption>
        </figure>
      </div>
    </section>
  </template>
  <section v-if="racingSources.length" class="entity-section">
    <ui-disclosure :open="racingSourcesOpen" @toggle="racingSourcesOpen=!racingSourcesOpen">
      <template #title><b>资料来源</b></template><template #meta>{{ racingSources.length }} 项</template>
      <div class="hero-chip-row">
        <template v-for="source in racingSources" :key="source.url">
          <form v-if="source.method==='POST'" :action="source.url" method="post" target="_blank" class="racing-source-form">
            <input v-for="field in source.fields" :key="field[0]" type="hidden" :name="field[0]" :value="field[1]">
            <button type="submit" class="horse-link-chip">{{ source.label }} ↗</button>
          </form>
          <a v-else class="horse-link-chip" :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.label }} ↗</a>
        </template>
      </div>
    </ui-disclosure>
  </section>
</article>
<div v-if="racingCardId" class="racing-sheet entity-detail" @keydown.esc="racingCloseCard()">
  <div class="racing-sheet-backdrop" aria-hidden="true" @click="racingCloseCard()"></div>
  <section class="sheet-panel" role="dialog" aria-modal="true" aria-labelledby="racing-card-title">
    <button class="sheet-close" aria-label="关闭马匹资料" @click="racingCloseCard()">×</button>
    <div class="inspector-card">
      <div class="inspector-heading">
        <h2 id="racing-card-title">{{ racingCard?.zh || '马匹资料' }}</h2>
        <p v-if="racingCard" class="entity-reading">{{ [...new Set([racingCard.ja,racingCard.en].filter(Boolean))].join(' · ') }}</p>
      </div>
      <content-state v-if="racingCardError" state="error" subject="马匹资料" retry @retry="racingOpenCard(racingCardId)">
      </content-state>
      <content-state v-else-if="racingCardLoading" state="loading" subject="马匹资料">
      </content-state>
      <template v-else-if="racingCard">
        <content-state v-if="!racingCard.facts.length" state="uncollected" reason="基础资料暂缺"></content-state>
        <dl class="entity-meta">
          <div v-for="fact in racingCard.facts" :key="fact[0]">
            <dt>{{ fact[0] }}</dt>
            <dd>{{ fact[1] }}</dd>
          </div>
          <div v-for="parent in racingCardParents" :key="parent.label">
            <dt>{{ parent.label }}</dt>
            <dd>
              <a v-if="parent.prototype_id" class="text-link" :href="racingHref('horses',parent.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ parent.zh }}</a>
              <button v-else-if="parent.id" class="text-link" @click="racingOpenCard(parent.id,true)">{{ parent.zh }}</button>
              <template v-else>{{ parent.zh || '暂缺' }}</template>
            </dd>
          </div>
        </dl>
        <div v-if="racingCard.relations.length" class="section-toolbar">
          <span class="credit-role-tag">关联赛马娘</span>
        </div>
        <details v-for="group in racingCardGroups" :key="group.label" :open="group.rows.length<=4" class="racing-card-group">
          <summary>{{ group.label }} · {{ group.rows.length }}</summary>
          <div v-for="(relation,index) in group.rows" :key="index" class="racing-card-relation">
            <a class="performer-chip character-chip" :href="routes.characters(relation.cid)" @click="racingLink($event,$event.currentTarget.href)">
              <img v-media-src="characterImage(relation.cid)" alt="">
              <span>{{ characterName(relation.cid,relation.zh) }}</span>
            </a>
            <b>{{ relation.relation }}</b>
            <p v-if="relation.path_nodes?.length">
              <template v-for="(node,nodeIndex) in relation.path_nodes" :key="nodeIndex">
                <span v-if="nodeIndex"> → {{ racingPathStep(relation.path_edges?.[nodeIndex-1]) }}<template v-if="racingPathStep(relation.path_edges?.[nodeIndex-1])">：</template></span>
                <a v-if="node.prototype_id" class="text-link" :href="racingHref('horses',node.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ node.zh }}</a>
                <button v-else-if="nodeIndex && node.id" class="text-link" @click="racingOpenCard(node.id,true)">{{ node.zh }}</button>
                <span v-else>{{ node.zh }}</span>
              </template>
            </p>
            <p v-else>{{ relation.path?.join(' → ') }}</p>
            <a class="text-link" :href="racingHref('horses',relation.id)" @click="racingLink($event,$event.currentTarget.href)">原型马资料 →</a>
          </div>
        </details>
        <template v-if="racingCard.breeding?.length">
          <div class="section-toolbar">
            <span class="credit-role-tag">繁育记录</span>
          </div>
          <div v-for="(row,index) in racingCard.breeding" :key="index">
            <p class="horse-paragraph">{{ row.text }}</p>
            <div class="hero-chip-row">
              <a v-if="row.partner?.id" class="text-link" :href="racingHref('horses',row.partner.id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.partner.zh }} · 原型马 →</a>
              <a v-if="row.source" class="text-link" :href="row.source" target="_blank" rel="noopener">繁育来源 ↗</a>
            </div>
          </div>
        </template>
        <details v-if="racingCard.sources.length" class="ui-disclosure racing-card-sources">
          <summary>资料来源</summary>
          <div class="inspector-actions hero-chip-row">
            <a v-for="source in racingCard.sources" :key="source.url" class="horse-link-chip" :href="source.url" target="_blank" rel="noopener">{{ source.label }} ↗</a>
          </div>
        </details>
      </template>
    </div>
  </section>
</div>
`;
bindings.push('racingRecordQuery','racingRecordHorse','racingRecordYear','racingRecordPlace','racingRecordPage','racingRecordOptions','racingRecordFiltered','racingRecordCount','racingRecords','racingRecordPages','racingRecordSearch','racingRecordInput','racingCourseGroups','racingCourseSingles','racingCourseGroupOpen','racingToggleCourseGroup','racingRecordHref');
bindings.push('racingCardGroups','racingAnime');
bindings.push('loadRacingRoute','racingFactHref','characterName');
bindings.push('racingCardId','racingCardError','racingCardLoading','racingPedigreeError','racingFiltered','racingRecordsFiltered','racingSectionLabel','racingClearSearch','racingClearRecords');

bindings.push('racingMoney','racingResultMissing','racingCardParents');
bindings.push('racingPrizesOpen','racingTogglePrizes');
bindings.push('racingSourcesOpen');
bindings.push('racingSummaryOpen','racingToggleSummary');
bindings.push('racingTargetId');
bindings.push('racingDirectoryMeta','racingOriginalNames');
bindings.push('racingSources');
bindings.push('racingReplaySources');
bindings.push('racingRecordFinishInput');
bindings.push('racingPathStep');
bindings.push('racingFailedCover');
bindings.push('racingCover','racingHeroFacts','racingProfileFacts','racingProfileParagraphs','racingProfileImages','racingMatches','racingMatchesTotal');
bindings.push('pedigreeStatus','pedigreeError');
