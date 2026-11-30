'use strict';

/**
 * Tests for the generated parts of the SDK pages: the snippets under snippets/ (scripts/lib/sdkDocs/renderSnippets.js, build.js,
 * sync.js).
 *
 * Run with: node --test scripts/__tests__/sdkDocsSnippets.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  classNameForTag,
  describeKeyForClass,
  fenceFor,
  findSamplesForOperation,
  renderApiClassesSnippet,
  renderInstallSnippet,
  renderKeyAccessSnippet,
  renderNamingTableSnippet,
  renderOperationSamplesSnippet,
  renderToolPackagesSnippet,
  renderVersionsSnippet,
} = require('../lib/sdkDocs/renderSnippets');
const { INPUT_PATHS, SNIPPET_PATHS, buildSnippets, findStaleSnippets, readInputs, serializeRegistrySnapshot, writeSnippets } = require('../lib/sdkDocs/build');
const { syncSdkDocs } = require('../lib/sdkDocs/sync');
const { CONFIG, REGISTRY, SIGNATURES, SPEC, TAG_DESCRIPTIONS, TYPESCRIPT_SIGNATURES, makeScratchRepository, overlayWith } = require('./fixtures/sdkDocsFixtures');

// --- Helpers ----------------------------------------------------------------------------------------------------------------

test('a class is named after its tag: no spaces, then Api', () => {
  assert.equal(classNameForTag('Brand Kit'), 'BrandKitApi');
  assert.equal(classNameForTag('Public Embed'), 'PublicEmbedApi');
  assert.equal(classNameForTag('Widgets'), 'WidgetsApi');
});

test('a fence is one backtick longer than any run of backticks in the code it holds', () => {
  assert.equal(fenceFor('plain code'), '```');
  assert.equal(fenceFor('x = `raw`'), '```');
  assert.equal(fenceFor('```\nnested\n```'), '````');
});

test('a class that mixes keys says which calls take the other one', () => {
  assert.equal(describeKeyForClass(new Map([['user', 4]]), 4), 'Organisation key');
  assert.equal(describeKeyForClass(new Map([['partner', 16], ['user', 2]]), 18), 'Partner key; 2 of its 18 calls take an organisation key');
  assert.equal(describeKeyForClass(new Map([['public', 11]]), 11), 'No key');
});

// --- The versions -----------------------------------------------------------------------------------------------------------

test('the version table has one row per SDK and shows the version the registry has', () => {
  const text = renderVersionsSnippet({ config: CONFIG, registry: REGISTRY });
  const rows = text.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Language') && !line.startsWith('| :--'));
  assert.equal(rows.length, 8, 'seven SDKs and the Bash client');
  assert.match(rows[0], /^\| TypeScript \| \[`@widgetic\/api-sdk-ts`\]\(https:\/\/example\.test\/typescript\) \| npm \| `3\.0\.0` \| Node\.js 18 or later \|$/);
  assert.match(text, /\| Ruby \|.*\| Ruby 2\.7 or later \|/, 'what the package declares is shown when nothing overrides it');
  assert.match(text, /\| Python \|.*\| Python 3\.7 or later \|/, 'a README requirement is shown when the package declares none');
  assert.ok(!text.includes('||'), 'a pipe in a cell would cut the row in two');
});

test('the notes say what the table cannot: the npm tags, a stricter engines field, and where a requirement comes from', () => {
  const text = renderVersionsSnippet({ config: CONFIG, registry: REGISTRY });
  assert.match(text, /- \*\*TypeScript tags\.\*\* `latest` \(3\.0\.0\) is what `npm install @widgetic\/api-sdk-ts` gives you\..*`legacy` points at 1\.11\.151/);
  assert.match(text, /- \*\*TypeScript and its `engines` field\.\*\* The 3\.0\.0 package declares Node\.js 26\.12\.1 or later, which is stricter than the code needs\. We ran 3\.0\.0 on Node\.js 18, 20 and 22\./);
  assert.match(text, /- \*\*Python\.\*\* Python comes from the README\./);
  assert.ok(!text.includes('**Go'), 'a package with nothing to explain gets no note');
});

test('when the package declares what the page says, there is no engines note', () => {
  const registry = JSON.parse(JSON.stringify(REGISTRY));
  registry.sdks.typescript.declaredRequirement = 'Node.js 18 or later';
  assert.ok(!renderVersionsSnippet({ config: CONFIG, registry }).includes('engines'));
});

test('a registry entry that is missing says how to write it', () => {
  const registry = { sdks: { ...REGISTRY.sdks } };
  delete registry.sdks.go;
  assert.throws(() => renderVersionsSnippet({ config: CONFIG, registry }), /sdk-registry\.json has no entry for go: run npm run sync-sdk-docs/);
});

test('the tool packages table says what each package is for, linked to the page that explains it, with its release and what it needs', () => {
  const text = renderToolPackagesSnippet({ config: CONFIG, registry: REGISTRY });
  assert.match(text, /\| \[`@widgetic\/cli`\]\(https:\/\/www\.npmjs\.com\/package\/@widgetic\/cli\) \| \[The CLI\]\(\/docs\/cli\/getting-started\) \| `0\.1\.16` \| Node\.js 22\.12\.0 or later \|/);
  assert.throws(() => renderToolPackagesSnippet({ config: CONFIG, registry: { ...REGISTRY, toolPackages: {} } }), /no entry for @widgetic\/cli: run npm run sync-sdk-docs/);
});

// --- The install commands ---------------------------------------------------------------------------------------------------

test('the install group has the seven languages in order, each titled with its name, and the Java version from the registry', () => {
  const text = renderInstallSnippet({ config: CONFIG, registry: REGISTRY });
  const titles = [...text.matchAll(/^```\w+ (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(titles, ['TypeScript', 'Python', 'Go', 'Java', 'C#', 'Ruby', 'PHP']);
  assert.match(text, /<artifactId>api-sdk-java<\/artifactId>\n  <version>1\.11\.151<\/version>/);
  assert.match(text, /implementation\("com\.widgetic:api-sdk-java:1\.11\.151"\)/);
  assert.ok(text.startsWith('{/* Generated by'), 'a snippet says it is generated');
  assert.match(text, /<CodeGroup>[\s\S]*<\/CodeGroup>/);
});

// --- The samples ------------------------------------------------------------------------------------------------------------

test('the samples of an operation are the ones the overlay holds, in the language order of the pages, without cURL', () => {
  const text = renderOperationSamplesSnippet({ codeSamplesOverlay: overlayWith('getWidgets'), operationId: 'getWidgets' });
  const titles = [...text.matchAll(/^```(\w+) (.+)$/gm)].map((match) => `${match[1]}:${match[2]}`);
  assert.deepEqual(titles, ['typescript:TypeScript', 'python:Python', 'go:Go', 'java:Java', 'csharp:C#', 'ruby:Ruby', 'php:PHP']);
  assert.match(text, /TypeScript getWidgets/);
  assert.ok(!text.includes('curl getWidgets'));
});

test('an operation the overlay has no samples for is reported with the command that writes them', () => {
  assert.throws(() => findSamplesForOperation(overlayWith('getWidgets'), 'createWidget'), /no samples for createWidget: run npm run generate-code-samples/);
  const missingLanguage = overlayWith('getWidgets');
  missingLanguage.actions[0].update['x-codeSamples'] = missingLanguage.actions[0].update['x-codeSamples'].filter((sample) => sample.label !== 'Ruby');
  assert.throws(() => renderOperationSamplesSnippet({ codeSamplesOverlay: missingLanguage, operationId: 'getWidgets' }), /no Ruby sample for getWidgets/);
});

test('a sample that holds triple backticks cannot end its fence early', () => {
  const overlay = overlayWith('getWidgets');
  overlay.actions[0].update['x-codeSamples'].find((sample) => sample.label === 'Ruby').source = 'puts <<~MD\n```\nfence\n```\nMD';
  const text = renderOperationSamplesSnippet({ codeSamplesOverlay: overlay, operationId: 'getWidgets' });
  assert.match(text, /````ruby Ruby\nputs <<~MD\n```\nfence\n```\nMD\n````/);
});

// --- How a call is named -----------------------------------------------------------------------------------------------------

test('the naming table shows the class, the method and the arguments of one call in each language, in that language\'s style', () => {
  const text = renderNamingTableSnippet({ signaturesByLanguage: SIGNATURES.languages, operationKey: 'POST /widgets' });
  assert.match(text, /\| TypeScript \| `WidgetsApi` \| `createWidget` \| one object: `\{ idempotencyKey, newWidget \}` \|/);
  assert.match(text, /\| Python \| `WidgetsApi` \| `create_widget` \| keyword arguments: `idempotency_key=…, new_widget=…` \|/);
  assert.match(text, /\| Go \| `WidgetsAPI` \| `CreateWidget` \| chained setters, then `Execute\(\)`: `\.IdempotencyKey\(…\)\.CreateWidgetRequest\(…\)` \|/);
  assert.match(text, /\| PHP \| `WidgetsApi` \| `createWidget` \| positional or named: `\(\$idempotency_key, \$new_widget\)` \|/);
});

test('a language whose signature is missing is reported by name', () => {
  const withoutRuby = { ...SIGNATURES.languages };
  delete withoutRuby.ruby;
  assert.throws(() => renderNamingTableSnippet({ signaturesByLanguage: withoutRuby, operationKey: 'POST /widgets' }), /no Ruby signature for POST \/widgets/);
});

// --- The classes ------------------------------------------------------------------------------------------------------------

test('the class table has a row per tag, with the number of calls and the key they need', () => {
  const text = renderApiClassesSnippet({ spec: SPEC, typescriptSignatures: TYPESCRIPT_SIGNATURES, tagDescriptions: TAG_DESCRIPTIONS });
  assert.match(text, /\| `WidgetsApi` \| The reusable pieces\. \| 1 \| Organisation key \|/);
  assert.match(text, /\| `PartnersApi` \| Run Widgetic for your customers\. \| 1 \| Partner key \|/);
});

test('a class no tag explains, and a tag no class matches, are both reported', () => {
  assert.throws(
    () => renderApiClassesSnippet({ spec: SPEC, typescriptSignatures: TYPESCRIPT_SIGNATURES, tagDescriptions: { Widgets: 'x' } }),
    /classes that the tag descriptions do not explain: PartnersApi/
  );
  assert.throws(
    () => renderApiClassesSnippet({ spec: SPEC, typescriptSignatures: TYPESCRIPT_SIGNATURES, tagDescriptions: { ...TAG_DESCRIPTIONS, 'Brand Kit': 'x' } }),
    /The tag "Brand Kit" has no class BrandKitApi/
  );
  assert.throws(
    () => renderApiClassesSnippet({ spec: SPEC, typescriptSignatures: { 'POST /widgets': { apiClassName: 'WidgetsApi' } }, tagDescriptions: TAG_DESCRIPTIONS }),
    /no TypeScript signature for getPartnerContract/
  );
});

// --- What each key can call -------------------------------------------------------------------------------------------------

/** A description with one group of each kind: every key, a mix of both keys, partner only and no key at all, plus a call the docs leave out. */
const KEY_ACCESS_SPEC = {
  paths: {
    '/widgets': {
      get: { operationId: 'getWidgets', tags: ['Widgets'], 'x-access-level': 'user' },
      post: { operationId: 'createWidget', tags: ['Widgets'], 'x-access-level': 'user' },
    },
    '/managed-users': {
      get: { operationId: 'listManagedUsers', tags: ['Managed Users'], 'x-access-level': 'partner' },
      post: { operationId: 'createManagedUser', tags: ['Managed Users'], 'x-access-level': 'partner' },
    },
    '/managed-users/{id}/entries': { get: { operationId: 'listManagedUserEntries', tags: ['Managed Users'], 'x-access-level': 'user' } },
    '/partners/{id}/contract': { get: { operationId: 'getPartnerContract', tags: ['Partners'], 'x-access-level': 'partner' } },
    '/embed/compositions/{id}': { get: { operationId: 'getPublicComposition', tags: ['Public Embed'], 'x-access-level': 'public' } },
    '/internal/only': { get: { operationId: 'leftOut', tags: ['Widgets'], 'x-access-level': 'user', 'x-excluded': true } },
    '/widgets/shared': { parameters: [] },
  },
};
const KEY_ACCESS_TAGS = { Widgets: 'a', 'Managed Users': 'b', Partners: 'c', 'Public Embed': 'd' };

