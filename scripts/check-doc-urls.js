#!/usr/bin/env node

/**
 * Fail if code in another repository links to a page of this site that does not exist.
 *
 * The marketing site, the blog, the gateway (the SDK version gate, the OAuth metadata, the redirect of the MCP host), the CLI,
 * the SDK packages and the READMEs link to pages of docs.widgetic.com. This check finds those addresses (and the retired
 * widgetic.mintlify.app ones) in the checkouts next to this repository and compares each with the pages, the headings and the
 * redirects of this site. Run it before a page is moved or removed, and in CI next to `check-openapi-drift`.
 *
 * What counts as a problem:
 *   - the address of a page that is not in `docs.json`, has no `.mdx` file and no redirect: always a failure;
 *   - the retired address (widgetic.mintlify.app): always a failure, link to docs.widgetic.com;
 *   - a #fragment that is not a heading of the page: a warning (the reader lands at the top of the right page),
 *     a failure with `--strict`.
 * Tests and test data are not checked (their addresses are made up), nor are the generated SDKs, build output and dependencies.
 * Files that have to stay as they are, with the reason, are listed in `scripts/doc-urls.config.json`.
 *
 * Usage:
 *   npm run check-doc-urls
 *   npm run check-doc-urls -- --list                  print every address found, with where it is used
 *   npm run check-doc-urls -- --strict                a missing #fragment fails too
 *   npm run check-doc-urls -- --live                  also ask docs.widgetic.com for each page (run it right after a deploy)
 *   npm run check-doc-urls -- --live --live-base <origin>   ask another origin than docs.widgetic.com
 *   MONOREPO_ROOT=/path/to/code-base npm run check-doc-urls
 */

const fs = require('fs');
const path = require('path');
const {
  DOCS_HOST,
  RETIRED_HOSTS,
  createDocsSiteIndex,
  checkDocUrl,
  checkLiveUrls,
  scanDirectory,
} = require('./lib/docUrls');

const DOCS_ROOT = path.resolve(__dirname, '..');

// The docs site sits at <monorepo>/Frontend/docs-site, next to the repositories that link to it.
const MONOREPO_ROOT = process.env.MONOREPO_ROOT
  ? path.resolve(process.env.MONOREPO_ROOT)
  : path.resolve(DOCS_ROOT, '../..');

const CONFIG_PATH = path.join(__dirname, 'doc-urls.config.json');
const DEFAULT_LIVE_BASE = `https://${DOCS_HOST}`;

function parseArguments(argumentList) {
  const options = { live: false, liveBase: DEFAULT_LIVE_BASE, strict: false, list: false, verbose: false };
  for (let index = 0; index < argumentList.length; index += 1) {
    const argument = argumentList[index];
    if (argument === '--live') options.live = true;
    else if (argument === '--strict') options.strict = true;
    else if (argument === '--list') options.list = true;
    else if (argument === '--verbose') options.verbose = true;
    else if (argument === '--live-base') options.liveBase = argumentList[(index += 1)] ?? DEFAULT_LIVE_BASE;
    else if (argument.startsWith('--live-base=')) options.liveBase = argument.slice('--live-base='.length);
    else throw new Error(`Unknown option ${argument}. Options: --list, --strict, --live, --live-base <origin>, --verbose.`);
  }
  return options;
}

function readJsonFile(filePath, fallbackValue) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallbackValue !== undefined) return fallbackValue;
    throw new Error(`Could not read ${path.relative(DOCS_ROOT, filePath)}: ${error.message}`);
  }
}

/** Where the other repositories are: the monorepo when it is checked out, this repository alone when it is not. */
function chooseScanRoot() {
  const hasSiblingCheckouts = ['Frontend', 'Services'].some((folderName) => fs.existsSync(path.join(MONOREPO_ROOT, folderName)));
  if (hasSiblingCheckouts) return { scanRoot: MONOREPO_ROOT, hasSiblingCheckouts };
  return { scanRoot: DOCS_ROOT, hasSiblingCheckouts };
}

/** Groups the occurrences by address, so an address used in ten files is judged and reported once. */
function groupOccurrencesByUrl(occurrences) {
  const occurrencesByUrl = new Map();
  for (const occurrence of occurrences) {
    const groupKey = `${occurrence.host}${occurrence.path}${occurrence.fragment ? `#${occurrence.fragment}` : ''}`;
    if (!occurrencesByUrl.has(groupKey)) occurrencesByUrl.set(groupKey, { ...occurrence, locations: [] });
    occurrencesByUrl.get(groupKey).locations.push(`${occurrence.file}:${occurrence.line}`);
  }
  return [...occurrencesByUrl.values()];
}

