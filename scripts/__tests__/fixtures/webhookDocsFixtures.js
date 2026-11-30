'use strict';

/**
 * Scratch folders for the tests of the webhook docs (scripts/lib/webhookDocs/).
 *
 *  - `writeFakeGateway(overrides)`: a folder that holds only the files `readGatewayEvents` reads, with the events and the numbers of the
 *    real gateway in the same shape of source. An override replaces the text of one file (by its key in GATEWAY_FILES), and `null`
 *    leaves the file out.
 *  - `makeScratchDocs()`: a docs repository whose inputs are the real configuration and the real snapshot, whose pages are small ones
 *    written here (they import every generated snippet, use the numbers inside sentences and show calls the way they arrive), and
 *    whose generated files are written from the inputs. `findWebhookDocsDrift` finds nothing wrong with it, so a test can break one
 *    thing and see that thing reported.
 *
 * The real inputs are read, not copied into this file: a test that changes them works on a deep copy (`cloneRealInputs`).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { DOCS_ROOT, INPUT_PATHS, buildOutputs, readInputs, writeOutputs } = require('../../lib/webhookDocs/build');
const { GATEWAY_FILES } = require('../../lib/webhookDocs/gatewayEvents');
const { PAGE_PATH: VERIFY_PAGE_PATH, signCall } = require('../../lib/webhookDocs/verifyExamples');

/** The secret the page about verifying gives, and every call the pages show is signed with. */
const EXAMPLE_SECRET = 'whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=';

/** Where the pages of the scratch repository are. */
const PARTNER_PAGE_PATH = 'docs/webhooks/partner-webhooks.mdx';
const MCP_PAGE_PATH = 'docs/webhooks/mcp-events.mdx';

// --- A fake gateway ---------------------------------------------------------------------------------------------------------

