'use strict';

/**
 * Tests for the variables that the generated CLI reference decides (scripts/lib/cliDocs/variables.js).
 *
 * Run with: node --test scripts/__tests__/cliDocsVariables.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const { CLI_REFERENCE_VARIABLES, buildCliVariables } = require('../lib/cliDocs/variables');
const { readSiteVariables } = require('../lib/docsVariablesFiles');

const INDEX_PAGE = [
  '- `widgetic api <group> <command>`: 159 operations of the public REST API, in 15 groups.',
  '- `widgetic mcp <command>`: 56 tools of the MCP server (tool contract 1.26.0), the AI build tools.',
  '',
  '10 operations (`public-embed`) are left out of `--help` and of this reference.',
].join('\n');

describe('buildCliVariables', () => {
  it('gives the numbers of the generated index as text, and counts the operations that browsers call for `widgetic doctor`', () => {
    assert.deepEqual(buildCliVariables({ indexPage: INDEX_PAGE, contractsVersion: '3.1.1' }), {
      cliContractOperations: '169',
      cliContractsVersion: '3.1.1',
      cliMcpTools: '56',
      cliRestOperations: '159',
      cliToolContractVersion: '1.26.0',
    });
  });

  it('leaves the release of the contracts out when the CLI is not checked out: it is only in the lock file of the CLI', () => {
    const variables = buildCliVariables({ indexPage: INDEX_PAGE, contractsVersion: undefined });
    assert.equal('cliContractsVersion' in variables, false);
    assert.deepEqual(Object.keys(variables).sort(), CLI_REFERENCE_VARIABLES.filter((name) => name !== 'cliContractsVersion'));
  });

  it('says so when the generator changed its page, instead of writing something else', () => {
    assert.throws(() => buildCliVariables({ indexPage: 'Nothing here.' }), /has no sentence like "N operations of the public REST API, in N groups"/);
  });

  it('is every variable the list names, and no other', () => {
    assert.deepEqual(Object.keys(buildCliVariables({ indexPage: INDEX_PAGE, contractsVersion: '1.0.0' })).sort(), [...CLI_REFERENCE_VARIABLES].sort());
  });
});

describe('the real docs.json', () => {
  it('has a value for each of them, and the generated index of this repository gives the same', () => {
    const docsRoot = path.resolve(__dirname, '../..');
    const indexPage = fs.readFileSync(path.join(docsRoot, 'docs/cli/commands/index.mdx'), 'utf8');
    const variables = readSiteVariables(docsRoot);
    const fromIndex = buildCliVariables({ indexPage, contractsVersion: variables.cliContractsVersion });
    for (const name of CLI_REFERENCE_VARIABLES) assert.equal(variables[name], fromIndex[name], `docs.json: ${name}`);
  });
});
