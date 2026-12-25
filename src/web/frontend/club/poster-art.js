const editorial = '"Encore Display", Georgia, serif';
const face = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
const book = '"Songti SC","Noto Serif CJK SC","STSong",serif';
const ink = '#1b2741', paper = '#fff9ed', gold = '#f4d792', red = '#b43546';
const cache = new Map();
export const heights = { portrait: 900, square: 720, phone: 1280 };
export const colors = {
  moon: ['#192849', '#394e7c', '#fbe4ac'],
  sun: ['#792f40', '#b9475b', '#ffe4ab'],
  mint: ['#12443e', '#23816f', '#edebb1'],
};

// School and performance standees have different transparent margins.
// Find the top of the figure and the centre of the head before applying the user's crop.
function framing(img) {
  const probe = document.createElement('canvas');
  const w = probe.width = 100, h = probe.height = 160;
  const g = probe.getContext('2d', {willReadFrequently:true});
  g.drawImage(img, 0, 0, w, h);
  const p = g.getImageData(0, 0, w, h).data;
  let top = h, bottom = 0;
  const rows = [];
  for (let y=0; y<h; y++) {
    let n=0, xc=0;
    for (let x=0; x<w; x++) {
      if (p[(y*w + x)*4+3] < 84) continue;
      n++;
      xc+=x;
    }
    if (n > 3) {
      top = Math.min(top,y);
      bottom = y;
      rows[y]=[n,xc];
    }
  }
  let n=0,xc=0;
  for (const row of rows.slice(top+Math.floor((bottom-top)*.09),top+Math.ceil((bottom-top)*.27))) {
    if (row) { n+=row[0]; xc+=row[1]; }
  }
  return {img,top:n ? top/h : 0, extent:n ? (bottom-top+1)/h : 1, axis:n ? xc/n/w : .5};
}

function load(url) {
  if (cache.has(url)) return cache.get(url);
  const task = new Promise(resolve => {
    const img = new Image();
    const timer = setTimeout(() => finish(null), 10000);
    function finish(value) {
      clearTimeout(timer);
      img.onload=img.onerror=null;
      if (!value) cache.delete(url);
      resolve(value);
    }
    img.onload = () => {
      try { finish(framing(img)); }
      catch { finish(null); }
    };
    img.onerror = () => finish(null);
    img.src=url;
  });
  cache.set(url,task);
  if (cache.size>9) cache.delete(cache.keys().next().value);
  return task;
}

export async function artwork(character, uniform) {
  if (!character) return null;
  const image = !uniform && character.costume && await load('/api/battle/portrait?id='+encodeURIComponent(character.id));
  if (image) return {...image,bust:true};
  const school = await load(character.art);
  if (school) return {...school,school:true, bust:!character.art.includes('/illustrations/')};
  const avatar = await load(character.avatar);
  return avatar && {...avatar,school:true,bust:true};
}

