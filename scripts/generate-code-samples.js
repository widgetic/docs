#!/usr/bin/env node

/**
 * Writes the code samples of the API reference: `openapi/overlays/code-samples.overlay.json`.
 *
 * Every endpoint gets a cURL sample, a sample for each SDK (TypeScript, Python, Go, Java, C#, Ruby, PHP) and, when the CLI has a command
 * for it, a CLI sample. They are written from the OpenAPI description, the API documents of the SDKs (so a sample uses the names the SDK
 * has) and the command reference of the CLI; none is typed by hand. See scripts/lib/codeSamples/.
 *
 * Usage:
 *   npm run generate-code-samples            write the overlay (and the snapshot of the SDK signatures, when the gateway is there)
 *   npm run generate-code-samples -- --check fail when the overlay on disk is not what would be written
 *
 * Without the gateway checked out (CI of the docs repository) the samples are written from `openapi/sdk-signatures.json`, which
 * `npm run sync-openapi` keeps up to date.
 */

const { CODE_SAMPLES_OVERLAY_DOCS_PATH, HOW_TO_REGENERATE_CODE_SAMPLES, checkCodeSamplesFile, writeCodeSamplesFile } = require('./lib/codeSamples/codeSamplesOverlay');
const { writeSdkSignatureSnapshot } = require('./lib/codeSamples/sdkSignatures');

/** The coverage as a few lines: how many endpoints have a sample in each language. */
function describeCoverage(report) {
  const lines = [`   ${report.operationCount} endpoints`];
  for (const [label, count] of Object.entries(report.sampleCounts)) {
    lines.push(`   ${label.padEnd(11)} ${count}`);
  }
  return lines.join('\n');
}

function runCheck() {
  const problems = checkCodeSamplesFile();
  if (problems.length > 0) {
    console.error(`❌ The code samples are not current:\n  - ${problems.join('\n  - ')}\n`);
    console.error(HOW_TO_REGENERATE_CODE_SAMPLES.join('\n'));
    process.exit(1);
  }
  console.log('✅ Code samples are current.');
}

function runWrite() {
  // The snapshot comes first, so the samples are written from the same signatures the snapshot keeps
  const snapshot = writeSdkSignatureSnapshot();
  if (snapshot.status === 'gateway-missing') {
    console.log('ℹ️  The gateway is not checked out: writing the samples from openapi/sdk-signatures.json.');
  } else {
    console.log(snapshot.status === 'written' ? `✅ openapi/sdk-signatures.json written (${snapshot.callCount} calls)` : '✅ openapi/sdk-signatures.json is already current');
    if (snapshot.problems.length > 0) console.warn(`⚠️  ${snapshot.problems.length} signatures could not be read:\n  - ${snapshot.problems.join('\n  - ')}`);
  }

  try {
    const { changed, report } = writeCodeSamplesFile();
    console.log(changed ? `✅ ${CODE_SAMPLES_OVERLAY_DOCS_PATH} written` : `✅ ${CODE_SAMPLES_OVERLAY_DOCS_PATH} is already current`);
    console.log(describeCoverage(report));
    if (report.gaps.length > 0) {
      console.log(`   left out, as scripts/code-samples.config.json lists: ${report.gaps.map((gap) => `${gap.operationId} (${gap.languageId})`).join(', ')}`);
    }
  } catch (error) {
    console.error(`❌ ${error && error.message ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv.includes('--check')) runCheck();
else runWrite();
