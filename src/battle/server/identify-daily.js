'use strict';

const { buildVisual, TYPES } = require('./identify-visual');
const { buildQuestions } = require('./identify-questions');

const day = 86400000;
// The first Beijing date under the new draw. Preserve the current daily
// question across the rollout, including practice and late arrivals.
const first = Date.parse('2026-12-23');
const iso = ms => new Date(ms).toISOString().slice(0, 10);

function dailyQuestion(type, date) {
  const build = TYPES.includes(type) ? buildVisual : buildQuestions;
  const draw = (at, count) => build({type, count, seed:type+'-'+iso(at)});
  const at = Date.parse(date);
  if (at < first) return draw(at, 1)[0];

  // Each fortnight has six fixed closing days. Only the first six days
  // can overlap a seven-day streak with the previous fortnight. Use spare
  // cards for those collisions so neither end depends on earlier shuffles.
  const offset = (at - first) / day % 14;
  const start = at - offset * day;
  const deck = draw(start, 20);
  if (offset >= 6) return deck[offset];
  const tail = start === first
    ? Array.from({length:6}, (_,i) => draw(first-(i+1)*day, 1)[0])
    : draw(start-14*day, 14).slice(8);
  const previous = new Set(tail.map(q => q.answer));
  const pool = deck.slice(0,6).concat(deck.slice(14));
  return pool.filter(q => !previous.has(q.answer))[offset];
}

module.exports = {dailyQuestion};