function tools(g) {
  function fill(x,y,w,h,paint) {
    g.fillStyle=paint;
    g.fillRect(x,y,w,h);
  }
  function gradient(x,y,u,v,stops) {
    const paint=g.createLinearGradient(x,y,u,v);
    stops.forEach((color,i)=>paint.addColorStop(i/(stops.length-1),color));
    return paint;
  }
  function circle(x,y,r,paint,line=0) {
    g.beginPath();
    g.arc(x,y,r,0,Math.PI*2);
    if (line) {
      g.lineWidth=line; g.strokeStyle=paint; g.stroke();
    } else { g.fillStyle=paint; g.fill(); }
  }
  function disc(x,y,r,draw) {
    g.save();
    g.beginPath();
    g.arc(x,y,r,0,Math.PI*2);
    g.clip();
    draw();
    g.restore();
  }
  function star(x,y,r,paint) {
    g.fillStyle=paint;
    g.beginPath();
    g.moveTo(x,y-r);
    g.quadraticCurveTo(x+r*.08,y-r*.08,x+r*.72,y);
    g.quadraticCurveTo(x+r*.08,y+r*.08,x,y+r);
    g.quadraticCurveTo(x-r*.08,y+r*.08,x-r*.72,y);
    g.quadraticCurveTo(x-r*.08,y-r*.08,x,y-r);
    g.fill();
  }
  function text(content,x,y,size,color,max,align='left',weight=700,font=face) {
    if (!content) return;
    g.font=weight+' '+size+'px '+font;
    const width=g.measureText(content).width;
    if (width>max) g.font=weight+' '+Math.max(size*.55,size*max/width)+'px '+font;
    g.fillStyle=color;
    g.textAlign=align;
    g.fillText(content,x,y,max);
  }
  function lines(content,x,y,width,height,size,color,align='left',font=face) {
    if (!content) return;
    let words;
    do {
      g.font='600 '+size+'px '+font;
      words=[''];
      for (const ch of content) {
        const i=words.length-1;
        if (g.measureText(words[i]+ch).width>width && words[i]) {
          if (/^[。，、？！.,!?]/.test(ch)) words[i]+=ch;
          else words.push(ch);
        } else words[i]+=ch;
      }
      if (size*1.35*words.length<=height) break;
      size--;
    } while (size>8);
    const step=size*1.35;
    words.forEach((line,i)=>text(line,x,y+(i-(words.length-1)/2)*step+size*.34,size,color,width,align,600,font));
  }
  function frame(x,y,w,h,draw) {
    g.save();
    g.beginPath();
    g.rect(x,y,w,h);
    g.clip(); draw(); g.restore();
  }
  function stand(slot,bounds,x,y,extent) {
    const {image, crop} = slot;
    if (!image) {
      star(x,y+extent*.12,86,gold);
      text(slot.character?.en || slot.character?.name,x,y+extent*.22,33,paper,bounds[2]*.8,'center',700,editorial);
      return;
    }
    frame(...bounds,()=>{
      const [,,width,height]=bounds;
      const {img,top,axis,bust}=image;
      const h=(bust ? bounds[1]+height-y+5 : extent)*crop.zoom / image.extent;
      const w=h*img.naturalWidth/img.naturalHeight;
      const dx=crop.x*width, dy=crop.y*height;
      g.drawImage(img,x+dx-axis*w,y+dy-top*h,w,h);
    });
  }
  return {fill,gradient,circle,disc,star,text,lines,frame,stand};
}

function header(t, label, sign, color, y=46) {
  t.text('TRACEN    /    LIVE   WIKI',40,y,17,color,267,'left',800,editorial);
  t.star(360,y-6,10,color);
  t.text(sign || label,680,y,17,color,270,'right',650);
  t.fill(40,y+16,640,1.3,color+'9c');
}

function midnight(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base, wash, accent]=colors[s.color];
  const foot=H-197, margin=H===1280 ? 160 : 0;
  t.fill(0,0,720,H,t.gradient(0,0,550,H,[base,wash,base]));
  t.frame(0,0,720,foot,()=>{
    // A rising moon, two engraved orbits and a mat of paper stars.
    const cy=Math.max(350,foot*.53+margin*.42);
    t.circle(440,cy,258,accent);
    t.circle(440,cy,282,accent+'ae',1);
    t.circle(440,cy,300,accent+'73',1);
    for (let i=1;i<45;i++) {
      const x=(i*163)%720, y=margin+85+(i*79)%(foot-margin-94);
      if (Math.hypot(x-440,y-cy)>264) t.star(x,y,i%5===0?14:4,accent);
    }
    t.text('Encore',360,margin+194,153,paper,672,'center',800,editorial);
    t.disc(440,cy,258,()=>t.text('Encore',360,margin+194,153,base,672,'center',800,editorial));
    t.stand(a,[0,0,720,foot],429,margin+111,(foot-margin)*2.06);
    t.fill(0,foot-178,720,178,t.gradient(0,foot-178,0,foot,[base+'00',base+'d9']));
    t.text(c.name,37,foot-47,95,paper,644,'left',900,book);
    t.fill(0,foot-5,720,5,accent);
  });
  header(t,s.caption || '本命特刊',s.sign,paper,margin+44);
  t.fill(0,foot,720,197,paper);
  t.text((c.en || c.jp || '').toUpperCase(),39,foot+43,22,base,402,'left',800,editorial);
  t.text(c.jp,681,foot+43,20,base,213,'right',600);
  t.fill(40,foot+60,640,1,base+'77');
  t.lines(a.line,40,foot+123,562,107,34,base,'left',book);
  t.star(647,foot+127,32,base);
  t.star(672,foot+100,11,base);
}

