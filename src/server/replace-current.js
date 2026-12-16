'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

function replaceCurrent(file, candidate, original) {
  const python = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
  const result = spawnSync(python, [path.join(__dirname, '..', '..', 'pipelines', 'builders', 'catalog_publication.py'), file, candidate], {
    input: original, windowsHide: true, encoding: 'utf8',
  });
  if (result.status === 3) return false;
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || 'Cannot publish ' + file);
  return true;
}

module.exports = { replaceCurrent };
