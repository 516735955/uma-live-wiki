'use strict';
const fs = require('fs');
const path = require('path');

function writeJournal(directory, changes) {
  const file = path.join(directory, 'changes.json');
  const temporary = file + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(changes));
  fs.renameSync(temporary, file);
}

module.exports = { writeJournal };
