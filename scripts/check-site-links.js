#!/usr/bin/env node

/**
 * Fails when a page links to an address of the Widgetic site (widgetic.com) that is not a page of the site.
 *
 * The docs send readers to the dashboard (`/workspaces`), to the page where an API key is made (`/workspaces?settings=api-keys`), to sign up
 * and to a few pages of the marketing site. Each one has to be a page the site has: `scripts/site-links.config.json` lists them with the
 * file of the site that draws each, and with the site checked out next to this repository this check also fails when a listed file is gone.
 * See `scripts/lib/siteLinks.js`.
 *
 * Usage:
 *   npm run check-site-links
 */

const { findConfigurationProblems, findSiteFactsProblems, findSiteLinkProblems, findSiteLinks } = require('./lib/siteLinks');
const { SITE_ROOT, readConfiguration, readLinkedFiles, readSiteFacts } = require('./lib/siteLinkFiles');

function run() {
  const configuration = readConfiguration();

  const configurationProblems = findConfigurationProblems(configuration);
  if (configurationProblems.length > 0) {
    console.error(`❌ scripts/site-links.config.json is not right (${configurationProblems.length}):\n  - ${configurationProblems.join('\n  - ')}`);
    process.exit(1);
  }

  const files = readLinkedFiles(configuration);
  const links = findSiteLinks(files);
  const { problems, unusedPages } = findSiteLinkProblems({ links, configuration });
  const unusedProblems = unusedPages.map((path) => `The page ${path} is listed in scripts/site-links.config.json, but no page links to it any more: remove it from the list.`);

  const siteFacts = readSiteFacts(configuration);
  const siteProblems = siteFacts ? findSiteFactsProblems({ configuration, ...siteFacts }) : [];

  const allProblems = [...problems, ...unusedProblems, ...siteProblems];
  if (allProblems.length > 0) {
    console.error(`❌ Links to the Widgetic site that do not open a page (${allProblems.length}):\n  - ${allProblems.join('\n  - ')}`);
    process.exit(1);
  }

  if (!siteFacts) {
    console.log(`ℹ️  The site is not checked out (none at ${SITE_ROOT}; set SITE_ROOT): the listed pages were not compared with its routes.`);
  }
  console.log(`✅ ${links.length} links to the Widgetic site in ${files.length} files open ${configuration.pages.length} pages that exist${siteFacts ? ' in the site' : ' (as listed)'}.`);
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not check the links to the site: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
