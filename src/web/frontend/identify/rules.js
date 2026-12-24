export const kinds = {
  colors:'极简色块', ears:'看耳朵', ornament:'看耳饰', tail:'看尾巴', eyes:'看眼睛',
  hair:'看刘海', shoes:'看鞋子', silhouette:'看剪影', quote:'匿名台词', profile:'角色档案',
  history:'史实推理', match:'留言配对', reverse:'她的那句话',
};
export const visual = Object.keys(kinds).slice(0,8);
export const casual = ['match','reverse'];
export const roomAnswerMs = 10000;
export const duration = type => ({profile:12,quote:18,history:20,match:60,reverse:45}[type] || 8) * 1000;
export const stage = ms => Math.max(0,Math.min(4,Math.floor(ms / 4000)));
export function points(type, ms) {
  const time = Math.max(0, Math.min(duration(type), ms));
  if (type !== 'history') return 1000 - Math.floor(700 * (time / duration(type)) ** 2);
  const top = [1000,870,730,580,420,300];
  const i = stage(time);
  return top[i] - Math.floor((top[i] - top[i+1] - 1) * (time - i * 4000) / 4000);
}
