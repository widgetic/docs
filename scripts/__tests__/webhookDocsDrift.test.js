'use strict';

/**
 * Tests for the check that finds the pages about webhooks out of step (scripts/lib/webhookDocs/drift.js): every rule, each broken on a
 * scratch repository that nothing else is wrong with.
 *
 * Run with: node --test scripts/__tests__/webhookDocsDrift.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { GENERATED_PAGE_MARKER, INPUT_PATHS, OUTPUT_PATHS, serializeSnapshot } = require('../lib/webhookDocs/build');
const { findExampleCallProblems, findNumberVariableProblems, findWebhookDocsDrift, readDefinedNumberVariables } = require('../lib/webhookDocs/drift');
const { MCP_PAGE_PATH, PARTNER_PAGE_PATH, changeFile, cloneRealInputs, makeScratchDocs, withFolder, writeTextFile } = require('./fixtures/webhookDocsFixtures');

/** What the gateway says, as the reader returns it, for the rule that compares the snapshot with it. */
function gatewayEvents(change = () => {}) {
  const { snapshot } = cloneRealInputs();
  const events = { partner: snapshot.partner, mcp: snapshot.mcp };
  change(events);
  return events;
}

/** The problems of a scratch repository after `breakIt` has done its damage. */
async function problemsAfter(breakIt, options = {}) {
  return withFolder(makeScratchDocs, async (docsRoot) => {
    breakIt(docsRoot);
    return (await findWebhookDocsDrift({ docsRoot, ...options })).problems;
  });
}

function assertOneProblem(problems, expected) {
  const matching = problems.filter((problem) => expected.test(problem));
  assert.equal(matching.length, 1, `one problem matches ${expected}; the problems are:\n${problems.join('\n')}`);
}

// --- A repository that is right ---------------------------------------------------------------------------------------------

test('a repository whose pages follow the gateway has nothing wrong with it, and says the gateway was not looked at', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const { problems, warnings, notices } = await findWebhookDocsDrift({ docsRoot });
    assert.deepEqual(problems, []);
    assert.deepEqual(warnings, []);
    assert.deepEqual(notices, [`The gateway is not checked out: ${INPUT_PATHS.snapshot} was not compared with its code.`]);
  });
});

test('the real repository has nothing wrong with it either', async () => {
  const { problems } = await findWebhookDocsDrift();
  assert.deepEqual(problems, []);
});

// --- 1. The gateway's events and the descriptions of them ------------------------------------------------------------------

test('rule 1: an event nobody described is a problem, and the files are not compared while the inputs disagree', async () => {
  const problems = await problemsAfter((docsRoot) => {
    const config = JSON.parse(fs.readFileSync(path.join(docsRoot, INPUT_PATHS.config), 'utf8'));
    delete config.events['invoice.paid'];
    writeTextFile(docsRoot, INPUT_PATHS.config, JSON.stringify(config));
  });
  assertOneProblem(problems, /The gateway sends "invoice\.paid" and scripts\/webhook-docs\.config\.json has no entry for it/);
  assert.ok(!problems.some((problem) => /is not what .* produce/.test(problem)), 'nothing is said about generated files when the inputs disagree');
});

test('rule 1: inputs that cannot be read are the one problem, nothing more', async () => {
  const problems = await problemsAfter((docsRoot) => fs.rmSync(path.join(docsRoot, INPUT_PATHS.snapshot)));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /openapi\/webhook-events\.json does not exist yet: run npm run sync-webhook-docs/);
});

// --- 2. What is written is what the inputs produce ---------------------------------------------------------------------------

test('rule 2: a generated snippet that was edited by hand is not what the inputs produce', async () => {
  const problems = await problemsAfter((docsRoot) => fs.appendFileSync(path.join(docsRoot, OUTPUT_PATHS.mcpLimits), '\nAn edit by hand.\n'));
  assertOneProblem(problems, /^snippets\/mcp-event-limits\.mdx is not what scripts\/webhook-docs\.config\.json and openapi\/webhook-events\.json produce: run npm run sync-webhook-docs -- --offline\.$/);
});

test('rule 2: a generated file that is missing is not what the inputs produce', async () => {
  const problems = await problemsAfter((docsRoot) => fs.rmSync(path.join(docsRoot, OUTPUT_PATHS.reference)));
  assertOneProblem(problems, /^openapi\/widgetic-webhooks\.json is not what /);
});

test('rule 2: the page of an event that is gone is a problem, and a page a person wrote is not', async () => {
  const problems = await problemsAfter((docsRoot) => {
    writeTextFile(docsRoot, 'api-reference/events/old-event.mdx', `---\n# ${GENERATED_PAGE_MARKER}: do not edit.\ntitle: "Old"\n---\n`);
    writeTextFile(docsRoot, 'api-reference/events/hand-written.mdx', '---\ntitle: "Written by a person"\n---\n');
  });
  assert.equal(problems.length, 1, problems.join('\n'));
  assert.match(problems[0], /^api-reference\/events\/old-event\.mdx is the page of an event that is gone: run npm run sync-webhook-docs -- --offline\.$/);
});

