export const CHEVRON_SVG = `<svg class="racing-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;
export const CLEAR_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`;

export const hubTemplate = `
<section v-else-if="racingKind==='hub'" class="racing-hub-showcase">
  <feature-carousel label="赛场精选" :slides="(racingHubData.showcase || []).map(card => ({
    href: racingHref(card.kind, card.id, card.role ? { role: card.role } : {}),
    image: card.photo, tag: card.tag, title: card.zh
  }))" @navigate="(e, s) => racingLink(e, s.href)"></feature-carousel>

  <div class="racing-hub-bento">
    <a v-for="(entry, idx) in racingHubSections.slice(0, 3)" :key="entry.key" class="album-card racing-bento-card" :class="['is-' + entry.key, { 'is-lead': idx === 0 }]" :style="coverStyle({cover:racingHubData.covers?.[entry.key],cover_tint:racingHubData.cover_tints?.[entry.key]})" :href="entry.kind==='horses' ? routes.horses() : racingHref(entry.kind, '', entry.role ? { role: entry.role } : {})" @click="racingLink($event, $event.currentTarget.href)">
      <img v-if="racingHubData.covers?.[entry.key]" class="album-cover" v-media-src="racingHubData.covers[entry.key]" :alt="entry.label" loading="eager" decoding="async" @load="!racingHubData.cover_tints?.[entry.key] && sampleCover($event, racingHubData.covers[entry.key])" @error="racingHubImageError($event, entry.label, 'place')">
      <img v-else class="album-cover is-fallback" :src="racingThumbFallback(entry.label, 'place')" :alt="entry.label">
      <div class="album-info racing-bento-info">
        <div class="album-name">{{ entry.label }}</div>
        <div class="album-count racing-num">
          <template v-if="entry.key==='horses' && racingHubData.counts?.horses">{{ racingNumber(racingHubData.counts.horses) }} 匹</template>
          <template v-else-if="entry.key==='events' && racingHubData.counts?.events">{{ racingNumber(racingHubData.counts.events) }} 项赛事 · {{ racingNumber(racingHubData.counts.races) }} 场赛果</template>
          <template v-else-if="entry.key==='awards' && racingHubData.counts?.awards">{{ racingNumber(racingHubData.counts.awards) }} 项表彰 · {{ racingHubData.counts.halls }} 匹显彰马</template>
        </div>
      </div>
      <div class="card-veil" aria-hidden="true"><p>View more</p><span class="card-veil-arrow">&gt;</span></div>
    </a>
  </div>

  <section class="racing-hub-group" aria-labelledby="racing-dirs-heading">
    <h2 id="racing-dirs-heading">人物与场地</h2>
    <div class="racing-hub-dirs">
      <a v-for="entry in racingHubSections.slice(3)" :key="entry.key" class="racing-dir-tile" :class="{'is-portrait': entry.kind==='people', 'is-logo': entry.key==='clubs'}" :href="racingHref(entry.kind, '', entry.role ? { role: entry.role } : {})" @click="racingLink($event, $event.currentTarget.href)">
        <div class="racing-dir-tile-media">
          <img v-if="racingHubData.covers?.[entry.key]" v-media-src="racingHubData.covers[entry.key]" :alt="entry.label" loading="eager" decoding="async" @error="racingHubImageError($event, entry.label, entry.kind==='people'?'person':'place')">
          <img v-else class="is-fallback" :src="racingThumbFallback(entry.label, entry.kind==='people'?'person':'place')" :alt="entry.label">
        </div>
        <div class="racing-dir-tile-foot">
          <span class="racing-dir-tile-name">{{ entry.label }}</span>
          <span v-if="racingHubData.counts?.[entry.key]" class="racing-dir-tile-count racing-num">{{ racingNumber(racingHubData.counts[entry.key]) }}</span>
        </div>
      </a>
    </div>
  </section>
</section>
`;

