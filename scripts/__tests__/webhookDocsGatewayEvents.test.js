'use strict';

/**
 * Tests for the reader of the gateway's events and numbers of delivery (scripts/lib/webhookDocs/gatewayEvents.js).
 *
 * The reader loads the catalog and the samples as TypeScript (Node's type stripping) and reads the numbers from the text of the source,
 * so these tests run it on a fake gateway whose files have the shape of the real ones and whose numbers differ where a mix-up would
 * otherwise go unseen (the replay limit is 4 and the test-event limit 6 here).
 *
 * Run with: node --test scripts/__tests__/webhookDocsGatewayEvents.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GATEWAY_FILES,
  evaluateProduct,
  readConstantText,
  readFieldNumber,
  readFieldNumberList,
  readGatewayEvents,
  readNumericConstants,
  readObjectBody,
} = require('../lib/webhookDocs/gatewayEvents');
const { changeFakeSource, withFolder, writeFakeGateway } = require('./fixtures/webhookDocsFixtures');

/** Node that cannot strip types cannot load the catalog: those tests are skipped there, as the check itself says. */
const typeStrippingMissing = process.features.typescript ? false : 'needs a Node that strips TypeScript types (22.18 or later)';

// --- Numbers ----------------------------------------------------------------------------------------------------------------

test('a product of numbers and known constants is worked out, underscores in numbers included', () => {
  assert.equal(evaluateProduct('16 * 1024'), 16384);
  assert.equal(evaluateProduct('2_000'), 2000);
  assert.equal(evaluateProduct('7 * DAY_MS', { DAY_MS: 86_400_000 }), 604_800_000);
  assert.equal(evaluateProduct('  24 *  60 * 60 * 1000 '), 86_400_000);
});

test('anything that is not a product is reported as unreadable, never guessed at', () => {
  for (const expression of ['1 + 2', 'getLimit()', 'UNKNOWN * 2', '2 * -3', "'text'", '', '1_', '1__0', '_1', 'process.env.LIMIT * 2']) {
    assert.equal(evaluateProduct(expression), null, `"${expression}" is not read`);
  }
});

test('a constant may use one that is declared below it', () => {
  const constants = readNumericConstants(['export const DAY_MS = 24 * HOUR_MS;', 'const HOUR_MS = 60 * 60 * 1000;', 'export const WEEK_MS: number = 7 * DAY_MS;'].join('\n'));
  assert.deepEqual(constants, { HOUR_MS: 3_600_000, DAY_MS: 86_400_000, WEEK_MS: 604_800_000 });
});

test('a constant that is not a number is left out', () => {
  const constants = readNumericConstants(["export const NAME = 'text';", 'const LIMIT = computeLimit();', 'const COUNT = 3;', 'const NEEDS_MISSING = MISSING * 2;'].join('\n'));
  assert.deepEqual(constants, { COUNT: 3 });
});

test('the body of an object is found with its type annotation in the way, and a missing object is null', () => {
  const source = ['export const SETTINGS: Settings = {', '  limit: 5,', '  delays: [1_000, 2 * 1000],', '};', 'const OTHER = {', '  limit: 9,', '};'].join('\n');
  const body = readObjectBody(source, 'SETTINGS');
  assert.equal(readFieldNumber(body, 'limit', {}), 5);
  assert.deepEqual(readFieldNumberList(body, 'delays', {}), [1000, 2000]);
  assert.equal(readObjectBody(source, 'MISSING'), null);
});

test('a field is found by its own name, not by the end of another name', () => {
  const body = '\n  maxEventsPerMinute: 60,\n  eventsPerMinute: 7,\n';
  assert.equal(readFieldNumber(body, 'eventsPerMinute', {}), 7);
  assert.equal(readFieldNumber(body, 'maxEventsPerMinute', {}), 60);
  assert.equal(readFieldNumber(body, 'perMinute', {}), null);
});

