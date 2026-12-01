'use strict';

/**
 * What `.mintignore` leaves out of the site, as the scripts of this repository need to know it.
 *
 * Mintlify does not publish a file that `.mintignore` lists (the file has the syntax of `.gitignore`), so such a file is not a page: no
 * address leads to it, and the navigation does not list it. The repository keeps files there on purpose: the maintenance scripts, the
 * snapshots of the registries, and the command reference that the CLI generates (`docs/cli/commands`), which is data for the CLI tab of
 * the API reference, for the check of the Quickstart prompt and for the numbers of the CLI in `docs.json`, and not something a reader opens.
 *
 * Only what this repository uses is read: whole files and whole folders from the root (a line that ends in a slash is a folder). A line
 * with a wildcard or a negation is left out, never guessed at.
 *
 * The functions that read are pure; `readMintIgnoreEntries` is the one that touches the disk.
 */

const fs = require('fs');
const path = require('path');

/**
 * The entries of the text of a `.mintignore`: its lines without the comments, the blank lines and the patterns with a wildcard.
 * @param {string} text
 * @returns {string[]} e.g. ["scripts/", "openapi/sdk-registry.json", "docs/cli/commands/"]
 */
function parseMintIgnore(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#') && !/[*?[\]!]/.test(line))
    .map((line) => line.replace(/^\.?\//, ''));
}

/**
 * Whether Mintlify leaves a file out of the site.
 * @param {string} relativePath the path from the root of the repository, with slashes (`docs/cli/commands/index.mdx`)
 * @param {string[]} entries what `parseMintIgnore` returned
 * @returns {boolean}
 */
function isIgnoredByMintlify(relativePath, entries) {
  const normalizedPath = relativePath.split(path.sep).join('/').replace(/^\.?\//, '');
  return entries.some((entry) => normalizedPath === entry || (entry.endsWith('/') && normalizedPath.startsWith(entry)));
}

/**
 * The entries of the `.mintignore` of a repository, or none when it has no such file.
 * @param {string} rootDirectory the folder that holds `docs.json`
 * @returns {string[]}
 */
function readMintIgnoreEntries(rootDirectory) {
  const ignorePath = path.join(rootDirectory, '.mintignore');
  if (!fs.existsSync(ignorePath)) return [];
  try {
    return parseMintIgnore(fs.readFileSync(ignorePath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${ignorePath}: ${error.message}`);
  }
}

module.exports = { isIgnoredByMintlify, parseMintIgnore, readMintIgnoreEntries };
