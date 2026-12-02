'use strict';

/**
 * The files the variables of the site live in and are used in, read and written on the disk: docs.json, and the pages and snippets that
 * name a variable. The rules are pure (`docsVariables.js`); this is the part that touches the file system, kept small so it reads at a glance.
 */

const fs = require('fs');
const path = require('path');

const { describeVariableChanges, readVariables, setVariables } = require('./docsVariables');
const { listMdxFilesIn } = require('./sdkDocs/pageFiles');

const DOCS_ROOT = path.resolve(__dirname, '../..');

/** docs.json, relative to the docs repository. */
const DOCS_JSON_PATH = 'docs.json';

/** The folders whose `.mdx` files are a page or a snippet of the site. */
const PAGE_FOLDERS = ['docs', 'api-reference', 'resources', 'snippets'];

/** The text of docs.json, or an error that says what is wrong. */
function readDocsJsonText(docsRoot = DOCS_ROOT) {
  const absolutePath = path.join(docsRoot, DOCS_JSON_PATH);
  try {
    return fs.readFileSync(absolutePath, 'utf8');
  } catch (error) {
    throw new Error(`Could not read ${DOCS_JSON_PATH}: ${error.message}`);
  }
}

/** The variables of docs.json. */
function readSiteVariables(docsRoot = DOCS_ROOT) {
  return readVariables(readDocsJsonText(docsRoot));
}

/**
 * Sets `ownedVariables` in docs.json and keeps every other variable. Nothing is written when nothing changes.
 *
 * @returns {{ changes: string[], total: number }} what was changed (`cliVersion (0.1.16 → 0.1.17)`), and how many variables docs.json has
 */
function writeSiteVariables(ownedVariables, docsRoot = DOCS_ROOT) {
  const currentText = readDocsJsonText(docsRoot);
  const before = readVariables(currentText);
  const updatedText = setVariables(currentText, ownedVariables);
  if (updatedText !== currentText) fs.writeFileSync(path.join(docsRoot, DOCS_JSON_PATH), updatedText);
  const after = readVariables(updatedText);
  return { changes: describeVariableChanges(before, after), total: Object.keys(after).length };
}

/** The text of every page and snippet of the site, by its path relative to the docs repository (`docs/cli/getting-started.mdx`). */
function readSitePages(docsRoot = DOCS_ROOT) {
  const pages = {};
  for (const folder of PAGE_FOLDERS) {
    for (const absolutePath of listMdxFilesIn(path.join(docsRoot, folder))) {
      pages[path.relative(docsRoot, absolutePath).split(path.sep).join('/')] = fs.readFileSync(absolutePath, 'utf8');
    }
  }
  return pages;
}

module.exports = { DOCS_JSON_PATH, DOCS_ROOT, PAGE_FOLDERS, readDocsJsonText, readSitePages, readSiteVariables, writeSiteVariables };
