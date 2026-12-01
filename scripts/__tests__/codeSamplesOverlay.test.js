'use strict';

/**
 * Tests for the overlay of the code samples (`scripts/lib/codeSamples/codeSamplesOverlay.js`), the reading of the CLI command reference and
 * of the TypeScript type check, and an integration test on the real description: every endpoint has its samples, and the file in the
 * repository is what the generator would write today.
 *
 * Run with: node --test scripts/__tests__/codeSamplesOverlay.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyOverlay } = require('../lib/openApiOverlay');
const { listSpecOperations } = require('../lib/navigationCoverage');
const { CLI_COMMANDS_DIRECTORY, parseCliCommandPage, readCliCommands } = require('../lib/codeSamples/cliCommands');
const {
  CODE_SAMPLES_OVERLAY_PATH,
  CONFIG_PATH,
  SPEC_PATH,
  buildCodeSamplesOverlay,
  checkCodeSamplesFile,
  findCodeSamplesProblems,
} = require('../lib/codeSamples/codeSamplesOverlay');
const { collectTypeScriptSamples, groupCompilerErrors } = require('../lib/codeSamples/typeCheck');
const { SMALL_CLI_COMMANDS, SMALL_SIGNATURES, SMALL_SPEC } = require('./fixtures/codeSamplesFixtures');

/** The overlay, the report and a config that lists every gap of the small description, so that nothing is wrong to begin with. */
function buildSmallOverlay(specification = SMALL_SPEC) {
  const { overlay, report } = buildCodeSamplesOverlay({ spec: specification, signatureLanguages: SMALL_SIGNATURES, cliCommands: SMALL_CLI_COMMANDS });
  const knownGaps = {};
  for (const gap of report.gaps) {
    knownGaps[gap.operationId] = knownGaps[gap.operationId] || { languages: [], reason: 'the small description has no signature for it' };
    knownGaps[gap.operationId].languages.push(gap.languageId);
  }
  return { overlay, report, config: { knownGaps, bodyExamples: {} } };
}

const CLI_PAGE = `---
title: 'widgetic api widgets'
---

## \`widgetic api widgets create-widget\`

Create Widget

- Request: \`POST /widgets\`
- Operation: \`createWidget\` (\`widgetic api call createWidget\` runs it by that name)

| Flag | Takes | Required | What it does |
| --- | --- | --- | --- |
| \`--idempotency-key <text>\` | text |  | Names this one request. |
| \`--name <text>\` | text | yes | Name of the widget. |
| \`--is-public\` | switch |  | Whether the widget is public. |
| \`--data <json\\|@file\\|->\` | JSON, \`@path\` or \`-\` |  | The whole request document. |

## \`widgetic api widgets no-operation\`

A heading without an operation is not a command.
`;

test('the CLI reference: a command has its path, its operation and a flag a row, with what each takes and whether it is required', () => {
  const commands = parseCliCommandPage(CLI_PAGE);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].operationId, 'createWidget');
  assert.equal(commands[0].commandPath, 'widgetic api widgets create-widget');
  assert.deepEqual(
    commands[0].flags.map((flag) => [flag.flagName, flag.comparableName, flag.valueShape, flag.takes, flag.isRequired]),
    [
      ['--idempotency-key', 'idempotencykey', 'text', 'text', false],
      ['--name', 'name', 'text', 'text', true],
      ['--is-public', 'ispublic', null, 'switch', false],
      ['--data', 'data', 'json\\|@file\\|-', 'JSON, `@path` or `-`', false],
    ],
  );
});

test('the CLI reference: only the pages of the REST commands are read, by the operation they run', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-cli-docs-'));
  try {
    fs.writeFileSync(path.join(directory, 'api-widgets.mdx'), CLI_PAGE);
    fs.writeFileSync(path.join(directory, 'index.mdx'), '## `widgetic api not-read`\n- Operation: `notRead`\n');
    const commands = readCliCommands(directory);
    assert.deepEqual([...commands.keys()], ['createWidget']);
    assert.equal(commands.get('createWidget').commandPath, 'widgetic api widgets create-widget');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the CLI reference of the repository has a command for the calls that take a key', () => {
  const commands = readCliCommands(CLI_COMMANDS_DIRECTORY);
  assert.ok(commands.size >= 150, `${commands.size} commands`);
  assert.ok(commands.has('createWidget'));
  assert.ok(commands.get('createWidget').flags.some((flag) => flag.flagName === '--data'));
});

