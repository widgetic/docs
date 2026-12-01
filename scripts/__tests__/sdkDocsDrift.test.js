'use strict';

/**
 * Tests for the drift check of the SDK pages (scripts/lib/sdkDocs/drift.js) and for the reader of the TypeScript code on pages
 * (scripts/lib/sdkDocs/pageSnippets.js).
 *
 * Run with: node --test scripts/__tests__/sdkDocsDrift.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { INPUT_PATHS, SNIPPET_PATHS, buildRegistryVariables, buildSnippets, readInputs, writeSnippets } = require('../lib/sdkDocs/build');
const { writeSiteVariables } = require('../lib/docsVariablesFiles');
const { findSdkDocsDrift, findSnippetImports, readGatewayPackageNames } = require('../lib/sdkDocs/drift');
const { collectPageTypeScriptSnippets, findCodeFences } = require('../lib/sdkDocs/pageSnippets');
const { CONFIG, REGISTRY, makeScratchRepository } = require('./fixtures/sdkDocsFixtures');

/** A scratch repository whose snippets and version variables are written and whose snippets are imported by a page, so nothing is wrong with it yet. */
function makeCurrentRepository() {
  const docsRoot = makeScratchRepository();
  const inputs = readInputs(docsRoot);
  writeSnippets(buildSnippets(inputs), docsRoot);
  writeSiteVariables(buildRegistryVariables(inputs), docsRoot);
  const imports = Object.values(SNIPPET_PATHS).map((snippetPath, index) => `import Snippet${index} from '/${snippetPath}';`);
  fs.mkdirSync(path.join(docsRoot, 'docs/sdks'), { recursive: true });
  fs.writeFileSync(path.join(docsRoot, 'docs/sdks/overview.mdx'), `---\ntitle: SDKs\n---\n\n${imports.join('\n')}\n\nText.\n`);
  return docsRoot;
}

function withRepository(makeRepository, body) {
  const docsRoot = makeRepository();
  return Promise.resolve(body(docsRoot)).finally(() => fs.rmSync(docsRoot, { recursive: true, force: true }));
}

// --- Code fences ------------------------------------------------------------------------------------------------------------

test('a fence is found with its language, its code and the line it opens on, indentation inside a tab removed', () => {
  const page = ['# Title', '', '<Tabs>', '  <Tab title="TypeScript">', '    ```typescript TypeScript', '    const a = 1;', '      const b = 2;', '    ```', '  </Tab>', '</Tabs>', ''].join('\n');
  assert.deepEqual(findCodeFences(page), [{ language: 'typescript', source: 'const a = 1;\n  const b = 2;', line: 5 }]);
});

test('a longer fence is not closed by a shorter one inside it, and a tilde fence is a fence', () => {
  const page = ['````md', '```ts', 'not code of its own', '```', '````', '', '~~~bash', 'echo hi', '~~~'].join('\n');
  const fences = findCodeFences(page);
  assert.equal(fences.length, 2);
  assert.equal(fences[0].language, 'md');
  assert.equal(fences[0].source, '```ts\nnot code of its own\n```');
  assert.deepEqual(fences[1], { language: 'bash', source: 'echo hi', line: 7 });
});

// --- TypeScript on pages ----------------------------------------------------------------------------------------------------

