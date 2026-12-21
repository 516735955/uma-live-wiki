'use strict';

const fs = require('fs');
const path = require('path');

const CODE_PATH = /^(?:src\/(?:web|battle\/client)\/|deploy\/|docs\/|tests\/|README(?:\.|$)|\.github\/)/;

function isCodeOnly(metadata) {
  const paths = metadata?.source_changed;
  return Array.isArray(paths) && paths.length > 0 &&
    !metadata.changed?.length && !metadata.deleted?.length &&
    paths.every(name => typeof name === 'string' && CODE_PATH.test(name));
}

function listFiles(root, prefix, result = []) {
  const directory = path.join(root, prefix);
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const name = path.join(prefix, entry.name);
    if (entry.isDirectory()) listFiles(root, name, result);
    else if (entry.isFile()) result.push(name.split(path.sep).join('/'));
  }
  return result;
}

function dependencies(root) {
  return ['data', 'media', 'pipelines', 'src/server', 'src/shared', 'src/battle/server']
    .flatMap(name => listFiles(root, name)).concat(['package.json', 'package-lock.json']
      .filter(name => fs.existsSync(path.join(root, name)))).sort();
}

function sameDependencyInputs(nextRoot, previousRoot) {
  const next = dependencies(nextRoot);
  const previous = dependencies(previousRoot);
  if (!next.length) return false;
  if (next.length !== previous.length || next.some((name, index) => name !== previous[index])) return false;
  // The largest racing input is close to 100 MiB. Bound memory on the live server.
  const a = Buffer.allocUnsafe(65536), b = Buffer.allocUnsafe(65536);
  return next.every(name => {
    const left = path.join(nextRoot, name), right = path.join(previousRoot, name);
    if (fs.statSync(left).size !== fs.statSync(right).size) return false;
    const x = fs.openSync(left, 'r');
    try {
      const y = fs.openSync(right, 'r');
      try {
        for (;;) {
          const n = fs.readSync(x, a);
          if (n !== fs.readSync(y, b) || !a.subarray(0, n).equals(b.subarray(0, n))) return false;
          if (!n) return true;
        }
      } finally { fs.closeSync(y); }
    } finally { fs.closeSync(x); }
  });
}

if (require.main === module) {
  if (process.argv[3]) {
    process.stdout.write(sameDependencyInputs(process.argv[2], process.argv[3]) ? '1' : '0');
  } else {
    const metadata = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    process.stdout.write(isCodeOnly(metadata) ? '1' : '0');
  }
}

module.exports = { isCodeOnly, sameDependencyInputs };
