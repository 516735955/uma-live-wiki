const editorial = '"Encore Display", Georgia, serif';
const face = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
const book = '"Songti SC","Noto Serif CJK SC","STSong",serif';
const paper = '#fff9ed', gold = '#f4d792';
const cache = new Map();
export const heights = { portrait: 900, square: 720, phone: 1280 };
export const colors = {
  moon: ['#0c1433', '#475ea4', '#ffe4a3'],
  sun: ['#540f30', '#cc4765', '#ffdda4'],
  mint: ['#042f38', '#1c887e', '#fff4b0'],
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
    if (n > 0) {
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

export async function artwork(character, uniform, full=false) {
  if (!character) return null;
  const portrait = uniform ? !full && character.schoolHD : character.costumeHD;
  const bust = portrait && await load(portrait);
  if (bust) return {...bust,bust:true,school:uniform};
  const image = !uniform && character.costume && await load('/api/battle/portrait?id='+encodeURIComponent(character.id));
  if (image) return {...image,bust:true};
  const school = character.art && await load(character.art);
  if (school) return {...school,school:true, bust:!character.art.includes('/illustrations/')};
  const alternate = (!uniform || full) && character.schoolHD && await load(character.schoolHD);
  if (alternate) return {...alternate,school:true,bust:true};
  const avatar = await load(character.avatar);
  return avatar && {...avatar,school:true,bust:true};
}

export function tools(g) {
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
  function dial(x,y,r,color) {
    g.save();
    g.translate(x,y);
    circle(0,0,r,color,1.8);
    circle(0,0,r-25,color,1);
    for (let i=0;i<120;i++) {
      g.rotate(Math.PI/60);
      const length=i%10===0?22:i%5===0?14:6;
      fill(-.85,5-r,1.7,length,color);
    }
    g.restore();
  }
  function seal(x,y,r,color) {
    g.save();
    g.translate(x,y);
    circle(0,0,r*.8,color,1.4);
    for(let i=0;i<8;i++) {
      g.rotate(Math.PI/4);
      fill(-1.1,-r,2.2,r*.6,color);
      if(i%2) circle(0,-r*.65,3.5,color);
    }
    star(0,0,r*.64,color);
    g.restore();
  }
  function night(H,base,wash,accent) {
    fill(0,0,720,H,gradient(0,0,250,H,[base,wash,base,base]));
    for(let i=0;i<65;i++) {
      const x=(i*163)%720, y=(i*137)%(H-90);
      star(x,y,i%9===0?9:2+i%4,accent+'ae');
    }
  }
  function arc(x,y,w,h,angle,color) {
    g.beginPath();
    g.ellipse(x,y,w,h,angle,0,Math.PI*2);
    g.lineWidth=1.7;
    g.strokeStyle=color;
    g.stroke();
  }
  function rim(H,color) {
    g.strokeStyle=color;
    g.lineWidth=1.4;
    g.strokeRect(19,19,682,H-38);
    for(const x of [19,701]) for(const y of [19,H-19]) star(x,y,12,color);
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
  function stand(slot,bounds,x,y,extent,bleed=0) {
    const {image, crop} = slot;
    if (!image) {
      star(x,y+extent*.12,86,gold);
      text(slot.character?.en || slot.character?.name,x,y+extent*.22,33,paper,bounds[2]*.8,'center',700,editorial);
      return;
    }
    frame(...bounds,()=>{
      const [,,width,height]=bounds;
      const {img,top,axis,bust}=image;
      const h=(bust ? bounds[1]+height-y+5+bleed : extent)*crop.zoom / image.extent;
      const w=h*img.naturalWidth/img.naturalHeight;
      const dx=crop.x*width, dy=crop.y*height;
      g.drawImage(img,x+dx-axis*w,y+dy-top*h,w,h);
    });
  }
  return {fill,gradient,circle,dial,seal,rim,arc,night,star,text,lines,frame,stand};
}

function masthead(t,word,sign,tone,offset) {
  t.text(word,360,offset+(sign?173:156),sign?143:164,tone,640,'center',800,editorial);
  if (sign) t.text(sign,360,offset+57,22,tone,390,'center',600);
}

function midnight(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base,wash,accent]=colors[s.color];
  const top=H===1280?187:0, end=H-(a.line ? 138 : 56);
  const cy=top+(end-top)*.54;
  const r=Math.min(302,(end-top)*.415);
  t.night(H,base,wash,accent);
  t.dial(360,cy,r,accent);
  t.circle(360,cy,r-37,t.gradient(140,cy-r,475,cy+r,[paper,accent,'#cb985b']));
  t.arc(365,cy,488,r*.68,-.56,accent+'c5');
  t.arc(365,cy,499,r*.7,-.56,accent+'77');
  t.star(98,cy-159,30,accent);
  t.star(70,cy-188,10,accent);
  t.star(648,cy+136,25,paper);
  t.stand(a,[0,0,720,H],396,top+98,(end-top)*2.09,-(H-end)+40);
  t.fill(0,0,720,top+184,t.gradient(0,top+57,0,top+184,[base,base+'c6',base+'00']));
  masthead(t,'Encore',s.sign,paper,top);
  t.fill(0,end-248,720,H-end+248,t.gradient(0,end-248,0,end+12,[base+'00',base+'bb',base]));
  t.text(c.name,45,end-74,112,paper,618,'left',900,book);
  t.text((c.en||c.jp||'').toUpperCase(),48,end-27,31,accent,400,'left',800,editorial);
  t.text(c.jp,671,end-28,22,paper,204,'right',600);
  if (a.line) {
    t.fill(48,end,624,1.6,accent);
    t.lines(a.line,48,end+58,545,100,32,paper,'left',book);
    t.seal(635,end+57,41,accent);
  }
  t.rim(H,accent);
}

function birthday(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base,wash]=colors[s.color];
  const tone=s.color==='sun'?'#ad173e':base;
  const birth=c.birth?.match(/(\d+)\D+(\d+)/);
  const date=birth ? birth.slice(1).map(n=>n.padStart(2,'0')).join('.') : 'HBD';
  const top=H===1280?184:0, bottom=H-(a.line?143:0);
  const pink={sun:'#ffbdc0',mint:'#a9e8d1',moon:'#bacafd'}[s.color];
  t.fill(0,0,720,H,t.gradient(0,top,540,bottom,[paper,pink,paper]));
  const cy=top+(bottom-top)*.65;
  t.circle(447,cy,304,paper);
  for(let i=0;i<96;i++) {
    const x=447+Math.cos(Math.PI*i/48)*316,y=cy+Math.sin(Math.PI*i/48)*316;
    t.circle(x,y,i%4===0?6:3,paper);
  }
  t.arc(416,cy,485,121,-.44,tone+'66');
  t.arc(415,cy,477,115,-.44,tone+'66');
  t.stand(a,[0,0,720,bottom],449,top+129,(bottom-top)*2.04,55);
  t.fill(0,0,720,top+195,t.gradient(0,top+120,0,top+195,[paper,paper+'00']));
  t.text('Happy',44,top+90,76,tone,285,'left',800,editorial);
  t.text('Birthday',360,top+184,132,tone,640,'center',800,editorial);
  if(s.sign) t.text(s.sign,668,top+78,24,tone,304,'right',600);
  for(const [x,y,r] of [[78,251,27],[99,219,10],[648,249,27],[644,463,16],[169,337,16]]) t.star(x,top+y,r,tone);
  t.fill(0,bottom-202,720,202,t.gradient(0,bottom-202,0,bottom,[paper+'00',paper+'d2',paper]));
  t.text(date,42,bottom-140,80,tone,245,'left',800,editorial);
  t.text(c.name,42,bottom-43,90,tone,625,'left',900,book);
  if (a.line) {
    t.fill(0,bottom,720,H-bottom,tone);
    t.lines(a.line,360,bottom+62,608,105,34,paper,'center',book);
  }
  t.rim(H,t.gradient(0,bottom-1,0,bottom,[wash,paper]));
}

function vinyl(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base,wash,accent]=colors[s.color];
  const top=H===1280?175:0, bottom=H-(a.line?201:112);
  const cy=top+(bottom-top)*.61;
  t.fill(0,0,720,H,t.gradient(0,0,350,H,[accent,paper,accent]));
  t.frame(0,0,720,bottom,()=>{
    t.circle(487,cy,367,t.gradient(190,cy-190,688,cy+220,[base,wash,base,base,wash,base]));
    for(let r=149;r<360;r+=5) t.circle(487,cy,r,paper+(r%4===0?'65':'28'),1.45);
    t.circle(487,cy,138,accent);
    t.circle(487,cy,114,base,2);
    t.stand(a,[0,0,720,bottom],457,top+104,(bottom-top)*2.22,52);
    t.fill(0,0,720,top+164,t.gradient(0,top+92,0,top+164,[accent,accent+'00']));
    t.text('On Air',36,top+128,136,base,516,'left',850,editorial);
    t.seal(630,top+84,58,base);
    t.text('Side',36,top+199,37,base,89,'left',800,editorial);
    t.text('A',35,top+299,124,base,89,'left',800,editorial);
    t.fill(0,bottom-168,720,168,t.gradient(0,bottom-168,0,bottom,[base+'00',base+'cb',base]));
    t.text(c.name,37,bottom-36,90,paper,638,'left',900,book);
  });
  t.fill(0,bottom,720,H-bottom,base);
  t.fill(40,bottom,640,2,accent);
  const track=s.song?.name || c.jp;
  t.text(track,40,bottom+61,42,accent,s.sign?403:640);
  t.text(s.sign,680,bottom+58,23,paper,214,'right',600);
  t.lines(a.line,40,bottom+135,637,97,30,paper,'left',book);
}

