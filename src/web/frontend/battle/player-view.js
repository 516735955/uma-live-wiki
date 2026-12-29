export const playerPanels = `
<div v-if="player.panel" class="bg-modal-mask player-mask" @click.self="player.close">
  <section class="player-sheet" :data-page="player.panel" role="dialog" aria-modal="true">
    <header>
      <button v-if="player.panel==='match'" @click="player.backHistory" class="history-back" aria-label="返回历史战绩">返回</button>
      <button v-if="player.panel==='card' && player.contacts.length" @click="player.credits" class="history-back">返回</button>
      <component v-if="player.panel==='credits'" :is="isIdentify ? player.identifyMark : 'i'" class="about-mark"
        :class="isIdentify ? 'identify-symbol' : 'beat-symbol'" aria-hidden="true"/>
      <h2>{{ ({credits:gameName,card:player.cardTitle,history:'历史战绩',match:'答题复盘',badge:player.honorTitle,guestFavorite:'选择本命马娘',roster:'切换展台角色',outfit:'更换服装'})[player.panel] }}</h2>
      <button class="player-close" aria-label="关闭" @click="player.close">×</button>
    </header>
    <div v-if="player.busy" role="status" class="player-wait">加载中...</div>
    <button v-else-if="player.failed" class="bg-btn-soft" @click="player.retry">重试</button>
    <article v-else-if="player.panel==='credits'" class="about-game">
      <template v-if="isIdentify">
        <p>只看一双眼睛、一截尾巴，你能认出她吗？也可以跟着逐条揭开的史实线索推理，或把三封留言一一配给写下它们的马娘。</p>
        <p>先试试四选一，再藏起选项挑战盲选。邀请好友来场冲线赛，看看谁先认出她！</p>
      </template>
      <template v-else>
        <p>听旋律猜歌名，凭歌声或台词认出马娘。合唱赛里，两位歌手都选对才算命中。</p>
        <p>在单人正式赛中提升五维能力，或邀请好友参加冲线赛，比比谁听得准、答得快。</p>
      </template>
      <dl>
        <template v-for="(indices,role) in {作者:[0,2],联系:[0,1]}" :key="role">
          <template v-if="role!=='作者' || indices.some(i => player.contacts[i]?.card)">
            <dt>{{role}}</dt>
            <dd>
              <div v-for="i in indices" :key="i" class="profile-tag">
                <button v-if="player.contacts[i]?.card" @click="player.card(player.contacts[i].card)" :aria-label="player.contacts[i].card.nickname+'的'+player.cardTitle">
                  <img :src="player.avatar(player.contacts[i].card) || '/media/battle/hall.svg'" alt="">
                  <span>{{player.contacts[i].card.nickname}}</span>
                </button>
                <span v-else-if="role==='联系' && player.contacts[i]?.qq" class="profile-tag-fallback">QQ {{player.contacts[i].qq}}</span>
                <a v-if="role==='联系' && player.contacts[i]?.qqURL" class="qq-contact" :href="player.contacts[i].qqURL"
                  :title="'QQ '+player.contacts[i].qq"
                  :aria-label="'用 QQ 联系 '+(player.contacts[i].card?.nickname || player.contacts[i].qq)+' '+player.contacts[i].qq">QQ</a>
                <a v-if="role==='联系' && player.contacts[i]?.email" :href="'mailto:'+player.contacts[i].email" :title="player.contacts[i].email" :aria-label="'发邮件至 '+player.contacts[i].email">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <rect x="2" y="4" width="20" height="16" rx="4"/><path d="m3 6 9 7 9-7"/>
                  </svg>
                </a>
              </div>
            </dd>
          </template>
        </template>
      </dl>
    </article>
    <character-picker v-else-if="player.panel==='guestFavorite'" game :rows="player.roster" :selected="guestFavoriteDraft"
      @pick="guestFavoriteDraft=$event;player.close()"/>
    <character-picker v-else-if="player.panel==='roster'" game :rows="player.roster" :selected="showcaseCharacterId"
      @pick="selectShowcaseCharacter($event);player.close()" @preview="preloadCharacter"/>
    <template v-else-if="player.panel==='outfit' && screen==='lobby' && tab==='achievements'">
      <battle-pages :rows="outfits(showcaseCharacterId)" grid="player-outfits" :cell="180" :tall="60" v-slot="{items}">
        <button v-for="item in items" :key="item.id"
          :class="{chosen:item.id===selectedOutfit(item.characterId)}"
          @click="dress(item.characterId,item.id);player.close()">{{item.outfitLabel}}</button>
      </battle-pages>
    </template>
    <template v-else-if="player.panel==='badge' && player.badge">
      <div class="award-focus">
        <component :is="isIdentify ? player.identifyMedal : 'medal'" :id="player.badge.id" :lit="player.badge.unlocked"/>
        <nav class="badge-tiers" v-if="player.badge.id.startsWith('axis-')">
          <button v-for="item in axisTiers(player.badge.id)" :key="item.id" :class="{lit:item.unlocked,chosen:player.badge.id===item.id}" @click="player.badge=item">{{item.name}}</button>
        </nav>
        <h2 v-else>{{player.badge.name}}</h2><p>{{player.badge.desc}}</p>
        <b v-if="player.account && !player.badge.unlocked">{{player.badge.progress}} / {{player.badge.target}}</b>
      </div>
      <div class="player-actions" v-if="player.account && player.badge.unlocked">
        <button class="bg-btn-soft" @click="player.toggleBadge(player.badge.id)">{{player.featured.includes(player.badge.id)?'取消精选':'设为精选'}}</button>
        <button class="bg-btn-primary" @click="player.share('badge',player.badge)">分享</button>
      </div>
      <button v-else-if="!player.account" class="bg-btn-primary" @click="player.close();openSiteLogin()">登录</button>
    </template>
    <template v-else-if="player.panel==='card' && player.openCard">
      <article class="career-card" :style="{'--oshi':charInfo(player.openCard.oshi)?.main||'var(--turf)'}">
        <img v-if="player.art(player.openCard.oshi) && player.art(player.openCard.oshi)!==player.avatar(player.openCard)"
          class="career-art" :class="{portrait:charInfo(player.openCard.oshi)?.stand}" :src="player.art(player.openCard.oshi)" alt="">
        <div class="career-who">
          <img v-if="player.openCard.level" :src="rankIconFor(player.openCard.level)" :alt="player.openCard.level">
          <h2><img v-if="player.avatar(player.openCard)" class="career-avatar" :src="player.avatar(player.openCard)" alt="头像"><span>{{gameText(player.openCard.nickname)}}</span></h2>
          <strong>{{player.openCard.ability?.level?'综合 '+player.openCard.ability.points:'未定级'}}</strong>
          <span v-if="charInfo(player.openCard.oshi)" class="career-oshi">本命马娘 {{gameText(charName(player.openCard.oshi))}}</span>
        </div>
        <ability-chart :ability="player.openCard.ability" @train="player.close();trainMode($event)"/>
        <div class="career-best" v-if="player.openCard.result">
          <span>{{player.titleOf(player.openCard.result.config)}}</span>
          <strong>{{player.headline(player.openCard.result)}}　{{player.openCard.result.score}}分</strong>
        </div>
        <footer v-if="player.cardBadges.length">
          <span v-for="id in player.cardBadges" :key="id">
            <component :is="isIdentify ? player.identifyMedal : 'medal'" :id="id" :lit="true"/>{{player.badgeName(id)}}
          </span>
        </footer>
      </article>
      <div class="player-actions">
        <button class="bg-btn-soft" v-if="player.own" @click="player.recent()">历史战绩</button>
        <button class="bg-btn-soft" v-if="player.own && player.openCard.result" @click="player.save({runId:null})">隐藏成绩</button>
        <button class="bg-btn-primary" @click="player.share('card',player.openCard)">分享</button>
      </div>
    </template>
    <template v-else-if="player.panel==='history'">
      <div v-if="!player.history.length" class="bg-empty">暂无战绩</div>
      <battle-pages v-else :rows="player.history" :position="player.historyTop" :tall="70" v-slot="{items}">
      <button class="past-match" v-for="item in items" :key="item.runId" @click="player.detail(item.runId,$event.currentTarget.parentElement.scrollTop)">
        <img class="rank-emblem" v-if="item.level" :src="rankIconFor(item.level)" :alt="item.level"><span><b>{{player.titleOf(item.kind==='room'?{...item.config,play:'room'}:item.config)}}</b>
          <small>{{player.date(item.finishedAt)}}　{{item.personalBest?'个人最佳':''}}</small></span>
        <strong>{{player.headline(item)}}</strong>
      </button>
      </battle-pages>
      <nav v-if="player.offset || player.more" class="battle-pager"><button :disabled="!player.offset" @click="player.recent(player.offset-20)">上一页</button><b>{{player.offset/20+1}}</b><button :disabled="!player.more" @click="player.recent(player.offset+20)">下一页</button></nav>
    </template>
    <template v-else-if="player.panel==='match' && player.result">
      <h3><img class="rank-emblem" v-if="player.result.level" :src="rankIconFor(player.result.level)" :alt="player.result.level"> {{player.titleOf(player.result.kind==='room'?{...player.result.config,play:'room'}:player.result.config)}}</h3>
      <div class="history-score">
        <span>{{player.headline(player.result)}}</span>
        <span v-if="player.result.score!=null">{{player.result.score}}分</span>
      </div>
      <div class="past-standings" v-if="player.result.lanes">
      <div v-for="lane in player.result.lanes" class="past-round"><b>{{player.place(player.result.lanes,lane)}}　{{lane.name}}</b><span>{{lane.meters}}m</span></div>
      </div>
      <div class="player-actions">
        <button class="bg-btn-soft" v-if="player.result.ranked && player.result.kind==='solo'" @click="player.save({runId:player.result.runId})">展示在名片</button>
        <button class="bg-btn-primary" @click="player.share('match',player.result)">分享</button>
      </div>
      <dialogue v-if="!isIdentify && speechTrack?.key.startsWith('past-')" :detail="speechTrack.detail"/>
      <battle-pages v-if="player.result.rounds?.length" :rows="player.result.rounds" :tall="98" grid="past-recap" v-slot="{items}">
      <div class="past-round" v-for="r in items" :key="r.index">
        <b :style="{color:r.correct?'var(--ok)':'var(--bad)',whiteSpace:isIdentify?'nowrap':null}">{{r.correct?'✓':'×'}} {{r.index}}</b>
        <template v-if="isIdentify">
          <button v-if="r.clip?.detail || r.detail" class="bg-chip"
            @click="playHistory(player.result,r.clip?.detail ? r : {...r,clip:{detail:r.detail}})">回看</button>
          <span style="min-width:0;overflow-wrap:anywhere;text-wrap:balance">{{gameText(player.answerLabel(r.expected,r) || '—')}}
            <small v-if="r.rejection || r.timedOut">{{r.rejection==='audio_required'?'题图未加载':verdict(r)}}</small>
            <small v-else-if="!r.correct">你的答案　{{gameText(player.answerLabel(r.answers,r) || '未作答')}}</small>
          </span>
        </template>
        <template v-else>
          <button v-if="r.clip" class="bg-chip" @click="playHistory(player.result,r)">{{ playingCompareId === 'past-'+player.result.runId+'-'+r.index ? '停止' : '重听' }}</button>
          <span>{{r.expected?.map(a=>a.label).join('、')||'—'}}
            <b v-if="player.result.config.mode==='song'">{{songInfo(r.expected?.[0]?.id)?.zh}}</b>
            <small v-if="r.rejection">{{verdict(r)}}</small>
            <small v-else-if="!r.correct">{{gameText(r.timedOut?'超时':r.answers?.map(id=>r.options?.find(o=>o.id===id)?.label||charInfo(id)?.zh||songInfo(id)?.title||'').join('、'))}}</small>
          </span>
        </template>
        <span>{{isIdentify && !Number.isFinite(r.elapsedMs) ? '—' : (r.elapsedMs/1000).toFixed(1)+'秒'}}</span>
      </div>
      </battle-pages>
    </template>
  </section>
</div>
<div v-if="player.picture" class="poster-preview" role="dialog" aria-label="分享" @click.self="player.closePreview">
  <button aria-label="关闭预览" @click="player.closePreview">×</button>
  <span v-if="player.picture==='wait'">加载中...</span>
  <span v-else-if="player.picture==='error'">请重新分享</span>
  <template v-else>
    <img :src="player.picture" :alt="gameName+'分享海报'">
    <div v-if="device.android" class="poster-actions">
      <button class="bg-btn-soft" @click="device.poster(player.picture,'save')">保存图片</button>
      <button class="bg-btn-soft" @click="device.poster(player.picture,'share')">分享</button>
    </div>
    <div v-else class="poster-actions">
      <a class="bg-btn-soft" :href="player.picture" :download="gameName+'.png'">保存图片</a>
      <button v-if="player.shareable" class="bg-btn-soft" @click="player.sendPoster">分享</button>
    </div>
  </template>
</div>
<div v-if="player.showWait" class="slow-pulse" role="status">
  <component :is="isIdentify ? player.identifyMark : 'i'" :class="isIdentify ? 'identify-symbol' : 'beat-symbol'" aria-hidden="true"/>加载中...
</div>
`;
