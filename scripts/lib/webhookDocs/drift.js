'use strict';

/**
 * What can make the pages about webhooks wrong without anyone editing them, and how each is found:
 *
 *  1. an event, a field or a number of the gateway has no description in the docs, or the docs describe one that is gone
 *     (the gateway's snapshot and scripts/webhook-docs.config.json disagree: see `checkConfigAgainstSnapshot`);
 *  2. a generated file (the reference, an event page, a snippet) is not what the two inputs produce;
 *  3. a generated snippet is imported by no page, or a page imports one that does not exist;
 *  4. the snapshot of the gateway is not what the gateway says now (only when the gateway is checked out);
 *  5. a page spells out a value that must be the gateway's (the User-Agent of the calls) and spells it differently somewhere, or not at all;
 *  6. a page uses a number of the gateway inside a sentence (`{partnerWebhook.timeout}`) that the generated snippet does not define,
 *     or uses one without importing it. MDX shows an unknown property as nothing at all, so the sentence would just lose its number;
 *  7. a call that a page shows the way it arrives has a signature that its id, time and body do not make under the example secret of
 *     Verify signatures (a reader who pastes it into the code of that page expects it to be accepted).
 *
 * Everything that reads the outside world is a parameter, so the tests run it on scratch folders.
 */

const fs = require('fs');
const path = require('path');

const { removeCodeBlocks } = require('../markdownAnchors');
const { findAllMdxFiles } = require('../linkValidation');
const { findSnippetImports } = require('../sdkDocs/drift');
const { PAGE_PATH: VERIFY_PAGE_PATH, checkExampleCalls, extractKnownCall } = require('./verifyExamples');
const {
  DOCS_ROOT,
  INPUT_PATHS,
  OUTPUT_PATHS,
  SNIPPET_OUTPUT_PATHS,
  buildOutputs,
  checkConfigAgainstSnapshot,
  compareOutputsWithDisk,
  readInputs,
  serializeSnapshot,
} = require('./build');
const { readGatewayEvents } = require('./gatewayEvents');

/** The pages that show a call the way it arrives. They are signed with the example secret of the page about verifying. */
const PAGES_WITH_EXAMPLE_CALLS = ['docs/webhooks/partner-webhooks.mdx', 'docs/webhooks/mcp-events.mdx'];

/** Values that a hand-written page types out, and where they come from in the snapshot. */
const PAGE_LITERALS = [
  { page: 'docs/webhooks/partner-webhooks.mdx', describe: 'the User-Agent of partner webhooks', read: (snapshot) => snapshot.partner.delivery.userAgent },
  { page: 'docs/webhooks/mcp-events.mdx', describe: 'the User-Agent of MCP events', read: (snapshot) => snapshot.mcp.delivery.userAgent },
];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every way a page writes a value that starts with a product name (`WidgeticPartnerEvents/1.0 (+https://widgetic.com)`): the name, a slash,
 * the version and the address in brackets that follows it. One stale spelling among right ones is as wrong as none.
 *
 * @param {string} pageText
 * @param {string} expected the value as the gateway has it
 * @returns {string[]}
 */
function findSpellings(pageText, expected) {
  const productName = expected.split('/')[0];
  const spellingPattern = new RegExp(`${escapeRegExp(productName)}/[^\\s\`|]*(?: \\(\\+[^)\\s]*\\))?`, 'g');
  return pageText.match(spellingPattern) ?? [];
}

/** `{partnerWebhook.timeout}`: a number of the gateway used inside a sentence */
const NUMBER_VARIABLE_USE = /\{(partnerWebhook|mcpWebhook)\.([A-Za-z0-9_]+)\}/g;

/** `import { partnerWebhook, mcpWebhook } from '/snippets/webhook-numbers.mdx';` */
const NUMBER_VARIABLE_IMPORT = /^import\s*\{([^}]*)\}\s*from\s*['"]\/snippets\/webhook-numbers\.mdx['"]/m;

/**
 * The names a generated numbers snippet defines.
 *
 * @param {string} snippetText The text of `snippets/webhook-numbers.mdx`
 * @returns {Map<string, Set<string>>} each variable (`partnerWebhook`, `mcpWebhook`) and its keys
 */
function readDefinedNumberVariables(snippetText) {
  const defined = new Map();
  for (const [, variableName, objectText] of snippetText.matchAll(/export const (partnerWebhook|mcpWebhook) = (\{[\s\S]*?\n\});/g)) {
    defined.set(variableName, new Set(Object.keys(JSON.parse(objectText))));
  }
  return defined;
}

/**
 * The numbers a page uses that the snippet does not define or the page does not import.
 *
 * @param {{ docsRoot: string, snippetText: string }} options
 * @returns {string[]} Messages
 */
function findNumberVariableProblems({ docsRoot, snippetText }) {
  const problems = [];
  const defined = readDefinedNumberVariables(snippetText);

  for (const page of findAllMdxFiles(docsRoot)) {
    const source = fs.readFileSync(path.join(docsRoot, page), 'utf8');
    // Code is shown as it is: in a block or between backticks, `{partnerWebhook.timeout}` is text and not a number to fill in
    const textWithoutCode = removeCodeBlocks(source).replace(/`[^`\n]*`/g, '');
    const importMatch = textWithoutCode.match(NUMBER_VARIABLE_IMPORT);
    const importedNames = new Set(importMatch ? importMatch[1].split(',').map((name) => name.trim()).filter(Boolean) : []);
    const reported = new Set();

    for (const [, variableName, key] of textWithoutCode.matchAll(NUMBER_VARIABLE_USE)) {
      const use = `{${variableName}.${key}}`;
      if (reported.has(use)) continue;
      reported.add(use);

      if (!importedNames.has(variableName)) {
        problems.push(`${page} uses ${use} but does not import ${variableName}: add \`import { ${variableName} } from '/snippets/webhook-numbers.mdx';\` after its frontmatter.`);
      } else if (!defined.get(variableName)?.has(key)) {
        problems.push(`${page} uses ${use}, which snippets/webhook-numbers.mdx does not define: the sentence would lose its number.`);
      }
    }
  }

  return problems;
}

