'use strict';

/**
 * The live mode of `check-agent-docs-drift`: the "AI agents (MCP)" pages against what the MCP host publishes now, with no checkout of the
 * gateway.
 *
 * The host answers four questions that need no key, and each one is the truth about something the pages say:
 *
 *   /.well-known/widgetic-mcp-contract         the version of the tool contract, how many tools there are and their names: what the example on
 *                                              "Build your own client" shows, every tool a page names, and the tools reference (a row in both
 *                                              of its tables and a section for each tool);
 *   /.well-known/oauth-protected-resource      the page that its metadata sends a client to (`resource_documentation`);
 *   /.well-known/oauth-authorization-server    the permissions (`scopes_supported`) that the authentication page lists, and the page that its
 *                                              metadata sends a client to (`service_documentation`);
 *   GET /                                      where a browser that opens the bare host is redirected.
 *
 * What the contract document does not say (the permission, the credits and the three flags of each tool, the words of the consent page)
 * is in the gateway's own source, and `check-agent-docs-drift` without `--live` compares those. Run the live mode after a release of the
 * gateway: until it is deployed the host still publishes the old contract, and a page that is already right fails.
 *
 * Everything but `fetchLiveDocuments` is pure: it takes the texts and returns sentences. `fetchLiveDocuments` takes the `fetch` it should
 * use, so that the tests never touch the network.
 */

const {
  DOCS_ORIGIN,
  GATEWAY_LINKS,
  checkContractExample,
  checkToolNamesMentioned,
  checkToolsPage,
  readDocumentedScopes,
} = require('./agentDocsDrift');

const MCP_ORIGIN = 'https://mcp.widgetic.com';

/** The four addresses the live mode asks. */
const LIVE_ADDRESSES = {
  contract: `${MCP_ORIGIN}/.well-known/widgetic-mcp-contract`,
  protectedResource: `${MCP_ORIGIN}/.well-known/oauth-protected-resource`,
  authorizationServer: `${MCP_ORIGIN}/.well-known/oauth-authorization-server`,
  bareHost: `${MCP_ORIGIN}/`,
};

/** How long the host has to answer one of the four questions. */
const REQUEST_TIMEOUT_MILLISECONDS = 15_000;

/** The response of the host to a request, or an error that says which address could not be reached and why. */
async function askHost({ fetchFunction, address, options }) {
  let response;
  try {
    response = await fetchFunction(address, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS) });
  } catch (error) {
    throw new Error(`${address} could not be reached: ${error && error.message ? error.message : String(error)}`);
  }
  return response;
}

/**
 * The four answers of the host, as `{ contractText, protectedResourceText, authorizationServerText, redirectLocation }`. An address that
 * does not answer 200 (or, for the bare host, a redirect) is an error: there is nothing to compare the pages with.
 *
 * @param {typeof fetch} fetchFunction
 */
async function fetchLiveDocuments(fetchFunction) {
  const readJsonText = async (address) => {
    const response = await askHost({ fetchFunction, address, options: { headers: { accept: 'application/json' } } });
    if (response.status !== 200) throw new Error(`${address} answered ${response.status}, and the pages cannot be compared with a host that does not publish it.`);
    return response.text();
  };

  // The bare host redirects: the redirect itself is the answer, so it is not followed.
  const bareHostResponse = await askHost({ fetchFunction, address: LIVE_ADDRESSES.bareHost, options: { redirect: 'manual' } });
  const redirectLocation = bareHostResponse.status >= 300 && bareHostResponse.status < 400 ? bareHostResponse.headers.get('location') : null;

  return {
    contractText: await readJsonText(LIVE_ADDRESSES.contract),
    protectedResourceText: await readJsonText(LIVE_ADDRESSES.protectedResource),
    authorizationServerText: await readJsonText(LIVE_ADDRESSES.authorizationServer),
    redirectLocation,
  };
}

