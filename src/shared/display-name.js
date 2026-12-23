'use strict';

const { nicknamePattern } = require('../web/frontend/nickname.js');

// Keep display spelling separate from the key used for ownership.
function nameKey(name) {
  return (name || '').normalize('NFKC').toLowerCase();
}

const reserved = /^(?:游客|管理員?|管理员|系统|系統|官方|客服|站长|站長|admin|administrator|system|moderator|官方客服|托雷纳听音挑战)\d*$/iu;
// Keep short literal terms separate from phrases safe to compare phonetically.
const { pinyin } = require('pinyin-pro');
const abuse = '傻逼 傻比 傻屄 狗逼 煞逼 去死吧 强奸 強姦 强姦 強奸 约炮 約炮 援交 嫖娼 裸聊 买春 買春 卖淫 賣淫 色情 操逼 黄片 黃片 黄网 黃網 成人片';
const fraud = '博彩 赌场 賭場 代刷 加微信 加微商 代开票 代開票 买粉 買粉 刷单返利 现金网 代充返利 贷款套现';
const incitement = '纳粹万岁 納粹萬歲 恐怖组织 恐怖組織 煽动暴乱 煽動暴亂 颠覆政权 顛覆政權 分裂国家 分裂國家 煽动仇恨 种族灭绝 種族滅絕';
const insults = '操你妈 草你妈 艹你妈 肏你妈 你妈死 尼妈死';
const latin = 'fuck shithead bitch nigger nazi88 caonima caomima shabi';
const foldSound = text => pinyin(text, { toneType: 'none', separator: '', nonZh: 'consecutive' }).toLowerCase();

function matcher(words) {
  const root = new Map();
  for (const word of words) {
    let node = root;
    for (const c of word) {
      if (!node.has(c)) node.set(c, new Map());
      node = node.get(c);
    }
    node.set('', true);
  }
  return value => {
    const chars = Array.from(value);
    for (let i = 0; i < chars.length; i++) {
      let node = root;
      for (let j = i; j < chars.length; j++) {
        node = node.get(chars[j]);
        if (!node) break;
        if (node.has('')) return true;
      }
    }
    return false;
  };
}
const blocked = matcher([abuse, fraud, incitement, insults, latin].join(' ').split(' '));
const phonetic = matcher([incitement, insults, '刷单返利 代充返利 加微信 代开票']
  .join(' ').split(' ').map(foldSound));

// Fold lookalikes for moderation only. Preserve spelling and the account ownership key.
function screeningForm(key) {
  const similar = { 'а':'a', 'е':'e', 'і':'i', 'о':'o', 'с':'c', 'х':'x', 'у':'y', 'ѕ':'s',
    'α':'a', 'ο':'o', 'κ':'k', 'μ':'m', 'τ':'t', 'ι':'i', 'υ':'u' };
  return key.normalize('NFD').replace(/\p{M}/gu, '').replace(/[аеіосхуѕαοκμτιυ]/gu, ch => similar[ch] || ch);
}

function validName(value) {
  if (typeof value !== 'string' || !nicknamePattern.test(value)) return false;
  const key = nameKey(value);
  if (!nicknamePattern.test(key)) return false;
  if (!moderateText(value).ok) return false;
  const folded = screeningForm(key);
  const letters = folded.replace(/\p{N}/gu, '');
  const digits = folded.replace(/[013457]/g, d => ({0:'o',1:'i',3:'e',4:'a',5:'s',7:'t'})[d]);
  const forms = new Set([folded, letters, digits, letters.replace(/(.)\1+/gu, '$1')]);
  for (const form of forms) {
    if (reserved.test(form) || blocked(form) || /[操艹草肏][你妳尼][妈嗎馬马媽]/u.test(form)) return false;
  }
  return !phonetic(foldSound(letters));
}

function moderateText(value, maxLength = 2000) {
  const text = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/gu, '').trim() : '';
  if (!text || text.length > maxLength) return { ok: false, reason: `内容不能为空且不能超过 ${maxLength} 字。` };
  const folded = screeningForm(text.normalize('NFKC').toLowerCase());
  const compact = folded.replace(/[\p{P}\p{Z}\p{Cf}\s]+/gu, '');
  if (blocked(compact) || phonetic(foldSound(compact)) || /[操艹肏][你妳尼][妈嗎馬马媽]/u.test(compact) || /(https?:\/\/|www\.|加[微薇]|群聊|返利|博彩|赌场|裸聊|色情)/iu.test(text)) {
    return { ok: false, reason: '内容包含广告或不安全信息。' };
  }
  return { ok: true, text };
}

module.exports = { nameKey, validName, moderateText };
