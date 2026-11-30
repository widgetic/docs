'use strict';

/**
 * The files of the overlay: where they are, how to read them, and how to tell whether the overlay on disk is the one the specification and the
 * config produce. `build-openapi-overlay.js`, `sync-openapi.js` and `check-openapi-drift.js` all go through here, so they agree.
 */

const fs = require('fs');
const path = require('path');
const { buildOverlay, findOverlayProblems, serializeOverlay } = require('./openApiOverlay');

const DOCS_ROOT = path.resolve(__dirname, '../..');
const SPEC_PATH = path.join(DOCS_ROOT, 'openapi/widgetic-api-public.json');
const CONFIG_PATH = path.join(DOCS_ROOT, 'scripts/openapi-overlay.config.json');
/** The overlay that docs.json lists, as the path docs.json writes. */
const OVERLAY_DOCS_PATH = 'openapi/overlays/widgetic.overlay.json';
const OVERLAY_PATH = path.join(DOCS_ROOT, OVERLAY_DOCS_PATH);

/** The command that rewrites the overlay, as the lines a script prints after a problem. */
const HOW_TO_REBUILD_OVERLAY = ['Rebuild the overlay, then run this again:', '  cd Frontend/docs-site', '  npm run build-openapi-overlay'];

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${path.relative(DOCS_ROOT, filePath)}: ${error.message}`);
  }
}

/**
 * The overlay the specification and the config produce, as the text of its file, with what is wrong with it.
 *
 * @param {{ specPath?: string, configPath?: string }} [options]
 * @returns {{ text: string, problems: string[], actionCount: number }}
 */
function generateOverlay({ specPath = SPEC_PATH, configPath = CONFIG_PATH } = {}) {
  const spec = readJsonFile(specPath);
  const config = readJsonFile(configPath);
  const overlay = buildOverlay({ spec, config });
  return {
    text: serializeOverlay(overlay),
    problems: findOverlayProblems({ spec, overlay, config }),
    actionCount: overlay.actions.length,
  };
}

/** Write the overlay file. Returns whether the file changed. */
function writeOverlayFile(options = {}) {
  const { text, problems, actionCount } = generateOverlay(options);
  if (problems.length > 0) {
    throw new Error(`The overlay does not do what the reference expects:\n  - ${problems.join('\n  - ')}`);
  }
  const previousText = fs.existsSync(OVERLAY_PATH) ? fs.readFileSync(OVERLAY_PATH, 'utf8') : null;
  fs.mkdirSync(path.dirname(OVERLAY_PATH), { recursive: true });
  if (previousText === text) return { changed: false, actionCount };
  fs.writeFileSync(OVERLAY_PATH, text);
  return { changed: true, actionCount };
}

/** What is wrong with the overlay file on disk, as sentences; empty when it is exactly what would be generated. */
function checkOverlayFile(options = {}) {
  let generated;
  try {
    generated = generateOverlay(options);
  } catch (error) {
    return [error.message];
  }
  if (generated.problems.length > 0) return generated.problems;
  if (!fs.existsSync(OVERLAY_PATH)) return [`${OVERLAY_DOCS_PATH} does not exist.`];
  if (fs.readFileSync(OVERLAY_PATH, 'utf8') !== generated.text) {
    return [`${OVERLAY_DOCS_PATH} is out of date: it is not what openapi/widgetic-api-public.json and scripts/openapi-overlay.config.json produce.`];
  }
  return [];
}

module.exports = {
  CONFIG_PATH,
  HOW_TO_REBUILD_OVERLAY,
  OVERLAY_DOCS_PATH,
  OVERLAY_PATH,
  SPEC_PATH,
  checkOverlayFile,
  generateOverlay,
  writeOverlayFile,
};
