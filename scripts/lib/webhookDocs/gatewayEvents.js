'use strict';

/**
 * Reads what the API gateway says about the calls it makes to other people's servers: which events a partner is told about, the sample
 * each one carries (it is also what a test event sends), the one event of MCP Events, and the numbers of delivery (how long a receiver
 * has to answer, how often a call is tried, what a subscription may be).
 *
 * The event catalog and the samples are plain TypeScript with no import that runs (`import type` only), so Node loads them as they are
 * (type stripping, Node 22.18 or later). The numbers sit in files that import the gateway's own HTTP client and logger, which Node cannot
 * load outside the gateway, so those are read from the text of the source: a constant, or a field of a configuration object.
 *
 * Nothing here writes. `sync-webhook-docs` keeps the result in `openapi/webhook-events.json`, and `check-webhook-docs-drift` compares it
 * with the gateway again.
 */

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

/** The gateway files this module reads, relative to the folder of the gateway. */
const GATEWAY_FILES = {
  partnerCatalog: 'src/services/partnerNotifications/partnerEventCatalog.ts',
  partnerSamples: 'src/services/partnerNotifications/partnerEventSamples.ts',
  partnerRules: 'src/services/partnerNotifications/partnerNotificationRules.ts',
  partnerSettingsRules: 'src/services/partnerNotifications/partnerNotificationSettingsRules.ts',
  partnerSender: 'src/services/partnerNotifications/partnerWebhookSender.ts',
  partnerRoutes: 'src/routes/v1/partnerNotifications.ts',
  signing: 'src/services/mcpEvents/standardWebhooks.ts',
  mcpCatalog: 'src/services/mcpEvents/eventCatalog.ts',
  mcpService: 'src/services/mcpEvents/mcpEventsService.ts',
  callbackClient: 'src/services/mcpEvents/callbackClient.ts',
  constants: 'src/config/constants.ts',
};

/**
 * The product of numbers and of constants already known: `16 * 1024`, `7 * DAY_MS`, `2_000`. Nothing else is evaluated, on purpose: a
 * source that starts to say something more clever is reported as unreadable instead of being guessed at.
 * @param {string} expressionText
 * @param {Record<string, number>} [knownConstants]
 * @returns {number|null} null when a factor is neither a number nor a known constant
 */
function evaluateProduct(expressionText, knownConstants = {}) {
  let product = 1;
  for (const rawFactor of expressionText.split('*')) {
    const factor = rawFactor.trim();
    // A number with the separators TypeScript allows (`1_000`), not `1_` or `1__0`
    if (/^\d+(?:_\d+)*$/.test(factor)) {
      product *= Number(factor.replace(/_/g, ''));
    } else if (Object.prototype.hasOwnProperty.call(knownConstants, factor)) {
      product *= knownConstants[factor];
    } else {
      return null;
    }
  }
  return product;
}

/**
 * Every `const NAME = <product>;` of a file whose value can be worked out, so `DAY_MS = 24 * HOUR_MS` is found after `HOUR_MS`.
 * @param {string} sourceText
 * @returns {Record<string, number>}
 */
function readNumericConstants(sourceText) {
  const constants = {};
  const declarations = [...sourceText.matchAll(/^(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*number)?\s*=\s*([^;\n]+);/gm)];
  // A constant may use one declared below it, so go over the list until nothing new is worked out.
  let foundNewConstant = true;
  while (foundNewConstant) {
    foundNewConstant = false;
    for (const [, name, expressionText] of declarations) {
      if (name in constants) continue;
      const value = evaluateProduct(expressionText, constants);
      if (value !== null) {
        constants[name] = value;
        foundNewConstant = true;
      }
    }
  }
  return constants;
}

/**
 * The text between the braces of an object the source assigns, such as `export const DEFAULT_MCP_EVENTS_CONFIG: McpEventsConfig = {...};`.
 * @returns {string|null}
 */
function readObjectBody(sourceText, objectName) {
  const match = new RegExp(`const\\s+${objectName}\\b[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`).exec(sourceText);
  return match ? match[1] : null;
}

/** The number a field of an object body holds (`maxEventsPerMinute: 60,`), or null. */
function readFieldNumber(objectBody, fieldName, knownConstants) {
  const match = new RegExp(`(?:^|\\n)\\s*${fieldName}\\s*:\\s*([^,\\n]+),`).exec(objectBody);
  return match ? evaluateProduct(match[1], knownConstants) : null;
}

