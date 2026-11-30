#!/usr/bin/env node

/**
 * Runs the signature examples of docs/webhooks/verify-signatures.mdx (TypeScript, Python, Go, Java, C#, Ruby and PHP) against calls signed
 * the way Widgetic signs them, and fails when an example accepts a call it should refuse, refuses one it should accept, or does not
 * compile. It also checks that the known call the page gives to its readers has the signature the page says.
 *
 * The code that runs is the code of the page: it is cut out of the page and run with the language's own toolchain, so a change to an
 * example is tried the moment it is made. A language whose toolchain is not installed is skipped.
 *
 * Usage:
 *   npm run check-webhook-verify-examples                          every example whose toolchain is installed
 *   npm run check-webhook-verify-examples -- --require-all         fail when a toolchain is missing (what a release check should do)
 *   npm run check-webhook-verify-examples -- --only python,go      only these languages (typescript, python, go, java, csharp, ruby, php)
 *
 * The toolchains: Node 22.18 or newer, python3 (3.9+), go (1.21+), a JDK (11+), the .NET SDK (8+), ruby (2.7+) and php (8+).
 */

const { EXAMPLE_LANGUAGES, runVerifyExamples } = require('./lib/webhookDocs/verifyExamples');

function readOnlyArgument(argumentList) {
  const flagIndex = argumentList.indexOf('--only');
  if (flagIndex === -1) return undefined;
  const value = argumentList[flagIndex + 1];
  if (!value) throw new Error('--only needs a list of languages, for example --only python,go.');
  const languages = value.split(',').map((language) => language.trim().toLowerCase());
  const unknown = languages.filter((language) => !EXAMPLE_LANGUAGES.some((candidate) => candidate.id === language));
  if (unknown.length > 0) throw new Error(`Unknown language: ${unknown.join(', ')}. The examples are in ${EXAMPLE_LANGUAGES.map((candidate) => candidate.id).join(', ')}.`);
  return languages;
}

function run() {
  const argumentList = process.argv.slice(2);
  const { results, problems } = runVerifyExamples({
    languages: readOnlyArgument(argumentList),
    requireAll: argumentList.includes('--require-all'),
    log: (message) => console.log(message),
  });

  if (problems.length > 0) {
    console.error(`❌ The signature examples do not behave as the page says (${problems.length}):\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  const passed = results.filter((result) => result.status === 'passed').map((result) => result.title);
  const skipped = results.filter((result) => result.status === 'skipped').map((result) => result.title);
  console.log(`✅ ${passed.length} signature examples behave as the page says: ${passed.join(', ')}.${skipped.length > 0 ? ` Skipped, no toolchain: ${skipped.join(', ')}.` : ''}`);
}

try {
  run();
} catch (error) {
  console.error(`❌ ${error && error.message ? error.message : String(error)}`);
  process.exit(1);
}