function birthday(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base,wash]=colors[s.color];
  const tone=s.color==='sun'?red:base;
  const birth=c.birth?.match(/(\d+)\D+(\d+)/);
  const date=birth ? birth.slice(1).map(n=>n.padStart(2,'0')).join('.') : 'HBD';
  const offset=H===1280?160:0, bottom=H-179;
  t.fill(0,0,720,H,paper);
  header(t,'生日应援',s.sign,tone,offset+43);
  t.frame(0,offset+64,720,bottom-offset-64,()=>{
    t.circle(484,(bottom+offset)*.61,312,s.color==='sun'?'#ffd4cb':wash+'38');
    for (const [x,y,r] of [[86,236,18],[656,228,31],[202,294,10],[634,437,15],[278,431,14]]) {
      t.star(x,y+offset,r,tone);
    }
    t.text('Happy Birthday',360,offset+164,89,tone,645,'center',800,editorial);
    t.stand(a,[0,offset+73,720,bottom-offset-73],460,offset+119,(bottom-offset)*2);
    t.fill(0,offset+195,317,bottom-offset-195,t.gradient(0,0,317,0,[paper,paper+'de',paper+'00']));
    t.text(date,35,bottom-137,101,tone,275,'left',800,editorial);
    t.fill(37,bottom-112,234,3,tone);
    t.text(c.name,36,bottom-45,62,tone,318,'left',900,book);
  });
  t.fill(0,bottom,720,179,tone);
  t.lines(a.line,360,bottom+86,605,136,35,paper,'center',book);
}

function vinyl(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base,wash,accent]=colors[s.color];
  const offset=H===1280?158:0, bottom=H-242;
  t.fill(0,0,720,H,accent);
  header(t,'安利唱片',s.sign,base,offset+42);
  t.frame(0,offset+79,720,bottom-offset-79,()=>{
    t.circle(515,bottom*.66,351,base);
    for(let r=150;r<350;r+=6) t.circle(515,bottom*.66,r,wash,1);
    t.circle(515,bottom*.66,140,accent);
    t.text('SIDE A',40,offset+128,40,base,185,'left',850,editorial);
    t.text('My Pick',40,offset+185,49,base,183,'left',800,editorial);
    t.stand(a,[0,offset+83,720,bottom-offset-83],424,offset+84,(bottom-offset)*1.98);
  });
  t.fill(0,bottom,720,242,base);
  t.text(c.name,40,bottom+68,57,paper,640,'left',850);
  t.text(s.song ? s.song.name : c.jp,40,bottom+113,26,accent,635,'left',700);
  t.fill(40,bottom+132,640,1,paper+'ab');
  t.lines(a.line,40,bottom+186,636,91,30,paper);
}

