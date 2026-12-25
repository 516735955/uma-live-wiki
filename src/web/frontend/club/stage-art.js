import { artwork } from './poster-art.js';

// Frame the figure relative to its visible head, regardless of file padding.
export async function standee(host, person, school = false) {
  if (!person) return;
  const art = await artwork(person, school);
  if (!host.isConnected || !art) return;
  const img = art.img.cloneNode();
  img.alt = person.name;
  img.draggable = false;
  img.style.setProperty('--size', 1 / art.extent);
  img.style.transform = `translate(${-100 * art.axis}%,${-100 * art.top}%)`;
  host.classList.toggle('is-bust', art.bust);
  host.replaceChildren(img);
}

export function warmCast(people) {
  if(navigator.connection?.saveData) return;
  for(const person of people) if(person && !person.cast) void artwork(person,false);
}
