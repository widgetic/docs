#!/usr/bin/env node

/**
 * Writes what the pages about webhooks say that changes without anyone editing them: which events a partner is told about and when,
 * what each carries, how often a call is tried, and every number of delivery, for partner webhooks and for MCP Events.
 *
 * Where it reads from:
 *   the API gateway (GATEWAY_ROOT)               partnerEventCatalog.ts, partnerEventSamples.ts, mcpEvents/eventCatalog.ts and the
 *                                                files that hold the numbers of delivery
 *   scripts/webhook-docs.config.json             the type and the words of every field, the notes, the groups
 *
 * Where it writes: openapi/webhook-events.json (what the gateway said), openapi/widgetic-webhooks.json (the OpenAPI 3.1 description of
 * the calls), api-reference/events/*.mdx (one page for each event) and snippets/partner-events.mdx, snippets/partner-webhook-retries.mdx,
 * snippets/mcp-event-limits.mdx and snippets/webhook-numbers.mdx (imported by docs/webhooks/*.mdx).
 *
 * Usage:
 *   npm run sync-webhook-docs                 read the gateway, then write the snapshot, the reference, the pages and the snippets
 *   npm run sync-webhook-docs -- --offline    write them from the snapshot already in the repository (no gateway needed)
 *
 * `npm run sync-openapi` runs this after it copies the public description, so a new event reaches the docs with the new API.
 */

const fs = require('fs');

const { GATEWAY_ROOT } = require('./lib/gatewayLocation');
const { syncWebhookDocs } = require('./lib/webhookDocs/sync');

async function run() {
  const offline = process.argv.slice(2).includes('--offline');
  await syncWebhookDocs({
    gatewayRoot: fs.existsSync(GATEWAY_ROOT) ? GATEWAY_ROOT : undefined,
    offline,
    log: (message) => console.log(message),
  });
}

run().catch((error) => {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
});
