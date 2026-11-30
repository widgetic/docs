#!/usr/bin/env node

/**
 * Fail if docs-site OpenAPI differs from generated public spec.
 *
 * This is meant to run in CI to prevent docs drift.
 *
 * Source of truth:
 *   Services/api-gateway-service/client-sdk/openapi-spec-public.json
 *
 * Docs copy:
 *   Frontend/docs-site/openapi/widgetic-api-public.json
 *
 * The overlay the API reference applies to the copy (openapi/overlays/widgetic.overlay.json) is checked too: it has to be the one
 * the copy and scripts/openapi-overlay.config.json produce, so a new endpoint cannot reach the docs without a title. So is the one that
 * holds the code samples (openapi/overlays/code-samples.overlay.json): it has to be the one the copy, the SDKs and the CLI reference produce.
 */

const fs = require('fs');
const path = require('path');
const { HOW_TO_WRITE_FOR_PRODUCTION, checkProductionServer } = require('./lib/openApiServerAddress');
const { normalizeSpecForDrift } = require('./lib/openApiDrift');
const { HOW_TO_REBUILD_OVERLAY, checkOverlayFile } = require('./lib/openApiOverlayFiles');
const { HOW_TO_REGENERATE_CODE_SAMPLES, checkCodeSamplesFile } = require('./lib/codeSamples/codeSamplesOverlay');
const { GATEWAY_ROOT } = require('./lib/gatewayLocation');

const localSourcePath = path.join(GATEWAY_ROOT, 'client-sdk/openapi-spec-public.json');

const targetPath = path.resolve(
  __dirname,
  '../openapi/widgetic-api-public.json'
);

function readFileOrThrow(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

async function readSourceOrThrow() {
  const remoteUrl = process.env.OPENAPI_SOURCE_URL;

  if (remoteUrl) {
    if (typeof fetch !== 'function') {
      throw new Error('Global fetch is not available in this Node runtime. Use Node 18+ or remove OPENAPI_SOURCE_URL.');
    }

    const response = await fetch(remoteUrl, { method: 'GET' });
    if (!response.ok) {
      throw new Error(`Failed to fetch OpenAPI spec: HTTP ${response.status}`);
    }

    return await response.text();
  }

  return readFileOrThrow(localSourcePath);
}

// What the docs decide on their own (code samples, the description of a server) is not drift: see scripts/lib/openApiDrift.js.
// Without it, the check failed on every copy that had samples, and on every description generated on a development machine.
function normalizeJson(text) {
  // Normalize formatting only, and leave out what the docs decide themselves; preserves content semantics
  return normalizeSpecForDrift(text);
}

async function main() {
  const sourceRaw = await readSourceOrThrow();
  const targetRaw = readFileOrThrow(targetPath);

  // A description written for another machine (API_URL=http://localhost:3000 in a laptop's .env) is not one the docs can be
  // synced to, so "out of sync" would send the reader to a sync that refuses it: say what is wrong with the source first.
  const addressProblems = checkProductionServer(JSON.parse(sourceRaw));
  if (addressProblems.length > 0) {
    console.error('OpenAPI drift cannot be judged: the generated public spec is not written for production.');
    for (const problem of addressProblems) console.error(`  - ${problem}`);
    console.error('');
    for (const line of HOW_TO_WRITE_FOR_PRODUCTION) console.error(line);
    process.exit(1);
  }

  const source = normalizeJson(sourceRaw);
  const target = normalizeJson(targetRaw);

  if (source !== target) {
    console.error('OpenAPI drift detected: docs-site spec is out of sync.');
    console.error('');
    console.error('Fix by running:');
    console.error('  cd Frontend/docs-site');
    console.error('  npm run sync-openapi');
    process.exit(1);
  }

  console.log('OpenAPI spec is in sync.');

  // The overlay is built from the docs copy, so it is judged after the copy is known to match the gateway.
  const overlayProblems = checkOverlayFile();
  if (overlayProblems.length > 0) {
    console.error('The overlay of the API reference is not current:');
    for (const problem of overlayProblems) console.error(`  - ${problem}`);
    console.error('');
    for (const line of HOW_TO_REBUILD_OVERLAY) console.error(line);
    process.exit(1);
  }

  console.log('Overlay of the API reference is current.');

  // The samples are written from the docs copy, the SDK documents (or their snapshot) and the CLI reference
  const codeSamplesProblems = checkCodeSamplesFile();
  if (codeSamplesProblems.length > 0) {
    console.error('The code samples of the API reference are not current:');
    for (const problem of codeSamplesProblems) console.error(`  - ${problem}`);
    console.error('');
    for (const line of HOW_TO_REGENERATE_CODE_SAMPLES) console.error(line);
    process.exit(1);
  }

  console.log('Code samples of the API reference are current.');
}

try {
  main().catch((error) => {
    console.error('OpenAPI drift check failed:', error && error.message ? error.message : String(error));
    process.exit(1);
  });
} catch (error) {
  console.error('OpenAPI drift check failed:', error.message);
  process.exit(1);
}

