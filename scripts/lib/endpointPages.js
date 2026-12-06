'use strict';

/**
 * The endpoint pages that Mintlify generates from an OpenAPI description.
 *
 * Mintlify makes one page for each operation the navigation lists, at `/<directory>/<tag>/<slug>` (see "Endpoint URLs and titles" in
 * its documentation). The directory is `api-reference`, the tag is the name of the first tag of the operation, and the slug is the
 * `operationId` in kebab case because `docs.json` sets `"slug": "operationId"` on the specification. No file of this repository is such
 * a page, so a link to one (`/api-reference/widgets/get-widgets`) could not be checked: it was either left out of the pages or
 * trusted. This module computes the addresses from `docs.json` and the specification, so the link check can tell a page from a typo.
 *
 * It also states the rule that `docs/cli/find-a-command.mdx` relies on: the CLI names a group after the tag and a command after the
 * `operationId`, in the same kebab case, so the last two parts of the address of an endpoint page are the group and the command of the
 * CLI (`/api-reference/widgets/get-widgets` is `widgetic api widgets get-widgets`), with one group spelled two ways
 * (`CLI_GROUP_OF_ADDRESS_GROUP`). `endpointPages.test.js` checks it for every command.
 *
 * Everything here is pure except `readEndpointPages`, which reads `docs.json` and the specifications it names.
 */

const fs = require('fs');
const path = require('path');

const { collectNavigationEntries, listSpecOperations, normalizeSpecSource } = require('./navigationCoverage');

/** The folder of the pages that Mintlify generates: the default of its `directory` setting, which `docs.json` does not change. */
const ENDPOINT_PAGE_DIRECTORY = 'api-reference';

/**
 * The part of the address that a tag becomes: spaces turn into hyphens, `{ } ( ) , . ' /` are removed and the rest is lower case
 * (Mintlify's own rule), so "Managed Users" is `managed-users`.
 * @param {string} tagName
 * @returns {string}
 */
