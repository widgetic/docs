'use strict';

/**
 * Tests for how the SDK pages read the package registries (scripts/lib/sdkDocs/registries.js, versions.js).
 *
 * The answers below have the shape the registries really send (checked against them on the day this was written), cut down to the
 * fields the parsers read.
 *
 * Run with: node --test scripts/__tests__/sdkDocsRegistries.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { compareVersions, highestPlainVersion, isPlainVersion, stripVersionPrefix } = require('../lib/sdkDocs/versions');
const {
  describeJavaVersion,
  describeLowerBound,
  describeTargetFramework,
  expandMinifiedPackagistReleases,
  fetchRegistrySnapshot,
  mavenFolder,
  parseGitHubTags,
  parseGoModGoVersion,
  parseGoVersionList,
  parseMavenMetadata,
  parseNpmPackument,
  parseNugetIndex,
  parseNuspecTargetFramework,
  parsePackagistPackage,
  parsePomJavaVersion,
  parsePypiProject,
  parseRubyGemVersions,
} = require('../lib/sdkDocs/registries');

// --- Version numbers -------------------------------------------------------------------------------------------------------

test('only three whole numbers make a release: a pre-release is never "the latest"', () => {
  assert.equal(isPlainVersion('1.11.151'), true);
  assert.equal(isPlainVersion('v1.11.151'), true);
  assert.equal(isPlainVersion('0.0.0-stage'), false);
  assert.equal(isPlainVersion('2.0'), false);
  assert.equal(isPlainVersion('latest'), false);
});

test('versions are compared number by number, not as text', () => {
  assert.ok(compareVersions('1.11.151', '1.11.66') > 0, '151 is more than 66');
  assert.ok(compareVersions('1.9.0', '1.11.0') < 0, '9 is less than 11');
  assert.ok(compareVersions('3.0.0', '2.99.99') > 0);
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  assert.throws(() => compareVersions('1.0.0-beta', '1.0.0'), /both have to be plain versions/);
});

test('the highest plain version drops the v of a tag and skips pre-releases', () => {
  assert.equal(highestPlainVersion(['v1.11.66', 'v1.11.151', '0.0.0-stage', 'v1.11.111']), '1.11.151');
  assert.equal(highestPlainVersion(['0.0.0-stage']), null);
  assert.equal(highestPlainVersion([]), null);
  assert.equal(stripVersionPrefix('v1.2.3'), '1.2.3');
});

// --- What a package declares, in words ------------------------------------------------------------------------------------

test('a lower bound reads "or later", any other range is shown as written', () => {
  assert.equal(describeLowerBound('Node.js', '>=26.12.1'), 'Node.js 26.12.1 or later');
  assert.equal(describeLowerBound('Python', '>= 3.7'), 'Python 3.7 or later');
  assert.equal(describeLowerBound('Node.js', '^20 || ^22'), 'Node.js ^20 || ^22');
});

test('target frameworks and Java versions are written the way people say them', () => {
  assert.equal(describeTargetFramework('net8.0'), '.NET 8 or later');
  assert.equal(describeTargetFramework('netstandard2.0'), '.NET Standard 2.0');
  assert.equal(describeTargetFramework('net48'), '.NET Framework 4.8');
  assert.equal(describeJavaVersion('1.8'), 'Java 8 or later');
  assert.equal(describeJavaVersion('17'), 'Java 17 or later');
});

// --- Each registry ----------------------------------------------------------------------------------------------------------

test('npm: the latest tag, the other tags in a fixed order, and the engines of the latest release', () => {
  const answer = parseNpmPackument({
    'dist-tags': { next: '2.0.0', latest: '3.0.0', legacy: '1.11.151' },
    versions: { '3.0.0': { engines: { node: '>=26.12.1' } }, '2.0.0': {} },
  });
  assert.equal(answer.latest, '3.0.0');
  assert.deepEqual(Object.keys(answer.tags), ['latest', 'legacy', 'next']);
  assert.equal(answer.declaredRequirement, 'Node.js 26.12.1 or later');
});

test('npm: a package that declares no engines declares no requirement', () => {
  const answer = parseNpmPackument({ 'dist-tags': { latest: '2.1.10' }, versions: { '2.1.10': {} } });
  assert.equal(answer.declaredRequirement, null);
});

test('PyPI: the version pip installs, and the Python it declares when it declares one', () => {
  assert.deepEqual(parsePypiProject({ info: { version: '1.11.151', requires_python: null }, releases: { '1.11.151': [] } }), {
    latest: '1.11.151',
    tags: {},
    declaredRequirement: null,
  });
  assert.equal(parsePypiProject({ info: { version: '2.0.0', requires_python: '>=3.8' }, releases: {} }).declaredRequirement, 'Python 3.8 or later');
});

test('RubyGems: the Ruby version is in the versions list, not in the gem document', () => {
  const answer = parseRubyGemVersions([
    { number: '1.11.151', prerelease: false, ruby_version: '>= 2.7' },
    { number: '1.11.133', prerelease: false, ruby_version: '>= 2.7' },
  ]);
  assert.equal(answer.latest, '1.11.151');
  assert.equal(answer.declaredRequirement, 'Ruby 2.7 or later');
  assert.equal(parseRubyGemVersions([{ number: '2.0.0.rc1', prerelease: true, ruby_version: '>= 3' }, { number: '1.0.0', prerelease: false, ruby_version: null }]).latest, '1.0.0');
});

test('NuGet: the highest release of the index, and the framework of its nuspec', () => {
  assert.equal(parseNugetIndex({ versions: ['1.11.66', '1.11.151', '1.11.111'] }).latest, '1.11.151');
  const nuspec = '<package><metadata><dependencies><group targetFramework="net8.0"><dependency id="Newtonsoft.Json" /></group></dependencies></metadata></package>';
  assert.equal(parseNuspecTargetFramework(nuspec), '.NET 8 or later');
  assert.equal(parseNuspecTargetFramework('<package />'), null);
});

test('Maven Central: the highest release in maven-metadata.xml, and the Java the POM compiles for', () => {
  const metadata = '<metadata><versioning><versions><version>1.11.66</version><version>1.11.151</version><version>1.11.111</version></versions></versioning></metadata>';
  assert.equal(parseMavenMetadata(metadata).latest, '1.11.151');
  assert.equal(parsePomJavaVersion('<properties><java.version>1.8</java.version></properties>'), 'Java 8 or later');
  assert.equal(parsePomJavaVersion('<properties />'), null);
  assert.equal(mavenFolder('com.widgetic:api-sdk-java'), 'com/widgetic/api-sdk-java');
});

test('Packagist: releases come minified, so the older ones have to be filled in from the one before', () => {
  const minified = [
    { version: '1.11.151', require: { php: '^7.4 || ^8.0', 'ext-curl': '*' }, license: ['MIT'] },
    { version: '1.11.111' },
    { version: '1.11.66', license: '__unset' },
  ];
  const expanded = expandMinifiedPackagistReleases(minified);
  assert.deepEqual(expanded[1].require, { php: '^7.4 || ^8.0', 'ext-curl': '*' });
  assert.equal(expanded[2].license, undefined, '"__unset" removes a field');

  const answer = parsePackagistPackage({ minified: 'composer/2.0', packages: { 'widgetic/api-sdk-php': minified } }, 'widgetic/api-sdk-php');
  assert.equal(answer.latest, '1.11.151');
  assert.equal(answer.declaredRequirement, 'PHP ^7.4 or ^8.0', '"||" would cut a table cell in two');
});

test('Packagist: the latest is the highest version, not the first one listed', () => {
  const answer = parsePackagistPackage(
    { packages: { 'widgetic/api-sdk-php': [{ version: '1.11.66', require: { php: '^7.4' } }, { version: '1.11.151', require: { php: '^8.0' } }, { version: 'dev-main' }] } },
    'widgetic/api-sdk-php'
  );
  assert.equal(answer.latest, '1.11.151');
  assert.equal(answer.declaredRequirement, 'PHP ^8.0');
});

test('Go: the highest version of the list, and the go line of its go.mod', () => {
  assert.equal(parseGoVersionList('v1.11.66\nv1.11.151\nv1.11.111\n').latest, '1.11.151');
  assert.equal(parseGoVersionList('').latest, null);
  assert.equal(parseGoModGoVersion('module github.com/widgetic/api-sdk-go\n\ngo 1.18\n\nrequire x v1\n'), 'Go 1.18 or later');
  assert.equal(parseGoModGoVersion('module x\n'), null);
});

test('GitHub: the highest tag, without its v', () => {
  assert.equal(parseGitHubTags([{ name: 'v1.11.66' }, { name: 'v1.11.151' }, { name: 'nightly' }]).latest, '1.11.151');
});

// --- The whole snapshot -----------------------------------------------------------------------------------------------------

function fakeNetwork(answersByAddress) {
  const requestedAddresses = [];
  const answerFor = (address) => {
    requestedAddresses.push(address);
    if (!(address in answersByAddress)) throw new Error(`${address} answered 404`);
    return answersByAddress[address];
  };
  return { requestedAddresses, getJson: async (address) => answerFor(address), getText: async (address) => answerFor(address) };
}

const MINIMAL_CONFIG = {
  sdks: [
    { id: 'typescript', label: 'TypeScript', registry: 'npm', packageName: '@widgetic/api-sdk-ts' },
    { id: 'go', label: 'Go', registry: 'Go modules', packageName: 'github.com/widgetic/api-sdk-go' },
  ],
  toolPackages: [{ packageName: '@widgetic/cli' }],
};

const MINIMAL_ANSWERS = {
  'https://registry.npmjs.org/@widgetic%2Fapi-sdk-ts': { 'dist-tags': { latest: '3.0.0' }, versions: { '3.0.0': {} } },
  'https://registry.npmjs.org/@widgetic%2Fcli': { 'dist-tags': { latest: '0.1.16' }, versions: { '0.1.16': { engines: { node: '>=22.12.0' } } } },
  'https://proxy.golang.org/github.com/widgetic/api-sdk-go/@v/list': 'v1.11.66\nv1.11.151\n',
  'https://proxy.golang.org/github.com/widgetic/api-sdk-go/@v/v1.11.151.mod': 'module github.com/widgetic/api-sdk-go\n\ngo 1.18\n',
};

test('the snapshot holds the latest release of every SDK and tool, read from the address of its registry', async () => {
  const network = fakeNetwork(MINIMAL_ANSWERS);
  const snapshot = await fetchRegistrySnapshot(MINIMAL_CONFIG, network);
  assert.equal(snapshot.sdks.typescript.latest, '3.0.0');
  assert.equal(snapshot.sdks.go.latest, '1.11.151');
  assert.equal(snapshot.sdks.go.declaredRequirement, 'Go 1.18 or later');
  assert.deepEqual(snapshot.toolPackages['@widgetic/cli'], { latest: '0.1.16', declaredRequirement: 'Node.js 22.12.0 or later' });
  assert.ok(network.requestedAddresses.includes('https://registry.npmjs.org/@widgetic%2Fapi-sdk-ts'), 'a scoped npm package is asked for as @scope%2Fname');
});

test('a registry that does not answer stops the snapshot with the package named: nothing partial is written', async () => {
  const withoutGo = { ...MINIMAL_ANSWERS };
  delete withoutGo['https://proxy.golang.org/github.com/widgetic/api-sdk-go/@v/list'];
  await assert.rejects(fetchRegistrySnapshot(MINIMAL_CONFIG, fakeNetwork(withoutGo)), /Could not read github\.com\/widgetic\/api-sdk-go from Go modules: .* answered 404/);
});

test('a registry that lists only pre-releases is reported, not guessed at', async () => {
  const onlyPrereleases = { ...MINIMAL_ANSWERS, 'https://proxy.golang.org/github.com/widgetic/api-sdk-go/@v/list': 'v0.0.0-stage\n' };
  await assert.rejects(fetchRegistrySnapshot(MINIMAL_CONFIG, fakeNetwork(onlyPrereleases)), /Go modules lists no plain release/);
});

test('a registry the reader does not know is reported with the SDK that names it', async () => {
  const config = { sdks: [{ id: 'swift', label: 'Swift', registry: 'SwiftPM', packageName: 'x' }], toolPackages: [] };
  await assert.rejects(fetchRegistrySnapshot(config, fakeNetwork({})), /The Swift SDK names a registry \(SwiftPM\) that .* does not know/);
});
