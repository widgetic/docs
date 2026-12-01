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
const os = require('os');
const path = require('path');

const { isIgnoredByMintlify, parseMintIgnore, readMintIgnoreEntries } = require('../lib/mintIgnore');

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

test('.mintignore leaves out the command reference the CLI generates: it is data for the scripts, and the site has one page about commands', () => {
  assert.ok(
    readIgnoredFolders().includes('docs/cli/commands'),
    'docs/cli/commands/ must be a line of .mintignore: the 17 generated pages repeat the API reference and are not published (docs/cli/find-a-command.mdx is the page that points to the commands)',
  );
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The reader the scripts share
// ---------------------------------------------------------------------------------------------------------------------------------

test('the entries of a .mintignore are its lines, without comments, blank lines, wildcards and negations', () => {
  const text = '# What the site leaves out\nscripts/\n\n  openapi/sdk-registry.json  \nopenapi/*.private.json\n!scripts/keep.mdx\n./docs/cli/commands/\r\n/notes/\n';
  assert.deepEqual(parseMintIgnore(text), ['scripts/', 'openapi/sdk-registry.json', 'docs/cli/commands/', 'notes/']);
});

test('a file is left out when it is listed, or when a folder that is listed holds it', () => {
  const entries = ['scripts/', 'openapi/sdk-registry.json', 'docs/cli/commands/'];
  assert.equal(isIgnoredByMintlify('scripts/check-all.js', entries), true);
  assert.equal(isIgnoredByMintlify('docs/cli/commands/index.mdx', entries), true);
  assert.equal(isIgnoredByMintlify('docs/cli/commands/nested/api-widgets.mdx', entries), true);
  assert.equal(isIgnoredByMintlify('openapi/sdk-registry.json', entries), true);
  assert.equal(isIgnoredByMintlify(['docs', 'cli', 'commands', 'mcp.mdx'].join(path.sep), entries), true);

  // The page that sits beside the folder, a folder that only starts with the same letters, and a file with a longer name are published.
  assert.equal(isIgnoredByMintlify('docs/cli/find-a-command.mdx', entries), false);
  assert.equal(isIgnoredByMintlify('docs/cli/commands.mdx', entries), false);
  assert.equal(isIgnoredByMintlify('docs/cli/commands-old/index.mdx', entries), false);
  assert.equal(isIgnoredByMintlify('openapi/sdk-registry.json.bak', entries), false);
  assert.equal(isIgnoredByMintlify('docs/introduction.mdx', []), false);
});

test('a repository with no .mintignore leaves nothing out', () => {
  const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mintignore-test-'));
  try {
    assert.deepEqual(readMintIgnoreEntries(emptyRoot), []);
    fs.writeFileSync(path.join(emptyRoot, '.mintignore'), '# one\nscripts/\n');
    assert.deepEqual(readMintIgnoreEntries(emptyRoot), ['scripts/']);
  } finally {
    fs.rmSync(emptyRoot, { recursive: true, force: true });
  }
});
