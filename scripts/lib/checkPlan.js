'use strict';

/**
 * The checks of this repository, in the order `npm run check` runs them, what each one needs, and how a run is reported.
 *
 * Pure: it plans and it words; `scripts/check-all.js` runs the plan. Every check is an npm script of this package, so a run of
 * `npm run check` shows what running that script on its own would.
 */

/**
 * Every check, in the order it is run: the cheap ones that need nothing first, so a broken page is reported before the checks that
 * install a compiler.
 *
 *   needsGateway            skipped when the gateway is not checked out next to this repository (`GATEWAY_ROOT`): it compares with its source
 *   runsLiveWithoutGateway  with `--live` it can ask the host instead, so it is not skipped
 *   liveArguments           the arguments of the run that also asks the network (a registry, the MCP host, docs.widgetic.com); it covers
 *                           everything the offline run does, so a live run replaces the offline one
 */
const CHECKS = [
  { script: 'test', purpose: 'the tests of these scripts' },
  { script: 'build', purpose: 'Mintlify validates docs.json, the pages and the OpenAPI files' },
  { script: 'validate-links', purpose: 'every internal link and #anchor opens a page and a heading' },
  { script: 'check-navigation', purpose: 'the navigation lists every operation and every page' },
  { script: 'check-openapi-drift', purpose: 'the OpenAPI copy, the overlay and the code samples are current', needsGateway: true },
  { script: 'check-sdk-docs-drift', purpose: 'the SDK pages match the registry snapshot and their snippets', liveArguments: ['--live'] },
  { script: 'check-webhook-docs-drift', purpose: 'the webhook pages match the events the gateway sends' },
  { script: 'check-webhook-verify-examples', purpose: 'the signature examples verify a signed call in every language installed' },
  {
    script: 'check-agent-docs-drift',
    purpose: 'the AI agents pages match the MCP tool contract',
    needsGateway: true,
    runsLiveWithoutGateway: true,
    liveArguments: ['--live'],
  },
  { script: 'check-cli-docs-drift', purpose: 'the CLI pages match the CLI' },
  { script: 'check-embed-settings', purpose: 'the embed settings page lists every setting of the Embed panel' },
  { script: 'check-brand-assets', purpose: 'the logo and the favicon are the ones of the marketing site' },
  { script: 'check-endpoint-mentions', purpose: 'the pages name no call that is outside the public API' },
  { script: 'check-forbidden-text', purpose: 'no mailbox, old dashboard address or retired key prefix is written anywhere in the repository' },
  { script: 'check-site-links', purpose: 'every link to widgetic.com opens a page the site has (the dashboard, the API keys, sign up, the legal pages)' },
  { script: 'check-doc-urls', purpose: 'the other repositories link to pages that exist', liveArguments: ['--live'] },
  { script: 'check-doc-variables', purpose: 'every {{variable}} on a page is defined in docs.json, and none sits where Mintlify does not replace it' },
  { script: 'check-code-samples', purpose: 'the TypeScript of the docs compiles against the SDK (installs it the first time, and again when `latest` has moved)' },
];

const KNOWN_SCRIPTS = CHECKS.map((check) => check.script);

const NOTICE_LINE_PATTERN = /^\s*(?:ℹ️|⚠️)/u;

/**
 * Reads the arguments after `npm run check --`.
 *
 *   --live          also the checks that ask the network
 *   --require-all   a check that had to be skipped fails the run (what a release check should do)
 *   --verbose       show the output of every check, not only of the ones that failed
 *   --only a,b      run only these checks
 *   --skip a,b      run all but these
 */
function readCheckOptions(argumentList) {
  const options = { live: false, requireAll: false, verbose: false, only: undefined, skip: [] };

  for (let index = 0; index < argumentList.length; index += 1) {
    const argument = argumentList[index];
    if (argument === '--live') options.live = true;
    else if (argument === '--require-all') options.requireAll = true;
    else if (argument === '--verbose') options.verbose = true;
    else if (argument === '--only' || argument === '--skip') {
      const names = splitNames(argumentList[index + 1]);
      if (names.length === 0) throw new Error(`${argument} needs a list of checks, for example ${argument} validate-links,check-navigation.`);
      index += 1;
      const unknown = names.filter((name) => !KNOWN_SCRIPTS.includes(name));
      if (unknown.length > 0) throw new Error(`Unknown check: ${unknown.join(', ')}. The checks are ${KNOWN_SCRIPTS.join(', ')}.`);
      if (argument === '--only') options.only = names;
      else options.skip = names;
    } else throw new Error(`Unknown argument: ${argument}. Use --live, --require-all, --verbose, --only <checks> or --skip <checks>.`);
  }
  return options;
}