test('TypeScript that imports the SDK is taken from the pages, and the fences that go on from it, named after the page and counted in it', () => {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-pages-'));
  try {
    fs.mkdirSync(path.join(docsRoot, 'docs/sdks'), { recursive: true });
    fs.mkdirSync(path.join(docsRoot, 'snippets'), { recursive: true });
    fs.writeFileSync(
      path.join(docsRoot, 'docs/sdks/getting-started.mdx'),
      [
        '```bash',
        'npm install @widgetic/api-sdk-ts',
        '```',
        '',
        '```typescript TypeScript',
        "import { WidgetsApi } from '@widgetic/api-sdk-ts';",
        'const widgetsApi = new WidgetsApi(process.env.WIDGETIC_API_KEY!);',
        '```',
        '',
        '```ts',
        'const widgets = await widgetsApi.getWidgets();',
        '```',
        '',
        '```python',
        "from api_sdk_py import WidgetsApi  # '@widgetic/api-sdk-ts' is only named here",
        '```',
        '',
        '{/* check-code-samples: skip */}',
        '```typescript',
        'await somethingFromAnotherLibrary();',
        '```',
        '',
        '{/* check-code-samples: skip */}',
        '',
        '```typescript',
        'await aSketchAfterABlankLine();',
        '```',
        '',
        '```typescript',
        "import { Configuration } from '@widgetic/api-sdk-ts';",
        '```',
        '',
        '```typescript',
        "import { readFile } from 'node:fs/promises';",
        '```',
      ].join('\n')
    );
    fs.writeFileSync(path.join(docsRoot, 'snippets/sdk-first-call.mdx'), "```typescript\nimport { X } from '@widgetic/api-sdk-ts';\n```\n");

    const { samples, origins } = collectPageTypeScriptSnippets(docsRoot);
    assert.deepEqual(
      samples.map((sample) => sample.operationId),
      ['page-docs-sdks-getting-started-1', 'page-docs-sdks-getting-started-2', 'page-docs-sdks-getting-started-3'],
      'the snippets folder holds the overlay samples, which are checked as the API reference; a fence marked to skip, a fence of another language and a fence that imports something else are not taken'
    );
    assert.match(samples[0].source, /new WidgetsApi/);
    assert.equal(samples[0].reportedWindow, undefined, 'a fence that imports the SDK is reported in full');
    assert.equal(origins.get('page-docs-sdks-getting-started-1'), 'docs/sdks/getting-started.mdx line 5');
    assert.equal(origins.get('page-docs-sdks-getting-started-2'), 'docs/sdks/getting-started.mdx line 10');
    assert.equal(origins.get('page-docs-sdks-getting-started-3'), 'docs/sdks/getting-started.mdx line 29');

    // The fence that goes on has the code it follows in front of it, in a block of its own
    assert.equal(
      samples[1].source,
      ["import { WidgetsApi } from '@widgetic/api-sdk-ts';", 'const widgetsApi = new WidgetsApi(process.env.WIDGETIC_API_KEY!);', '{', 'const widgets = await widgetsApi.getWidgets();', '}'].join('\n')
    );
    // Its own first line is the fourth of that text (two lines of scope, then the brace), and counts as line 1 of the fence
    assert.deepEqual(samples[1].reportedWindow, { firstLine: 4, lineShift: 3 });
  } finally {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  }
});

test('a fence before the first import of the SDK has nothing to go on from, and a new import starts a new scope', () => {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-pages-'));
  try {
    fs.mkdirSync(path.join(docsRoot, 'docs'), { recursive: true });
    fs.writeFileSync(
      path.join(docsRoot, 'docs/guide.mdx'),
      [
        '```ts',
        'const early = 1;',
        '```',
        '',
        '```ts',
        "import { WidgetsApi } from '@widgetic/api-sdk-ts';",
        '```',
        '',
        '```ts',
        "import { ManagedUsersApi } from '@widgetic/api-sdk-ts';",
        'const managedUsersApi = new ManagedUsersApi();',
        '```',
        '',
        '```ts',
        'await managedUsersApi.getManagedUsers();',
        '```',
      ].join('\n')
    );
    const { samples } = collectPageTypeScriptSnippets(docsRoot);
    assert.equal(samples.length, 3, 'the first fence is not taken, the other three are');
    assert.match(samples[2].source, /^import \{ ManagedUsersApi \}/, 'the last fence follows the second import, not the first');
    assert.doesNotMatch(samples[2].source, /WidgetsApi/);
  } finally {
    fs.rmSync(docsRoot, { recursive: true, force: true });
  }
});

// --- Imports ----------------------------------------------------------------------------------------------------------------

test('the snippets a page imports are found with the page that imports them', () => {
  return withRepository(makeCurrentRepository, (docsRoot) => {
    const imports = findSnippetImports(docsRoot);
    assert.equal(imports.length, Object.keys(SNIPPET_PATHS).length);
    assert.deepEqual(imports[0], { page: 'docs/sdks/overview.mdx', snippetPath: 'snippets/sdk-versions.mdx' });
  });
});

// --- The drift check --------------------------------------------------------------------------------------------------------

test('pages that import current snippets are in step', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    const { problems, notices } = await findSdkDocsDrift({ docsRoot });
    assert.deepEqual(problems, []);
    assert.match(notices.join(' '), /gateway is not checked out/);
  }));

