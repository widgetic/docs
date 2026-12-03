'use strict';

/**
 * Tests for the judgement of a type check against the package that is published (`judgeErrorsAgainstPublishedPackage`): the operations the
 * SDK built from the gateway has and the package on npm has not yet are expected to fail, anything else is a problem, and an entry that
 * is out of date is a problem too.
 *
 * Run with: node --test scripts/__tests__/codeSamplesPublishedPackage.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { CODE_SAMPLES_OVERLAY_PATH, CONFIG_PATH, SPEC_PATH } = require('../lib/codeSamples/codeSamplesOverlay');
const { collectTypeScriptSamples, groupCompilerErrors, judgeErrorsAgainstPublishedPackage } = require('../lib/codeSamples/typeCheck');
const { collectPageTypeScriptSnippets } = require('../lib/sdkDocs/pageSnippets');

/** What `tsc` printed for a sample that calls something the package does not have (taken from the real run against SDK 3.0.0). */
const MISSING_CALL_OUTPUT = "samples/clearPublicCompositionEntries.ts(5,15): error TS2551: Property 'clearPublicCompositionEntries' does not exist on type 'PublicEmbedApi'. Did you mean 'createPublicCompositionEntry'?";

const NOT_PUBLISHED_YET = { clearPublicCompositionEntries: 'the build has it, the package on npm does not' };
const SAMPLE_NAMES = ['clearPublicCompositionEntries', 'createWidget', 'getWidgets'];

test('a listed operation that fails because the call is missing is expected, and the check has nothing to complain about', () => {
  const errorsByOperation = groupCompilerErrors(MISSING_CALL_OUTPUT);
  const verdict = judgeErrorsAgainstPublishedPackage({ errorsByOperation, notPublishedYet: NOT_PUBLISHED_YET, sampleNames: SAMPLE_NAMES });
  assert.deepEqual(verdict.expected, ['clearPublicCompositionEntries']);
  assert.equal(verdict.unexpected.size, 0);
  assert.deepEqual(verdict.stale, []);
});

test('an error in a sample that is not listed is a problem, whatever else is listed', () => {
  const errorsByOperation = groupCompilerErrors(`${MISSING_CALL_OUTPUT}\nsamples/createWidget.ts(7,3): error TS2322: Type 'string' is not assignable to type 'Date'.`);
  const verdict = judgeErrorsAgainstPublishedPackage({ errorsByOperation, notPublishedYet: NOT_PUBLISHED_YET, sampleNames: SAMPLE_NAMES });
  assert.deepEqual([...verdict.unexpected.keys()], ['createWidget']);
  assert.deepEqual(verdict.expected, ['clearPublicCompositionEntries']);
});

test('a listed operation excuses a missing call and nothing else: a wrong value in the same sample is still a problem', () => {
  const errorsByOperation = groupCompilerErrors(`${MISSING_CALL_OUTPUT}\nsamples/clearPublicCompositionEntries.ts(6,9): error TS2322: Type 'string' is not assignable to type 'number'.`);
  const verdict = judgeErrorsAgainstPublishedPackage({ errorsByOperation, notPublishedYet: NOT_PUBLISHED_YET, sampleNames: SAMPLE_NAMES });
  assert.deepEqual([...verdict.unexpected.keys()], ['clearPublicCompositionEntries']);
  assert.equal(verdict.unexpected.get('clearPublicCompositionEntries').length, 1, 'only the error of the other kind is kept');
  assert.match(verdict.unexpected.get('clearPublicCompositionEntries')[0], /^line 6: TS2322 /);
  assert.deepEqual(verdict.expected, [], 'a sample with a real error is not "expected"');
});

test('the property of a missing call is told from every message the compiler gives for it (TS2339 and TS2551)', () => {
  const output = [
    "samples/clearPublicCompositionEntries.ts(5,15): error TS2339: Property 'clearPublicCompositionEntries' does not exist on type 'PublicEmbedApi'.",
    "samples/getWidgets.ts(5,15): error TS2551: Property 'listAll' does not exist on type 'WidgetsApi'. Did you mean 'listWidgets'?",
  ].join('\n');
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(output),
    notPublishedYet: { clearPublicCompositionEntries: 'a reason', getWidgets: 'another reason' },
    sampleNames: SAMPLE_NAMES,
  });
  assert.deepEqual(verdict.expected.sort(), ['clearPublicCompositionEntries', 'getWidgets']);
  assert.equal(verdict.unexpected.size, 0);
});

