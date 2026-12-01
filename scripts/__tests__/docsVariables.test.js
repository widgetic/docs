'use strict';

/**
 * Tests for the variables of docs.json (scripts/lib/docsVariables.js and docsVariablesFiles.js): reading and writing them without
 * disturbing the rest of the file, what a page says once Mintlify has put them in, and which placeholders are a problem.
 *
 * Run with: node --test scripts/__tests__/docsVariables.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  checkPlaceholders,
  describeVariableChanges,
  findNearName,
  findPlaceholders,
  findStaleVariables,
  readVariables,
  renderWithVariables,
  setVariables,
  writeVariables,
} = require('../lib/docsVariables');
const { readDocsJsonText, readSitePages, readSiteVariables, writeSiteVariables } = require('../lib/docsVariablesFiles');

/** A docs.json as the repository writes it: short lists on one line, the closing brace last. */
const DOCS_JSON = `{
  "$schema": "https://mintlify.com/docs.json",
  "name": "Docs",
  "tags": ["one", "two"],
  "api": {
    "baseUrl": "https://api.example.test/v1"
  }
}
`;

const DOCS_JSON_WITH_VARIABLES = `{
  "name": "Docs",
  "variables": {
    "cliVersion": "0.1.16"
  },
  "tags": ["one", "two"]
}
`;

// --- Reading ----------------------------------------------------------------------------------------------------------------

test('a docs.json without variables has none, and one with variables gives them as text', () => {
  assert.deepEqual(readVariables(DOCS_JSON), {});
  assert.deepEqual(readVariables(DOCS_JSON_WITH_VARIABLES), { cliVersion: '0.1.16' });
});

test('what Mintlify would not take is refused with the variable named', () => {
  assert.throws(() => readVariables('{ "variables": '), /docs\.json is not JSON/);
  assert.throws(() => readVariables('{ "variables": ["a"] }'), /must be an object of names to text/);
  assert.throws(() => readVariables('{ "variables": null }'), /must be an object of names to text/);
  assert.throws(() => readVariables('{ "variables": { "cliVersion": 16 } }'), /the variable cliVersion must be text \("159", not 159\)/);
  assert.throws(() => readVariables('{ "variables": { "cli-version": "1" } }'), /"cli-version" is not a name Mintlify can use/);
  assert.throws(() => readVariables('{ "variables": { "1stVersion": "1" } }'), /"1stVersion" is not a name Mintlify can use/);
  assert.throws(() => readVariables('{ "variables": { "$ref": "./variables.json" } }'), /"\$ref" is not a name Mintlify can use.*inline/, 'a $ref makes mint validate call every use undefined');
});

// --- Writing ----------------------------------------------------------------------------------------------------------------

test('a docs.json without the object gets it as its last key, and nothing else in the file changes', () => {
  const written = writeVariables(DOCS_JSON, { cliVersion: '0.1.17', cliMcpTools: '56' });
  assert.deepEqual(readVariables(written), { cliMcpTools: '56', cliVersion: '0.1.17' });
  assert.equal(
    written,
    `${DOCS_JSON.slice(0, -'\n}\n'.length)},\n  "variables": {\n    "cliMcpTools": "56",\n    "cliVersion": "0.1.17"\n  }\n}\n`,
    'the short list stays on one line and the file still ends on its closing brace',
  );
});

test('an object that is there is replaced where it is, and what follows it stays', () => {
  const written = writeVariables(DOCS_JSON_WITH_VARIABLES, { cliVersion: '0.1.17', goSdkVersion: '1.11.151' });
  assert.equal(
    written,
    `{\n  "name": "Docs",\n  "variables": {\n    "cliVersion": "0.1.17",\n    "goSdkVersion": "1.11.151"\n  },\n  "tags": ["one", "two"]\n}\n`,
  );
});

