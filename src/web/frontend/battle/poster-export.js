import { gameText } from './relations.js';
import { gameName, gamePath, isIdentify } from './game-mode.js';

const logo = isIdentify ? '/src/battle/client/identify-mark.svg' : '/media/battle/mark.svg';
const font = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
const background = isIdentify ? '' : '/media/interface/backgrounds/battle-stage.webp';
const observation = {
  light: { ink:'#132a36', paper:'#f6f9f6', muted:'#485f63', accent:'#0c7c66', gold:'#b87a14', footer:'#e1efe6', miss:'#b6374e' },
  dark: { ink:'#edf7f3', paper:'#0b171b', muted:'#b4cbc6', accent:'#4fd4b5', gold:'#f2c567', footer:'#11282a', miss:'#ff9b9f' },
};
const images = new Map();
function image(src, priority = 'high') {
  if (!src) return Promise.resolve(null);
  if (images.has(src)) return images.get(src);
  const request = new Promise((resolve, reject) => {
    function load(retries) {
      const img = new Image();
      img.fetchPriority = priority;
      const timeout = setTimeout(() => finish(false), 12000);
      function finish(ok) {
        clearTimeout(timeout);
        img.onload = img.onerror = null;
        if (ok && img.naturalWidth) return resolve(img);
        img.removeAttribute('src');
        if (retries) setTimeout(() => load(retries-1), 240);
        else reject(new Error('poster artwork unavailable'));
      }
      img.onload = () => finish(true);
      img.onerror = () => finish(false);
      img.src = src;
    }
    load(1);
  });
  images.set(src, request);
  if (images.size > 10) images.delete(images.keys().next().value);
  request.catch(() => { if (images.get(src) === request) images.delete(src); });
  return request;
}

export function preparePoster(art) {
  for (const src of [logo, background, art]) void image(src, 'low').catch(() => {});
}