test('a snippet that was edited by hand is a problem that says which command fixes it', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    fs.appendFileSync(path.join(docsRoot, SNIPPET_PATHS.versions), '\nedited\n');
    const { problems } = await findSdkDocsDrift({ docsRoot });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /snippets\/sdk-versions\.mdx is not what .* produce: run npm run sync-sdk-docs -- --offline/);
  }));

test('a page that imports a snippet that is not there, and a generated snippet no page imports, are both problems', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    const pagePath = path.join(docsRoot, 'docs/sdks/overview.mdx');
    const pageText = fs.readFileSync(pagePath, 'utf8').replace("'/snippets/sdk-install.mdx'", "'/snippets/sdk-missing.mdx'");
    fs.writeFileSync(pagePath, pageText);
    const { problems } = await findSdkDocsDrift({ docsRoot });
    assert.ok(problems.some((problem) => /docs\/sdks\/overview\.mdx imports snippets\/sdk-missing\.mdx, which does not exist/.test(problem)));
    assert.ok(problems.some((problem) => /snippets\/sdk-install\.mdx is generated but no page imports it/.test(problem)));
  }));

test('an input that changed without the snippets being written again is found', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    const registryPath = path.join(docsRoot, INPUT_PATHS.registry);
    const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    registry.sdks.python.latest = '1.12.0';
    fs.writeFileSync(registryPath, JSON.stringify(registry));
    const { problems } = await findSdkDocsDrift({ docsRoot });
    // Only the version table shows the version of the Python package, and docs.json has it as a variable
    assert.deepEqual(problems, [
      'snippets/sdk-versions.mdx is not what scripts/sdk-docs.config.json, openapi/sdk-registry.json, openapi/widgetic-api-public.json, openapi/overlays/code-samples.overlay.json, openapi/sdk-signatures.json, scripts/openapi-overlay.config.json produce: run npm run sync-sdk-docs -- --offline.',
      'docs.json says pythonSdkVersion is 1.11.151, and the registry snapshot (openapi/sdk-registry.json) says 1.12.0: run npm run sync-sdk-docs -- --offline.',
    ]);
  }));

// --- The version variables of docs.json ---------------------------------------------------------------------------------------

/** docs.json of a scratch repository, with `change` applied to its variables (a name set to `undefined` is taken out). */
function changeVariables(docsRoot, change) {
  const docsPath = path.join(docsRoot, 'docs.json');
  const docs = JSON.parse(fs.readFileSync(docsPath, 'utf8'));
  change(docs.variables);
  fs.writeFileSync(docsPath, `${JSON.stringify(docs, null, 2)}\n`);
}

test('the version variables of docs.json are the releases of the snapshot, one for each SDK and each tool package', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    const docs = JSON.parse(fs.readFileSync(path.join(docsRoot, 'docs.json'), 'utf8'));
    assert.deepEqual(
      Object.keys(docs.variables),
      ['bashSdkVersion', 'cliVersion', 'csharpSdkVersion', 'goSdkVersion', 'javaSdkVersion', 'phpSdkVersion', 'pythonSdkVersion', 'rubySdkVersion', 'typescriptSdkVersion'],
      'one for each SDK and the tool package, in order, so the file does not change between runs',
    );
    assert.equal(docs.variables.typescriptSdkVersion, '3.0.0');
    assert.equal(docs.variables.cliVersion, '0.1.16');
    assert.deepEqual((await findSdkDocsDrift({ docsRoot })).problems, []);
  }));

test('a version variable that was edited by hand, or never written, names the variable, both numbers and the command that fixes it', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    changeVariables(docsRoot, (variables) => {
      variables.cliVersion = '0.1.15';
      delete variables.goSdkVersion;
    });
    const { problems } = await findSdkDocsDrift({ docsRoot });
    assert.deepEqual(problems, [
      'docs.json says cliVersion is 0.1.15, and the registry snapshot (openapi/sdk-registry.json) says 0.1.16: run npm run sync-sdk-docs -- --offline.',
      'docs.json has no variable goSdkVersion, and the registry snapshot (openapi/sdk-registry.json) says 1.11.151: run npm run sync-sdk-docs -- --offline.',
    ]);
  }));

