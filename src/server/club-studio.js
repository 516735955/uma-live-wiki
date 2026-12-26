'use strict';

// Only the agreed fields cross the boundary between a private draft and an invitation.
function check(ok,message='请检查作品内容') {
  if (!ok) throw Object.assign(new Error(message),{status:400});
}
const segmenter = new Intl.Segmenter('zh',{granularity:'grapheme'});
function line(text='',max=36) {
  check(typeof text==='string' && text.length<=1024 && Array.from(segmenter.segment(text)).length<=max,'请缩短文字');
  return text.replace(/\r\n?/g,'\n');
}
function choice(value,options,initial) {
  if (value==null) return initial;
  check(options.includes(value));
  return value;
}
function validateStudio(data,characters,songs,reply) {
  const {game,mode,publicData:face,secret}=data;
  const person=id=>characters.find(c=>c.id===id);
  check(face && typeof face==='object');
  if (game==='coach') {
    const {hero,questions,edition=1}=face;
    check([1,2,3].includes(edition) && person(hero) && Array.isArray(questions) && questions.length===3 &&
      new Set(questions).size===3 && questions.every(n=>Number.isInteger(n) && n>=0 && n<32),'这三页手记有变化，请重新选页');
    const votes=(reply || secret)?.votes;
    check(Array.isArray(votes) && votes.length===3 && votes.every(v=>v===0 || v===1 || (reply && v===-1)),'请完成三页选择');
    if (reply) return {votes,message:line(reply.message,140)};
    data.publicData={hero,questions,edition};
    data.secret={votes};
    return;
  }
  const formats=['portrait','square','phone'];
  function slot(s,required=false) {
    const id=s?.id || '';
    check(id?person(id):!required,'请确认每一席的角色');
    const date=s?.date || '';
    if (date) {
      const value=new Date(date+'T00:00:00Z');
      check(typeof date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(+value) &&
        value.toISOString().slice(0,10)===date,'请确认日期');
    }
    const crops={};
    for(const key of formats) {
      const c=s?.crops?.[key];
      if (!c) continue;
      const {x,y,zoom}=c;
      check([x,y,zoom].every(Number.isFinite) && x>=-.36 && x<=.36 && y>=-.4 && y<=.3 && zoom>=.54 && zoom<=2.3);
      crops[key]={x,y,zoom};
    }
    const uniform=s?.uniform===true;
    return {id,line:id?line(s.line,mode==='solo'?64:36):'',label:line(s?.label,12),date,uniform,full:uniform && s.full===true,crops};
  }
  if (reply && mode==='duo') {
    const right=slot(reply.slot,true);
    check(right.line.trim(),'请给朋友留一句话');
    right.crops={[face.format]:right.crops[face.format]};
    if(right.id!==face.slots[0]?.id) right.date='';
    return {slot:right};
  }
  check(!(reply && mode==='solo'),'单推封面不需要回信');
  const seats=mode==='seats';
  const work=seats?(reply || secret):face;
  check(Array.isArray(work?.slots) && work.slots.length===(seats?3:1));
  const slots=work.slots.map(s=>slot(s,!seats));
  check(slots.some(s=>s.id),'请至少选一席');
  const result={slots,sign:line(work.sign,16),format:choice(work.format,formats,'portrait'),
    color:choice(work.color,['moon','sun','mint'],'moon')};
  for (const item of slots) {
    item.crops={[result.format]:item.crops[result.format]};
    if(mode!=='duo') item.date='';
    if(!seats) item.label='';
  }
  if (seats) {
    check(Array.isArray(face.slots) && face.slots.length===3);
    const labels=face.slots.map((s,i)=>{
      const label=line(s?.label,12);
      check(label.trim() && label===slots[i].label,'请保留原来的三道题签');
      return {label};
    });
    if (reply) return result;
    data.publicData={slots:labels};
    data.secret=result;
    return;
  }
  if(mode==='solo') {
    result.template=choice(work.template,['cover','birthday','vinyl','double'],'cover');
    if(result.template==='vinyl') {
      check(songs.some(song=>song.id===work.songId && song.cast.includes(slots[0].id)),'请重新选择参唱曲目');
      result.songId=work.songId;
    }
  }
  data.publicData=result;
  data.secret={};
}

module.exports={validateStudio};