export const directoryTemplate = `
<template v-else-if="!racingTargetId && racingKind!=='awards'">
  <form class="archive-toolbar racing-toolbar" @submit.prevent="racingSearch(1)">
    <label class="ui-search">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
      <input v-model.trim="racingQuery" @input="racingQueryInput()" type="search" :placeholder="racingKind==='events' ? '搜索赛事名称或原名' : '搜索名称、原名或关联原型马'" aria-label="搜索资料" autocomplete="off">
      <button v-if="racingQuery" type="button" aria-label="清空搜索" @click.prevent="racingClearQuery()">${CLEAR_SVG}</button>
    </label>
    <div class="archive-controls">
      <ui-select v-for="(title,key) in {country:'国家／地区',region:'所在地',grade:'级别',surface:'场地',distance:'距离',type:'类型',status:'状态',affiliation:'所属'}" v-show="racingFilters[key]?.length" :key="key" v-model="racingFilter[key]" :label="title" :options="[{value:'',label:'全部'},...(racingFilters[key]||[]).map(value=>({value:String(value),label:String(value)}))]" @update:modelValue="racingSearch(1)"></ui-select>
      <button v-if="racingFiltered" type="button" class="horse-link-chip" @click="racingClearSearch()">重置</button>
    </div>
  </form>
  <content-state v-if="racingLoading && !racingList.length" state="loading" subject="资料"></content-state>
  <content-state v-else-if="!racingList.length && !racingError" :state="racingFiltered ? 'filtered' : 'uncollected'" subject="资料" :clear="racingFiltered" @clear="racingClearSearch()"></content-state>

  <!-- Unified View more Card Gallery for People (Jockeys/Trainers) & Places (Farms/Clubs/Racecourses) -->
  <div v-else-if="!racingError && racingIsCardDirectory" class="albums-grid album-database-grid racing-visual-grid" :class="{'is-portrait-grid': racingKind==='people', 'is-busy': racingListBusy}">
    <a v-for="(item,index) in racingList" :key="item.id" class="album-card racing-visual-card" :class="{'is-portrait-card': racingKind==='people', 'is-no-photo': !item.photo, 'is-logo-card': item.image_type==='logo', 'is-logo-light': item.image_tone==='light'}" :data-monogram="Array.from(String(item.zh || '').trim())[0] || '马'" :style="item.photo ? coverStyle({cover:item.photo, cover_tint:item.cover_tint}) : undefined" :href="racingHref(racingKind, item.id, { role: racingRole })" @click="racingLink($event, $event.currentTarget.href)">
      <div class="racing-card-art">
        <img v-if="item.photo" class="album-cover" v-media-src="item.photo" :alt="item.zh" :loading="index < 5 ? 'eager' : 'lazy'" decoding="async" @load="racingCheckPhoto($event, item); if (!item.cover_tint) sampleCover($event, item.photo)" @error="item.photo=''">
        <img v-else class="album-cover racing-fallback-cover" :src="racingThumbFallback(item.zh, racingKind==='people'?'person':'place')" :alt="item.zh" loading="lazy">
        <div class="card-veil" aria-hidden="true"><p>View more</p><span class="card-veil-arrow">&gt;</span></div>
      </div>
      <div class="album-info">
        <div class="album-name">{{ item.zh }}</div>
        <div class="racing-card-alt">
          <span v-for="alt in racingOriginalNameList(item)" :key="alt">{{ alt }}</span>
        </div>
        <div class="racing-card-tags">
          <span v-for="tag in racingDirectoryTags(item).slice(0,3)" :key="tag.label" class="horse-badge" :class="tag.cls">{{ tag.label }}</span>
        </div>
      </div>
    </a>
  </div>

  <!-- Editorial Events Directory (Unified Events Catalog, Full Grade Coverage, Laser-Aligned Columns) -->
  <div v-else-if="!racingError" class="event-catalog racing-list-catalog" :class="{'is-busy': racingListBusy}">
    <a v-for="item in racingList" :key="item.id" class="event-catalog-row racing-catalog-row racing-event-row" :href="racingHref(item.kind==='races' ? 'races' : 'events', item.id)" @click="racingLink($event, $event.currentTarget.href)">
      <span class="racing-row-grade-slot">
        <span class="horse-grade" :class="racingGradeClass(item.grade)">{{ item.grade || '未分级／待核实' }}</span>
      </span>
      <span class="event-catalog-main">
        <b>{{ item.date ? item.date + ' ' : '' }}{{ item.zh }}</b>
        <span v-if="racingOriginalNameList(item).length" class="racing-alt-line">
          <span v-for="alt in racingOriginalNameList(item)" :key="alt">{{ alt }}</span>
        </span>
      </span>
      <span class="event-catalog-facts racing-event-facts">
        <span class="racing-ef-col"><span v-if="item.surface" class="horse-badge" :class="'racing-surface-'+racingSurfaceKind(item.surface)">{{ item.surface }}</span></span>
        <span class="racing-ef-col"><span v-if="item.distance" class="horse-badge racing-num">{{ racingNumber(item.distance) }} 米</span></span>
        <span class="racing-ef-col"><span v-if="item.country" class="horse-badge">{{ item.country }}</span></span>
      </span>
      ${CHEVRON_SVG}
    </a>
  </div>

  <div v-if="racingPageCount>1 && !racingLoading && !racingError" class="ui-pager">
    <span class="racing-num">{{ (racingPage-1)*30+1 }}–{{ Math.min(racingPage*30,racingTotal) }} / {{ racingTotal }}</span>
    <div>
      <button :disabled="racingPage<=1" @click="racingSearch(racingPage-1)">上一页</button>
      <button v-for="(page,index) in racingPages" :key="index" :disabled="page==='…'" :class="{active:page===racingPage}" @click="racingSearch(page)">{{ page }}</button>
      <button :disabled="racingPage>=racingPageCount" @click="racingSearch(racingPage+1)">下一页</button>
    </div>
  </div>
</template>
`;
