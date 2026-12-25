const food = {
  pudding: `
    <ellipse cx="32" cy="48" rx="28" ry="9" fill="#e7edf0"/>
    <path d="M8 45q24 10 48 0" fill="none" stroke="#b1bcc2"/>
    <path d="M18 20q14-7 28 0l6 22q-1 6-20 7t-20-7Z" fill="#ffcc57"/>
    <path d="M42 24l5 18-6 2 1-20" fill="#f49e3f" stroke="none"/>
    <path d="M17 25l1-5q14-9 28 0l1 7q-4-1-5 3t-5-1q0-5-6-4t-14 0Z" fill="#ad4b24"/>
    <path d="m22 31-2 9" stroke="#ffefaf" stroke-width="4"/>
    <ellipse cx="32" cy="19" rx="14" ry="5" fill="#d36a28"/>
    <circle cx="31" cy="13" r="6" fill="#ee5332"/>
    <path d="M31 10q2-6 8-6" fill="none"/> `,
  soup: `
    <path d="M11 30q2 23 21 23t21-23" fill="#ffefcf"/>
    <path d="M11 30q-11-3-7 7t12 5M53 30q11-3 7 7t-12 5" fill="none" stroke-width="3"/>
    <ellipse cx="32" cy="29" rx="22" ry="9" fill="#ffa737"/>
    <path d="M17 29q7-6 15-5m7 1 5 2" stroke="#ffea99" stroke-width="3"/>
    <path d="M23 32l4-4 3 3m4 1 3-3 4 1" stroke="#4d793f" stroke-width="3"/>
    <path d="M20 40q12 6 24 0" stroke="#de6141" fill="none" stroke-width="3"/>
    <path d="M24 16q-4-3-1-7m10 6q-5-6 0-12m8 13q-2-3 1-6" fill="none" stroke="#a25840"/> `,
  fried: `
    <ellipse cx="32" cy="43" rx="28" ry="12" fill="#ebf7ed"/>
    <path d="M9 43q23 13 46 0" fill="none" stroke="#46a486"/>
    <path d="M11 38q3-3 2-6 4-2 4-6 4-4 6-3 1-4 6-3 5-3 9 1 5 0 6 4 6 0 6 7l4 7q-8 8-22 7t-21-8Z" fill="#ffc753"/>
    <path d="m18 34 4 1m21-1-2 2m-11 4 3-2m4-12 3 2" stroke="#db632f" stroke-width="4"/>
    <path d="m23 27 1 1m14 12 3-1m-13-6 3-1m14-2 2 2" stroke="#628545" stroke-width="3"/>
    <path d="M24 18q-2-5 3-6l11 4q6 4-1 5l-9-1" fill="#f16c42"/> `,
  rice: `
    <path d="M9 51Q1 46 8 35L24 12Q31 3 39 12L56 36Q63 49 53 53Q32 57 9 51Z" fill="#fffef2"/>
    <path d="m10 41 1 6q4 5 43 0l-1 4q-23 4-43-1" fill="#e4dac0" stroke="none"/>
    <path d="M22 33h21l1 21H21Z" fill="#284e45"/>
    <path d="M25 38h4m-4 4h6m-6 4h2" stroke="#527462"/>
    <path d="m31 15-2 2m-7 6-2 3m19-2 2 2m7 11 1 1M14 38l1-2" stroke="#d7c598"/> `,
  tea: `
    <ellipse cx="32" cy="50" rx="26" ry="7" fill="#e7eff2"/>
    <path d="M48 25q16-2 11 10t-14 5" fill="none" stroke-width="3"/>
    <path d="M10 24q0 25 19 25t20-25" fill="#fff9e2"/>
    <path d="M13 35q16 7 33 0" fill="none" stroke="#51888e" stroke-width="3"/>
    <ellipse cx="30" cy="24" rx="20" ry="6" fill="#c0652c"/>
    <path d="M19 23q7-3 14-2" fill="none" stroke="#f8c264"/>
    <path d="M25 13q-4-4 0-8m10 7q-4-3 0-7" fill="none" stroke="#99533f"/> `,
  curry: `
    <ellipse cx="32" cy="36" rx="29" ry="19" fill="#fff9e2"/>
    <ellipse cx="32" cy="36" rx="24" ry="14" fill="#bf6232"/>
    <path d="M10 41q-5-9 2-15 0-6 7-6 2-5 8-3 6-1 8 6l-3 6-1 8-8 2-5 4Z" fill="#fffef2"/>
    <path d="M40 28l5-1 3 6-6 2Zm-9 10 5 1-1 6-6-1Z" fill="#ffc34d"/>
    <path d="M42 42l6-3m-12-7 1-1" stroke="#7a9934" stroke-width="4"/>
    <path d="m18 27 3-2m-4 9 2-2m6-1 1 1" stroke="#e0cbb0"/> `,
  toast: `
    <path d="M10 30q-8-7-2-15 4-6 13-5 11-6 22 0 9-1 13 5 6 8-2 15v21q0 5-5 5H15q-5 0-5-5Z" fill="#d68139"/>
    <path d="M15 27q-7-5-1-10l8-2q9-5 20 0l8 2q6 5-1 10v23H15Z" fill="#ffda86"/>
    <path d="m23 30 14-4 6 12-15 4Z" fill="#fff3a4"/> `,
};

const marks = {
  star: 'M12 2.5 15 9l7 .8-5.1 4.8 1.4 7-6.3-3.5-6.3 3.5 1.4-7L2 9.8 9 9Z',
  back: 'm8 4-6 6 6 6M3 10h11a7 7 0 0 1 7 7v2',
  wait: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 2',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  expand: 'm6 9 6 6 6-6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 16v-4m0-4h.01',
  check: 'm4 12 5 5 11-11',
  close: 'M5 5l14 14M5 19 19 5',
  busy: 'M4 10h16v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4Zm-3 2h3m16 0h3M7 6Q4 4 7 2m5 4q-3-2 0-4m5 4q-3-2 0-4',
  share: 'M8 13 3 9l5-4v3c8 0 12 4 13 11-3-4-8-6-13-6v3',
  forward: 'M4 12h16m-7-7 7 7-7 7',
};

export function icon(id) {
  const glyph = marks[id];
  return `<svg aria-hidden="true" class="dn-icon dn-${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="${glyph}"/></svg>`;
}

export function dish(id) {
  if (id === 'rest') return icon('check');
  if (id === 'wait' || id === 'busy') return icon(id);
  return `<svg aria-hidden="true" class="dn-dish" viewBox="0 0 64 64" stroke="#793f25" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">${food[id]}</svg>`;
}

export const pan = `<svg aria-hidden="true" class="dn-pan" viewBox="0 0 84 54" stroke="#4f3025" stroke-width="3" stroke-linejoin="round">
  <path d="M26 16H9q-8 0-6 6t24 3m33-9h15q8 0 6 6t-24 3" fill="#a05334"/>
  <path d="M15 15h54l-2 23q-1 11-25 11T17 38Z" fill="#e2613d"/>
  <path d="M22 24v10q0 7 8 8" fill="none" stroke="#ffb68e" stroke-linecap="round"/>
  <path d="M33 10Q30 2 42 2t9 8" fill="#694435"/>
  <path d="M12 18q2-10 30-10t30 10Z" fill="#fff4d4"/>
</svg>`;
