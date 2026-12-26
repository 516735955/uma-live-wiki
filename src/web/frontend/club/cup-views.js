import { picked, bracket, track, raw, comparison, compareLetter, encore } from './cup-rules.js';
import { playerLabel } from './cup-media.js';

const paths={
  swap:'M3 8h17l-4-4M21 16H4l4 4',
  write:'m4 20 5-1L21 7l-4-4L5 15Zm10-14 4 4',
  ticket:'M2 6h20v4a2 2 0 0 0 0 4v4H2v-4a2 2 0 0 0 0-4ZM15 6v2m0 3v2m0 3v2',
  heart:'M12 21 3.5 12C-2 5 7 0 12 6c5-6 14-1 8.5 6Z',
  star:'m12 2 3 6 7 1-5 5 1.4 7-6.4-3.3L5.6 21 7 14 2 9l7-1Z',
  check:'m4 12 5 5L20 6',
  info:'M12 11v6m0-10v.3M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Z',
  undo:'m8 4-6 6 6 6M2 10h13a6 6 0 0 1 0 12'
};
const icon=k=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const star=`<span class="cp-seal">${icon('star')}</span>`;
const date=date=>Number.isFinite(date)?new Date(date).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}):'';
const round=size=>size===2?'决赛':size===4?'半决赛':size+'强';
export const button=(op,text,cls='',attr='')=>`<button type="button" data-do="${op}" class="${cls}" ${attr}>${text}</button>`;
const index=i=>`data-i="${i}"`;
const pressed=value=>`aria-pressed="${!!value}"`;
const main=(op,text,attr)=>button(op,text,'cp-primary',attr);
const one=(op,i,text,cls='',extra='')=>button(op,text,cls,index(i)+' '+extra);
const panel=(heading,list,controls)=>`<section class="cp-panel"><h2>${heading}</h2><div class="cp-list">${list}</div><footer>${controls}</footer></section>`;
const back=button('return','返回');
const art=key=>`<span class="cp-figure" data-art="${key}"></span>`;

