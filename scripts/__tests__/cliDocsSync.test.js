'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const { planReferenceCopy } = require('../lib/cliDocs/sync');
const { isIgnoredByMintlify, readMintIgnoreEntries } = require('../lib/mintIgnore');
const { collectNavigationEntries } = require('../lib/navigationCoverage');

describe('planReferenceCopy', () => {
  it('writes what is new or different, removes what the CLI dropped, and leaves the rest', () => {
    const plan = planReferenceCopy({
      cliPages: { 'b.mdx': 'changed', 'a.mdx': 'new', 'same.mdx': 'x' },
      sitePages: { 'b.mdx': 'old', 'same.mdx': 'x', 'gone.mdx': 'y' },
    });
    assert.deepEqual(plan, { write: ['a.mdx', 'b.mdx'], remove: ['gone.mdx'] });
  });

  it('plans nothing when the copy is the reference', () => {
    assert.deepEqual(planReferenceCopy({ cliPages: { 'a.mdx': 'x' }, sitePages: { 'a.mdx': 'x' } }), { write: [], remove: [] });
  });
});

// The copy of the command reference in docs/cli/commands is data for the scripts, not pages of the site. The sync keeps the files
// current; nothing may bring the pages back into the navigation, and the old addresses lead to the page written by hand.
describe('the command reference on this site', () => {
  const docsRoot = path.resolve(__dirname, '../..');
  const docsConfig = JSON.parse(fs.readFileSync(path.join(docsRoot, 'docs.json'), 'utf8'));
  const referenceFiles = fs.readdirSync(path.join(docsRoot, 'docs/cli/commands')).filter((name) => name.endsWith('.mdx'));

  it('is on disk, because the CLI tab of the endpoint pages, the check of the Quickstart prompt and the numbers are read from it', () => {
    assert.ok(referenceFiles.includes('index.mdx'));
    assert.ok(referenceFiles.some((name) => /^api-.+\.mdx$/.test(name)));
    assert.ok(referenceFiles.includes('mcp.mdx'));
  });

  it('is left out of the site by .mintignore, every file of it', () => {
    const entries = readMintIgnoreEntries(docsRoot);
    for (const name of referenceFiles) {
      assert.ok(isIgnoredByMintlify(`docs/cli/commands/${name}`, entries), `docs/cli/commands/${name} is published: .mintignore should list docs/cli/commands/`);
    }
  });

  it('is not listed in the navigation, and there is no group for it', () => {
    const listedPages = collectNavigationEntries(docsConfig.navigation).pages.map((entry) => entry.page);
    assert.deepEqual(listedPages.filter((page) => page.startsWith('docs/cli/commands')), []);
    assert.ok(!JSON.stringify(docsConfig.navigation).includes('Command reference'), 'the group "Command reference" is gone');
  });

  it('has its old addresses redirected to the page "Find a command", which the navigation lists', () => {
    const destination = '/docs/cli/find-a-command';
    const redirectsBySource = new Map(docsConfig.redirects.map((redirect) => [redirect.source, redirect.destination]));

    assert.equal(redirectsBySource.get('/docs/cli/commands'), destination, 'the address of the index');
    assert.equal(redirectsBySource.get('/docs/cli/commands/:slug*'), destination, 'the address of every page below it');

    const listedPages = collectNavigationEntries(docsConfig.navigation).pages.map((entry) => `/${entry.page}`);
    assert.ok(listedPages.includes(destination), 'the page the redirects lead to is in the navigation');
    assert.ok(fs.existsSync(path.join(docsRoot, 'docs/cli/find-a-command.mdx')), 'and it is a file');
  });

  it('is described by a page that closes the CLI group of the navigation', () => {
    const findGroup = (node) => {
      if (Array.isArray(node)) return node.map(findGroup).find(Boolean);
      if (node && typeof node === 'object') return node.group === 'CLI' ? node : Object.values(node).map(findGroup).find(Boolean);
      return undefined;
    };
    const cliGroup = findGroup(docsConfig.navigation);
    assert.ok(cliGroup, 'the navigation has a group CLI');
    assert.equal(cliGroup.pages.at(-1), 'docs/cli/find-a-command');
    assert.ok(cliGroup.pages.every((page) => typeof page === 'string'), 'the group has no sub-group left: the pages are the four guides and "Find a command"');
  });
});
