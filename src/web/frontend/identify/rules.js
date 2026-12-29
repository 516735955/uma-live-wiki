export const kinds = {
  colors:'极简色块', ears:'看耳朵', ornament:'看耳饰', tail:'看尾巴', eyes:'看眼睛',
  hair:'看刘海', shoes:'看鞋子', silhouette:'看剪影', quote:'匿名台词', profile:'角色档案',
  history:'史实推理', match:'三封留言', reverse:'她的那句话',
};
export const groups = [
  { label:'造型', types:['silhouette','colors','shoes','tail'] },
  { label:'细节', types:['eyes','hair','ears','ornament'] },
  { label:'资料', types:['profile','history'] },
  { label:'台词', types:['quote','match','reverse'] },
];
export const visual = groups.slice(0,2).flatMap(group => group.types);
