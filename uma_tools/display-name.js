'use strict';

const { nicknamePattern } = require('./frontend/nickname.js');

// Keep display spelling separate from the key used for ownership.
function nameKey(name) {
  return (name || '').normalize('NFKC').toLowerCase();
}

const reserved = /^(?:游客|管理員?|管理员|系统|系統|官方|客服|站长|站長|admin|administrator|system|moderator|官方客服|托雷纳听音挑战)\d*$/iu;
const prohibited = /(?:傻[逼比屄]|[操艹草肏][你妳尼][妈嗎馬马媽]|[你尼]妈死|[狗煞]逼|去死吧|强奸|強奸|约炮|援交|嫖娼|裸聊|买春|卖淫|賣淫|色情|操逼|黄片|黄网|成人片|博彩|赌场|賭場|代刷|加微信|代开票|买粉|纳粹万岁|納粹萬歲|恐怖组织|恐怖組織|煽动暴乱|颠覆政权|分裂国家|fuck|shithead|bitch|nigger|nazi88|cao[nm]ima|shabi)/iu;

function validName(value) {
  if (typeof value !== 'string' || !nicknamePattern.test(value)) return false;
  const key = nameKey(value);
  return nicknamePattern.test(key) && !reserved.test(key) &&
    !prohibited.test(key.replace(/\p{N}/gu, '')) && !prohibited.test(key);
}

module.exports = { nameKey, validName };