// --- 3. Pages and snippets belong together ----------------------------------------------------------------------------------

test('rule 3: a generated snippet that no page imports is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, MCP_PAGE_PATH, "import McpLimits from '/snippets/mcp-event-limits.mdx';\n", ''));
  assertOneProblem(problems, /^snippets\/mcp-event-limits\.mdx is generated but no page imports it/);
});

test('rule 3: a page that imports a snippet that does not exist is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => fs.rmSync(path.join(docsRoot, OUTPUT_PATHS.partnerRetries)));
  assertOneProblem(problems, /^docs\/webhooks\/partner-webhooks\.mdx imports snippets\/partner-webhook-retries\.mdx, which does not exist/);
});

// --- 4. The snapshot and the gateway ----------------------------------------------------------------------------------------

test('rule 4: a snapshot that is what the gateway says now is fine', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const gatewayRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-drift-gateway-'));
    try {
      const result = await findWebhookDocsDrift({ docsRoot, gatewayRoot, readGateway: async () => gatewayEvents() });
      assert.deepEqual(result.problems, []);
      assert.deepEqual(result.notices, []);
      assert.deepEqual(result.warnings, []);
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

test('rule 4: a snapshot that is not what the gateway says now is a problem that names the command that mends it', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const gatewayRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-drift-gateway-'));
    try {
      const readGateway = async () => gatewayEvents(({ partner }) => (partner.delivery.timeoutSeconds += 5));
      const { problems } = await findWebhookDocsDrift({ docsRoot, gatewayRoot, readGateway });
      assert.deepEqual(problems, ['openapi/webhook-events.json is not what the gateway says now: run npm run sync-webhook-docs.']);
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

test('rule 4: a gateway that cannot be read is a warning, not a failure', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const gatewayRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-drift-gateway-'));
    try {
      const readGateway = async () => {
        throw new Error('Node v20 cannot load partnerEventCatalog.ts as it is');
      };
      const { problems, warnings } = await findWebhookDocsDrift({ docsRoot, gatewayRoot, readGateway });
      assert.deepEqual(problems, []);
      assert.deepEqual(warnings, ["The gateway's events could not be read, so openapi/webhook-events.json was not compared with them: Node v20 cannot load partnerEventCatalog.ts as it is"]);
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

test('rule 4: a gateway folder that is not there is a notice, as when none was given', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const { problems, notices } = await findWebhookDocsDrift({ docsRoot, gatewayRoot: path.join(docsRoot, 'no-such-gateway') });
    assert.deepEqual(problems, []);
    assert.equal(notices.length, 1);
  });
});

test('rule 4: what the reader returns is compared in the format the snapshot is written in, so key order does not matter', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const gatewayRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-drift-gateway-'));
    try {
      const committed = fs.readFileSync(path.join(docsRoot, INPUT_PATHS.snapshot), 'utf8');
      const events = gatewayEvents();
      assert.equal(serializeSnapshot(events), committed);
      const { problems } = await findWebhookDocsDrift({ docsRoot, gatewayRoot, readGateway: async () => ({ mcp: events.mcp, partner: events.partner }) });
      assert.deepEqual(problems, []);
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

// --- 5. A value a page types out --------------------------------------------------------------------------------------------

test('rule 5: a page that gives the User-Agent of partner webhooks differently from the gateway is a problem, even when another place on it is right', async () => {
  // changeFile changes the first spelling only: the page still has one that is right
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, PARTNER_PAGE_PATH, 'WidgeticPartnerEvents/1.0', 'WidgeticPartnerEvents/0.9'));
  assertOneProblem(
    problems,
    /^docs\/webhooks\/partner-webhooks\.mdx does not give the User-Agent of partner webhooks as the gateway sends it: WidgeticPartnerEvents\/1\.0 \(\+https:\/\/widgetic\.com\) \(the page has WidgeticPartnerEvents\/0\.9 \(\+https:\/\/widgetic\.com\) and WidgeticPartnerEvents\/1\.0 \(\+https:\/\/widgetic\.com\)\)$/
  );
});

test('rule 5: the same for MCP events', async () => {
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, MCP_PAGE_PATH, 'WidgeticMcpEvents/1.0', 'WidgeticMcpEvents/2.0'));
  assertOneProblem(problems, /^docs\/webhooks\/mcp-events\.mdx does not give the User-Agent of MCP events as the gateway sends it/);
});

test('rule 5: a page that does not give the User-Agent at all is a problem, with nothing to compare', async () => {
  const problems = await problemsAfter((docsRoot) => {
    const pageText = fs.readFileSync(path.join(docsRoot, PARTNER_PAGE_PATH), 'utf8');
    writeTextFile(docsRoot, PARTNER_PAGE_PATH, pageText.replaceAll('WidgeticPartnerEvents/1.0 (+https://widgetic.com)', 'the Widgetic user agent'));
  });
  assertOneProblem(problems, /^docs\/webhooks\/partner-webhooks\.mdx does not give the User-Agent of partner webhooks as the gateway sends it: WidgeticPartnerEvents\/1\.0 \(\+https:\/\/widgetic\.com\)$/);
});

test('rule 5: a page that gives it right in every place is fine, in prose, in a header and in a table', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    const userAgent = 'WidgeticPartnerEvents/1.0 (+https://widgetic.com)';
    const pageText = fs.readFileSync(path.join(docsRoot, PARTNER_PAGE_PATH), 'utf8');
    writeTextFile(docsRoot, PARTNER_PAGE_PATH, `${pageText}\nIt is sent as ${userAgent}.\n\n| Header | Value |\n|--|--|\n| \`user-agent\` | \`${userAgent}\` |\n`);
    const { problems } = await findWebhookDocsDrift({ docsRoot });
    assert.deepEqual(problems, []);
  });
});

