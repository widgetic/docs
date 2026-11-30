#!/usr/bin/env node

/**
 * Build the Mintlify overlay of the API reference, or check that the one on disk is current.
 *
 * The overlay (`openapi/overlays/widgetic.overlay.json`) is what `docs.json` applies to the gateway's OpenAPI description: the name of the API,
 * a verb-first title and an access label for every endpoint, one security scheme, and the server of the public embed endpoints.
 * It is generated from `openapi/widgetic-api-public.json` and `scripts/openapi-overlay.config.json`; edit the config, not the overlay.
 *
 * Usage:
 *   npm run build-openapi-overlay            write the overlay
 *   npm run build-openapi-overlay -- --check fail when the overlay on disk is not what would be written (no file is changed)
 */

const { HOW_TO_REBUILD_OVERLAY, OVERLAY_DOCS_PATH, checkOverlayFile, writeOverlayFile } = require('./lib/openApiOverlayFiles');

function main() {
  const argumentList = process.argv.slice(2);
  const unknownArguments = argumentList.filter((argument) => argument !== '--check');
  if (unknownArguments.length > 0) throw new Error(`Unknown option ${unknownArguments[0]}. Options: --check.`);

  if (argumentList.includes('--check')) {
    const problems = checkOverlayFile();
    if (problems.length > 0) {
      console.error('The overlay is not current:');
      for (const problem of problems) console.error(`  - ${problem}`);
      console.error('');
      for (const line of HOW_TO_REBUILD_OVERLAY) console.error(line);
      process.exit(1);
    }
    console.log(`${OVERLAY_DOCS_PATH} is current.`);
    return;
  }

  const { changed, actionCount } = writeOverlayFile();
  console.log(changed ? `Wrote ${OVERLAY_DOCS_PATH} (${actionCount} actions).` : `${OVERLAY_DOCS_PATH} is already current (${actionCount} actions).`);
}

try {
  main();
} catch (error) {
  console.error(`[build-openapi-overlay] ${error.message}`);
  process.exit(1);
}