test('writing the same variables again changes nothing, and the names are in a fixed order whatever the order they came in', () => {
  const once = writeVariables(DOCS_JSON, { typescriptSdkVersion: '3.1.1', cliVersion: '0.1.17', Zebra: '1', aardvark: '2' });
  assert.equal(writeVariables(once, { aardvark: '2', Zebra: '1', cliVersion: '0.1.17', typescriptSdkVersion: '3.1.1' }), once);
  assert.deepEqual(Object.keys(readVariables(once)), ['Zebra', 'aardvark', 'cliVersion', 'typescriptSdkVersion'], 'by code unit: the same on every machine');
});

test('an empty set of variables is an empty object, which can be filled again', () => {
  const emptied = writeVariables(DOCS_JSON_WITH_VARIABLES, {});
  assert.deepEqual(readVariables(emptied), {});
  assert.deepEqual(readVariables(writeVariables(emptied, { cliVersion: '1.0.0' })), { cliVersion: '1.0.0' });
});

test('a name or value Mintlify would not take is not written, and a file that changed shape says so', () => {
  assert.throws(() => writeVariables(DOCS_JSON, { 'cli-version': '1' }), /"cli-version" is not a name Mintlify can use/);
  assert.throws(() => writeVariables(DOCS_JSON, { cliVersion: '' }), /The variable cliVersion must be text that is not empty/);
  assert.throws(() => writeVariables(DOCS_JSON, { cliVersion: 16 }), /The variable cliVersion must be text that is not empty, and it is 16/);
  assert.throws(() => writeVariables('{"name":"Docs"}', { cliVersion: '1' }), /does not end with a closing brace on a line of its own/);
});

test('a value that looks like a replacement pattern is written as it is', () => {
  const written = writeVariables(DOCS_JSON, { price: 'US$& more $1' });
  assert.equal(readVariables(written).price, 'US$& more $1');
  assert.equal(readVariables(writeVariables(written, { price: '$& $` $\'' })).price, '$& $` $\'');
});

test('setting some variables keeps the others, so two scripts can each own part of the object', () => {
  const afterFirst = setVariables(DOCS_JSON, { cliVersion: '0.1.17' });
  const afterSecond = setVariables(afterFirst, { cliMcpTools: '56' });
  assert.deepEqual(readVariables(afterSecond), { cliMcpTools: '56', cliVersion: '0.1.17' });
  assert.deepEqual(readVariables(setVariables(afterSecond, { cliVersion: '0.1.18' })), { cliMcpTools: '56', cliVersion: '0.1.18' });
});

// --- What a page says once Mintlify has built it ----------------------------------------------------------------------------

test('a placeholder is replaced with or without spaces and after a dollar sign, and what is not a placeholder is left alone', () => {
  const variables = { cliVersion: '0.1.17' };
  assert.equal(renderWithVariables('a {{cliVersion}} b {{ cliVersion }} c {{ cliVersion}} d {{cliVersion }}', variables), 'a 0.1.17 b 0.1.17 c 0.1.17 d 0.1.17');
  assert.equal(renderWithVariables('costs ${{cliVersion}}', variables), 'costs $0.1.17');
  // Other tools' double braces: a GitHub Actions expression, a JSX style, a Go composite literal
  for (const other of ['${{ secrets.WIDGETIC_API_KEY }}', '<div style={{ height: 600 }} />', 'ServerConfigurations{{URL: "https://api.widgetic.com/v1"}}']) {
    assert.equal(renderWithVariables(other, variables), other);
  }
});

test('a name that is not defined stays as it was written, and a value is never read as a replacement pattern', () => {
  assert.equal(renderWithVariables('{{cliVersion}} and {{cliVersoin}}', { cliVersion: '0.1.17' }), '0.1.17 and {{cliVersoin}}');
  assert.equal(renderWithVariables('{{price}}', { price: '$& $1' }), '$& $1');
  assert.equal(renderWithVariables('{{toString}} {{constructor}}', {}), '{{toString}} {{constructor}}', 'a name of Object.prototype is not a variable');
});

