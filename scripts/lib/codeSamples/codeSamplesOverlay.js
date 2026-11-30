'use strict';

/**
 * The overlay that gives every endpoint of the API reference its code samples.
 *
 * It is built from three things that already exist: the OpenAPI description as the reference shows it (the call; see
 * `describeAsTheReferenceShowsIt`), the API documents of the SDKs (how each SDK names
 * the call) and the command reference of the CLI (the command that runs it). Nothing is typed by hand per endpoint, so a new endpoint gets
 * its samples when `npm run sync-openapi` runs, and one the SDKs cannot take is reported instead of shown wrong.
 *
 * `docs.json` lists the overlay after the one that titles the endpoints (`openApiOverlay.js`); both are applied by Mintlify, in that order.
 */

const fs = require('fs');
const path = require('path');

const { OVERLAY_SPECIFICATION_VERSION, applyOverlay, buildOverlay, getOperationTarget, serializeOverlay } = require('../openApiOverlay');
const { listSpecOperations } = require('../navigationCoverage');
const { buildCallModels } = require('./callModel');
const { readCliCommands } = require('./cliCommands');
const { SAMPLE_LANGUAGES, renderSamplesForCall } = require('./renderers');
const { checkSdkSignatureSnapshot, loadSdkSignatures } = require('./sdkSignatures');

const DOCS_ROOT = path.resolve(__dirname, '../../..');
const SPEC_PATH = path.join(DOCS_ROOT, 'openapi/widgetic-api-public.json');
const CONFIG_PATH = path.join(DOCS_ROOT, 'scripts/code-samples.config.json');
/** The config of the overlay that titles the endpoints and leaves out the fields only Widgetic's own apps read (`openApiOverlay.js`). */
const REFERENCE_OVERLAY_CONFIG_PATH = path.join(DOCS_ROOT, 'scripts/openapi-overlay.config.json');
/** The overlay as `docs.json` writes its path. */
const CODE_SAMPLES_OVERLAY_DOCS_PATH = 'openapi/overlays/code-samples.overlay.json';
const CODE_SAMPLES_OVERLAY_PATH = path.join(DOCS_ROOT, CODE_SAMPLES_OVERLAY_DOCS_PATH);

/** The keys the gateway has used for hand-written samples: they are replaced by the generated ones, so no endpoint shows both. */
const HAND_WRITTEN_SAMPLE_KEYS = ['x-code-samples', 'x-codeSamples'];

const HOW_TO_REGENERATE_CODE_SAMPLES = ['Regenerate the samples, then run this again:', '  cd Frontend/docs-site', '  npm run generate-code-samples'];

