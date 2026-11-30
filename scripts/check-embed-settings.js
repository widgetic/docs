#!/usr/bin/env node

/**
 * Fails when the page of the embed settings leaves one out, or when the snapshot it is checked against is behind the Embed panel.
 *
 * The Embed panel has a list of settings that the marketing site defines. `docs/api/embed-settings.mdx` has to say what each one is called
 * in the panel, in `embedSettings` and on the `<widgetic>` tag, and what each choice of a dropdown means. This compares the page with the
 * snapshot `openapi/embed-settings.json`, and, when the marketing site is checked out next to this repository (`Frontend/site`, or `SITE_ROOT`),
 * the snapshot with what the site defines now. It needs no network.
 *
 * Usage:
 *   npm run check-embed-settings
 *
 * To fix a difference: run `npm run sync-embed-settings` (never edit the snapshot by hand), then write the new setting in the page.
 */

const { EMBED_SETTINGS_PAGE, EMBED_SETTINGS_SNAPSHOT_FILE, buildEmbedSettingsSnapshot, findEmbedSettingsPageProblems, findSnapshotDrift } = require('./lib/embedSettings');
const { readPage, readSiteSources, readSnapshot } = require('./lib/embedSettingsFiles');

function run() {
  const snapshot = readSnapshot();
  if (snapshot === undefined) throw new Error(`${EMBED_SETTINGS_SNAPSHOT_FILE} is missing. Run npm run sync-embed-settings.`);

  const problems = [];

  const { sources, missingFiles } = readSiteSources();
  if (sources === undefined) {
    console.log(`ℹ️  The marketing site is not checked out (missing ${missingFiles.join(', ')}): the snapshot was not compared with the Embed panel.`);
  } else {
    problems.push(...findSnapshotDrift(snapshot, buildEmbedSettingsSnapshot(sources)));
  }

  const pageText = readPage();
  if (pageText === undefined) problems.push(`${EMBED_SETTINGS_PAGE} is missing.`);
  else problems.push(...findEmbedSettingsPageProblems(snapshot, pageText));

  if (problems.length > 0) {
    console.error(`❌ The embed settings page and the Embed panel do not agree (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    console.error('\nFix it with `npm run sync-embed-settings` when the panel changed, then write the setting in docs/api/embed-settings.mdx.');
    process.exit(1);
  }
  console.log(`✅ ${EMBED_SETTINGS_PAGE} covers all ${snapshot.settings.length} settings of the Embed panel${sources === undefined ? ' of the snapshot' : ', and the snapshot is current'}.`);
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not check the embed settings page: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
