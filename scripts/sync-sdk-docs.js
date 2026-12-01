#!/usr/bin/env node

/**
 * Writes what the SDK pages say that changes without anyone editing them: the versions of the packages, the install commands, the
 * first calls, how a call is named in each language and the list of API classes. It also writes the table of what each kind of key can
 * call, for the API keys page.
 *
 * Where it reads from:
 *   the package registries      (npm, PyPI, Go modules, Maven Central, NuGet, RubyGems, Packagist, GitHub): needs the network
 *   openapi/overlays/code-samples.overlay.json  the samples the API reference shows
 *   openapi/sdk-signatures.json                 how each SDK names a call
 *   openapi/widgetic-api-public.json            the operations, and which key they need
 *
 * Where it writes: openapi/sdk-registry.json (what the registries said), snippets/sdk-*.mdx (imported by docs/sdks/*.mdx),
 * snippets/key-access.mdx (imported by docs/api-keys.mdx) and, in docs.json, the variable of every package release
 * (`typescriptSdkVersion`, `cliVersion`, ...), which a page written by hand uses as `{{cliVersion}}`.
 *
 * Usage:
 *   npm run sync-sdk-docs                 read the registries, then write the snapshot, the snippets and the variables
 *   npm run sync-sdk-docs -- --offline    write the snippets and the variables from the snapshot already in the repository (no network)
 *
 * `npm run sync-openapi` runs the offline form after it writes the code samples, so a new description updates the snippets too.
 */

const { createNetworkIo } = require('./lib/sdkDocs/registries');
const { syncSdkDocs } = require('./lib/sdkDocs/sync');

async function run() {
  const offline = process.argv.slice(2).includes('--offline');
  await syncSdkDocs({ offline, io: offline ? undefined : createNetworkIo(), log: (message) => console.log(message) });
}

run().catch((error) => {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
});
