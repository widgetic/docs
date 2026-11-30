'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const { orderReferencePages, planReferenceCopy, rewritePinnedVersions, updateReferenceNavigation } = require('../lib/cliDocs/sync');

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

describe('rewritePinnedVersions', () => {
  const page = [
    'The package (current release **0.1.15**) is one command.',
    '',
    '    [ok]   CLI         @widgetic/cli/0.1.15 on Node 22.14.0 (linux)',
    '',
    'In CI: `npm install -g @widgetic/cli@0.1.15`.',
    '',
    'Update now? (runs `npm install -g @widgetic/cli@0.2.0`) [y/N]',
  ].join('\n');

  it('writes the release in every place that pins one and counts them', () => {
    const { text, changes } = rewritePinnedVersions(page, '0.1.16');
    assert.equal(changes, 3);
    assert.match(text, /current release \*\*0\.1\.16\*\*/);
    assert.match(text, /@widgetic\/cli\/0\.1\.16 on Node/);
    assert.match(text, /In CI: `npm install -g @widgetic\/cli@0\.1\.16`/);
  });

  it('leaves the example of the question the CLI asks', () => {
    assert.match(rewritePinnedVersions(page, '0.1.16').text, /\(runs `npm install -g @widgetic\/cli@0\.2\.0`\)/);
  });

  it('changes nothing when the release is the one already written', () => {
    const { text, changes } = rewritePinnedVersions(rewritePinnedVersions(page, '0.1.16').text, '0.1.16');
    assert.equal(changes, 0);
    assert.equal(text, rewritePinnedVersions(page, '0.1.16').text);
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
