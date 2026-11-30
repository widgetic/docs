'use strict';

/**
 * Reads the files behind `scripts/lib/endpointMentions.js`: the pages of this repository, its copy of the public OpenAPI description, the
 * private description of the gateway (when the gateway is checked out) and the configuration.
 */

const fs = require('fs');
const path = require('path');

const { GATEWAY_SDK_DIRECTORY } = require('./gatewayLocation');
const { DOCS_ROOT, listMdxFilesIn } = require('./sdkDocs/pageFiles');

/** The folders whose pages a developer reads. */
const PAGE_FOLDERS = ['docs', 'api-reference', 'resources', 'snippets'];

/** The files outside those folders that a developer reads, or that name the calls of the navigation. */
const SINGLE_FILES = ['skill.md', 'docs.json'];

const PUBLIC_DESCRIPTION_FILE = path.join(DOCS_ROOT, 'openapi', 'widgetic-api-public.json');
const PRIVATE_DESCRIPTION_FILE = path.join(GATEWAY_SDK_DIRECTORY, 'openapi-spec-private.json');
const CONFIGURATION_FILE = path.join(DOCS_ROOT, 'scripts', 'endpoint-mentions.config.json');

/** Every page and file to read, as `{ file, text }` with `file` relative to this repository. */
function readPages() {
  const absoluteFiles = [
    ...PAGE_FOLDERS.flatMap((folder) => listMdxFilesIn(path.join(DOCS_ROOT, folder))),
    ...SINGLE_FILES.map((singleFile) => path.join(DOCS_ROOT, singleFile)).filter((absoluteFile) => fs.existsSync(absoluteFile)),
  ];
  return absoluteFiles.map((absoluteFile) => ({ file: path.relative(DOCS_ROOT, absoluteFile), text: fs.readFileSync(absoluteFile, 'utf8') }));
}

/** The copy of the public OpenAPI description that this repository publishes. */
function readPublicDescription() {
  return JSON.parse(fs.readFileSync(PUBLIC_DESCRIPTION_FILE, 'utf8'));
}

/** The description with every call, or undefined when the gateway is not checked out. */
function readPrivateDescription() {
  if (!fs.existsSync(PRIVATE_DESCRIPTION_FILE)) return undefined;
  return JSON.parse(fs.readFileSync(PRIVATE_DESCRIPTION_FILE, 'utf8'));
}

/** The removed routes and the paths that only look private. */
function readConfiguration() {
  return JSON.parse(fs.readFileSync(CONFIGURATION_FILE, 'utf8'));
}

module.exports = { PRIVATE_DESCRIPTION_FILE, readConfiguration, readPages, readPrivateDescription, readPublicDescription };
