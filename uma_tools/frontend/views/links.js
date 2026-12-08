export const bindings = [];

const links = [
  ["https://seat.genchi.top/zh/","/uma_tools/img/seatview_logo.png","SeatView","日本会场座位视野实拍"],
  ["https://genchi.top/","/uma_tools/img/genchi_favicon.svg","genchi.top","日本 Live 远征攻略导航"],
  ["https://genchi.news/zh-Hans","/uma_tools/img/genchi_mascot.webp","genchi.news","日本活动、演出与售票资讯"],
  ["https://uma.0xcjy.top/","/uma_tools/img/umavoice_logo.svg","UMA Voice Archive","赛马娘角色语音与台词检索"],
  ["https://mapumap.top/","/uma_tools/img/mapumap_logo.svg","MapuMap","赛马娘与现实赛马的血统关系图谱"],
  ["https://girlsbands.com/","/uma_tools/img/girlsbands_logo.png","girlsbands.com","少女乐队资讯站，涵盖 BanG Dream! 和 GIRLS BAND CRY 等作品"],
  ["https://hikawayo.site/","/uma_tools/img/hikawayo_logo.svg","氷川よ","BanG Dream! 资料站：音乐档案、卡面图鉴、角色声优 Wiki 等"],
];

export const template = '<div class="links-list">' + links.map(([url, logo, name, description]) => `
  <a class="link-card" href="${url}" target="_blank" rel="noopener noreferrer">
    <img class="link-logo" src="${logo}" alt="" loading="lazy" decoding="async">
    <div class="link-card-copy"><h2>${name}</h2><p>${description}</p></div>
    <svg class="link-card-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>
  </a>`).join('') + '</div>';
