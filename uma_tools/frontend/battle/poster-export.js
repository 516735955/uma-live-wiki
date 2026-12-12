const logo = '/uma_tools/img/battle/mark.svg';
const font = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
function image(src) {
  if (!src) return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    const timeout = setTimeout(() => resolve(null), 4500);
    img.onload = img.onerror = () => {
      clearTimeout(timeout);
      resolve(img.naturalWidth ? img : null);
    };
    img.src = src;
  });
}

// The exported image is also the preview, including the QR payload.
export async function poster(data) {
  const [{ default: qr }, mark, portrait, grade] = await Promise.all([
    import('/uma_tools/vendor/battle-qr.js'), image(logo), image(data.art), image(data.rank),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 1800;
  const ctx = canvas.getContext('2d');
  ctx.scale(2,2);
  const dark = document.documentElement.dataset.theme === 'dark';
  const paper = dark ? '#101c30' : '#f8fafc';
  const ink = dark ? '#f2f8ff' : '#112338';
  const muted = dark ? '#b3c8e0' : '#486379';
  const accent = dark ? '#88dfed' : '#007c6e';
  function text(value,x,y,size,color=ink,weight=720,max=620) {
    ctx.font = weight + ' ' + size + 'px ' + font;
    ctx.fillStyle = color;
    ctx.fillText(String(value),x,y,max);
  }
  function rect(x,y,w,h,r,color) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x,y,w,h,r);
    else ctx.rect(x,y,w,h);
    ctx.fillStyle=color;
    ctx.fill();
  }
  ctx.fillStyle=paper;
  ctx.fillRect(0,0,720,900);
  const glow=ctx.createRadialGradient(546,268,8,546,268,460);
  glow.addColorStop(0,data.color || accent);
  glow.addColorStop(1,paper);
  ctx.globalAlpha=dark ? .33 : .42;
  ctx.fillStyle=glow;
  ctx.fillRect(0,0,720,710);
  ctx.globalAlpha=1;
  ctx.lineWidth=2;
  ctx.strokeStyle=accent;
  for(let i=0;i<7;i++){
    ctx.globalAlpha=.12;
    ctx.beginPath();
    ctx.ellipse(526,355,205+i*14,345+i*12,.46,0,2*Math.PI);
    ctx.stroke();
  }
  ctx.globalAlpha=1;
  if(portrait) {
    const scale=Math.min(516/portrait.width,680/portrait.height);
    const w=portrait.width*scale,h=portrait.height*scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0,0,720,598);
    ctx.clip();
    ctx.drawImage(portrait,548-w/2,Math.max(82,620-h),w,h);
    const veil=ctx.createLinearGradient(245,0,470,0);
    veil.addColorStop(0,paper); veil.addColorStop(1,paper+'00');
    ctx.fillStyle=veil;ctx.fillRect(0,0,470,598);
    ctx.restore();
  }
  if(mark) ctx.drawImage(mark,42,43,52,52);
  text('托雷纳听音挑战',108,81,29,ink);
  text(data.title,48,175,24,accent,740,360);
  text(data.name,45,242,52,ink,880,335);
  if(grade) ctx.drawImage(grade,40,278,106,106);
  text(data.headline,42,493,78,ink,900,320);
  text(data.sub,48,543,24,muted,620,320);
  rect(25,598,670,277,32,dark?'#192941':'#ffffff');
  if(data.rounds?.length) {
    const columns=Math.min(25,data.rounds.length);
    const step=610/columns;
    data.rounds.slice(0,50).forEach((row,i)=>rect(54+i%columns*step,630+Math.floor(i/columns)*19,step-4,13,5,row.correct?'#25b69a':'#ee617c'));
  } else text(data.detail || '托雷纳听音挑战',53,658,26,ink,720,612);
  rect(52,702,616,1,0,dark?'#30465e':'#e2e8ef');
  text(data.note || data.title,54,764,25,ink,740,456);
  text(data.invite?'扫码加入房间':'扫码参加挑战',54,812,22,muted,550);
  const code=qr(0,'M');
  const url=new URL('/zh-Hans/music/battle',location.origin);
  if(data.invite) url.searchParams.set('room',data.invite);
  code.addData(url.href);code.make();
  const n=code.getModuleCount(), cell=Math.floor(232/n)/2;
  const start=600-cell*n/2;
  rect(527,714,146,146,12,'white');
  rect(531,718,138,138,10,'#ffffff');
  ctx.fillStyle='#0b1829';
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)if(code.isDark(y,x))ctx.fillRect(start+cell*x,start+187+cell*y,cell,cell);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob) throw new Error('image export');
  return URL.createObjectURL(blob);
}