test('the overlay: one update a call that sets its samples, cURL first, and the hand-written samples removed first', () => {
  const specification = JSON.parse(JSON.stringify(SMALL_SPEC));
  specification.paths['/widgets'].get['x-code-samples'] = [{ lang: 'curl', source: 'curl by hand' }];

  const { overlay, report } = buildCodeSamplesOverlay({ spec: specification, signatureLanguages: SMALL_SIGNATURES, cliCommands: SMALL_CLI_COMMANDS });
  assert.equal(report.operationCount, 5);
  assert.equal(overlay.overlay, '1.0.0');

  const removals = overlay.actions.filter((action) => action.remove === true);
  assert.equal(removals.length, 1);
  assert.match(removals[0].target, /x-code-samples/);
  // The removals come before the updates, so that an update never meets what it replaces
  assert.equal(overlay.actions.indexOf(removals[0]), 0);

  const updates = overlay.actions.filter((action) => action.update);
  assert.equal(updates.length, 5);
  for (const update of updates) assert.equal(update.update['x-codeSamples'][0].label, 'cURL');

  assert.equal(report.sampleCounts.cURL, 5);
  assert.equal(report.sampleCounts.TypeScript, 5);
  assert.ok(report.gaps.some((gap) => gap.operationId === 'getWidgets' && gap.languageId === 'java'));
});

test('the overlay applied to the description gives each operation its samples, and none of the hand-written ones is left', () => {
  const specification = JSON.parse(JSON.stringify(SMALL_SPEC));
  specification.paths['/widgets'].get['x-code-samples'] = [{ lang: 'curl', source: 'curl by hand' }];
  const { overlay } = buildCodeSamplesOverlay({ spec: specification, signatureLanguages: SMALL_SIGNATURES, cliCommands: SMALL_CLI_COMMANDS });

  const { result, problems } = applyOverlay(specification, overlay);
  assert.deepEqual(problems, []);
  assert.equal(result.paths['/widgets'].get['x-code-samples'], undefined);
  assert.equal(result.paths['/widgets'].get['x-codeSamples'].length, 6);
  assert.equal(result.paths['/widgets'].post['x-codeSamples'].length, 9);
});

test('problems: none when every gap is one the config lists', () => {
  const { overlay, report, config } = buildSmallOverlay();
  assert.deepEqual(findCodeSamplesProblems({ spec: SMALL_SPEC, overlay, report, config }), []);
});

test('problems: a language missing for a call is a problem unless the config lists it, and a listed gap that is gone is a problem too', () => {
  const { overlay, report, config } = buildSmallOverlay();

  const withoutGaps = findCodeSamplesProblems({ spec: SMALL_SPEC, overlay, report, config: { knownGaps: {} } });
  assert.ok(withoutGaps.some((problem) => /^getWidgets has no java sample: the Java SDK documents do not describe this call/.test(problem)));

  const staleConfig = { ...config, knownGaps: { ...config.knownGaps, createWidget: { languages: ['java'], reason: 'once upon a time' } } };
  const staleProblems = findCodeSamplesProblems({ spec: SMALL_SPEC, overlay, report, config: staleConfig });
  assert.deepEqual(staleProblems, ['scripts/code-samples.config.json lists a java gap for createWidget that no longer exists: remove it.']);
});

test('problems: a body the config gives has to be for a call that takes JSON', () => {
  const { overlay, report, config } = buildSmallOverlay();
  const problems = findCodeSamplesProblems({ spec: SMALL_SPEC, overlay, report, config: { ...config, bodyExamples: { getWidgets: { a: 1 }, createEntry: { values: {} } } } });
  assert.deepEqual(problems, ['scripts/code-samples.config.json gives a body for getWidgets, which has no endpoint with a JSON body: remove it.']);
});

