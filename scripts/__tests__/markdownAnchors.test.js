'use strict';

/**
 * Tests for the anchors of a page (`scripts/lib/markdownAnchors.js`).
 *
 * Run with: node --test scripts/__tests__/markdownAnchors.test.js
 *
 * The expected ids are not guesses: each one was read from the page Mintlify rendered for a heading
 * with that text (a probe page with every kind of punctuation, compared with the preview's HTML).
 * If Mintlify changes how it makes ids, run the probe again and correct the table below.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  collectAnchors,
  readOwnAnchors,
  readUsedSnippets,
  removeCodeBlocks,
  slugifyHeading,
} = require('../lib/markdownAnchors');

/** A docs folder with the given files, removed when the test ends */
function makeDocsFolder(t, files) {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-anchors-'));
  t.after(() => fs.rmSync(docsRoot, { recursive: true, force: true }));

  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(docsRoot, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }
  return docsRoot;
}

test('slugifyHeading makes the ids Mintlify renders', () => {
  const idsThatMintlifyRenders = [
    // Plain headings
    ['Mixed CASE Heading', 'mixed-case-heading'],
    ['Check a call', 'check-a-call'],
    // Punctuation that is removed without a gap
    ['Who Is This For?', 'who-is-this-for'],
    ['Content, Design and Embed', 'content-design-and-embed'],
    ['Step 2: Do it (fast)', 'step-2-do-it-fast'],
    ['a,b', 'ab'],
    ['a:b', 'ab'],
    ['a;b', 'ab'],
    ['a?b', 'ab'],
    // Dots, parentheses and runs of spaces and hyphens are one hyphen
    ['1. Number first', '1-number-first'],
    ['a.b', 'a-b'],
    ['a..b', 'a-b'],
    ['node.js', 'node-js'],
    ['v1.2.3 release', 'v1-2-3-release'],
    ['a(b)c', 'a-b-c'],
    ['a(b) c', 'a-b-c'],
    ['API Keys (Server-Side)', 'api-keys-server-side'],
    ['Resource Errors (404, 409, 410)', 'resource-errors-404-409-410'],
    ['foo - bar', 'foo-bar'],
    ['a - - b', 'a-b'],
    ['Double  space', 'double-space'],
    ['Ends with dot.', 'ends-with-dot'],
    ['Trailing hyphen -', 'trailing-hyphen'],
    ['- leading hyphen', 'leading-hyphen'],
    // Characters that stay
    ['Credits & Billing', 'credits-&-billing'],
    ['A/B tests', 'a/b-tests'],
    ['JavaScript/TypeScript', 'javascript/typescript'],
    ['100% sure', '100%-sure'],
    ['a+b=c', 'a+b=c'],
    ['Under_score and dot.dot', 'under_score-and-dot-dot'],
    ['Ünïcode and 日本語', 'ünïcode-and-日本語'],
    ['foo — bar', 'foo-—-bar'],
    ['a… b', 'a…-b'],
    // Straight quotes become curly ones before the id is made
    ["What's new?", 'what’s-new'],
    ['Quote "double" marks', 'quote-“double”-marks'],
    ["Straight 'single' quotes", 'straight-‘single’-quotes'],
    ['foo--bar', 'foo—bar'],
    // Emoji go, and the hyphens beside them stay
    ['Emoji 🚀 here', 'emoji--here'],
    ['a 🚀b', 'a-b'],
    // Markdown in a heading
    ['Use `webhook-id` and `x_y`', 'use-webhook-id-and-x_y'],
    ['[Link text](/docs/introduction) in heading', 'link-text-in-heading'],
    ['**Bold** and _italic_', 'bold-and-italic'],
    ['a * b', 'a-b'],
    ['<b>bold html</b>', 'bold-html'],
  ];

  for (const [headingText, expectedId] of idsThatMintlifyRenders) {
    assert.equal(slugifyHeading(headingText), expectedId, `the id of "${headingText}"`);
  }
});

test('removeCodeBlocks blanks fenced code and keeps the line count', () => {
  const source = ['Before', '```bash', '# not a heading', '```', 'After', '~~~', '## nor this', '~~~'].join('\n');
  const result = removeCodeBlocks(source);

  assert.equal(result.split('\n').length, source.split('\n').length);
  assert.ok(!result.includes('not a heading'));
  assert.ok(!result.includes('nor this'));
  assert.ok(result.includes('Before') && result.includes('After'));
});

