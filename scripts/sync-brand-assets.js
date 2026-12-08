#!/usr/bin/env node

/**
 * Copies the logo and the favicon of the marketing site into `brand/`.
 *
 * The logo of this site is the one of the header and the footer of widgetic.com: the same two outlines (the word "widgetic" from
 * `Frontend/site/src/lib/components/marketing/Logo.svelte`, and the mark, the cut of `Frontend/site/src/lib/brand/logo-mark` that the
 * component draws at its height, in the place the component gives it) in the colours of the design system, one file for each mode. The
 * favicon is the favicon of the marketing site, byte for byte. Nothing here is drawn or exported by hand: when the marketing site changes
 * its logo, run this and commit `brand/`.
 *
 * Usage:
 *   npm run sync-brand-assets
 *   SITE_ROOT=/path/to/site DESIGN_SYSTEM_ROOT=/path/to/design-system npm run sync-brand-assets
 *
 * To only see whether `brand/` is current:  npm run check-brand-assets
 */

const { planBrandAssets } = require('./lib/brandAssets');
const { readBrandSources, writePlannedFiles } = require('./lib/brandAssetFiles');

function run() {
  const { sources, missingFiles } = readBrandSources();
  if (sources === undefined) {
    throw new Error(
      `The marketing site is not checked out next to this repository (missing ${missingFiles.join(', ')}). Check out Frontend/site and Frontend/design-system, or set SITE_ROOT and DESIGN_SYSTEM_ROOT.`,
    );
  }

  const plannedFiles = planBrandAssets(sources);
  const changedFiles = writePlannedFiles(plannedFiles);

  for (const plannedFile of plannedFiles) {
    console.log(`${changedFiles.includes(plannedFile.file) ? '✏️ ' : '  '} ${plannedFile.file}: ${plannedFile.describes}`);
  }
  console.log(
    changedFiles.length > 0
      ? `✅ ${changedFiles.length} file${changedFiles.length === 1 ? '' : 's'} of brand/ updated from the marketing site. Look at them in the preview (light and dark), then commit.`
      : '✅ brand/ already is what the marketing site draws: nothing to change.',
  );
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not update brand/: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
