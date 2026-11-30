'use strict';

/**
 * Runs the signature examples of docs/webhooks/verify-signatures.mdx, in every language the page shows them in, against calls that were
 * signed the way Widgetic signs them.
 *
 * The code that is run is the code of the page: it is cut out of the page's first code group, saved next to a small driver
 * (scripts/webhook-verify-examples/) and compiled or interpreted with the language's own toolchain. The driver calls it with each case
 * of `buildVectors` (a call that is right, a rotated secret, a body that was changed, a secret that is wrong, a clock that is off, a header
 * that is missing ...) and says whether the example accepted or refused it as the case says it should.
 *
 * The page also gives a known call (a secret, an id, a time, a body and the signature they make), so a reader can try their own code. This
 * file checks that the signature on the page is the one those values make, and that the calls other pages show the way they arrive
 * (`extractExampleCalls`, `checkExampleCalls`) carry the signature their bodies make under the same secret.
 *
 * A language whose toolchain is not installed is skipped, not failed, unless `requireAll` is set: the check runs on a developer's machine,
 * and this repository's CI has no Go, Java or .NET in it.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DOCS_ROOT = path.resolve(__dirname, '../../..');
const PAGE_PATH = 'docs/webhooks/verify-signatures.mdx';
const DRIVERS_DIRECTORY = path.join(DOCS_ROOT, 'scripts/webhook-verify-examples');

const TOLERANCE_IN_SECONDS = 5 * 60;

/** What the page calls each example (the title of its tab), and the files each one is run from. */
const EXAMPLE_LANGUAGES = [
  { id: 'typescript', title: 'TypeScript' },
  { id: 'python', title: 'Python' },
  { id: 'go', title: 'Go' },
  { id: 'java', title: 'Java' },
  { id: 'csharp', title: 'C#' },
  { id: 'ruby', title: 'Ruby' },
  { id: 'php', title: 'PHP' },
];

// --- Reading the page -------------------------------------------------------------------------------------------------------

/**
 * The code of each example, cut out of the code group under the heading "Check a call".
 * @param {string} pageText
 * @returns {Object<string, string>} language id to code
 */
function extractVerifyExamples(pageText) {
  const sectionStart = pageText.indexOf('\n## Check a call\n');
  if (sectionStart === -1) throw new Error(`${PAGE_PATH} has no "## Check a call" section.`);
  const nextSection = pageText.indexOf('\n## ', sectionStart + 1);
  const sectionText = pageText.slice(sectionStart, nextSection === -1 ? undefined : nextSection);

  const examples = {};
  for (const match of sectionText.matchAll(/```(\w+) ([^\n]+)\n([\s\S]*?)\n```/g)) {
    const language = EXAMPLE_LANGUAGES.find((candidate) => candidate.title === match[2].trim());
    if (!language) throw new Error(`${PAGE_PATH}: the example titled "${match[2].trim()}" is not one of ${EXAMPLE_LANGUAGES.map((candidate) => candidate.title).join(', ')}.`);
    examples[language.id] = `${match[3]}\n`;
  }
  const missing = EXAMPLE_LANGUAGES.filter((language) => !(language.id in examples)).map((language) => language.title);
  if (missing.length > 0) throw new Error(`${PAGE_PATH}: no example for ${missing.join(', ')} under "Check a call".`);
  return examples;
}

/**
 * The known call the page gives to its readers: the secret, the id, the time, the signature and the body.
 * @returns {{ secret: string, webhookId: string, timestamp: string, signature: string, rawBody: string }}
 */
