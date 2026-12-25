// One shared set of enamel, porcelain and glass finishes for the whole counter.
const finishes = {
  cream:['#fffef7','#ffedc4','#eeb982'], glaze:['#ffab38','#f67417','#bd3923'],
  custard:['#fff9a2','#ffcd48','#ff9532'], porcelain:['#fff','#fff8e4','#bcc6c7'],
  mint:['#94e1be','#4ba994','#256468'], cherry:['#ff9471','#ef4434','#ad1e2b'],
  pot:['#ff9862','#ed4936','#982536'], jade:['#85dece','#3ba6a0','#215965'],
  lid:['#fffdf4','#f8e9c7','#d49764'], bronze:['#ffe183','#c4833e','#904422'],
  steel:['#777675','#443846','#282532'], iron:['#4c4853','#352f39','#1e1b24'],
  glass:['#71c8e7','#fff2b0','#ffd19c'], oak:['#ffcd78','#df8744','#b25230'],
  wood:['#b35a37','#89412e','#613127'], teal:['#49938a','#276c69','#214953'],
};
export const paints = `<svg aria-hidden="true" width="0" height="0" style="position:absolute">
  <defs>${Object.entries(finishes).map(([id,colors]) => `<linearGradient id="dn-${id}" x2="0.15" y2="1">
    ${colors.map((c,i)=>`<stop offset="${i/2}" stop-color="${c}"/>`).join('')}</linearGradient>`).join('')}</defs></svg>`;

const plate = `<ellipse cx="32" cy="46" rx="29.5" ry="12" fill="url(#dn-porcelain)"/>
  <ellipse cx="32" cy="44" rx="29" ry="11" fill="#fffdf5" stroke="#c8aa96" stroke-width="1"/>
  <ellipse cx="32" cy="44" rx="26" ry="9" fill="#f8e6c6" stroke="#e9ae52" stroke-width="1.3"/>`;
const mint = `<path d="M27 18Q12 19 14 9Q26 7 27 18Q25 6 34 6Q39 14 27 18" fill="#80bf46" stroke="#447342" stroke-width="1.2"/>
  <path d="M27 18l-9-6m9 6 5-9" fill="none" stroke="#f0ff9d" stroke-width="1"/>`;
