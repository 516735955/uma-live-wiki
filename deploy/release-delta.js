'use strict';

const fs = require('fs');
const path = require('path');

const MEDIA_PREFIXES = [
  'album_covers', 'uma_avatars', 'uma_moe', 'uma_official', 'uma_va',
  'video_thumbs', 'uma_tools/img', 'data/anime/credit_evidence', 'data/racing/media',
];

function safeRelative(name) {
  return typeof name === 'string' && !name.includes('\\') &&
    name.split('/').every(part => part && part !== '.' && part !== '..');
}

function mediaPath(name) {
  return MEDIA_PREFIXES.some(prefix => name === prefix || name.startsWith(prefix + '/'));
}

function allowedPath(name) {
  return safeRelative(name) && (name.startsWith('data/') || mediaPath(name));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assertDirectory(directory, label) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory()) throw new Error(label + ' must be a directory');
}

function assertRegular(file, label) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error(label + ' must be a regular file');
}

function uniquePaths(values, label) {
  if (!Array.isArray(values) || values.some(name => !allowedPath(name))) {
    throw new Error(label + ' contains a disallowed path');
  }
  const result = new Set(values);
  if (result.size !== values.length) throw new Error(label + ' contains duplicate paths');
  return result;
}

function assertSafeParent(root, relative) {
  const parts = relative.split('/');
  parts.pop();
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    if (!fs.existsSync(current)) continue;
    if (!fs.lstatSync(current).isDirectory()) throw new Error('Unsafe non-directory path: ' + relative);
  }
}

function parseArgs(argv) {
  const positional = [];
  let base = '';
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--base') base = argv[++index] || '';
    else if (argv[index] !== 'apply') positional.push(argv[index]);
  }
  if (positional.length < 2) throw new Error('Usage: node deploy/release-delta.js apply <delta-root> <base-root> [--base SHA]');
  return { delta: path.resolve(positional[0]), source: path.resolve(positional[1]), base };
}

function applyDelta(deltaRoot, sourceRoot, expectedBase = '') {
  assertDirectory(deltaRoot, 'Delta root');
  assertDirectory(sourceRoot, 'Base root');
  const metadataFile = path.join(deltaRoot, 'release-delta.json');
  const releaseFile = path.join(deltaRoot, 'release.json');
  if (!fs.existsSync(metadataFile) || !fs.existsSync(releaseFile)) throw new Error('Delta metadata is incomplete');
  const metadata = readJson(metadataFile), release = readJson(releaseFile);
  if (metadata.schema_version !== 1 || metadata.kind !== 'release-delta') throw new Error('Unsupported release delta');
  if (!/^[a-f0-9]{40}$/.test(metadata.commit) || release.commit !== metadata.commit) throw new Error('Delta commit metadata is invalid');
  if (!/^[a-f0-9]{40}$/.test(metadata.base)) throw new Error('Delta base metadata is invalid');
  if (expectedBase && expectedBase !== metadata.base) throw new Error('Delta base does not match the requested base');
  const sourceRelease = path.join(sourceRoot, 'release.json');
  if (fs.existsSync(sourceRelease)) {
    assertRegular(sourceRelease, 'Base release.json');
    const sourceCommit = readJson(sourceRelease).commit;
    if (sourceCommit !== metadata.base) throw new Error('Base prepared release does not match delta base');
  } else if (!expectedBase) {
    throw new Error('Raw base source requires --base with its full commit SHA');
  }
  const { fill, deleted, changed } = metadata;
  const fillSet = uniquePaths(fill, 'Fill list');
  const deletedSet = uniquePaths(deleted, 'Deletion list');
  const changedSet = uniquePaths(changed, 'Changed list');
  for (const name of fillSet) if (deletedSet.has(name) || changedSet.has(name)) {
    throw new Error('Fill path overlaps another delta list: ' + name);
  }
  for (const name of deletedSet) if (changedSet.has(name)) {
    throw new Error('Deleted path overlaps changed list: ' + name);
  }
  for (const name of changedSet) {
    assertSafeParent(deltaRoot, name);
    const target = path.join(deltaRoot, name);
    if (!fs.existsSync(target)) throw new Error('Changed path is missing from delta: ' + name);
    assertRegular(target, 'Changed path ' + name);
  }
  const removed = [];
  for (const name of deleted) {
    assertSafeParent(deltaRoot, name);
    const target = path.join(deltaRoot, name);
    // Deleted files are absent from a target commit. Remove a stale payload if
    // a producer accidentally included one, while allowing the normal absent
    // case to remain a clean deletion.
    if (fs.existsSync(target)) {
      assertRegular(target, 'Delta deletion target ' + name);
      fs.unlinkSync(target);
      removed.push(name);
    }
  }
  const copied = [];
  for (const name of fill) {
    const target = path.join(deltaRoot, name), source = path.join(sourceRoot, name);
    assertSafeParent(deltaRoot, name);
    assertSafeParent(sourceRoot, name);
    if (fs.existsSync(target)) { assertRegular(target, 'Existing delta path ' + name); continue; }
    if (!fs.existsSync(source)) throw new Error('Base source is missing required path: ' + name);
    assertRegular(source, 'Base source path ' + name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target + '.deploy.tmp');
    fs.renameSync(target + '.deploy.tmp', target);
    copied.push(name);
  }
  return { commit: metadata.commit, base: metadata.base, copied, removed };
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = applyDelta(args.delta, args.source, args.base);
    console.log('Reused', result.copied.length, 'unchanged source files from', result.base);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { applyDelta, allowedPath, parseArgs };