/** The source of each file the reader looks at. Plain TypeScript where Node loads it, and the same lines as the gateway where it is read as text. */
const FAKE_GATEWAY_SOURCES = {
  partnerCatalog: `
export interface PartnerEventDefinition {
  readonly type: string;
  readonly group: string;
  readonly tone: string;
  readonly label: string;
  readonly description: string;
  readonly alwaysEmailed: boolean;
  readonly delivery: 'all' | 'webhook';
}

export const PARTNER_EVENT_DEFINITIONS: readonly PartnerEventDefinition[] = Object.freeze([
  { type: 'invoice.paid', group: 'payments', tone: 'success', label: 'Invoice paid', description: 'An invoice was paid.', alwaysEmailed: true, delivery: 'all' },
  { type: 'credits.low', group: 'credits', tone: 'warning', label: 'Credits are low', description: 'Your credits are running out.', alwaysEmailed: false, delivery: 'webhook' },
]);
`,
  partnerSamples: `
export const SAMPLE_EVENT_DATA: Readonly<Record<string, Readonly<Record<string, unknown>>>> = Object.freeze({
  'invoice.paid': Object.freeze({ invoiceNumber: 'TEST-0001', total: 119 }),
  'credits.low': Object.freeze({ balance: 80 }),
});
`,
  partnerRules: `
export const MAX_DELIVERY_ATTEMPTS = 8;
export const RETRY_DELAYS_SECONDS: readonly number[] = [60, 300, 1_800, 7_200, 21_600, 43_200, 86_400];
export const WEBHOOK_TIMEOUT_MS = 10_000;
export const WEBHOOK_SECRET_OVERLAP_MS = 24 * 60 * 60 * 1000;
`,
  partnerSettingsRules: `
export const MAX_EMAIL_RECIPIENTS = 5;
export const WEBHOOK_URL_MAX_LENGTH = 2000;
`,
  partnerSender: `
export const PARTNER_WEBHOOK_USER_AGENT = 'WidgeticPartnerEvents/1.0 (+https://widgetic.com)';
`,
  partnerRoutes: `
const partnerNotificationReadRateLimit = createOperationRateLimiter('partner notifications', 60, 60 * 1000);
const partnerNotificationWriteRateLimit = createOperationRateLimiter('partner notification settings', 20, 60 * 1000);
const partnerNotificationReplayRateLimit = createOperationRateLimiter('partner notification replay', 4, 60 * 1000);
const partnerNotificationTestEventRateLimit = createOperationRateLimiter('partner notification test event', 6, 60 * 1000);
`,
  signing: `
export const MIN_SIGNING_KEY_BYTES = 24;
export const MAX_SIGNING_KEY_BYTES = 64;
`,
  mcpCatalog: `
export const MCP_EVENT_DEFINITIONS = Object.freeze([
  Object.freeze({
    name: 'submission.created',
    description: 'A visitor sent a new entry.',
    delivery: Object.freeze(['webhook']),
    inputSchema: { type: 'object', properties: { composition_id: { type: 'string' } }, required: ['composition_id'] },
    payloadSchema: { type: 'object', properties: { composition_id: { type: 'string' }, entry_id: { type: 'string' } } },
  }),
]);
`,
  mcpService: `
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const MAX_EVENT_BODY_BYTES = 256 * 1024;

export const DEFAULT_MCP_EVENTS_CONFIG: McpEventsConfig = {
  defaultTtlMs: 7 * DAY_MS,
  minTtlMs: HOUR_MS,
  maxTtlMs: 30 * DAY_MS,
  verificationCacheMs: 10 * 60 * 1000,
  verifyTimeoutMs: 5_000,
  deliveryTimeoutMs: 10_000,
  retryDelaysMs: [2_000, 15_000, 90_000],
  maxSubscriptionsPerUser: 50,
  maxSubscriptionsPerComposition: 25,
  dropAfterFailures: 20,
  rotationOverlapMs: 10 * 60 * 1000,
  maxEventsPerMinute: 60,
  hookReceivers: [{ host: 'hooks.zapier.com', pathPrefix: '/hooks/standard/' }],
  hookTtlMs: 400 * DAY_MS,
};
`,
  callbackClient: `
export const CALLBACK_USER_AGENT = 'WidgeticMcpEvents/1.0 (+https://widgetic.com)';
export const CALLBACK_MAX_REPLY_BYTES = 16 * 1024;
`,
  constants: `
export const MCP_EVENT_LOG_CONFIG: {
  ENABLED: boolean;
  RETENTION_DAYS: number;
} = {
  ENABLED: true,
  RETENTION_DAYS: 14,
  SETTLED_AFTER_SECONDS: 300,
  MAX_EVENTS_PER_PAGE: 100,
  MAX_EVENTS_PER_REPLAY: 100,
  PRUNE_BATCH_SIZE: 500,
};
`,
};

/** The text of a fake gateway file with one piece of it changed. Throws when the piece is not there, so a test cannot change nothing and pass. */
function changeFakeSource(fileKey, fromText, toText) {
  const source = FAKE_GATEWAY_SOURCES[fileKey];
  if (!source.includes(fromText)) throw new Error(`The fake source "${fileKey}" does not contain "${fromText}".`);
  return source.replace(fromText, toText);
}

function writeTextFile(rootFolder, relativePath, text) {
  const absolutePath = path.join(rootFolder, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, text);
}

/**
 * @param {Record<string, string|null>} [overrides] text of a file, by its key in GATEWAY_FILES; null leaves the file out
 * @returns {string} the folder (remove it with fs.rmSync when the test is done)
 */
function writeFakeGateway(overrides = {}) {
  const rootFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-fake-gateway-'));
  for (const [fileKey, relativePath] of Object.entries(GATEWAY_FILES)) {
    if (overrides[fileKey] === null) continue;
    writeTextFile(rootFolder, relativePath, overrides[fileKey] ?? FAKE_GATEWAY_SOURCES[fileKey]);
  }
  return rootFolder;
}

// --- A scratch docs repository ------------------------------------------------------------------------------------------------

/** A deep copy of the real configuration and the real snapshot, to change in a test. */
function cloneRealInputs() {
  return structuredClone(readInputs(DOCS_ROOT));
}