test('problems: a placeholder for the key, an empty sample, a tab that is not a language and a first sample that is not cURL are all caught', () => {
  const { overlay, report, config } = buildSmallOverlay();
  const brokenOverlay = JSON.parse(JSON.stringify(overlay));
  const updateOf = (operationId) => brokenOverlay.actions.find((action) => action.description === operationId).update['x-codeSamples'];

  updateOf('getWidget')[0].source = 'curl -H "Authorization: Bearer YOUR_API_KEY" https://api.widgetic.com/v1/widgets';
  updateOf('createWidget')[1].source = '   ';
  updateOf('createEntry')[1].label = 'COBOL';
  updateOf('uploadFile').reverse();

  const problems = findCodeSamplesProblems({ spec: SMALL_SPEC, overlay: brokenOverlay, report, config });
  assert.ok(problems.some((problem) => /^getWidget: the cURL sample has a placeholder for the key/.test(problem)));
  assert.ok(problems.some((problem) => /^createWidget: the TypeScript sample is empty\.$/.test(problem)));
  assert.ok(problems.some((problem) => /^createEntry has a sample labelled COBOL/.test(problem)));
  assert.ok(problems.some((problem) => /^uploadFile: the first sample is \w+, it has to be cURL\.$/.test(problem)));
});

test('problems: a call without any sample, and a sample the gateway wrote by hand that the overlay did not remove, are caught', () => {
  const specification = JSON.parse(JSON.stringify(SMALL_SPEC));
  specification.paths['/widgets/{id}'].get['x-code-samples'] = [{ lang: 'curl', source: 'curl by hand' }];
  const { overlay, report, config } = buildSmallOverlay(specification);

  const withoutRemoval = { ...overlay, actions: overlay.actions.filter((action) => action.remove !== true) };
  assert.ok(findCodeSamplesProblems({ spec: specification, overlay: withoutRemoval, report, config }).includes('getWidget still has the samples the gateway wrote by hand (x-code-samples).'));

  const withoutUpdate = { ...overlay, actions: overlay.actions.filter((action) => action.description !== 'getWidgets') };
  assert.ok(findCodeSamplesProblems({ spec: specification, overlay: withoutUpdate, report, config }).some((problem) => /^GET \/widgets \(getWidgets\) has no code samples\.$/.test(problem)));
});

test('type check: the TypeScript sample of each call is taken from the description once the overlays are applied', () => {
  const { overlay } = buildSmallOverlay();
  const { samples, problems } = collectTypeScriptSamples(SMALL_SPEC, overlay);
  assert.deepEqual(problems, []);
  assert.deepEqual(samples.map((sample) => sample.operationId).sort(), ['createEntry', 'createWidget', 'getWidget', 'getWidgets', 'uploadFile']);
  assert.match(samples.find((sample) => sample.operationId === 'createWidget').source, /new WidgetsApi\(process\.env\.WIDGETIC_API_KEY!\)/);
});

test('type check: the errors of the compiler are grouped by the call, and an error that goes on over lines is one message', () => {
  const output = [
    "samples/createWidget.ts(7,3): error TS2322: Type 'string' is not assignable to type 'Date'.",
    "samples/createWidget.ts(9,5): error TS2353: Object literal may only specify known properties, and 'colour' does not exist in type 'NewWidget'.",
    "samples/getWidgets.ts(5,3): error TS2345: Argument of type '{ page: string; }' is not assignable to parameter of type 'GetWidgetsRequest'.",
    "  Types of property 'page' are incompatible.",
    "    Type 'string' is not assignable to type 'number'.",
    'Found 3 errors in 2 files.',
  ].join('\n');
  const grouped = groupCompilerErrors(output);
  assert.deepEqual([...grouped.keys()], ['createWidget', 'getWidgets']);
  assert.equal(grouped.get('createWidget').length, 2);
  assert.match(grouped.get('createWidget')[0], /^line 7: TS2322 Type 'string' is not assignable to type 'Date'\.$/);
  assert.match(grouped.get('getWidgets')[0], /Types of property 'page' are incompatible\. Type 'string' is not assignable to type 'number'\.$/);
  assert.equal(groupCompilerErrors('').size, 0);
});