// --- Where the placeholders are ---------------------------------------------------------------------------------------------

test('a placeholder is found with its line and where it is: front matter, a paragraph, inline code or a code block', () => {
  const page = [
    '---',
    "title: 'Release {{cliVersion}}'",
    '---',
    '',
    'In a paragraph: {{cliVersion}}.',
    'Inline `npm install @widgetic/cli@{{cliVersion}}` and after it {{cliMcpTools}}.',
    '',
    '```yaml',
    '- run: npm install -g @widgetic/cli@{{cliVersion}}',
    '```',
    '',
    'Back in a paragraph: {{ cliVersion }}',
  ].join('\n');
  assert.deepEqual(findPlaceholders(page), [
    { name: 'cliVersion', line: 2, where: 'frontmatter' },
    { name: 'cliVersion', line: 5, where: 'prose' },
    { name: 'cliVersion', line: 6, where: 'code' },
    { name: 'cliMcpTools', line: 6, where: 'prose' },
    { name: 'cliVersion', line: 9, where: 'code' },
    { name: 'cliVersion', line: 12, where: 'prose' },
  ]);
});

test('a fence is closed by one of its own kind that is not shorter, and a fence inside a tab is a fence', () => {
  const page = [
    '````md',
    '```text',
    '{{inner}}',
    '```',
    '{{stillInside}}',
    '````',
    '{{outside}}',
    '',
    '<Tabs>',
    '  <Tab title="Bash">',
    '    ~~~bash',
    '    echo {{inTab}}',
    '    ~~~',
    '  </Tab>',
    '</Tabs>',
    '{{afterTab}}',
  ].join('\n');
  assert.deepEqual(
    findPlaceholders(page).map(({ name, where }) => `${name}:${where}`),
    ['inner:code', 'stillInside:code', 'outside:prose', 'inTab:code', 'afterTab:prose'],
  );
});

test('a page whose first line is not the front matter has none, and the other double braces are not placeholders', () => {
  const page = ['# Title', '---', 'text {{cliVersion}}', '---', "const a = <div style={{ height: 600 }} />;", 'run: ${{ secrets.WIDGETIC_API_KEY }}'].join('\n');
  assert.deepEqual(findPlaceholders(page), [{ name: 'cliVersion', line: 3, where: 'prose' }]);
});

// --- Placeholders against the variables -------------------------------------------------------------------------------------

const VARIABLES = { cliVersion: '0.1.17', cliMcpTools: '56', typescriptSdkVersion: '3.1.1' };

test('placeholders of defined variables are no problem, wherever they are', () => {
  const pages = { 'docs/a.mdx': 'In a paragraph {{cliVersion}}, and `{{ cliMcpTools }}`.\n\n```bash\nnpm i @widgetic/api-sdk-ts@{{typescriptSdkVersion}}\n```\n' };
  assert.deepEqual(checkPlaceholders({ pages, variables: VARIABLES }), []);
});

test('a name that is not defined stops a paragraph, so it is a problem there, with the name it is nearest to', () => {
  const pages = { 'docs/cli/a.mdx': 'line one\nThe release is **{{cliVersoin}}**.\n' };
  assert.deepEqual(checkPlaceholders({ pages, variables: VARIABLES }), [
    'docs/cli/a.mdx:2 uses {{cliVersoin}}, which docs.json does not define: Mintlify leaves it as written and the page fails to build. Did you mean {{cliVersion}}?',
  ]);
  const farOff = checkPlaceholders({ pages: { 'docs/b.mdx': 'Hello {{somethingElseEntirely}}' }, variables: VARIABLES });
  assert.equal(farOff.length, 1);
  assert.ok(!farOff[0].includes('Did you mean'), 'a name that is far from every variable is not a typo of one');
});

