'use strict';

/**
 * What counts as drift between the gateway's OpenAPI description and the docs' copy of it.
 *
 * `npm run sync-openapi` copies the description as the gateway wrote it, and `npm run check-openapi-drift` compares the copy with the gateway's
 * file again. Two things in the copy are allowed to differ, because the docs decide them and not the gateway:
 *
 * - The code samples the docs add (`x-codeSamples`, `x-code-samples`): they come from the description itself.
 * - The description and variables of a server. The gateway builds them from its environment: a laptop's `.env` gives "Development server" and
 *   `env.default: development`, production gives "Production server". The overlay of the API reference says what the server is (see
 *   `openApiOverlay.js`), and the address itself (`url`) is checked on its own, so it is still drift when it changes.
 */

const KEYS_THE_DOCS_ADD = ['x-codeSamples', 'x-code-samples'];

/** The keys of a server that follow the environment the description was generated in. */
const SERVER_KEYS_THE_ENVIRONMENT_DECIDES = ['description', 'variables'];

function withoutKeysTheDocsAdd(node) {
  if (Array.isArray(node)) return node.map(withoutKeysTheDocsAdd);
  if (node && typeof node === 'object') {
    const keptEntries = {};
    for (const [key, value] of Object.entries(node)) {
      if (KEYS_THE_DOCS_ADD.includes(key)) continue;
      keptEntries[key] = withoutKeysTheDocsAdd(value);
    }
    return keptEntries;
  }
  return node;
}

/**
 * The description as it is compared: formatting does not matter, and neither does anything the docs decide.
 *
 * @param {string} text the description as JSON text
 * @returns {string}
 */
function normalizeSpecForDrift(text) {
  const description = withoutKeysTheDocsAdd(JSON.parse(text));
  if (Array.isArray(description.servers)) {
    for (const server of description.servers) {
      if (!server || typeof server !== 'object') continue;
      for (const key of SERVER_KEYS_THE_ENVIRONMENT_DECIDES) delete server[key];
    }
  }
  return JSON.stringify(description);
}

module.exports = { KEYS_THE_DOCS_ADD, SERVER_KEYS_THE_ENVIRONMENT_DECIDES, normalizeSpecForDrift };