function triptych(t,s,H) {
  const chosen=s.slots.filter(a=>a.character), cover=H===1280?174:0;
  if (chosen.length===1) {
    const a=chosen[0];
    return midnight(t,{...s,slots:[{...a,line:a.line?a.label+' · '+a.line:a.label}]},H);
  }
  const visible=chosen.length ? chosen : s.slots;
  const R=(H-cover-155)/visible.length, repeated=visible.length>1 && visible.every(a=>a.id===visible[0].id);
  const [base,wash,accent]=colors[s.color];
  t.fill(0,0,720,H,paper);
  t.text(!chosen.length?'这三席，留给你':repeated?'遇见她的瞬间':'我的本命推单',30,cover+77,53,base,423,'left',900,book);
  t.text(s.sign||'Favourites',688,cover+75,30,base,225,'right',700,editorial);
  visible.forEach((a,i)=>{
    const y=cover+110+i*R, flipped=i===1;
    const x=flipped?546:174, edge=flipped?36:365;
    const bg=flipped?accent:base, fg=flipped?base:paper;
    t.frame(0,y,720,R-6,()=>{
      t.fill(0,y,720,R,bg);
      const r=Math.max(144,Math.min(176,R*.84));
      t.dial(x,y+R*.62,r,flipped?wash:accent);
      t.circle(x,y+R*.62,r-34,flipped?wash:accent);
      if (!a.character) {
        t.seal(x,y+R*.52,65,bg);
        t.text(a.label,edge,y+R*.5,44,fg,304,'left',900,book);
        t.text('点此选人',edge,y+R*.74,25,fg,264);
        return;
      }
      t.stand(a,[x-202,y,404,R],x,y-R*.11,Math.max(729,R*2.88),Math.max(60,R*.25));
      t.fill(flipped?340:316,y,64,R,t.gradient(flipped?404:316,0,flipped?340:380,0,[bg+'00',bg]));
      t.star(edge+297,y+R*.18,16,flipped?base:accent);
      t.text(a.label,edge,y+R*.225,25,flipped?base:accent,270);
      t.text(a.character.name,edge-2,y+R*.53,58,fg,322,'left',900,book);
      t.lines(a.line,edge,y+R*.755,322,R*.345,25,fg,'left',book);
    });
  });
  t.fill(34,H-24,267,1.2,base);
  t.star(360,H-24,13,base);
  t.fill(419,H-24,267,1.2,base);
}