// Draw in poster coordinates. Masks blend the stadium, portrait and race lanes
// before typesetting the score and drawing the QR code on an opaque quiet zone.
export async function poster(data) {
  const optionalImage = src => image(src).catch(() => null);
  const [{default:qr}, mark, portrait, grade, stadium, avatar] = await Promise.all([
    import('/src/web/vendor/battle-qr.js'), optionalImage(logo), optionalImage(data.art), optionalImage(data.rank),
    optionalImage(background), optionalImage(data.avatar)
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 1800;
  const ctx = canvas.getContext('2d');
  ctx.scale(2,2);
  const dark = document.documentElement.dataset.theme === 'dark';
  const palette = isIdentify ? observation[dark ? 'dark' : 'light'] : {
    ink:dark ? '#f4fbff' : '#10243d', paper:dark ? '#0a162c' : '#f9fcff', muted:dark ? '#b8d6ea' : '#47627a',
    accent:dark ? '#82e2fa' : '#017563', gold:dark ? '#ffe6a7' : '#936023', footer:dark ? '#112845' : '#e1f3f0',
    miss:'#ed597c',
  };
  const { ink, paper, muted, accent, gold } = palette;
  const tone = !isIdentify && /^#[a-f0-9]{6}$/i.test(data.color) ? data.color : accent;
  const tint = (hex,a) => hex+Math.round(255*a).toString(16).padStart(2,'0');
  function gradient(coords,...stops) {
    const brush = ctx.createLinearGradient(...coords);
    stops.forEach(([at,color])=>brush.addColorStop(at,color));
    return brush;
  }
  function text(value,x,y,size,color=ink,weight=720,max=620,italic=false) {
    const line=gameText(value);
    ctx.save();
    ctx.translate(x,y);
    if(italic) ctx.transform(1,0,-.1,1,0,0);
    ctx.font=weight+' '+size+'px '+font;
    const scale=Math.max(.72,Math.min(1,max/Math.max(1,ctx.measureText(line).width)));
    ctx.font=weight+' '+Math.round(size*scale)+'px '+font;
    ctx.fillStyle=color;
    ctx.fillText(line,0,0,max);
    ctx.restore();
  }
  function rect(x,y,w,h,r,paint) {
    ctx.beginPath();
    if (r && ctx.roundRect) ctx.roundRect(x,y,w,h,r);
    else ctx.rect(x,y,w,h);
    ctx.fillStyle=paint;
    ctx.fill();
  }
  // The brand mark is a monochrome currentColor SVG. Rasterize it into a
  // temporary layer before tinting so exported posters stay legible in both
  // light and dark themes (canvas does not inherit CSS currentColor).
  function drawMark(source,x,y,w,h,color=accent) {
    const layer=document.createElement('canvas');
    const scale=isIdentify ? 2 : 1;
    layer.width=Math.max(1,Math.round(w*scale)); layer.height=Math.max(1,Math.round(h*scale));
    const layerCtx=layer.getContext('2d');
    layerCtx.drawImage(source,0,0,layer.width,layer.height);
    layerCtx.globalCompositeOperation='source-in';
    layerCtx.fillStyle=color; layerCtx.fillRect(0,0,layer.width,layer.height);
    ctx.drawImage(layer,x,y,w,h);
  }
  function glow(x,y,r,color) {
    const brush=ctx.createRadialGradient(x,y,0,x,y,r);
    brush.addColorStop(0,color); brush.addColorStop(1,tint(color.slice(0,7),0));
    rect(x-r,y-r,r*2,r*2,0,brush);
  }
  function spark(x,y,r) {
    ctx.save();ctx.translate(x,y);
    ctx.beginPath();ctx.moveTo(0,-r);
    for(let k=0;k<4;k++){ctx.quadraticCurveTo(0,0,r,0);ctx.rotate(Math.PI/2);}
    ctx.fillStyle='#fffefa';ctx.fill();
    ctx.restore();
  }
  function viewfinder() {
    ctx.save();
    ctx.lineCap='round';
    for (const [x,y,dx,dy] of [[385,48,1,1],[675,48,-1,1],[385,643,1,-1],[675,643,-1,-1]]) {
      ctx.beginPath();
      ctx.moveTo(x+dx*29,y);
      ctx.lineTo(x,y);
      ctx.lineTo(x,y+dy*29);
      ctx.strokeStyle=tint(accent,.78);
      ctx.lineWidth=2.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x+dx*9,y+dy*9,2,0,Math.PI*2);
      ctx.fillStyle=gold;
      ctx.fill();
    }
    ctx.restore();
  }
  rect(0,0,720,900,0,paper);
  if (isIdentify) {
    glow(553,300,368,tint(accent,dark ? .23 : .18));
    glow(531,214,191,tint(dark ? gold : '#ffffff',dark ? .14 : .9));
    for (const [r,width,color] of [[172,16,tint(paper,.4)],[185,1.5,tint(gold,.36)],[215,1,tint(accent,.22)]]) {
      ctx.beginPath();
      ctx.arc(542,261,r,0,Math.PI*2);
      ctx.strokeStyle=color;
      ctx.lineWidth=width;
      ctx.stroke();
    }
    for (const offset of [0,12,24]) {
      ctx.beginPath();
      ctx.moveTo(108,680+offset);
      ctx.bezierCurveTo(351,673+offset,618,589+offset,736,369+offset);
      ctx.strokeStyle=gradient([108,0,720,0],[0,tint(accent,0)],[1,tint(offset===12 ? gold : accent,.38)]);
      ctx.lineWidth=offset===12 ? 2.5 : 1;
      ctx.stroke();
    }
  } else {
    if(stadium) {
      const w=780*stadium.width/stadium.height;
      ctx.globalAlpha=dark ? .27 : .53;
      ctx.drawImage(stadium,(720-w)/2,0,w,780);
      ctx.globalAlpha=1;
    }
    glow(585,277,510,tint(tone,.6));
    glow(550,290,250,'#fff4db91');
    rect(0,0,720,735,0,gradient([0,30,420,210],[0,paper],[.63,tint(paper,.86)],[1,tint(paper,0)]));
    ctx.save();
    ctx.translate(535,345);
    ctx.rotate(-.31);
    for (const [radius,width,stroke] of [[253,24,tint(paper,.4)],[278,2,tint(ink,.16)],[305,3,tint(paper,.86)]]) {
      ctx.beginPath();ctx.ellipse(0,0,radius*.83,radius*1.14,0,0,2*Math.PI);
      ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();
    }
    ctx.restore();
    // The other half of the waveform stays behind the portrait.
    for(let i=0;i<77;i++){
      const h=(.6+.4*Math.sin(i*.83))*Math.pow(Math.sin(i*Math.PI/76),2)*190;
      rect(10*i,420-h/2,5,h,3,tint(accent,.19));
    }
  }
  if (portrait) {
    const scale=isIdentify ? Math.min(464/portrait.width,624/portrait.height) : Math.min(616/portrait.width,790/portrait.height);
    const w=portrait.width*scale,h=portrait.height*scale;
    const x=(isIdentify ? 534 : 527)-w/2, y=isIdentify ? 346-h/2 : Math.max(42,700-h);
    ctx.save();
    ctx.shadowColor=tint(tone,isIdentify ? .17 : .37);
    ctx.shadowBlur=isIdentify ? 24 : 42;
    ctx.shadowOffsetX=6;
    ctx.drawImage(portrait,x,y,w,h);
    ctx.restore();
    if (isIdentify) rect(0,0,475,685,0,gradient([350,0,475,0],[0,paper],[.4,tint(paper,.9)],[1,tint(paper,0)]));
    else rect(0,0,466,805,0,gradient([229,0,428,0],[0,paper],[.32,tint(paper,.74)],[1,tint(paper,0)]));
  } else if (mark) {
    ctx.save();
    ctx.translate(529,329);
    ctx.rotate(-.16);
    ctx.shadowColor=tint(tone,.42);
    ctx.shadowBlur=40;
    ctx.beginPath();
    ctx.arc(0,0,142,0,2*Math.PI);
    ctx.fillStyle=isIdentify ? gradient([-120,-128,110,115],[0,paper],[1,palette.footer])
      : gradient([-120,-128,110,115],[0,'#ffffff'],[.66,'#e4f7f4'],[1,tint(tone,.76)]);
    ctx.fill();
    ctx.shadowBlur=0;
    ctx.lineWidth=3;
    ctx.strokeStyle=isIdentify ? tint(gold,.68) : '#fff5dc';
    ctx.stroke();
    drawMark(mark,-101,-101,202,202,accent);
    ctx.restore();
  }
  if (isIdentify) {
    rect(0,535,720,150,0,gradient([0,535,0,676],[0,tint(paper,0)],[1,paper]));
    viewfinder();
  } else {
    rect(0,0,720,900,0,gradient([305,375,387,712],[0,tint(paper,0)],[.48,tint(paper,.34)],[.9,paper],[1,paper]));
    for (let i=0;i<4;i++) {
      ctx.beginPath();ctx.moveTo(-20,650+i*8);
      ctx.bezierCurveTo(290,744+i*8,610,620+i*10,791,426+i*15);
      ctx.strokeStyle=gradient([0,0,720,0],[0,tint(tone,.03)],[.6,tint(tone,.43)],[1,tint(accent,.9)]);
      ctx.lineWidth=i===2?6:1.6;ctx.stroke();
    }
    for (const point of [[618,112,19],[669,88,8],[370,181,10],[639,524,16],[409,596,11]]) {
      glow(point[0],point[1],point[2]*3,'#ffedbb91');spark(...point);
    }
  }
  if(mark) drawMark(mark,40,39,48,48,accent);
  text(data.gameName || gameName,99,76,30,ink,870,264,!isIdentify);
  const [type,...rules]=isIdentify ? String(data.title).split(' · ') : [];
  if (rules.length) {
    rect(46,120,45,4,2,gold);
    text(type,45,166,34,accent,800,325);
    text(rules.join('　'),46,199,21,muted,650,325);
  } else {
    rect(46,147,45,6,3,isIdentify ? gold : accent);
    text(data.title,45,200,30,accent,760,325);
  }
  if (avatar) {
    ctx.save();
    ctx.beginPath();ctx.arc(77,250,32,0,Math.PI*2);
    ctx.fillStyle=paper;ctx.fill();ctx.lineWidth=4;ctx.strokeStyle=accent;ctx.stroke();ctx.clip();
    const size = Math.min(avatar.width,avatar.height);
    ctx.drawImage(avatar,(avatar.width-size)/2,(avatar.height-size)/2,size,size,45,218,64,64);
    ctx.restore();
  }
  text(data.name,avatar?124:41,265,avatar?44:52,ink,860,avatar?250:331);
  if (grade) {
    ctx.save();
    ctx.shadowColor=isIdentify ? tint(gold,.22) : '#ce9d505c';ctx.shadowBlur=24;
    ctx.drawImage(grade,39,298,124,124);
    ctx.restore();
  }
  if (data.type==='card') {
    text(data.ability?.level?'综合 '+data.ability.points:'未定级',170,375,34,accent,820,195);
    const dims=data.ability?.dimensions||[];
    if (dims.length===5) {
      const cx=isIdentify ? 205 : 224;
      const xy=(i,r)=>[cx+Math.sin(i*2*Math.PI/5)*r,546-Math.cos(i*2*Math.PI/5)*r];
      const ring=radius=>{dims.forEach((d,i)=>ctx[i?'lineTo':'moveTo'](...xy(i,radius??(24+68*d.value/1500))));ctx.closePath();};
      ctx.save();
      ctx.lineWidth=2;
      ctx.strokeStyle=tint(accent,.38);
      for(const r of [24,41,58,75,92]) {ctx.beginPath();ring(r);ctx.stroke();}
      ctx.beginPath();ring();ctx.strokeStyle=accent;ctx.lineWidth=3;
      if (dims.every(d=>d.tested)) {
        ctx.stroke();ring(24);ctx.fillStyle=tint(accent,.25);ctx.fill('evenodd');
      } else {ctx.setLineDash([5,5]);ctx.stroke();ctx.setLineDash([]);}
      ctx.textAlign='center';
      dims.forEach((d,i)=>{
        const [x,y]=xy(i,i===0?113:137);
        text(d.label+' '+(d.tested?d.value:'未测'),x,y+6,21,ink,800,112);
        ctx.beginPath();ctx.arc(...xy(i,24+68*d.value/1500),4,0,Math.PI*2);
        ctx.fillStyle=accent;if(d.tested)ctx.fill();else ctx.stroke();
      });
      ctx.restore();
    }
  } else if (isIdentify && data.type==='badge') {
    text(data.headline,43,501,58,ink,890,326);
    const description=gameText(data.sub);
    const split=description.length<=14 ? description.length : description.indexOf('，')+1 || Math.ceil(description.length/2);
    text(description.slice(0,split),46,552,23,muted,650,324);
    text(description.slice(split),46,587,23,muted,650,324);
  } else {
    const main=String(data.headline);
    const fraction=/^(\d+)\/(\d+)$/.exec(main);
    if(fraction){
      text(fraction[1],36,552,146,ink,930,213,true);
      const x=51+Math.min(210,81*fraction[1].length);
      text('/ '+fraction[2],x,550,58,accent,780,370-x,true);
    } else text(main,42,548,main.length>=6?76:110,ink,890,isIdentify ? 330 : 400,true);
    text(data.sub,48,605,29,muted,700,isIdentify ? 328 : 411);
  }
  if(data.role && !(isIdentify && data.type==='card') && (data.score!=null || data.lanes || data.invite || data.note)) {
    const tagWidth=Math.min(214,42+data.role.length*26);
    rect(690-tagWidth,562,tagWidth,52,26,tint(paper,.94));
    ctx.textAlign='right';
    text(data.role,669,598,26,ink,780,tagWidth-42,true);
    ctx.textAlign='left';
  }
  const rows=data.rounds || [];
  if(rows.length) {
    const columns=Math.min(25,rows.length);
    const step=622/columns;
    const hit=isIdentify ? accent : '#1bad96';
    rows.slice(0,50).forEach((row,i)=>rect(49+i%columns*step,696+Math.floor(i/columns)*17,step-4,12,4,row.correct?hit:palette.miss));
  } else if (data.badges?.length) {
    let x=48;
    for(const badge of data.badges){
      const w=Math.min(197,46+badge.length*23);
      rect(x,684,w,48,24,isIdentify ? tint(gold,.1) : tint('#edba55',.21));
      text(badge,x+21,716,24,gold,760,w-42);
      x+=w+10;
    }
  } else if (data.detail) text(data.detail,49,711,29,ink,720,616);
  rect(0,747,720,153,0,gradient([0,747,720,900],[0,palette.footer],[1,tint(tone,.13)]));
  rect(0,747,720,2,0,tint(accent,.19));
  if (data.lanes?.length) {
    const step = Math.min(46,132/data.lanes.length);
    const size = Math.min(30,step*.74);
    data.lanes.slice(0,4).forEach((lane,i)=>{
      const y=824+(i-(data.lanes.length-1)/2)*step+size*.34;
      text(lane.name,48,y,size,ink,780,275);
      text(Math.round(lane.meters)+' m',350,y,size,accent,770,183,true);
    });
  } else if(data.type==='card') {
    text(data.role||data.title,48,802,28,accent,760,450);
    if(data.score!=null){
      text(data.sub,48,840,23,ink,740,450);
      text(data.headline+'　'+data.score+' 分',48,875,26,ink,800,460);
    }
  } else if (data.invite) {
    text('加入房间',48,837,42,accent,810);
  } else {
    const metric=data.score!=null ? data.score+' 分' : data.personalBest ? '刷新个人最佳' :
      data.streak ? '最高连击 '+data.streak : data.note || data.role || data.name;
    text(metric,46,data.note && metric!==data.note ? 814:838,39,ink,850,458,true);
    if(data.note && metric!==data.note) text(data.note,48,858,24,muted,600);
  }
  const code=qr(0,'M');
  const url=new URL(data.shareUrl || gamePath,location.origin);
  if(data.invite) url.searchParams.set('room',data.invite);
  code.addData(url.href);code.make();
  const n=code.getModuleCount(),cell=Math.floor(260/(n+8))/2;
  if (isIdentify) rect(547,754,138,138,7,'#ffffff');
  else rect(551,758,130,130,12,'#ffffff');
  const left=Math.floor(616-cell*n/2),top=Math.floor(823-cell*n/2);
  ctx.fillStyle=isIdentify ? '#0b171b' : '#0b1829';
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(code.isDark(y,x))ctx.fillRect(left+cell*x,top+cell*y,cell,cell);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob) throw new Error('image export');
  return new File([blob], (data.gameName || gameName) + '.png', {type:blob.type});
}
