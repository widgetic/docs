'use strict';

/**
 * Tests for the link check (`scripts/lib/linkValidation.js`, run by `npm run validate-links`).
 *
 * Run with: node --test scripts/__tests__/linkValidation.test.js
 *
 * A check that has only ever passed proves nothing, so each kind of broken link the check promises
 * to report is written into a small docs folder here, and the message is asserted.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractLinks, resolveInternalLink, splitLink, suggestAnchors, validateLinks } = require('../lib/linkValidation');

/** A docs folder with the given files, removed when the test ends */
function makeDocsFolder(t, files) {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'link-validation-'));
  t.after(() => fs.rmSync(docsRoot, { recursive: true, force: true }));

  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(docsRoot, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }
  return docsRoot;
}

test('extractLinks reads Markdown links and href attributes, and leaves out external ones', () => {
  const content = [
    '[a page](/docs/one) and [another](./two#part) and [a title](/docs/three "The title")',
    '<Card title="x" href="/docs/four">text</Card>',
    "<a href='/docs/five'>five</a>",
    '[outside](https://example.com/page#x) [mail](mailto:a@b.c) [protocol relative](//cdn.example.com/x)',
    '[just a hash](#)',
  ].join('\n');

  assert.deepEqual(extractLinks(content), [
    '/docs/one',
    './two#part',
    '/docs/three',
    '/docs/four',
    '/docs/five',
  ]);
});

test('extractLinks leaves out links inside code blocks, which are examples', () => {
  const content = ['[real](/docs/real)', '```md', '[example](/docs/not-a-link)', '```'].join('\n');

  assert.deepEqual(extractLinks(content), ['/docs/real']);
});

test('splitLink separates the page, the query and the anchor, and decodes the anchor', () => {
  assert.deepEqual(splitLink('/docs/page#anchor'), { pagePath: '/docs/page', anchor: 'anchor' });
  assert.deepEqual(splitLink('/docs/page?x=1#anchor'), { pagePath: '/docs/page', anchor: 'anchor' });
  assert.deepEqual(splitLink('#only-anchor'), { pagePath: '', anchor: 'only-anchor' });
  assert.deepEqual(splitLink('/docs/page'), { pagePath: '/docs/page', anchor: '' });
  assert.deepEqual(splitLink('/docs/page#it%E2%80%99s'), { pagePath: '/docs/page', anchor: 'it’s' });
  assert.deepEqual(splitLink('/docs/page#100%'), { pagePath: '/docs/page', anchor: '100%' });
});

test('resolveInternalLink finds pages the way Mintlify serves them', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'docs/guide.mdx': '# Guide',
    'docs/section/index.mdx': '# Section',
    'docs/section/child.mdx': '# Child',
    'brand/logo.svg': '<svg/>',
  });

  const resolve = (pagePath, fromFile = 'docs/guide.mdx') => resolveInternalLink({ pagePath, fromFile, docsRoot });

  assert.equal(resolve('/docs/guide'), path.join(docsRoot, 'docs/guide.mdx'));
  assert.equal(resolve('/docs/section'), path.join(docsRoot, 'docs/section/index.mdx'));
  assert.equal(resolve('./section/child'), path.join(docsRoot, 'docs/section/child.mdx'));
  assert.equal(resolve('../guide', 'docs/section/child.mdx'), path.join(docsRoot, 'docs/guide.mdx'));
  assert.equal(resolve('/brand/logo.svg'), path.join(docsRoot, 'brand/logo.svg'));
  assert.equal(resolve('', 'docs/guide.mdx'), path.join(docsRoot, 'docs/guide.mdx'));
  assert.equal(resolve('/docs/missing'), null);
});

test('suggestAnchors offers the anchors that start like the missing one', () => {
  const available = ['set-up-a-webhook', 'what-a-call-looks-like', 'rotate-the-secret', 'see-what-was-sent'];

  assert.deepEqual(suggestAnchors('set-up-webhook', available), ['set-up-a-webhook']);
  assert.deepEqual(suggestAnchors('nothing-alike', available), []);
});

test('validateLinks passes when every page and every anchor exists', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'docs/a.mdx': [
      '## First heading',
      '[to b](/docs/b#second-heading) [same page](#first-heading)',
      '<Card href="/docs/b">card</Card> [image](/brand/logo.svg#ignored)',
    ].join('\n'),
    'docs/b.mdx': '## Second heading\n[back](/docs/a#first-heading)\n',
    'brand/logo.svg': '<svg/>',
  });

  const result = validateLinks({ docsRoot });

  assert.deepEqual(result.errors, []);
  assert.equal(result.fileCount, 2);
  assert.equal(result.linkCount, 5);
  assert.equal(result.anchorCount, 3);
});

test('validateLinks reports a page that does not exist', (t) => {
  const docsRoot = makeDocsFolder(t, { 'docs/a.mdx': '[gone](/docs/gone)\n' });

  const { errors } = validateLinks({ docsRoot });

  assert.deepEqual(errors, [{ file: 'docs/a.mdx', link: '/docs/gone', message: 'Link target not found' }]);
});

test('validateLinks reports an anchor that does not exist, and offers the nearest ones', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'docs/a.mdx': '[renamed](/docs/b#answer-and-retry)\n',
    'docs/b.mdx': '## Answer and retries\n',
  });

  const { errors } = validateLinks({ docsRoot });

  assert.equal(errors.length, 1);
  assert.equal(errors[0].file, 'docs/a.mdx');
  assert.equal(errors[0].link, '/docs/b#answer-and-retry');
  assert.equal(
    errors[0].message,
    'Anchor "#answer-and-retry" not found in docs/b.mdx. Did you mean #answer-and-retries?',
  );
});

test('validateLinks reports a same-page anchor that does not exist', (t) => {
  const docsRoot = makeDocsFolder(t, { 'docs/a.mdx': '## Real\n[broken](#imaginary)\n' });

  const { errors } = validateLinks({ docsRoot });

  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /^Anchor "#imaginary" not found in docs\/a\.mdx\./);
});

test('validateLinks counts the headings of a snippet as headings of the page that shows it', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'docs/a.mdx': "import Events from '/snippets/events.mdx';\n\n## Own heading\n\n<Events />\n",
    'docs/b.mdx': '[into the snippet](/docs/a#how-the-events-behave) [not in the page](/docs/a#unused-heading)\n',
    'snippets/events.mdx': '## How the events behave\n',
    'snippets/unused.mdx': '## Unused heading\n',
  });

  const { errors } = validateLinks({ docsRoot });

  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /^Anchor "#unused-heading" not found in docs\/a\.mdx\./);
});

test('validateLinks checks the links inside snippets too', (t) => {
  const docsRoot = makeDocsFolder(t, { 'snippets/events.mdx': '[gone](/docs/gone)\n' });

  const { errors } = validateLinks({ docsRoot });

  assert.deepEqual(errors, [{ file: 'snippets/events.mdx', link: '/docs/gone', message: 'Link target not found' }]);
});

test('validateLinks follows an anchor written with an encoded character', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'docs/a.mdx': "[apostrophe](/docs/b#it%E2%80%99s-here)\n",
    'docs/b.mdx': "## It's here\n",
  });

  assert.deepEqual(validateLinks({ docsRoot }).errors, []);
});