function duet(t,s,H) {
  const [left,right]=s.slots;
  const same=left.id===right.id;
  const [base,wash,accent]=colors[s.color];
  const offset=H===1280?177:0, foot=H-151;
  t.night(H,base,wash,accent);
  const cy=offset+(foot-offset)*.59;
  t.dial(360,cy,329,accent);
  t.circle(360,cy,299,t.gradient(0,cy-260,0,cy+236,[paper,accent,'#c09a67']));
  for (let i=0;i<2;i++) {
    const x=i*360, a=s.slots[i];
    if (a.character) {
      t.stand(a,[x,0,360,foot],x+178,offset+92,(foot-offset)*2.06,24);
    } else {
      t.seal(511,cy-46,45,base);
      t.text('给你留了半个舞台',505,cy+52,27,base,245,'center',800,book);
    }
  }
  t.fill(0,0,720,offset+166,t.gradient(0,offset+78,0,offset+166,[base,base+'00']));
  t.text(same?'Then & Now':'One More Song',360,offset+131,85,paper,632,'center',800,editorial);
  t.text(s.sign,360,offset+54,22,paper,414,'center',600);
  t.fill(0,foot-185,720,H-foot+185,t.gradient(0,foot-185,0,foot,[base+'00',base,base]));
  t.fill(45,foot,630,1.5,accent);
  t.fill(359,foot+21,1.5,86,accent+'99');
  t.star(360,foot,16,accent);
  for (let i=0;i<2;i++) {
    const a=s.slots[i], x=i*348+186;
    t.text(a.character?.name || '等你接唱',x,foot-58,52,paper,303,'center',900,book);
    t.text(same ? a.date : a.character?.jp,x,foot-20,21,accent,290,'center',600);
    t.lines(a.line || (!a.id ? '你想让谁接下一句？' : ''),x,foot+65,286,102,26,paper,'center',book);
  }
  t.rim(H,accent);
}