/** The numbers of a list field (`retryDelaysMs: [2_000, 15_000, 90_000],`), or null when any of them cannot be read. */
function readFieldNumberList(objectBody, fieldName, knownConstants) {
  const match = new RegExp(`(?:^|\\n)\\s*${fieldName}\\s*:\\s*\\[([^\\]]*)\\]`).exec(objectBody);
  if (!match) return null;
  const values = match[1]
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
    .map((item) => evaluateProduct(item, knownConstants));
  return values.length > 0 && values.every((value) => value !== null) ? values : null;
}

/** The text value of a constant (`export const NAME = 'text';`), or null. */
function readConstantText(sourceText, constantName) {
  const match = new RegExp(`const\\s+${constantName}\\s*=\\s*'([^']*)'`).exec(sourceText);
  return match ? match[1] : null;
}

/**
 * Loads a TypeScript file of the gateway that has nothing to import at run time.
 * @param {string} absolutePath
 */
async function importTypeScriptFile(absolutePath) {
  try {
    return await import(pathToFileURL(absolutePath).href);
  } catch (error) {
    if (error && (error.code === 'ERR_UNKNOWN_FILE_EXTENSION' || error.code === 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING')) {
      throw new Error(`Node ${process.version} cannot load ${path.basename(absolutePath)} as it is: reading the gateway's events needs Node 22.18 or later (type stripping).`);
    }
    throw error;
  }
}

function readSourceText(gatewayRoot, relativeFilePath) {
  const absolutePath = path.join(gatewayRoot, relativeFilePath);
  try {
    return fs.readFileSync(absolutePath, 'utf8');
  } catch (error) {
    throw new Error(`Could not read ${relativeFilePath} in the gateway (${gatewayRoot}): ${error.message}`);
  }
}

/** Wherever a number could not be read, say which one and where, so the reader of the error knows which line moved. */
function requireValue(value, description, problems) {
  if (value === null || value === undefined || (typeof value === 'number' && Number.isNaN(value))) problems.push(description);
  return value;
}

/** Milliseconds as seconds; null stays null (a number that could not be read), and so does anything that is not a number. */
function secondsFromMilliseconds(milliseconds) {
  return typeof milliseconds === 'number' ? milliseconds / 1000 : null;
}

/**
 * The numbers of a partner's webhook, as the gateway has them.
 * @returns {Promise<{ delivery: object, problems: string[] }>}
 */
async function readPartnerDelivery(gatewayRoot) {
  const problems = [];
  const rules = await importTypeScriptFile(path.join(gatewayRoot, GATEWAY_FILES.partnerRules));
  const settingsText = readSourceText(gatewayRoot, GATEWAY_FILES.partnerSettingsRules);
  const senderText = readSourceText(gatewayRoot, GATEWAY_FILES.partnerSender);
  const callbackText = readSourceText(gatewayRoot, GATEWAY_FILES.callbackClient);
  const routesText = readSourceText(gatewayRoot, GATEWAY_FILES.partnerRoutes);

  const settingsConstants = readNumericConstants(settingsText);
  const callbackConstants = readNumericConstants(callbackText);
  const readRatePerMinute = (limiterName) => {
    const match = new RegExp(`createOperationRateLimiter\\('${limiterName}',\\s*(\\d+),\\s*60\\s*\\*\\s*1000\\)`).exec(routesText);
    return match ? Number(match[1]) : null;
  };

  const delivery = {
    maxAttempts: requireValue(rules.MAX_DELIVERY_ATTEMPTS, `MAX_DELIVERY_ATTEMPTS in ${GATEWAY_FILES.partnerRules}`, problems),
    retryDelaysSeconds: requireValue(rules.RETRY_DELAYS_SECONDS ? [...rules.RETRY_DELAYS_SECONDS] : null, `RETRY_DELAYS_SECONDS in ${GATEWAY_FILES.partnerRules}`, problems),
    timeoutSeconds: requireValue(secondsFromMilliseconds(rules.WEBHOOK_TIMEOUT_MS), `WEBHOOK_TIMEOUT_MS in ${GATEWAY_FILES.partnerRules}`, problems),
    secretOverlapSeconds: requireValue(secondsFromMilliseconds(rules.WEBHOOK_SECRET_OVERLAP_MS), `WEBHOOK_SECRET_OVERLAP_MS in ${GATEWAY_FILES.partnerRules}`, problems),
    maxReplyBytes: requireValue(callbackConstants.CALLBACK_MAX_REPLY_BYTES, `CALLBACK_MAX_REPLY_BYTES in ${GATEWAY_FILES.callbackClient}`, problems),
    urlMaxLength: requireValue(settingsConstants.WEBHOOK_URL_MAX_LENGTH, `WEBHOOK_URL_MAX_LENGTH in ${GATEWAY_FILES.partnerSettingsRules}`, problems),
    maxEmailRecipients: requireValue(settingsConstants.MAX_EMAIL_RECIPIENTS, `MAX_EMAIL_RECIPIENTS in ${GATEWAY_FILES.partnerSettingsRules}`, problems),
    testEventsPerMinute: requireValue(readRatePerMinute('partner notification test event'), `the rate limit "partner notification test event" in ${GATEWAY_FILES.partnerRoutes}`, problems),
    replaysPerMinute: requireValue(readRatePerMinute('partner notification replay'), `the rate limit "partner notification replay" in ${GATEWAY_FILES.partnerRoutes}`, problems),
    userAgent: requireValue(readConstantText(senderText, 'PARTNER_WEBHOOK_USER_AGENT'), `PARTNER_WEBHOOK_USER_AGENT in ${GATEWAY_FILES.partnerSender}`, problems),
  };
  return { delivery, problems };
}

/**
 * The numbers of MCP Events, as the gateway has them.
 * @returns {Promise<{ delivery: object, problems: string[] }>}
 */
async function readMcpDelivery(gatewayRoot) {
  const problems = [];
  const serviceText = readSourceText(gatewayRoot, GATEWAY_FILES.mcpService);
  const callbackText = readSourceText(gatewayRoot, GATEWAY_FILES.callbackClient);
  const constantsText = readSourceText(gatewayRoot, GATEWAY_FILES.constants);
  const signing = await importTypeScriptFile(path.join(gatewayRoot, GATEWAY_FILES.signing));

  const serviceConstants = readNumericConstants(serviceText);
  const callbackConstants = readNumericConstants(callbackText);
  const configBody = readObjectBody(serviceText, 'DEFAULT_MCP_EVENTS_CONFIG');
  const logBody = readObjectBody(constantsText, 'MCP_EVENT_LOG_CONFIG');
  if (configBody === null) problems.push(`DEFAULT_MCP_EVENTS_CONFIG in ${GATEWAY_FILES.mcpService}`);
  if (logBody === null) problems.push(`MCP_EVENT_LOG_CONFIG in ${GATEWAY_FILES.constants}`);

  const fromConfig = (fieldName) => (configBody === null ? null : readFieldNumber(configBody, fieldName, serviceConstants));
  const toSeconds = secondsFromMilliseconds;
  const retryDelaysMs = configBody === null ? null : readFieldNumberList(configBody, 'retryDelaysMs', serviceConstants);

  const delivery = {
    retryDelaysSeconds: requireValue(retryDelaysMs ? retryDelaysMs.map((delay) => delay / 1000) : null, `retryDelaysMs in DEFAULT_MCP_EVENTS_CONFIG (${GATEWAY_FILES.mcpService})`, problems),
    deliveryTimeoutSeconds: requireValue(toSeconds(fromConfig('deliveryTimeoutMs')), `deliveryTimeoutMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    verifyTimeoutSeconds: requireValue(toSeconds(fromConfig('verifyTimeoutMs')), `verifyTimeoutMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    verificationCacheSeconds: requireValue(toSeconds(fromConfig('verificationCacheMs')), `verificationCacheMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    defaultLifetimeSeconds: requireValue(toSeconds(fromConfig('defaultTtlMs')), `defaultTtlMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    minLifetimeSeconds: requireValue(toSeconds(fromConfig('minTtlMs')), `minTtlMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    maxLifetimeSeconds: requireValue(toSeconds(fromConfig('maxTtlMs')), `maxTtlMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    maxSubscriptionsPerAccount: requireValue(fromConfig('maxSubscriptionsPerUser'), `maxSubscriptionsPerUser in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    maxSubscriptionsPerWidget: requireValue(fromConfig('maxSubscriptionsPerComposition'), `maxSubscriptionsPerComposition in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    dropAfterFailedDeliveries: requireValue(fromConfig('dropAfterFailures'), `dropAfterFailures in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    maxEventsPerMinute: requireValue(fromConfig('maxEventsPerMinute'), `maxEventsPerMinute in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    secretOverlapSeconds: requireValue(toSeconds(fromConfig('rotationOverlapMs')), `rotationOverlapMs in DEFAULT_MCP_EVENTS_CONFIG`, problems),
    maxBodyBytes: requireValue(serviceConstants.MAX_EVENT_BODY_BYTES, `MAX_EVENT_BODY_BYTES in ${GATEWAY_FILES.mcpService}`, problems),
    maxReplyBytes: requireValue(callbackConstants.CALLBACK_MAX_REPLY_BYTES, `CALLBACK_MAX_REPLY_BYTES in ${GATEWAY_FILES.callbackClient}`, problems),
    minSecretKeyBytes: requireValue(signing.MIN_SIGNING_KEY_BYTES, `MIN_SIGNING_KEY_BYTES in ${GATEWAY_FILES.signing}`, problems),
    maxSecretKeyBytes: requireValue(signing.MAX_SIGNING_KEY_BYTES, `MAX_SIGNING_KEY_BYTES in ${GATEWAY_FILES.signing}`, problems),
    userAgent: requireValue(readConstantText(callbackText, 'CALLBACK_USER_AGENT'), `CALLBACK_USER_AGENT in ${GATEWAY_FILES.callbackClient}`, problems),
    logRetentionDays: requireValue(logBody === null ? null : readFieldNumber(logBody, 'RETENTION_DAYS', {}), `RETENTION_DAYS in MCP_EVENT_LOG_CONFIG`, problems),
    maxEventsPerPage: requireValue(logBody === null ? null : readFieldNumber(logBody, 'MAX_EVENTS_PER_PAGE', {}), `MAX_EVENTS_PER_PAGE in MCP_EVENT_LOG_CONFIG`, problems),
    maxEventsPerReplay: requireValue(logBody === null ? null : readFieldNumber(logBody, 'MAX_EVENTS_PER_REPLAY', {}), `MAX_EVENTS_PER_REPLAY in MCP_EVENT_LOG_CONFIG`, problems),
  };
  return { delivery, problems };
}

/**
 * Everything the docs say about the gateway's events, read from the gateway.
 * @param {string} gatewayRoot the folder of the API gateway service
 * @returns {Promise<{
 *   partner: { events: object[], samples: Record<string, object>, delivery: object },
 *   mcp: { events: object[], delivery: object },
 * }>}
 * @throws {Error} when the gateway has no such files, or a number cannot be read from them
 */
async function readGatewayEvents(gatewayRoot) {
  const catalog = await importTypeScriptFile(path.join(gatewayRoot, GATEWAY_FILES.partnerCatalog));
  const samples = await importTypeScriptFile(path.join(gatewayRoot, GATEWAY_FILES.partnerSamples));
  const mcpCatalog = await importTypeScriptFile(path.join(gatewayRoot, GATEWAY_FILES.mcpCatalog));

  const partnerDelivery = await readPartnerDelivery(gatewayRoot);
  const mcpDelivery = await readMcpDelivery(gatewayRoot);
  const unreadable = [...partnerDelivery.problems, ...mcpDelivery.problems];
  if (unreadable.length > 0) {
    throw new Error(
      `Could not read these numbers from the gateway (the source no longer looks the way scripts/lib/webhookDocs/gatewayEvents.js expects):\n  - ${unreadable.join('\n  - ')}`
    );
  }

  // JSON round trip: what is kept is plain data, whatever the modules export (frozen objects, readonly arrays).
  const toPlainData = (value) => JSON.parse(JSON.stringify(value));
  return {
    partner: {
      events: toPlainData(catalog.PARTNER_EVENT_DEFINITIONS),
      samples: toPlainData(samples.SAMPLE_EVENT_DATA),
      delivery: partnerDelivery.delivery,
    },
    mcp: {
      events: toPlainData(mcpCatalog.MCP_EVENT_DEFINITIONS),
      delivery: mcpDelivery.delivery,
    },
  };
}

module.exports = {
  GATEWAY_FILES,
  evaluateProduct,
  readNumericConstants,
  readObjectBody,
  readFieldNumber,
  readFieldNumberList,
  readConstantText,
  readGatewayEvents,
};
