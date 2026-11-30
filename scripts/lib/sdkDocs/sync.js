'use strict';

/**
 * The work of `npm run sync-sdk-docs`: read the registries, keep what they say in openapi/sdk-registry.json, write the snippets.
 *
 * It is a function so `sync-openapi.js` can call it too (offline: a new description changes the samples and the classes, not the
 * versions) and the tests can run it on a scratch folder with a fake network.
 */

const fs = require('fs');
const path = require('path');

const { DOCS_ROOT, INPUT_PATHS, buildSnippets, readInputs, serializeRegistrySnapshot, writeSnippets } = require('./build');
const { fetchRegistrySnapshot } = require('./registries');

/**
 * @param {{ offline?: boolean, docsRoot?: string, io?: { getJson: Function, getText: Function }, log?: (message: string) => void }} [options]
 *   `offline` keeps the registry snapshot as it is and only writes the snippets from it
 * @returns {Promise<{ registryChanged: boolean, written: string[], unchanged: string[] }>}
 */
async function syncSdkDocs({ offline = false, docsRoot = DOCS_ROOT, io, log = () => {} } = {}) {
  let registryChanged = false;

  if (!offline) {
    const config = JSON.parse(fs.readFileSync(path.join(docsRoot, INPUT_PATHS.config), 'utf8'));
    if (!io) throw new Error('syncSdkDocs needs a network (`io`) unless it is offline.');
    log(`📦 Reading ${config.sdks.length} SDKs and ${config.toolPackages.length} tools from their registries ...`);
    const snapshot = await fetchRegistrySnapshot(config, io);
    for (const sdk of config.sdks) log(`   ${sdk.label.padEnd(10)} ${snapshot.sdks[sdk.id].latest.padEnd(9)} ${sdk.registry}`);
    for (const tool of config.toolPackages) log(`   ${tool.packageName.padEnd(20)} ${snapshot.toolPackages[tool.packageName].latest}`);

    const snapshotText = serializeRegistrySnapshot(snapshot);
    const snapshotPath = path.join(docsRoot, INPUT_PATHS.registry);
    const currentText = fs.existsSync(snapshotPath) ? fs.readFileSync(snapshotPath, 'utf8') : null;
    if (currentText !== snapshotText) {
      fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
      fs.writeFileSync(snapshotPath, snapshotText);
      registryChanged = true;
    }
    log(registryChanged ? `✅ ${INPUT_PATHS.registry} written` : `✅ ${INPUT_PATHS.registry} is already current`);
  }

  const { written, unchanged } = writeSnippets(buildSnippets(readInputs(docsRoot)), docsRoot);
  log(
    written.length > 0
      ? `✅ SDK snippets written: ${written.join(', ')}${unchanged.length > 0 ? ` (${unchanged.length} already current)` : ''}`
      : `✅ SDK snippets are already current (${unchanged.length})`
  );
  return { registryChanged, written, unchanged };
}

module.exports = { syncSdkDocs };
