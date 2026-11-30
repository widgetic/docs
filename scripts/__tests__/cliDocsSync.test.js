'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const { orderReferencePages, planReferenceCopy, updateReferenceNavigation } = require('../lib/cliDocs/sync');

const NAVIGATION = `{
  "navigation": {
    "groups": [
      {
        "group": "CLI",
        "pages": [
          "docs/cli/getting-started",
          {
            "group": "Command reference",
            "pages": [
              "docs/cli/commands/index",
              "docs/cli/commands/api-widgets",
              "docs/cli/commands/mcp"
            ]
          }
        ]
      },
      {
        "group": "Other",
        "pages": ["docs/other", "docs/more"]
      }
    ]
  }
}
`;

describe('orderReferencePages', () => {
  it('puts the index first, the groups of the REST API by name, and the rest after them', () => {
    assert.deepEqual(orderReferencePages(['mcp.mdx', 'api-widgets.mdx', 'index.mdx', 'api-canvases.mdx', 'auth.mdx']), [
      'docs/cli/commands/index',
      'docs/cli/commands/api-canvases',
      'docs/cli/commands/api-widgets',
      'docs/cli/commands/auth',
      'docs/cli/commands/mcp',
    ]);
  });
});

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

describe('updateReferenceNavigation', () => {
  const pages = ['docs/cli/commands/index', 'docs/cli/commands/api-widgets', 'docs/cli/commands/mcp'];

  it('leaves the text as it is when the group already lists the pages', () => {
    assert.equal(updateReferenceNavigation(NAVIGATION, pages), NAVIGATION);
  });

  it('adds and removes pages and changes nothing else in the file', () => {
    const updated = updateReferenceNavigation(NAVIGATION, ['docs/cli/commands/index', 'docs/cli/commands/api-canvases', 'docs/cli/commands/api-widgets']);
    assert.ok(updated.includes('              "docs/cli/commands/api-canvases",\n'));
    assert.ok(!updated.includes('commands/mcp'));
    assert.ok(updated.includes('"pages": ["docs/other", "docs/more"]'), 'a list on one line is not rewritten');
    // The same text when the list is put back.
    assert.equal(updateReferenceNavigation(updated, pages), NAVIGATION);
    assert.doesNotThrow(() => JSON.parse(updated));
  });

  it('writes no comma after the last page', () => {
    assert.match(updateReferenceNavigation(NAVIGATION, ['docs/cli/commands/index']), /"docs\/cli\/commands\/index"\n\s*\]/);
  });

  it('says what changed when the group is not there', () => {
    assert.throws(() => updateReferenceNavigation('{"navigation": {}}', pages), /no group "Command reference"/);
  });
});

describe('the real navigation', () => {
  const docsRoot = path.resolve(__dirname, '../..');

  it('lists exactly the pages of the reference, in the order the sync writes them', () => {
    const navigationText = fs.readFileSync(path.join(docsRoot, 'docs.json'), 'utf8');
    const fileNames = fs.readdirSync(path.join(docsRoot, 'docs/cli/commands')).filter((name) => name.endsWith('.mdx'));
    assert.equal(updateReferenceNavigation(navigationText, orderReferencePages(fileNames)), navigationText);
  });
});
