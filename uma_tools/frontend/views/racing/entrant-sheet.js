import { CLEAR_SVG } from "/uma_tools/frontend/views/racing/hub-and-directory.js";

const BACK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>`;

/* Authentic centered-on-subject pedigree-lab graph inside the entrant sheet:
 * subject centered, ancestors above, siblings left, breeding left/below with foals,
 * descendants right with intermediate generations, progressive disclosure, zero horizontal scroll.
 */
export const entrantSheetTemplate = `
<Transition name="racing-sheet">
  <div v-if="racingCardId" class="racing-sheet entity-detail" @keydown.esc="racingCloseCard()">
    <div class="racing-sheet-backdrop" aria-hidden="true" @click="racingCloseCard()"></div>
    <section class="sheet-panel" :class="{'is-wide-sheet': Boolean(racingCardGraph)}" role="dialog" aria-modal="true" aria-labelledby="racing-card-title">
      <div class="inspector-card racing-inspector-card">
        <header class="inspector-heading racing-inspector-heading">
          <div class="inspector-identity">
            <div class="racing-inspector-bar">
              <span class="inspector-type">参赛马档案</span>
              <button v-if="racingCardStack.length" type="button" class="racing-sheet-back" @click="racingCardBack()">
                ${BACK_SVG}
                <span>返回 {{ racingCardStack[racingCardStack.length - 1].zh }}</span>
              </button>
            </div>
            <h2 id="racing-card-title">{{ racingCard?.zh || '马匹资料' }}</h2>
            <p v-if="racingCard && racingOriginalNameList(racingCard).length" class="racing-inspector-reading">
              <span v-for="(alt,idx) in racingOriginalNameList(racingCard)" :key="alt" :class="{'racing-alt-gap': idx>0}">{{ alt }}</span>
            </p>
            <span v-if="racingCardSex" class="detail-sex" :class="{'is-female': /牝|母/.test(racingCardSex)}">{{ racingCardSex }}</span>
          </div>
          <button type="button" class="sheet-close" aria-label="关闭马匹资料" @click="racingCloseCard()">${CLEAR_SVG}</button>
        </header>

        <div class="racing-inspector-body">
          <content-state v-if="racingCardError" state="error" subject="马匹资料" retry @retry="racingOpenCard(racingCardId)"></content-state>
          <content-state v-else-if="racingCardLoading" state="loading" subject="马匹资料"></content-state>
          <template v-else-if="racingCard">
            <content-state v-if="!racingCardCoreFacts.length && !racingCardParents.length" state="uncollected" reason="基础资料暂缺"></content-state>
            <dl class="entity-meta horse-details racing-inspector-facts">
              <div v-for="fact in racingCardCoreFacts" :key="fact[0]" class="horse-fact">
                <dt>{{ fact[0] }}</dt>
                <dd class="racing-num">{{ fact[1] }}</dd>
              </div>
              <div v-for="parent in racingCardParents" :key="parent.label" class="horse-fact">
                <dt>{{ parent.label }}</dt>
                <dd>
                  <a v-if="parent.prototype_id" class="text-link" :href="racingHref('horses',parent.prototype_id)" @click="racingLink($event,$event.currentTarget.href)">{{ parent.zh }}</a>
                  <button v-else-if="parent.id" type="button" class="text-link" @click="racingOpenCard(parent.id,true)">{{ parent.zh }}</button>
                  <template v-else>{{ parent.zh || '暂缺' }}</template>
                </dd>
              </div>
            </dl>

            <!-- Centered-on-Subject Pedigree Graph (Matches pedigree-lab Visual Grammar) -->
            <div v-if="racingCardGraph" class="racing-ped-board">
              <div class="racing-ped-board-head">
                <span class="credit-role-tag">血缘关系图</span>
                <div v-if="racingCardGraph.groups.length > 1" class="ui-filter-group racing-ped-filters">
                  <button type="button" :class="{active: racingCardPedigreeFilter==='all'}" @click="racingCardPedigreeFilter='all';racingCardHoverKey=''">全部 <span class="racing-num">{{ racingCardGraph.total }}</span></button>
                  <button v-for="g in racingCardGraph.groups" :key="g.key" type="button" :class="{active: racingCardPedigreeFilter===g.key}" @click="racingCardPedigreeFilter=g.key;racingCardHoverKey=''">{{ g.label }} <span class="racing-num">{{ g.count }}</span></button>
                </div>
              </div>

              <div class="racing-ped-viewport">
                <div class="racing-ped-stage" :class="{'has-hover-path': Boolean(racingCardHoverKey)}" :style="{ width: racingCardGraph.width + 'px', height: racingCardGraph.height + 'px' }">
                  <svg :width="racingCardGraph.width" :height="racingCardGraph.height" :viewBox="'0 0 '+racingCardGraph.width+' '+racingCardGraph.height" aria-hidden="true">
                    <path v-for="edge in racingCardGraph.edges" :key="edge.id" :d="edge.d" class="racing-ped-edge-line" :class="[edge.group, {'is-path-edge': racingCardEdgeActive(edge)}]"></path>
                  </svg>

                  <template v-for="node in racingCardGraph.nodes" :key="node.key">
                    <div v-if="node.isRoot" class="racing-ped-node is-root" :class="{'is-path-node': !racingCardActiveNodeSet || racingCardActiveNodeSet.has(node.key)}" :style="{ left: node.left+'px', top: node.top+'px', width: node.w+'px', minHeight: node.h+'px' }">
                      <span v-if="node.sex" class="racing-ped-sex" :class="node.sex.code">{{ node.sex.text }}</span>
                      <span class="racing-ped-name">{{ node.zh }}</span>
                    </div>

                    <a v-else-if="node.isUma" class="racing-ped-node is-role" :class="{'is-path-node': racingCardActiveNodeSet && racingCardActiveNodeSet.has(node.key)}" :style="{ left: node.left+'px', top: node.top+'px', width: node.w+'px', minHeight: node.h+'px', '--chip-color': node.color }" :href="racingHref('horses',racingHorseId(node.cid))" @click="racingLink($event, $event.currentTarget.href)" @mouseenter="racingCardHoverKey=node.key" @mouseleave="racingCardHoverKey=''" @focus="racingCardHoverKey=node.key" @blur="racingCardHoverKey=''">
                      <span v-if="node.tag" class="ped-tag" :class="node.group">{{ node.tag }}</span>
                      <img v-if="racingHorseImage(node.cid)" class="racing-ped-avatar" v-media-src="racingHorseImage(node.cid)" alt="" :style="{'border-color': node.color}">
                      <span class="racing-ped-name">{{ node.zh }}</span>
                    </a>

                    <button v-else-if="!node.isFoal && node.id" type="button" class="racing-ped-node is-horse" :class="{'is-path-node': racingCardActiveNodeSet && racingCardActiveNodeSet.has(node.key)}" :style="{ left: node.left+'px', top: node.top+'px', width: node.w+'px', minHeight: node.h+'px' }" @click="racingOpenCard(node.id, true)" @mouseenter="racingCardHoverKey=node.key" @mouseleave="racingCardHoverKey=''" @focus="racingCardHoverKey=node.key" @blur="racingCardHoverKey=''">
                      <span v-if="node.tag" class="ped-tag" :class="node.group">{{ node.tag }}</span>
                      <span class="racing-ped-name">{{ node.zh }}</span>
                    </button>

                    <div v-else class="racing-ped-node" :class="[node.isFoal ? 'is-foal' : 'is-horse', {'is-path-node': racingCardActiveNodeSet && racingCardActiveNodeSet.has(node.key)}]" :style="{ left: node.left+'px', top: node.top+'px', width: node.w+'px', minHeight: node.h+'px' }" @mouseenter="racingCardHoverKey=node.key" @mouseleave="racingCardHoverKey=''">
                      <span v-if="node.tag" class="ped-tag" :class="node.group">{{ node.tag }}</span>
                      <span class="racing-ped-name">{{ node.zh }}</span>
                    </div>
                  </template>
                </div>
              </div>
              <p class="racing-ped-mobile-hint">左右滑动查看完整血缘关系</p>

              <div v-if="racingCardGraph.hidden.sibling || racingCardGraph.hidden.descendant || racingCardGraph.hidden.breeding || racingCardGraph.expanded.sibling || racingCardGraph.expanded.descendant || racingCardGraph.expanded.breeding" class="racing-ped-disclosures">
                <button v-if="racingCardGraph.hidden.sibling || racingCardGraph.expanded.sibling" type="button" class="horse-link-chip" @click="racingToggleCardPedigreeExpand('sibling')">
                  {{ racingCardGraph.expanded.sibling ? '收起部分同辈' : '展开其余 ' + racingCardGraph.hidden.sibling + ' 位同辈' }}
                </button>
                <button v-if="racingCardGraph.hidden.descendant || racingCardGraph.expanded.descendant" type="button" class="horse-link-chip" @click="racingToggleCardPedigreeExpand('descendant')">
                  {{ racingCardGraph.expanded.descendant ? '收起部分后代' : '展开其余 ' + racingCardGraph.hidden.descendant + ' 位后代' }}
                </button>
                <button v-if="racingCardGraph.hidden.breeding || racingCardGraph.expanded.breeding" type="button" class="horse-link-chip" @click="racingToggleCardPedigreeExpand('breeding')">
                  {{ racingCardGraph.expanded.breeding ? '收起部分繁育' : '展开其余 ' + racingCardGraph.hidden.breeding + ' 条繁育' }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </section>
  </div>
</Transition>
`;
