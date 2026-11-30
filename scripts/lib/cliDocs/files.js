'use strict';

/**
 * The files the CLI pages are checked against, read from the disk: the CLI repository (its generated reference, its version, its source),
 * this site's copy of the reference, the pages written by hand and the snapshot of npm. The rules themselves are pure (`drift.js`); this
 * is the part that touches the file system, kept small so that it can be read at a glance.
 */

const fs = require('fs');
const path = require('path');

/** The text of a file, or an error that names it. */
function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(`Could not read ${filePath}: ${error.message}`);
  }
}

/** The text of every file with a given extension in a folder (not in its folders), by file name. An empty object when the folder is not there. */
function readFolder(directory, extension) {
  if (!fs.existsSync(directory)) return {};
  const texts = {};
  for (const name of fs.readdirSync(directory).sort()) {
    if (name.endsWith(extension)) texts[name] = readText(path.join(directory, name));
  }
  return texts;
}

/** The text of every file with a given extension below a folder, by its path relative to `root` (`src/update/lookup.ts`). */
function readTree(root, relativeDirectory, extension) {
  const texts = {};
  const directory = path.join(root, relativeDirectory);
  if (!fs.existsSync(directory)) return texts;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
    const relativePath = path.posix.join(relativeDirectory, entry.name);
    if (entry.isDirectory()) Object.assign(texts, readTree(root, relativePath, extension));
    else if (entry.name.endsWith(extension)) texts[relativePath] = readText(path.join(root, relativePath));
  }
  return texts;
}

/**
 * What the CLI repository gives the rules, or `undefined` when it is not checked out at `cliRoot`:
 * `{ packageVersion, contractsVersion, referencePages, sourceFiles }`. `contractsVersion` is the release of `@widgetic/api-contracts` the
 * CLI is built from, taken from its lock file (what `npm ci` installs, so what a release was built with).
 */
function readCliRepository(cliRoot) {
  const packageJsonPath = path.join(cliRoot, 'package.json');
  if (!fs.existsSync(packageJsonPath)) return undefined;

  const packageJsonText = readText(packageJsonPath);
  const lockPath = path.join(cliRoot, 'package-lock.json');
  let contractsVersion;
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(readText(lockPath));
    const contracts = lock.packages && lock.packages['node_modules/@widgetic/api-contracts'];
    contractsVersion = contracts ? contracts.version : undefined;
  }
  return {
    packageVersion: JSON.parse(packageJsonText).version,
    contractsVersion,
    referencePages: readFolder(path.join(cliRoot, 'docs', 'commands'), '.mdx'),
    sourceFiles: { 'package.json': packageJsonText, ...readTree(cliRoot, 'src', '.ts') },
  };
}

/** The pages of `docs/cli` that are written by hand, by name (`getting-started`). */
function readHandWrittenPages(docsRoot, pageNames) {
  const pages = {};
  for (const name of pageNames) pages[name] = readText(path.join(docsRoot, 'docs', 'cli', `${name}.mdx`));
  return pages;
}

/** The release of `@widgetic/cli` on npm as the last `npm run sync-sdk-docs` saw it. */
function readRegistryVersion(docsRoot) {
  const registryPath = path.join(docsRoot, 'openapi', 'sdk-registry.json');
  const registry = JSON.parse(readText(registryPath));
  const cliPackage = registry.toolPackages && registry.toolPackages['@widgetic/cli'];
  if (!cliPackage || !cliPackage.latest) {
    throw new Error(`${registryPath} has no release of @widgetic/cli: run \`npm run sync-sdk-docs\`.`);
  }
  return cliPackage.latest;
}

module.exports = { readCliRepository, readFolder, readHandWrittenPages, readRegistryVersion, readText, readTree };