test('in code a name that is not defined is only a problem when it looks like a typo: a code block is where other tools write {{name}}', () => {
  const template = '```text\nHello {{userName}}, your key is {{apiKeyValueHere}}\n```\n';
  assert.deepEqual(checkPlaceholders({ pages: { 'docs/t.mdx': template }, variables: VARIABLES }), []);
  const typo = '```bash\nnpm install -g @widgetic/cli@{{cliVersoin}}\n```\n';
  assert.deepEqual(checkPlaceholders({ pages: { 'docs/t.mdx': typo }, variables: VARIABLES }), ['docs/t.mdx:2 has {{cliVersoin}} in code, and docs.json does not define it. Did you mean {{cliVersion}}?']);
});

test('the front matter is never replaced, so a placeholder there is a problem whether it is defined or not', () => {
  const page = "---\ntitle: 'Version {{cliVersion}}'\ndescription: 'x {{unknownName}}'\n---\n\nText\n";
  assert.deepEqual(checkPlaceholders({ pages: { 'docs/a.mdx': page }, variables: VARIABLES }), [
    "docs/a.mdx:2 has {{cliVersion}} in the front matter, where Mintlify does not replace it: write the text out.",
    "docs/a.mdx:3 has {{unknownName}} in the front matter, where Mintlify does not replace it: write the text out.",
  ]);
});

test('a name is near another when a few letters differ, whatever their case', () => {
  assert.equal(findNearName('cliversion', ['cliVersion', 'cliMcpTools']), 'cliVersion');
  assert.equal(findNearName('cliVersoin', ['cliVersion']), 'cliVersion', 'two letters swapped is two changes: still near');
  assert.equal(findNearName('clyVersoin', ['cliVersion']), undefined, 'three changes is a different name');
  assert.equal(findNearName('somethingElse', ['cliVersion']), undefined);
  assert.equal(findNearName('x', []), undefined);
});

// --- The variables a script writes ------------------------------------------------------------------------------------------

const SOURCE = { source: 'the registry snapshot', fix: 'npm run sync-sdk-docs' };

test('variables that are what the source says are no problem, and a variable of another source is not asked about', () => {
  assert.deepEqual(findStaleVariables({ variables: { cliVersion: '0.1.17', handWritten: 'x' }, expected: { cliVersion: '0.1.17' }, ...SOURCE }), []);
});

test('a variable that is missing or differs says both numbers, where the right one comes from and how to write it', () => {
  assert.deepEqual(
    findStaleVariables({ variables: { cliVersion: '0.1.16' }, expected: { goSdkVersion: '1.11.151', cliVersion: '0.1.17' }, ...SOURCE }),
    [
      'docs.json says cliVersion is 0.1.16, and the registry snapshot says 0.1.17: run npm run sync-sdk-docs.',
      'docs.json has no variable goSdkVersion, and the registry snapshot says 1.11.151: run npm run sync-sdk-docs.',
    ],
  );
  const own = findStaleVariables({ variables: {}, expected: { cliContractsVersion: '3.1.1' }, sources: { cliContractsVersion: 'the CLI lock file' }, ...SOURCE });
  assert.deepEqual(own, ['docs.json has no variable cliContractsVersion, and the CLI lock file says 3.1.1: run npm run sync-sdk-docs.']);
});

test('a variable of the shape a script owns that the script does not produce any more is left over; any other shape is nobody’s business', () => {
  const problems = findStaleVariables({
    variables: { typescriptSdkVersion: '3.1.1', swiftSdkVersion: '1.0.0', supportHours: '9 to 5' },
    expected: { typescriptSdkVersion: '3.1.1' },
    orphanPattern: /^[a-z]+SdkVersion$/,
    ...SOURCE,
  });
  assert.deepEqual(problems, ['docs.json has the variable swiftSdkVersion, and the registry snapshot has nothing for it (any more): remove it from docs.json, or run npm run sync-sdk-docs.']);
});

