'use strict';

const { createHmac } = require('node:crypto');
const { buildVisual, TYPES } = require('./identify-visual');
const { buildQuestions } = require('./identify-questions');

const day = 86400000;
// The first Beijing date under the new draw. Preserve the current daily
// question across the rollout, including practice and late arrivals.
const first = Date.parse('2026-12-23');
const iso = ms => new Date(ms).toISOString().slice(0, 10);

function deriveSeed(type, dateIso, secret) {
  const base = type + '-' + dateIso;
  if (!secret) return base;
  return createHmac('sha256', String(secret)).update(base).digest('hex');
}

// A draw is immutable for a Beijing date. Share it across players and rooms.
const issuedQuestions = new Map();
function dailyQuestion(type, date, options = {}) {
  const secret=options.secret??process.env.UMA_IDENTIFY_DAILY_SECRET??'';
  const {store, now=Date.now()}=options;
  const issuedKey=d=>'daily:'+d+':'+type;
  if (store?.readIdentifyState) {
    const frozen=store.readIdentifyState(issuedKey(date),now);
    if(frozen)return frozen.value;
  }
  const key=deriveSeed(type,date,secret);
  if(!issuedQuestions.has(key)){
    if(issuedQuestions.size>=64)issuedQuestions.delete(issuedQuestions.keys().next().value);
    issuedQuestions.set(key,drawDaily(type,date,secret));
  }
  let question=issuedQuestions.get(key);
  if(!store?.writeIdentifyState)return question;
  // A deploy can change the eligible pool. Respect past issued answers even
  // when this version's deterministic deck would no longer contain them.
  const at=Date.parse(date);
  const recent=new Set();
  for(let i=1;i<=6;i++) {
    const prior=store.readIdentifyState(issuedKey(iso(at-i*day)),now);
    if(prior)recent.add(prior.value.answer);
  }
  if(recent.has(question.answer)){
    const build=TYPES.includes(type)?buildVisual:buildQuestions;
    question=build({type,count:10,seed:deriveSeed(type,date+'-spares',secret)})
      .find(q=>!recent.has(q.answer));
  }
  const saved=store.writeIdentifyState(issuedKey(date),now,now+day*9,question,null);
  if(saved)return question;
  const winner=store.readIdentifyState(issuedKey(date),now);
  if(!winner)throw new Error('daily_issue_unavailable');
  return winner.value;
}
function drawDaily(type, date, secret) {
  const build = TYPES.includes(type) ? buildVisual : buildQuestions;
  const at = Date.parse(date);
  // Keep the issued uniform puzzles and their streak exclusions across the cutover.
  const wardrobe = Date.parse('2026-12-25');
  const draw = (start, count, issued = start) => build({
    type, count, seed: deriveSeed(type, iso(start), secret),
    legacyDaily: at < Date.parse('2026-12-27'),
    uniformOnly: type !== 'colors' && issued < wardrobe,
  });
  if (at < first) return draw(at, 1)[0];

  // Each fortnight has six fixed closing days. Only the first six days
  // can overlap a seven-day streak with the previous fortnight. Use spare
  // cards for those collisions so neither end depends on earlier shuffles.
  const offset = (at - first) / day % 14;
  const start = at - offset * day;
  const deck = draw(start, 20, at);
  const tail = start === first
    ? Array.from({ length: 6 }, (_, i) => draw(first - (i + 1) * day, 1)[0])
    : draw(start - 14 * day, 14, start - day).slice(8);
  const previous = new Set(tail.map(q => q.answer));
  let issued = 0;
  let fixed = [];
  if (start === first && at >= wardrobe && TYPES.includes(type) && type !== 'colors') {
    issued = (wardrobe - first) / day;
    const old = draw(first, 20);
    fixed = old.slice(0, 6).concat(old.slice(14)).filter(q => !previous.has(q.answer)).slice(0, issued);
    for (const q of fixed) previous.add(q.answer);
  }
  if (offset >= 6) {
    // Days 6..7 in the cutover fortnight are still within 7 days of Dec 23..24
    // (fixed uniform draws); swap out any collision using unused spares.
    const candidate = deck[offset];
    if (fixed.length && offset < issued + 6 && fixed.some(q => q.answer === candidate.answer)) {
      const used = new Set([...previous, ...deck.slice(6, 14).map(q => q.answer)]);
      const spare = deck.slice(14).find(q => !used.has(q.answer));
      if (spare) return spare;
    }
    return candidate;
  }
  const pool = deck.slice(0, 6).concat(deck.slice(14));
  return pool.filter(q => !previous.has(q.answer))[offset - issued];
}

module.exports = { dailyQuestion };
