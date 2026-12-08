'use strict';

/**
 * Reads and writes the files behind `scripts/lib/brandAssets.js`: the marketing site's logo component, favicon and design tokens, and the
 * files of `brand/` in this repository.
 */

const fs = require('fs');
const path = require('path');

const { DESIGN_TOKENS_FILE, SITE_FAVICON, SITE_LOGO_COMPONENT, SITE_LOGO_MARK_DIRECTORY } = require('./siteLocation');

/** This repository: the folder that holds `docs.json` and `brand/`. */
const DOCS_ROOT = path.resolve(__dirname, '../..');

/** The text of every `logo-mark_*.svg` of the site's folder of the mark, keyed by its file name (the name says which sizes the cut is for). */
function readLogoMarkFiles(directory) {
  const logoMarkSvgByFileName = {};
  for (const fileName of fs.readdirSync(directory).sort()) {
    if (/^logo-mark_.*\.svg$/.test(fileName)) logoMarkSvgByFileName[fileName] = fs.readFileSync(path.join(directory, fileName), 'utf8');
  }
  return logoMarkSvgByFileName;
}

/**
 * The files the brand assets are made from: the marketing site's logo component and the folder of the mark it draws from, the design tokens
 * and the favicon.
 *
 * @returns {{ sources?: { logoComponentSource: string, logoMarkSvgByFileName: Record<string, string>, designTokensCss: string, siteFaviconBytes: Buffer }, missingFiles: string[] }}
 *   `sources` is undefined when one of them is not checked out (`missingFiles` lists them)
 */
function readBrandSources() {
  const missingFiles = [SITE_LOGO_COMPONENT, SITE_LOGO_MARK_DIRECTORY, DESIGN_TOKENS_FILE, SITE_FAVICON].filter((filePath) => !fs.existsSync(filePath));
  if (missingFiles.length > 0) return { missingFiles };
  return {
    missingFiles,
    sources: {
      logoComponentSource: fs.readFileSync(SITE_LOGO_COMPONENT, 'utf8'),
      logoMarkSvgByFileName: readLogoMarkFiles(SITE_LOGO_MARK_DIRECTORY),
      designTokensCss: fs.readFileSync(DESIGN_TOKENS_FILE, 'utf8'),
      siteFaviconBytes: fs.readFileSync(SITE_FAVICON),
    },
  };
}

/** The content of each file of `brand/` as committed; a file that is not there maps to undefined. */
function readCommittedFiles(relativeFiles) {
  const committedFiles = new Map();
  for (const relativeFile of relativeFiles) {
    const absoluteFile = path.join(DOCS_ROOT, relativeFile);
    committedFiles.set(relativeFile, fs.existsSync(absoluteFile) ? fs.readFileSync(absoluteFile) : undefined);
  }
  return committedFiles;
}

/** Writes the planned files and returns the ones that changed. */
function writePlannedFiles(plannedFiles) {
  const committedFiles = readCommittedFiles(plannedFiles.map((plannedFile) => plannedFile.file));
  const changedFiles = [];
  for (const plannedFile of plannedFiles) {
    const committedContent = committedFiles.get(plannedFile.file);
    if (committedContent !== undefined && Buffer.compare(committedContent, plannedFile.content) === 0) continue;
    fs.mkdirSync(path.dirname(path.join(DOCS_ROOT, plannedFile.file)), { recursive: true });
    fs.writeFileSync(path.join(DOCS_ROOT, plannedFile.file), plannedFile.content);
    changedFiles.push(plannedFile.file);
  }
  return changedFiles;
}

function readDocsConfig() {
  return JSON.parse(fs.readFileSync(path.join(DOCS_ROOT, 'docs.json'), 'utf8'));
}

module.exports = { DOCS_ROOT, readBrandSources, readCommittedFiles, readDocsConfig, writePlannedFiles };
