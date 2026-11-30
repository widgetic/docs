#!/usr/bin/env node

/**
 * Fail if the "AI agents (MCP)" pages say something the gateway no longer does.
 *
 * The tools reference repeats the tool contract (permission, credits, flags) and the
 * authentication page repeats the words of the consent page. Both are owned by the
 * api-gateway-service repository; this check compares the docs with them, and checks that
 * the two addresses the gateway sends people to (the OAuth metadata's documentation page and
 * the redirect of the bare MCP host) are the pages of this site they are meant to open.
 *
 * With `--live` it also asks the MCP host what it publishes now (the contract document at
 * `/.well-known/widgetic-mcp-contract`, the OAuth metadata and the redirect of the bare host) and
 * compares the pages with that: the version and the tools of the contract, the permissions, the
 * addresses. That needs no checkout of the gateway, so a docs-only checkout can run it; without
 * the checkout it compares what the host publishes (the names of the tools, not their permissions,
 * credits and flags, which only the gateway's source has).
 *
 * Run it whenever a tool's metadata or a permission's wording changes there, and in CI next to
 * `check-openapi-drift`; run the live mode after a release of the gateway, on a schedule. The rules
 * are in `scripts/lib/agentDocsDrift.js` and `scripts/lib/agentDocsLive.js`.
 *
 * Usage:
 *   npm run check-agent-docs-drift                       against the gateway's source (needs the checkout)
 *   npm run check-agent-docs-drift -- --live             also against the MCP host (needs the network)
 *   GATEWAY_ROOT=/path/to/api-gateway-service npm run check-agent-docs-drift
 */

const fs = require('fs');
const path = require('path');
const { AGENT_PAGES, checkAgentDocs, checkNavigation } = require('./lib/agentDocsDrift');
const { checkLiveAgentDocs, fetchLiveDocuments } = require('./lib/agentDocsLive');

const DOCS_ROOT = path.resolve(__dirname, '..');

// Same sibling-checkout layout `check-openapi-drift` relies on.
const GATEWAY_ROOT = process.env.GATEWAY_ROOT
  ? path.resolve(process.env.GATEWAY_ROOT)
  : path.resolve(__dirname, '../../../Services/api-gateway-service');

const TOOL_SNAPSHOT_PATH = path.join(GATEWAY_ROOT, 'tests/fixtures/mcpToolContract.snapshot.json');
const SCOPE_SOURCE_PATH = path.join(GATEWAY_ROOT, 'src/services/mcpOAuth/oauthConstants.ts');
const MCP_PUBLIC_HOST_SOURCE_PATH = path.join(GATEWAY_ROOT, 'src/config/mcpPublicHost.ts');

function readFileOrThrow(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

async function main() {
  const live = process.argv.slice(2).includes('--live');
  const gatewayCheckedOut = fs.existsSync(TOOL_SNAPSHOT_PATH);
  if (!gatewayCheckedOut && !live) {
    throw new Error(
      `The gateway is not checked out at ${GATEWAY_ROOT}. Check it out there, set GATEWAY_ROOT, or add --live to compare the pages with what the MCP host publishes.`,
    );
  }

  // Every page of the group, by file name, for the check that each tool named in prose exists.
  const mentionPages = {};
  for (const page of AGENT_PAGES) {
    mentionPages[`${path.basename(page)}.mdx`] = readFileOrThrow(path.join(DOCS_ROOT, `${page}.mdx`));
  }
  const navigationText = readFileOrThrow(path.join(DOCS_ROOT, 'docs.json'));
  const pageExists = (relativePath) => fs.existsSync(path.join(DOCS_ROOT, relativePath));

  const problems = [];
  const notices = [];

  if (gatewayCheckedOut) {
    problems.push(
      ...checkAgentDocs({
        toolSnapshotText: readFileOrThrow(TOOL_SNAPSHOT_PATH),
        scopeSourceText: readFileOrThrow(SCOPE_SOURCE_PATH),
        mcpPublicHostText: readFileOrThrow(MCP_PUBLIC_HOST_SOURCE_PATH),
        toolsPage: mentionPages['tools.mdx'],
        authenticationPage: mentionPages['authentication.mdx'],
        buildAClientPage: mentionPages['build-a-client.mdx'],
        mentionPages,
        navigationText,
        pageExists,
      }),
    );
  } else {
    notices.push(
      `The gateway is not checked out at ${GATEWAY_ROOT}: only what the MCP host publishes was compared (the names of the tools, the permissions, the addresses). Set GATEWAY_ROOT to check the permission, the credits and the flags of each tool too.`,
    );
    problems.push(...checkNavigation(navigationText, pageExists));
  }

  let contractSummary = '';
  if (live) {
    const documents = await fetchLiveDocuments(fetch);
    problems.push(
      ...checkLiveAgentDocs({
        ...documents,
        toolsPage: mentionPages['tools.mdx'],
        authenticationPage: mentionPages['authentication.mdx'],
        buildAClientPage: mentionPages['build-a-client.mdx'],
        mentionPages,
      }),
    );
    const { contractVersion, toolCount } = JSON.parse(documents.contractText);
    contractSummary = ` The host publishes tool contract ${contractVersion}, with ${toolCount} tools.`;
  }

  for (const notice of notices) console.log(`ℹ️  ${notice}`);

  // A page that is wrong against both the source and the host would be reported twice.
  const uniqueProblems = [...new Set(problems)];
  if (uniqueProblems.length > 0) {
    console.error('The AI agents (MCP) docs have drifted from the gateway:\n');
    for (const problem of uniqueProblems) console.error(`  - ${problem}`);
    console.error('\nUpdate the docs pages (never the gateway sources) so they say what the gateway does.');
    process.exit(1);
  }

  const compared = [gatewayCheckedOut ? "the gateway's tool contract (permissions, credits, flags), the consent page wording" : null, live ? 'the MCP host' : null].filter(Boolean);
  console.log(
    `✅ AI agents (MCP) docs match ${compared.join(' and ')}: the contract document example, every tool named, and the addresses the gateway links to.${contractSummary}`,
  );
}

main().catch((error) => {
  console.error(`Could not check the AI agents (MCP) docs: ${error.message}`);
  process.exit(1);
});
