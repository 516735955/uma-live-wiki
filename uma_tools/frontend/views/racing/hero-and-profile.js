import { CHEVRON_SVG } from "/uma_tools/frontend/views/racing/hub-and-directory.js";

/* Strictly reuses site's classic .entity-hero (zero custom invented Hero) + Prototype Horse Video Aside + Flat Honors */
export const heroTemplate = `
  <div class="entity-hero" :class="{'entity-hero-text': !racingContent.photo}">
    <div v-if="racingContent.photo" class="entity-cover horse-cover" :class="{'portrait-cover':racingKind==='people','event-cover':racingKind==='courses'||racingKind==='farms','racing-logo-cover':racingContent.image_type==='logo','racing-logo-light':racingContent.image_tone==='light'}">
      <img v-if="racingFailedCover!==racingContent.photo" v-media-src="racingContent.photo" :alt="racingCover.label" :data-original="racingCover.original" :data-source="racingCover.source" fetchpriority="high" @load="racingCheckPhoto($event, racingContent)" @error="racingFailedCover=racingContent.photo">
      <button v-else class="text-link racing-cover-retry" @click="racingFailedCover=''">重新加载图片</button>
    </div>
    <div class="entity-intro">
      <div class="hero-chip-row racing-hero-badges">
        <span class="entity-kind">{{ racingLabel }}</span>
        <template v-for="badge in racingHeroBadges" :key="badge.label">
          <span v-if="badge.kind==='grade'" class="horse-grade" :class="badge.cls">{{ badge.label }}</span>
          <span v-else class="horse-badge" :class="badge.cls">{{ badge.label }}</span>
        </template>
      </div>
      <div class="racing-hero-title-row">
        <h1>{{ racingKind==='races' && racingContent.date ? racingContent.date.slice(0,4)+'年 '+racingContent.zh : racingContent.zh }}</h1>
        <account-actions v-if="racingAccountKind" :kind="racingAccountKind" :entity="racingContent.id" :title="racingContent.zh"></account-actions>
      </div>
      <p v-if="racingOriginalNameList(racingContent).length" class="entity-reading">
        <span v-for="(alt,idx) in racingOriginalNameList(racingContent)" :key="alt" :class="{'racing-alt-gap': idx>0}" :lang="alt===String(racingContent.ja || '').trim() ? 'ja' : 'en'">{{ alt }}</span>
      </p>

      <dl v-if="racingHeroFacts.length" class="entity-meta">
        <div v-for="fact in racingHeroFacts" :key="fact[0]">
          <dt>{{ fact[0] }}</dt>
          <dd class="racing-num">
            <a v-if="racingFactHref(fact[0])" class="text-link" :href="racingFactHref(fact[0])" @click="racingLink($event,$event.currentTarget.href)">{{ fact[1] }}</a>
            <template v-else>{{ fact[1] }}</template>
          </dd>
        </div>
      </dl>

      <div v-if="racingContent.roles?.length>1" class="anime-version-switch" role="group" aria-label="人物身份">
        <button v-for="role in racingContent.roles" :key="role" :aria-pressed="racingRole===role" :class="{active:racingRole===role}" @click="racingSetRole(role)">{{ role==='jockey'?'骑手':'调教师' }}</button>
      </div>
      <div v-if="racingKind==='horses' && racingContent.cids?.length" class="performer-chip-list compact">
        <a v-for="cid in racingContent.cids" :key="cid" class="performer-chip character-chip" :style="{'--chip-color':characterColor(cid)}" :href="racingHref('horses',racingContent.id)" @click="racingLink($event,$event.currentTarget.href)">
          <img v-media-src="characterImage(cid)" alt="">
          <span>{{ characterName(cid) }}</span>
        </a>
      </div>
      <div v-if="racingContent.honors?.length" class="horse-awards">
        <button v-for="honor in racingContent.honors.filter(h=>h.featured).slice(0,3)" :key="honor.id" class="horse-award-chip" @click="racingHonor(honor.id)">{{ honor.title }}</button>
      </div>
      <div v-if="racingReplaySources.length" class="hero-chip-row racing-action-row">
        <template v-for="source in racingReplaySources" :key="source.url">
          <form v-if="source.method==='POST'" :action="source.url" method="post" target="_blank" class="racing-source-form">
            <input v-for="field in source.fields" :key="field[0]" type="hidden" :name="field[0]" :value="field[1]">
            <button type="submit" class="racing-action-btn">{{ source.label }}</button>
          </form>
          <a v-else class="racing-action-btn" :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.label }}</a>
        </template>
      </div>
    </div>
    <aside v-if="racingHorseVideos.length" class="hero-video-aside">
      <b>原型马解说视频</b>
      <a v-for="video in racingHorseVideos" :key="video.id" class="horse-link-chip" :href="'https://www.bilibili.com/video/'+video.id+'/'" target="_blank" rel="noopener">{{ video.title }}</a>
    </aside>
  </div>
`;

