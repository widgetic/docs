'use strict';

/**
 * Tests for the live mode of the drift check of the "AI agents (MCP)" pages (`scripts/lib/agentDocsLive.js`).
 *
 * Run with: node --test scripts/__tests__/agentDocsLive.test.js
 *
 * The host is never asked: `fetchLiveDocuments` takes a `fetch`, and the rules take the texts of the four answers. Each rule is shown to
 * fail by changing one thing of a set of answers and pages that agree.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { LIVE_ADDRESSES, checkLiveAgentDocs, checkPublishedScopes, fetchLiveDocuments, readLiveContract } = require('../lib/agentDocsLive');
const {
  AUTHENTICATION_PAGE,
  BUILD_A_CLIENT_PAGE,
  CONTRACT_VERSION,
  MENTION_PAGES,
  TOOLS_PAGE,
} = require('./fixtures/agentDocsFixtures');

// ---------------------------------------------------------------------------------------------
// Fixtures: what the host publishes when it agrees with the three-tool pages of the fixtures module.
// ---------------------------------------------------------------------------------------------

const DOCS_AUTHENTICATION_ADDRESS = 'https://docs.widgetic.com/docs/agents/authentication';
const DOCS_OVERVIEW_ADDRESS = 'https://docs.widgetic.com/docs/agents/overview';

const contractDocument = (overrides = {}) => ({
  schemaVersion: 1,
  server: 'widgetic',
  contractVersion: CONTRACT_VERSION,
  toolCount: 3,
  tools: ['get_thing', 'make_thing', 'publish_thing'],
  ...overrides,
});

const protectedResourceDocument = (overrides = {}) => ({
  resource: 'https://mcp.widgetic.com',
  scopes_supported: ['widgetic.read', 'widgetic.write'],
  resource_documentation: DOCS_AUTHENTICATION_ADDRESS,
  ...overrides,
});

const authorizationServerDocument = (overrides = {}) => ({
  issuer: 'https://mcp.widgetic.com',
  scopes_supported: ['openid', 'widgetic.read', 'widgetic.write'],
  service_documentation: DOCS_AUTHENTICATION_ADDRESS,
  ...overrides,
});

/** The input of `checkLiveAgentDocs` for a host that agrees with the pages; each key can be replaced. */
function liveInput(overrides = {}) {
  return {
    contractText: JSON.stringify(contractDocument()),
    protectedResourceText: JSON.stringify(protectedResourceDocument()),
    authorizationServerText: JSON.stringify(authorizationServerDocument()),
    redirectLocation: DOCS_OVERVIEW_ADDRESS,
    toolsPage: TOOLS_PAGE,
    authenticationPage: AUTHENTICATION_PAGE,
    buildAClientPage: BUILD_A_CLIENT_PAGE,
    mentionPages: MENTION_PAGES,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------------------------
// readLiveContract
// ---------------------------------------------------------------------------------------------

test('readLiveContract reads the version and the names of the tools in the order the host lists them', () => {
  assert.deepEqual(readLiveContract(JSON.stringify(contractDocument())), {
    contractVersion: CONTRACT_VERSION,
    toolNames: ['get_thing', 'make_thing', 'publish_thing'],
  });
});

test('readLiveContract refuses a document it cannot compare the pages with, and says which address gave it', () => {
  assert.throws(() => readLiveContract('<html>'), /widgetic-mcp-contract did not answer with JSON/);
  assert.throws(() => readLiveContract(JSON.stringify(contractDocument({ contractVersion: undefined }))), /has no contractVersion/);
  assert.throws(() => readLiveContract(JSON.stringify(contractDocument({ contractVersion: '' }))), /has no contractVersion/);
  assert.throws(() => readLiveContract(JSON.stringify(contractDocument({ tools: [], toolCount: 0 }))), /has no list of tool names/);
  assert.throws(() => readLiveContract(JSON.stringify(contractDocument({ tools: 'get_thing' }))), /has no list of tool names/);
  assert.throws(() => readLiveContract(JSON.stringify(contractDocument({ tools: ['get_thing', 7], toolCount: 2 }))), /has no list of tool names/);
  assert.throws(() => readLiveContract('null'), /has no contractVersion/);
});

test('readLiveContract refuses a document whose count is not the length of its list', () => {
  assert.throws(() => readLiveContract(JSON.stringify(contractDocument({ toolCount: 5 }))), /says toolCount 5 and lists 3 tools/);
});

// ---------------------------------------------------------------------------------------------
// checkLiveAgentDocs
// ---------------------------------------------------------------------------------------------

test('checkLiveAgentDocs finds nothing when the host publishes what the pages say', () => {
  assert.deepEqual(checkLiveAgentDocs(liveInput()), []);
});

test('checkLiveAgentDocs reports a release of the contract that the example does not show', () => {
  const problems = checkLiveAgentDocs(liveInput({ contractText: JSON.stringify(contractDocument({ contractVersion: '1.2.4' })) }));
  assert.deepEqual(problems, [`build-a-client.mdx: the example of the contract document says contractVersion ${CONTRACT_VERSION} but the contract is at 1.2.4.`]);
});

test('checkLiveAgentDocs reports a tool the host serves and the pages do not describe, in the count and in both tables and the sections', () => {
  const contractText = JSON.stringify(contractDocument({ toolCount: 4, tools: ['get_thing', 'make_thing', 'publish_thing', 'delete_thing'] }));
  const problems = checkLiveAgentDocs(liveInput({ contractText }));
  assert.ok(problems.includes('build-a-client.mdx: the example of the contract document says toolCount 3 but the contract has 4 tools.'), problems.join('\n'));
  assert.ok(problems.includes('tools.mdx: the "At a glance" table has no row for delete_thing.'), problems.join('\n'));
  assert.ok(problems.includes('tools.mdx: the flags table has no row for delete_thing.'), problems.join('\n'));
  assert.ok(problems.includes('tools.mdx: there is no section for delete_thing.'), problems.join('\n'));
});

test('checkLiveAgentDocs reports a tool the pages describe and the host no longer serves', () => {
  const contractText = JSON.stringify(contractDocument({ toolCount: 2, tools: ['get_thing', 'make_thing'] }));
  const problems = checkLiveAgentDocs(liveInput({ contractText }));
  assert.ok(problems.includes('tools.mdx: the "At a glance" table lists publish_thing, which is not in the contract.'), problems.join('\n'));
  assert.ok(problems.includes('tools.mdx: the flags table lists publish_thing, which is not in the contract.'), problems.join('\n'));
  assert.ok(problems.includes('tools.mdx: there is a section for publish_thing, which is not in the contract.'), problems.join('\n'));
});

test('checkLiveAgentDocs reports a tool that a page names and the host does not serve', () => {
  const mentionPages = { ...MENTION_PAGES, 'build-a-client.mdx': BUILD_A_CLIENT_PAGE.replace('Call `get_thing` first.', 'Call `get_thign` first.') };
  assert.notEqual(mentionPages['build-a-client.mdx'], BUILD_A_CLIENT_PAGE);
  const problems = checkLiveAgentDocs(liveInput({ mentionPages }));
  assert.deepEqual(problems, ['build-a-client.mdx: `get_thign` looks like a tool name but is not in the contract.']);
});

test('checkLiveAgentDocs does not report what the host does not publish: the permission, the credits and the flags of a tool', () => {
  const toolsPage = TOOLS_PAGE.replace('`widgetic.write` | 20', '`widgetic.delete` | 99').replace('| `get_thing` | yes | no | no |', '| `get_thing` | no | yes | yes |');
  assert.notEqual(toolsPage, TOOLS_PAGE);
  assert.deepEqual(checkLiveAgentDocs(liveInput({ toolsPage })), []);
});

test('checkLiveAgentDocs reports a permission the host offers and the page does not list, and one it lists that the host dropped', () => {
  const offered = checkLiveAgentDocs(
    liveInput({ authorizationServerText: JSON.stringify(authorizationServerDocument({ scopes_supported: ['openid', 'widgetic.read', 'widgetic.write', 'widgetic.delete'] })) }),
  );
  assert.deepEqual(offered, ['authentication.mdx: the permissions table has no row for widgetic.delete, which the host offers.']);

  const dropped = checkLiveAgentDocs(
    liveInput({ authorizationServerText: JSON.stringify(authorizationServerDocument({ scopes_supported: ['openid', 'widgetic.read'] })) }),
  );
  assert.deepEqual(dropped, ['authentication.mdx: the permissions table lists widgetic.write, which the host does not offer.']);
});

test('checkPublishedScopes says so when the page has no permissions section, and takes a host that lists no scopes for one that offers none', () => {
  assert.deepEqual(checkPublishedScopes({ authorizationServer: authorizationServerDocument(), authenticationPage: '## Nothing' }), [
    'authentication.mdx: there is no "### Permissions" section.',
  ]);
  const problems = checkPublishedScopes({ authorizationServer: {}, authenticationPage: AUTHENTICATION_PAGE });
  assert.equal(problems.length, 3, 'every row of the table is one the host does not offer');
});

test('checkLiveAgentDocs reports a documentation address of the metadata that is not the page it is meant to open', () => {
  const resource = checkLiveAgentDocs(
    liveInput({ protectedResourceText: JSON.stringify(protectedResourceDocument({ resource_documentation: 'https://docs.widgetic.com/agents/authentication' })) }),
  );
  assert.deepEqual(resource, [
    `${LIVE_ADDRESSES.protectedResource}: resource_documentation is "https://docs.widgetic.com/agents/authentication" but the page it opens is "${DOCS_AUTHENTICATION_ADDRESS}".`,
  ]);

  const server = checkLiveAgentDocs(
    liveInput({ authorizationServerText: JSON.stringify(authorizationServerDocument({ service_documentation: undefined })) }),
  );
  assert.deepEqual(server, [`${LIVE_ADDRESSES.authorizationServer}: service_documentation is "undefined" but the page it opens is "${DOCS_AUTHENTICATION_ADDRESS}".`]);
});

test('checkLiveAgentDocs reports a redirect of the bare host to another page, and no redirect at all', () => {
  assert.deepEqual(checkLiveAgentDocs(liveInput({ redirectLocation: 'https://widgetic.mintlify.app/docs/agents/overview' })), [
    `GET ${LIVE_ADDRESSES.bareHost} redirects to "https://widgetic.mintlify.app/docs/agents/overview" but the page it opens is "${DOCS_OVERVIEW_ADDRESS}".`,
  ]);
  for (const redirectLocation of [null, undefined]) {
    assert.deepEqual(checkLiveAgentDocs(liveInput({ redirectLocation })), [
      `GET ${LIVE_ADDRESSES.bareHost} does not redirect, and it is meant to open ${DOCS_OVERVIEW_ADDRESS}.`,
    ]);
  }
});

test('checkLiveAgentDocs does not guess when an answer is not JSON: it names the address', () => {
  assert.throws(() => checkLiveAgentDocs(liveInput({ protectedResourceText: 'Not Found' })), /oauth-protected-resource did not answer with JSON/);
  assert.throws(() => checkLiveAgentDocs(liveInput({ authorizationServerText: '' })), /oauth-authorization-server did not answer with JSON/);
});

// ---------------------------------------------------------------------------------------------
// fetchLiveDocuments
// ---------------------------------------------------------------------------------------------

/** A `fetch` that answers from a table of address to answer, and remembers what it was asked. */
function fakeFetch(routes) {
  const calls = [];
  const fetchFunction = async (address, options) => {
    calls.push({ address, options });
    const route = routes[address];
    if (route instanceof Error) throw route;
    if (route === undefined) return { status: 404, headers: new Headers(), text: async () => 'Not Found' };
    return { status: route.status === undefined ? 200 : route.status, headers: new Headers(route.headers || {}), text: async () => route.body || '' };
  };
  return { fetchFunction, calls };
}

const HEALTHY_ROUTES = () => ({
  [LIVE_ADDRESSES.contract]: { body: JSON.stringify(contractDocument()) },
  [LIVE_ADDRESSES.protectedResource]: { body: JSON.stringify(protectedResourceDocument()) },
  [LIVE_ADDRESSES.authorizationServer]: { body: JSON.stringify(authorizationServerDocument()) },
  [LIVE_ADDRESSES.bareHost]: { status: 302, headers: { location: DOCS_OVERVIEW_ADDRESS } },
});

test('fetchLiveDocuments asks the four addresses and hands back the text of each answer and the place the bare host redirects to', async () => {
  const { fetchFunction, calls } = fakeFetch(HEALTHY_ROUTES());
  const documents = await fetchLiveDocuments(fetchFunction);

  assert.equal(documents.contractText, JSON.stringify(contractDocument()));
  assert.equal(documents.protectedResourceText, JSON.stringify(protectedResourceDocument()));
  assert.equal(documents.authorizationServerText, JSON.stringify(authorizationServerDocument()));
  assert.equal(documents.redirectLocation, DOCS_OVERVIEW_ADDRESS);
  assert.deepEqual(
    calls.map((call) => call.address).sort(),
    Object.values(LIVE_ADDRESSES).sort(),
  );
});

test('fetchLiveDocuments does not follow the redirect of the bare host, asks for JSON elsewhere and never waits for ever', async () => {
  const { fetchFunction, calls } = fakeFetch(HEALTHY_ROUTES());
  await fetchLiveDocuments(fetchFunction);

  const bareHostCall = calls.find((call) => call.address === LIVE_ADDRESSES.bareHost);
  assert.equal(bareHostCall.options.redirect, 'manual');
  for (const call of calls) assert.ok(call.options.signal instanceof AbortSignal, `${call.address} has a time limit`);
  const contractCall = calls.find((call) => call.address === LIVE_ADDRESSES.contract);
  assert.equal(contractCall.options.headers.accept, 'application/json');
});

test('fetchLiveDocuments takes a bare host that does not redirect for one with no redirect, not for an error', async () => {
  const routes = HEALTHY_ROUTES();
  routes[LIVE_ADDRESSES.bareHost] = { status: 200, body: 'Widgetic MCP' };
  const documents = await fetchLiveDocuments(fakeFetch(routes).fetchFunction);
  assert.equal(documents.redirectLocation, null);
});

test('fetchLiveDocuments names the address that did not answer 200', async () => {
  const routes = HEALTHY_ROUTES();
  routes[LIVE_ADDRESSES.contract] = { status: 503 };
  await assert.rejects(fetchLiveDocuments(fakeFetch(routes).fetchFunction), /widgetic-mcp-contract answered 503/);
  const missing = HEALTHY_ROUTES();
  delete missing[LIVE_ADDRESSES.authorizationServer];
  await assert.rejects(fetchLiveDocuments(fakeFetch(missing).fetchFunction), /oauth-authorization-server answered 404/);
});

test('fetchLiveDocuments says which address could not be reached, and why', async () => {
  const routes = HEALTHY_ROUTES();
  routes[LIVE_ADDRESSES.protectedResource] = new Error('getaddrinfo ENOTFOUND mcp.widgetic.com');
  await assert.rejects(fetchLiveDocuments(fakeFetch(routes).fetchFunction), /oauth-protected-resource could not be reached: getaddrinfo ENOTFOUND/);
});
