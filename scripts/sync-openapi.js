#!/usr/bin/env node

/**
 * Sync OpenAPI spec from api-gateway-service to docs-site
 * 
 * This script copies the generated public OpenAPI spec from the API gateway
 * to the docs site, ensuring documentation stays in sync with the actual API.
 * 
 * Usage:
 *   npm run sync-openapi
 *   node scripts/sync-openapi.js
 */

const fs = require('fs');
const path = require('path');
const { GATEWAY_ROOT } = require('./lib/gatewayLocation');
const { HOW_TO_WRITE_FOR_PRODUCTION, checkProductionServer } = require('./lib/openApiServerAddress');
const { writeOverlayFile } = require('./lib/openApiOverlayFiles');
const { HOW_TO_REGENERATE_CODE_SAMPLES, writeCodeSamplesFile } = require('./lib/codeSamples/codeSamplesOverlay');
const { writeSdkSignatureSnapshot } = require('./lib/codeSamples/sdkSignatures');
const { syncSdkDocs } = require('./lib/sdkDocs/sync');
const { syncWebhookDocs } = require('./lib/webhookDocs/sync');

// Paths
const LOCAL_SOURCE_PATH = path.join(GATEWAY_ROOT, 'client-sdk/openapi-spec-public.json');
const TARGET_PATH = path.resolve(
  __dirname,
  '../openapi/widgetic-api-public.json'
);

async function readSourceSpec() {
  const remoteUrl = process.env.OPENAPI_SOURCE_URL;

  // Preferred for CI in separate repos: fetch from deployed API or raw file URL.
  if (remoteUrl) {
    console.log('🌐 Fetching OpenAPI spec from:', remoteUrl);

    if (typeof fetch !== 'function') {
      throw new Error('Global fetch is not available in this Node runtime. Use Node 18+ or remove OPENAPI_SOURCE_URL.');
    }

    const response = await fetch(remoteUrl, { method: 'GET' });
    if (!response.ok) {
      throw new Error(`Failed to fetch OpenAPI spec: HTTP ${response.status}`);
    }

    return await response.text();
  }

  // Local dev / monorepo-style fallback.
  if (!fs.existsSync(LOCAL_SOURCE_PATH)) {
    console.error('❌ Source file not found:', LOCAL_SOURCE_PATH);
    console.error('\nMake sure to generate the public spec first:');
    console.error('  cd Services/api-gateway-service');
    console.error('  npm run generate-schema-docs');
    process.exit(1);
  }

  return fs.readFileSync(LOCAL_SOURCE_PATH, 'utf8');
}

/**
 * Rebuild the overlay of the API reference from the spec that was just copied (see scripts/lib/openApiOverlay.js).
 * A new endpoint needs a title in scripts/openapi-overlay.config.json, so a spec that brings one stops here with the line to add.
 */
function rebuildOverlay() {
  try {
    const { changed, actionCount } = writeOverlayFile();
    console.log(changed ? `✅ Overlay rebuilt (${actionCount} actions)` : `✅ Overlay is already current (${actionCount} actions)`);
  } catch (error) {
    console.error('❌', error && error.message ? error.message : String(error));
    console.error('');
    console.error('The spec was copied, but the overlay of the API reference could not be built from it.');
    console.error('Fix scripts/openapi-overlay.config.json, then run:');
    console.error('  npm run build-openapi-overlay');
    process.exit(1);
  }
}

/**
 * Rewrite the code samples of the API reference from the spec that was just copied, the API documents of the SDKs and the CLI command
 * reference (see scripts/lib/codeSamples/). The signatures of the SDKs are snapshotted first, so a docs-only checkout can write the
 * same samples. A call the SDKs cannot take stops here, with the reason, unless scripts/code-samples.config.json lists it as a gap.
 */
function regenerateCodeSamples() {
  try {
    const snapshot = writeSdkSignatureSnapshot();
    if (snapshot.status === 'gateway-missing') console.log('ℹ️  The gateway SDKs are not checked out: the samples are written from openapi/sdk-signatures.json');
    else console.log(snapshot.status === 'written' ? `✅ SDK signatures snapshot written (${snapshot.callCount} calls)` : '✅ SDK signatures snapshot is already current');
    if (snapshot.problems.length > 0) console.warn(`⚠️  ${snapshot.problems.length} SDK signatures could not be read:\n  - ${snapshot.problems.join('\n  - ')}`);

    const { changed, report } = writeCodeSamplesFile();
    console.log(changed ? `✅ Code samples rewritten (${report.operationCount} endpoints)` : `✅ Code samples are already current (${report.operationCount} endpoints)`);
  } catch (error) {
    console.error('❌', error && error.message ? error.message : String(error));
    console.error('');
    console.error('The spec was copied, but the code samples could not be written from it.');
    console.error('Fix the cause (or list the gap in scripts/code-samples.config.json), then run:');
    for (const line of HOW_TO_REGENERATE_CODE_SAMPLES) console.error(line);
    process.exit(1);
  }
}

