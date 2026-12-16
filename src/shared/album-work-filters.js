(function (root, factory) {
  const filters = factory();
  if (typeof module === 'object' && module.exports) module.exports = filters;
  else root.UmaAlbumWorkFilters = filters;
})(typeof window === 'undefined' ? globalThis : window, function () {
  return [
    { key:'s1', label:'动画 Season 1', workId:'anime-s1', titlePattern:'ANIMATION DERBY(?! Season [23])' },
    { key:'s2', label:'动画 Season 2', workId:'anime-s2', titlePattern:'ANIMATION DERBY Season 2' },
    { key:'s3', label:'动画 Season 3', workId:'anime-s3', titlePattern:'ANIMATION DERBY Season 3' },
    { key:'rttp', label:'ROAD TO THE TOP', workId:'anime-rttt', titlePattern:'ROAD TO THE TOP' },
    { key:'movie', label:'新時代の扉', workId:'anime-movie-beginning-new-era', titlePattern:'新時代の扉' },
    { key:'cinderella', label:'芦毛灰姑娘', workId:'anime-cinderella-gray', titlePattern:'シンデレラグレイ' },
    { key:'yon', label:'赛马娘四格', workId:'anime-umayon', titlePattern:'うまよん' },
    { key:'yuru', label:'摇曳马娘', workId:'anime-umayuru', titlePattern:'うまゆる' },
    { key:'pretty-gray', label:'摇曳马娘 Pretty Gray', workId:'anime-umayuru-prettygray' },
    { key:'fullgate', label:'摇曳马娘 Full Gate!', workId:'anime-umayuru-fullgate' },
    { key:'anniversary', label:'周年特别动画', workId:'anime-1st-anniversary' },
    { key:'game', label:'游戏' },
    { key:'independent', label:'其他作品' },
  ];
});