function keyBytesOf(secret) {
  return Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
}

/** The pieces of a call signed with the example secret: its signature header and the compact body the signature covers. */
function signExampleCall({ webhookId, timestamp, body }) {
  const rawBody = JSON.stringify(body);
  return { webhookId, timestamp, rawBody, signature: signCall({ keyBytes: keyBytesOf(EXAMPLE_SECRET), webhookId, timestamp, rawBody }) };
}

/** The call the page of partner webhooks shows. */
function partnerExampleCall() {
  return signExampleCall({
    webhookId: 'evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b',
    timestamp: '1794303005',
    body: { id: 'evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b', type: 'credits.low', createdAt: '2026-11-10T09:30:05.000Z', partnerId: '7d5f3c1a-2b64-4c0e-9a51-6f1e2d3c4b5a', data: { band: 'low', balance: 80, threshold: 100 } },
  });
}

/** The two calls the page of MCP events shows: the check of an address, and a delivery. */
function mcpExampleCalls() {
  return {
    verification: signExampleCall({ webhookId: 'msg_verification_9d2c4e6f8a0b4c1d9e3f5a7b1c2d4e6f', timestamp: '1794302990', body: { type: 'verification', challenge: 'r7Qm1h8n0Wc5Yt3bZk2Xv9LdPe4JaUoS' } }),
    delivery: signExampleCall({
      webhookId: 'evt_7b1d4f0a9c2e4d6f8a3b5c7d9e1f2a4b',
      timestamp: '1794303000',
      body: { eventId: 'evt_7b1d4f0a9c2e4d6f8a3b5c7d9e1f2a4b', name: 'submission.created', timestamp: '2026-11-10T09:30:00.000Z', data: { composition_id: '11111111-1111-4111-8111-111111111111', table: 'votes', entry_id: '42' }, cursor: '128' },
    }),
  };
}

/** `http` block with the headers of a call, and (when `bodyInBlock`) its body after an empty line. */
function httpBlock({ requestLine, call, userAgent, extraHeaders = [], bodyInBlock = false }) {
  const lines = [
    '```http',
    requestLine,
    'Host: yourcompany.com',
    'Content-Type: application/json',
    `User-Agent: ${userAgent}`,
    `webhook-id: ${call.webhookId}`,
    `webhook-timestamp: ${call.timestamp}`,
    `webhook-signature: ${call.signature}`,
    ...extraHeaders,
  ];
  if (bodyInBlock) lines.push('', call.rawBody);
  lines.push('```');
  return lines.join('\n');
}

function jsonBlock(call) {
  return ['```json', JSON.stringify(JSON.parse(call.rawBody), null, 2), '```'].join('\n');
}

