#!/usr/bin/env node

/**
 * Makes `openapi/embed-settings.json`: the embed settings of the Embed panel, as the marketing site defines them.
 *
 * `docs/api/embed-settings.mdx` lists every setting (its label, its key in `embedSettings`, its attribute on the `<widgetic>` tag, its
 * choices). The marketing site is where that list is defined (`Frontend/site/static/embed-schema.json`, `src/lib/embedContract.ts` and
 * `src/lib/embedTriggerWire.ts`); this copies what the page has to cover into a snapshot, so `npm run check-embed-settings` can tell the page
 * is complete where the marketing site is not checked out. When a setting is added or changed in the panel, run this, then write it in the
 * page.
 *
 * Usage:
 *   npm run sync-embed-settings
 *   SITE_ROOT=/path/to/site npm run sync-embed-settings
 */

const { buildEmbedSettingsSnapshot, EMBED_SETTINGS_SNAPSHOT_FILE } = require('./lib/embedSettings');
const { readSiteSources, writeSnapshot } = require('./lib/embedSettingsFiles');

function run() {
  const { sources, missingFiles } = readSiteSources();
  if (sources === undefined) {
    throw new Error(`The marketing site is not checked out next to this repository (missing ${missingFiles.join(', ')}). Check out Frontend/site, or set SITE_ROOT.`);
  }

  const snapshot = buildEmbedSettingsSnapshot(sources);
  const changed = writeSnapshot(snapshot);
  console.log(
    changed
      ? `✅ ${EMBED_SETTINGS_SNAPSHOT_FILE} updated: ${snapshot.settings.length} settings. Write what changed in docs/api/embed-settings.mdx, then run npm run check-embed-settings.`
      : `✅ ${EMBED_SETTINGS_SNAPSHOT_FILE} already is what the marketing site defines (${snapshot.settings.length} settings): nothing to change.`,
  );
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not make the embed settings snapshot: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
