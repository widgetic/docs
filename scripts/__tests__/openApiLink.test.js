'use strict';

/**
 * Tests for the links to the OpenAPI description (`openapi/widgetic-api-public.json`) that the pages carry.
 *
 * The published site serves the file at `/openapi/widgetic-api-public.json`, but the preview of `npm run dev` does not serve JSON files
 * and answers 404, so a page that links to that address "goes nowhere" for whoever reads it in the preview, and on a site that has not
 * been deployed yet. The pages link the file at its address on GitHub instead (the repository is public, and the file is the one
 * `npm run sync-openapi` keeps up to date), which opens from the preview and from the published site alike. These tests keep it that way:
 * every link to the description is that address, and that address names a file this repository has.
 *
 * Run with: node --test scripts/__tests__/openApiLink.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { DOCS_ROOT, listMdxFilesIn } = require('../lib/sdkDocs/pageFiles');
const { isIgnoredByMintlify, readMintIgnoreEntries } = require('../lib/mintIgnore');

const DESCRIPTION_FILE = 'openapi/widgetic-api-public.json';
const GITHUB_REPOSITORY = 'widgetic/docs';
const PUBLISHED_BRANCH = 'main';
const DESCRIPTION_URL = `https://raw.githubusercontent.com/${GITHUB_REPOSITORY}/${PUBLISHED_BRANCH}/${DESCRIPTION_FILE}`;

/** The folders whose pages the site shows. */
const PAGE_FOLDERS = ['docs', 'api-reference', 'resources', 'snippets'];

/** Every address in a page that ends in the file name of the description: a link, a card or a bare URL. */
const ADDRESS_OF_DESCRIPTION_PATTERN = /(?:https?:\/\/[^\s"'`<>()[\]]*|\/[^\s"'`<>()[\]]*)widgetic-api-public\.json/g;

/** The pages of the site, as paths from the root of the repository: the ones `.mintignore` leaves out are not on the site. */
function listPublishedPages() {
  const ignoreEntries = readMintIgnoreEntries(DOCS_ROOT);
  return PAGE_FOLDERS.flatMap((folder) => listMdxFilesIn(path.join(DOCS_ROOT, folder)))
    .map((absolutePath) => path.relative(DOCS_ROOT, absolutePath))
    .filter((relativePath) => !isIgnoredByMintlify(relativePath, ignoreEntries));
}

/** The addresses of the description that a page links to (an address only written down, in a table cell, is not a link). */
function linksToDescription(pageText) {
  const links = [];
  for (const match of pageText.matchAll(ADDRESS_OF_DESCRIPTION_PATTERN)) {
    const before = pageText.slice(Math.max(0, match.index - 6), match.index);
    // `[text](address)` and `href="address"` are links.
    if (before.endsWith('](') || /href=["']$/.test(before)) links.push(match[0]);
  }
  return links;
}

test('the address of the description names a file this repository has', () => {
  assert.ok(
    fs.existsSync(path.join(DOCS_ROOT, DESCRIPTION_FILE)),
    `${DESCRIPTION_FILE} is not in the repository, so ${DESCRIPTION_URL} opens nothing`
  );
});

test('the README names the address the pages link the description at', () => {
  const readme = fs.readFileSync(path.join(DOCS_ROOT, 'README.md'), 'utf8');
  assert.ok(readme.includes(DESCRIPTION_URL), `README.md has to name ${DESCRIPTION_URL}, and why the pages do not link /${DESCRIPTION_FILE}`);
});

test('every link to the description is the address on GitHub, never the path the preview cannot serve', () => {
  const problems = [];
  let linkCount = 0;
  for (const pagePath of listPublishedPages()) {
    const pageText = fs.readFileSync(path.join(DOCS_ROOT, pagePath), 'utf8');
    for (const link of linksToDescription(pageText)) {
      linkCount += 1;
      if (link !== DESCRIPTION_URL) problems.push(`${pagePath} links ${link}; use ${DESCRIPTION_URL}`);
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(linkCount >= 4, `the API reference, the SDK overview and the changelog link the description: found ${linkCount} links`);
});

test('a link is told from an address that is only written down', () => {
  const links = `See [the file](${DESCRIPTION_URL}) and <Card href="/openapi/widgetic-api-public.json">.`;
  assert.deepEqual(linksToDescription(links), [DESCRIPTION_URL, '/openapi/widgetic-api-public.json']);
  const written = '| `https://docs.widgetic.com/openapi/widgetic-api-public.json` | The description |';
  assert.deepEqual(linksToDescription(written), []);
});
