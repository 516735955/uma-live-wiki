'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Ten-millisecond attacks in bass, mids and treble. Estimate the pulse from
// repeated attacks, then fit a fractional period and beat origin to the track.
function measure(samples) {
  const frames = Math.floor(samples.length / 80);
  if (frames < 800) throw new Error('Recording too short');
  const flux = new Float64Array(frames);
  let bass = 0, mid = 0, previous = [0,0,0];
  for (let i=0; i<frames; i++) {
    const power = [0,0,0];
    for (let j=i*80; j<(i+1)*80; j++) {
      const x = samples[j];
      bass += .10 * (x - bass);
      mid += .52 * (x - mid);
      power[0] += bass*bass;
      power[1] += (mid-bass)**2;
      power[2] += (x-mid)**2;
    }
    for (let b=0; b<3; b++) {
      const level = Math.log(1e-6 + power[b]);
      flux[i] += Math.max(0, level - previous[b]);
      previous[b] = level;
    }
  }
  let mean = 0;
  const pulses = [];
  for (let i=1;i<frames-1;i++) {
    mean += .065*(flux[i]-mean);
    if (flux[i]>flux[i-1] && flux[i]>=flux[i+1] && flux[i]>mean*1.5)
      pulses.push([i,Math.min(4,flux[i]-mean)]);
  }
  const corr = new Float64Array(410);
  for (const [i, w] of pulses)
    for (let j=1; j<corr.length && j<=i; j++) corr[j] += w*flux[i-j];
  const smooth = k => corr[k-1]+2*corr[k]+corr[k+1];
  const base = corr.slice(30,380).reduce((a,b)=>a+b,0)*4/350;
  let best = 0, period = 0;
  for(let i=300;i<=800;i++){
    const p=i/10;
    const score=[1,2,3,4].reduce((s,n)=>s+(smooth(Math.round(n*p))-base)/Math.sqrt(n),0);
    if(score>best){period=p;best=score;}
  }
  if (!period) throw new Error('No pulse detected');
  let bpm=0, phase=0, peak=-1;
  const center=6000/period;
  for(let b=Math.round(center*100)-220;b<=Math.round(center*100)+220;b+=2) {
    const bins=new Float64Array(24);
    for(const [i,w] of pulses) bins[Math.round(i*b/25000)%24]+=w;
    for(let k=0;k<24;k++){
      const strength=bins[k]+.7*(bins[(k+1)%24]+bins[(k+23)%24]);
      if(strength>peak){bpm=b/100;phase=k;peak=strength;}
    }
  }
  return {bpm, beatMs:Math.round(phase*60000/(24*bpm))};
}

if (require.main===module) {
  const root=process.argv[2];
  const target=path.join(root,'_manifests','tempo.json');
  const tracks={};
  for (const group of ['song/full','solo']) {
    for(const name of fs.readdirSync(path.join(root,group)).sort()) {
      if (!(group==='solo' ? /^\d+$/ : /^\d+\.mp3$/).test(name)) continue;
      const file=group+'/'+name+(group==='solo'?'/oke.mp3':'');
      if (!fs.existsSync(path.join(root,file))) continue;
      const data=execFileSync('ffmpeg',['-v','error','-threads','1','-i',path.join(root,file),'-ac','1','-ar','8000','-f','f32le','-'],{maxBuffer:32*1024*1024});
      tracks[file]=measure(new Float32Array(data.buffer,data.byteOffset,data.byteLength/4));
    }
  }
  if (!Object.keys(tracks).length) throw new Error('Empty library');
  const tmp=target+'.'+process.pid;
  fs.writeFileSync(tmp, JSON.stringify(tracks,null,2)+'\n');
  fs.renameSync(tmp,target);
  console.log('Tempo measurements:',Object.keys(tracks).length);
}
module.exports={measure};