test('a field with a constant and a list with one unreadable item', () => {
  const body = '\n  ttlMs: 7 * DAY_MS,\n  delays: [1_000, soon()],\n';
  assert.equal(readFieldNumber(body, 'ttlMs', { DAY_MS: 10 }), 70);
  assert.equal(readFieldNumber(body, 'ttlMs', {}), null, 'a constant that is not known is not guessed');
  assert.equal(readFieldNumberList(body, 'delays', {}), null);
  assert.equal(readFieldNumberList(body, 'nothing', {}), null);
  assert.equal(readFieldNumberList('\n  delays: [],\n', 'delays', {}), null, 'an empty list is nothing to read');
});

test('the text of a constant is read between single quotes', () => {
  assert.equal(readConstantText("export const AGENT = 'Widgetic/1.0 (+https://widgetic.com)';", 'AGENT'), 'Widgetic/1.0 (+https://widgetic.com)');
  assert.equal(readConstantText('export const AGENT = 5;', 'AGENT'), null);
  assert.equal(readConstantText('', 'AGENT'), null);
});

// --- The gateway ------------------------------------------------------------------------------------------------------------

test('events, samples and numbers are read from a gateway as plain data', { skip: typeStrippingMissing }, async () => {
  await withFolder(writeFakeGateway, async (gatewayRoot) => {
    const events = await readGatewayEvents(gatewayRoot);

    assert.deepEqual(
      events.partner.events.map((event) => event.type),
      ['invoice.paid', 'credits.low']
    );
    assert.equal(events.partner.events[1].delivery, 'webhook');
    assert.deepEqual(events.partner.samples['credits.low'], { balance: 80 });
    assert.deepEqual(events.mcp.events.map((event) => event.name), ['submission.created']);
    assert.deepEqual(events.mcp.events[0].delivery, ['webhook']);

    // Plain data: nothing frozen is kept, so what is written next to it can be compared and serialised without surprises
    assert.equal(Object.isFrozen(events.partner.events), false);
    assert.equal(Object.isFrozen(events.partner.events[0]), false);
    assert.deepEqual(JSON.parse(JSON.stringify(events)), events);
  });
});

test('the numbers of a partner webhook are the gateway\'s, each from its own place', { skip: typeStrippingMissing }, async () => {
  await withFolder(writeFakeGateway, async (gatewayRoot) => {
    const { delivery } = (await readGatewayEvents(gatewayRoot)).partner;
    assert.deepEqual(delivery, {
      maxAttempts: 8,
      retryDelaysSeconds: [60, 300, 1800, 7200, 21_600, 43_200, 86_400],
      timeoutSeconds: 10,
      secretOverlapSeconds: 86_400,
      maxReplyBytes: 16_384,
      urlMaxLength: 2000,
      maxEmailRecipients: 5,
      testEventsPerMinute: 6,
      replaysPerMinute: 4,
      userAgent: 'WidgeticPartnerEvents/1.0 (+https://widgetic.com)',
    });
  });
});

test('the numbers of MCP Events are the gateway\'s, in seconds where the gateway counts milliseconds', { skip: typeStrippingMissing }, async () => {
  await withFolder(writeFakeGateway, async (gatewayRoot) => {
    const { delivery } = (await readGatewayEvents(gatewayRoot)).mcp;
    assert.deepEqual(delivery, {
      retryDelaysSeconds: [2, 15, 90],
      deliveryTimeoutSeconds: 10,
      verifyTimeoutSeconds: 5,
      verificationCacheSeconds: 600,
      defaultLifetimeSeconds: 604_800,
      minLifetimeSeconds: 3600,
      maxLifetimeSeconds: 2_592_000,
      maxSubscriptionsPerAccount: 50,
      maxSubscriptionsPerWidget: 25,
      dropAfterFailedDeliveries: 20,
      maxEventsPerMinute: 60,
      secretOverlapSeconds: 600,
      maxBodyBytes: 262_144,
      maxReplyBytes: 16_384,
      minSecretKeyBytes: 24,
      maxSecretKeyBytes: 64,
      userAgent: 'WidgeticMcpEvents/1.0 (+https://widgetic.com)',
      logRetentionDays: 14,
      maxEventsPerPage: 100,
      maxEventsPerReplay: 100,
    });
  });
});

