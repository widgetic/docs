'use strict';

/**
 * Tests for the plan and the report of `npm run check` (`scripts/lib/checkPlan.js`).
 *
 * Run with: node --test scripts/__tests__/checkPlan.test.js
 *
 * Nothing is run here: the plan is a list, and the report is words.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  CHECKS,
  KNOWN_SCRIPTS,
  describeCommand,
  formatResultLine,
  pickNoticeLines,
  planChecks,
  readCheckOptions,
  summarizeResults,
} = require('../lib/checkPlan');

const GATEWAY_ROOT = '/code/Services/api-gateway-service';

const defaultOptions = () => readCheckOptions([]);
const planFor = ({ hasGateway = true, options = defaultOptions() } = {}) => planChecks({ hasGateway, gatewayRoot: GATEWAY_ROOT, options });
const scriptsOf = (plan) => plan.map((plannedCheck) => plannedCheck.script);

// ---------------------------------------------------------------------------------------------
// The list of checks
// ---------------------------------------------------------------------------------------------

test('every check is an npm script of the package, listed once', () => {
  const packageScripts = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')).scripts;
  for (const check of CHECKS) assert.ok(packageScripts[check.script], `${check.script} is not an npm script`);
  assert.equal(new Set(KNOWN_SCRIPTS).size, KNOWN_SCRIPTS.length);
});

test('every check script of the package is in the list, so a new check cannot be left out of the run', () => {
  const packageScripts = Object.keys(JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')).scripts);
  const notChecks = new Set([
    'dev',
    'check',
    'sync-openapi',
    'sync-sdk-docs',
    'sync-webhook-docs',
    'sync-cli-docs',
    'sync-brand-assets',
    'sync-embed-settings',
    'build-openapi-overlay',
    'generate-code-samples',
  ]);
  const unlisted = packageScripts.filter((name) => !notChecks.has(name) && !KNOWN_SCRIPTS.includes(name));
  assert.deepEqual(unlisted, [], 'add the script to CHECKS in scripts/lib/checkPlan.js, or to the list of what is not a check in this test');
});

test('the checks that need nothing come before the one that installs a compiler', () => {
  assert.equal(KNOWN_SCRIPTS[0], 'test');
  assert.equal(KNOWN_SCRIPTS[KNOWN_SCRIPTS.length - 1], 'check-code-samples');
});

// ---------------------------------------------------------------------------------------------
// readCheckOptions
// ---------------------------------------------------------------------------------------------

test('readCheckOptions has no live checks, skips nothing and shows only what failed when asked for nothing', () => {
  assert.deepEqual(readCheckOptions([]), { live: false, requireAll: false, verbose: false, only: undefined, skip: [] });
});

test('readCheckOptions reads each flag', () => {
  assert.deepEqual(readCheckOptions(['--live', '--require-all', '--verbose', '--only', 'test,build', '--skip', 'check-doc-urls']), {
    live: true,
    requireAll: true,
    verbose: true,
    only: ['test', 'build'],
    skip: ['check-doc-urls'],
  });
});

test('readCheckOptions trims the names of a list', () => {
  assert.deepEqual(readCheckOptions(['--only', ' test , build ,']).only, ['test', 'build']);
});

test('readCheckOptions refuses a check it does not know, and names the ones it does', () => {
  assert.throws(() => readCheckOptions(['--only', 'check-navigaton']), /Unknown check: check-navigaton\. The checks are test, build/);
  assert.throws(() => readCheckOptions(['--skip', 'test,nope']), /Unknown check: nope/);
});

test('readCheckOptions refuses a list that is missing, and an argument it does not know', () => {
  assert.throws(() => readCheckOptions(['--only']), /--only needs a list of checks/);
  assert.throws(() => readCheckOptions(['--skip', '--live']), /--skip needs a list of checks/);
  assert.throws(() => readCheckOptions(['--fast']), /Unknown argument: --fast/);
});

// ---------------------------------------------------------------------------------------------
// planChecks
// ---------------------------------------------------------------------------------------------

test('planChecks plans every check in order, with nothing skipped, when the gateway is checked out', () => {
  const plan = planFor();
  assert.deepEqual(scriptsOf(plan), KNOWN_SCRIPTS);
  assert.ok(plan.every((plannedCheck) => plannedCheck.skipReason === undefined));
  assert.ok(plan.every((plannedCheck) => plannedCheck.arguments.length === 0));
});

test('planChecks skips the checks that compare with the gateway when it is not checked out, and says where it looked', () => {
  const plan = planFor({ hasGateway: false });
  const skipped = plan.filter((plannedCheck) => plannedCheck.skipReason);
  assert.deepEqual(scriptsOf(skipped), ['check-openapi-drift', 'check-agent-docs-drift']);
  for (const plannedCheck of skipped) assert.match(plannedCheck.skipReason, /none at \/code\/Services\/api-gateway-service; set GATEWAY_ROOT/);
});

test('planChecks runs the checks that only use the gateway when it is there without it, because they say what they could not compare', () => {
  const plan = planFor({ hasGateway: false });
  for (const script of ['check-sdk-docs-drift', 'check-webhook-docs-drift', 'check-cli-docs-drift', 'validate-links']) {
    assert.equal(plan.find((plannedCheck) => plannedCheck.script === script).skipReason, undefined, script);
  }
});

test('planChecks asks the network only with --live, and then in place of the offline run of the same check', () => {
  const live = planFor({ options: readCheckOptions(['--live']) });
  assert.deepEqual(scriptsOf(live), KNOWN_SCRIPTS, 'a live run has the same checks, not twice');
  const argumentsByScript = Object.fromEntries(live.map((plannedCheck) => [plannedCheck.script, plannedCheck.arguments]));
  assert.deepEqual(argumentsByScript['check-sdk-docs-drift'], ['--live']);
  assert.deepEqual(argumentsByScript['check-agent-docs-drift'], ['--live']);
  assert.deepEqual(argumentsByScript['check-doc-urls'], ['--live']);
  assert.deepEqual(argumentsByScript['validate-links'], []);
});

test('planChecks does not skip the agent check without the gateway when it can ask the MCP host instead', () => {
  const live = planFor({ hasGateway: false, options: readCheckOptions(['--live']) });
  assert.equal(live.find((plannedCheck) => plannedCheck.script === 'check-agent-docs-drift').skipReason, undefined);
  assert.match(live.find((plannedCheck) => plannedCheck.script === 'check-openapi-drift').skipReason, /needs the gateway/);
});

test('planChecks keeps what --only names, in the order of the list and not of the argument', () => {
  const plan = planFor({ options: readCheckOptions(['--only', 'check-navigation,test']) });
  assert.deepEqual(scriptsOf(plan), ['test', 'check-navigation']);
});

test('planChecks leaves out what --skip names', () => {
  const plan = planFor({ options: readCheckOptions(['--skip', 'check-code-samples,build']) });
  assert.ok(!scriptsOf(plan).includes('check-code-samples'));
  assert.ok(!scriptsOf(plan).includes('build'));
  assert.equal(plan.length, KNOWN_SCRIPTS.length - 2);
});

test('describeCommand writes the command a reader types to run the check again', () => {
  assert.equal(describeCommand({ script: 'check-navigation', arguments: [] }), 'npm run check-navigation');
  assert.equal(describeCommand({ script: 'check-doc-urls', arguments: ['--live'] }), 'npm run check-doc-urls -- --live');
});

// ---------------------------------------------------------------------------------------------
// pickNoticeLines
// ---------------------------------------------------------------------------------------------

test('pickNoticeLines keeps the notices and the warnings of a check, trimmed, and nothing else', () => {
  const output = ['Checked 12 addresses', 'ℹ️  The CLI is not checked out.', '  ⚠️  Maven Central has no 3.1.0 yet.', '✅ All good', ''].join('\n');
  assert.deepEqual(pickNoticeLines(output), ['ℹ️  The CLI is not checked out.', '⚠️  Maven Central has no 3.1.0 yet.']);
});

test('pickNoticeLines finds nothing in an output with none, or in no output', () => {
  assert.deepEqual(pickNoticeLines('✅ Fine\nChecked 3 things'), []);
  assert.deepEqual(pickNoticeLines(''), []);
  assert.deepEqual(pickNoticeLines(undefined), []);
});

// ---------------------------------------------------------------------------------------------
// formatResultLine and summarizeResults
// ---------------------------------------------------------------------------------------------

const result = (script, status, extra = {}) => ({ script, status, seconds: 1.234, plannedCommand: `npm run ${script}`, ...extra });

test('formatResultLine shows a pass and a failure with the seconds it took, and a skip with the reason', () => {
  assert.equal(formatResultLine(result('test', 'passed')), '✅ test (1.2 s)');
  assert.equal(formatResultLine(result('build', 'failed')), '❌ build (1.2 s)');
  assert.equal(formatResultLine(result('check-openapi-drift', 'skipped', { skipReason: 'needs the gateway checked out' })), '⏭️  check-openapi-drift: skipped, needs the gateway checked out');
});

test('summarizeResults passes a run of passing checks, and says the live checks were not asked', () => {
  const { lines, exitCode } = summarizeResults([result('test', 'passed'), result('build', 'passed')], { live: false, requireAll: false });
  assert.equal(exitCode, 0);
  assert.equal(lines[0], '✅ 2 checks passed.');
  assert.match(lines[1], /live checks were not asked.*npm run check -- --live/);
});

test('summarizeResults does not mention the live checks when they were asked', () => {
  const { lines } = summarizeResults([result('test', 'passed')], { live: true, requireAll: false });
  assert.deepEqual(lines, ['✅ 1 check passed.']);
});

test('summarizeResults counts the skipped checks apart from the ones that ran, and does not fail for them', () => {
  const { lines, exitCode } = summarizeResults(
    [result('test', 'passed'), result('check-openapi-drift', 'skipped', { skipReason: 'x' })],
    { live: true, requireAll: false },
  );
  assert.equal(exitCode, 0);
  assert.equal(lines[0], '✅ 1 check passed, 1 skipped.');
});

test('summarizeResults fails when a check failed, names each one and how to run it again', () => {
  const { lines, exitCode } = summarizeResults(
    [result('test', 'passed'), result('check-navigation', 'failed'), result('check-doc-urls', 'failed', { plannedCommand: 'npm run check-doc-urls -- --live' })],
    { live: true, requireAll: false },
  );
  assert.equal(exitCode, 1);
  assert.deepEqual(lines, [
    '❌ 2 of 3 checks failed: check-navigation, check-doc-urls.',
    '   Run it again: npm run check-navigation',
    '   Run it again: npm run check-doc-urls -- --live',
  ]);
});

test('summarizeResults fails a skipped check only with --require-all', () => {
  const results = [result('test', 'passed'), result('check-agent-docs-drift', 'skipped', { skipReason: 'x' })];
  assert.equal(summarizeResults(results, { live: true, requireAll: false }).exitCode, 0);
  const strict = summarizeResults(results, { live: true, requireAll: true });
  assert.equal(strict.exitCode, 1);
  assert.deepEqual(strict.lines, ['❌ 1 check skipped and --require-all is set: check-agent-docs-drift.']);
});

test('summarizeResults reports the failure rather than the skip when both happen under --require-all', () => {
  const { lines, exitCode } = summarizeResults(
    [result('build', 'failed'), result('check-agent-docs-drift', 'skipped', { skipReason: 'x' })],
    { live: true, requireAll: true },
  );
  assert.equal(exitCode, 1);
  assert.match(lines[0], /^❌ 1 of 1 check failed: build\./);
});