test('removeCodeBlocks keeps a shorter fence inside a longer one as code', () => {
  const source = ['````md', '```', '## inside the inner fence', '```', '## still code', '````', '## real heading'].join('\n');
  const result = removeCodeBlocks(source);

  assert.ok(!result.includes('still code'));
  assert.ok(result.includes('real heading'));
});

test('readOwnAnchors lists the headings in order, and skips code', () => {
  const source = [
    '---',
    'title: A page',
    '---',
    '',
    '# The title',
    '## Set up a webhook',
    '```bash',
    '# a shell comment',
    '```',
    '### What a call looks like',
    '#### Closing hashes ####',
    '    ## four spaces make code, not a heading',
    '   ## three spaces are still a heading',
  ].join('\n');

  assert.deepEqual(readOwnAnchors(source), [
    'the-title',
    'set-up-a-webhook',
    'what-a-call-looks-like',
    'closing-hashes',
    'three-spaces-are-still-a-heading',
  ]);
});

test('readOwnAnchors numbers a repeated heading from 2, as Mintlify does', () => {
  const source = ['## Repeat', '## Other', '## Repeat', '## Repeat'].join('\n');

  assert.deepEqual(readOwnAnchors(source), ['repeat', 'other', 'repeat-2', 'repeat-3']);
});

test('readOwnAnchors lists ids a page writes itself', () => {
  const source = '<a id="custom-anchor"></a>\n\n<div id=\'second\'>text</div>\n\n```html\n<a id="in-code"></a>\n```\n';

  assert.deepEqual(readOwnAnchors(source), ['custom-anchor', 'second']);
});

test('readOwnAnchors does not make anchors of Step, Tab, Accordion or Card titles', () => {
  const source = [
    '<Steps>',
    '  <Step title="Make the key">text</Step>',
    '</Steps>',
    '<Tabs><Tab title="Python">text</Tab></Tabs>',
    '<Accordion title="API Key Management">text</Accordion>',
    '<Card title="Verify signatures" href="/x">text</Card>',
  ].join('\n');

  assert.deepEqual(readOwnAnchors(source), []);
});

test('readUsedSnippets lists the snippets a page imports and shows', () => {
  const source = [
    "import ShownSnippet from '/snippets/shown.mdx';",
    "import UnusedSnippet from '/snippets/unused.mdx';",
    "import { someNumber } from '/snippets/numbers.mdx';",
    '',
    '<ShownSnippet />',
    '',
    '```mdx',
    '<UnusedSnippet />',
    '```',
  ].join('\n');

  assert.deepEqual(readUsedSnippets(source), ['/snippets/shown.mdx']);
});

test('collectAnchors adds the headings of the snippets a page shows, nested ones included', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'snippets/outer.mdx': "import InnerSnippet from '/snippets/inner.mdx';\n\n## Outer heading\n\n<InnerSnippet />\n",
    'snippets/inner.mdx': '## Inner heading\n',
    'snippets/unused.mdx': '## Unused heading\n',
  });
  const source = [
    "import OuterSnippet from '/snippets/outer.mdx';",
    "import UnusedSnippet from '/snippets/unused.mdx';",
    '',
    '## Own heading',
    '',
    '<OuterSnippet />',
  ].join('\n');

  const anchors = collectAnchors({ source, docsRoot });

  assert.deepEqual([...anchors].sort(), ['inner-heading', 'outer-heading', 'own-heading']);
});

test('collectAnchors does not fail on a snippet that is missing or that imports itself', (t) => {
  const docsRoot = makeDocsFolder(t, {
    'snippets/loop.mdx': "import Loop from '/snippets/loop.mdx';\n\n## Loop heading\n\n<Loop />\n",
  });
  const source = [
    "import Missing from '/snippets/missing.mdx';",
    "import Loop from '/snippets/loop.mdx';",
    '',
    '<Missing />',
    '<Loop />',
  ].join('\n');

  const anchors = collectAnchors({ source, docsRoot });

  assert.deepEqual([...anchors], ['loop-heading']);
});
