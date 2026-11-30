#!/usr/bin/env node

/**
 * Fails when a page names a call that is not part of the public API.
 *
 * The documentation is for developers and partners who use their API keys with their own accounts. A page that names `POST /tokens/exchange`
 * or any other call that only Widgetic's own apps make shows them something they cannot rely on, so every call a page names with its method
 * (and, with the gateway checked out, every route it names in code) must be one of the public OpenAPI description. See
 * `scripts/lib/endpointMentions.js`.
 *
 * Usage:
 *   npm run check-endpoint-mentions
 *
 * The routes a page may still warn about because they were removed, and the paths that only look like a private route, are listed with
 * their reason in `scripts/endpoint-mentions.config.json`.
 */

const { findEndpointMentionProblems } = require('./lib/endpointMentions');
const { PRIVATE_DESCRIPTION_FILE, readConfiguration, readPages, readPrivateDescription, readPublicDescription } = require('./lib/endpointMentionFiles');

function run() {
  const pages = readPages();
  const privateDescription = readPrivateDescription();
  const problems = findEndpointMentionProblems({
    pages,
    publicDescription: readPublicDescription(),
    privateDescription,
    configuration: readConfiguration(),
  });

  if (problems.length > 0) {
    console.error(`❌ The pages name calls that are not part of the public API (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }

  if (privateDescription === undefined) {
    console.log(`ℹ️  The gateway is not checked out (no ${PRIVATE_DESCRIPTION_FILE}): only the calls named with their method were compared with the public API, not the routes named alone.`);
  }
  console.log(`✅ ${pages.length} files name no call that is outside the public API.`);
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not check the calls the pages name: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
