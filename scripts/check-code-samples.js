#!/usr/bin/env node

/**
 * Type-checks the TypeScript code of the docs against the TypeScript SDK: the code samples of the API reference, and every TypeScript
 * snippet on a page that imports `@widgetic/api-sdk-ts` (the SDK pages, the quickstart, the guides).
 *
 * The samples of the API reference are generated (`npm run generate-code-samples`) from the OpenAPI description and from the SDK itself,
 * so their names are right by construction; this check is for the rest: that a value fits the type the SDK declares, that a release of
 * the SDK has not moved something under the samples, and that a page does not tell readers to call something the SDK does not have.
 *
 * Usage:
 *   npm run check-code-samples                                      against the SDK on npm (`@widgetic/api-sdk-ts@latest`)
 *   npm run check-code-samples -- --package ./widgetic-api-sdk-ts-3.1.0.tgz
 *                                                                   against a package built from the gateway (`npm pack`), or any
 *                                                                   npm spec such as `@widgetic/api-sdk-ts@next`
 *
 * The SDK built from the gateway can be ahead of the package on npm. A sample for a call that only the build has fails against the package
 * until the next release, and so does a snippet on a page that reads a field only the build has; `scripts/code-samples.config.json` lists
 * such an operation (or such a page, by the path of its file) under `notPublishedYet`, with the reason, and this check expects it to fail
 * (and fails when it does not: the entry is out of date). A package built from the gateway has to pass all of them.
 *
 * The compiler and the SDK are installed in `node_modules/.cache/code-samples-check` (the network is needed the first time). The folder
 * remembers which version of the SDK it holds (`.installed-sdk-package`: `@widgetic/api-sdk-ts@latest => 3.2.1`), and every run asks the
 * registry which version the spec means today and installs again when it is another one: `latest` moves with every release, and a folder
 * made when it was 3.1.1 used to go on checking against 3.1.1. With no network the SDK that is installed is used, and the run says so.
 */

const fs = require('fs');
const path = require('path');

const { CODE_SAMPLES_OVERLAY_PATH, CONFIG_PATH, SPEC_PATH } = require('./lib/codeSamples/codeSamplesOverlay');
const { DEFAULT_SDK_PACKAGE, collectTypeScriptSamples, judgeErrorsAgainstPublishedPackage, typeCheckSamples } = require('./lib/codeSamples/typeCheck');
const { collectPageTypeScriptSnippets } = require('./lib/sdkDocs/pageSnippets');

const WORK_DIRECTORY = path.resolve(__dirname, '../node_modules/.cache/code-samples-check');

/** The value of `--package`, or the default. A path to a file is made absolute, so it holds after the install changes directory. */
function readSdkPackageArgument(argumentList) {
  const flagIndex = argumentList.indexOf('--package');
  if (flagIndex === -1) return DEFAULT_SDK_PACKAGE;
  const value = argumentList[flagIndex + 1];
  if (!value) throw new Error('--package needs a value: an npm spec, or the path of a .tgz built with `npm pack`.');
  return fs.existsSync(value) ? path.resolve(value) : value;
}

function run() {
  const sdkPackage = readSdkPackageArgument(process.argv.slice(2));
  const spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const overlay = JSON.parse(fs.readFileSync(CODE_SAMPLES_OVERLAY_PATH, 'utf8'));

  const { samples: referenceSamples, problems } = collectTypeScriptSamples(spec, overlay);
  if (problems.length > 0) {
    console.error(`❌ The code samples overlay does not apply to the description:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  const { samples: pageSamples, origins: pageOrigins } = collectPageTypeScriptSnippets();

  const { errorsByOperation, sdkVersion, checkedCount } = typeCheckSamples({
    samples: [...referenceSamples, ...pageSamples],
    workDirectory: WORK_DIRECTORY,
    sdkPackage,
    log: (message) => console.log(`ℹ️  ${message}`),
  });

  // What the configuration excuses holds for a package of the registry; a package built from the gateway has to pass all of it
  const configuration = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const isBuiltFromGateway = path.isAbsolute(sdkPackage) && fs.existsSync(sdkPackage);
  const notPublishedYet = isBuiltFromGateway ? {} : configuration.notPublishedYet || {};
  // An entry of `notPublishedYet` names an operation (its sample of the API reference) or a page (the path of its file): the number of
  // a snippet on a page moves whenever the page is edited, so a snippet belongs to the entry of its page
  const pageOfSnippet = (sampleName) => (pageOrigins.has(sampleName) ? pageOrigins.get(sampleName).replace(/ line \d+$/, '') : sampleName);
  const { unexpected, expected, stale } = judgeErrorsAgainstPublishedPackage({
    errorsByOperation,
    notPublishedYet,
    sampleNames: [...referenceSamples, ...pageSamples].map((sample) => sample.operationId),
    excuseKeyOf: pageOfSnippet,
  });

  if (unexpected.size > 0) {
    console.error(`❌ ${unexpected.size} of ${checkedCount} TypeScript samples do not type-check against @widgetic/api-sdk-ts ${sdkVersion}:\n`);
    for (const [sampleName, messages] of unexpected) {
      // A sample of the API reference is named after its endpoint; one from a page, after the page and the line it is on
      console.error(`  ${pageOrigins.has(sampleName) ? pageOrigins.get(sampleName) : sampleName}`);
      for (const message of messages.slice(0, 8)) console.error(`    ${message}`);
      if (messages.length > 8) console.error(`    ... and ${messages.length - 8} more`);
    }
  }
  if (stale.length > 0) {
    console.error(`❌ scripts/code-samples.config.json lists operations or pages as not published yet that are:\n`);
    for (const { operationId, why } of stale) console.error(`  ${operationId} ${why}: remove it from "notPublishedYet".`);
  }
  if (unexpected.size > 0 || stale.length > 0) process.exit(1);

  // Nothing is unexpected here, so every sample with an error is one the configuration excuses
  const referenceNames = new Set(referenceSamples.map((sample) => sample.operationId));
  const excusedReferenceCount = [...errorsByOperation.keys()].filter((sampleName) => referenceNames.has(sampleName)).length;
  const excusedPageCount = errorsByOperation.size - excusedReferenceCount;
  if (expected.length > 0) {
    console.log(`ℹ️  ${errorsByOperation.size} sample${errorsByOperation.size === 1 ? '' : 's'} (${excusedReferenceCount} of the API reference, ${excusedPageCount} on pages) call${errorsByOperation.size === 1 ? 's' : ''} something that @widgetic/api-sdk-ts ${sdkVersion} on npm does not have yet, as scripts/code-samples.config.json says: ${expected.join(', ')}.`);
    console.log('   Check them against the package built from the gateway: npm run check-code-samples -- --package <the .tgz from `npm pack`>');
  }
  console.log(`✅ ${referenceSamples.length - excusedReferenceCount} samples of the API reference and ${pageSamples.length - excusedPageCount} snippets on pages type-check against @widgetic/api-sdk-ts ${sdkVersion}.`);
}

try {
  run();
} catch (error) {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
