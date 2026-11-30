#!/usr/bin/env node

/**
 * Fails when the repository holds text that must not be there: a mailbox on the Widgetic domain, the address of the old dashboard, the prefix
 * of a kind of key that was never live.
 *
 * The repository is public and so are its pages, so a crawler reads all of it. What is forbidden, why, and what to write instead is listed in
 * `scripts/forbidden-text.config.json`; see `scripts/lib/forbiddenText.js` for how the rules work.
 *
 * Usage:
 *   npm run check-forbidden-text
 */

const { describeMatch, findConfigurationProblems, findForbiddenText } = require('./lib/forbiddenText');
const { readConfiguration, readScannedFiles } = require('./lib/forbiddenTextFiles');

function run() {
  const configuration = readConfiguration();

  const configurationProblems = findConfigurationProblems(configuration);
  if (configurationProblems.length > 0) {
    console.error(`❌ scripts/forbidden-text.config.json is not right (${configurationProblems.length}):\n  - ${configurationProblems.join('\n  - ')}`);
    process.exit(1);
  }

  const files = readScannedFiles(configuration);
  const { matches, unusedAllowances } = findForbiddenText({ files, configuration });

  if (matches.length > 0 || unusedAllowances.length > 0) {
    const lines = [];
    if (matches.length > 0) lines.push(`Text that must not be in this repository (${matches.length}):\n${matches.map((match) => `  ${describeMatch(match)}`).join('\n')}`);
    if (unusedAllowances.length > 0) lines.push(`${unusedAllowances.map((line) => `  - ${line}`).join('\n')}`);
    console.error(`❌ ${lines.join('\n\n')}`);
    process.exit(1);
  }

  const ruleCount = configuration.rules.length;
  console.log(`✅ ${files.length} files hold none of the text that ${ruleCount === 1 ? 'the 1 rule forbids' : `the ${ruleCount} rules forbid`}.`);
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not look for forbidden text: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
