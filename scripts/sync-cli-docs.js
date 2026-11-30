#!/usr/bin/env node

/**
 * Brings the CLI pages up to the release of the CLI.
 *
 *   - copies the command reference the CLI generates (`docs/commands/*.mdx` in the CLI repository, made by `npm run docs` there) into
 *     `docs/cli/commands`, and removes the pages the CLI no longer generates;
 *   - lists those pages in the group "Command reference" of `docs.json`;
 *   - writes the release of the CLI that the pages written by hand pin (the release that `openapi/sdk-registry.json` says is on npm).
 *
 * What it cannot write is what the pages say in words: the number of commands, the constants that the pages quote. `npm run
 * check-cli-docs-drift` finds those after this has run, and says which sentence to look at.
 *
 * Order of a release of the CLI:
 *   1. publish the CLI (its own repository: `npm run docs`, then publish);
 *   2. `npm run sync-sdk-docs`      here: reads npm, so the SDK pages and the snapshot know the new release;
 *   3. `npm run sync-cli-docs`      here: this script;
 *   4. `npm run check-cli-docs-drift`, then edit what it names.
 *
 * Usage:
 *   npm run sync-cli-docs
 *   CLI_ROOT=/path/to/cli npm run sync-cli-docs
 */

const fs = require('fs');
const path = require('path');

const { CLI_ROOT, SITE_REFERENCE_DIRECTORY } = require('./lib/cliLocation');
const { readCliRepository, readFolder, readRegistryVersion, readText } = require('./lib/cliDocs/files');
const { orderReferencePages, planReferenceCopy, rewritePinnedVersions, updateReferenceNavigation } = require('./lib/cliDocs/sync');
const { compareVersions } = require('./lib/sdkDocs/versions');

const DOCS_ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'cli-docs.config.json');
const NAVIGATION_PATH = path.join(DOCS_ROOT, 'docs.json');

function relativeToDocs(filePath) {
  return path.relative(DOCS_ROOT, filePath);
}

function syncReference(cli) {
  const sitePages = readFolder(SITE_REFERENCE_DIRECTORY, '.mdx');
  const { write, remove } = planReferenceCopy({ cliPages: cli.referencePages, sitePages });

  fs.mkdirSync(SITE_REFERENCE_DIRECTORY, { recursive: true });
  for (const name of write) {
    fs.writeFileSync(path.join(SITE_REFERENCE_DIRECTORY, name), cli.referencePages[name]);
    console.log(`📄 Wrote docs/cli/commands/${name}`);
  }
  for (const name of remove) {
    fs.rmSync(path.join(SITE_REFERENCE_DIRECTORY, name));
    console.log(`🗑️  Removed docs/cli/commands/${name} (the CLI no longer generates it)`);
  }
  if (write.length === 0 && remove.length === 0) {
    console.log(`✅ docs/cli/commands: ${Object.keys(cli.referencePages).length} pages, the same as the CLI's.`);
  }

  const navigationText = readText(NAVIGATION_PATH);
  const updatedNavigation = updateReferenceNavigation(navigationText, orderReferencePages(Object.keys(cli.referencePages)));
  if (updatedNavigation !== navigationText) {
    fs.writeFileSync(NAVIGATION_PATH, updatedNavigation);
    console.log('🧭 Updated the group "Command reference" of docs.json.');
  } else {
    console.log('✅ docs.json lists the pages of the reference.');
  }
}

function syncPinnedVersions(config, registryVersion) {
  let totalChanges = 0;
  for (const name of config.handWrittenPages) {
    const pagePath = path.join(DOCS_ROOT, 'docs', 'cli', `${name}.mdx`);
    const { text, changes } = rewritePinnedVersions(readText(pagePath), registryVersion);
    if (changes > 0) {
      fs.writeFileSync(pagePath, text);
      totalChanges += changes;
      console.log(`📌 ${relativeToDocs(pagePath)}: ${changes} place${changes === 1 ? '' : 's'} now pin CLI ${registryVersion}`);
    }
  }
  if (totalChanges === 0) console.log(`✅ The pages written by hand pin CLI ${registryVersion}.`);
}

function run() {
  const cli = readCliRepository(CLI_ROOT);
  if (cli === undefined) {
    throw new Error(`The CLI repository is not at ${CLI_ROOT}. Check it out there, or point CLI_ROOT at it.`);
  }
  const config = JSON.parse(readText(CONFIG_PATH));
  const registryVersion = readRegistryVersion(DOCS_ROOT);

  syncReference(cli);
  syncPinnedVersions(config, registryVersion);

  if (compareVersions(cli.packageVersion, registryVersion) > 0) {
    console.warn(
      `⚠️  The CLI is at ${cli.packageVersion} and the snapshot of npm says ${registryVersion}. The pages pin ${registryVersion}: once ${cli.packageVersion} is published, run \`npm run sync-sdk-docs\` and this again.`,
    );
  }
  console.log('➡️  Next: `npm run check-cli-docs-drift` names the sentences that need a person (counts, constants).');
}

try {
  run();
} catch (error) {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
