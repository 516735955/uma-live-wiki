'use strict';
// node build-voice-timeline.js pauses.txt [output.json]
// Offsets use UTF-16 so the client slices both original strings losslessly.
const fs = require('node:fs');
const voices = require('../../data/sources/battle/voice-manifest.json').voices;
const playable = new Set(require('../../data/sources/battle/allowlists.json').playableUma);
const stats = new Map();
for (const line of fs.readFileSync(process.argv[2],'utf8').trim().split('\n')) {
  const [name,rate,peak,clip,count,...intervals] = line.split(' ');
  if (!intervals.length || !Number(count)) continue;
  const milliseconds = 1000 * Math.floor(rate/100) / rate;
  stats.set(name.split('.')[0], {rate,peak:+peak,clip:+clip, end:Math.round(count*milliseconds),
    gaps:intervals.map(pair=>pair.split(',').map(t=>Math.round(t*milliseconds)))});
}
function boundaries(text, pattern) {
  return [...text.matchAll(pattern)].map(m=>m.index+m[0].length)
    .filter(i=>/[\p{L}\p{N}]/u.test(text.slice(i)) && /[\p{L}\p{N}]/u.test(text.slice(0,i)));
}
function pair(a,b) {
  for (const pattern of [/[。！？!?…、，,―—\n]+[」』”）\s]*/gu, /[。！？!?―—\n]+[」』”）\s]*/gu, /[。！？!?]+[」』”）\s]*/gu]) {
    const left=boundaries(a,pattern), right=boundaries(b,pattern);
    if (left.length!==right.length) continue;
    const result=left.map((l,i)=>[l,right[i]]);
    if (!result.length && Math.max(a.length,b.length)>38) continue;
    const parts=[[0,0],...result,[a.length,b.length]];
    if (parts.slice(1).some(([l,r],i)=>l-parts[i][0]>42 || r-parts[i][1]>42 ||
      Math.abs(l/a.length-r/b.length)>.23)) continue;
    return result;
  }
}
function align(row,audio) {
  const {japanese:a,chinese:b}=row;
  if (!a.trim() || !b.trim() || Math.abs(audio.end-row.duration_sec*1000)>200) return;
  const pairs=pair(a,b);
  if (!pairs) return;
  const points=[];
  let previous=0;
  for (const [ja,zh] of pairs) {
    // Each change must coincide with an observed acoustic break. Text position
    // ranks real candidates and never creates a timestamp on its own.
    const target=audio.end*ja/a.length;
    let best=Infinity, time=0;
    for (const [from,to] of audio.gaps) {
      if (from<previous+200 || to>audio.end-220 || to-from<100) continue;
      const diff=Math.abs((from+to)/2-target);
      if (diff>Math.min(1500,audio.end*.19)) continue;
      const cost=diff-Math.min(to-from,800)*.6;
      if (cost<best) {best=cost;time=to;}
    }
    if (!time) return;
    points.push(time,ja,zh);
    previous=time;
  }
  return points;
}
const timings={}, summary={}, rates={}, flagged=[];
let multi=0;
for (const row of voices) {
  const audio=stats.get(row.id);
  if (!audio) continue;
  rates[audio.rate]=(rates[audio.rate]||0)+1;
  if (audio.clip>=8 || audio.peak<.01) flagged.push(row.id);
  const points=align(row,audio);
  const first = audio.gaps[0][1];
  const entry = timings[row.id] = [audio.end, first];
  if (points?.length) {
    entry.push(row.japanese.length,row.chinese.length,...points);
    multi++;
  }
  if (!playable.has(row.character_id)) continue;
  for (const sec of [0,2,5,10]) {
    if (sec && audio.end-first <= sec*1000+90) continue;
    const pool=summary[sec]??={all:0,fallback:0,roles:{}};
    const role=pool.roles[row.character_id]??=[0,0];
    pool.all++;role[0]++;
    if (!points) pool.fallback++;
    else role[1]++;
  }
}
for (const [s,pool] of Object.entries(summary)) {
  const roles=Object.values(pool.roles);
  console.log(s,pool.all,pool.fallback,(pool.fallback*100/pool.all).toFixed(2)+'%',roles.length,
    'below half',roles.filter(([n,m])=>m<n*.5).length,'zero',roles.filter(([,m])=>!m).length);
}
console.log('rates',rates,'multi',multi,'flagged',flagged.length,flagged.slice(0,10));
if (process.argv[3]) {
  fs.writeFileSync(process.argv[3]+'.tmp',JSON.stringify(timings)+'\n');
  fs.renameSync(process.argv[3]+'.tmp',process.argv[3]);
}
