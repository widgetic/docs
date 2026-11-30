'use strict';

/**
 * Tests for the links from these docs to the dashboard: "Get an API key" opens the API keys page of the settings, not the sign-up page, and
 * every page that tells you to make a key links to that same address.
 *
 * The address is workspace-free on purpose: the settings are a dialog over a page of a workspace (`/workspaces/<workspace>/home?settings=api-keys`),
 * and a reader's workspace is not known here. `/workspaces` opens the workspace the person used last, else the first one they have, and keeps
 * `?settings=api-keys` on the way (the site does this in `src/routes/(authenticated)/workspaces/+page.ts`), so the dialog opens on the API keys.
 * The dashboard is on widgetic.com itself: the old address on the `app` subdomain is gone (`check-forbidden-text` keeps it out of the repository).
 *
 * Run with: node --test scripts/__tests__/dashboardLinks.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const REPOSITORY_ROOT = path.resolve(__dirname, '../..');
const API_KEYS_ADDRESS = 'https://widgetic.com/workspaces?settings=api-keys';
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '.cursor', 'scripts', 'openapi', 'fonts', 'brand']);

/** Every page, snippet and the agent skill of the site: the files a reader (or an agent) is shown. */
function listReaderFiles(folder = REPOSITORY_ROOT) {
  const files = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    if (SKIPPED_FOLDERS.has(entry.name)) continue;
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory()) files.push(...listReaderFiles(entryPath));
    else if (entry.name.endsWith('.mdx') || entry.name === 'skill.md') files.push(entryPath);
  }
  return files;
}

test('the "Get an API key" button opens the API keys page of the dashboard, not the sign-up page', () => {
  const docsConfig = JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, 'docs.json'), 'utf8'));
  assert.equal(docsConfig.navbar.primary.label, 'Get an API key');
  assert.equal(docsConfig.navbar.primary.href, API_KEYS_ADDRESS);
});

test('every address of the settings in the pages is the API keys page, written one way', () => {
  const settingsAddresses = [];
  for (const file of listReaderFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/https:\/\/widgetic\.com\/[^\s)"'`<>]*\?[^\s)"'`<>]*settings=[^\s)"'`<>]*/g)) {
      settingsAddresses.push({ file: path.relative(REPOSITORY_ROOT, file), address: match[0].replace(/[.,;;]+$/, '') });
    }
  }
  assert.ok(settingsAddresses.length >= 5, 'the pages that tell you to make a key link to the page where you make it');
  for (const { file, address } of settingsAddresses) {
    assert.equal(address, API_KEYS_ADDRESS, `${file} links to a settings page other than the API keys, or writes the address another way`);
  }
});

test('the entry points that tell you to make a key link to the API keys page', () => {
  for (const relativeFile of ['docs/introduction.mdx', 'docs/quickstart.mdx', 'docs/sdks/getting-started.mdx', 'docs/api-keys.mdx', 'docs/cli/getting-started.mdx', 'docs/agents/authentication.mdx', 'skill.md']) {
    const text = fs.readFileSync(path.join(REPOSITORY_ROOT, relativeFile), 'utf8');
    assert.ok(text.includes(API_KEYS_ADDRESS), `${relativeFile} tells the reader to make a key but does not link to where`);
  }
});

test('no page sends a reader who wants a key to the sign-up page', () => {
  for (const file of listReaderFiles()) {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      if (/api key/i.test(line) && line.includes('widgetic.com/signup') && /get an? (api )?key|make a key|create a key/i.test(line)) {
        assert.fail(`${path.relative(REPOSITORY_ROOT, file)} sends a reader who wants a key to the sign-up page: ${line.trim()}`);
      }
    }
  }
});
