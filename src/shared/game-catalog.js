// The cover and its controls are part of the same first render in Vue and the WebView.
const record = `
  <defs>
    <linearGradient id="vinyl" x1="0" y1=".25" x2="1" y2=".75">
      <stop stop-color="#0c2136"/><stop offset=".21" stop-color="#16405a"/>
      <stop offset=".36" stop-color="#276178"/><stop offset=".49" stop-color="#0a263d"/>
      <stop offset=".7" stop-color="#0a1d32"/><stop offset=".86" stop-color="#153b51"/>
      <stop offset="1" stop-color="#0a1b2d"/>
    </linearGradient>
    <linearGradient id="brass" x1="0" y1="0" x2=".8" y2="1">
      <stop stop-color="#fff2c9"/><stop offset=".43" stop-color="#dda656"/>
      <stop offset=".72" stop-color="#ffe2a0"/><stop offset="1" stop-color="#c18b47"/>
    </linearGradient>
    <linearGradient id="staff">
      <stop stop-color="#7bcee1" stop-opacity="0"/><stop offset=".3" stop-color="#7bcee1"/>
      <stop offset=".78" stop-color="#7bcee1"/><stop offset="1" stop-color="#7bcee1" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <g stroke="#7bcee1" stroke-width=".65">
    ${[0,1,2,3,4].map(i => `<path stroke="url(#staff)" opacity=".5" d="M-180 ${315+i*6}C-8 ${321+i*6} 32 ${150+i*8} 165 ${175+i*8}S303 ${320+i*7} 497 ${175+i*8}"/>`).join('')}
    <circle r="174" cx="180" cy="180" opacity=".26"/>
    <circle r="164" cx="180" cy="180" opacity=".55" stroke-dasharray="1 4"/>
  </g>
  <g stroke="url(#brass)">
    <path d="M6 180a174 174 0 0 1 104-159M350 217a174 174 0 0 1-144 135"/>
    <path d="M26 80q3 13 12 13-9 0-12 13-2-13-12-13 10 0 12-13ZM323 264q2 10 10 10-8 0-10 10-2-10-10-10 8 0 10-10Z" fill="#ffe3a3"/>
  </g>
  <g transform="translate(180 180)">
    <circle r="151" fill="#041929" stroke="#679fa9" stroke-width="1.5"/>
    <circle r="145" fill="url(#vinyl)"/>
    <path d="M0 0-130-64A145 145 0 0 1-83-119ZM0 0 130 64A145 145 0 0 1 83 119Z" fill="#70d5dd" opacity=".14"/>
    <path d="M0 0 73-125A145 145 0 0 1 106-99ZM0 0-73 125A145 145 0 0 1-106 99Z" fill="#56a9b4" opacity=".1"/>
    <g stroke="#8fe1e0" stroke-width=".65">
      ${Array.from({length:21}, (_,i) => `<circle r="${69+i*3.7}" opacity="${i%5 ? '.21' : '.55'}"/>`).join('')}
    </g>
    <circle r="145" stroke="#8fcbd4" stroke-width=".9" stroke-dasharray="97 144 164 136 95 200"/>
    <circle r="64" stroke="url(#brass)" stroke-width="1.6" fill="#0a2637"/>
    <circle r="56" fill="#116060" stroke="#67d4c4"/>
    <circle r="49" stroke="#98dfd3" stroke-dasharray="1 4" stroke-width="3"/>
    <path stroke="#ffe3a4" stroke-linecap="round" stroke-width="4.5"
      d="M-35-3v6m7-10v14m7-22v30m7-24v18m7-30v42M0-28v56M7-15v30m7-23v16m7-21v26m7-19v12m7-8v4"/>
  </g>
  <g stroke="#0b2430" stroke-width="2.5" fill="url(#brass)">
    <circle cx="307" cy="60" r="19"/><circle cx="307" cy="60" r="13" fill="#14364a"/>
    <path d="M303 58h9v125l-19 37-9-4 19-35Z"/>
    <circle cx="307" cy="60" r="6"/>
    <path d="m282 207 15 8-14 28-15-8Z"/><path d="m274 235 5 3-4 8-5-3Z"/>
  </g>
  <path class="record-note" fill="#f5d595" d="M-21 217v-32l25-9v31c0 9-15 11-15 3 0-5 6-8 11-7v-18l-17 6v22c0 10-15 12-15 4 0-5 6-8 11-7Z"/>
  <path fill="#f5d595" d="M75 325l3-8 3 8 8 3-8 3-3 8-3-8-8-3Z"/>
`;

export const games = [
  {
    id: 'battle', name: '托雷纳听音挑战', path: '/zh-Hans/music/battle',
    emblem: record,
    description: '听旋律，辨声线', tabs: ['multi','rank','achievements'],
  },
];

const multiplayer = ['联机对战','M2 21v-1a7 7 0 0 1 14 0v1M16 4a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v1M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0'];
export const shortcuts = {
  multi: multiplayer, room: multiplayer,
  rank: ['排行榜','M3 21V10h6v11m0 0V4h6v17m0 0v-7h6v7M2 21h20'],
  achievements: ['荣誉展台','M19 9a7 7 0 1 1-14 0 7 7 0 1 1 14 0M7 14l-2 8 7-3 7 3-2-8M9 9l2 2 4-4'],
  album: ['角色图鉴','M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15M5.5 9h3m7 0h3'],
};

export const renderGames = (entries, labels) => entries.map(game => `
  <article class="arcade-game" data-game="${game.id}">
    <a class="game" href="${game.path}" aria-label="进入${game.name}">
      <div class="arcade-title">
        <h2>${game.name.slice(0,3)}<span>${game.name.slice(3)}</span></h2>
        <p>${game.description}</p>
      </div>
      <svg class="arcade-emblem" viewBox="0 0 360 360" fill="none" aria-hidden="true">${game.emblem}</svg>
      <strong class="arcade-play">${game.action || '进入游戏'}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h17m-7-7 7 7-7 7"/></svg>
      </strong>
    </a>
    <nav aria-label="${game.name}快捷入口">${(game.modes || game.tabs).map(tab => {
      const [label,path] = labels[tab];
      return `<a href="${game.path}?${game.modes?'mode':'tab'}=${tab}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>${game.labels?.[tab] || label}</a>`;
    }).join('')}</nav>
  </article>
`).join('');
export const gameShelf = renderGames(games, shortcuts);