test('a number the reader cannot read is named with the file it should be in, all of them at once', { skip: typeStrippingMissing }, async () => {
  const overrides = {
    partnerSettingsRules: changeFakeSource('partnerSettingsRules', 'WEBHOOK_URL_MAX_LENGTH = 2000', 'WEBHOOK_URL_MAX_LENGTH = lengthOfUrls()'),
    callbackClient: changeFakeSource('callbackClient', 'CALLBACK_MAX_REPLY_BYTES = 16 * 1024', 'CALLBACK_MAX_REPLY_BYTES = replyLimit()'),
    partnerRoutes: changeFakeSource('partnerRoutes', "'partner notification replay', 4, 60 * 1000", "'partner notification replay', limitOfReplays, 60 * 1000"),
    mcpService: changeFakeSource('mcpService', 'dropAfterFailures: 20,', 'dropAfterFailures: tooMany(),'),
  };
  await withFolder(
    () => writeFakeGateway(overrides),
    async (gatewayRoot) => {
      await assert.rejects(
        () => readGatewayEvents(gatewayRoot),
        (error) => {
          assert.match(error.message, /Could not read these numbers from the gateway/);
          assert.ok(error.message.includes(`WEBHOOK_URL_MAX_LENGTH in ${GATEWAY_FILES.partnerSettingsRules}`), error.message);
          assert.ok(error.message.includes(`CALLBACK_MAX_REPLY_BYTES in ${GATEWAY_FILES.callbackClient}`), error.message);
          assert.ok(error.message.includes(`the rate limit "partner notification replay" in ${GATEWAY_FILES.partnerRoutes}`), error.message);
          assert.ok(error.message.includes('dropAfterFailures in DEFAULT_MCP_EVENTS_CONFIG'), error.message);
          // CALLBACK_MAX_REPLY_BYTES is used by the partner webhook and by MCP Events, and is reported for each of them
          assert.equal(error.message.split('CALLBACK_MAX_REPLY_BYTES').length - 1, 2);
          return true;
        }
      );
    }
  );
});

test('a configuration object that is not there is reported as such', { skip: typeStrippingMissing }, async () => {
  const overrides = { mcpService: 'export const MAX_EVENT_BODY_BYTES = 256 * 1024;\n', constants: 'export const OTHER = 1;\n' };
  await withFolder(
    () => writeFakeGateway(overrides),
    async (gatewayRoot) => {
      await assert.rejects(
        () => readGatewayEvents(gatewayRoot),
        (error) => {
          assert.ok(error.message.includes(`DEFAULT_MCP_EVENTS_CONFIG in ${GATEWAY_FILES.mcpService}`), error.message);
          assert.ok(error.message.includes(`MCP_EVENT_LOG_CONFIG in ${GATEWAY_FILES.constants}`), error.message);
          return true;
        }
      );
    }
  );
});

test('a file that is missing says which one, and where the gateway was looked for', { skip: typeStrippingMissing }, async () => {
  await withFolder(
    () => writeFakeGateway({ partnerSender: null }),
    async (gatewayRoot) => {
      await assert.rejects(
        () => readGatewayEvents(gatewayRoot),
        (error) => {
          assert.ok(error.message.includes(`Could not read ${GATEWAY_FILES.partnerSender} in the gateway (${gatewayRoot})`), error.message);
          return true;
        }
      );
    }
  );
});

test('a catalog that cannot be loaded fails instead of reading nothing', { skip: typeStrippingMissing }, async () => {
  await withFolder(
    () => writeFakeGateway({ partnerCatalog: 'export const PARTNER_EVENT_DEFINITIONS = [;\n' }),
    async (gatewayRoot) => {
      await assert.rejects(() => readGatewayEvents(gatewayRoot));
    }
  );
});

test('every file the reader needs is named once, inside the gateway\'s src folder', () => {
  const paths = Object.values(GATEWAY_FILES);
  assert.equal(new Set(paths).size, paths.length);
  for (const filePath of paths) assert.match(filePath, /^src\/.+\.ts$/);
});
