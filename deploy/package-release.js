'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { racingRuntimePath } = require('./data-sync');
const root = path.resolve(__dirname, '..');
const commit = execFileSync('git', ['rev-parse', process.argv[2] || 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const target = path.resolve(process.argv[3] || path.join(os.tmpdir(), 'uma-' + commit + '.tgz'));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-package-'));
try {
  const archive = path.join(temporary, 'source.tar');
  const stage = path.join(temporary, 'stage');
  fs.mkdirSync(stage);
  const racingFiles = execFileSync('git', ['ls-tree', '-rz', '--name-only', commit, '--', 'data/racing/'],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const exclusions = racingFiles.filter(file => !racingRuntimePath(file.slice('data/'.length)))
    .map(file => ':(exclude,literal)' + file);
  execFileSync('git', ['archive', '--format=tar', '-o', archive, commit, '--', '.', ...exclusions], { cwd: root });
  execFileSync('tar', ['-xf', archive, '-C', stage]);
  fs.rmSync(archive);
  const ancestors = execFileSync('git', ['rev-list', commit], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  // Use the committed release builder, not an uncommitted local implementation.
  require(path.join(stage, 'deploy/prepare-release')).prepareRelease(stage, commit, ancestors,
    require('../uma_tools/node_modules/esbuild'), path.join(root, 'uma_tools/node_modules'));
  // Do not serialize macOS extended attributes into Linux release packages.
  const tarOptions = process.platform === 'darwin' ? ['--no-xattrs'] : [];
  execFileSync('tar', [...tarOptions, '-czf', target, '-C', stage, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  console.log(target);
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