/**
 * @param {{ docsRoot?: string, gatewayRoot?: string, readGateway?: (gatewayRoot: string) => Promise<object> }} [options]
 * @returns {Promise<{ problems: string[], warnings: string[], notices: string[] }>}
 */
async function findWebhookDocsDrift({ docsRoot = DOCS_ROOT, gatewayRoot, readGateway = readGatewayEvents } = {}) {
  const problems = [];
  const warnings = [];
  const notices = [];

  let inputs;
  try {
    inputs = readInputs(docsRoot);
  } catch (error) {
    return { problems: [error.message], warnings, notices };
  }

  // 1. The gateway's events and the docs' descriptions of them agree
  const configProblems = checkConfigAgainstSnapshot(inputs);
  problems.push(...configProblems);

  // 2. What is written is what the inputs produce (not possible while the inputs disagree)
  if (configProblems.length === 0) {
    const { stale, missing, leftOver } = compareOutputsWithDisk(buildOutputs(inputs), inputs.config, docsRoot);
    for (const relativePath of [...stale, ...missing]) problems.push(`${relativePath} is not what ${Object.values(INPUT_PATHS).join(' and ')} produce: run npm run sync-webhook-docs -- --offline.`);
    for (const relativePath of leftOver) problems.push(`${relativePath} is the page of an event that is gone: run npm run sync-webhook-docs -- --offline.`);
  }

  // 3. The pages and the snippets belong together
  const imports = findSnippetImports(docsRoot);
  for (const { page, snippetPath } of imports) {
    if (SNIPPET_OUTPUT_PATHS.includes(snippetPath) && !fs.existsSync(path.join(docsRoot, snippetPath))) {
      problems.push(`${page} imports ${snippetPath}, which does not exist: run npm run sync-webhook-docs -- --offline.`);
    }
  }
  const importedSnippetPaths = new Set(imports.map(({ snippetPath }) => snippetPath));
  for (const snippetPath of SNIPPET_OUTPUT_PATHS) {
    if (!importedSnippetPaths.has(snippetPath)) problems.push(`${snippetPath} is generated but no page imports it: import it where the page needs it, or remove it from scripts/lib/webhookDocs/build.js.`);
  }

  // 4. The snapshot is what the gateway says now
  if (gatewayRoot && fs.existsSync(gatewayRoot)) {
    try {
      const current = serializeSnapshot(await readGateway(gatewayRoot));
      const committed = fs.readFileSync(path.join(docsRoot, INPUT_PATHS.snapshot), 'utf8');
      if (current !== committed) problems.push(`${INPUT_PATHS.snapshot} is not what the gateway says now: run npm run sync-webhook-docs.`);
    } catch (error) {
      warnings.push(`The gateway's events could not be read, so ${INPUT_PATHS.snapshot} was not compared with them: ${error.message}`);
    }
  } else {
    notices.push(`The gateway is not checked out: ${INPUT_PATHS.snapshot} was not compared with its code.`);
  }

  // 5. A page that types a value of the gateway out types it right, everywhere it types it
  for (const { page, describe, read } of PAGE_LITERALS) {
    const pagePath = path.join(docsRoot, page);
    if (!fs.existsSync(pagePath)) continue;
    const expected = read(inputs.snapshot);
    const spellings = findSpellings(fs.readFileSync(pagePath, 'utf8'), expected);
    if (spellings.length === 0 || spellings.some((spelling) => spelling !== expected)) {
      problems.push(`${page} does not give ${describe} as the gateway sends it: ${expected}${spellings.length > 0 ? ` (the page has ${[...new Set(spellings)].join(' and ')})` : ''}`);
    }
  }

  // 6. The numbers a page uses are numbers the snippet defines
  const numbersSnippetPath = path.join(docsRoot, OUTPUT_PATHS.numbers);
  if (fs.existsSync(numbersSnippetPath)) {
    problems.push(...findNumberVariableProblems({ docsRoot, snippetText: fs.readFileSync(numbersSnippetPath, 'utf8') }));
  }

  // 7. The calls the pages show carry the signatures their bodies make
  problems.push(...findExampleCallProblems({ docsRoot }));

  return { problems, warnings, notices };
}

/**
 * The calls shown on the pages must be signed with the example secret that the page about verifying gives.
 *
 * @param {{ docsRoot: string }} options
 * @returns {string[]} Messages
 */
function findExampleCallProblems({ docsRoot }) {
  const verifyPagePath = path.join(docsRoot, VERIFY_PAGE_PATH);
  if (!fs.existsSync(verifyPagePath)) return [];

  let secret;
  try {
    secret = extractKnownCall(fs.readFileSync(verifyPagePath, 'utf8')).secret;
  } catch (error) {
    return [error.message];
  }

  const problems = [];
  for (const page of PAGES_WITH_EXAMPLE_CALLS) {
    const pagePath = path.join(docsRoot, page);
    if (!fs.existsSync(pagePath)) continue;
    problems.push(...checkExampleCalls({ pageText: fs.readFileSync(pagePath, 'utf8'), pagePath: page, secret }));
  }
  return problems;
}

module.exports = {
  PAGES_WITH_EXAMPLE_CALLS,
  PAGE_LITERALS,
  findExampleCallProblems,
  findNumberVariableProblems,
  findWebhookDocsDrift,
  readDefinedNumberVariables,
};
