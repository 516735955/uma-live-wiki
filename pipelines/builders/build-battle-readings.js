'use strict';

// Generate search aliases offline, including mixed-script names omitted by the site's compact dictionary.
const fs = require('node:fs');
const path = require('node:path');
const { pinyin } = require('pinyin-pro');
const kuromoji = require('kuromoji');
const { kanaToRomaji } = require('../../src/shared/search-text.js');
const { songs } = require('../../src/shared/tool-data/battle-song-titles.json');
const clean = s => s.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]/gu,'');
const overrides = {'爆熱マイソウル':'bakunetsumaisouru','猪突猛進爆進中!!':'chototsumoushinbakushinchuu','繚乱縁舞':'ryouranenbu','夢のこたえ':'yumenokotae'};
function aliases(zh, original, tokenizer) {
  const words = pinyin(clean(zh), { toneType:'none',type:'array',nonZh:'consecutive' });
  const kana = tokenizer.tokenize(original).map(token=>token.reading || token.surface_form).join('');
  const roman = clean(overrides[original] || kanaToRomaji(kana));
  const full = words.join('');
  const forms = [full,words.map(s=>s[0]).join(''),roman,
    full.replace(/ü/g,'v'),full.replace(/ü/g,'u'),
    roman.replace(/aa|ii|uu|ee|oo|ou/g,s=>s[0]),
    original.match(/[a-z0-9]+/gi)?.map(word=>word[0]).join('').toLowerCase()];
  return [...new Set(forms.filter(s=>s && s.length>1 && s!==clean(original)))];
}
kuromoji.builder({dicPath:path.join(__dirname,'../../node_modules/kuromoji/dict')}).build((error, tokenizer)=>{
  if (error) throw error;
  const rows = Object.entries(songs).map(([id,song])=>
    '  '+JSON.stringify(id)+': '+JSON.stringify(aliases(song.zh,song.original,tokenizer)));
  const target = path.join(__dirname,'../../src/shared/tool-data/battle-readings.json');
  const tmp = target+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,'{\n'+rows.join(',\n')+'\n}\n');
  fs.renameSync(tmp,target);
});
