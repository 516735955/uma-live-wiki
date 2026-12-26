export const modes = {guess:'猜我本命',roles:'角色杯',songs:'歌曲杯',match:'默契赛'};
export const prompts = [
  '最后一首安可，交给谁？','谁来唱响今晚的第一首歌？','雨停以后，想和谁并肩走回去？',
  '只剩一张前排票，想看谁的舞台？','散场后的末班车，想和谁同座？','要向朋友介绍这个世界，你会先介绍谁？',
  '合宿第一晚，想和谁聊到天亮？','谁能让你在终点前再拼一次？'
];
export const music = ['散场后，想再听哪一首？','跑到最后两百米，哪一首最合适？','雨天回家的路上，想听哪一首？','开场的第一束灯光，留给哪一首？'];
const opening = ['riceshower','tokaiteio','oguricap','mejiromcqueen','silencesuzuka','specialweek'];
export const track = key=>key?.startsWith('s:');
export const raw = key=>key.slice(2);
export const count = mode=>mode==='match'?5:3;
export const picked = (v,mode)=>v===0 || v===1 || (mode==='match' && v===-1);
export const empty = ()=>({id:crypto.randomUUID(),votes:[],notes:[],publish:[],pin:-1,index:0,topic:0,done:false,tag:-1});

function shuffle(values) {
  const items=values.slice();
  for(let i=items.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [items[i],items[j]]=[items[j],items[i]];
  }
  return items;
}

export function draw(pool,n,favorite,previous=[]) {
  if(pool.length<n) return null;
  const locked=pool.includes(favorite)?[favorite]:[];
  const remaining=shuffle(pool.filter(key=>key!==favorite));
  if(previous.length) remaining.sort((a,b)=>Number(previous.includes(a))-Number(previous.includes(b)));
  return shuffle([...locked,...remaining.slice(0,n-locked.length)]);
}

export function openingCup(pool,favorite) {
  const first=[...opening,'goldship','vodka'].map(id=>'r:'+id);
  if(!first.every(key=>pool.includes(key))) return draw(pool,8,favorite);
  if(pool.includes(favorite) && !first.includes(favorite)) first[7]=favorite;
  return first;
}

export function encore(row) {
  const {rounds,winner}=bracket(row.draw,row.votes);
  const match=rounds[row.tag] || rounds[row.pin] || rounds.at(-1);
  return [winner,match.pair[1-match.vote]];
}

// The returnee meets the champion immediately. The remaining entrants draw new opponents.
export function rematch(row) {
  const pair=encore(row);
  return [...shuffle(pair),...shuffle(row.draw.filter(key=>!pair.includes(key)))];
}

export function questions(mode,roles,songs,favorite,first=false,topic=0) {
  const mixed=mode==='match' && songs.length>=4;
  const names=opening.map(id=>'r:'+id);
  const ids=first && mode==='guess' && names.every(key=>roles.includes(key))
    ? names : draw(roles,mixed?6:count(mode)*2,favorite);
  if(!ids) return null;
  const list=mixed?ids.concat(draw(songs,4)):ids;
  return Array.from({length:count(mode)},(_,i)=>{
    const pair=list.slice(i*2,i*2+2);
    return {pair,text:track(pair[0])?music[(topic+i-3)%music.length]:prompts[(topic+i)%prompts.length]};
  });
}

export function validQuestions(qs,mode,available) {
  if(!Array.isArray(qs)||qs.length!==count(mode)) return false;
  const used=new Set();
  return qs.every(q=>{
    if(!q || typeof q.text!=='string' || !q.text.trim() || q.text.length>80 ||
       !Array.isArray(q.pair) || q.pair.length!==2 || !q.pair.every(available) ||
       track(q.pair[0])!==track(q.pair[1])) return false;
    for(const key of q.pair) {
      if(used.has(key)) return false;
      used.add(key);
    }
    return true;
  });
}

export function clearChoice(row,i) {
  row.votes[i]=null;
  row.notes[i]='';
  row.publish[i]=false;
  if(row.pin===i) row.pin=-1;
}

// Only actual votes advance the bracket. A pending match has no assumed winner.
export function bracket(draw,votes) {
  if(!Array.isArray(draw) || ![4,8,16,32].includes(draw.length) ||
     new Set(draw).size!==draw.length || !Array.isArray(votes) || votes.length>=draw.length) return null;
  let pool=draw;
  const rounds=[];
  while(pool.length>1) {
    const next=[];
    for(let i=0;i<pool.length;i+=2) {
      const pair=pool.slice(i,i+2);
      const index=rounds.length;
      const vote=votes[index];
      const match={pair,size:pool.length,position:i/2+1,vote};
      rounds.push(match);
      if(index===votes.length) return {rounds,match,next:i+2<pool.length?pool.slice(i+2,i+4):null};
      if(!picked(vote)) return null;
      next.push(pair[vote]);
    }
    pool=next;
  }
  return {rounds,winner:pool[0]};
}

export function titleRecord(row) {
  const {winner,rounds}=bracket(row.draw,row.votes);
  const holder=row.lineage?.at(-1);
  return {id:winner,runner:rounds.at(-1).pair[1-rounds.at(-1).vote],
    edition:(holder?.edition || 0)+1, wins:holder?.id===winner?holder.wins+1:1};
}

export function chooseThree(row) {
  return Array.from({length:row.draw.length/2},(_,i)=>i)
    .sort((a,b)=>Number(b===row.pin)-Number(a===row.pin)||Number(!!row.notes[b])-Number(!!row.notes[a]))
    .slice(0,3).sort((a,b)=>a-b);
}

export function comparison(before,after) {
  const rounds=row=>row.draw?bracket(row.draw,row.votes)?.rounds:row.questions;
  const previous=rounds(before);
  const common=[],changed=[];
  if(previous) rounds(after).forEach(({pair},i)=>{
    const j=previous.findIndex(q=>q.pair.every(key=>pair.includes(key)));
    if(j<0 || !picked(before.votes[j]) || !picked(after.votes[i])) return;
    if(pair.some(key=>track(key) && before.tracks?.[key]?.version!==after.tracks?.[key]?.version)) return;
    common.push(i);
    const from=previous[j].pair[before.votes[j]], to=pair[after.votes[i]];
    if(from!==to) changed.push({i,from,to});
  });
  return {common,changed};
}

export function compareLetter(mode,author,reply) {
  const both=[],same=[],different=[],skipped=[];
  author.votes.forEach((v,i)=>{
    const other=reply.votes[i];
    if(!picked(v)||!picked(other)) skipped.push(i);
    else {
      both.push(i);
      (v===other?same:different).push(i);
    }
  });
  const star=mode==='guess' && both.includes(reply.pin)?reply.pin:-1;
  const first=mode==='guess'?Math.max(0,star):same[0]??different[0]??0;
  return {both,same,different,skipped,star,first};
}