// --- 6. Numbers in sentences ------------------------------------------------------------------------------------------------

const SNIPPET_TEXT = [
  '{/* Generated */}',
  '',
  'export const partnerWebhook = {',
  '  "attempts": 8,',
  '  "timeout": "10 seconds"',
  '};',
  '',
  'export const mcpWebhook = {',
  '  "defaultLifetime": "7 days"',
  '};',
  '',
].join('\n');

test('the variables of a numbers snippet are read with their keys', () => {
  const defined = readDefinedNumberVariables(SNIPPET_TEXT);
  assert.deepEqual([...defined.keys()], ['partnerWebhook', 'mcpWebhook']);
  assert.deepEqual([...defined.get('partnerWebhook')], ['attempts', 'timeout']);
  assert.deepEqual([...defined.get('mcpWebhook')], ['defaultLifetime']);
  assert.equal(readDefinedNumberVariables('nothing exported').size, 0);
});

/** A docs folder with the pages given (path to text), for the rule about numbers alone. */
function withPages(pages, body) {
  return withFolder(
    () => {
      const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-number-pages-'));
      for (const [pagePath, text] of Object.entries(pages)) writeTextFile(docsRoot, pagePath, text);
      return docsRoot;
    },
    body
  );
}

const IMPORT_BOTH = "import { partnerWebhook, mcpWebhook } from '/snippets/webhook-numbers.mdx';";

test('rule 6: a number the page uses and imports, and the snippet defines, is fine', async () => {
  await withPages({ 'docs/a.mdx': `---\ntitle: A\n---\n\n${IMPORT_BOTH}\n\nYou have {partnerWebhook.timeout}, {partnerWebhook.attempts} tries and {mcpWebhook.defaultLifetime}.\n` }, (docsRoot) => {
    assert.deepEqual(findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT }), []);
  });
});

test('rule 6: a number the snippet does not define would lose its number in the sentence, so it is a problem', async () => {
  await withPages({ 'docs/a.mdx': `${IMPORT_BOTH}\n\nYou have {partnerWebhook.timeuot}.\n` }, (docsRoot) => {
    assert.deepEqual(findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT }), [
      'docs/a.mdx uses {partnerWebhook.timeuot}, which snippets/webhook-numbers.mdx does not define: the sentence would lose its number.',
    ]);
  });
});

test('rule 6: a variable the page does not import is a problem, and says what to add', async () => {
  await withPages({ 'docs/a.mdx': "import { partnerWebhook } from '/snippets/webhook-numbers.mdx';\n\nIt lasts {mcpWebhook.defaultLifetime}.\n" }, (docsRoot) => {
    const problems = findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^docs\/a\.mdx uses \{mcpWebhook\.defaultLifetime\} but does not import mcpWebhook: add `import \{ mcpWebhook \} from '\/snippets\/webhook-numbers\.mdx';` after its frontmatter\.$/);
  });
});

test('rule 6: a page without any import is a problem for each variable it uses, once for each use', async () => {
  await withPages({ 'docs/a.mdx': 'You have {partnerWebhook.timeout} and again {partnerWebhook.timeout}, and {mcpWebhook.defaultLifetime}.\n' }, (docsRoot) => {
    const problems = findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT });
    assert.equal(problems.length, 2);
  });
});