test('a version variable of an SDK that is not in the config any more is left over, and a variable somebody wrote for another reason is left alone', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    changeVariables(docsRoot, (variables) => {
      variables.swiftSdkVersion = '1.0.0';
      variables.supportHours = '9 to 5';
    });
    const { problems } = await findSdkDocsDrift({ docsRoot });
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], /^docs\.json has the variable swiftSdkVersion, and the registry snapshot \(openapi\/sdk-registry\.json\) has nothing for it \(any more\)/);
  }));

test('a docs.json that cannot be read is a problem with its own words, not a crash', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    fs.writeFileSync(path.join(docsRoot, 'docs.json'), '{ "variables": { "cliVersion": 16 } }');
    const { problems } = await findSdkDocsDrift({ docsRoot });
    assert.deepEqual(problems, ['docs.json: the variable cliVersion must be text ("159", not 159): Mintlify only takes strings.']);
    fs.rmSync(path.join(docsRoot, 'docs.json'));
    assert.match((await findSdkDocsDrift({ docsRoot })).problems.join('\n'), /Could not read docs\.json/);
  }));

// --- The gateway's names ----------------------------------------------------------------------------------------------------

/** A folder shaped like the gateway, with the manifests of the SDKs. `overrides` changes what a manifest says. */
function makeGateway(overrides = {}) {
  const gatewayRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-gateway-'));
  const files = {
    'scripts/sdk/public-package/package.template.json': JSON.stringify({ name: overrides.typescript || '@widgetic/api-sdk-ts' }),
    'client-sdk/client-python/setup.py': `NAME = "${overrides.python || 'api-sdk-py'}"\nVERSION = "1.0.0"\n`,
    'client-sdk/client-go/go.mod': `module ${overrides.go || 'github.com/widgetic/api-sdk-go'}\n\ngo 1.18\n`,
    'client-sdk/client-java/pom.xml': '<project>\n  <groupId>com.widgetic</groupId>\n  <artifactId>api-sdk-java</artifactId>\n  <build><plugins><plugin><groupId>org.apache.maven.plugins</groupId></plugin></plugins></build>\n</project>\n',
    'client-sdk/client-csharp/src/Widgetic.ApiSdk.Cs/Widgetic.ApiSdk.Cs.csproj': '<Project><PropertyGroup><PackageId>Widgetic.ApiSdk.Cs</PackageId></PropertyGroup></Project>',
    'client-sdk/client-ruby/api-sdk-rb.gemspec': '  s.name        = "api-sdk-rb"\n',
    'client-sdk/client-php/composer.json': JSON.stringify({ name: 'widgetic/api-sdk-php' }),
  };
  for (const [relativePath, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(gatewayRoot, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(gatewayRoot, relativePath), content);
  }
  return gatewayRoot;
}

test('the gateway manifests give each SDK its package name, and the Bash client has none', () => {
  const gatewayRoot = makeGateway();
  try {
    assert.deepEqual(readGatewayPackageNames(gatewayRoot), {
      typescript: '@widgetic/api-sdk-ts',
      python: 'api-sdk-py',
      go: 'github.com/widgetic/api-sdk-go',
      java: 'com.widgetic:api-sdk-java',
      csharp: 'Widgetic.ApiSdk.Cs',
      ruby: 'api-sdk-rb',
      php: 'widgetic/api-sdk-php',
    });
  } finally {
    fs.rmSync(gatewayRoot, { recursive: true, force: true });
  }
});

test('a package the gateway builds under another name is a problem; a manifest that is not there is a warning', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    const matchingGateway = makeGateway();
    const renamedGateway = makeGateway({ python: 'widgetic-api' });
    try {
      assert.deepEqual((await findSdkDocsDrift({ docsRoot, gatewayRoot: matchingGateway })).problems, []);

      const renamed = await findSdkDocsDrift({ docsRoot, gatewayRoot: renamedGateway });
      assert.deepEqual(renamed.problems, ['Python: the gateway builds the package "widgetic-api", the docs say "api-sdk-py" (scripts/sdk-docs.config.json).']);

      fs.rmSync(path.join(matchingGateway, 'client-sdk/client-ruby/api-sdk-rb.gemspec'));
      const unreadable = await findSdkDocsDrift({ docsRoot, gatewayRoot: matchingGateway });
      assert.deepEqual(unreadable.problems, []);
      assert.match(unreadable.warnings.join(' '), /Ruby: the gateway's manifest for api-sdk-rb could not be read/);
    } finally {
      fs.rmSync(matchingGateway, { recursive: true, force: true });
      fs.rmSync(renamedGateway, { recursive: true, force: true });
    }
  }));

