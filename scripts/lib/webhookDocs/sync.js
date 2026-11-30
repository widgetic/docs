'use strict';

/**
 * The work of `npm run sync-webhook-docs`: read what the gateway says about the calls it makes, keep it in openapi/webhook-events.json,
 * and write the reference, the pages and the snippets from it.
 *
 * It is a function so the tests can run it on a scratch folder with a fake gateway reader.
 */

const fs = require('fs');
const path = require('path');

const { DOCS_ROOT, INPUT_PATHS, buildOutputs, readInputs, serializeSnapshot, writeOutputs } = require('./build');
const { readGatewayEvents } = require('./gatewayEvents');

/**
 * @param {{
 *   gatewayRoot?: string,
 *   offline?: boolean,
 *   docsRoot?: string,
 *   readGateway?: (gatewayRoot: string) => Promise<object>,
 *   log?: (message: string) => void,
 * }} [options] `offline` keeps the snapshot of the gateway as it is and only writes the pages from it (a checkout of the docs has no gateway)
 * @returns {Promise<{ snapshotChanged: boolean, written: string[], unchanged: string[], removed: string[] }>}
 */
async function syncWebhookDocs({ gatewayRoot, offline = false, docsRoot = DOCS_ROOT, readGateway = readGatewayEvents, log = () => {} } = {}) {
  let snapshotChanged = false;
  const snapshotPath = path.join(docsRoot, INPUT_PATHS.snapshot);

  if (!offline) {
    if (!gatewayRoot || !fs.existsSync(gatewayRoot)) {
      throw new Error('The gateway is not checked out (set GATEWAY_ROOT, or check it out next to this repository): without it only `npm run sync-webhook-docs -- --offline` can run.');
    }
    log(`📡 Reading the events and the numbers of delivery from ${gatewayRoot} ...`);
    const gatewayEvents = await readGateway(gatewayRoot);
    log(`   ${gatewayEvents.partner.events.length} partner events, ${gatewayEvents.mcp.events.length} MCP event, ${gatewayEvents.partner.delivery.maxAttempts} attempts for a partner webhook`);

    const snapshotText = serializeSnapshot(gatewayEvents);
    const currentText = fs.existsSync(snapshotPath) ? fs.readFileSync(snapshotPath, 'utf8') : null;
    if (currentText !== snapshotText) {
      fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
      fs.writeFileSync(snapshotPath, snapshotText);
      snapshotChanged = true;
    }
    log(snapshotChanged ? `✅ ${INPUT_PATHS.snapshot} written` : `✅ ${INPUT_PATHS.snapshot} is already current`);
  }

  const inputs = readInputs(docsRoot);
  const { written, unchanged, removed } = writeOutputs(buildOutputs(inputs), inputs.config, docsRoot);
  log(
    written.length > 0
      ? `✅ Written: ${written.join(', ')}${unchanged.length > 0 ? ` (${unchanged.length} already current)` : ''}`
      : `✅ The reference, the event pages and the snippets are already current (${unchanged.length})`
  );
  if (removed.length > 0) log(`🧹 Removed the pages of events that are gone: ${removed.join(', ')}`);
  return { snapshotChanged, written, unchanged, removed };
}

module.exports = { syncWebhookDocs };
