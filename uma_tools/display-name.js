'use strict';

const { nicknamePattern } = require('./frontend/nickname.js');

// Keep display spelling separate from the key used for ownership.
function nameKey(name) {
  return (name || '').normalize('NFKC').toLowerCase();
}

const reserved = /^(?:游客|管理員?|管理员|系统|系統|官方|客服|站长|站長|admin|administrator|system|moderator|官方客服|托雷纳听音挑战)\d*$/iu;
const prohibited = /(?:傻[逼比屄]|[操艹草肏][你妳尼][妈嗎馬马媽]|[你尼]妈死|[狗煞]逼|去死吧|强奸|強奸|约炮|援交|嫖娼|裸聊|买春|卖淫|賣淫|色情|操逼|黄片|黄网|成人片|博彩|赌场|賭場|代刷|加微信|代开票|买粉|纳粹万岁|納粹萬歲|恐怖组织|恐怖組織|煽动暴乱|颠覆政权|分裂国家|fuck|shithead|bitch|nigger|nazi88|cao[nm]ima|shabi)/iu;

// Fold lookalikes for moderation only. Preserve spelling and the account ownership key.
function screeningForm(key) {
  const similar = { 'а':'a', 'е':'e', 'і':'i', 'о':'o', 'с':'c', 'х':'x', 'у':'y', 'ѕ':'s',
    'α':'a', 'ο':'o', 'κ':'k', 'μ':'m', 'τ':'t', 'ι':'i', 'υ':'u' };
  return key.normalize('NFD').replace(/\p{M}/gu, '').replace(/[аеіосхуѕαοκμτιυ]/gu, ch => similar[ch] || ch);
}

function validName(value) {
  if (typeof value !== 'string' || !nicknamePattern.test(value)) return false;
  const key = nameKey(value);
  if (!nicknamePattern.test(key) || reserved.test(key) || prohibited.test(key)) return false;
  const folded = screeningForm(key);
  const letters = folded.replace(/\p{N}/gu, '');
  const digits = folded.replace(/[013457]/g, d => ({0:'o',1:'i',3:'e',4:'a',5:'s',7:'t'})[d]);
  return ![folded, letters, digits, letters.replace(/(.)\1+/gu, '$1')]
    .some(form => reserved.test(form) || prohibited.test(form));
}

module.exports = { nameKey, validName };
