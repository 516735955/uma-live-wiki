'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function sources(directory) {
  const root = path.join(__dirname, '../../src/web', directory);
  return fs.readdirSync(root, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(root, entry.name);
    return entry.isDirectory() ? sources(path.join(directory, entry.name)) : /\.(css|js)$/.test(file) ? [file] : [];
  });
}
const files = [path.join(__dirname, '../../src/web/app.css'), path.join(__dirname, '../../src/web/music-components.css'), path.join(__dirname, '../../src/web/app.js'), path.join(__dirname, '../../src/web/index.html'), ...sources('frontend')];
const forbidden = ['#3558d8', '#315fc2', '#ff8c1a', '#f58220', '#ff7f18', '#ffad38'];
const failures = [];

files.forEach((file) => {
  const source = fs.readFileSync(file, 'utf8').toLowerCase();
  forbidden.forEach((color) => {
    if (source.includes(color)) failures.push(file + ': ' + color);
  });
});

assert.deepStrictEqual(failures, [], 'near-brand colors remain outside the canonical token palette:\n' + failures.join('\n'));
console.log('brand palette ok');