function formatLocations(locations) {
  const shownLocations = locations.slice(0, 3).join(', ');
  return locations.length > 3 ? `${shownLocations} and ${locations.length - 3} more` : shownLocations;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const docsConfig = readJsonFile(path.join(DOCS_ROOT, 'docs.json'));
  const checkConfig = readJsonFile(CONFIG_PATH, { ignoredFiles: [] });
  const ignoredFiles = Array.isArray(checkConfig.ignoredFiles) ? checkConfig.ignoredFiles : [];

  const siteIndex = createDocsSiteIndex({
    docsConfig,
    fileExists: (relativePath) => fs.existsSync(path.join(DOCS_ROOT, relativePath)),
    readFileText: (relativePath) => fs.readFileSync(path.join(DOCS_ROOT, relativePath), 'utf8'),
  });

  const { scanRoot, hasSiblingCheckouts } = chooseScanRoot();
  if (!hasSiblingCheckouts) {
    console.log(`No sibling checkouts at ${MONOREPO_ROOT} (set MONOREPO_ROOT): only this repository is scanned.`);
  }
  if (options.verbose) {
    console.log(`[check-doc-urls] ${siteIndex.navigationPages.size} pages in docs.json, ${siteIndex.redirects.length} redirects.`);
    console.log(`[check-doc-urls] Scanning ${scanRoot}.`);
    for (const ignored of ignoredFiles) console.log(`[check-doc-urls] Ignored: ${ignored.path} (${ignored.reason}).`);
  }

  const unreadablePaths = [];
  const { occurrences, scannedFileCount } = scanDirectory({
    rootDirectory: scanRoot,
    // The paths of the configuration are relative to the monorepo; when only this repository is scanned they are not found, which is fine.
    ignoredFiles,
    onUnreadableFile: (relativePath) => unreadablePaths.push(relativePath),
  });

  const groupedUrls = groupOccurrencesByUrl(occurrences).sort((first, second) => first.path.localeCompare(second.path));
  const verdicts = groupedUrls.map((groupedUrl) => ({ ...groupedUrl, verdict: checkDocUrl(groupedUrl, siteIndex) }));

  if (options.list) {
    for (const entry of verdicts) {
      console.log(`${entry.verdict.status.padEnd(14)} ${entry.url}\n${' '.repeat(15)}${formatLocations(entry.locations)}`);
    }
    console.log('');
  }

  const failures = verdicts.filter((entry) => ['missing-page', 'retired-host'].includes(entry.verdict.status));
  const anchorWarnings = verdicts.filter((entry) => entry.verdict.status === 'missing-anchor');
  const redirectedCount = verdicts.filter((entry) => entry.verdict.status === 'redirected').length;
  const validCount = verdicts.length - failures.length - anchorWarnings.length;

  // The live check asks the site for every page path once (the retired address is already a failure).
  let liveFailures = [];
  if (options.live) {
    const livePaths = [...new Set(verdicts.filter((entry) => !RETIRED_HOSTS.includes(entry.host)).map((entry) => entry.path))];
    console.log(`Asking ${options.liveBase} for ${livePaths.length} pages...`);
    const liveResults = await checkLiveUrls(livePaths, { baseOrigin: options.liveBase, fetchImpl: fetch });
    liveFailures = liveResults.filter((result) => !result.isOk);
  }

  console.log(
    `Checked ${verdicts.length} addresses of the docs site (${occurrences.length} uses) in ${scannedFileCount} files: ` +
      `${validCount} valid${redirectedCount ? ` (${redirectedCount} through a redirect)` : ''}, ` +
      `${failures.length} broken, ${anchorWarnings.length} with a missing anchor.`,
  );

  if (unreadablePaths.length > 0) {
    console.warn(`\n${unreadablePaths.length} paths could not be read and were skipped (first: ${unreadablePaths[0]}).`);
  }

  if (anchorWarnings.length > 0) {
    console.warn(`\nAnchors to fix${options.strict ? '' : ' (warnings; they fail with --strict)'}:`);
    for (const entry of anchorWarnings) {
      console.warn(`  - ${entry.url}\n      ${entry.verdict.message}\n      used in ${formatLocations(entry.locations)}`);
    }
  }

  if (failures.length > 0) {
    console.error('\nThese addresses do not open a page of the docs site:');
    for (const entry of failures) {
      console.error(`  - ${entry.url}\n      ${entry.verdict.message}\n      used in ${formatLocations(entry.locations)}`);
    }
    console.error(
      '\nFix the link where it is used, or add a redirect to docs.json when the address is in the wild (the SDK version gate answers with /sdk, for one).',
    );
  }

  if (liveFailures.length > 0) {
    console.error(`\n${options.liveBase} does not answer these pages:`);
    for (const result of liveFailures) {
      // The reason when there is one (a network error, a server that is not the MCP server), else the status the site answered with.
      console.error(`  - ${result.path}: ${result.errorMessage ?? result.httpStatus}`);
    }
  }

  const hasStrictFailure = options.strict && anchorWarnings.length > 0;
  if (failures.length > 0 || liveFailures.length > 0 || hasStrictFailure) process.exit(1);

  console.log(`Every address of the docs site used in the code opens a page${options.live ? ', and the live site answers them all' : ''}.`);
}

main().catch((error) => {
  console.error(`Could not check the addresses of the docs site: ${error.message}`);
  process.exit(1);
});
