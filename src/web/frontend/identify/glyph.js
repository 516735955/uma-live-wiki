const drawings = {
  silhouette: '<path d="M16 55q8-11 4-18-8-13 2-20L19 5l13 10L45 5l-1 15q6 6 3 14l5 6h-6l-2 7h-9v8ZM20 22Q11 22 12 38T6 51q11 0 13-13" fill="currentColor" stroke-width="2"/>',
  colors: '<path d="M26 49 48 24l10 9-23 22M17 47 36 9l12 6-18 37"/><rect x="8" y="8" width="15" height="48" rx="4"/><path d="M9 22h13M9 35h13"/><circle cx="15.5" cy="48" r="1.5" fill="currentColor"/>',
  shoes: '<path d="M13 12h25v22c0 5 5 8 13 10 5 1 6 4 6 8H32l-11-6v6H11l-2-10z"/><path d="M12 21h25M12 47h10l11 5h24"/>',
  tail: '<path d="M12 12c17-8 31 1 32 17 1 10 7 13 12 10-4 12-19 13-24 3 1 8 6 12 12 14-16 2-27-9-24-24 2-10 0-16-8-20z"/><path d="M18 16c8 5 9 14 11 23 2 7 8 10 15 12"/>',
  eyes: '<path d="M6 33c13-16 31-16 52 0-18 16-36 16-52 0z"/><ellipse cx="32" cy="33" rx="8" ry="11"/><circle cx="34" cy="29" r="2.5" fill="currentColor" stroke="none"/><path d="M10 23 7 17m14 2-2-7m28 11 4-6"/>',
  hair: '<path d="M10 51c-3-18 0-35 13-40 16-7 31 3 31 22 0 7-2 13-1 18l-11-8 1 8c-8-3-13-10-14-20-3 11-9 17-19 20z"/><path d="M20 24c3-4 6-6 9-6m10 1c4 1 7 4 9 7"/>',
  ears: '<path d="M10 50c-4-13-2-29 6-40 10 4 14 15 13 29 1-13 7-24 18-29 5 14 2 29-7 40"/><path d="M17 20c3 7 5 13 5 21m27-21c-4 7-6 14-6 21"/>',
  ornament: '<path d="M24 26Q4 7 6 24v10q0 13 19-1L14 53l9-2 8-14m9-11q20-19 18-2v10q0 13-19-1l11 20-9-2-8-14"/><path d="m32 15 4 8 9 1-6 6 1 9-8-4-8 4 1-9-6-6 9-1z" fill="var(--gold,currentColor)"/>',
  profile: '<rect x="8" y="10" width="48" height="44" rx="6"/><circle cx="23" cy="28" r="7"/><path d="M13 47c2-10 18-13 21 0M37 23h11m-11 9h11m-11 9h7"/>',
  history: '<path d="M10 52V12c10-6 18 5 26 0s12 1 18-2v30c-8 5-12-2-18 2s-16-6-26 0z"/><path d="M20 15v25m12-21v25m12-28v25"/>',
  quote: '<path d="M9 13h46v30H31L18 53V43H9z"/><path d="M19 24h26M19 33h18"/>',
  match: '<path d="M7 36V9h38M14 44V17h38"/><rect x="21" y="25" width="37" height="29" rx="4"/><path d="m23 28 16.5 13L56 28"/>',
  reverse: '<path d="M8 15h48v36H8z"/><path d="m8 15 24 20 24-20M18 44c4-7 9-9 14-4 5-5 10-3 14 4"/>',
  observation: '<circle cx="27" cy="27" r="19"/><path d="M41 41 56 56" stroke-width="6"/><path d="M27 15Q28 26 39 27Q28 28 27 39Q26 28 15 27Q26 26 27 15" fill="currentColor"/>',
};

const medalDrawings = {
  visual: drawings.observation + '<path d="M46 10h12M52 4v12" stroke="var(--gold,currentColor)"/>',
  deduction: '<path d="M38 57C9 50 5 26 16 11M26 57C55 50 59 26 48 11"/><path fill="currentColor" stroke="none" d="M10 25Q0 21 2 12Q11 16 10 25M12 37Q1 35 1 26Q11 28 12 37M20 48Q8 49 5 40Q16 39 20 48M54 25Q64 21 62 12Q53 16 54 25M52 37Q63 35 63 26Q53 28 52 37M44 48Q56 49 59 40Q48 39 44 48"/><path d="m32 12 5 10 10 2-8 7 2 11-9-5-9 5 2-11-8-7 10-2z" stroke="var(--gold,currentColor)"/>',
  room: '<path d="M11 56V9l46 15-46 15M6 56h12M26 15v19l-14-10h26" /><circle cx="11" cy="7" r="3" fill="currentColor"/><path d="M29 47h22M39 55h18" stroke="var(--gold,currentColor)"/>',
  career: '<path d="m5 24 12 9 2-17 7 14 6-20 6 20 7-14 2 17 12-9-6 22H11zM13 53h38"/><path d="m32 32 4 5-4 5-4-5z" stroke="var(--gold,currentColor)" fill="var(--gold,currentColor)"/>',
};

const mark = '<path fill="currentColor" fill-rule="evenodd" d="M10 8h11l-3 21a12 12 0 1 0 24 0L39 8h11l4 20a24 24 0 1 1-48 0ZM12 24a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 38a2 2 0 1 0 4 0 2 2 0 1 0-4 0M28 46a2 2 0 1 0 4 0 2 2 0 1 0-4 0M43 38a2 2 0 1 0 4 0 2 2 0 1 0-4 0M44 24a2 2 0 1 0 4 0 2 2 0 1 0-4 0"/><path fill="currentColor" d="M30 13Q31 24 40 25Q31 26 30 36Q29 26 20 25Q29 24 30 13"/><path stroke="currentColor" stroke-width="8" stroke-linecap="round" d="m46 45 11 11"/>';

function svg(innerHTML, className, stroke = 'currentColor') {
  return Vue.h('svg', {
    viewBox: '0 0 64 64', width: '1em', height: '1em', class: className, fill: 'none', stroke,
    'stroke-width': 3.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': true, innerHTML,
  });
}

export const Glyph = {
  props: { name: String },
  setup: props => () => svg(drawings[props.name] || drawings.observation, 'glyph'),
};

export const IdentifyMedal = {
  props: { category: { type: String, default: 'visual' }, lit: { type: Boolean, default: undefined } },
  setup: props => () => svg(medalDrawings[props.category] || medalDrawings.visual,
    ['identify-medal', { lit: props.lit, 'is-locked': props.lit === false }]),
};

export const IdentifyMark = {
  setup: () => () => svg(mark, 'identify-mark', 'none'),
};