export function views({mode,topics,lookup,history,letter,esc:e,pool,playlist}) {
  const matching=mode==='match', songs=mode==='songs', guessing=letter && !matching;
  const name=key=>e(lookup(key)?.name || '已下架');
  const avatar=key=>lookup(key)?.avatar?`<img class="cp-mini" loading="lazy" src="${e(lookup(key).avatar)}" alt="">`:'';
  const keyed=key=>`data-key="${e(key)}"`;
  const listen=key=>button('listen',playerLabel(),'cp-listen',`${keyed(key)} data-name="${name(key)}" aria-label="试听${name(key)}"`);
  function cast(key) {
    return lookup(key).cast.map(id=>lookup('r:'+id)?.name).filter(Boolean);
  }
  function version(key) {
    const names=cast(key);
    const row=lookup(key);
    return e(names.length?names[0]+(names.length>1?'等'+names.length+'人':''):row.year?row.year+'年':row.album);
  }
  function songRow(key,label='') {
    return `<div class="cp-row cp-record">${avatar(key)}<div>${label?`<small>${label}</small>`:''}
      <a href="/zh-Hans/music/songs/${encodeURIComponent(raw(key))}" target="_blank" rel="noopener">${name(key)}</a>
      <small>${version(key)}</small></div>${listen(key)}</div>`;
  }
  function profile(key,pair) {
    const c=lookup(key);
    const details=track(key)?[c.zh,c.album,c.year,cast(key).join('、')]:
      ['jp','en','birth'].filter(k=>pair.every(item=>lookup(item)?.[k])).map(k=>k==='birth'?'生日'+c[k]:c[k]);
    return `<div class="cp-profile">${avatar(key)}<div>${details.filter(Boolean).map(v=>`<p>${e(v)}</p>`).join('')}</div></div>`;
  }
  function card(key,k,{selected,defender,readOnly,result,confidence,size,returning}) {
    const song=track(key), voted=selected===k;
    const vote=size?'选'+(song?'这首':'她')+(size===2?'夺冠':'晋级'):
      guessing || (readOnly && !matching)?song?'猜这首':'猜她':song?'选这首':'选她';
    const chose=guessing?song?'我猜这首':'我猜她':song?'我选这首':'我选她';
    const pic=art(e(key));
    return `<article class="cp-entry ${song?'track':''} ${voted?'voted':''} ${result?.className || ''}">
      ${result || readOnly?`<div class="cp-pic">${pic}</div>`:one('select',k,pic,'cp-pic',`tabindex="-1" aria-label="${vote}，${name(key)}" ${pressed(voted)}`)}
      <div class="cp-name"><b>${name(key)}</b>${song?`<small>${version(key)}</small>`:''}
        ${button('profile',icon('info'),'cp-info',keyed(key)+` aria-label="查看${name(key)}资料"`)}</div>
      ${song?listen(key):''}
      ${result?`<strong class="cp-verdict">${result.label}</strong>`:
        one('vote',k,icon('heart')+`<span>${voted?chose:vote}</span>`,'cp-vote',`aria-label="${vote}，${name(key)}" ${pressed(voted)} ${readOnly?'disabled':''}`)}
      ${defender===key || returning===key?`<span class="cp-holder">${defender===key?'卫冕冠军':song?'散场曲返场':'返场挑战'}</span>`:''}
      ${(confidence && voted) || result?.stamped?star:''}
    </article>`;
  }
  function pair(q,options) {
    return `<div class="cp-choices ${track(q.pair[0])?'cp-songs':''}">${q.pair.map((key,i)=>card(key,i,{...options,result:options.results?.[i]})).join('')}<i aria-hidden="true"></i></div>`;
  }
  const question=t=>`<h2 class="${[...t].length>20?'cp-long':''}">${e(t)}</h2>`;
  const nextRound=size=>size===4?'决赛':size===8?'四强':size/2+'强';
  function race(row,tree) {
    const {rounds,match}=tree;
    const i=row.votes.length;
    const last=rounds[i-1];
    const winner=last?.pair[last.vote];
    const size=match.size;
    const start=i-match.position+1;
    const offset=Math.floor((match.position-1)/4)*4;
    const seats=Array.from({length:Math.min(4,size/2)},(_,j)=>{
      const pos=start+offset+j;
      const r=rounds[pos];
      const key=r?.pair[r.vote];
      return `<b class="${pos===i?'now':key?'lit':''}">${key?avatar(key)+icon('check'):size===2?icon('heart'):offset+j+1}</b>`;
    }).join('');
    const previous=row.lineage?.at(-1)?.id || row.rematch?.champion;
    const text=last && last.pair[1-last.vote]===previous?name(winner)+'淘汰上届冠军':
      winner?name(winner)+'晋级'+nextRound(last.size):row.rematch?'返场赛':nextRound(size)+'席位';
    const status=`<span class="cp-news" aria-live="polite">${text}</span>`;
    const locked=i || row.rematch;
    return button(locked?'ladder':'edit',status+`<span class="cp-slots" aria-hidden="true">${seats}</span><span>${locked?'看赛程':'调整签表'}</span>`,'cp-race');
  }
  function reserve(row,rounds,i,compact=false) {
    const r=rounds[i];
    const loser=r.pair[1-r.vote];
    const original=rounds[row.pin];
    const old=original?.pair[1-original.vote];
    const which=songs?'散场曲':'返场票';
    const label=row.pin===i?'收回'+which:compact?which:songs?'留作散场曲':'留返场票';
    const confirm=old?`把${name(old)}的${which}换给${name(loser)}？`:'';
    const action=row.pin===i?'收回'+name(loser)+'的'+which:songs?'留'+name(loser)+'作散场曲':'给'+name(loser)+'留返场票';
    return one('reserve',i,icon('ticket')+(compact?label:`<span>${action}</span>`),'cp-reserve',pressed(row.pin===i)+` data-confirm="${confirm}"`);
  }
  function ladder(row) {
    const {rounds,match}=bracket(row.draw,row.votes);
    const list=rounds.slice(0,-1).map(({size,position,pair,vote},i)=>
      `<div class="cp-row">${avatar(pair[vote])}<div><small>${round(size)}第${position}场</small>
      <b>${name(pair[vote])}晋级</b><small>${name(pair[1-vote])}落选</small></div>
      ${reserve(row,rounds,i,true)}</div>`).join('');
    const rest=match.size===row.draw.length?row.draw.slice(2*match.position):[];
    return panel('本届赛程',list+`<div class="cp-row"><div><small>正在进行</small><b>${match.pair.map(name).join(' 对 ')}</b></div>
      ${row.pin===-1 || row.pin===row.votes.length?button('pin',row.pin===-1?(songs?'落选曲留到散场':'给落选者留返场票'):'取消留票','',pressed(row.pin!==-1)):''}</div>`+
      rest.map((key,i)=>i%2?'':`<div class="cp-row"><div><small>第${match.position+1+i/2}场</small><b>${name(key)} 对 ${name(rest[i+1])}</b></div></div>`).join(''),
      (history().length?button('history','票根'):'')+button('reset','重新抽签')+main('return','继续比赛'));
  }
  function ballot(row,preview=false) {
    const tree=row.draw && bracket(row.draw,row.votes);
    const i=tree?row.votes.length:row.index;
    const q=tree?tree.match:row.questions[i];
    const n=tree?row.draw.length-1:row.questions.length;
    const answer=row.votes[i], chosen=picked(answer,mode), hasStar=row.pin===i;
    const context=tree?q.size===2?'决赛':round(q.size)+'第'+q.position+'场':matching?'选你喜欢的':guessing||preview?'猜朋友的选择':'选3票给朋友猜';
    const holder=row.lineage?.at(-1)?.id || row.rematch?.champion;
    const returning=row.rematch?.challenger;
    const tag=guessing?'这票最有把握':'最难选的一票';
    const count=tree?`<progress max="${n}" value="${i}"></progress><span>已投${i}/${n}票</span>`:
      `<span class="cp-tally">${row.questions.map((_,k)=>`<b class="${k===i?'now':picked(row.votes[k],mode)?'lit':''}">${k+1}${row.pin===k?icon('star'):''}</b>`).join('')}</span>`;
    const next=i<n-1?'下一票':!letter?'看我的票根':matching?'看看我们选得一样吗':'交卷揭晓';
    const editor=!letter && !preview && !tree;
    const nextButton=main('next',row.pending?'正在确认':next,chosen?'':'disabled');
    const meter=`<div class="cp-meter"><strong>${context}</strong>${count}</div>`;
    return `<section class="cp-stage ${tree?'cp-bracket':''} ${q.text?.length>42?'cp-extended':''}">
      <header>${meter}${question(tree?topics[row.topic]:q.text)}</header>
      ${pair(q,{selected:answer,defender:holder,returning,readOnly:preview,confidence:hasStar && guessing,size:q.size})}
      ${preview?`<div class="cp-controls">${main('return','回到挑票')}</div>`:`
      <div class="cp-controls">
        ${tree?race(row,tree):''}
        <div class="cp-tools">
          ${i?button('back',icon('undo')+'上一票'):''}
          ${editor?button('edit',track(q.pair[0])?'换歌改题':'换人改题'):''}
          ${tree && i?reserve(row,tree.rounds,i-1):''}
          ${!letter && (!tree || !i) && history().length?button('history','票根'):''}
          ${!guessing?button('note',icon('write')+(row.notes[i]?'改理由':'写理由'),'cp-note',answer===-1?'disabled':''):''}
          ${matching?button('skip',answer===-1?'已跳过':'跳过','',pressed(answer===-1)):''}
          ${tree && !i?button('pin',icon('ticket')+(hasStar?'取消留票':songs?'落选曲留到散场':'给落选者留返场票'),'cp-pin',pressed(hasStar)):''}
        </div>
        ${tree?'':`<div class="cp-bottom">
          ${button('pin',icon('star')+tag,'cp-pin',pressed(hasStar)+(!picked(answer)?' disabled':''))}
          ${nextButton}
        </div>`}
      </div>`}
    </section>`;
  }

  function setup(row) {
    const tree=!!row.draw;
    const champion=row.lineage?.at(-1)?.id;
    const list=tree?Array.from({length:row.draw.length/2},(_,i)=>({pair:row.draw.slice(2*i,2*i+2)})):row.questions;
    return panel(tree?'调整签表':'这次想问什么？',`
      ${champion?`<p>${name(champion)}守擂，沿用上届题目和${row.draw.length}强赛制。</p>`:tree?`<div class="cp-sizes">${[...(row.draw.length===4?[4]:[]),8,16,32].map(n=>
        one('size',n,`<span>${n}强</span><span>${n>pool.length?'名单不足':'共'+(n-1)+'票'}</span>`,'',pressed(row.draw.length===n)+(n>pool.length?' disabled':''))).join('')}</div>
        <details class="cp-edit-topic"><summary>换题　${e(topics[row.topic])}</summary>
          <div class="cp-themes">${topics.map((t,i)=>one('topic',i,t,'',pressed(i===row.topic))).join('')}</div>
        </details>`:''}
      ${list.map(({pair,text},i)=>`<div class="cp-set">
        ${tree?`<small>第${i+1}场</small>`:one('question',i,icon('write')+e(text),'cp-question')}
        <div>${pair.map((key,k)=>one('change',i*2+k,avatar(key)+`<span>${name(key)}${key===champion?'<small>卫冕冠军</small>':''}</span>`+(key===champion?'':icon('swap')),'',key===champion?'disabled':'')).join('')}</div>
      </div>`).join('')}`,button('random','换一批')+main('ready','开始投票'));
  }
  function preview(row,qs,replacing) {
    const chosen=row.chosen;
    const first=chosen[0];
    const partner=qs[first].pair[row.votes[first]];
    const relay=!matching && !track(partner);
    return panel(row.draw?'挑3票给朋友猜':matching?'一起选这5票':'猜我本命',`
      <p>拿到链接并交卷的人都能看到所附的文字。</p>
      ${chosen.map((i,k)=>`<div class="cp-pick"><div class="cp-row">
        <div><b>${e(qs[i].text)}</b>
        ${qs[i].pair.map((key,j)=>`<span class="cp-option ${row.votes[i]===j?'cp-my':''}">${avatar(key)}${name(key)}${row.votes[i]===j?icon('check'):''}</span>`).join('')}
        ${row.votes[i]===-1?'已跳过':''}</div>
        ${row.draw?one('replacePick',i,replacing===i?'收起':'换第'+(k+1)+'票') : ''}</div>
        ${row.notes[i] && row.votes[i]>=0?`<label><input type="checkbox" data-publish="${i}" ${row.publish[i]?'checked':''}>附上这句话「${e(row.notes[i])}」</label>`:''}
        ${replacing===i?qs.map(({pair},j)=>chosen.includes(j)?'':one('choose',j,'第'+(j+1)+'场 '+pair.map(name).join('、'),'cp-alternative')).join(''):''}
      </div>`).join('')}
      ${relay?`<label><input type="checkbox" data-relay ${row.relay?'checked':''}>留半个舞台，请朋友接力</label>
        ${row.relay?button('relayLine','第一票左席 '+name(partner)+'「'+e(row.relay.line)+'」'+icon('write'),'cp-alternative'):''}`:''}`,
      back+button('front','预览邀请')+main('send',row.creating?'重新确认':'生成邀请'));
  }

  function archive() {
    return panel('我的票根',history().map((row,i)=>{
      const key=row.champion?.id;
      return `<div class="cp-row">${key?avatar(key):''}<div><b>${key?name(key):e(row.label)}</b>
        <small>${date(row.date)} 共${row.votes.length}票</small>${key?`<small>${e(topics[row.topic])}</small>`:''}</div>
        ${one('past',i,'回看')}</div>`;
    }).join('')+(songs && playlist()?.keys?.length?button('playlistView','重听收藏曲单'):''),
      button('return','回到本场'));
  }
  function records(row,change=false) {
    const rounds=bracket(row.draw,row.votes).rounds;
    const partner=row.tag>=0?row.tag:row.pin;
    return panel(change?songs?'换散场曲':'换返场搭档':'每一场的选择',
      rounds.map(({pair,vote,size,position},i)=>{
        const loser=pair[1-vote];
        return `<div class="cp-row">${avatar(change?loser:pair[vote])}<div>
          <small>${round(size)}第${position}场</small><b>${name(change?loser:pair[vote])}</b>
          ${!change?`<small>另一边是${name(loser)}</small>${e(row.notes[i])}`:''}</div>
          ${change?one('tag',i,partner===i?'已选':'选这'+(songs?'首':'位'),'',pressed(partner===i)):''}</div>`;
      }).join(''),back);
  }
  function ticket(row) {
    const ids=row.questions.map(({pair},i)=>pair[row.votes[i]]).filter(Boolean);
    const people=ids.filter(key=>!track(key));
    const tracks=ids.filter(track);
    return `<header><span>${date(row.date)}</span><b>${matching?'我的默契票根':'我的本命票根'}</b><span>${ids.length}/${row.questions.length}票</span></header>
      ${people.length?`<div class="cp-trio">${people.map(key=>`<div>${art(e(key))}<b>${name(key)}</b></div>`).join('')}</div>`:''}
      ${tracks.length?`<div class="cp-soundtrack">${tracks.map(key=>songRow(key)).join('')}</div>`:''}
      ${!ids.length?`<div class="cp-empty"><div>${icon('ticket').repeat(row.questions.length)}</div><h2>把票留到下一场</h2></div>`:''}`;
  }
  function changed(row) {
    const older=row.before && history().find(r=>r.id===row.before);
    if(!older) return '';
    const {common,changed}=comparison(older,row);
    return common.length?`<div class="cp-comparison">同样的${common.length}${row.draw?'场':'组'}里，你改了${changed.length}票
      ${changed.map(({i,to})=>`<p>第${i+1}票，这次换成${name(to)}了</p>`).join('')}</div>`:'';
  }
  function again(row) {
    const [a,b]=encore(row);
    const next=topics[(row.topic+1)%topics.length];
    return panel('再来一届',[
      ['rematch','返场赛',name(a)+'和'+name(b)+'首场对决，其他'+(songs?'曲目':'选手')+'重新抽签。'+e(next)],
      ['defend','冠军守擂',name(a)+'迎战新阵容'],
      ['theme','同一张签表，换个问题',e(next)],
      ['redo','原题再选',e(topics[row.topic])],
      ['reset','重抽签表',e(topics[row.topic])]
    ].map(([op,title,desc])=>button(op,`<b>${title}</b><small>${desc}</small>`,'cp-again')).join(''),back);
  }
  function final(row,past) {
    let headline,actions,more;
    if(row.draw) {
      const {rounds,winner}=bracket(row.draw,row.votes);
      const champion=row.champion;
      const holder=row.lineage?.at(-1);
      const loss=holder && rounds.find(r=>r.pair[1-r.vote]===holder.id);
      const [,second]=encore(row);
      const label=songs?'散场曲':row.tag>=0?'返场搭档':row.pin>=0?'你留了返场票':'亚军';
      const crown=champion.wins>1?champion.wins+'连冠':songs?'安可曲':holder?'新冠军':'角色杯冠军';
      const three=row.draw.length>=8;
      headline=`<div class="cp-crowned">
        <div class="cp-banner"><strong><img src="/media/battle/cup.svg" alt="">${crown}</strong><h2>${name(winner)}</h2>
          ${songs?listen(winner):''}<p>${e(topics[row.topic])}</p><small>${date(row.date)}</small></div>
        <div>${art(e(winner))}</div></div>
        <div class="cp-partner">${avatar(second)}<div><small>${label}</small><b>${name(second)}</b></div>
          ${button('partner',songs?'换一首':'换搭档')}</div>`;
      const invite=three?'preview':'four', title=three?'挑3票给朋友猜':'分享四强';
      const route=rounds.filter(r=>r.pair[r.vote]===winner);
      const routeText=route.map(r=>{
        const other=r.pair[1-r.vote];
        return `<span><small>${round(r.size)}对手</small>${avatar(other)}<b>${name(other)}</b></span>`;
      }).join('');
      const rematch=row.rematch && rounds[0];
      const story=loss?`${name(holder.id)}在${round(loss.size)}输给了${name(loss.pair[loss.vote])}，卫冕到此为止。`:
        rematch && rematch.pair[rematch.vote]===row.rematch.challenger?
          `${name(row.rematch.challenger)}首场就淘汰了上届冠军${name(row.rematch.champion)}${winner===row.rematch.challenger?'，一路夺冠！':'。'}`:'';
      actions=(holder?main('defend','迎战新阵容'):main(invite,title))+button('again','再来一届');
      more=`${story?`<p>${story}</p>`:''}
        ${button('rematch',`<b>开返场赛　${name(winner)}对${name(second)}</b><small>${e(topics[(row.topic+1)%topics.length])}</small>`,'cp-again cp-encore')}
        ${button('records',routeText,'cp-path')}
        <div class="cp-links">
          ${holder?button(invite,title):''}
          ${songs?button('relisten','整届曲目')+(three?button('four','分享四强'):''):button('solo','单推封面')}
          ${button(songs?'playlist':'duo',songs?'收藏曲单':'双人海报')}
        </div>
        ${holder?[...row.lineage,champion].reverse().map(c=>`<div class="cp-row"><small>第${c.edition}届</small>${avatar(c.id)}<div><b>${name(c.id)}</b><small>亚军 ${name(c.runner)}</small></div>${c.wins>1?c.wins+'连冠':'首冠'}</div>`).join(''):''}`;
    } else {
      const trio=row.questions.filter(({pair},i)=>!track(pair[0]) && picked(row.votes[i])).length===3;
      headline=ticket(row);
      actions=main('preview',matching?'邀请朋友测默契':'邀请朋友猜')+(trio?button('trio','做三席推单'):button('redo','原题再选'));
      more=`${row.questions.map(({text,pair},i)=>`<div class="cp-row">${avatar(pair[row.votes[i]])}<div><small>${e(text)}</small>
          <b>${row.votes[i]===-1?'这次跳过':name(pair[row.votes[i]])}</b>${row.pin===i?' 最难选的一票':''}
          ${row.notes[i]?`<p>${e(row.notes[i])}</p>`:''}</div></div>`).join('')}
          <div class="cp-links">${button('revise','改题再选')+button('reset','再抽一组')+(trio?button('redo','原题再选'):'')}</div>`;
    }
    return `<section class="cp-final"><div class="cp-winner">${headline}</div>
      <div class="cp-extras"><div class="cp-list">${changed(row)}${more}</div>
      <footer>${actions}</footer><div class="cp-links">
      ${past?button('return','回票根夹'):button('history','我的票根')}
      ${row.draw?button('records','回看每一场'):''}
      ${row.sent?button('resend','再发邀请'):''}</div></div></section>`;
  }
  function summary(row) {
    const {secret,owner}=letter;
    const reply=letter.response || letter.reply;
    const {both,same,different,skipped,star,first}=letter.comparison || compareLetter(mode,secret,reply);
    const score=!both.length?'这次没有共同作答的题':matching?both.length+'票可比，'+same.length+'票相同':both.length+'票猜中'+same.length+'票';
    const reverse=matching?'换个问题再选':owner?'换一道题':same.length===3?'出一道朋友猜不到的':'这次换你猜我';
    return {both,same,different,skipped,star,first,score,reverse,reply};
  }
  function reveal(row,showAll,animate,revealed) {
    const {secret,owner}=letter;
    const {first:opening,reply,score,same,different,skipped,star:pin,reverse}=summary(row);
    const first=revealed ?? opening;
    const q=row.questions[first];
    const mine=owner?secret:reply, theirs=owner?reply:secret;
    const agree=same.includes(first);
    const actual=secret.votes[first], prediction=reply.votes[first];
    const chosen=name(q.pair[actual]);
    const topic=matching?agree?'这票你们都给了'+chosen:skipped.includes(first)?'这次跳过':
      '你选了'+name(q.pair[mine.votes[first]])+'，朋友选了'+name(q.pair[theirs.votes[first]]):
      agree?(owner?'朋友猜中了，你选了':'这票猜中了，朋友选了')+chosen:
      (owner?'朋友猜':'你猜')+name(q.pair[prediction])+'，'+(owner?'你选了':'朋友选了')+chosen;
    const results=q.pair.map((_,k)=>{
      const stamped=k===prediction && pin===first;
      const labels=matching?[mine.votes[first]===k?'你选的':'',theirs.votes[first]===k?'朋友选的':'']:
        [prediction===k?(owner?'朋友猜的':'你猜的'):'',actual===k?(owner?'你选的':'朋友选的'):''];
      return {className:!labels.some(Boolean)?'back':k===prediction?'original':'flip',
        stamped,label:labels.some(Boolean)?labels.filter(Boolean).map(label=>`<span>${label}</span>`).join(''):skipped.includes(first)?'未投票':'另一边'};
    });
    const notes=i=>[mine.notes?.[i],theirs.notes?.[i]].map((v,k)=>v?`<p><b>${k?'朋友写的':'你写的'}</b>「${e(v)}」</p>`:'').join('');
    const detail=i=>{
      const {text,pair}=row.questions[i];
      return `<div class="cp-detail"><small>第${i+1}票 ${e(text)}</small>
        <div>${skipped.includes(i)?'这次跳过':same.includes(i)?matching?'一起选了':'猜中':'不同的选择'}</div>
        ${[mine,theirs].map((party,k)=>`<b>${k?'朋友':'你'}${guessing && (!!k===owner)?'猜':'选'}${party.votes[i]<0?'了跳过':name(pair[party.votes[i]])}</b>`).join('')}
        ${notes(i)}</div>`;
    };
    const order=matching?[...same,...skipped,...different]:row.questions.map((_,i)=>i);
    const again=letter.comparison?.again || [];
    const all=order.filter(i=>i!==first).map(detail).join('');
    const relay=!owner && secret.poster?button('respond','接力海报'):'';
    const turns=row.questions.map((_,i)=>one('turn',i,(pin===i?icon('star'):'')+(i+1),'',
      pressed(i===first)+` aria-label="看第${i+1}票${pin===i?'，最有把握的一票':''}"`)).join('');
    return `<section class="cp-stage cp-reveal ${animate?'cp-open':''} ${q.text.length>42?'cp-extended':''}">
      <header><div class="cp-turns">${turns}</div>${question(q.text)}${q.text.length>42?button('read','看原题'):''}</header>
      ${pair(q,{results})}
      <div class="cp-controls"><div class="cp-list">
        <h3>${topic}</h3>${notes(first)}<p class="cp-score">${pin===first?'最有把握的一票　':''}${score}</p>
        ${again.map(i=>`<p>第${i+1}票，这次我们一起改了主意</p>`).join('')}
        ${showAll?all:''}</div>
        <div class="cp-tools">${button('all',showAll?'收起':'其余'+(row.questions.length-1)+'票')+button('score','分享结果')+relay}</div>
        ${main('reverse',reverse)}
      </div></section>`;
  }
  function owner(row) {
    return panel('我的邀请',`<p>朋友交卷后，在「回信」里逐封打开。</p>
      ${row.questions.map(({pair,text},i)=>`<div class="cp-row"><div><small>${e(text)}</small><b>${letter.secret.votes[i]===-1?'跳过':name(pair[letter.secret.votes[i]])}</b></div></div>`).join('')}`,
      button('reverse','换一道题')+main('resend','再发邀请'));
  }
  function list(keys,labels) {
    return panel('我的曲单',keys.map((key,i)=>songRow(key,labels[i])).join(''),back);
  }
  return {ballot,profile,setup,preview,archive,records,final,summary,reveal,owner,list,ladder,again};
}
