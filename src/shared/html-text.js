'use strict';

const path = require('path');
const { execFile } = require('child_process');

function splitHtmlText(source, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3'),
      [path.join(__dirname, '..', '..', 'pipelines', 'localization', 'html_text.py')],
      { signal, timeout: 15000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8',
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } },
      (error, output) => {
        if (error) return reject(new Error('article text parsing failed'));
        try { resolve(JSON.parse(output)); } catch (_) { reject(new Error('article text parsing failed')); }
      });
    child.stdin.on('error', () => {});
    child.stdin.end(source);
  });
}

function escapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function decodeEntities(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return String(value || '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (raw, entity) => {
    if (!entity.startsWith('#')) return named[entity.toLowerCase()] || raw;
    const hex = entity[1].toLowerCase() === 'x';
    const code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : raw;
  });
}

module.exports = { splitHtmlText, escapeText, decodeEntities };