test('a script says what it changed: what is new, and what moved from which number to which', () => {
  assert.deepEqual(describeVariableChanges({ cliVersion: '0.1.16', same: '1' }, { cliVersion: '0.1.17', same: '1', goSdkVersion: '1.11.151' }), [
    'cliVersion (0.1.16 → 0.1.17)',
    'goSdkVersion (new: 1.11.151)',
  ]);
  assert.deepEqual(describeVariableChanges({ a: '1' }, { a: '1' }), []);
});

// --- The files --------------------------------------------------------------------------------------------------------------

function makeScratchSite() {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-variables-'));
  fs.writeFileSync(path.join(docsRoot, 'docs.json'), DOCS_JSON);
  for (const [relativePath, text] of Object.entries({
    'docs/b-page.mdx': 'B {{cliVersion}}',
    'docs/a-page.mdx': 'A',
    'docs/cli/deep.mdx': 'Deep',
    'snippets/part.mdx': 'Part',
    'resources/r.mdx': 'R',
    'api-reference/ref.mdx': 'Ref',
    'README.md': 'not a page {{cliVersion}}',
    'scripts/not-a-page.mdx': 'not a page',
  })) {
    fs.mkdirSync(path.dirname(path.join(docsRoot, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(docsRoot, relativePath), text);
  }
  return docsRoot;
}

test('the variables are written to docs.json once, and a second write says it changed nothing and leaves the file as it was', () => {
  const docsRoot = makeScratchSite();
  try {
    const first = writeSiteVariables({ cliVersion: '0.1.17', cliMcpTools: '56' }, docsRoot);
    assert.deepEqual(first, { changes: ['cliMcpTools (new: 56)', 'cliVersion (new: 0.1.17)'], total: 2 });
    const textAfterFirst = fs.readFileSync(path.join(docsRoot, 'docs.json'), 'utf8');
    assert.ok(textAfterFirst.includes('"tags": ["one", "two"]'), 'the rest of the file is as it was');

    assert.deepEqual(writeSiteVariables({ cliVersion: '0.1.17' }, docsRoot), { changes: [], total: 2 });
    assert.equal(fs.readFileSync(path.join(docsRoot, 'docs.json'), 'utf8'), textAfterFirst);

    assert.deepEqual(writeSiteVariables({ cliVersion: '0.1.18' }, docsRoot), { changes: ['cliVersion (0.1.17 → 0.1.18)'], total: 2 });
    assert.deepEqual(readSiteVariables(docsRoot), { cliMcpTools: '56', cliVersion: '0.1.18' });
  } finally {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  }
});

test('the pages are the pages and snippets of the site, by their path from the repository, in a fixed order', () => {
  const docsRoot = makeScratchSite();
  try {
    // The folders in the order of PAGE_FOLDERS, and the files of a folder by name; README.md and scripts/ are not pages
    assert.deepEqual(Object.keys(readSitePages(docsRoot)), [
      'docs/a-page.mdx',
      'docs/b-page.mdx',
      'docs/cli/deep.mdx',
      'api-reference/ref.mdx',
      'resources/r.mdx',
      'snippets/part.mdx',
    ]);
    fs.rmSync(path.join(docsRoot, 'docs.json'));
    assert.throws(() => readSiteVariables(docsRoot), /Could not read docs\.json/);
  } finally {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  }
});

// --- This repository --------------------------------------------------------------------------------------------------------

test('the variables of the docs.json of this repository are written the way the scripts write them, so a sync changes nothing but a number', () => {
  const docsJsonText = readDocsJsonText();
  assert.equal(writeVariables(docsJsonText, readVariables(docsJsonText)), docsJsonText);
});

test('every placeholder of the pages and snippets of this repository is a variable of its docs.json, and none is in a front matter', () => {
  const problems = checkPlaceholders({ pages: readSitePages(), variables: readSiteVariables() });
  assert.deepEqual(problems, []);
});