/** The JSON of an answer, or an error that names the address. */
function parseAnswer(text, address) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${address} did not answer with JSON.`);
  }
}

/**
 * The identity of the contract that the host publishes: its version and the names of its tools, in its order. A document that
 * contradicts itself (its count is not the length of its list) is an error: there is nothing sound to compare the pages with.
 */
function readLiveContract(contractText) {
  const document = parseAnswer(contractText, LIVE_ADDRESSES.contract);
  const { contractVersion, toolCount, tools } = document || {};
  if (typeof contractVersion !== 'string' || contractVersion === '') {
    throw new Error(`${LIVE_ADDRESSES.contract} has no contractVersion.`);
  }
  if (!Array.isArray(tools) || tools.length === 0 || tools.some((name) => typeof name !== 'string')) {
    throw new Error(`${LIVE_ADDRESSES.contract} has no list of tool names.`);
  }
  if (toolCount !== tools.length) {
    throw new Error(`${LIVE_ADDRESSES.contract} says toolCount ${toolCount} and lists ${tools.length} tools.`);
  }
  return { contractVersion, toolNames: tools };
}

/** The address of the page of this site that a constant of the gateway is meant to open. */
function addressOfGatewayLink(constant) {
  const link = GATEWAY_LINKS.find((candidate) => candidate.constant === constant);
  return `${DOCS_ORIGIN}/${link.page}`;
}

/** An address of the metadata that sends a client to the documentation, against the page it is meant to open. */
function checkDocumentationAddress({ document, field, address, expected }) {
  return document[field] === expected ? [] : [`${address}: ${field} is "${document[field]}" but the page it opens is "${expected}".`];
}

/**
 * The permissions the authorization server offers (the four of Widgetic and the four of the protocol that the consent page also words)
 * against the rows of the permissions table of the authentication page, both ways: a permission with no row leaves a person approving
 * something the page never explained, and a row for one that is gone promises something that cannot be asked.
 */
function checkPublishedScopes({ authorizationServer, authenticationPage }) {
  const published = Array.isArray(authorizationServer.scopes_supported) ? authorizationServer.scopes_supported : [];
  const documented = readDocumentedScopes(authenticationPage);
  if (documented === null) return ['authentication.mdx: there is no "### Permissions" section.'];
  const problems = [];
  for (const scope of published) {
    if (!documented.has(scope)) problems.push(`authentication.mdx: the permissions table has no row for ${scope}, which the host offers.`);
  }
  for (const scope of documented.keys()) {
    if (!published.includes(scope)) problems.push(`authentication.mdx: the permissions table lists ${scope}, which the host does not offer.`);
  }
  return problems;
}

/**
 * Every difference between the agent pages and what the host publishes.
 *
 * `buildAClientPage`, `toolsPage` and `authenticationPage` are the texts of those pages; `mentionPages` is every page of the group by
 * file name (`{ 'tools.mdx': text, ... }`), for the check that each tool named in prose exists.
 *
 * @returns {string[]} one sentence for each difference
 */
function checkLiveAgentDocs({
  contractText,
  protectedResourceText,
  authorizationServerText,
  redirectLocation,
  toolsPage,
  authenticationPage,
  buildAClientPage,
  mentionPages,
}) {
  const identity = readLiveContract(contractText);
  const protectedResource = parseAnswer(protectedResourceText, LIVE_ADDRESSES.protectedResource);
  const authorizationServer = parseAnswer(authorizationServerText, LIVE_ADDRESSES.authorizationServer);

  const problems = [
    ...checkContractExample(buildAClientPage, identity),
    ...checkToolNamesMentioned(mentionPages, identity),
    ...checkToolsPage(
      toolsPage,
      identity.toolNames.map((name) => ({ name })),
      { namesOnly: true },
    ),
    ...checkPublishedScopes({ authorizationServer, authenticationPage }),
    ...checkDocumentationAddress({
      document: protectedResource,
      field: 'resource_documentation',
      address: LIVE_ADDRESSES.protectedResource,
      expected: addressOfGatewayLink('MCP_AUTHENTICATION_DOCS_URL'),
    }),
    ...checkDocumentationAddress({
      document: authorizationServer,
      field: 'service_documentation',
      address: LIVE_ADDRESSES.authorizationServer,
      expected: addressOfGatewayLink('MCP_AUTHENTICATION_DOCS_URL'),
    }),
  ];

  const bareHostTarget = addressOfGatewayLink('DEFAULT_MCP_DOCS_URL');
  if (redirectLocation === null || redirectLocation === undefined) {
    problems.push(`GET ${LIVE_ADDRESSES.bareHost} does not redirect, and it is meant to open ${bareHostTarget}.`);
  } else if (redirectLocation !== bareHostTarget) {
    problems.push(`GET ${LIVE_ADDRESSES.bareHost} redirects to "${redirectLocation}" but the page it opens is "${bareHostTarget}".`);
  }
  return problems;
}

module.exports = {
  LIVE_ADDRESSES,
  checkLiveAgentDocs,
  checkPublishedScopes,
  fetchLiveDocuments,
  readLiveContract,
};
