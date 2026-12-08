#!/usr/bin/env node

/**
 * Fails when the logo or the favicon of this site is not the one of the marketing site.
 *
 * `brand/logo-light.svg`, `brand/logo-dark.svg` and `brand/favicon.svg` are made by `npm run sync-brand-assets` from the marketing site's
 * `Logo.svelte`, the folder of the mark it draws from (`src/lib/brand/logo-mark`), design tokens and `favicon.svg`. This makes the same
 * files in memory and compares them, byte for byte, with the committed
 * ones; it also checks that `docs.json` points at them. It needs no network.
 *
 * The marketing site is read when it is checked out next to this repository (`Frontend/site` and `Frontend/design-system`, or `SITE_ROOT` and
 * `DESIGN_SYSTEM_ROOT`); without it, only `docs.json` and the presence of the files are checked, and it says so.
 *
 * Usage:
 *   npm run check-brand-assets
 *
 * To fix a difference:  npm run sync-brand-assets   (never edit brand/ by hand)
 */

const { FAVICON_FILE, LOGO_FILES, findBrandAssetProblems, findDocsConfigProblems, planBrandAssets } = require('./lib/brandAssets');
const { readBrandSources, readCommittedFiles, readDocsConfig } = require('./lib/brandAssetFiles');

function run() {
  const problems = findDocsConfigProblems(readDocsConfig());
  const { sources, missingFiles } = readBrandSources();

  if (sources === undefined) {
    // Without the marketing site there is nothing to compare with: the files must at least be there.
    const committedFiles = readCommittedFiles([LOGO_FILES.light, LOGO_FILES.dark, FAVICON_FILE]);
    for (const [file, content] of committedFiles) if (content === undefined) problems.push(`${file} is missing.`);
    console.log(`ℹ️  The marketing site is not checked out (missing ${missingFiles.join(', ')}): the logo and the favicon were not compared with it.`);
  } else {
    const plannedFiles = planBrandAssets(sources);
    problems.push(...findBrandAssetProblems(plannedFiles, readCommittedFiles(plannedFiles.map((plannedFile) => plannedFile.file))));
  }

  if (problems.length > 0) {
    console.error(`❌ The logo or the favicon of this site is not the marketing site's (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    console.error('\nFix it with `npm run sync-brand-assets` (never edit brand/ by hand), then look at it in the preview.');
    process.exit(1);
  }
  console.log(
    sources === undefined
      ? '✅ docs.json points at the logo and the favicon, and the files are there (the marketing site itself was not compared).'
      : '✅ The logo (light and dark) and the favicon are the ones of the marketing site, byte for byte.',
  );
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not check the logo and the favicon: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
