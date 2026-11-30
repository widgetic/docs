'use strict';

/**
 * Reads what `scripts/lib/forbiddenText.js` looks through: the configuration, and every text file of this repository except the folders and
 * files the configuration skips (dependencies, git, binary files).
 */

const fs = require('fs');
const path = require('path');

const { DOCS_ROOT } = require('./sdkDocs/pageFiles');

const CONFIGURATION_FILE = path.join(DOCS_ROOT, 'scripts', 'forbidden-text.config.json');

/** How much of the start of a file is looked at for a NUL byte, which no text file has. */
const BINARY_SNIFF_BYTES = 8000;

/** The rules, the allowances and what to skip. */
function readConfiguration() {
  return JSON.parse(fs.readFileSync(CONFIGURATION_FILE, 'utf8'));
}

/** Every text file below `directory`, as absolute paths, without following links and without the folders and files that are skipped. */
function listFiles(directory, skip) {
  const skippedDirectories = new Set(skip.directories || []);
  const skippedFiles = new Set(skip.files || []);
  const skippedExtensions = new Set((skip.extensions || []).map((extension) => extension.toLowerCase()));
  const found = [];

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!skippedDirectories.has(entry.name)) found.push(...listFiles(absolutePath, skip));
    } else if (entry.isFile()) {
      if (skippedFiles.has(entry.name)) continue;
      if (skippedExtensions.has(path.extname(entry.name).toLowerCase())) continue;
      found.push(absolutePath);
    }
  }
  return found;
}

/**
 * The text files of this repository, as `{ file, text }` with `file` relative to the repository and written with `/`.
 * A file with a NUL byte in its first bytes, or larger than the configured limit, is not text and is left out.
 */
function readScannedFiles(configuration) {
  const skip = configuration.skip || {};
  const largestBytes = skip.largerThanBytes || 5 * 1024 * 1024;
  const files = [];

  for (const absolutePath of listFiles(DOCS_ROOT, skip).sort()) {
    const buffer = fs.readFileSync(absolutePath);
    if (buffer.length > largestBytes) continue;
    if (buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0)) continue;
    files.push({ file: path.relative(DOCS_ROOT, absolutePath).split(path.sep).join('/'), text: buffer.toString('utf8') });
  }
  return files;
}

module.exports = { CONFIGURATION_FILE, readConfiguration, readScannedFiles };
