const profileFields = ['achievements', 'stats', 'confusion', 'collection', 'best'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function mergeValue(previous, next, depth = 0) {
  if (depth > 8 || next === null || next === undefined) return previous;
  if (typeof next === 'number' && Number.isFinite(next)) {
    return typeof previous === 'number' ? Math.max(previous, next) : next;
  }
  if (typeof next === 'boolean') return previous === true || next;
  if (typeof next === 'string') return typeof previous === 'string' ? previous : next;
  if (Array.isArray(next)) {
    const items = new Map((Array.isArray(previous) ? previous : []).map(item => [itemKey(item), item]));
    for (const item of next) {
      const key = itemKey(item);
      const merged = mergeValue(items.get(key), item, depth + 1);
      if (merged !== undefined) items.set(key, merged);
    }
    return [...items.values()];
  }
  if (isRecord(next)) {
    const values = Object.assign(Object.create(null), isRecord(previous) ? previous : {});
    for (const [key, value] of Object.entries(next)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      const merged = mergeValue(values[key], value, depth + 1);
      if (merged !== undefined) values[key] = merged;
    }
    return values;
  }
  return previous;
}

function itemKey(item) {
  return isRecord(item) && typeof item.id === 'string' ? 'id:' + item.id : JSON.stringify(item);
}

function mergeProfile(previous = {}, next = {}) {
  return Object.fromEntries(profileFields.map(field => [
    field, isRecord(next[field]) || Array.isArray(next[field]) ?
      mergeValue(previous[field], next[field]) : previous[field] ?? {},
  ]));
}

module.exports = { mergeProfile };
