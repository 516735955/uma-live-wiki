// Paint one still per location. The character and the dialogue stay in the DOM.
export function backdrop(canvas, id, {done,photo,room,run}={}) {
  const campLights=done && id===31 && photo===0;
  const night = campLights || [6,7,8,9,10,11,18,19].includes(id);
  const dusk = !night && [1,2,3,4,5,16,17,29,30,31].includes(id);
  const inside = [1,2,4,5,6,7,13,15,17,18].includes(id);
  const ctx = canvas.getContext('2d');
  const w=1200, h=900;
  canvas.width=w;
  canvas.height=h;
  let seed = 1803;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function fade(top,bottom,...stops) {
    const g=ctx.createLinearGradient(0,top,0,bottom);
    stops.forEach((c,i)=>g.addColorStop(i/(stops.length-1),c));
    return g;
  }
  function rect(x,y,width,height,color) {
    ctx.fillStyle=color;
    ctx.fillRect(x,y,width,height);
  }
  function oval(x,y,rx,ry,color) {
    ctx.beginPath();
    ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2);
    ctx.fillStyle=color;
    ctx.fill();
  }
  function path(d,color,thickness=0) {
    const p=new Path2D(d);
    if (thickness) {
      ctx.strokeStyle=color;ctx.lineWidth=thickness;ctx.stroke(p);
    } else {ctx.fillStyle=color;ctx.fill(p);}
  }
  function shine(x,y,r,c) {
    const light=ctx.createRadialGradient(x,y,0,x,y,r);
    light.addColorStop(0,c);light.addColorStop(1,c.slice(0,7)+'00');
    rect(x-r,y-r,2*r,2*r,light);
  }
  rect(0,0,w,h,night?fade(0,530,'#142a50','#3d5284','#bb8592'):
    dusk?fade(0,535,'#516b9a','#de989c','#ffdf91'):
      fade(0,550,'#448ecc','#80c8ec','#ffe5bf','#ffd697'));
  if (night) {
    for(let i=0;i<130;i++)rect(rand()*w,rand()*440,2,2,'#fffbe0bc');
    oval(380,215,49,49,'#ffeabc');
    shine(380,215,120,'#fff7d54d');
  } else {
    // The highlighted bank and the low streaks catch the last sun at different heights.
    for(let i=0;i<25;i++){
      const x=rand()*w,y=65+rand()*345,r=18+rand()*105;
      const shade=fade(y-r*.5,y,dusk?'#f3968c77':'#fffdf2dc',dusk?'#ffd487':'#fff0df82');
      for(let j=0;j<20;j++){
        const f=rand()*2-1,b=1-Math.abs(f);
        oval(x+f*r*1.85,y-b*rand()*r*.46,r*(.1+rand()*.54),r*(.02+.22*rand()*b),shade);
      }
      oval(x,y+6,2.1*r,rand()*4,'#fff3c7ab');
    }
    const sy=dusk?444:343;
    oval(346,sy,46,46,'#fffce7');
    shine(346,sy,260,'#ffe1a6ed');
    shine(346,sy,125,'#fffbd9');
    for(let i=0;i<45;i++)rect(rand()*w,sy+rand()*112-64,rand()*180,1+rand()*3,'#fffbd98a');
    ctx.lineCap='round';
    for(let i=0;i<5;i++){
      ctx.save();
      ctx.translate(432+i*23,222+Math.sin(i*1.2)*11);
      ctx.rotate(-.36+rand()*.55);
      path('M-9 -2 Q-4 -3 0 2 Q3 -4 10 -4','#47566baf',1.8);
      ctx.restore();
    }
  }
  if(id>=20){
    const morning=id<=23, cliff=dusk?'#805566':'#507892';
    const sea=dusk?'#f8b093':morning?'#cae8e1':'#79ddeb';
    rect(0,488,w,412,fade(488,920,sea,dusk?'#b16b78':'#2189ae',dusk?'#463f67':'#14557d'));
    for(let j=0;j<390;j++){
      const x=rand()*w,y=rand()*400;
      rect(x,490+y,rand()*(25+y*.11),1+rand()*3,Math.abs(x-335)<54+y*.34?'#fff7c6bb':'#ebffff4d');
    }
    path('M0 373 Q105 388 163 430 L253 448 Q302 480 426 497 L0 514 Z',cliff);
    path('M0 428 Q100 419 193 483 L278 510 L0 552Z','#214965');
    rect(199,344,4,86,cliff);
    path('M181 455 L191 365 H207 L216 455Z','#ffefd4');
    rect(184,363,30,8,'#97444a');
    rect(189,342,21,21,'#fff1a5');
    path('M182 343 L199 330 L216 343Z','#9b4947');
    for(let j=0;j<3;j++)rect(188-j*2,379+j*26,22+j*4,11,'#c26455');
    rect(170,445,60,12,cliff);
    if(dusk)shine(198,349,57,'#ffdf8ed9');
    path('M385 577 H470 L453 588 H396 Z',cliff);
    path('M426 572 V500 L381 572ZM434 573 V524 L460 573Z','#fff7d5');
    if(id===24||id===25){
      path('M0 50 L1200 381 M0 72 L1200 403',cliff,3);
      rect(375,155,6,54,cliff);
      rect(326,204,104,89,'#ad4741');rect(331,214,94,49,'#f9d896');
      rect(376,214,5,49,cliff);
    }
    if(id%3===0||id===31){
      for(let i=0;i<7;i++)rect(i*217,652,11,248,cliff);
      rect(0,639,w,17,cliff);rect(0,639,w,3,'#ffedd7');rect(0,718,w,6,cliff);
    }else{
      path('M0 608 Q146 744 697 739 T1200 697 V900 H0Z',fade(640,887,'#ffe5be','#d69784'));
      path('M0 580 Q145 718 683 718 T1200 661','#ffffeecb',5);
    }
    if(campLights) {
      rect(0,0,w,h,'#12214187');
      for(const y of [5,115]){
        ctx.strokeStyle='#1f1b27';ctx.lineWidth=4;
        ctx.beginPath();ctx.moveTo(0,y);ctx.quadraticCurveTo(w/2,y+250,w,y);ctx.stroke();
        for(let x=15;x<w;x+=79){
          const height=y+500*x/w*(1-x/w);
          rect(x-2,height,5,16,'#2c2433');
          shine(x,height+18,50,'#ffcb587f');
          oval(x,height+22,8,12,'#fff6c2');
        }
      }
    }
    if(morning)rect(0,0,w,h,fade(210,750,'#f9f4cc00','#ffede550','#ffede500'));
    return;
  }
  for(let i=0;i<3;i++){
    let d='M0 550';
    for(let x=0;x<=w;x+=10) d+=' L'+x+' '+(444+i*32+Math.sin(x/59+i)*9+Math.cos(x/139+i)*23+rand()*6);
    path(d+' L1200 560 Z',night?['#72536f','#543f64','#303858'][i]:['#bf99a3','#8b8394','#697681'][i]);
  }
  // School buildings, a glazed clock tower and the rails next to the track.
  const wall=night?'#35405e':'#ffe1b5',roof=night?'#172b49':'#62536b';
  function wing(x,y,width) {
    rect(x,y,width,546-y,wall);
    rect(x+width-20,y,20,546-y,night?'#2b3559':'#ba8280');
    path('M'+(x-7)+' '+y+' l22 -24 h'+(width-30)+' l16 24Z',roof);
    for(let v=y+8;v<522;v+=24){
      rect(x,v+17,width,3,'#a3646147');
      for(let j=x+6;j<x+width-27;j+=16){
        rect(j,v,10,13,night&&rand()>.42?'#ffcf7d':'#695e6b');
        rect(j,v,10,3,'#ffd89d8a');
      }
    }
  }
  wing(90,450,315);wing(392,465,112);wing(792,451,344);
  wing(189,374,76);
  path('M177 373 L214 316 L234 316 L275 373 Z',roof);
  path('M177 373 L218 317 L229 317 L214 373Z','#edbb99');
  rect(222,287,3,31,roof);
  oval(220,392,17,17,roof);oval(220,392,14,14,'#ffedc2');
  path('M213 393 L220 392 L224 383',roof,2);
  function trees(x,y,s) {
    const shadow=night?'#102740':dusk?'#4d4d5e':'#385759';
    rect(x-2*s,y-44*s,5*s,53*s,shadow);
    for(let j=0;j<42;j++){
      const angle=rand()*6.28,r=rand()*23;
      const px=x+Math.cos(angle)*s*r,py=y+(Math.sin(angle)*r-34)*s;
      oval(px,py,(5+rand()*10)*s,(5+rand()*10)*s,shadow);
      if(j%2)oval(px-s*2,py-s*9,6*s,6*s,night?'#354562':dusk?'#b6765e':'#889268');
    }
  }
  for(let i=0;i<66;i++)trees(20*i,545,rand()*.65+.39);
  rect(0,541,w,359,fade(546,733,'#c3ac71','#739876','#3e6a62'));
  path('M0 556 Q730 523 1200 606 L1200 900 H0V797 Q1670 535 0 561Z',fade(545,h,'#ebc297','#bd745f','#704455'));
  for(let i=0;i<6;i++){
    path('M0 '+(557+i)+' Q'+(1810-i*40)+' 533 '+(680-165*i)+' 900','#fff0c7bd',2.6);
  }
  for(let i=0;i<190;i++){
    const x=rand()*w;
    rect(x,550+rand()*312,rand()*27,rand()*1.4,'#fff2d74d');
  }
  for(let i=0;i<21;i++)rect(i*62,520,3,26,'#fff4d1');
  rect(0,518,w,5,'#fff3ce');rect(0,529,w,2,'#fff3ce');
  [50,510,1010].forEach((x,i)=>{
    rect(x,384,4,148,roof);
    for(let n=0;n<6;n++)rect(x-27+(n%3)*19,370+Math.floor(n/3)*12,17,10,dusk||night?'#fffde0':roof);
    if(night||dusk)shine(x,382,62,'#fff6b8a4');
  });
  trees(22,586,3.6);trees(1180,576,4.1);
  if(night)rect(0,538,w,362,'#20204495');
  else shine(350,414,390,'#ffde8b97');
  if(done && id===0) {
    rect(0,0,w,h,fade(0,h,'#ffa57c48','#ffe6a350','#f9b47312'));
    shine(192,452,250,'#fff7be8a');
    if(run===0 || run===1) {
      // The bench sits in the left third of the portrait-safe crop.
      ctx.save();
      ctx.translate(163,491);
      ctx.rotate(-.055);
      for(let i=0;i<3;i++) {
        const y=i*24;
        rect(-300,y,620,21,fade(y,y+21,'#c38659','#834934'));
        rect(-300,y,620,3,'#ffd791');
      }
      path('M-300 85H320L334 132H-310Z','#85472d');
      rect(-310,132,644,13,'#4e2f32');
      for(let x of [-51,239]) rect(x,144,17,99,'#47353c');
      if(run===0) {
        for(let x of [6,91]) {
          ctx.save();
          ctx.translate(x,98);
          oval(17,4,44,7,'#49243286');
          path('M-16 -115H16V-99L29 -84V-6Q0 6 -29 -6V-84L-16 -99Z',fade(-120,2,'#ecfbfa','#a6dfe4','#518eaa'));
          rect(-28,-70,56,38,'#fffbef');
          rect(-28,-65,56,6,'#c8544f');
          rect(-20,-129,40,14,'#285d8c');
          rect(-17,-129,34,3,'#81baca');
          rect(-22,-85,6,70,'#ffffff8f');
          ctx.restore();
        }
      } else {
        for(let n=0;n<4;n++) {
          ctx.save();
          ctx.translate(-29+n*47,82);
          ctx.rotate(n%2?.07:-.07);
          path('M-15 0H16V44L-6 69Q-23 82 -31 68Q-36 60 -26 52L-15 42Z',n<2?'#fff6dd':'#344262');
          rect(-15,8,31,5,n<2?'#ba4648':'#fff6dd');
          ctx.restore();
        }
      }
      ctx.restore();
    }
  }
  if(inside){
    rect(0,0,w,h,night?'#1f29443a':'#866b851f');
    for(const x of [12,304,596,888,1180]){
      rect(x,0,18,h,'#363e52');rect(x,0,3,h,'#ffe1b0');
      path('M'+(x+21)+' 60 l132 0 -132 325Z','#fff9f123');
    }
    rect(0,45,w,20,'#2e334a');rect(0,226,w,10,'#535069');
    rect(0,594,w,306,fade(593,900,'#65556a','#2f2e49'));
    rect(0,594,w,8,'#ffe1a4');rect(0,602,w,17,'#2d334d');
    if(id===17 && room===0) {
      rect(0,0,245,900,'#684539');
      for(let n=0;n<4;n++)rect(65*n,0,5,900,'#463142');
    }
    if(id<3){
      rect(5,305,416,254,'#23283d');rect(17,316,391,229,'#636487');
      path('M17 441 L408 381 V545 H17Z','#974e55');
      for(let i=0;i<5;i++)path('M17 '+(464+i*19)+' L408 '+(421+i*29),'#ede8cf',3);
      rect(28,525,365,3,'#fff7d8');oval(197,526,6,6,'#efd184');
    }
  }
}
