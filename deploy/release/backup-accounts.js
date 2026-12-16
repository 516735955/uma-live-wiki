'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');

async function snapshotAccountDatabase(source, target) {
  const file = path.resolve(target);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(file), '.accounts-snapshot-' + randomUUID());
  const db = new DatabaseSync(path.resolve(source), { readOnly: true, timeout: 1000 });
  try {
    fs.closeSync(fs.openSync(temp, 'wx', 0o600));
    await backup(db, temp);
    const copy = new DatabaseSync(temp, { readOnly: true });
    try {
      if (copy.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
          !copy.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='users'").get()) {
        throw new Error('Invalid account database snapshot');
      }
    } finally { copy.close(); }
    fs.linkSync(temp, file);
  } finally {
    db.close();
    fs.rmSync(temp, { force: true });
  }
}

if (require.main === module) {
  const [source, target] = process.argv.slice(2);
  if (!source || !target) {
    console.error('Usage: node deploy/release/backup-accounts.js SOURCE.sqlite TARGET.sqlite');
    process.exitCode = 2;
  } else {
    snapshotAccountDatabase(source, target).catch(error => {
      console.error('Account backup failed:', error.code || error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = { snapshotAccountDatabase };