/** What a sample must never contain: a placeholder where the key goes. The key is read from the environment in every sample. */
const FORBIDDEN_SAMPLE_TEXT = [/YOUR_API_KEY/i, /YOUR_ACCESS_TOKEN/i, /YOUR_BEARER_TOKEN/i, /<token>/i];

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${path.relative(DOCS_ROOT, filePath)}: ${error.message}`);
  }
}

/**
 * Builds the overlay and the report of what it holds.
 *
 * @param {{ spec: object, signatureLanguages: object, cliCommands: Map<string, object>, config?: object }} input what the samples are written from
 * @returns {{ overlay: object, report: { operationCount: number, sampleCounts: Record<string, number>, gaps: Array<{ operationId: string, languageId: string, reason: string }> } }}
 */
function buildCodeSamplesOverlay({ spec, signatureLanguages, cliCommands, config = {} }) {
  const models = buildCallModels(spec, { bodyExamples: config.bodyExamples || {} });
  const removeActions = [];
  const updateActions = [];
  const sampleCounts = Object.fromEntries(SAMPLE_LANGUAGES.map((language) => [language.label, 0]));
  const gaps = [];

  for (const model of models) {
    const operationNode = spec.paths[model.pathTemplate][model.method.toLowerCase()];
    const target = getOperationTarget(model.pathTemplate, model.method);

    // The samples the gateway wrote by hand give way to the generated ones
    for (const sampleKey of HAND_WRITTEN_SAMPLE_KEYS) {
      if (operationNode[sampleKey] !== undefined) {
        removeActions.push({ target: `${target}['${sampleKey}']`, description: `${model.operationId}: replace the samples written by hand`, remove: true });
      }
    }

    const { samples, skipped } = renderSamplesForCall(model, { signatureLanguages, cliCommands });
    for (const sample of samples) sampleCounts[sample.label] += 1;
    for (const { languageId, reason } of skipped) gaps.push({ operationId: model.operationId, languageId, reason });

    updateActions.push({ target, description: model.operationId, update: { 'x-codeSamples': samples } });
  }

  const overlay = {
    overlay: OVERLAY_SPECIFICATION_VERSION,
    info: { title: 'Widgetic API code samples overlay', version: '1.0.0' },
    'x-generatedBy': 'scripts/generate-code-samples.js, from the OpenAPI description, the API documents of the SDKs and the CLI command reference. Do not edit by hand.',
    actions: [...removeActions, ...updateActions],
  };
  return { overlay, report: { operationCount: models.length, sampleCounts, gaps } };
}

/**
 * What is wrong with the samples, as sentences; empty when every endpoint has the samples the config promises.
 *
 * A language missing for an endpoint is a problem unless the config lists that gap with its reason (a file sent as the body is the
 * one case today). A gap the config lists that no longer exists is a problem too, so the list does not outlive its reason.
 *
 * @param {{ spec: object, overlay: object, report: object, config: object }} input
 * @returns {string[]}
 */
function findCodeSamplesProblems({ spec, overlay, report, config }) {
  const problems = [];
  const knownGaps = config && config.knownGaps ? config.knownGaps : {};
  const languageIdByLabel = Object.fromEntries(SAMPLE_LANGUAGES.map((language) => [language.label, language.id]));
  const operations = listSpecOperations(spec).filter((operation) => !operation.isExcluded);

  // 1. The gaps: only the ones the config lists, and every one it lists still there
  const seenGapKeys = new Set();
  for (const gap of report.gaps) {
    const knownGap = knownGaps[gap.operationId];
    const isKnown = knownGap && Array.isArray(knownGap.languages) && knownGap.languages.includes(gap.languageId);
    seenGapKeys.add(`${gap.operationId}:${gap.languageId}`);
    if (!isKnown) problems.push(`${gap.operationId} has no ${gap.languageId} sample: ${gap.reason}. Fix the cause, or list the gap in scripts/code-samples.config.json with its reason.`);
  }
  for (const [operationId, knownGap] of Object.entries(knownGaps)) {
    for (const languageId of knownGap.languages || []) {
      if (!seenGapKeys.has(`${operationId}:${languageId}`)) problems.push(`scripts/code-samples.config.json lists a ${languageId} gap for ${operationId} that no longer exists: remove it.`);
    }
  }

  // 1b. The bodies the config gives are for endpoints that exist and take JSON
  const operationsById = new Map(operations.map((operation) => [operation.operationId, operation]));
  for (const operationId of Object.keys((config && config.bodyExamples) || {})) {
    const operation = operationsById.get(operationId);
    const requestBody = operation ? spec.paths[operation.path][operation.method.toLowerCase()].requestBody : undefined;
    const hasJsonBody = Boolean(requestBody && requestBody.content && requestBody.content['application/json']);
    if (!hasJsonBody) problems.push(`scripts/code-samples.config.json gives a body for ${operationId}, which has no endpoint with a JSON body: remove it.`);
  }

  // 2. Applied to the description, every endpoint has its samples, cURL first, and none of the hand-written ones is left
  const { result: appliedSpec, problems: applyProblems } = applyOverlay(spec, overlay);
  if (applyProblems.length > 0) return [...problems, ...applyProblems];

  for (const operation of operations) {
    const operationNode = appliedSpec.paths[operation.path][operation.method.toLowerCase()];
    const samples = operationNode['x-codeSamples'];
    if (!Array.isArray(samples) || samples.length === 0) {
      problems.push(`${operation.key} (${operation.operationId}) has no code samples.`);
      continue;
    }
    if (samples[0].label !== 'cURL') problems.push(`${operation.operationId}: the first sample is ${samples[0].label}, it has to be cURL.`);
    if (operationNode['x-code-samples'] !== undefined) problems.push(`${operation.operationId} still has the samples the gateway wrote by hand (x-code-samples).`);

    for (const sample of samples) {
      if (!languageIdByLabel[sample.label]) problems.push(`${operation.operationId} has a sample labelled ${sample.label}, which is not one of the languages.`);
      if (typeof sample.source !== 'string' || sample.source.trim() === '') problems.push(`${operation.operationId}: the ${sample.label} sample is empty.`);
      for (const forbidden of FORBIDDEN_SAMPLE_TEXT) {
        if (forbidden.test(sample.source)) problems.push(`${operation.operationId}: the ${sample.label} sample has a placeholder for the key (${forbidden}); the key is read from WIDGETIC_API_KEY.`);
      }
    }
  }

  return problems;
}

/**
 * The description as the reference shows it: the gateway's, with the overlay of the reference applied (`docs.json` applies that overlay
 * first, and this one after it).
 *
 * The samples are written for THIS description, not for the gateway's own. A field the reference leaves out (the creator that a new
 * composition ignores, say) would otherwise be in the body of a sample, and a developer who copies the sample would send it.
 *
 * @param {object} publishedSpec the gateway's description, as `npm run sync-openapi` copied it
 * @param {string} referenceConfigPath the config of the overlay of the reference
 * @returns {object} the description with that overlay applied
 */
function describeAsTheReferenceShowsIt(publishedSpec, referenceConfigPath) {
  let referenceOverlay;
  try {
    referenceOverlay = buildOverlay({ spec: publishedSpec, config: readJsonFile(referenceConfigPath) });
  } catch (error) {
    throw new Error(`The overlay of the reference could not be built, so the samples cannot be written for it: ${error.message}\n  Fix scripts/openapi-overlay.config.json (npm run build-openapi-overlay says what).`);
  }
  const { result, problems } = applyOverlay(publishedSpec, referenceOverlay);
  if (problems.length > 0) {
    throw new Error(`The overlay of the reference does not apply, so the samples cannot be written for it:\n  - ${problems.join('\n  - ')}\n  Fix scripts/openapi-overlay.config.json (npm run build-openapi-overlay says what).`);
  }
  return result;
}

/**
 * The overlay the description, the SDK documents and the CLI reference produce: its text, what is wrong with it, and the report.
 *
 * @param {{ specPath?: string, configPath?: string, referenceConfigPath?: string }} [options]
 */
function generateCodeSamples({ specPath = SPEC_PATH, configPath = CONFIG_PATH, referenceConfigPath = REFERENCE_OVERLAY_CONFIG_PATH } = {}) {
  const spec = describeAsTheReferenceShowsIt(readJsonFile(specPath), referenceConfigPath);
  const config = readJsonFile(configPath);
  const { languages: signatureLanguages, source: signatureSource, problems: signatureProblems } = loadSdkSignatures();
  const cliCommands = readCliCommands();

  const { overlay, report } = buildCodeSamplesOverlay({ spec, signatureLanguages, cliCommands, config });
  const problems = [...signatureProblems, ...findCodeSamplesProblems({ spec, overlay, report, config })];
  return { text: serializeOverlay(overlay), problems, report, signatureSource };
}

/** Writes the overlay file. Returns whether it changed. */
function writeCodeSamplesFile(options = {}) {
  const { text, problems, report, signatureSource } = generateCodeSamples(options);
  if (problems.length > 0) throw new Error(`The code samples are not complete:\n  - ${problems.join('\n  - ')}`);
  const previousText = fs.existsSync(CODE_SAMPLES_OVERLAY_PATH) ? fs.readFileSync(CODE_SAMPLES_OVERLAY_PATH, 'utf8') : null;
  fs.mkdirSync(path.dirname(CODE_SAMPLES_OVERLAY_PATH), { recursive: true });
  if (previousText === text) return { changed: false, report, signatureSource };
  fs.writeFileSync(CODE_SAMPLES_OVERLAY_PATH, text);
  return { changed: true, report, signatureSource };
}

/** What is wrong with the overlay file on disk, as sentences; empty when it is exactly what would be generated. */
function checkCodeSamplesFile(options = {}) {
  // The samples are written from the snapshot of the SDK signatures when the gateway is not there, so the snapshot has to be current
  const snapshotProblems = checkSdkSignatureSnapshot();
  if (snapshotProblems.length > 0) return snapshotProblems;

  let generated;
  try {
    generated = generateCodeSamples(options);
  } catch (error) {
    return [error.message];
  }
  if (generated.problems.length > 0) return generated.problems;
  if (!fs.existsSync(CODE_SAMPLES_OVERLAY_PATH)) return [`${CODE_SAMPLES_OVERLAY_DOCS_PATH} does not exist.`];
  if (fs.readFileSync(CODE_SAMPLES_OVERLAY_PATH, 'utf8') !== generated.text) {
    return [`${CODE_SAMPLES_OVERLAY_DOCS_PATH} is out of date: it is not what the description, the SDK documents and the CLI reference produce.`];
  }
  return [];
}

module.exports = {
  CODE_SAMPLES_OVERLAY_DOCS_PATH,
  CODE_SAMPLES_OVERLAY_PATH,
  CONFIG_PATH,
  HOW_TO_REGENERATE_CODE_SAMPLES,
  SPEC_PATH,
  buildCodeSamplesOverlay,
  checkCodeSamplesFile,
  findCodeSamplesProblems,
  generateCodeSamples,
  writeCodeSamplesFile,
};
