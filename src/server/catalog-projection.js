'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// The full catalog remains authoritative. A read-only checkout can use the in-memory result.
function projection(file, name, select) {
  let cached;
  const target = path.join(path.dirname(file), '.catalog-cache', name + '.json');
  return async function load(stat) {
    stat ??= await fs.stat(file);
    const signature = [stat.size, stat.mtimeMs, stat.ino].join(':');
    if (cached?.signature === signature) return cached.value;
    const value = (async () => {
      try {
        const previous = JSON.parse(await fs.readFile(target, 'utf8'));
        if (previous.signature === signature) return previous.data;
      } catch { /* First load or an obsolete projection. */ }
      const data = select(JSON.parse(await fs.readFile(file, 'utf8')));
      const temporary = target + '.' + randomUUID();
      try {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(temporary, JSON.stringify({ signature, data }), { mode: 0o644 });
        await fs.rename(temporary, target);
      } catch { await fs.rm(temporary, { force: true }).catch(() => {}); }
      return data;
    })();
    cached = { signature, value };
    try { return await value; }
    catch (error) { if (cached?.value === value) cached = undefined; throw error; }
  };
}

module.exports = { projection };
