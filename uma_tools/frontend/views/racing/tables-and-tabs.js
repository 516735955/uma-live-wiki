import { CHEVRON_SVG, CLEAR_SVG } from "/uma_tools/frontend/views/racing/hub-and-directory.js";

export const recordTable = rows => `
<table v-if="${rows}.length" class="data-table racing-responsive-table">
  <thead>
    <tr>
      <th>{{ racingKind==='events' ? '比赛日期' : '日期' }}</th>
      <th v-if="racingKind==='events'">冠军</th>
      <th v-else>比赛</th>
      <th>{{ racingKind==='people' ? '原型马' : racingKind==='courses' ? '冠军' : '赛马场' }}</th>
      <th>级别</th>
      <th class="num">距离</th>
      <th v-if="!['courses','events'].includes(racingKind)" class="col-center">名次</th>
      <th v-if="racingKind!=='people'">骑手</th>
      <th v-if="racingKind==='horses'" class="num">赏金</th>
    </tr>
  </thead>
  <tbody>
    <tr v-for="row in ${rows}" :key="row.id || row.race_id || row.record_id">
      <td data-label="日期" class="racing-num">
        <template v-if="racingKind==='events'">
          <a class="text-link" :href="racingRecordHref(row)" @click="racingLink($event,$event.currentTarget.href)">{{ row.date }}</a>
          <span v-if="row.race && row.race!==racingContent.zh" class="racing-edition-name">{{ row.race }}</span>
        </template>
        <template v-else>{{ row.date }}</template>
      </td>
      <td v-if="racingKind==='events'" data-label="冠军" class="racing-cell-primary">
        <span class="racing-name-line">
          <img v-if="row.winner_id && racingHorseImage(row.winner_id)" class="racing-row-avatar" v-media-src="racingHorseImage(row.winner_id)" alt="" loading="lazy">
          <a v-if="row.winner_id" class="text-link" :href="racingHref('horses',row.winner_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.winner }}</a>
          <button v-else-if="row.winner_card_id" type="button" class="text-link" @click="racingOpenCard(row.winner_card_id)">{{ row.winner }}</button>
          <template v-else>{{ row.winner }}</template>
        </span>
      </td>
      <td v-if="racingKind!=='events'" data-label="比赛" class="racing-cell-primary">
        <a v-if="row.id || row.race_id" class="text-link" :href="racingRecordHref(row)" @click="racingLink($event,$event.currentTarget.href)">{{ row.race }}</a>
        <a v-else-if="row.source_url" class="text-link" :href="row.source_url" target="_blank" rel="noopener">{{ row.race }}</a>
        <template v-else>{{ row.race }}</template>
        <span v-if="racingKind==='horses' && !row.id && !row.race_id" class="racing-edition-name">全场赛果暂缺</span>
      </td>
      <td v-if="racingKind==='people'" data-label="原型马">
        <a class="text-link" :href="racingHref('horses',row.horse_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.horse }}</a>
      </td>
      <td v-else-if="racingKind==='courses'" data-label="冠军">
        <span class="racing-name-line">
          <img v-if="row.winner_id && racingHorseImage(row.winner_id)" class="racing-row-avatar" v-media-src="racingHorseImage(row.winner_id)" alt="" loading="lazy">
          <a v-if="row.winner_id" class="text-link" :href="racingHref('horses',row.winner_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.winner }}</a>
          <button v-else-if="row.winner_card_id" type="button" class="text-link" @click="racingOpenCard(row.winner_card_id)">{{ row.winner }}</button>
          <template v-else>{{ row.winner }}</template>
        </span>
      </td>
      <td v-else data-label="赛马场">
        <a v-if="row.course_id" class="text-link" :href="racingHref('courses',row.course_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.course }}</a>
        <template v-else>{{ row.course }}</template>
      </td>
      <td data-label="级别">
        <span v-if="row.grade" class="horse-grade" :class="racingGradeClass(row.grade)">{{ row.grade }}</span>
        <template v-else>—</template>
      </td>
      <td data-label="距离" class="num">{{ row.distance_text || (row.distance ? racingNumber(row.distance)+' 米' : '—') }}</td>
      <td v-if="!['courses','events'].includes(racingKind)" data-label="名次" class="col-center">
        <span class="racing-place-badge" :class="'is-'+racingPlaceKind(row.place)">{{ row.place }}</span>
      </td>
      <td v-if="racingKind!=='people'" data-label="骑手">
        <a v-if="row.jockey_id" class="text-link" :href="racingHref('people',row.jockey_id,{role:'jockey'})" @click="racingLink($event,$event.currentTarget.href)">{{ row.jockey }}</a>
        <template v-else>{{ row.jockey }}</template>
      </td>
      <td v-if="racingKind==='horses'" data-label="赏金" class="num">
        <template v-for="m in [racingMoneyParts(row.earnings,row.earnings_currency,row.earnings_unit,racingResultMissing(row))]" :key="m.text">
          <span v-if="!m.empty" class="racing-money-tag"><span class="racing-num">{{ m.amount }}</span><em>{{ m.unit }}</em></span>
          <span v-else class="racing-muted">{{ m.text }}</span>
        </template>
      </td>
    </tr>
  </tbody>
</table>
`;

