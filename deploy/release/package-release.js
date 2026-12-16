'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { racingRuntimePath } = require('./data-sync');
const root = path.resolve(__dirname, '../..');
const { allowedPath } = require('./release-delta');

function parseArgs(argv) {
  const positional = [];
  let base = '';
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--base') {
      base = argv[++index] || '';
      continue;
    }
    positional.push(argv[index]);
  }
  return { commit: positional[0] || 'HEAD', target: positional[1], base };
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

function dependencyRoot() {
  const local = path.join(root, 'node_modules');
  return fs.existsSync(path.join(local, 'esbuild')) ? local : path.dirname(path.dirname(require.resolve('esbuild/package.json')));
}

function listFiles(directory, prefix = '') {
  const result = [];
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...listFiles(absolute, relative + '/'));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}

const args = parseArgs(process.argv.slice(2));
const commit = git(['rev-parse', args.commit]).trim();
const target = path.resolve(args.target || path.join(os.tmpdir(), 'uma-' + commit + (args.base ? '-delta' : '') + '.tgz'));
let base = '';
if (args.base) {
  base = git(['rev-parse', '--verify', args.base + '^{commit}']).trim();
  if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('--base must resolve to a full commit SHA');
  try { execFileSync('git', ['merge-base', '--is-ancestor', base, commit], { cwd: root, stdio: 'ignore' }); }
  catch { throw new Error('--base must be an ancestor of the release commit'); }
}
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-package-'));
try {
  const archive = path.join(temporary, 'source.tar');
  const stage = path.join(temporary, 'stage');
  fs.mkdirSync(stage);
  const racingFiles = execFileSync('git', ['ls-tree', '-rz', '--name-only', commit, '--', 'data/sources/racing/'],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const exclusions = racingFiles.filter(file => !racingRuntimePath(file.slice('data/'.length)))
    .map(file => ':(exclude,literal)' + file);
  execFileSync('git', ['archive', '--format=tar', '-o', archive, commit, '--', '.', ...exclusions], { cwd: root });
  execFileSync('tar', ['-xf', archive, '-C', stage]);
  fs.rmSync(archive);
  const ancestors = execFileSync('git', ['rev-list', commit], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  // Use the committed release builder, not an uncommitted local implementation.
  const modules = dependencyRoot();
  require(path.join(stage, 'deploy/release/prepare-release')).prepareRelease(stage, commit, ancestors,
    require(path.join(modules, 'esbuild')), modules);
  if (base) {
    const inputs = listFiles(stage).filter(allowedPath);
    const diff = filters => git(['diff', '--no-renames', '--name-only', '-z', '--diff-filter=' + filters, base, commit, '--', '.'])
      .split('\0').filter(allowedPath);
    const modified = new Set(diff('AMT'));
    const omitted = inputs.filter(name => !modified.has(name));
    for (const name of omitted) fs.unlinkSync(path.join(stage, name));
    // Remove empty directories left by omitted data and media files.
    for (const directory of [...new Set(omitted.map(name => path.dirname(name)))].sort((a, b) => b.length - a.length)) {
      const absolute = path.join(stage, directory);
      if (fs.existsSync(absolute) && fs.readdirSync(absolute).length === 0) fs.rmdirSync(absolute);
    }
    fs.writeFileSync(path.join(stage, 'release-delta.json'), JSON.stringify({
      schema_version: 1,
      kind: 'release-delta',
      commit,
      base,
      changed: inputs.filter(name => modified.has(name)).sort(),
      deleted: diff('D').sort(),
      fill: omitted.sort(),
    }, null, 2) + '\n');
  }
  // Do not serialize macOS extended attributes into Linux release packages.
  const tarOptions = process.platform === 'darwin' ? ['--no-xattrs'] : [];
  execFileSync('tar', [...tarOptions, '-czf', target, '-C', stage, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  console.log(target);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
