#!/usr/bin/env node

/**
 * Fails when the SDK pages have gone out of step with what they are written from.
 *
 *   - the generated snippets (snippets/sdk-*.mdx) are not what the registry snapshot, the code samples, the SDK signatures and the
 *     OpenAPI description produce;
 *   - a version variable of docs.json (what `{{cliVersion}}` on a page shows) is not the release the registry snapshot has;
 *   - a page imports a snippet that does not exist, or a generated snippet is imported by no page;
 *   - the gateway builds a package under another name than the docs give (when the gateway is checked out next to this repository);
 *   - with --live: a package registry has a release or a requirement the docs do not show yet.
 *
 * Usage:
 *   npm run check-sdk-docs-drift              offline: needs no network (this is what CI runs on every change)
 *   npm run check-sdk-docs-drift -- --live    also asks the registries; run it on a schedule, because a release does not touch this repository
 *
 * To fix a snippet or a variable:  npm run sync-sdk-docs -- --offline
 * To fix a version:                npm run sync-sdk-docs
 */

const fs = require('fs');

const { GATEWAY_ROOT } = require('./lib/gatewayLocation');
const { createNetworkIo } = require('./lib/sdkDocs/registries');
const { findSdkDocsDrift } = require('./lib/sdkDocs/drift');

async function run() {
  const live = process.argv.slice(2).includes('--live');
  const { problems, warnings, notices } = await findSdkDocsDrift({
    gatewayRoot: fs.existsSync(GATEWAY_ROOT) ? GATEWAY_ROOT : undefined,
    live,
    io: live ? createNetworkIo() : undefined,
  });

  for (const notice of notices) console.log(`ℹ️  ${notice}`);
  for (const warning of warnings) console.warn(`⚠️  ${warning}`);

  if (problems.length > 0) {
    console.error(`❌ The SDK pages are out of step (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log(live ? '✅ The SDK pages match the snippets, the gateway and the registries.' : '✅ The SDK pages match their snippets.');
}

run().catch((error) => {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
});
