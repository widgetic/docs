'use strict';

/**
 * Tests for `.mintignore`: Mintlify adds every `.js` file of the project to every page of the site, so a script that is not left out
 * of the build is downloaded and run by every visitor. (The maintenance scripts of this repository once were, on the live site.)
 *
 * Run with: node --test scripts/__tests__/mintignore.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const REPOSITORY_ROOT = path.resolve(__dirname, '../..');

/** Folders Mintlify leaves out without being asked (https://www.mintlify.com/docs/organize/mintignore#default-ignored-patterns). */
const IGNORED_BY_DEFAULT = new Set(['.git', '.github', '.claude', '.agents', '.idea', '.vscode', '.cursor', 'node_modules']);

/** The folder patterns of `.mintignore` (`scripts/`): the lines that end in a slash and use no wildcard. */
function readIgnoredFolders() {
  const ignoreText = fs.readFileSync(path.join(REPOSITORY_ROOT, '.mintignore'), 'utf8');
  return ignoreText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && line.endsWith('/') && !/[*?!]/.test(line))
    .map((line) => line.replace(/\/$/, ''));
}

/** Every `.js` file of the project, as a path from its root, outside the folders Mintlify ignores by default. */
function listJavaScriptFiles(folder = REPOSITORY_ROOT) {
  const files = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (IGNORED_BY_DEFAULT.has(entry.name)) continue;
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory()) files.push(...listJavaScriptFiles(entryPath));
    else if (entry.name.endsWith('.js')) files.push(path.relative(REPOSITORY_ROOT, entryPath));
  }
  return files;
}

test('.mintignore leaves the scripts folder out of the site', () => {
  assert.ok(readIgnoredFolders().includes('scripts'), 'scripts/ must be a line of .mintignore, or every page loads the maintenance scripts');
});

test('every JavaScript file of the project is in a folder .mintignore leaves out', () => {
  const ignoredFolders = readIgnoredFolders();
  const published = listJavaScriptFiles().filter((file) => !ignoredFolders.some((folder) => file === folder || file.startsWith(`${folder}${path.sep}`)));
  assert.deepEqual(published, [], `these .js files would be added to every page of the site; move them or list their folder in .mintignore:\n  ${published.join('\n  ')}`);
});