test('the key table counts what each key can call from the access level of each operation, group by group', () => {
  const text = renderKeyAccessSnippet({ spec: KEY_ACCESS_SPEC, tagDescriptions: KEY_ACCESS_TAGS });
  assert.match(text, /^\{\/\* Generated by /, 'the notice is an MDX comment, so it renders nothing');
  assert.match(text, /\| Widgets \| 2 \| All \| All \|/);
  assert.match(text, /\| Managed Users \| 3 \| 1 of 3 \| All \|/, 'a group that mixes the two says how many calls an organisation key can make');
  assert.match(text, /\| Partners \| 1 \| None \| All \|/);
  assert.match(text, /\| Public Embed \| 1 \| No key needed \| No key needed \|/);
  assert.ok(!text.includes('leftOut') && !/Widgets \| 3/.test(text), 'an operation the docs exclude is not counted');
});

test('the key table lists the groups in the order of the tag descriptions and adds the levels up in one sentence', () => {
  const text = renderKeyAccessSnippet({ spec: KEY_ACCESS_SPEC, tagDescriptions: KEY_ACCESS_TAGS });
  const groups = text.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Group') && !line.startsWith('| :--')).map((line) => line.split(' | ')[0].slice(2));
  assert.deepEqual(groups, ['Widgets', 'Managed Users', 'Partners', 'Public Embed']);
  assert.match(text, /In all, 1 calls take no key, 3 take an organisation key or a partner key, and 3 need a partner key\./);
});

test('an access level the key table cannot explain, an undescribed group and a group without calls are each reported', () => {
  const unknownLevel = { paths: { '/staff': { get: { operationId: 'staffOnly', tags: ['Widgets'], 'x-access-level': 'admin' } } } };
  assert.throws(() => renderKeyAccessSnippet({ spec: unknownLevel, tagDescriptions: KEY_ACCESS_TAGS }), /GET \/staff has the access level "admin", which the key table does not explain/);
  assert.throws(
    () => renderKeyAccessSnippet({ spec: KEY_ACCESS_SPEC, tagDescriptions: { Widgets: 'a', 'Managed Users': 'b', 'Public Embed': 'd' } }),
    /getPartnerContract is in the group "Partners", which the tag descriptions do not have/
  );
  assert.throws(
    () => renderKeyAccessSnippet({ spec: KEY_ACCESS_SPEC, tagDescriptions: { ...KEY_ACCESS_TAGS, Empty: 'e' } }),
    /The tag "Empty" has no operations/
  );
});

test('the key table of the real description adds up to every operation, and only the partner operations are closed to an organisation key', () => {
  const inputs = readInputs();
  const text = renderKeyAccessSnippet({ spec: inputs.spec, tagDescriptions: inputs.overlayConfig.tags });
  const [, publicCalls, userCalls, partnerCalls] = text.match(/In all, (\d+) calls take no key, (\d+) take an organisation key or a partner key, and (\d+) need a partner key\./);
  const specOperations = Object.values(inputs.spec.paths).flatMap((pathItem) => Object.values(pathItem)).filter((operation) => operation && operation.operationId && operation['x-excluded'] !== true);
  assert.equal(Number(publicCalls) + Number(userCalls) + Number(partnerCalls), specOperations.length);
  assert.equal(Number(partnerCalls), specOperations.filter((operation) => operation['x-access-level'] === 'partner').length);
  assert.match(text, /\| Partners \| \d+ \| None \| All \|/);
});

// --- Writing and checking the files -----------------------------------------------------------------------------------------

test('writing the snippets twice changes nothing the second time, and a hand edit is found as stale', () => {
  const docsRoot = makeScratchRepository();
  try {
    const snippets = buildSnippets(readInputs(docsRoot));
    assert.deepEqual(Object.keys(snippets).sort(), Object.values(SNIPPET_PATHS).sort());

    const snippetCount = Object.keys(SNIPPET_PATHS).length;
    const first = writeSnippets(snippets, docsRoot);
    assert.equal(first.written.length, snippetCount);
    const second = writeSnippets(snippets, docsRoot);
    assert.deepEqual(second.written, []);
    assert.equal(second.unchanged.length, snippetCount);
    assert.deepEqual(findStaleSnippets(snippets, docsRoot), []);

    fs.appendFileSync(path.join(docsRoot, SNIPPET_PATHS.versions), 'edited by hand\n');
    fs.rmSync(path.join(docsRoot, SNIPPET_PATHS.install));
    assert.deepEqual(findStaleSnippets(snippets, docsRoot).sort(), [SNIPPET_PATHS.install, SNIPPET_PATHS.versions].sort());
  } finally {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  }
});

test('syncing reads the registries into the snapshot, writes the snippets from it, and a second sync changes nothing', async () => {
  const docsRoot = makeScratchRepository();
  fs.rmSync(path.join(docsRoot, INPUT_PATHS.registry));
  try {
    // Every SDK is read from a fake npm, which answers for all of them
    const config = { ...CONFIG, sdks: CONFIG.sdks.map((sdk) => ({ ...sdk, registry: 'npm' })), toolPackages: [{ packageName: '@widgetic/cli' }] };
    fs.writeFileSync(path.join(docsRoot, INPUT_PATHS.config), JSON.stringify(config));
    const packageAnswer = (version) => ({ 'dist-tags': { latest: version }, versions: { [version]: {} } });
    const answers = { 'https://registry.npmjs.org/@widgetic%2Fcli': packageAnswer('0.1.16') };
    for (const sdk of config.sdks) answers[`https://registry.npmjs.org/${sdk.packageName.replace('/', '%2F')}`] = packageAnswer('1.2.3');
    const network = { getJson: async (address) => answers[address], getText: async () => '' };

    // Without a snapshot, the offline form has nothing to write from and says how to make one
    await assert.rejects(syncSdkDocs({ offline: true, docsRoot }), /sdk-registry\.json does not exist yet: run npm run sync-sdk-docs/);

    const first = await syncSdkDocs({ docsRoot, io: network });
    assert.equal(first.registryChanged, true);
    assert.equal(first.written.length, Object.keys(SNIPPET_PATHS).length);
    const snapshot = JSON.parse(fs.readFileSync(path.join(docsRoot, INPUT_PATHS.registry), 'utf8'));
    assert.equal(snapshot.sdks.typescript.latest, '1.2.3');
    assert.equal(snapshot.toolPackages['@widgetic/cli'].latest, '0.1.16');
    assert.equal(serializeRegistrySnapshot(snapshot), fs.readFileSync(path.join(docsRoot, INPUT_PATHS.registry), 'utf8'), 'the snapshot file is the serialised snapshot');
    assert.match(fs.readFileSync(path.join(docsRoot, SNIPPET_PATHS.versions), 'utf8'), /\| `1\.2\.3` \|/);

    const second = await syncSdkDocs({ docsRoot, io: network });
    assert.equal(second.registryChanged, false);
    assert.deepEqual(second.written, []);

    // Offline never touches the network: it would fail on this one
    const offline = await syncSdkDocs({ offline: true, docsRoot, io: { getJson: async () => { throw new Error('the network was used'); }, getText: async () => '' } });
    assert.equal(offline.registryChanged, false);
  } finally {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  }
});