const grains = (arcs,colors) => arcs.map(([x,y,n],r) => Array.from({length:n},(_,i)=>{
  const v = (r*13+i*7+i*r)%17;
  return `<path d="M${x+i*5} ${y+v%3}l2 ${v%4-2}" stroke="${colors[v%colors.length]}" stroke-width="${v%2+1.6}"/>`;
}).join('')).join('');
const food = {
  pudding: `${plate}
    <ellipse cx="32" cy="44" rx="23" ry="7.5" fill="#bd562b" stroke="none"/>
    <path d="M17 21Q32 13 47 21L52 42C51 51 13 51 12 42Z" fill="url(#dn-custard)"/>
    <path d="M44 26L48 43L40 46L42 27M14 40Q21 48 50 42Q33 52 14 43" fill="#ef8b24" stroke="none"/>
    <path d="M21 30l-2 8" stroke="#fffccc" stroke-width="4"/>
    <path d="M17 21L16 27Q19 27 19 30C20 33 23 32 23 29S30 30 34 29C39 27 35 36 40 35S41 26 48 27L47 21" fill="#bf4216" stroke="none"/>
    <ellipse cx="32" cy="21" rx="15" ry="5.5" fill="url(#dn-glaze)"/>
    <path d="M21 21q3-2 7-2m10 4 5-1" stroke="#ffde87" fill="none"/>
    ${mint}<path d="M24 18Q23 15 26 15Q26 11 31 12Q38 14 38 17Q45 23 30 22Q18 22 24 18" fill="#fff" stroke="#c47e45" stroke-width="1"/>
    <circle cx="35" cy="13" r="6.3" fill="url(#dn-cherry)"/>
    <path d="M35 10Q35 4 42 2" fill="none"/><path d="M32 12l1-1" stroke="white"/>`,
  soup: `${plate}
    <path d="M13 28Q-2 23 4 35Q7 41 18 40M51 28Q66 23 60 35Q57 41 46 40" stroke-width="5" stroke="#813823" fill="none"/>
    <path d="M13 28Q-2 23 4 35Q7 41 18 40M51 28Q66 23 60 35Q57 41 46 40" stroke-width="2.5" stroke="#ffad53" fill="none"/>
    <path d="M9 26Q11 51 32 50T55 26" fill="url(#dn-cherry)"/>
    <path d="M12 33Q32 43 52 33M17 39L20 42" stroke="#ffdda4" fill="none"/>
    <ellipse cx="32" cy="26" rx="23" ry="10" fill="#fff6de"/>
    <ellipse cx="32" cy="27" rx="20" ry="7.5" fill="#f4ab39" stroke="#c66629"/>
    <path d="M16 28Q20 22 38 24T34 32Q21 33 23 28T35 27" fill="none" stroke="#fff4a0"/>
    <path d="M22 27l-2-4Q14 25 16 21Q20 15 25 18Q30 21 24 22L26 26ZM35 28l3-3Q34 21 39 21Q45 21 46 26Q46 30 41 27L39 30Z" fill="#fff0b6" stroke="#995024" stroke-width="1.4"/>
    <path d="M28 30l3-1m-1-4 2 1m-3-5 3 1m12 8h2" stroke="#498942" stroke-width="3"/>
    <path d="M24 14q-4-3-1-7m10 7q-5-6 0-12m8 14q-2-3 1-6" fill="none" stroke="#bd6434"/>`,
  fried: `${plate}
    <path d="M11 42Q6 37 12 34Q10 29 15 27Q14 22 21 21Q24 17 29 18Q35 15 40 19Q47 18 48 25Q54 26 53 32Q59 36 54 40C52 51 12 51 11 42Z" fill="url(#dn-custard)"/>
    ${grains([[23,21,4],[18,25,6],[15,29,8],[13,33,8],[12,37,9],[16,41,7]],['#fff89b','#f47220','#508736','#fff7cb','#de7030','#ffea5e'])}
    <path d="M24 18Q17 10 28 9Q44 10 44 18Q43 23 36 23Q22 23 24 18" fill="#f75330"/>
    <path d="M24 18Q29 17 29 11M32 20Q37 18 36 13M40 21L42 17" fill="none" stroke="#ffcf90"/>
    <g transform="translate(43 1) scale(-.75 .75)">${mint}</g>`,
  rice: `<path d="M7 50Q1 46 8 35L24 12Q31 3 41 11L57 34Q65 49 53 53Q32 57 7 50Z" fill="url(#dn-cream)"/>
    <path d="M7 41L24 14Q30 5 36 15L51 40Q54 49 41 49H15Q5 49 7 41" fill="#fffefa" stroke="none"/>
    ${grains([[29,14,1],[24,19,3],[21,23,4],[16,28,6],[13,34,7],[11,39,8]],['#ddc69c','#fff3c0','#eedbb7','#f8dfb5'])}
    <path d="M21 32H41L43 54L20 53Z" fill="url(#dn-steel)" stroke="#312d2f"/>
    <path d="M23 36h5m-4 4h6m-6 4h2m9 4h3m-3-12h2" stroke="#5e7664"/>
    <path d="M43 49Q50 39 59 42Q60 55 43 49Q48 58 35 58Z" fill="#84b84a" stroke="#497239"/>
    <circle cx="47" cy="51" r="5.7" fill="url(#dn-cherry)"/><path d="M45 50h1" stroke="white"/>`,
  tea: `${plate}
    <path d="M46 24Q65 19 58 33T43 39" fill="none" stroke-width="6"/>
    <path d="M46 24Q65 19 58 33T43 39" fill="none" stroke="#ffefba" stroke-width="3"/>
    <path d="M10 24Q10 47 30 47T50 24" fill="url(#dn-porcelain)"/>
    <path d="M13 35Q30 42 47 35" fill="none" stroke="#29888a" stroke-width="4"/>
    <path d="M12 31Q30 38 48 31" fill="none" stroke="#de993d"/>
    <ellipse cx="30" cy="24" rx="20" ry="7" fill="#fff9ed"/>
    <ellipse cx="30" cy="25" rx="17" ry="5" fill="url(#dn-glaze)" stroke="#ad4a25"/>
    <path d="M19 24q7-3 14-2" fill="none" stroke="#fff7c0"/>
    <path d="M25 13q-4-4 0-8m10 7q-4-3 0-7" fill="none" stroke="#99533f"/>
    <g transform="translate(28 6) scale(.65)">${mint}</g>`,
  curry: `<ellipse cx="32" cy="36" rx="30" ry="20" fill="url(#dn-porcelain)"/>
    <ellipse cx="32" cy="35" rx="27" ry="17" fill="#fff6d8" stroke="#409188"/>
    <ellipse cx="32" cy="36" rx="24" ry="14" fill="#b95323" stroke="#933824"/>
    <path d="M11 41Q5 32 12 26Q12 20 19 20Q21 15 27 17Q33 16 35 23L32 29L31 37L23 39L18 43Z" fill="#fffef2"/>
    ${grains([[17,23,3],[13,28,4],[12,33,4],[14,37,2]],['#ddc69c','#fcdfa6','#fce7ce'])}
    <path d="M40 28l5-1 3 6-6 2Zm-9 10 5 1-1 6-6-1Z" fill="#ffb544" stroke="#e7822a"/>
    <path d="M42 42l6-3m-12-7 1-1M23 20l3 1m-8 2h2" stroke="#659336" stroke-width="3"/>
    <path d="M48 38l3 1m-14-1 2-2m-18 7 4 1" stroke="#ff8940" stroke-width="3"/>`,
  toast: `<path d="M10 30q-8-7-2-15 4-6 13-5 11-6 22 0 9-1 13 5 6 8-2 15v21q0 5-5 5H15q-5 0-5-5Z" fill="#d68139"/>
    <path d="M15 27q-7-5-1-10l8-2q9-5 20 0l8 2q6 5-1 10v23H15Z" fill="url(#dn-custard)"/>
    <path d="M21 23L43 45M21 35L31 45M33 23L43 33M21 45L43 23M21 33L31 23M33 45L43 35" fill="none" stroke="#e79140" stroke-width="3"/>
    <path d="M23 30l14-4 6 12-15 4Z" fill="#fff3a4"/>`,
};