function toTagSegment(tagName) {
  return tagName.replace(/ /g, '-').replace(/[{}(),.'/]/g, '').toLowerCase();
}

/**
 * The one group that the address and the CLI spell two ways. Mintlify writes the tag "A/B Testing" into an address with no dash between
 * the A and the B (`ab-testing`: its preview served every page of the A/B test calls there on 2 Dec 2026 and answered 404 for `a-b`),
 * and the CLI makes its group from the same tag by turning the slash into a dash (`a-b-testing`). The key is the group of the address,
 * the value the group of the CLI. `docs/cli/find-a-command.mdx` says so to the reader; a third pair would be a mismatch the test and
 * the drift check of the CLI pages report.
 * @type {ReadonlyMap<string, string>}
 */
const CLI_GROUP_OF_ADDRESS_GROUP = new Map([['ab-testing', 'a-b-testing']]);

/**
 * The part of the address that an `operationId` becomes: kebab case, with only ASCII letters and numbers kept (`getWidgets` is
 * `get-widgets`, `create_action` is `create-action`). It was checked against Mintlify's own addresses for the identifiers of the
 * specification, which are plain camel case, and for the acronym `AB` between two words (`listWorkspaceABTests` is
 * `list-workspace-ab-tests`, not `list-workspace-a-b-tests`: Mintlify's preview serves the first and refuses the second). One with a
 * digit or any other acronym is a case the test of the real specification flags, so that the rule is looked at again before it is trusted.
 * @param {string} operationId
 * @returns {string}
 */
function toOperationSegment(operationId) {
  return operationId
    .replace(/[^A-Za-z0-9_\s-]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[_\s-]+/g, '-')
    .toLowerCase();
}

/**
 * The specifications that the navigation reads with `"slug": "operationId"`, as the paths `docs.json` writes (`openapi/widgetic-api-public.json`).
 * Only their pages have the address `toOperationSegment` gives: any other slug comes from the summary of the operation.
 * @param {unknown} navigation `docs.navigation`
 * @returns {Set<string>}
 */
function findOperationIdSpecSources(navigation) {
  const sources = new Set();
  (function walk(node) {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (node && typeof node === 'object') {
      const { openapi } = node;
      if (openapi && typeof openapi === 'object' && !Array.isArray(openapi) && typeof openapi.source === 'string' && openapi.slug === 'operationId') {
        sources.add(normalizeSpecSource(openapi.source));
      }
      Object.values(node).forEach(walk);
    }
  })(navigation);
  return sources;
}

/**
 * The endpoint pages of a site: one for each operation the navigation lists, from a specification read with `"slug": "operationId"`.
 *
 * @param {object} input
 * @param {object} input.docsConfig the parsed `docs.json`
 * @param {Record<string, object>} input.openApiDocuments the parsed specifications, by the path `docs.json` writes (`openapi/widgetic-api-public.json`)
 * @returns {Array<{ slug: string, group: string, command: string, operationKey: string, operationId: string, tag: string, specSource: string }>}
 *          `slug` is the address without its slash (`api-reference/widgets/get-widgets`); `group` and `command` are its last two parts
 */
function listEndpointPages({ docsConfig, openApiDocuments }) {
  const navigation = docsConfig?.navigation ?? {};
  const sources = findOperationIdSpecSources(navigation);
  const pages = [];
  const listedEntries = collectNavigationEntries(navigation).operations;

  for (const specSource of sources) {
    const document = openApiDocuments[specSource];
    if (!document) continue;
    const operationsByKey = new Map(listSpecOperations(document).map((operation) => [operation.key, operation]));
    const seenKeys = new Set();
    for (const entry of listedEntries) {
      if (entry.specSource !== specSource || seenKeys.has(entry.key)) continue;
      seenKeys.add(entry.key);
      const operation = operationsByKey.get(entry.key);
      // An operation that is listed and is not in the specification has no page: the navigation check names it.
      if (!operation || !operation.operationId || !operation.tag || operation.isExcluded) continue;
      const group = toTagSegment(operation.tag);
      const command = toOperationSegment(operation.operationId);
      pages.push({
        slug: `${ENDPOINT_PAGE_DIRECTORY}/${group}/${command}`,
        group,
        command,
        operationKey: operation.key,
        operationId: operation.operationId,
        tag: operation.tag,
        specSource,
      });
    }
  }
  return pages;
}

/**
 * The endpoint pages of the site in a folder, or none when it has no `docs.json`.
 * @param {string} docsRoot the folder that holds `docs.json`
 */
function readEndpointPages(docsRoot) {
  const docsJsonPath = path.join(docsRoot, 'docs.json');
  if (!fs.existsSync(docsJsonPath)) return [];
  let docsConfig;
  try {
    docsConfig = JSON.parse(fs.readFileSync(docsJsonPath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${docsJsonPath}: ${error.message}`);
  }

  const openApiDocuments = {};
  for (const specSource of findOperationIdSpecSources(docsConfig.navigation ?? {})) {
    const specPath = path.join(docsRoot, specSource);
    if (!fs.existsSync(specPath)) continue;
    try {
      openApiDocuments[specSource] = JSON.parse(fs.readFileSync(specPath, 'utf8'));
    } catch (error) {
      throw new Error(`Could not read ${specPath}: ${error.message}`);
    }
  }
  return listEndpointPages({ docsConfig, openApiDocuments });
}

/**
 * Whether a link target is the address of an endpoint page.
 * @param {string} pagePath the path of the link without its `#anchor` (`/api-reference/widgets/get-widgets`)
 * @param {Set<string>} endpointPageSlugs the `slug` of each page `listEndpointPages` returned
 */
function isEndpointPageAddress(pagePath, endpointPageSlugs) {
  if (!pagePath.startsWith('/')) return false;
  return endpointPageSlugs.has(pagePath.replace(/^\/+/, '').replace(/\/+$/, ''));
}

module.exports = {
  CLI_GROUP_OF_ADDRESS_GROUP,
  ENDPOINT_PAGE_DIRECTORY,
  findOperationIdSpecSources,
  isEndpointPageAddress,
  listEndpointPages,
  readEndpointPages,
  toOperationSegment,
  toTagSegment,
};
