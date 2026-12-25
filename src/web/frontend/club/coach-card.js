import { device } from '/src/battle/client/device.js';
import { artwork, tools } from './poster-art.js';
import { backdrop } from './coach-scene.js';
import { axes } from './coach-story.js';

const serif='"Songti SC","Noto Serif CJK SC",STSong,serif';
const roman='"Encore Display", Georgia,serif';

export async function printCard(canvas, student, report, chapter, uniform) {
  const {code,title,portrait,values}=report;
  const [image]=await Promise.all([artwork(student,uniform),document.fonts.ready]);
  if(!canvas.isConnected)return;
  const sky=document.createElement('canvas');
  backdrop(sky,chapter?31:3);
  const ink=chapter?'#123e48':'#1c2d4a', gold='#ffdc91', paper='#fff7e3';
  const g=canvas.getContext('2d',{alpha:false});
  g.scale(2,2);g.imageSmoothingQuality='high';
  const t=tools(g);
  t.fill(0,0,720,900,ink);
  g.drawImage(sky,0,0,907,826,0,0,720,656);
  t.fill(0,0,720,656,t.gradient(0,0,440,150,[ink+'f9',ink+'a6',ink+'00']));
  t.dial(505,283,238,gold+'b0');
  t.stand({image,character:student,crop:{x:0,y:0,zoom:1}},[0,0,720,647],488,42,1070);
  t.fill(0,295,720,365,t.gradient(0,295,0,650,[ink+'00',ink+'58',ink,ink]));
  t.text('TRAINER',49,89,52,paper,306,'left',800,roman);
  t.text(chapter?'海边合宿':'雨后训练日',51,132,28,paper,280);
  t.fill(51,161,90,2,gold);
  if(code!==null)t.text('Nº '+String(code+1).padStart(2,'0'),51,219,53,gold,230,'left',700,'Georgia');
  t.text('与 '+student.name,52,443,29,paper,540);
  t.text(title,46,534,88,gold,625,'left',900,serif);
  t.lines(portrait,52,626,612,138,31,paper,'left',serif);
  t.fill(49,719,622,1.5,gold);
  t.star(360,719,12,gold);
  values.forEach(({side},i)=>{
    const x=117+162*i;
    t.text(axes[i][0],x,779,25,gold,123,'center',600);
    t.text(side===null?'待续':axes[i][side+1],x,833,31,paper,148,'center',800,serif);
  });
  t.rim(900,gold);
  canvas.classList.add('printed');
}

export async function cardDialog(canvas,sheet) {
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('未能生成图片，请重新试试');
  const file=new File([blob],'训练员手记.png',{type:'image/png'});
  const url=URL.createObjectURL(blob);
  const canShare=device.android||navigator.canShare?.({files:[file]});
  const dlg=sheet('训练员手记','<img class="co-print" alt="手记大图" src="'+url+'"><div class="club-actions"><button data-save>保存图片</button>'+(canShare?'<button data-native>分享图片</button>':'')+'</div>');
  dlg.querySelector('[data-save]').onclick=()=>{
    if(device.android)return device.poster(url,'save');
    const a=document.createElement('a');
    a.href=url;a.download=file.name;
    dlg.append(a);a.click();a.remove();
  };
  if(canShare)dlg.querySelector('[data-native]').onclick=async ev=>{
    try {
      if(device.android)await device.poster(url,'share');
      else await navigator.share({files:[file]});
    } catch(err) {
      if(err.name!=='AbortError')ev.target.textContent='请先保存图片';
    }
  };
  dlg.onclose=()=>setTimeout(()=>URL.revokeObjectURL(url),12000);
}