function splitNames(text) {
  if (typeof text !== 'string' || text.startsWith('--')) return [];
  return text
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/**
 * The checks to run, in order, each with the arguments it is run with, or with the reason it is skipped.
 *
 * @param {{ hasGateway: boolean, gatewayRoot: string, options: ReturnType<typeof readCheckOptions> }} input
 * @returns {{ script: string, purpose: string, arguments: string[], skipReason?: string }[]}
 */
function planChecks({ hasGateway, gatewayRoot, options }) {
  return CHECKS.filter((check) => (options.only ? options.only.includes(check.script) : true))
    .filter((check) => !options.skip.includes(check.script))
    .map((check) => {
      const runsLive = options.live && Array.isArray(check.liveArguments);
      const plannedCheck = { script: check.script, purpose: check.purpose, arguments: runsLive ? check.liveArguments : [] };
      const canCompareWithHostInstead = runsLive && check.runsLiveWithoutGateway === true;
      if (check.needsGateway && !hasGateway && !canCompareWithHostInstead) {
        plannedCheck.skipReason = `needs the gateway checked out (none at ${gatewayRoot}; set GATEWAY_ROOT)`;
      }
      return plannedCheck;
    });
}

/** The command line of a planned check, as it is typed. */
function describeCommand(plannedCheck) {
  const extra = plannedCheck.arguments.length > 0 ? ` -- ${plannedCheck.arguments.join(' ')}` : '';
  return `npm run ${plannedCheck.script}${extra}`;
}

/**
 * The lines a passing check printed that its readers should still see: the scripts mark a notice with ℹ️ and a warning with ⚠️.
 */
function pickNoticeLines(output) {
  return String(output)
    .split('\n')
    .filter((line) => NOTICE_LINE_PATTERN.test(line))
    .map((line) => line.trim());
}

function formatSeconds(seconds) {
  return `${seconds.toFixed(1)} s`;
}

/** "1 check", "3 checks". */
function countChecks(count) {
  return `${count} check${count === 1 ? '' : 's'}`;
}

/** The line shown for one result once it is known. */
function formatResultLine(result) {
  if (result.status === 'skipped') return `⏭️  ${result.script}: skipped, ${result.skipReason}`;
  const mark = result.status === 'passed' ? '✅' : '❌';
  return `${mark} ${result.script} (${formatSeconds(result.seconds)})`;
}

/**
 * The closing lines of a run and the exit code.
 *
 * @param {{ script: string, status: 'passed' | 'failed' | 'skipped', plannedCommand: string }[]} results
 * @param {{ live: boolean, requireAll: boolean }} options
 */
function summarizeResults(results, { live, requireAll }) {
  const failed = results.filter((result) => result.status === 'failed');
  const skipped = results.filter((result) => result.status === 'skipped');
  const ran = results.length - skipped.length;
  const lines = [];

  if (failed.length > 0) {
    lines.push(`❌ ${failed.length} of ${countChecks(ran)} failed: ${failed.map((result) => result.script).join(', ')}.`);
    lines.push(...failed.map((result) => `   Run it again: ${result.plannedCommand}`));
  } else if (requireAll && skipped.length > 0) {
    lines.push(`❌ ${countChecks(skipped.length)} skipped and --require-all is set: ${skipped.map((result) => result.script).join(', ')}.`);
  } else {
    lines.push(`✅ ${countChecks(ran)} passed${skipped.length > 0 ? `, ${skipped.length} skipped` : ''}.`);
  }
  if (!live) {
    lines.push('ℹ️  The live checks were not asked (the package registries, the MCP host, docs.widgetic.com). Run `npm run check -- --live` after a release, and on a schedule.');
  }

  const exitCode = failed.length > 0 || (requireAll && skipped.length > 0) ? 1 : 0;
  return { lines, exitCode };
}

module.exports = {
  CHECKS,
  KNOWN_SCRIPTS,
  describeCommand,
  formatResultLine,
  pickNoticeLines,
  planChecks,
  readCheckOptions,
  summarizeResults,
};
