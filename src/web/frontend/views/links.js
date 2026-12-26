export const bindings = [];

const links = [
  ["https://seat.genchi.top/zh/","/media/interface/logos/seatview-logo.png","SeatView","日本会场座位视野实拍"],
  ["https://genchi.top/","/media/interface/icons/genchi-favicon.svg","genchi.top","日本 Live 远征攻略导航"],
  ["https://pianissimo-uma.pages.dev/","/media/interface/logos/pianissimo-logo.svg","Pianissimo","赛马娘赛道与育成研究台：Tier 总榜与编成规划"],
  ["https://uma.0xcjy.top/","/media/interface/logos/umavoice-logo.svg","UMA Voice Archive","赛马娘角色语音与台词检索"],
  ["https://mapumap.top/","/media/interface/logos/mapumap-logo.svg","MapuMap","赛马娘与现实赛马的血统关系图谱"],
  ["https://girlsbands.com/","/media/interface/logos/girlsbands-logo.png","girlsbands.com","少女乐队资讯站，涵盖 BanG Dream! 和 GIRLS BAND CRY 等作品"],
  ["https://genchi.news/zh-Hans","/media/interface/backgrounds/genchi-mascot.webp","genchi.news","日本活动、演出与售票资讯"],
  ["https://hikawayo.site/","/media/interface/logos/hikawayo-logo.svg","氷川よ","BanG Dream! 资料站：音乐档案、卡面图鉴、角色声优 Wiki 等"],
];

export const template = '<div class="links-list">' + links.map(([url, logo, name, description]) => `
  <a class="link-card" href="${url}" target="_blank" rel="noopener noreferrer">
    <img class="link-logo" src="${logo}" alt="" loading="lazy" decoding="async">
    <div class="link-card-copy"><h2>${name}</h2><p>${description}</p></div>
    <svg class="link-card-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>
  </a>`).join('') + '</div>';
