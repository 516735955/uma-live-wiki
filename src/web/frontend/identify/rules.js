export const kinds = {
  colors:'极简色块', ears:'看耳朵', ornament:'看耳饰', tail:'看尾巴', eyes:'看眼睛',
  hair:'看刘海', shoes:'看鞋子', silhouette:'看剪影', quote:'匿名台词', profile:'角色档案',
  history:'史实推理', match:'三封留言', reverse:'她的那句话',
};
export const visual = Object.keys(kinds).slice(0,8);
export const groups = [
  { label:'造型', types:['silhouette', 'colors', 'shoes', 'tail'] },
  { label:'细节', types:['ears', 'ornament', 'eyes', 'hair'] },
  { label:'资料', types:['profile', 'history'] },
  { label:'台词', types:['quote', 'match', 'reverse'] },
];

const typeName = type => String(type).replace(/^identify-/, '');

export function timeLimitsFor(type, isRoom = false) {
  const name = typeName(type);
  if (visual.includes(name)) return isRoom ? [10, 5] : [10, 5, 2, 0];
  if (name === 'profile' || name === 'quote') return isRoom ? [15, 10, 5] : [15, 10, 5, 0];
  if (name === 'history') return isRoom ? [20, 10] : [20, 10, 0];
  if (name === 'match' || name === 'reverse') return isRoom ? [30, 20, 10] : [30, 20, 10, 0];
  return [];
}

export function defaultTimeLimitFor(type, isRoom = false) {
  return timeLimitsFor(type, isRoom).includes(20) ? 20 : 10;
}