test('a class of calls that the package lacks is a missing call too: a new release adds a group such as ABTestingApi', () => {
  const output = [
    "samples/listWorkspaceABTests.ts(1,10): error TS2305: Module '\"@widgetic/api-sdk-ts\"' has no exported member 'ABTestingApi'.",
    "samples/getTranslation.ts(1,10): error TS2305: Module '\"@widgetic/api-sdk-ts\"' has no exported member 'TranslationsApi'.",
  ].join('\n');
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(output),
    notPublishedYet: { listWorkspaceABTests: 'a reason', getTranslation: 'another reason' },
    sampleNames: ['listWorkspaceABTests', 'getTranslation', 'createWidget'],
  });
  assert.deepEqual(verdict.expected.sort(), ['getTranslation', 'listWorkspaceABTests']);
  assert.equal(verdict.unexpected.size, 0);
});

test('a missing export is excused only when it is a class of calls of the SDK: another module or another name is still a problem', () => {
  const output = [
    "samples/listWorkspaceABTests.ts(1,10): error TS2305: Module '\"@widgetic/api-sdk-ts\"' has no exported member 'ABTestSettings'.",
    "samples/getTranslation.ts(1,10): error TS2305: Module '\"somewhere-else\"' has no exported member 'TranslationsApi'.",
  ].join('\n');
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(output),
    notPublishedYet: { listWorkspaceABTests: 'a reason', getTranslation: 'another reason' },
    sampleNames: ['listWorkspaceABTests', 'getTranslation', 'createWidget'],
  });
  assert.deepEqual([...verdict.unexpected.keys()].sort(), ['getTranslation', 'listWorkspaceABTests']);
  assert.deepEqual(verdict.expected, []);
});

test('a parameter that the package lacks is a missing call too, with the compiler\'s suggestion or without it (TS2561 and TS2353)', () => {
  const output = [
    "samples/listWorkspaceWorkflows.ts(8,3): error TS2561: Object literal may only specify known properties, but 'managedUserId' does not exist in type 'ListWorkspaceWorkflowsRequest'. Did you mean to write 'xManagedUserId'?",
    "samples/getWidgets.ts(6,3): error TS2353: Object literal may only specify known properties, and 'managedUserExternalId' does not exist in type 'GetWidgetsRequest'.",
  ].join('\n');
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(output),
    notPublishedYet: { listWorkspaceWorkflows: 'a reason', getWidgets: 'another reason' },
    sampleNames: ['listWorkspaceWorkflows', 'getWidgets', 'createWidget'],
  });
  assert.deepEqual(verdict.expected.sort(), ['getWidgets', 'listWorkspaceWorkflows']);
  assert.equal(verdict.unexpected.size, 0);
});

test('an unknown field in a value that is no request of a call is still a problem, listed or not', () => {
  const output = "samples/createWidget.ts(7,5): error TS2353: Object literal may only specify known properties, and 'colour' does not exist in type 'NewWidget'.";
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(output),
    notPublishedYet: { createWidget: 'a reason' },
    sampleNames: ['createWidget'],
  });
  assert.deepEqual([...verdict.unexpected.keys()], ['createWidget']);
  assert.deepEqual(verdict.expected, []);
});

test('a listed operation whose sample type-checks is out of date: the package has the call now', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({ errorsByOperation: new Map(), notPublishedYet: NOT_PUBLISHED_YET, sampleNames: SAMPLE_NAMES });
  assert.deepEqual(verdict.stale, [{ operationId: 'clearPublicCompositionEntries', why: 'type-checks against the published package now' }]);
  assert.deepEqual(verdict.expected, []);
  assert.equal(verdict.unexpected.size, 0);
});

test('a listed operation that has no TypeScript sample any more is out of date too, whether or not anything fails', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: new Map(),
    notPublishedYet: { removedFromTheApi: 'it was in the build once' },
    sampleNames: SAMPLE_NAMES,
  });
  assert.deepEqual(verdict.stale, [{ operationId: 'removedFromTheApi', why: 'has no TypeScript sample in the API reference or on a page any more' }]);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// An entry that names a page: the snippets of a page are named by their number on the page, which moves when the page is edited
// ---------------------------------------------------------------------------------------------------------------------------------

const PAGE = 'docs/partners/managed-users.mdx';
const PAGE_SAMPLE_NAMES = ['page-docs-partners-managed-users-1', 'page-docs-partners-managed-users-2', 'createWidget'];
const pageOfSample = (sampleName) => (sampleName.startsWith('page-docs-partners-managed-users-') ? PAGE : sampleName);
const MISSING_FIELD_OUTPUT = "samples/page-docs-partners-managed-users-1.ts(19,24): error TS2339: Property 'thumbnailUrl' does not exist on type 'Widget'.";

test('an entry that names a page excuses a field the package lacks in any snippet of that page', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(MISSING_FIELD_OUTPUT),
    notPublishedYet: { [PAGE]: 'the build has the field, the package on npm does not' },
    sampleNames: PAGE_SAMPLE_NAMES,
    excuseKeyOf: pageOfSample,
  });
  assert.deepEqual(verdict.expected, [PAGE], 'the reader is told about the page, once');
  assert.equal(verdict.unexpected.size, 0);
  assert.deepEqual(verdict.stale, []);
});