const marks = {
  star: 'M12 2.5 15 9l7 .8-5.1 4.8 1.4 7-6.3-3.5-6.3 3.5 1.4-7L2 9.8 9 9Z',
  back: 'm8 4-6 6 6 6M3 10h11a7 7 0 0 1 7 7v2',
  wait: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 2',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  expand: 'm6 9 6 6 6-6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 16v-4m0-4h.01',
  check: 'm4 12 5 5 11-11',
  close: 'M5 5l14 14M5 19 19 5',
  busy: 'M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Zm-3 2h3m16 0h3M7 6Q4 4 7 2m5 4q-3-2 0-4m5 4q-3-2 0-4',
  share: 'M8 13 3 9l5-4v3c8 0 12 4 13 11-3-4-8-6-13-6v3',
  forward: 'M4 12h16m-7-7 7 7-7 7',
};

export function icon(id) {
  const glyph = marks[id];
  return `<svg aria-hidden="true" class="dn-icon dn-${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="${glyph}"/></svg>`;
}

export function dish(id) {
  if (id === 'rest') return icon('check');
  if (id === 'wait' || id === 'busy') return icon(id);
  return `<svg aria-hidden="true" class="dn-dish" viewBox="0 0 64 64" stroke="#77361e" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round">${food[id]}</svg>`;
}

const lamp = `<path d="M0 0V62" stroke="#6b3c2c" stroke-width="4"/>
  <circle cy="85" r="30" fill="#fffacf" opacity=".38"/>
  <circle cy="83" r="15" fill="#fffce1"/>
  <path d="M-6 65V57H6V65Q22 70 26 85H-26Q-22 70-6 65" fill="url(#dn-teal)" stroke="#693528" stroke-width="3"/>
  <path d="M-26 85H26M-6 63H6" stroke="#ffb652" stroke-width="4"/>`;

