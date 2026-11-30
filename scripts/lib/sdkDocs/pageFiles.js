'use strict';

/** Walking the MDX files of the docs repository, for the scripts that read what the pages say. */

const fs = require('fs');
const path = require('path');

const DOCS_ROOT = path.resolve(__dirname, '../../..');

/** Every `.mdx` file below a folder, as absolute paths in a fixed order; none when the folder does not exist. */
function listMdxFilesIn(directory) {
  const files = [];
  const visit = (currentDirectory) => {
    if (!fs.existsSync(currentDirectory)) return;
    const entries = fs.readdirSync(currentDirectory, { withFileTypes: true }).sort((first, second) => first.name.localeCompare(second.name));
    for (const entry of entries) {
      const entryPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else if (entry.name.endsWith('.mdx')) files.push(entryPath);
    }
  };
  visit(directory);
  return files;
}

module.exports = { DOCS_ROOT, listMdxFilesIn };