function afterSchool(t,s,H) {
  const a=s.slots[0], c=a.character;
  const [base,wash,accent]=colors[s.color];
  const start=H===1280?200:0, end=H-156;
  const height=end-start;
  const photoH=Math.round(height*.47), photoW=226;
  t.fill(0,0,720,H,paper);
  t.fill(0,0,720,start+height,t.gradient(0,start,530,end,[paper,accent,wash,base]));
  for(let i=0;i<12;i++)t.arc(135,end-56,430+i*17,height*.43+i*10,-.56,paper+'6e');
  t.stand(a,[0,start,720,height],478,start+55,height*1.9,15);
  t.fill(0,0,530,start+375,t.gradient(58,start+40,215,start+285,[paper,paper+'aa',paper+'00']));
  t.text('Day',41,start+113,118,base,245,'left',800,editorial);
  t.text('to Night',42,start+178,72,base,223,'left',800,editorial);
  t.fill(0,end-181,720,181,t.gradient(0,end-181,0,end,[base+'00',base]));
  const x=53,y=end-photoH-40;
  t.fill(x-8,y-8,photoW+16,photoH+16,paper);
  t.fill(x,y,photoW,photoH,t.gradient(0,y,280,y+photoH,[wash,paper]));
  t.stand({...a,image:a.other||a.image,crop:{x:0,y:0,zoom:1}},[x,y,photoW,photoH],x+photoW*.5,y+10,photoH*2.14,22);
  t.seal(x+photoW,y+8,38,gold);
  t.text(c.name,669,end-84,78,paper,351,'right',900,book);
  t.text(c.en||c.jp,669,end-41,28,accent,356,'right',800,editorial);
  t.lines(a.line,48,end+58,619,88,30,base,'left',book);
  t.fill(48,H-52,625,1.3,wash);
  t.text(s.sign||a.date,672,H-21,22,base,398,'right',700);
  t.text('ENCORE',47,H-21,23,base,183,'left',800,editorial);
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
  else if(s.template==='double') afterSchool(t,s,H);
  else if(s.template==='vinyl') vinyl(t,s,H);
  else midnight(t,s,H);
}
