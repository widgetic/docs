'use strict';

/**
 * Reads what `scripts/lib/siteLinks.js` looks at: the configuration, the files that carry links, and (when the Widgetic site is checked out
 * next to this repository) the facts of the site that the configuration claims.
 */

const fs = require('fs');
const path = require('path');

const { DOCS_ROOT } = require('./sdkDocs/pageFiles');
const { SITE_ROOT, SITE_ROUTES_DIRECTORY } = require('./siteLocation');

const CONFIGURATION_FILE = path.join(DOCS_ROOT, 'scripts', 'site-links.config.json');

/** Where the site lists the pages of its settings dialog (`SETTINGS_PAGE_IDS`), relative to the site. */
const SETTINGS_PAGES_FILE = 'src/lib/settings/settingsPages.ts';

function readConfiguration() {
  return JSON.parse(fs.readFileSync(CONFIGURATION_FILE, 'utf8'));
}

/** Every file below `directory` with one of the extensions, as absolute paths. */
function listFilesIn(directory, extensions) {
  if (!fs.existsSync(directory)) return [];
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...listFilesIn(absolutePath, extensions));
    else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase())) found.push(absolutePath);
  }
  return found;
}

/** The files that carry links a reader can follow, as `{ file, text }` with `file` relative to this repository and written with `/`. */
function readLinkedFiles(configuration) {
  const scan = configuration.scan || {};
  const extensions = scan.extensions || ['.mdx', '.md', '.json'];
  const absoluteFiles = [
    ...(scan.folders || []).flatMap((folder) => listFilesIn(path.join(DOCS_ROOT, folder), extensions)),
    ...(scan.files || []).map((file) => path.join(DOCS_ROOT, file)).filter((absoluteFile) => fs.existsSync(absoluteFile)),
  ];
  return absoluteFiles.sort().map((absoluteFile) => ({
    file: path.relative(DOCS_ROOT, absoluteFile).split(path.sep).join('/'),
    text: fs.readFileSync(absoluteFile, 'utf8'),
  }));
}

/** The ids of the pages of the settings dialog, read from the site's own list. */
function readSettingsPageIds() {
  const text = fs.readFileSync(path.join(SITE_ROOT, SETTINGS_PAGES_FILE), 'utf8');
  const list = /SETTINGS_PAGE_IDS\s*=\s*\[([^\]]*)\]/.exec(text);
  if (!list) throw new Error(`${SETTINGS_PAGES_FILE} of the site no longer has the list SETTINGS_PAGE_IDS this check reads.`);
  const ids = [...list[1].matchAll(/'([a-z0-9-]+)'/g)].map((found) => found[1]);
  if (ids.length === 0) throw new Error(`The list SETTINGS_PAGE_IDS in ${SETTINGS_PAGES_FILE} of the site is empty.`);
  return ids;
}

/**
 * What the site, checked out, says about the pages and the settings the configuration lists, or undefined when it is not checked out
 * (a docs-only checkout: set `SITE_ROOT`, or go without).
 */
function readSiteFacts(configuration) {
  if (!fs.existsSync(SITE_ROUTES_DIRECTORY)) return undefined;
  const existingRouteFiles = new Set(
    (configuration.pages || []).map((page) => page.route).filter((route) => typeof route === 'string' && fs.existsSync(path.join(SITE_ROOT, route))),
  );
  return { existingRouteFiles, settingsPageIds: readSettingsPageIds() };
}

module.exports = { CONFIGURATION_FILE, SITE_ROOT, readConfiguration, readLinkedFiles, readSiteFacts };