test('an entry that names a page excuses a missing field and nothing else: a wrong value in a snippet of the page is still a problem', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(`${MISSING_FIELD_OUTPUT}\nsamples/page-docs-partners-managed-users-2.ts(3,9): error TS2304: Cannot find name 'yourUserId'.`),
    notPublishedYet: { [PAGE]: 'the build has the field, the package on npm does not' },
    sampleNames: PAGE_SAMPLE_NAMES,
    excuseKeyOf: pageOfSample,
  });
  assert.deepEqual([...verdict.unexpected.keys()], ['page-docs-partners-managed-users-2']);
  assert.match(verdict.unexpected.get('page-docs-partners-managed-users-2')[0], /TS2304 Cannot find name/);
  assert.deepEqual(verdict.expected, [PAGE]);
});

test('an error on a page that is not listed is a problem, even when another page is', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors(MISSING_FIELD_OUTPUT),
    notPublishedYet: { 'docs/api/widgets.mdx': 'the build has the field, the package on npm does not' },
    sampleNames: [...PAGE_SAMPLE_NAMES, 'page-docs-api-widgets-1'],
    excuseKeyOf: (sampleName) => (sampleName === 'page-docs-api-widgets-1' ? 'docs/api/widgets.mdx' : pageOfSample(sampleName)),
  });
  assert.deepEqual([...verdict.unexpected.keys()], ['page-docs-partners-managed-users-1']);
  assert.deepEqual(verdict.stale, [{ operationId: 'docs/api/widgets.mdx', why: 'type-checks against the published package now' }]);
});

test('an entry that names a page whose snippets type-check is out of date, and so is one for a page with no checked snippet', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: new Map(),
    notPublishedYet: { [PAGE]: 'a reason', 'docs/gone.mdx': 'another reason' },
    sampleNames: PAGE_SAMPLE_NAMES,
    excuseKeyOf: pageOfSample,
  });
  assert.deepEqual(verdict.stale, [
    { operationId: PAGE, why: 'type-checks against the published package now' },
    { operationId: 'docs/gone.mdx', why: 'has no TypeScript sample in the API reference or on a page any more' },
  ]);
});

test('nothing listed and nothing failing is a clean check; nothing listed and something failing is all a problem', () => {
  const clean = judgeErrorsAgainstPublishedPackage({ errorsByOperation: new Map(), notPublishedYet: {}, sampleNames: SAMPLE_NAMES });
  assert.deepEqual({ unexpected: clean.unexpected.size, expected: clean.expected, stale: clean.stale }, { unexpected: 0, expected: [], stale: [] });

  const failing = judgeErrorsAgainstPublishedPackage({ errorsByOperation: groupCompilerErrors(MISSING_CALL_OUTPUT), notPublishedYet: {}, sampleNames: SAMPLE_NAMES });
  assert.deepEqual([...failing.unexpected.keys()], ['clearPublicCompositionEntries']);
  assert.deepEqual(failing.expected, []);
});

test('a name such as "constructor" in the list is not mistaken for something the object already has', () => {
  const verdict = judgeErrorsAgainstPublishedPackage({
    errorsByOperation: groupCompilerErrors("samples/constructor.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'."),
    notPublishedYet: {},
    sampleNames: ['constructor'],
  });
  assert.deepEqual([...verdict.unexpected.keys()], ['constructor']);
});

test('the real configuration: every operation or page it lists has a TypeScript sample today, and says why it is not published', () => {
  const configuration = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const specification = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const overlay = JSON.parse(fs.readFileSync(CODE_SAMPLES_OVERLAY_PATH, 'utf8'));
  const { samples, problems } = collectTypeScriptSamples(specification, overlay);
  assert.deepEqual(problems, []);
  const { origins } = collectPageTypeScriptSnippets();

  // The list may be empty: once the SDK is released, the entry goes. An entry is an operation of the API reference, or the path of a page
  // that has a snippet which is checked.
  const sampleNames = new Set(samples.map((sample) => sample.operationId));
  const pagesWithSnippets = new Set([...origins.values()].map((origin) => origin.replace(/ line \d+$/, '')));
  const listed = Object.entries(configuration.notPublishedYet || {});
  for (const [entry, reason] of listed) {
    assert.ok(sampleNames.has(entry) || pagesWithSnippets.has(entry), `${entry} is listed as not published yet, and is neither an operation with a TypeScript sample nor a page with a checked snippet`);
    assert.ok(typeof reason === 'string' && reason.length > 20, `${entry} needs a reason that says what is missing and when it arrives`);
  }
});