// --- The registries, live ---------------------------------------------------------------------------------------------------

/** A fake npm that answers for every SDK and the tool of the fixtures, with the version `versionOf` gives it. */
function fakeNpm(versionOf) {
  const packageAnswer = (version) => ({ 'dist-tags': { latest: version }, versions: { [version]: {} } });
  const answers = {};
  for (const sdk of CONFIG.sdks) answers[`https://registry.npmjs.org/${sdk.packageName.replace('/', '%2F')}`] = packageAnswer(versionOf(sdk.id));
  answers['https://registry.npmjs.org/@widgetic%2Fcli'] = packageAnswer(versionOf('cli'));
  return { getJson: async (address) => answers[address], getText: async () => '' };
}

/** The fixtures read every SDK from its own registry; for this test they are all "npm", so one fake answers for them. */
function useNpmForEverySdk(docsRoot) {
  const configPath = path.join(docsRoot, INPUT_PATHS.config);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  config.sdks = config.sdks.map((sdk) => ({ ...sdk, registry: 'npm' }));
  config.toolPackages = [{ packageName: '@widgetic/cli', variableName: 'cliVersion' }];
  fs.writeFileSync(configPath, JSON.stringify(config));

  // What the docs show is what that fake npm answered for the version the registry file has: 1.11.151 (3.0.0 for TypeScript)
  const registry = JSON.parse(JSON.stringify(REGISTRY));
  for (const sdk of config.sdks) registry.sdks[sdk.id] = { packageName: sdk.packageName, registry: 'npm', latest: sdk.id === 'typescript' ? '3.0.0' : '1.11.151', declaredRequirement: null };
  registry.toolPackages = { '@widgetic/cli': { latest: '0.1.16', declaredRequirement: null } };
  fs.writeFileSync(path.join(docsRoot, INPUT_PATHS.registry), JSON.stringify(registry));
  const inputs = readInputs(docsRoot);
  writeSnippets(buildSnippets(inputs), docsRoot);
  writeSiteVariables(buildRegistryVariables(inputs), docsRoot);
}

const SHOWN_VERSIONS = (id) => (id === 'typescript' ? '3.0.0' : id === 'cli' ? '0.1.16' : '1.11.151');

test('live: registries that have nothing new are in step, and a requirement checked with an older release is only a warning', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    useNpmForEverySdk(docsRoot);
    const inStep = await findSdkDocsDrift({ docsRoot, live: true, io: fakeNpm(SHOWN_VERSIONS) });
    assert.deepEqual(inStep.problems, []);
    assert.deepEqual(inStep.warnings, []);
  }));

test('live: a registry with a newer release is a problem that names the language and both versions', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    useNpmForEverySdk(docsRoot);
    const { problems, warnings } = await findSdkDocsDrift({ docsRoot, live: true, io: fakeNpm((id) => (id === 'typescript' ? '3.1.0' : SHOWN_VERSIONS(id))) });
    assert.ok(problems.includes('TypeScript: npm has 3.1.0, the docs show 3.0.0: run npm run sync-sdk-docs.'), problems.join('\n'));
    assert.ok(warnings.some((warning) => /TypeScript: "Node\.js 18 or later" was checked with 3\.0\.0, and 3\.1\.0 is out/.test(warning)), warnings.join('\n'));
  }));

test('live: a newer tool package is a problem too, and a live check without a network is refused', () =>
  withRepository(makeCurrentRepository, async (docsRoot) => {
    useNpmForEverySdk(docsRoot);
    const { problems } = await findSdkDocsDrift({ docsRoot, live: true, io: fakeNpm((id) => (id === 'cli' ? '0.2.0' : SHOWN_VERSIONS(id))) });
    assert.deepEqual(problems, ['@widgetic/cli: npm has 0.2.0, the docs show 0.1.16: run npm run sync-sdk-docs.']);
    await assert.rejects(findSdkDocsDrift({ docsRoot, live: true }), /needs a network/);
  }));
