#!/usr/bin/env node

/**
 * Runs every check of this repository, one after the other, and says which ones failed.
 *
 * Each check is an npm script of this package (`npm run check-navigation`, `npm run test`, ...); this runs them in the order of
 * `scripts/lib/checkPlan.js`, shows one line for each, shows the output of the ones that failed (and the notices and warnings of the
 * ones that passed), and fails when one did. It does not stop at the first failure: a change often breaks more than one check, and
 * one run should say so.
 *
 * Usage:
 *   npm run check                                 what needs no network: run it before every push
 *   npm run check -- --live                       also the registries, the MCP host and docs.widgetic.com (after a release, on a schedule)
 *   npm run check -- --require-all                a check skipped for a missing checkout fails the run (a release check)
 *   npm run check -- --only validate-links,check-navigation
 *   npm run check -- --skip check-code-samples    for example offline: it installs the SDK into a cache the first time
 *   npm run check -- --verbose                    the output of every check
 *
 * The gateway has to be checked out next to this repository (or at GATEWAY_ROOT) for the checks that compare with its source; without
 * it they are skipped and the run says so. The CLI (CLI_ROOT) is optional: its check says what it could not compare.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { GATEWAY_ROOT } = require('./lib/gatewayLocation');
const { describeCommand, formatResultLine, pickNoticeLines, planChecks, readCheckOptions, summarizeResults } = require('./lib/checkPlan');

const DOCS_ROOT = path.resolve(__dirname, '..');

/** Runs one planned check as its npm script, and gathers what it prints in the order it was printed. */
function runCheck(plannedCheck) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const scriptArguments = ['run', '--silent', plannedCheck.script, ...(plannedCheck.arguments.length > 0 ? ['--', ...plannedCheck.arguments] : [])];
    const child = spawn('npm', scriptArguments, { cwd: DOCS_ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });

    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));

    const finish = (exitCode, extraOutput = '') =>
      resolve({ exitCode, output: output + extraOutput, seconds: (Date.now() - startedAt) / 1000 });
    child.on('error', (error) => finish(1, `\nCould not start npm: ${error.message}\n`));
    child.on('close', (exitCode) => finish(exitCode === null ? 1 : exitCode));
  });
}

function indent(text) {
  return text
    .trimEnd()
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');
}

async function main() {
  const options = readCheckOptions(process.argv.slice(2));
  const plan = planChecks({ hasGateway: fs.existsSync(GATEWAY_ROOT), gatewayRoot: GATEWAY_ROOT, options });
  if (plan.length === 0) throw new Error('Nothing to run: --only and --skip leave no check.');

  console.log(`🔎 Running ${plan.length} checks${options.live ? ', the live ones included' : ''}.\n`);

  const results = [];
  for (const plannedCheck of plan) {
    const plannedCommand = describeCommand(plannedCheck);

    if (plannedCheck.skipReason) {
      const result = { script: plannedCheck.script, status: 'skipped', skipReason: plannedCheck.skipReason, plannedCommand };
      console.log(formatResultLine(result));
      results.push(result);
      continue;
    }

    const { exitCode, output, seconds } = await runCheck(plannedCheck);
    const result = { script: plannedCheck.script, status: exitCode === 0 ? 'passed' : 'failed', seconds, plannedCommand };
    console.log(formatResultLine(result));
    results.push(result);

    if (options.verbose || result.status === 'failed') console.log(`${indent(output)}\n`);
    else for (const noticeLine of pickNoticeLines(output)) console.log(`    ${noticeLine}`);
  }

  const { lines, exitCode } = summarizeResults(results, options);
  console.log(`\n${lines.join('\n')}`);
  process.exitCode = exitCode;
}

main().catch((error) => {
  console.error(`❌ Could not run the checks: ${error && error.message ? error.message : String(error)}`);
  process.exitCode = 1;
});