test('rule 6: text in a code block is code, not a sentence, and is not checked', async () => {
  const page = ['Text.', '', '```mdx', 'You have {partnerWebhook.doesNotExist}.', '```', '', '~~~', '{mcpWebhook.neitherDoesThis}', '~~~', ''].join('\n');
  await withPages({ 'docs/a.mdx': page }, (docsRoot) => {
    assert.deepEqual(findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT }), []);
  });
});

test('rule 6: other braces in a page are left alone', async () => {
  await withPages({ 'docs/a.mdx': 'An object {like: this}, a {partnerWebhook}, and `{partnerWebhook.nope}` in code.\n' }, (docsRoot) => {
    assert.deepEqual(findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT }), []);
  });
});

test('rule 6: the pages of every folder of the docs are looked at, snippets included', async () => {
  await withPages(
    {
      'snippets/s.mdx': 'It is {partnerWebhook.missing}.\n',
      'api-reference/r.mdx': 'It is {mcpWebhook.missing}.\n',
      'resources/x.mdx': 'It is {partnerWebhook.missing}.\n',
      'elsewhere/y.mdx': 'It is {partnerWebhook.missing}.\n',
    },
    (docsRoot) => {
      const files = findNumberVariableProblems({ docsRoot, snippetText: SNIPPET_TEXT }).map((problem) => problem.split(' ')[0]).sort();
      assert.deepEqual(files, ['api-reference/r.mdx', 'resources/x.mdx', 'snippets/s.mdx']);
    }
  );
});

test('rule 6 in a repository: a number that is mistyped on a real page is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, PARTNER_PAGE_PATH, '{partnerWebhook.timeout}', '{partnerWebhook.timeuot}'));
  assertOneProblem(problems, /uses \{partnerWebhook\.timeuot\}, which snippets\/webhook-numbers\.mdx does not define/);
});

test('rule 6 in a repository: a page that uses a number and no longer imports the snippet is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, MCP_PAGE_PATH, "import { mcpWebhook } from '/snippets/webhook-numbers.mdx';\n", ''));
  assertOneProblem(problems, /^docs\/webhooks\/mcp-events\.mdx uses \{mcpWebhook\.verifyTimeout\} but does not import mcpWebhook/);
  // The numbers snippet is imported by the other page, so it is not reported as unused
  assert.ok(!problems.some((problem) => /webhook-numbers\.mdx is generated but no page imports it/.test(problem)));
});

// --- 7. The calls the pages show --------------------------------------------------------------------------------------------

test('rule 7: a call whose body was changed after it was signed is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, PARTNER_PAGE_PATH, '"balance": 80', '"balance": 81'));
  assertOneProblem(problems, /^docs\/webhooks\/partner-webhooks\.mdx: the call evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b shows the signature v1,/);
});

test('rule 7: a call whose signature was typed over is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => {
    const pageText = fs.readFileSync(path.join(docsRoot, MCP_PAGE_PATH), 'utf8');
    writeTextFile(docsRoot, MCP_PAGE_PATH, pageText.replace(/(webhook-signature: v1,)[^\n]+/, '$1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='));
  });
  assertOneProblem(problems, /^docs\/webhooks\/mcp-events\.mdx: the call msg_verification_/);
});

test('rule 7: a call whose id in the headers is not the id in its body is a problem', async () => {
  const problems = await problemsAfter((docsRoot) => changeFile(docsRoot, PARTNER_PAGE_PATH, '"id": "evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b"', '"id": "evt_00000000000000000000000000000000"'));
  assert.ok(problems.some((problem) => /shows the webhook-id evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b, but its body has the id evt_0000/.test(problem)), problems.join('\n'));
});

test('rule 7: a page that no longer shows a call the way it arrives is a problem, not a pass', async () => {
  const problems = await problemsAfter((docsRoot) => {
    const pageText = fs.readFileSync(path.join(docsRoot, PARTNER_PAGE_PATH), 'utf8');
    writeTextFile(docsRoot, PARTNER_PAGE_PATH, pageText.replace(/```http[\s\S]*?```\n\n```json[\s\S]*?```\n/, ''));
  });
  assertOneProblem(problems, /^docs\/webhooks\/partner-webhooks\.mdx shows no call the way it arrives/);
});

test('rule 7: without the page about verifying there is no secret to check against, and nothing is reported', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    fs.rmSync(path.join(docsRoot, 'docs/webhooks/verify-signatures.mdx'));
    assert.deepEqual(findExampleCallProblems({ docsRoot }), []);
  });
});

test('rule 7: a page about verifying whose known call cannot be read is reported with the reason', async () => {
  await withFolder(makeScratchDocs, async (docsRoot) => {
    writeTextFile(docsRoot, 'docs/webhooks/verify-signatures.mdx', '# Verify\n');
    const problems = findExampleCallProblems({ docsRoot });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /has no "## Check your code against a known call" section/);
  });
});
