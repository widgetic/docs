'use strict';

/**
 * Tests for the addresses of the endpoint pages (`scripts/lib/endpointPages.js`).
 *
 * Run with: node --test scripts/__tests__/endpointPages.test.js
 *
 * Mintlify makes the pages of an OpenAPI description by itself, so there is no file to look for: the address is computed from the tag and
 * the operationId. The rules were checked against the addresses of the Mintlify preview (all 169 answered), and the tests keep them:
 * the small cases here show each rule, and the last ones read the real navigation and the real command reference, because the page
 * "Find a command" says that the last two parts of an address are the group and the command of the CLI.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  CLI_GROUP_OF_ADDRESS_GROUP,
  ENDPOINT_PAGE_DIRECTORY,
  findOperationIdSpecSources,
  isEndpointPageAddress,
  listEndpointPages,
  readEndpointPages,
  toOperationSegment,
  toTagSegment,
} = require('../lib/endpointPages');
const { readCliCommands } = require('../lib/codeSamples/cliCommands');

const DOCS_ROOT = path.resolve(__dirname, '..', '..');
const SPEC_SOURCE = 'openapi/widgetic-api-public.json';

/** A specification with the operations given as [method, path, tag, operationId, extras]. */
function specificationWith(...operations) {
  const paths = {};
  for (const [method, operationPath, tag, operationId, extras = {}] of operations) {
    paths[operationPath] = paths[operationPath] ?? {};
    paths[operationPath][method] = { operationId, summary: operationId, tags: [tag], ...extras };
  }
  return { openapi: '3.0.0', paths };
}

