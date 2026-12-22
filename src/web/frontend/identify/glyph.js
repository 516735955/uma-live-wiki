// Illustrated section marks use the same two ink colours throughout the issue.
const drawings={
  colors:'<path fill="#7c9bfc" d="M6 22 26 10l18 30-20 12z"/><path fill="#ff7e95" d="M21 8h23v43H21z"/><g transform="rotate(27 32 45)"><rect x="23" y="8" width="23" height="46" rx="4" fill="#ffdf6e"/><path fill="#fff9ed" d="M23 23h23v13H23z"/><circle cx="34" cy="46" r="3" fill="#fcfcfc"/></g>',
  ears:'<path fill="#b28772" d="M11 52Q3 31 15 8q14 6 15 32L34 43Q35 17 52 6q7 31-7 46"/><path stroke="#ffcfce" stroke-width="5" d="m16 20 5 20m27-20-6 19"/><path fill="#b28772" d="M7 54q2-16 21-19l-4 6q14-9 28 9"/>',
  ornament:'<path fill="#ff8699" d="M27 24Q-2-5 7 35q-2 14 21 1l-8 19 11-3 3-17 10 20 8-5-13-17q28 12 15-20-4-10-19 12z"/><path d="M15 24l12 6m12-1 9-6"/><path fill="#ffe268" d="m32 16 5 8 10 1-7 8 1 9-9-5-10 5 2-10-8-7 11-1z"/>',
  tail:'<path fill="#f2b374" d="M8 12Q36 0 43 30q3 12 15 9Q48 56 33 48l7 8Q20 55 19 35T8 12Z"/><path d="M23 15q7 4 10 17t15 13" stroke="#fff5cf"/><path fill="#f97995" d="m11 9 8 3 6-7 4 13-17 6z"/>',
  eyes:'<path fill="white" d="M4 34Q28 0 59 32 29 61 4 34Z"/><ellipse fill="#76d6d6" cx="31" cy="32" rx="13" ry="15"/><ellipse fill="currentColor" cx="31" cy="30" rx="6" ry="9"/><circle cx="35" cy="24" r="5" fill="white" stroke="none"/><path d="M4 34Q28 0 59 32M12 24l-4-7m13 2-3-8m32 12 6-6" stroke-width="4"/>',
  hair:'<path fill="#bca1ed" d="M6 52Q1 7 32 9q28 0 26 46L43 42l2 7Q31 43 29 26q-2 17-16 23l2-9Z"/><path stroke="white" d="M15 26q3-6 6-6m20 1 6 6"/><path fill="#ffe165" d="m49 6 4 8 8 4-8 3-4 9-4-9-7-3 7-4z"/>',
  shoes:'<path fill="#ff8b86" d="M11 9h24l-1 21q2 7 17 10 7 1 7 10H34l-12-7v7H10l-2-9z"/><path fill="#fff4cf" d="M9 8h29v10H9zM9 45h13l12 5h24v5H9Z"/><path d="m27 25 8 1m-9 7h8"/>',
  silhouette:'<path fill="currentColor" d="M14 56q9-10 5-17Q7 25 22 17L19 4l14 10L44 4l-1 15q5 9 2 14l5 6h-5l-2 7h-8v10z"/><path fill="#91aafa" d="M19 45q-7 12-15 6 8-4 8-16T22 19"/>',
  quote:'<path fill="#97e0db" d="M5 11h54v34H31L17 56V45H5z"/><path d="M17 24h29M17 33h20"/>',
  match:'<path fill="#b3a2ff" d="M6 10h42v32H6z"/><path fill="#ffdc74" d="M15 19h43v32H15z"/><path fill="#fff" d="m15 19 22 18 21-18z"/>',
  reverse:'<path fill="#ff91a7" d="M8 15h48v36H8z"/><path d="m8 15 24 21 24-21"/><path fill="#fff" d="M32 43Q13 29 24 25q5-2 8 4 5-8 11-3t-11 17Z"/>',
  profile:'<rect x="5" y="12" width="54" height="42" rx="6" fill="#ffe396"/><circle cx="21" cy="29" r="7" fill="#fff"/><path d="M12 44q8-16 18 0M36 24h15M36 33h15M36 42h9"/>',
  history:'<path d="M9 52V8m1 4q11-7 23-1t22-1v28q-10 7-22 1T10 39Z" fill="#ff949d"/><path d="M20 11v26m12-26v27m12-23v25M10 23q11-7 23-1t22-1" stroke="white"/>',
  award:'<path fill="#fb8197" d="M19 32 9 56l12-4 5 6 7-22 7 22 5-6 11 4-9-24Z"/><circle cx="32" cy="24" r="20" fill="#ffda57"/><path fill="white" d="m32 12 4 8 9 1-6 7 1 8-8-5-8 5 1-9-6-6 9-1z"/>',
};
export const Glyph={
  props:{name:String},
  setup:props=>()=>Vue.h('svg',{viewBox:'0 0 64 64',class:'glyph',fill:'none',stroke:'currentColor','stroke-width':3,'stroke-linejoin':'round','stroke-linecap':'round','aria-hidden':true,innerHTML:drawings[props.name]}),
};