function triptych(t,s,H) {
  const chosen=s.slots.filter(a=>a.character), cover=H===1280?174:0;
  if (chosen.length===1) {
    const a=chosen[0];
    return midnight(t,{...s,caption:a.label,slots:[{...a,line:a.line?a.label+' · '+a.line:a.label}]},H);
  }
  const visible=chosen.length ? chosen : s.slots;
  const R=(H-cover-155)/visible.length, repeated=visible.length>1 && visible.every(a=>a.id===visible[0].id);
  const [base,wash,accent]=colors[s.color];
  t.fill(0,0,720,H,paper);
  t.text(!chosen.length ? '这三席，留给你' : repeated ? '遇见她的瞬间' : '我的本命推单',35,cover+77,47,base,411,'left',900,book);
  t.text(s.sign || 'Favourites',684,cover+74,26,base,231,'right',700,editorial);
  visible.forEach((a,i)=>{
    const y=cover+110+i*R;
    const c=a.character;
    const bg=[base,wash,base][i];
    t.frame(0,y,720,R-6,()=>{
      t.fill(0,y,720,R,bg);
      t.circle(139,y+R*.63,Math.min(182,R*.74),accent);
      if (!c) {
        t.star(138,y+R*.5,61,bg);
        t.star(191,y+R*.3,23,bg);
        t.text(a.label,334,y+R*.5,44,paper,348,'left',900,book);
        t.text('点此选人',339,y+R*.72,22,accent,264);
        return;
      }
      t.stand(a,[0,y,325,R],135,y+6,Math.max(640,R*2.3));
      t.fill(226,y,110,R,t.gradient(226,0,336,0,[bg+'00',bg]));
      t.star(670,y+38,15,accent);
      t.text(a.label,340,y+R*.21,22,accent,307);
      t.text(c.name,337,y+R*.51,52,paper,342,'left',900,book);
      t.lines(a.line,340,y+R*.75,332,R*.36,24,paper);
    });
  });
  t.text('TRACEN    /    LIVE   WIKI',36,H-16,16,base,522,'left',700,editorial);
  t.text('私藏选集',684,H-17,17,base,129,'right');
}

function duet(t,s,H) {
  const [left,right]=s.slots;
  const same=left.id===right.id;
  const [base,wash,accent]=colors[s.color];
  const offset=H===1280?152:0, foot=H-237;
  t.fill(0,0,720,H,base);
  for (let i=0;i<2;i++) {
    const x=i*360, a=s.slots[i];
    t.frame(x,0,360,foot,()=>{
      t.fill(x,0,360,foot,i ? wash:base);
      t.fill(x,0,360,foot,t.gradient(x,0,x+360,foot,[accent+'33',base+'00']));
      const radius=foot-offset-157;
      t.circle(360,foot,radius,accent);
      t.circle(360,foot,radius+20,accent,1.5);
      t.circle(360,foot,radius+35,accent+'8f',1.5);
      if (a.character) {
        t.stand(a,[x,0,360,foot],x+178,offset+135,(foot-offset)*2.2);
      } else {
        t.star(500,foot-radius*.52,45,base);
        t.text('给你留了半个舞台',516,foot-radius*.23,27,base,256,'center',800,book);
      }
    });
  }
  header(t,same?'两次遇见':'双人返场',s.sign,paper,offset+42);
  t.text(same?'Then & Now':'One More Song',360,offset+138,74,paper,625,'center',800,editorial);
  t.fill(0,foot-5,720,242,paper);
  t.fill(359.5,foot+19,1,192,base+'72');
  for (let i=0;i<2;i++) {
    const a=s.slots[i], x=i*360+180;
    t.text(a.character?.name || '等你接唱',x,foot+63,45,base,304,'center',900,book);
    t.text(same ? a.date : a.character?.jp || '猜猜会是谁？',x,foot+99,20,base,290,'center',600);
    t.lines(a.line || (!a.id ? '你想让谁接下一句？' : ''),x,foot+161,295,100,26,base,'center',book);
  }
}

export function paint(canvas,s,scale=2) {
  const H=heights[s.format];
  if (canvas.width!==720*scale) canvas.width=720*scale;
  if (canvas.height!==H*scale) canvas.height=H*scale;
  const g=canvas.getContext('2d',{alpha:false});
  g.setTransform(scale,0,0,scale,0,0);
  g.imageSmoothingQuality='high';
  const t=tools(g);
  if(s.mode==='seats') triptych(t,s,H);
  else if(s.mode==='duo') duet(t,s,H);
  else if(s.template==='birthday') birthday(t,s,H);
  else if(s.template==='vinyl') vinyl(t,s,H);
  else midnight(t,s,H);
}
