#!/usr/bin/env node

/**
 * Fails when the pages about webhooks have gone out of step with what they are written from.
 *
 *   - the gateway tells partners about an event that scripts/webhook-docs.config.json does not describe (or the other way round);
 *   - a field that is described is not in the sample the gateway sends, a field in the sample is not described, or a field has another
 *     type than the sample shows;
 *   - a generated file (openapi/widgetic-webhooks.json, api-reference/events/*.mdx, snippets/*webhook*.mdx, snippets/partner-events.mdx,
 *     snippets/mcp-event-limits.mdx) is not what the snapshot and the configuration produce;
 *   - a generated snippet is imported by no page;
 *   - the snapshot is not what the gateway says now (when the gateway is checked out next to this repository);
 *   - a page types out the User-Agent of the calls differently from the gateway;
 *   - a page uses a number of the gateway inside a sentence ({partnerWebhook.timeout}) that the generated snippet does not define, or
 *     uses it without importing it;
 *   - a call that a page shows the way it arrives (headers and body) has a signature that its id, time and body do not make under
 *     the example secret of Verify signatures.
 *
 * Usage:
 *   npm run check-webhook-docs-drift
 *
 * To fix a generated file:   npm run sync-webhook-docs -- --offline
 * To follow the gateway:     npm run sync-webhook-docs
 */

const fs = require('fs');

const { GATEWAY_ROOT } = require('./lib/gatewayLocation');
const { findWebhookDocsDrift } = require('./lib/webhookDocs/drift');

async function run() {
  const { problems, warnings, notices } = await findWebhookDocsDrift({ gatewayRoot: fs.existsSync(GATEWAY_ROOT) ? GATEWAY_ROOT : undefined });

  for (const notice of notices) console.log(`ℹ️  ${notice}`);
  for (const warning of warnings) console.warn(`⚠️  ${warning}`);

  if (problems.length > 0) {
    console.error(`❌ The webhook pages are out of step (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log('✅ The webhook pages match the gateway and their generated files.');
}

run().catch((error) => {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
});
