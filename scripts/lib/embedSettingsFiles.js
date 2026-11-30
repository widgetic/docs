'use strict';

/**
 * Reads and writes the files behind `scripts/lib/embedSettings.js`: the three files of the marketing site that define the embed settings,
 * the committed snapshot and the page.
 */

const fs = require('fs');
const path = require('path');

const { SITE_EMBED_CONTRACT, SITE_EMBED_SCHEMA, SITE_EMBED_TRIGGER_WIRE } = require('./siteLocation');
const { EMBED_SETTINGS_PAGE, EMBED_SETTINGS_SNAPSHOT_FILE } = require('./embedSettings');
const { DOCS_ROOT } = require('./sdkDocs/pageFiles');

const SNAPSHOT_PATH = path.join(DOCS_ROOT, EMBED_SETTINGS_SNAPSHOT_FILE);
const PAGE_PATH = path.join(DOCS_ROOT, EMBED_SETTINGS_PAGE);

/**
 * The three files of the marketing site the settings are made from.
 *
 * @returns {{ sources?: { schema: object, contractSource: string, wireSource: string }, missingFiles: string[] }}
 *   `sources` is undefined when one of them is not checked out (`missingFiles` lists them)
 */
function readSiteSources() {
  const missingFiles = [SITE_EMBED_SCHEMA, SITE_EMBED_CONTRACT, SITE_EMBED_TRIGGER_WIRE].filter((filePath) => !fs.existsSync(filePath));
  if (missingFiles.length > 0) return { missingFiles };
  return {
    missingFiles,
    sources: {
      schema: JSON.parse(fs.readFileSync(SITE_EMBED_SCHEMA, 'utf8')),
      contractSource: fs.readFileSync(SITE_EMBED_CONTRACT, 'utf8'),
      wireSource: fs.readFileSync(SITE_EMBED_TRIGGER_WIRE, 'utf8'),
    },
  };
}

/** The committed snapshot, or undefined when there is none yet. */
function readSnapshot() {
  if (!fs.existsSync(SNAPSHOT_PATH)) return undefined;
  return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
}

/** Writes the snapshot; returns whether the file changed. */
function writeSnapshot(snapshot) {
  const text = `${JSON.stringify(snapshot, null, 2)}\n`;
  const committedText = fs.existsSync(SNAPSHOT_PATH) ? fs.readFileSync(SNAPSHOT_PATH, 'utf8') : undefined;
  if (committedText === text) return false;
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(SNAPSHOT_PATH, text);
  return true;
}

/** The text of the page that lists the settings, or undefined when it is not there. */
function readPage() {
  return fs.existsSync(PAGE_PATH) ? fs.readFileSync(PAGE_PATH, 'utf8') : undefined;
}

module.exports = { readPage, readSiteSources, readSnapshot, writeSnapshot };