test('type check: a sample that goes on from another reports only its own lines, counted from its first', () => {
  const output = [
    "samples/page-guide-2.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "samples/page-guide-2.ts(8,3): error TS2339: Property 'total' does not exist on type 'Response'.",
    "  The type has no such property.",
    "samples/page-guide-1.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
  ].join('\n');
  // Three lines of the first sample come first, then the brace: the second sample's own code starts on line 5 of its text
  const grouped = groupCompilerErrors(output, new Map([['page-guide-2', { firstLine: 5, lineShift: 4 }]]));
  assert.deepEqual([...grouped.keys()], ['page-guide-2', 'page-guide-1']);
  assert.equal(grouped.get('page-guide-2').length, 1, 'the error above the window is the other sample\'s, which reports it');
  assert.match(grouped.get('page-guide-2')[0], /^line 4: TS2339 Property 'total' does not exist on type 'Response'\. The type has no such property\.$/);
  assert.match(grouped.get('page-guide-1')[0], /^line 3: TS2322/, 'a sample without a window is reported as it is');
});

test('the real description: every endpoint has its samples, cURL first and one set only, and the file in the repository is current', () => {
  const problems = checkCodeSamplesFile();
  assert.deepEqual(problems, []);

  const specification = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const overlay = JSON.parse(fs.readFileSync(CODE_SAMPLES_OVERLAY_PATH, 'utf8'));
  const { result, problems: applyProblems } = applyOverlay(specification, overlay);
  assert.deepEqual(applyProblems, []);

  const operations = listSpecOperations(specification).filter((operation) => !operation.isExcluded);
  assert.ok(operations.length >= 169);
  for (const operation of operations) {
    const operationNode = result.paths[operation.path][operation.method.toLowerCase()];
    const labels = operationNode['x-codeSamples'].map((sample) => sample.label);
    assert.equal(labels[0], 'cURL', `${operation.operationId} starts with cURL`);
    assert.equal(new Set(labels).size, labels.length, `${operation.operationId} has one sample a language`);
    assert.equal(operationNode['x-code-samples'], undefined, `${operation.operationId} has no samples written by hand`);
  }
});

test('the real samples are written for the description the reference shows: a body carries no field the reference leaves out', () => {
  // The creator of a new composition is the account of the key and the body's own is ignored, so the reference does not offer it
  // (a removal of scripts/openapi-overlay.config.json). Built from parts, like the words of forbiddenText.test.js: that check reads this file too.
  const ignoredField = ['creator', 'Id'].join('');
  const overlay = JSON.parse(fs.readFileSync(CODE_SAMPLES_OVERLAY_PATH, 'utf8'));
  const action = overlay.actions.find((candidate) => candidate.description === 'createComposition');
  assert.ok(action, 'createComposition has its samples');
  assert.ok(action.update['x-codeSamples'].length >= 9, 'cURL, the seven SDKs and the CLI');
  for (const sample of action.update['x-codeSamples']) {
    assert.ok(!sample.source.includes(ignoredField), `the ${sample.label} sample of createComposition sends ${ignoredField}`);
  }
});

test('the real description: the only languages left out are the ones the config explains, and it says why', () => {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const knownOperations = Object.keys(config.knownGaps);
  // The upload an embedded widget makes is left out of the SDKs for good (they cannot send a file under its own media type) ...
  assert.equal(knownOperations[0], 'uploadPublicCompositionAdapterFile');
  // ... and any other gap is the CLI of a call that is in no CLI release yet. It goes with the sync of the CLI release that follows the
  // gateway release: the check of the samples says when an entry is no longer a gap.
  for (const operationId of knownOperations) {
    assert.ok(config.knownGaps[operationId].reason.length > 20, `${operationId} says why it is left out`);
    if (operationId !== 'uploadPublicCompositionAdapterFile') {
      assert.deepEqual(config.knownGaps[operationId].languages, ['cli'], `${operationId}: the only gap that goes with a release is the CLI`);
    }
  }
});