export const profileTabTemplate = `
    <section v-if="racingTab==='profile'" class="entity-section">
      <dl v-if="racingProfileFacts.length" class="profile-facts">
        <div v-for="fact in racingProfileFacts" :key="fact[0]">
          <dt>{{ fact[0] }}</dt>
          <dd class="racing-num">
            <a v-if="racingFactHref(fact[0])" class="text-link" :href="racingFactHref(fact[0])" @click="racingLink($event,$event.currentTarget.href)">{{ fact[1] }}</a>
            <template v-else>{{ fact[1] }}</template>
          </dd>
        </div>
      </dl>

      <template v-if="racingContent.major_wins?.length">
        <div class="section-toolbar"><span class="credit-role-tag">主要胜利</span></div>
        <div class="horse-wins racing-major-wins">
          <a v-for="win in racingContent.major_wins" :key="win.id" class="horse-win-medal" :class="win.grade ? 'horse-win-'+String(win.grade).toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^gi$/,'g1').replace(/^gii$/,'g2').replace(/^giii$/,'g3') : 'horse-win-g1'" :href="racingHref('races',win.id)" @click="racingLink($event,$event.currentTarget.href)">
            <span class="racing-num">{{ win.date.slice(0,4) }}</span> {{ win.name }}
          </a>
        </div>
      </template>

      <template v-for="(section,index) in racingProfileParagraphs" :key="index">
        <div v-if="section.title" class="section-toolbar racing-para-toolbar"><span class="credit-role-tag">{{ section.title }}</span></div>
        <p class="horse-paragraph">{{ section.text || section }}</p>
        <div v-if="racingProfileImages[index]" class="racing-inline-photo">
          <img v-if="!racingProfileImages[index].unavailable" class="image-view-trigger" v-media-src="racingProfileImages[index].url" :data-original="racingProfileImages[index].original || racingProfileImages[index].url" :data-source="racingProfileImages[index].source" :alt="racingProfileImages[index].label || racingContent.zh" loading="lazy" @error="racingProfileImages[index].unavailable=true">
        </div>
      </template>

      <!-- Curated Related Prototype Horses Preview for People without Long Prose Biographies -->
      <template v-if="racingKind==='people' && racingProfileParagraphs.length <= 1 && racingContent.related_horses?.length">
        <div class="section-toolbar racing-para-toolbar">
          <span class="credit-role-tag">主要合作原型马</span>
          <button v-if="racingContent.related_horses.length > 6" type="button" class="text-link racing-num" @click="racingSetTab('related')">查看全部 {{ racingContent.related_horses.length }} 匹</button>
        </div>
        <div class="racing-people-preview-grid">
          <a v-for="horse in racingContent.related_horses.slice(0, 6)" :key="horse.id" class="racing-people-preview-card" :href="racingHref('horses', horse.id)" @click="racingLink($event, $event.currentTarget.href)">
            <img v-if="horse.photo || racingHorseImage(horse.id)" class="racing-people-preview-thumb" v-media-src="horse.photo || racingHorseImage(horse.id)" :alt="horse.zh" loading="lazy">
            <img v-else class="racing-people-preview-thumb" :src="racingThumbFallback(horse.zh, 'horse')" :alt="horse.zh" loading="lazy">
            <div class="racing-people-preview-copy">
              <span class="racing-people-preview-name">{{ horse.zh }}</span>
              <span class="racing-people-preview-meta">
                <span v-if="horse.relation" class="horse-badge">{{ horse.relation }}</span>
                <span v-if="horse.period" class="horse-badge racing-num">{{ horse.period }}</span>
                <span v-else-if="horse.years?.length" class="horse-badge racing-num">{{ horse.years.slice(0, 3).join('、') }}</span>
              </span>
            </div>
          </a>
        </div>
      </template>

      <!-- Natural integration of remaining deduplicated photos (no captions, no source links; lightbox handles original link) -->
      <div v-if="racingProfileExtraImages.length" class="racing-inline-gallery" :class="{'is-diagram-gallery': racingKind==='courses'}">
        <div v-for="image in racingProfileExtraImages" :key="image.url" class="racing-inline-gallery-item" :class="{'racing-logo-light': image.tone==='light'}">
          <img v-if="!image.unavailable" class="image-view-trigger" v-media-src="image.url" :data-original="image.original || image.url" :data-source="image.source" :alt="image.label || racingContent.zh" loading="lazy" @error="image.unavailable=true">
        </div>
      </div>

      <template v-if="racingContent.facilities?.length">
        <div class="section-toolbar"><span class="credit-role-tag">繁育与养老设施</span></div>
        <div class="event-catalog racing-list-catalog">
          <a v-for="facility in racingContent.facilities" :key="facility.id" class="event-catalog-row racing-catalog-row" :href="racingHref('farms',facility.id)" @click="racingLink($event,$event.currentTarget.href)">
            <span class="event-catalog-main"><b>{{ facility.zh }}</b></span>
            <span class="event-catalog-facts racing-row-facts">
              <span v-if="facility.relation" class="horse-badge">{{ facility.relation }}</span>
              <span v-if="facility.period" class="horse-badge racing-num">{{ facility.period }}</span>
            </span>
            ${CHEVRON_SVG}
          </a>
        </div>
      </template>

      <template v-if="racingContent.silks?.length">
        <div class="section-toolbar"><span class="credit-role-tag">胜负服</span></div>
        <div class="racing-silks">
          <div v-for="silk in racingContent.silks" :key="silk.url" class="racing-silk-item">
            <img class="image-view-trigger" v-media-src="silk.url" :data-original="silk.url" :data-source="silk.source" :alt="silk.owner+'的胜负服'">
            <span v-if="silk.owner">{{ silk.owner }}</span>
          </div>
        </div>
      </template>

      <!-- Clean Flat Honors (eliminates silly 1-line accordions like Figure 3) -->
      <template v-if="racingContent.honors?.length">
        <div class="section-toolbar"><span class="credit-role-tag">荣誉与表彰</span></div>
        <div v-if="racingSimpleHonors.length" class="racing-flat-honors">
          <component v-for="honor in racingSimpleHonors" :key="honor.id" :id="'honor-'+honor.id" :is="honor.races?.[0]?.id ? 'a' : 'div'" class="racing-honor-pill-card racing-honor-anchor" :href="honor.races?.[0]?.id ? racingHref('races', honor.races[0].id) : undefined" @click="honor.races?.[0]?.id && racingLink($event, $event.currentTarget.href)">
            <span class="racing-honor-pill-title">{{ honor.title }}</span>
            <span v-if="honor.period || honor.years?.length" class="horse-badge racing-num">{{ honor.period || honor.years.join('、') }}</span>
          </component>
        </div>
        <div v-if="racingDetailedHonors.length" class="racing-detail-honors">
          <div v-for="honor in racingDetailedHonors" :key="honor.id" :id="'honor-'+honor.id" class="racing-honor-card racing-honor-anchor">
            <div class="racing-honor-card-head">
              <span class="racing-honor-card-title">{{ honor.title }}</span>
              <span v-if="honor.period || honor.years?.length" class="horse-badge racing-num">{{ honor.period || honor.years.join('、') }}</span>
            </div>
            <p v-if="honor.definition" class="horse-paragraph racing-honor-def">{{ honor.definition }}</p>
            <div v-if="honor.races?.length" class="hero-chip-row">
              <a v-for="race in honor.races" :key="race.id" class="horse-link-chip" :href="racingHref('races',race.id)" @click="racingLink($event,$event.currentTarget.href)">{{ race.label }}</a>
            </div>
          </div>
        </div>
      </template>

      <template v-if="racingContent.combinations?.length">
        <div class="section-toolbar"><span class="credit-role-tag">赛事组合</span></div>
        <div class="racing-detail-honors">
          <div v-for="combination in racingContent.combinations" :key="combination.title+combination.events.map(e=>e.id).join(',')" class="racing-honor-card">
            <div class="racing-honor-card-head">
              <span class="racing-honor-card-title">{{ combination.title }}</span>
            </div>
            <p v-if="combination.definition" class="horse-paragraph racing-honor-def">{{ combination.definition }}</p>
            <div class="hero-chip-row">
              <a v-for="event in combination.events" :key="event.id" class="horse-link-chip" :href="racingHref('events',event.id)" @click="racingLink($event,$event.currentTarget.href)">{{ event.label }}</a>
            </div>
          </div>
        </div>
      </template>
    </section>
`;