function buildScratchPages({ snapshot }) {
  const partnerUserAgent = snapshot.partner.delivery.userAgent;
  const mcpUserAgent = snapshot.mcp.delivery.userAgent;
  const partnerCall = partnerExampleCall();
  const mcpCalls = mcpExampleCalls();

  const partnerPage = [
    '---',
    'title: "Partner webhooks"',
    '---',
    '',
    "import { partnerWebhook } from '/snippets/webhook-numbers.mdx';",
    "import PartnerEvents from '/snippets/partner-events.mdx';",
    "import PartnerRetries from '/snippets/partner-webhook-retries.mdx';",
    '',
    `Your address has {partnerWebhook.timeout} to answer. Widgetic calls it with the User-Agent ${partnerUserAgent}.`,
    '',
    '<PartnerEvents />',
    '',
    '<PartnerRetries />',
    '',
    httpBlock({ requestLine: 'POST /widgetic/events HTTP/1.1', call: partnerCall, userAgent: partnerUserAgent, extraHeaders: ['x-widgetic-event: credits.low'] }),
    '',
    jsonBlock(partnerCall),
    '',
  ].join('\n');

  const mcpPage = [
    '---',
    'title: "MCP events"',
    '---',
    '',
    "import { mcpWebhook } from '/snippets/webhook-numbers.mdx';",
    "import McpLimits from '/snippets/mcp-event-limits.mdx';",
    '',
    `Answer the check within {mcpWebhook.verifyTimeout}. Widgetic calls with the User-Agent ${mcpUserAgent}.`,
    '',
    '<McpLimits />',
    '',
    httpBlock({ requestLine: 'POST /widgetic/mcp-events HTTP/1.1', call: mcpCalls.verification, userAgent: mcpUserAgent, extraHeaders: ['x-mcp-subscription-id: sub_1'], bodyInBlock: true }),
    '',
    httpBlock({ requestLine: 'POST /widgetic/mcp-events HTTP/1.1', call: mcpCalls.delivery, userAgent: mcpUserAgent, extraHeaders: ['x-mcp-subscription-id: sub_1'] }),
    '',
    jsonBlock(mcpCalls.delivery),
    '',
  ].join('\n');

  const knownCall = signExampleCall({
    webhookId: 'evt_test_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b',
    timestamp: '1794303005',
    body: { id: 'evt_test_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b', type: 'credits.low', createdAt: '2026-11-10T09:30:05.000Z', partnerId: '7d5f3c1a-2b64-4c0e-9a51-6f1e2d3c4b5a', data: { band: 'low', balance: 80, threshold: 100 } },
  });
  const verifyPage = [
    '---',
    'title: "Verify signatures"',
    '---',
    '',
    '## Check your code against a known call',
    '',
    '| What | Value |',
    '|------|-------|',
    `| Secret | \`${EXAMPLE_SECRET}\` |`,
    `| \`webhook-id\` | \`${knownCall.webhookId}\` |`,
    `| \`webhook-timestamp\` | \`${knownCall.timestamp}\` |`,
    `| \`webhook-signature\` | \`${knownCall.signature}\` |`,
    '',
    'The body is this text, in one line and without a line break at the end:',
    '',
    '```json',
    knownCall.rawBody,
    '```',
    '',
  ].join('\n');

  return { [PARTNER_PAGE_PATH]: partnerPage, [MCP_PAGE_PATH]: mcpPage, [VERIFY_PAGE_PATH]: verifyPage };
}

/**
 * A docs repository that nothing is wrong with: the real inputs, small pages that use every generated file, and everything generated.
 * @returns {string} the folder (remove it with fs.rmSync when the test is done)
 */
function makeScratchDocs() {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-webhook-docs-'));
  for (const inputPath of Object.values(INPUT_PATHS)) {
    writeTextFile(docsRoot, inputPath, fs.readFileSync(path.join(DOCS_ROOT, inputPath), 'utf8'));
  }
  const inputs = readInputs(docsRoot);
  for (const [pagePath, pageText] of Object.entries(buildScratchPages(inputs))) writeTextFile(docsRoot, pagePath, pageText);
  writeOutputs(buildOutputs(inputs), inputs.config, docsRoot);
  return docsRoot;
}

/** Runs `body(folder)` and removes the folder afterwards, whatever happens. */
async function withFolder(makeFolder, body) {
  const folder = makeFolder();
  try {
    return await body(folder);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** Changes the text of a file of a scratch repository; throws when the text to replace is not there. */
function changeFile(rootFolder, relativePath, fromText, toText) {
  const absolutePath = path.join(rootFolder, relativePath);
  const text = fs.readFileSync(absolutePath, 'utf8');
  if (!text.includes(fromText)) throw new Error(`${relativePath} does not contain "${fromText}".`);
  fs.writeFileSync(absolutePath, text.replace(fromText, toText));
}

module.exports = {
  EXAMPLE_SECRET,
  FAKE_GATEWAY_SOURCES,
  MCP_PAGE_PATH,
  PARTNER_PAGE_PATH,
  changeFakeSource,
  changeFile,
  cloneRealInputs,
  makeScratchDocs,
  mcpExampleCalls,
  partnerExampleCall,
  signExampleCall,
  withFolder,
  writeFakeGateway,
  writeTextFile,
};