function extractKnownCall(pageText) {
  const sectionStart = pageText.indexOf('\n## Check your code against a known call\n');
  if (sectionStart === -1) throw new Error(`${PAGE_PATH} has no "## Check your code against a known call" section.`);
  const sectionText = pageText.slice(sectionStart);
  // A row of the table: the text of its first cell, and the code in its second
  const readCell = (label) => {
    const match = new RegExp(`\\|\\s*${escapeRegExp(label)}\\s*\\|\\s*\`([^\`]+)\`\\s*\\|`).exec(sectionText);
    if (!match) throw new Error(`${PAGE_PATH}: the known call has no "${label}" row.`);
    return match[1];
  };
  const bodyMatch = /```json\n([^\n]+)\n```/.exec(sectionText);
  if (!bodyMatch) throw new Error(`${PAGE_PATH}: the known call has no body (a one-line json code block).`);
  return {
    secret: readCell('Secret'),
    webhookId: readCell('`webhook-id`'),
    timestamp: readCell('`webhook-timestamp`'),
    signature: readCell('`webhook-signature`'),
    rawBody: bodyMatch[1],
  };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// --- Signing, the way Widgetic does -----------------------------------------------------------------------------------------

/** The `webhook-signature` value for one key: `v1,` and the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`. */
function signCall({ keyBytes, webhookId, timestamp, rawBody }) {
  const digest = crypto.createHmac('sha256', keyBytes).update(`${webhookId}.${timestamp}.${rawBody}`, 'utf8').digest('base64');
  return `v1,${digest}`;
}

function secretOf(keyBytes) {
  return `whsec_${keyBytes.toString('base64')}`;
}

function keyBytesOfSecret(secret) {
  return Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
}

/**
 * The cases every example is run against. `expect` is `ok` for a call that must be accepted, otherwise a text the error must contain.
 * @param {ReturnType<typeof extractKnownCall>} knownCall the call the page gives
 */
function buildVectors(knownCall) {
  const keyBytes = keyBytesOfSecret(knownCall.secret);
  const otherKeyBytes = Buffer.from(Array.from({ length: 32 }, (_, index) => 255 - index));
  const wrongSecret = secretOf(Buffer.from(Array.from({ length: 32 }, (_, index) => (index * 7) % 256)));
  const signedAt = Number(knownCall.timestamp);
  const multibyteBody = JSON.stringify({ id: knownCall.webhookId, type: 'widget.published', data: { name: 'Café – 日本 😀' } });

  const signature = (keys, rawBody, webhookId = knownCall.webhookId) => keys.map((keyOfSignature) => signCall({ keyBytes: keyOfSignature, webhookId, timestamp: knownCall.timestamp, rawBody })).join(' ');
  const base = { id: knownCall.webhookId, timestamp: knownCall.timestamp, secret: knownCall.secret, now: signedAt + 12 };
  const rawBody = knownCall.rawBody;

  return [
    { name: 'the known call of the page', ...base, now: signedAt, rawBody, signature: knownCall.signature, expect: 'ok' },
    { name: 'a valid call', ...base, rawBody, signature: signature([keyBytes], rawBody), expect: 'ok' },
    { name: 'a body with characters outside ASCII', ...base, rawBody: multibyteBody, signature: signature([keyBytes], multibyteBody), expect: 'ok' },
    { name: 'a rotation, the new signature first', ...base, rawBody, signature: signature([keyBytes, otherKeyBytes], rawBody), expect: 'ok' },
    { name: 'a rotation, the new signature second', ...base, rawBody, signature: signature([otherKeyBytes, keyBytes], rawBody), expect: 'ok' },
    { name: 'a rotation, checked with the old secret', ...base, secret: secretOf(otherKeyBytes), rawBody, signature: signature([keyBytes, otherKeyBytes], rawBody), expect: 'ok' },
    { name: 'a body that was changed', ...base, rawBody: rawBody.replace('"balance":80', '"balance":8000'), signature: signature([keyBytes], rawBody), expect: 'does not match' },
    { name: 'an id that was changed', ...base, id: `${knownCall.webhookId}0`, rawBody, signature: signature([keyBytes], rawBody), expect: 'does not match' },
    { name: 'a secret that is wrong', ...base, secret: wrongSecret, rawBody, signature: signature([keyBytes], rawBody), expect: 'does not match' },
    { name: 'a signature that is garbage', ...base, rawBody, signature: 'v1,AAAA', expect: 'does not match' },
    { name: 'a signature without its version', ...base, rawBody, signature: signature([keyBytes], rawBody).replace('v1,', ''), expect: 'does not match' },
    { name: 'a signature with spaces in front', ...base, rawBody, signature: `  ${signature([keyBytes], rawBody)}`, expect: 'ok' },
    { name: 'a call that is 5 minutes old', ...base, now: signedAt + TOLERANCE_IN_SECONDS, rawBody, signature: signature([keyBytes], rawBody), expect: 'ok' },
    { name: 'a call that is over 5 minutes old', ...base, now: signedAt + TOLERANCE_IN_SECONDS + 1, rawBody, signature: signature([keyBytes], rawBody), expect: 'outside the allowed window' },
    { name: 'a call from the future', ...base, now: signedAt - TOLERANCE_IN_SECONDS - 1, rawBody, signature: signature([keyBytes], rawBody), expect: 'outside the allowed window' },
    { name: 'no signature header', ...base, rawBody, signature: null, expect: 'no webhook headers' },
    { name: 'no id header', ...base, id: null, rawBody, signature: signature([keyBytes], rawBody), expect: 'no webhook headers' },
    { name: 'a timestamp that is not a number', ...base, timestamp: 'soon', rawBody, signature: signature([keyBytes], rawBody), expect: 'not a number' },
  ];
}

/** What the page says is checked against what the values make: the signature on the page must be the known call's. */
function checkKnownCall(knownCall) {
  const computed = signCall({ keyBytes: keyBytesOfSecret(knownCall.secret), webhookId: knownCall.webhookId, timestamp: knownCall.timestamp, rawBody: knownCall.rawBody });
  return computed === knownCall.signature
    ? []
    : [`${PAGE_PATH}: the known call has the signature ${knownCall.signature}, and its secret, id, time and body make ${computed}.`];
}

/**
 * The calls a page shows the way they arrive: an `http` code block (the request line and the headers), then the body, either in the same
 * block after an empty line or in the `json` code block that follows it at once. A body shown over many lines is compacted the way
 * Widgetic sends it, as one line without spaces, because that is what the signature covers.
 *
 * @param {string} pageText
 * @returns {Array<{ webhookId: string, timestamp: string, signature: string, rawBody: string }>}
 */
function extractExampleCalls(pageText) {
  const calls = [];
  for (const match of pageText.matchAll(/```http\n([\s\S]*?)\n```(?:\n+```json\n([\s\S]*?)\n```)?/g)) {
    const [headerBlock, bodyInBlock] = match[1].split(/\n\n/);
    const headers = new Map();
    for (const line of headerBlock.split('\n')) {
      const separatorIndex = line.indexOf(':');
      if (separatorIndex > 0) headers.set(line.slice(0, separatorIndex).trim().toLowerCase(), line.slice(separatorIndex + 1).trim());
    }
    if (!headers.has('webhook-signature')) continue;

    const bodyText = bodyInBlock ?? match[2];
    if (bodyText === undefined) continue;
    let rawBody;
    try {
      rawBody = JSON.stringify(JSON.parse(bodyText));
    } catch {
      rawBody = bodyText;
    }
    calls.push({ webhookId: headers.get('webhook-id') ?? '', timestamp: headers.get('webhook-timestamp') ?? '', signature: headers.get('webhook-signature'), rawBody });
  }
  return calls;
}

/**
 * The signatures on the calls a page shows must be the ones their ids, times and bodies make under the example secret, and the id in the
 * headers must be the one in the body. A reader who pastes such a call into the code of Verify signatures expects it to be accepted.
 *
 * @param {{ pageText: string, pagePath: string, secret: string }} options
 * @returns {string[]}
 */
function checkExampleCalls({ pageText, pagePath, secret }) {
  const calls = extractExampleCalls(pageText);
  if (calls.length === 0) return [`${pagePath} shows no call the way it arrives (an http block with the webhook headers and a body).`];

  const problems = [];
  const keyBytes = keyBytesOfSecret(secret);
  for (const call of calls) {
    const expected = signCall({ keyBytes, webhookId: call.webhookId, timestamp: call.timestamp, rawBody: call.rawBody });
    if (call.signature !== expected) {
      problems.push(`${pagePath}: the call ${call.webhookId} shows the signature ${call.signature}, and its id, time and body make ${expected} under the example secret of ${PAGE_PATH}.`);
    }
    let body = null;
    try {
      body = JSON.parse(call.rawBody);
    } catch {
      problems.push(`${pagePath}: the body of the call ${call.webhookId} is not JSON.`);
    }
    const idInBody = body && (body.id ?? body.eventId);
    if (idInBody !== undefined && idInBody !== null && idInBody !== call.webhookId) {
      problems.push(`${pagePath}: the call shows the webhook-id ${call.webhookId}, but its body has the id ${idInBody}. The two are the same value.`);
    }
  }
  return problems;
}

// --- Running the examples ----------------------------------------------------------------------------------------------------

/** One field of a case as the line-based file for Java: Java has no JSON parser, so it reads this instead. */
function toBase64Field(value) {
  return value === null || value === undefined ? '-' : Buffer.from(String(value), 'utf8').toString('base64');
}

function toLineBasedCases(cases) {
  return `${cases
    .map((testCase) =>
      [
        toBase64Field(testCase.name),
        toBase64Field(testCase.expect),
        String(testCase.now),
        toBase64Field(testCase.id),
        toBase64Field(testCase.timestamp),
        toBase64Field(testCase.signature),
        toBase64Field(testCase.secret),
        toBase64Field(testCase.rawBody),
      ].join('\t')
    )
    .join('\n')}\n`;
}

function runCommand(command, args, options) {
  return spawnSync(command, args, { encoding: 'utf8', timeout: 240_000, ...options });
}

/** True when `command` can be started: the toolchain is installed. */
function isInstalled(command, versionArgs) {
  const result = spawnSync(command, versionArgs, { encoding: 'utf8', timeout: 30_000 });
  return !result.error && result.status === 0;
}

function copyDriver(fileName, directory, newName = fileName) {
  fs.copyFileSync(path.join(DRIVERS_DIRECTORY, fileName), path.join(directory, newName));
}

/**
 * Each language: how to tell that its toolchain is there, and how to build and run an example in a scratch folder. `prepare` writes the
 * files and returns the command to run (or throws a `Skip` to say the toolchain is too old).
 */
const LANGUAGE_RUNNERS = {
  typescript: {
    isAvailable: () => {
      const [major, minor] = process.versions.node.split('.').map(Number);
      return major > 22 || (major === 22 && minor >= 18);
    },
    missingToolchain: 'Node 22.18 or newer (it runs TypeScript without a compiler)',
    run: ({ directory, code, casesPath }) => {
      fs.writeFileSync(path.join(directory, 'verifyWidgeticWebhook.ts'), code);
      copyDriver('driver.ts', directory);
      return runCommand(process.execPath, ['--no-warnings', 'driver.ts', casesPath], { cwd: directory });
    },
  },
  python: {
    isAvailable: () => isInstalled('python3', ['--version']),
    missingToolchain: 'python3',
    run: ({ directory, code, casesPath }) => {
      fs.writeFileSync(path.join(directory, 'verify_widgetic_webhook.py'), code);
      copyDriver('driver.py', directory);
      return runCommand('python3', ['driver.py', casesPath], { cwd: directory });
    },
  },
  go: {
    isAvailable: () => isInstalled('go', ['version']),
    missingToolchain: 'go',
    run: ({ directory, code, casesPath }) => {
      fs.mkdirSync(path.join(directory, 'widgetic'), { recursive: true });
      fs.writeFileSync(path.join(directory, 'widgetic/webhook.go'), code);
      fs.writeFileSync(path.join(directory, 'go.mod'), 'module example.com/webhookexample\n\ngo 1.21\n');
      copyDriver('driver.go', directory, 'main.go');
      return runCommand('go', ['run', '.', casesPath], { cwd: directory, env: { ...process.env, GOFLAGS: '-mod=mod', GOTOOLCHAIN: 'local' } });
    },
  },
  java: {
    isAvailable: () => isInstalled('javac', ['-version']) && isInstalled('java', ['-version']),
    missingToolchain: 'javac and java',
    run: ({ directory, code, lineCasesPath }) => {
      fs.writeFileSync(path.join(directory, 'WidgeticWebhook.java'), code);
      copyDriver('Driver.java', directory);
      const compilation = runCommand('javac', ['-Xlint:all', '-d', 'classes', 'WidgeticWebhook.java', 'Driver.java'], { cwd: directory });
      if (compilation.status !== 0) return compilation;
      return runCommand('java', ['-cp', 'classes', 'Driver', lineCasesPath], { cwd: directory });
    },
  },
  csharp: {
    isAvailable: () => isInstalled('dotnet', ['--version']),
    missingToolchain: 'dotnet (the .NET 8 SDK or newer)',
    run: ({ directory, code, casesPath }) => {
      fs.writeFileSync(path.join(directory, 'WidgeticWebhook.cs'), code);
      copyDriver('Driver.cs', directory, 'Program.cs');
      copyDriver('Driver.csproj', directory, 'WebhookExample.csproj');
      return runCommand('dotnet', ['run', '--configuration', 'Release', '--', casesPath], {
        cwd: directory,
        env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1' },
      });
    },
  },
  ruby: {
    isAvailable: () => isInstalled('ruby', ['--version']),
    missingToolchain: 'ruby',
    run: ({ directory, code, casesPath }) => {
      fs.writeFileSync(path.join(directory, 'widgetic_webhook.rb'), code);
      copyDriver('driver.rb', directory);
      return runCommand('ruby', ['-w', 'driver.rb', casesPath], { cwd: directory });
    },
  },
  php: {
    isAvailable: () => isInstalled('php', ['--version']),
    missingToolchain: 'php',
    run: ({ directory, code, casesPath }) => {
      fs.writeFileSync(path.join(directory, 'verify_widgetic_webhook.php'), code);
      copyDriver('driver.php', directory);
      return runCommand('php', ['-d', 'error_reporting=E_ALL', '-d', 'display_errors=1', 'driver.php', casesPath], { cwd: directory });
    },
  },
};

/**
 * Runs the examples of the page.
 * @param {{ pageText?: string, languages?: string[], requireAll?: boolean, log?: (message: string) => void }} [options]
 * @returns {{ results: Array<{ language: string, title: string, status: 'passed'|'failed'|'skipped', detail: string }>, problems: string[] }}
 */
function runVerifyExamples({ pageText, languages, requireAll = false, log = () => {} } = {}) {
  const text = pageText ?? fs.readFileSync(path.join(DOCS_ROOT, PAGE_PATH), 'utf8');
  const examples = extractVerifyExamples(text);
  const knownCall = extractKnownCall(text);
  const problems = checkKnownCall(knownCall);
  const cases = buildVectors(knownCall);

  const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-webhook-examples-'));
  const results = [];
  try {
    const casesPath = path.join(scratchRoot, 'cases.json');
    const lineCasesPath = path.join(scratchRoot, 'cases.tsv');
    fs.writeFileSync(casesPath, JSON.stringify({ cases }, null, 2));
    fs.writeFileSync(lineCasesPath, toLineBasedCases(cases));

    for (const language of EXAMPLE_LANGUAGES) {
      if (languages && !languages.includes(language.id)) continue;
      const runner = LANGUAGE_RUNNERS[language.id];
      if (!runner.isAvailable()) {
        const detail = `${runner.missingToolchain} is not installed`;
        results.push({ language: language.id, title: language.title, status: 'skipped', detail });
        log(`⏭️  ${language.title}: skipped, ${detail}`);
        if (requireAll) problems.push(`${language.title}: ${detail}, and every example has to run.`);
        continue;
      }
      const directory = path.join(scratchRoot, language.id);
      fs.mkdirSync(directory, { recursive: true });
      log(`▶️  ${language.title} ...`);
      const run = runner.run({ directory, code: examples[language.id], casesPath, lineCasesPath });
      const output = `${run.stdout ?? ''}${run.stderr ?? ''}${run.error ? `\n${run.error.message}` : ''}`.trim();
      if (run.status === 0) {
        const passedCount = (output.match(/^PASS /gm) ?? []).length;
        results.push({ language: language.id, title: language.title, status: 'passed', detail: `${passedCount} cases` });
        log(`✅ ${language.title}: ${passedCount} cases behave as they should`);
      } else {
        results.push({ language: language.id, title: language.title, status: 'failed', detail: output });
        problems.push(`${language.title}: the example does not behave as the page says.\n${output.split('\n').map((line) => `      ${line}`).join('\n')}`);
      }
    }
  } finally {
    fs.rmSync(scratchRoot, { recursive: true, force: true });
  }
  return { results, problems };
}

module.exports = {
  EXAMPLE_LANGUAGES,
  PAGE_PATH,
  buildVectors,
  checkExampleCalls,
  checkKnownCall,
  extractExampleCalls,
  extractKnownCall,
  extractVerifyExamples,
  runVerifyExamples,
  signCall,
  toLineBasedCases,
};