export const cafe = `<svg aria-hidden="true" class="dn-cafe" viewBox="0 0 720 300" preserveAspectRatio="none">
  <g class="dn-view"><path fill="url(#dn-glass)" d="M0 0H720V300H0Z"/>
  <path fill="#fffbed" d="M0 97Q15 76 41 77T94 88Q123 39 167 72Q184 60 215 96Q268 90 318 100H0M390 120Q412 94 442 100Q476 40 510 87Q560 70 578 107Q605 90 650 120"/>
  <path d="M0 186Q60 92 126 153Q220 88 296 167Q388 86 483 159Q601 91 720 172V300H0" fill="#b3d69d"/>
  ${Array.from({length:12},(_,i)=>`<g transform="translate(${i*62-10} ${158+(i*19%48)})">
    <path d="M0 0H68V138H0" fill="#ffeabb"/><path d="M-7 1L9 -20H58L70 1Z" fill="#d97a4e"/>
    <path d="M10 12h9v14h-9m18-14h9v14h-9m18-14h9v14h-9" fill="#91c2b0"/></g>`).join('')}
  ${Array.from({length:28},(_,i)=>`<circle cx="${i*27}" cy="${226+i*13%35}" r="${34+i*21%33}" fill="${['#cde079','#98c371','#7eac68'][i%3]}"/>`).join('')}
  <path d="M0 0H720V300H0Z" fill="#ffe593" opacity=".14"/></g>
  ${[0,240,480].map(x=>`<g transform="translate(${x})">
    <path d="M0 151L183 45H217L0 175M0 190L240 54V64L0 203" fill="white" opacity=".36"/>
    <path d="M0 124H240" stroke="#bc6b38" stroke-width="9"/>
    <path d="M0 300V0H240V300H234V132C234 2 6 2 6 132V300Z" fill="url(#dn-wood)" stroke="#834125" stroke-width="4"/>
    <path d="M9 300V132C9 7 231 7 231 132V300" fill="none" stroke="#e99447" stroke-width="5"/></g>`).join('')}
  ${[24,240,480,696].map(x=>`<g transform="translate(${x})">${lamp}</g>`).join('')}
  ${Array.from({length:15},(_,i)=>`<g transform="translate(${i*48})">
    <path d="M0 0H49V30C49 56 0 56 0 30Z" fill="#863527" opacity=".38"/>
    <path d="M0 0H49V24C49 47 0 47 0 24Z" fill="url(#dn-${i%2?'cream':'cherry'})"/>
    <path d="M4 25Q24 46 45 25" stroke="#ffe7ad" stroke-width="2" fill="none"/></g>`).join('')}
</svg>`;

