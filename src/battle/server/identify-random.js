'use strict';
function rng(seed) {
  let state = 2166136261;
  for (const ch of String(seed ?? '')) state = Math.imul(state ^ ch.charCodeAt(0), 16777619) >>> 0;
  state ||= 0x9e3779b9;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}
function shuffle(values, random) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

module.exports={rng,shuffle};