/**
 * Rewrite the generated snippets of the SDK pages (snippets/sdk-*.mdx) from what the description and the code samples now say: the first
 * calls, how a call is named in each language, the list of classes. It is the offline form of `npm run sync-sdk-docs`, because a new
 * description changes none of the versions on the registries: those are read when someone runs `npm run sync-sdk-docs`.
 */
async function refreshSdkSnippets() {
  try {
    await syncSdkDocs({ offline: true, log: (message) => console.log(message) });
  } catch (error) {
    console.error('❌', error && error.message ? error.message : String(error));
    console.error('');
    console.error('The spec and the code samples were written, but the snippets of the SDK pages could not be built from them.');
    console.error('Fix the cause, then run:');
    console.error('  cd Frontend/docs-site');
    console.error('  npm run sync-sdk-docs -- --offline');
    process.exit(1);
  }
}

/**
 * Rewrite what the pages about webhooks are written from (openapi/webhook-events.json, the reference of the calls Widgetic makes, the event
 * pages and the snippets) from the gateway's events and numbers of delivery, which are code of the gateway and not part of the public
 * description. Only possible with the gateway checked out; a new event the configuration does not describe yet stops here with the line to add.
 */
async function refreshWebhookDocs() {
  if (!fs.existsSync(GATEWAY_ROOT)) {
    console.log('ℹ️  The gateway is not checked out: the pages about webhooks were not refreshed (npm run sync-webhook-docs does that, with the gateway next to this repository)');
    return;
  }
  try {
    await syncWebhookDocs({ gatewayRoot: GATEWAY_ROOT, log: (message) => console.log(message) });
  } catch (error) {
    console.error('❌', error && error.message ? error.message : String(error));
    console.error('');
    console.error('The spec, the code samples and the SDK snippets were written, but the pages about webhooks could not be built from the gateway.');
    console.error('Fix the cause (a new event is described in scripts/webhook-docs.config.json), then run:');
    console.error('  cd Frontend/docs-site');
    console.error('  npm run sync-webhook-docs');
    process.exit(1);
  }
}

async function syncOpenApiSpecAsync() {
  console.log('🔄 Syncing OpenAPI spec...\n');

  // Ensure target directory exists
  const targetDir = path.dirname(TARGET_PATH);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
    console.log('📁 Created directory:', targetDir);
  }

  const sourceSpec = await readSourceSpec();
  const spec = JSON.parse(sourceSpec);

  // The docs show the address the description names. A description written on a machine whose .env says
  // API_URL=http://localhost:3000 would put localhost into the API reference and into every code sample: refuse it.
  const addressProblems = checkProductionServer(spec);
  if (addressProblems.length > 0) {
    for (const problem of addressProblems) console.error('❌', problem);
    console.error('');
    for (const line of HOW_TO_WRITE_FOR_PRODUCTION) console.error(line);
    process.exit(1);
  }

  // Log spec info
  const pathCount = Object.keys(spec.paths || {}).length;
  const tagCount = (spec.tags || []).length;
  console.log(`📄 Source spec: ${pathCount} paths, ${tagCount} tags`);

  // Check if target exists and compare
  if (fs.existsSync(TARGET_PATH)) {
    const targetSpec = fs.readFileSync(TARGET_PATH, 'utf8');
    
    if (targetSpec === sourceSpec) {
      console.log('✅ Spec is already up to date');
      // The config may have changed since the overlay was built, so it is rebuilt either way.
      rebuildOverlay();
      // So may the SDKs and the CLI reference the samples are written from
      regenerateCodeSamples();
      await refreshSdkSnippets();
      await refreshWebhookDocs();
      return;
    }
    
    console.log('📝 Updating existing spec...');
  } else {
    console.log('📝 Creating new spec file...');
  }

  // Write target spec
  fs.writeFileSync(TARGET_PATH, sourceSpec);
  console.log('✅ Spec synced to:', TARGET_PATH);
  rebuildOverlay();
  regenerateCodeSamples();
  await refreshSdkSnippets();
  await refreshWebhookDocs();

  // Print summary of public endpoints
  console.log('\n📊 Public Endpoints Summary:');
  const endpoints = [];
  
  for (const [path, methods] of Object.entries(spec.paths || {})) {
    for (const [method, operation] of Object.entries(methods)) {
      if (method === 'parameters') continue;
      
      const accessLevel = operation['x-access-level'] || 'user';
      endpoints.push({
        method: method.toUpperCase(),
        path,
        accessLevel,
        operationId: operation.operationId || 'N/A'
      });
    }
  }

  // Group by access level
  const byAccessLevel = endpoints.reduce((acc, ep) => {
    acc[ep.accessLevel] = (acc[ep.accessLevel] || 0) + 1;
    return acc;
  }, {});

  for (const [level, count] of Object.entries(byAccessLevel)) {
    console.log(`   ${level}: ${count} endpoints`);
  }

  console.log('\n✨ Done!');
}

// Run
syncOpenApiSpecAsync().catch((error) => {
  console.error('❌ Error syncing spec:', error && error.message ? error.message : String(error));
  process.exit(1);
});
