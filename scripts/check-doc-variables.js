#!/usr/bin/env node

/**
 * Fails when a page names a variable that docs.json does not define, or puts one where Mintlify does not replace it.
 *
 * A number that a release changes (the version of a package, how many commands the CLI has) is written on a page as `{{cliVersion}}`, and
 * Mintlify puts the value of the variable of docs.json in its place when it builds the site. A name that is not defined stays as written,
 * and in a paragraph that stops the page from building. The front matter is not replaced at all. Why, what Mintlify does exactly and who
 * writes the values: `scripts/lib/docsVariables.js`.
 *
 * It needs no network and no other repository.
 *
 * Usage:
 *   npm run check-doc-variables
 */

const { checkPlaceholders } = require('./lib/docsVariables');
const { readSitePages, readSiteVariables } = require('./lib/docsVariablesFiles');

function run() {
  const variables = readSiteVariables();
  const pages = readSitePages();
  const problems = checkPlaceholders({ pages, variables });

  if (problems.length > 0) {
    console.error(`❌ A page uses a variable that docs.json cannot give it (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    console.error('\nThe variables are written by `npm run sync-sdk-docs` (the release of every package) and `npm run sync-cli-docs` (what the CLI reference says).');
    process.exit(1);
  }
  const names = Object.keys(variables);
  console.log(`✅ ${Object.keys(pages).length} pages and snippets use no variable that docs.json lacks (${names.length} defined).`);
}

try {
  run();
} catch (error) {
  console.error(`❌ Could not check the variables: ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