export const tabsTemplate = `
    <section v-if="racingTab==='results'" class="entity-section racing-results-section">
      <div v-if="racingPodium.length" class="racing-podium">
        <div v-for="(row, podiumIndex) in racingPodium" :key="row.row_id || row.horse_id || row.prototype_id || row.cid || row.zh || podiumIndex" class="racing-podium-card" :class="'is-rank-'+row.place">
          <div class="racing-podium-top">
            <span class="racing-place-badge" :class="'is-'+racingPlaceKind(row.place)">第 {{ row.place }} 名</span>
            <span v-if="row.margin && row.place!=='1'" class="racing-margin-badge" :class="'is-'+racingMarginKind(row.margin)">{{ row.margin }}</span>
            <span v-else-if="row.time" class="horse-badge racing-num">{{ row.time }}</span>
          </div>
          <div class="racing-podium-horse">
            <a v-if="row.prototype_id && racingHorseImage(row.prototype_id)" class="racing-podium-avatar-link" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)" :title="row.zh">
              <img class="racing-award-avatar" v-media-src="racingHorseImage(row.prototype_id)" alt="" :style="{'border-color':characterColor(row.cid)}">
            </a>
            <a v-if="row.prototype_id" class="text-link racing-podium-name" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.zh }}</a>
            <button v-else type="button" class="text-link racing-podium-name" @click="racingOpenCard(row.horse_id)">{{ row.zh }}</button>
            <a v-if="row.cid && characterName(row.cid) && characterName(row.cid)!==row.zh" class="racing-award-alias text-link" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ characterName(row.cid) }}</a>
          </div>
          <div class="racing-podium-meta">
            <a v-if="row.jockey_id" class="text-link" :href="racingHref('people',row.jockey_id,{role:'jockey'})" @click="racingLink($event,$event.currentTarget.href)">{{ row.jockey_name }}</a>
            <span v-else-if="row.jockey_name">{{ row.jockey_name }}</span>
            <span v-if="row.popularity" class="horse-badge racing-num" :class="{'is-fav': String(row.popularity)==='1'}">{{ row.popularity }}番人气</span>
            <span v-if="row.time && row.place!=='1'" class="racing-muted racing-num">{{ row.time }}</span>
          </div>
        </div>
      </div>

      <ui-disclosure v-if="racingContent.prize_conditions?.length" :open="racingPrizesOpen" @toggle="racingTogglePrizes">
        <template #title><span>公布赏金</span></template>
        <template v-for="schedule in racingContent.prize_conditions" :key="schedule.kind+schedule.currency">
          <div v-if="schedule.title && schedule.title!=='公布赏金'" class="section-toolbar"><span class="credit-role-tag">{{ schedule.title }}</span></div>
          <dl class="profile-facts">
            <div v-for="amount in schedule.amounts" :key="amount.place ?? 'total'">
              <dt>{{ amount.place==null ? '总额' : '第 '+amount.place+' 名' }}</dt>
              <dd class="racing-num">{{ racingMoney(amount.amount,schedule.currency,schedule.unit) }}</dd>
            </div>
          </dl>
        </template>
      </ui-disclosure>

      <content-state v-if="!racingContent.entrants?.length" state="uncollected" reason="赛果暂缺"></content-state>
      <table v-else class="data-table racing-responsive-table racing-results-table">
        <thead>
          <tr>
            <th class="col-center">名次</th>
            <th>马名</th>
            <th>骑手</th>
            <th class="num">时间</th>
            <th class="col-center">着差</th>
            <th class="num">人气<template v-if="racingContent.popularity_market">（{{ racingContent.popularity_market }}）</template></th>
            <th class="num">{{ racingContent.odds_label || '单胜赔率' }}</th>
            <th class="num">实得赏金</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="row in racingContent.entrants" :key="row.row_id">
            <tr :id="'race-row-'+row.row_id" :class="{'is-expanded': racingRow===String(row.row_id)}">
              <td data-label="名次" class="col-center racing-cell-rank">
                <span class="racing-place-badge" :class="'is-'+racingPlaceKind(row.place)">{{ row.place || '暂缺' }}</span>
              </td>
              <td data-label="马名" class="racing-cell-primary">
                <span class="racing-name-line">
                  <a v-if="row.prototype_id && racingHorseImage(row.prototype_id)" class="racing-podium-avatar-link" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)" :title="row.zh">
                    <img class="racing-row-avatar" v-media-src="racingHorseImage(row.prototype_id)" alt="" :style="{'border-color':characterColor(row.cid)}">
                  </a>
                  <a v-if="row.prototype_id" class="text-link" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ row.zh }}</a>
                  <button v-else type="button" class="text-link" @click="racingOpenCard(row.horse_id)">{{ row.zh }}</button>
                  <a v-if="row.cid && characterName(row.cid) && characterName(row.cid)!==row.zh" class="racing-award-alias text-link" :href="racingHref('horses',row.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ characterName(row.cid) }}</a>
                  <button v-if="racingResultDetails[row.row_id]?.length" type="button" class="racing-inline-expand" :class="{open: racingRow===String(row.row_id)}" :aria-expanded="racingRow===String(row.row_id)" :aria-label="racingRow===String(row.row_id)?'收起详情':'展开详情'" @click="racingToggleRow(String(row.row_id))">
                    <span>{{ racingRow===String(row.row_id)?'收起':'详情' }}</span>
                    ${CHEVRON_SVG}
                  </button>
                </span>
              </td>
              <td data-label="骑手">
                <a v-if="row.jockey_id" class="text-link" :href="racingHref('people',row.jockey_id,{role:'jockey'})" @click="racingLink($event,$event.currentTarget.href)">{{ row.jockey_name }}</a>
                <template v-else>{{ row.jockey_name || racingResultMissing(row) }}</template>
              </td>
              <td data-label="时间" class="num">{{ row.time || racingResultMissing(row) }}<span v-if="row.time_note" class="racing-time-note">{{ row.time_note }}</span></td>
              <td data-label="着差" class="col-center">
                <span v-if="row.margin && racingMarginKind(row.margin)" class="racing-margin-badge" :class="'is-'+racingMarginKind(row.margin)">{{ row.margin }}</span>
                <span v-else class="racing-muted">{{ row.margin || (row.place==='1'?'—':racingResultMissing(row)) }}</span>
              </td>
              <td data-label="人气" class="num">
                <span v-if="String(row.popularity)==='1'" class="horse-badge is-fav racing-num">1番</span>
                <span v-else class="racing-num">{{ racingNumber(row.popularity,racingResultMissing(row)) }}</span>
              </td>
              <td data-label="赔率" class="num">{{ row.odds_format==='fractional' ? row.odds_fractional || racingResultMissing(row) : row.odds_format==='to_one' && row.odds!=null ? racingNumber(row.odds)+':1' : racingNumber(row.odds,racingResultMissing(row)) }}</td>
              <td data-label="赏金" class="num">
                <template v-for="m in [racingMoneyParts(row.earnings,row.earnings_currency,row.earnings_unit,racingResultMissing(row))]" :key="m.text">
                  <span v-if="!m.empty" class="racing-money-tag"><span class="racing-num">{{ m.amount }}</span><em>{{ m.unit }}</em></span>
                  <span v-else class="racing-muted">{{ m.text }}</span>
                </template>
              </td>
            </tr>
            <tr v-if="racingRow===String(row.row_id) && racingResultDetails[row.row_id]?.length" class="racing-row-detail">
              <td colspan="8">
                <dl class="profile-facts racing-detail-drawer">
                  <div v-for="[key,label] in racingResultDetails[row.row_id]" :key="key">
                    <dt>{{ label }}</dt>
                    <dd class="racing-num">
                      <a v-if="key==='trainer_name' && row.trainer_id" class="text-link" :href="racingHref('people',row.trainer_id,{role:'trainer'})" @click="racingLink($event,$event.currentTarget.href)">{{ row[key] }}</a>
                      <template v-else>{{ key==='odds_fractional' ? '分数赔率' : row[key] }}</template>
                    </dd>
                  </div>
                </dl>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </section>

    <section v-if="racingTab==='records' && racingKind==='horses' && (racingCareerBar || racingContent.career_summary?.length)" class="entity-section">
      <div v-if="racingCareerBar" class="racing-career-visual">
        <div class="racing-career-stats">
          <span class="racing-place-badge is-gold racing-num">{{ racingCareerBar.wins }} 冠</span>
          <span class="racing-place-badge is-silver racing-num">{{ racingCareerBar.seconds }} 亚</span>
          <span class="racing-place-badge is-bronze racing-num">{{ racingCareerBar.thirds }} 季</span>
          <span class="horse-badge racing-num">共 {{ racingCareerBar.starts }} 战</span>
          <span class="horse-badge racing-num">复胜率 {{ racingCareerBar.top3Pct }}%</span>
        </div>
        <div class="racing-career-bar" role="img" :aria-label="'共'+racingCareerBar.starts+'战，'+racingCareerBar.wins+'冠'+racingCareerBar.seconds+'亚'+racingCareerBar.thirds+'季'">
          <span v-if="racingCareerBar.winPct" class="seg-gold" :style="{width: racingCareerBar.winPct+'%'}"></span>
          <span v-if="racingCareerBar.secondPct" class="seg-silver" :style="{width: racingCareerBar.secondPct+'%'}"></span>
          <span v-if="racingCareerBar.thirdPct" class="seg-bronze" :style="{width: racingCareerBar.thirdPct+'%'}"></span>
          <span v-if="racingCareerBar.otherPct" class="seg-other" :style="{width: racingCareerBar.otherPct+'%'}"></span>
        </div>
      </div>

      <ui-disclosure v-if="racingContent.career_summary?.length" :open="racingSummaryOpen" @toggle="racingToggleSummary">
        <template #title><span>年度成绩与赏金</span></template>
        <table class="data-table racing-responsive-table">
          <thead>
            <tr><th>年份</th><th>范围</th><th class="num">出赛</th><th class="num">1着</th><th class="num">2着</th><th class="num">3着</th><th class="num">赏金合计</th></tr>
          </thead>
          <tbody>
            <tr v-for="year in racingContent.career_summary" :key="year.year+year.scope">
              <td data-label="年份" class="racing-num racing-cell-primary">{{ year.year }}</td>
              <td data-label="范围">{{ year.scope }}</td>
              <td data-label="出赛" class="num">{{ year.starts }}</td>
              <td data-label="1着" class="num">{{ year.wins }}</td>
              <td data-label="2着" class="num">{{ year.seconds }}</td>
              <td data-label="3着" class="num">{{ year.thirds }}</td>
              <td data-label="赏金" class="num">{{ year.earnings.length ? year.earnings.map(amount=>racingMoney(amount.amount,amount.currency,amount.unit)).join('；') : '—' }}</td>
            </tr>
          </tbody>
        </table>
      </ui-disclosure>
    </section>

    <section v-if="racingTab==='results' && racingContent.achievements?.length" class="entity-section">
      <div class="section-toolbar"><span class="credit-role-tag">赛事成就</span></div>
      <div class="event-catalog racing-list-catalog">
        <a v-for="honor in racingContent.achievements" :key="honor.horse_id+honor.honor_id" class="event-catalog-row racing-catalog-row" :href="racingHref('horses',honor.horse_id,{honor:honor.honor_id})" @click="racingLink($event,$event.currentTarget.href)">
          <span class="event-catalog-main"><b>{{ honor.horse }}</b></span>
          <span class="event-catalog-facts racing-row-facts">
            <span class="horse-badge">{{ honor.title }}</span>
            <span v-if="honor.years?.length" class="horse-badge racing-num">{{ honor.years.join('、') }}</span>
          </span>
          ${CHEVRON_SVG}
        </a>
      </div>
    </section>

    <section v-if="racingTab==='records'" class="entity-section racing-record-section">
      <form v-if="racingContent.records?.length" class="archive-toolbar racing-record-toolbar" @submit.prevent>
        <label class="ui-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
          <input v-model.trim="racingRecordQuery" @input="racingRecordInput()" @blur="racingRecordFinishInput()" type="search" placeholder="搜索比赛、马匹或骑手" aria-label="搜索比赛记录" autocomplete="off">
          <button v-if="racingRecordQuery" type="button" aria-label="清空搜索" @click.prevent="racingRecordQuery='';racingRecordSearch(1)">${CLEAR_SVG}</button>
        </label>
        <div class="archive-controls">
          <ui-select v-model="racingRecordYear" label="年份" :options="[{value:'',label:'全部'},...racingRecordOptions.year.map(year=>({value:year,label:year}))]" @update:modelValue="racingRecordSearch()"></ui-select>
          <ui-select v-if="racingKind==='people'" v-model="racingRecordHorse" label="原型马" :options="[{value:'',label:'全部'},...racingRecordOptions.horse]" @update:modelValue="racingRecordSearch()"></ui-select>
          <ui-select v-if="racingKind==='people' || racingKind==='horses'" v-model="racingRecordPlace" label="结果" :options="[{value:'',label:'全部'},...racingRecordOptions.result]" @update:modelValue="racingRecordSearch()"></ui-select>
          <button v-if="racingRecordsFiltered" type="button" class="horse-link-chip" @click="racingClearRecords()">重置</button>
        </div>
      </form>
      <div v-if="racingKind==='events' && racingRecordDecades.length > 1" class="racing-decade-bar racing-record-decades" role="group" aria-label="按年代筛选历届比赛">
        <button type="button" :class="{active: !racingRecordDecade}" @click="racingRecordDecade='';racingRecordYear='';racingRecordSearch(1)">全部届次</button>
        <button v-for="dec in racingRecordDecades" :key="dec" type="button" class="racing-num" :class="{active: String(racingRecordDecade)===String(dec)}" @click="racingRecordDecade=String(dec);racingRecordYear='';racingRecordSearch(1)">{{ dec }}s</button>
      </div>
      <template v-if="racingKind==='courses'">
        <ui-disclosure v-for="group in racingCourseGroups" :key="group.id" :open="racingCourseGroupOpen(group.id)" @toggle="racingToggleCourseGroup(group.id)">
          <template #title><span>{{ group.title }}</span></template>
          <template #meta><span class="racing-num">{{ group.rows.length===group.total ? group.total+' 场' : '本页 '+group.rows.length+' 场 / 共 '+group.total+' 场' }}</span></template>
          <a class="horse-link-chip racing-course-event" :href="racingHref('events',group.id)" @click="racingLink($event,$event.currentTarget.href)">查看历届比赛</a>
          ${recordTable('group.rows')}
        </ui-disclosure>
        <div v-if="racingCourseSingles.length">
          <div class="section-toolbar"><span class="credit-role-tag">普通比赛</span><span class="racing-num">本页 {{ racingCourseSingles.length }} 场</span></div>
          ${recordTable('racingCourseSingles')}
        </div>
      </template>
      <template v-else>${recordTable('racingRecords')}</template>
      <content-state v-if="!racingRecords.length" :state="racingRecordsFiltered?'filtered':'uncollected'" :subject="racingSectionLabel" :clear="racingRecordsFiltered" @clear="racingClearRecords()"></content-state>
      <div v-if="racingRecordCount>1" class="ui-pager">
        <span class="racing-num">{{ (racingRecordPage-1)*30+1 }}–{{ Math.min(racingRecordPage*30,racingRecordFiltered.length) }} / {{ racingRecordFiltered.length }}</span>
        <div>
          <button :disabled="racingRecordPage<=1" @click="racingRecordSearch(racingRecordPage-1)">上一页</button>
          <button v-for="(page,index) in racingRecordPages" :key="index" :class="{active:page===racingRecordPage}" :disabled="page==='…'" @click="racingRecordSearch(page)">{{ page }}</button>
          <button :disabled="racingRecordPage>=racingRecordCount" @click="racingRecordSearch(racingRecordPage+1)">下一页</button>
        </div>
      </div>
    </section>

    <section v-if="racingTab==='related'" class="entity-section">
      <content-state v-if="!racingContent.related_horses?.length" state="uncollected" reason="暂无已核实的关联原型马"></content-state>
      <div v-else class="event-catalog racing-list-catalog">
        <div v-for="horse in racingContent.related_horses" :key="horse.id" class="event-catalog-row racing-related-row">
          <a class="performer-chip character-chip" :style="{'--chip-color':characterColor(horse.cid)}" :href="racingHref('horses',horse.id)" @click="racingLink($event,$event.currentTarget.href)">
            <img v-if="horse.photo || racingHorseImage(horse.id)" v-media-src="horse.photo || racingHorseImage(horse.id)" :alt="horse.zh" loading="lazy">
            <span>{{ racingKind==='people' ? horse.zh : characterName(horse.cid,horse.zh) }}</span>
          </a>
          <span class="event-catalog-main">
            <span class="racing-related-tags">
              <span v-if="racingKind!=='people' && horse.zh!==characterName(horse.cid,horse.zh)" class="horse-badge">原型马 {{ horse.zh }}</span>
              <span v-if="horse.relation && racingKind!=='people'" class="horse-badge">{{ horse.relation }}</span>
              <span v-if="horse.period" class="horse-badge racing-num">{{ horse.period }}</span>
              <span v-if="horse.years?.length" class="horse-badge racing-num">{{ horse.years.join('、') }}</span>
            </span>
            <span v-if="horse.representative_races?.length" class="hero-chip-row racing-rep-races">
              <a v-for="race in horse.representative_races" :key="race.race_id" class="horse-link-chip" :href="racingRecordHref(race)" @click="racingLink($event,$event.currentTarget.href)">
                <span class="racing-num">{{ race.date.slice(0,4) }}</span>
                <span>{{ race.race }}</span>
                <span class="racing-place-badge is-mini" :class="'is-'+racingPlaceKind(race.place)">{{ Number(race.place)>0 ? race.place+'着' : race.place }}</span>
              </a>
            </span>
          </span>
          <a class="horse-link-chip" :href="racingHref('horses',horse.id)" @click="racingLink($event,$event.currentTarget.href)">原型马档案</a>
        </div>
      </div>
    </section>

    <section v-if="racingTab==='visits'" class="entity-section">
      <content-state v-if="!racingContent.visits?.length" state="uncollected" reason="暂未查到可核实的参观安排"></content-state>
      <div v-for="visit in racingContent.visits" :key="visit.name" class="racing-visit">
        <div class="section-toolbar">
          <span v-if="visit.type" class="credit-role-tag">{{ visit.type }}</span>
          <h2>{{ visit.name }}</h2>
        </div>
        <p v-for="text in visit.paragraphs" :key="text" class="horse-paragraph">{{ text }}</p>
        <dl v-if="visit.facts?.length" class="profile-facts">
          <div v-for="fact in visit.facts" :key="fact[0]">
            <dt>{{ fact[0] }}</dt>
            <dd>{{ fact[1] }}</dd>
          </div>
        </dl>
        <a v-if="visit.url" class="racing-action-btn" :href="visit.url" target="_blank" rel="noopener">{{ visit.source_label || '官方项目介绍' }}</a>
      </div>
    </section>

    <section v-if="racingTab==='tracks'" class="entity-section">
      <content-state v-if="!racingContent.tracks?.length" state="uncollected" reason="赛道资料暂缺"></content-state>
      <div v-for="track in racingContent.tracks" :key="[track.name,track.period,track.source].join('|')" class="racing-track">
        <div class="section-toolbar">
          <span class="credit-role-tag">{{ track.name }}</span>
          <span v-if="track.period" class="horse-badge">{{ track.period }}</span>
        </div>
        <template v-for="model in [racingTrackModel(track)]" :key="track.name">
          <table v-if="model.rows.length" class="data-table racing-responsive-table racing-track-table">
            <thead>
              <tr>
                <th>赛道</th>
                <th v-for="col in model.columns" :key="col">{{ col }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in model.rows" :key="row.course">
                <td data-label="赛道" class="racing-cell-primary"><span class="horse-badge">{{ row.course }}</span></td>
                <td v-for="col in model.columns" :key="col" :data-label="col" class="racing-num">
                  <div class="racing-track-metric">
                    <span>{{ row.cells[col] || '—' }}</span>
                    <span v-if="row.pct[col]" class="racing-track-bar"><i :style="{width: row.pct[col]+'%'}"></i></span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
          <dl v-if="model.plain.length" class="profile-facts">
            <div v-for="fact in model.plain" :key="fact[0]">
              <dt>{{ fact[0] }}</dt>
              <dd class="racing-num">{{ fact[1] }}</dd>
            </div>
          </dl>
        </template>
        <p v-if="track.description" class="horse-paragraph">{{ track.description }}</p>
        <div v-if="track.image" class="racing-inline-photo">
          <img class="racing-track-image image-view-trigger" v-media-src="track.image" :data-original="track.image" :data-source="track.source" :alt="track.name">
        </div>
      </div>
    </section>

    <section v-if="racingTab==='pedigree'" class="entity-section" @vue:mounted="loadRacingPedigree()">
      <content-state v-if="pedigreeStatus==='error' || racingPedigreeError" state="error" subject="血统资料" retry @retry="loadRacingPedigree()"></content-state>
      <content-state v-else-if="pedigreeStatus==='loading' || pedigreeStatus==='idle'" state="loading" subject="血统资料"></content-state>
      <div v-else id="racing-pedigree"></div>
    </section>

    <section v-if="racingTab==='anime'" class="entity-section">
      <content-state v-if="!racingAnime.length" state="uncollected" reason="暂无已核实的动画关联"></content-state>
      <div v-else class="event-catalog racing-list-catalog">
        <a v-for="anime in racingAnime" :key="anime.unit_id+':'+(anime.edition||'')" class="event-catalog-row racing-catalog-row" :href="routes.anime(anime.work_id,anime.unit_id)" @click="racingLink($event,$event.currentTarget.href)">
          <span class="event-catalog-main">
            <b>{{ anime.work }}</b>
            <span v-if="racingKind!=='races' && anime.races?.length" class="racing-alt-line">{{ anime.races.map(race=>race.title).join('；') }}</span>
          </span>
          <span class="event-catalog-facts racing-row-facts">
            <span class="horse-badge">{{ anime.unit_type==='movie'?'正片':'单集' }}</span>
            <span v-if="anime.edition" class="horse-badge">{{ anime.edition }}</span>
            <span v-if="anime.episode" class="horse-badge">{{ anime.episode }}</span>
          </span>
          ${CHEVRON_SVG}
        </a>
      </div>
    </section>
`;
