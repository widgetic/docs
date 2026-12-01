'use strict';

/**
 * The variables of docs.json that the CLI's own reference decides, for the pages that say how big the CLI is (`{{cliRestOperations}}`
 * commands that call the REST API, `{{cliMcpTools}}` that run an MCP tool, at tool contract `{{cliToolContractVersion}}`).
 *
 * The release of the CLI (`{{cliVersion}}`) is not one of them: it comes from npm, and `npm run sync-sdk-docs` writes it with the release
 * of every other package. These come from the reference the CLI generates (docs/cli/commands/index.mdx) and, for the contracts package
 * the CLI was built from, from the CLI's lock file, so `npm run sync-cli-docs` writes them while it copies the reference.
 *
 * Pure: it takes the text of the page and returns the variables.
 */

const { readIndexFacts } = require('./readers');

/**
 * What each variable is, so a page author knows which one to write. The numbers are the ones of the CLI's own reference:
 *
 *   cliRestOperations       the operations of the public REST API that `widgetic api` runs (the generated reference lists them in groups)
 *   cliContractOperations   every operation of the contract the CLI counts in `widgetic doctor`: those, and the ones browsers call (`public-embed`)
 *   cliMcpTools             the tools of the MCP server that `widgetic mcp` runs
 *   cliToolContractVersion  the version of the tool contract those tools were built from
 *   cliContractsVersion     the release of `@widgetic/api-contracts` the CLI is built from (only known while the CLI is checked out)
 */
const CLI_REFERENCE_VARIABLES = ['cliContractOperations', 'cliContractsVersion', 'cliMcpTools', 'cliRestOperations', 'cliToolContractVersion'];

/**
 * @param {{ indexPage: string, contractsVersion?: string }} input `indexPage` is the text of the generated docs/cli/commands/index.mdx;
 *   `contractsVersion` is the release of `@widgetic/api-contracts` in the CLI's lock file, when the CLI is checked out
 * @returns {Object<string, string>} the name of each variable to its value; `cliContractsVersion` is only there when it is known
 */
function buildCliVariables({ indexPage, contractsVersion }) {
  const facts = readIndexFacts(indexPage);
  const variables = {
    cliContractOperations: String(facts.restOperations + facts.publicEmbedOperations),
    cliMcpTools: String(facts.mcpTools),
    cliRestOperations: String(facts.restOperations),
    cliToolContractVersion: facts.toolContractVersion,
  };
  if (contractsVersion !== undefined) variables.cliContractsVersion = contractsVersion;
  return variables;
}

module.exports = { CLI_REFERENCE_VARIABLES, buildCliVariables };