/** A `docs.json` with one tab that reads the specification the way the real one does, listing the operations given. */
function docsConfigListing(operationKeys, openapi = { source: SPEC_SOURCE, slug: 'operationId' }) {
  return { navigation: { tabs: [{ tab: 'API reference', openapi, groups: [{ group: 'Widgets', pages: operationKeys }] }] } };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The two parts of an address
// ---------------------------------------------------------------------------------------------------------------------------------

test('a tag becomes a part of the address by Mintlify\'s rule: spaces to hyphens, { } ( ) , . \' / removed, lower case', () => {
  assert.equal(toTagSegment('Widgets'), 'widgets');
  assert.equal(toTagSegment('Managed Users'), 'managed-users');
  assert.equal(toTagSegment('Brand Kit'), 'brand-kit');
  assert.equal(toTagSegment('Public Embed'), 'public-embed');
  assert.equal(toTagSegment("Users/Keys (beta), v2.0's"), 'userskeys-beta-v20s');
});

test('an operationId becomes a part of the address in kebab case', () => {
  assert.equal(toOperationSegment('getWidgets'), 'get-widgets');
  assert.equal(toOperationSegment('createManagedUser'), 'create-managed-user');
  assert.equal(toOperationSegment('getAllCanvases'), 'get-all-canvases');
  assert.equal(toOperationSegment('create_action'), 'create-action');
  assert.equal(toOperationSegment('list-uploads'), 'list-uploads');
  assert.equal(toOperationSegment('widgets'), 'widgets');
});

test('an operationId with the acronym AB between two words keeps AB as one word, as Mintlify\'s preview does', () => {
  // Checked on 2 Dec 2026 against `mintlify dev`: these addresses were served, and the same ones spelled `a-b` were refused (404).
  assert.equal(toOperationSegment('listWorkspaceABTests'), 'list-workspace-ab-tests');
  assert.equal(toOperationSegment('getWorkspaceABTestStatistics'), 'get-workspace-ab-test-statistics');
  assert.equal(toOperationSegment('checkWorkspaceABTestAutoStop'), 'check-workspace-ab-test-auto-stop');
  assert.equal(toOperationSegment('getCompositionABGoalTargets'), 'get-composition-ab-goal-targets');
  // The tag of those calls: the slash goes, so "A/B Testing" is `ab-testing`
  assert.equal(toTagSegment('A/B Testing'), 'ab-testing');
});

test('an operationId keeps only ASCII letters and numbers', () => {
  assert.equal(toOperationSegment('get.Widgets!'), 'get-widgets');
  assert.equal(toOperationSegment('getWidgétsList'), 'get-widgts-list');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The specifications that are read with an operationId slug
// ---------------------------------------------------------------------------------------------------------------------------------

test('only a specification that the navigation reads with slug operationId has addresses made of the operationId', () => {
  const navigation = {
    tabs: [
      { tab: 'API reference', openapi: { source: '/openapi/widgetic-api-public.json', slug: 'operationId', overlays: ['a.json'] }, groups: [] },
      { tab: 'Other', openapi: { source: 'openapi/other.json' }, groups: [] },
      { tab: 'Plain', openapi: 'openapi/plain.json', groups: [] },
      { tab: 'Summary', openapi: { source: 'openapi/summary.json', slug: 'summary' }, groups: [] },
    ],
  };
  assert.deepEqual([...findOperationIdSpecSources(navigation)], ['openapi/widgetic-api-public.json']);
  assert.deepEqual([...findOperationIdSpecSources(undefined)], []);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The pages of a site
// ---------------------------------------------------------------------------------------------------------------------------------

test('an endpoint page is made for each operation the navigation lists: its address, group and command', () => {
  const openApiDocuments = {
    [SPEC_SOURCE]: specificationWith(
      ['get', '/widgets', 'Widgets', 'getWidgets'],
      ['post', '/widgets', 'Widgets', 'createWidget'],
      ['get', '/managed-users', 'Managed Users', 'getAllManagedUsers'],
    ),
  };
  const pages = listEndpointPages({ docsConfig: docsConfigListing(['GET /widgets', 'POST /widgets', 'GET /managed-users']), openApiDocuments });

  assert.deepEqual(
    pages.map(({ slug, group, command, operationId, tag }) => ({ slug, group, command, operationId, tag })),
    [
      { slug: 'api-reference/widgets/get-widgets', group: 'widgets', command: 'get-widgets', operationId: 'getWidgets', tag: 'Widgets' },
      { slug: 'api-reference/widgets/create-widget', group: 'widgets', command: 'create-widget', operationId: 'createWidget', tag: 'Widgets' },
      { slug: 'api-reference/managed-users/get-all-managed-users', group: 'managed-users', command: 'get-all-managed-users', operationId: 'getAllManagedUsers', tag: 'Managed Users' },
    ],
  );
  assert.equal(ENDPOINT_PAGE_DIRECTORY, 'api-reference');
});

test('an operation the navigation does not list has no page, nor one that is listed and not in the specification, nor an excluded one', () => {
  const openApiDocuments = {
    [SPEC_SOURCE]: specificationWith(
      ['get', '/widgets', 'Widgets', 'getWidgets'],
      ['get', '/unlisted', 'Widgets', 'getUnlisted'],
      ['get', '/excluded', 'Widgets', 'getExcluded', { 'x-excluded': true }],
    ),
  };
  const pages = listEndpointPages({ docsConfig: docsConfigListing(['GET /widgets', 'GET /gone', 'GET /excluded']), openApiDocuments });

  assert.deepEqual(pages.map((page) => page.slug), ['api-reference/widgets/get-widgets']);
});

test('an operation listed twice has one page', () => {
  const openApiDocuments = { [SPEC_SOURCE]: specificationWith(['get', '/widgets', 'Widgets', 'getWidgets']) };
  const pages = listEndpointPages({ docsConfig: docsConfigListing(['GET /widgets', 'GET /widgets']), openApiDocuments });
  assert.equal(pages.length, 1);
});

test('a specification read without slug operationId gets no computed address: its slugs come from the summaries', () => {
  const openApiDocuments = { [SPEC_SOURCE]: specificationWith(['get', '/widgets', 'Widgets', 'getWidgets']) };
  assert.deepEqual(listEndpointPages({ docsConfig: docsConfigListing(['GET /widgets'], { source: SPEC_SOURCE }), openApiDocuments }), []);
});

test('a specification the folder does not hold gives no page, and a folder without docs.json gives none either', () => {
  assert.deepEqual(listEndpointPages({ docsConfig: docsConfigListing(['GET /widgets']), openApiDocuments: {} }), []);

  const emptyFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'endpoint-pages-'));
  try {
    assert.deepEqual(readEndpointPages(emptyFolder), []);
  } finally {
    fs.rmSync(emptyFolder, { recursive: true, force: true });
  }
});

test('an address is an endpoint page when its path, with or without a slash at the end, is one of the pages', () => {
  const slugs = new Set(['api-reference/widgets/get-widgets']);
  assert.equal(isEndpointPageAddress('/api-reference/widgets/get-widgets', slugs), true);
  assert.equal(isEndpointPageAddress('/api-reference/widgets/get-widgets/', slugs), true);
  assert.equal(isEndpointPageAddress('/api-reference/widgets/get-widget', slugs), false);
  assert.equal(isEndpointPageAddress('api-reference/widgets/get-widgets', slugs), false, 'a link without the slash is relative to its page');
  assert.equal(isEndpointPageAddress('', slugs), false);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// This site
// ---------------------------------------------------------------------------------------------------------------------------------

test('this site has an endpoint page for each of its operations, and the identifiers are plain camel case the rule was checked on', () => {
  const pages = readEndpointPages(DOCS_ROOT);
  const specification = JSON.parse(fs.readFileSync(path.join(DOCS_ROOT, SPEC_SOURCE), 'utf8'));
  const operationCount = Object.values(specification.paths).reduce(
    (count, pathItem) => count + ['get', 'put', 'post', 'delete', 'patch'].filter((method) => pathItem[method]).length,
    0,
  );

  assert.equal(pages.length, operationCount, 'every operation of the public description is listed in the navigation, and has a page');
  assert.equal(new Set(pages.map((page) => page.slug)).size, pages.length, 'no two operations share an address');

  // The rule for the address was checked against Mintlify's own for names of this shape (digits and symbols were not in any of
  // them). A new kind of name has to be looked at before the check trusts the address it computes.
  //
  // One acronym has been looked at: `AB`, between two words, in the 13 names of the A/B test calls (`listWorkspaceABTests`,
  // `getCompositionABGoalTargets`). On 2 Dec 2026 Mintlify's own preview (`mintlify dev`, run from this repository) served every one of
  // those pages at the address the rule computes, with `ab` as one word (`api-reference/ab-testing/list-workspace-ab-tests`), and
  // answered 404 for the same address spelled `a-b`. Any other run of capitals is still a name nobody has looked at.
  const NAME_SHAPE_CHECKED_AGAINST_MINTLIFY = /^[a-z]+(?:[A-Z][a-z]+|AB(?=[A-Z][a-z]))*$/;
  for (const page of pages) {
    assert.match(page.operationId, NAME_SHAPE_CHECKED_AGAINST_MINTLIFY, `${page.operationId}: the address of this name is not checked against Mintlify's`);
  }
});

test('the last two parts of the address of an endpoint page are the group and the command of the CLI', () => {
  const pages = readEndpointPages(DOCS_ROOT);
  const commandsByOperationId = readCliCommands();
  assert.ok(commandsByOperationId.size > 100, 'the command reference is on disk');

  // A call that is in no CLI release yet has no command until the CLI release that follows the gateway release is synced: the samples
  // config lists it as a gap of the CLI, with the reason
  const codeSamplesConfig = JSON.parse(fs.readFileSync(path.join(DOCS_ROOT, 'scripts/code-samples.config.json'), 'utf8'));
  const operationsWithoutCliYet = new Set(
    Object.entries(codeSamplesConfig.knownGaps)
      .filter(([, gap]) => gap.languages.includes('cli'))
      .map(([operationId]) => operationId),
  );

  // One group is spelled two ways (`CLI_GROUP_OF_ADDRESS_GROUP`: `ab-testing` in the address, `a-b-testing` in the CLI), and the page
  // docs/cli/find-a-command.mdx tells the reader so. Any other pair would be a mismatch this test reports.
  assert.deepEqual([...CLI_GROUP_OF_ADDRESS_GROUP], [['ab-testing', 'a-b-testing']]);

  const mismatches = [];
  const withoutCommand = [];
  for (const page of pages) {
    const command = commandsByOperationId.get(page.operationId);
    if (!command) {
      if (!operationsWithoutCliYet.has(page.operationId)) withoutCommand.push(page.tag);
      continue;
    }
    const expectedCommandPath = `widgetic api ${CLI_GROUP_OF_ADDRESS_GROUP.get(page.group) ?? page.group} ${page.command}`;
    if (command.commandPath !== expectedCommandPath) mismatches.push(`${page.slug}: the CLI says "${command.commandPath}", the address says "${expectedCommandPath}"`);
  }

  assert.deepEqual(mismatches, []);
  // The one group the CLI does not have is the one for visitors of an embed: no key is involved.
  assert.deepEqual([...new Set(withoutCommand)], ['Public Embed']);
});