export function pan(i) {
  const tone = i ? 'jade' : 'pot';
  return `<svg aria-hidden="true" class="dn-pan" viewBox="0 0 172 144" stroke="#502b26" stroke-width="3" stroke-linejoin="round">
  <ellipse cx="86" cy="125" rx="84" ry="16" fill="#3a1718" opacity=".35" stroke="none"/>
  <rect x="4" y="95" width="164" height="39" rx="10" fill="url(#dn-teal)"/>
  <rect x="4" y="77" width="164" height="35" rx="11" fill="url(#dn-steel)"/>
  <ellipse cx="86" cy="94" rx="65" ry="13" fill="#1d1a22"/>
  <path d="M14 99H30V92M158 99H142V92M86 97V110" fill="none" stroke="#aca092" stroke-width="6"/>
  <path class="dn-fire" d="M35 84Q39 110 54 95Q60 110 70 96Q83 114 95 97Q108 110 119 95Q131 106 136 84" fill="#fff8ac" stroke="#ff9124" stroke-width="5"/>
  <circle cx="86" cy="123" r="12" fill="url(#dn-bronze)"/><circle cx="86" cy="122" r="8" fill="url(#dn-steel)" stroke-width="1"/>
  <path d="M86 116V122M20 120H43M20 126H43M129 120H152M129 126H152" stroke="#f4db92" stroke-linecap="round"/>
  <path d="M38 49H16C-2 49 3 70 38 67M134 49H156C174 49 169 70 134 67" fill="url(#dn-steel)"/>
  <path d="M27 43H145L140 77Q138 98 86 98T32 77Z" fill="url(#dn-${tone})"/>
  <path d="M42 54L45 74Q46 80 53 82" fill="none" stroke="#fff0b9" opacity=".72" stroke-linecap="round" stroke-width="6"/>
  <path d="M122 49L117 78Q114 87 88 93Q136 92 136 72L139 49" fill="#492126" stroke="none" opacity=".25"/>
  <ellipse cx="86" cy="43" rx="60" ry="12" fill="url(#dn-iron)" stroke="#f5bd75" stroke-width="4"/>
  <g class="dn-lid"><path d="M78 26V18C64 7 108 7 94 18V26" fill="url(#dn-steel)"/>
    <path d="M24 40C35 14 137 14 148 40C141 56 31 56 24 40Z" fill="url(#dn-${tone})"/>
    <path d="M41 37Q51 30 65 30M32 42Q75 54 141 43" stroke="#ffebbc" stroke-width="4" stroke-linecap="round" fill="none"/>
  </g></svg>`;
}

export const pantry = `<svg class="dn-tools" viewBox="0 0 95 126" aria-hidden="true" stroke="#723b29" stroke-width="3">
  <g stroke="#3c683f" stroke-width="2.5" stroke-linejoin="round">
    <path d="M48 65Q12 68 4 30Q31 30 48 65Q27 26 42 4Q69 20 48 65Q58 22 82 19Q86 54 48 65" fill="#78af41"/>
    <path d="M47 64Q38 38 20 43Q21 67 47 64Q66 32 91 45Q75 69 47 64Z" fill="#aace42"/>
    <path d="M48 64L44 21M48 64L70 33" fill="none"/>
  </g>
  <path d="M22 62H78L72 102Q50 112 28 102Z" fill="url(#dn-pot)"/>
  <rect x="16" y="59" width="66" height="15" rx="5" fill="url(#dn-oak)"/>
  ${[0,34].map((x,i)=>`<g transform="translate(${x} ${i?4:0})"><rect x="5" y="80" width="29" height="38" rx="9" fill="url(#dn-${i?'cream':'wood'})"/>
    <rect x="7" y="73" width="25" height="13" rx="5" fill="url(#dn-bronze)"/>
    <path d="M10 94V106" stroke="#fffce0" stroke-linecap="round"/>
    <path d="M14 78H16M22 78H24"/></g>`).join('')}
</svg>`;

export const utensils = `<svg class="dn-tools" viewBox="0 0 95 126" aria-hidden="true" stroke="#723b29" stroke-width="3">
  <path d="M30 85L14 31M50 90L70 16M38 84L42 8" stroke-width="7" stroke-linecap="round"/>
  <ellipse cx="14" cy="28" rx="11" ry="19" fill="url(#dn-oak)" transform="rotate(-14 14 28)"/>
  <g transform="rotate(17 67 28)"><rect x="55" y="8" rx="5" width="24" height="34" fill="url(#dn-steel)"/>
  <path d="M61 14V29M67 14V29M73 14V29" stroke="#f6dfbf" stroke-linecap="round"/></g>
  <path d="M13 65H70L66 112Q42 122 17 112Z" fill="url(#dn-cream)"/>
  <path d="M14 73H69M16 102H67" stroke="#d64d38" stroke-width="6"/>
  <path d="M58 97L64 90V75H80V90L86 97V117Q72 122 58 117Z" fill="url(#dn-cherry)"/>
  <rect x="62" y="71" width="20" height="9" rx="3" fill="url(#dn-bronze)"/>
  <path d="M60 100H84V111H60" fill="#fff6cd" stroke="none"/>
</svg>`;
