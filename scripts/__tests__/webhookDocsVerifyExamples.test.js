'use strict';

/**
 * Tests for the check of the signature examples (scripts/lib/webhookDocs/verifyExamples.js): how the page is read, the cases the
 * examples are run against, the signature of a call, and the calls the other pages show the way they arrive.
 *
 * One test runs the TypeScript example of the real page, because Node is all it needs: it shows that the harness accepts the example
 * as the page prints it and fails an example that accepts everything. The other languages run in `npm run check-webhook-verify-examples`,
 * on a machine that has their toolchains.
 *
 * Run with: node --test scripts/__tests__/webhookDocsVerifyExamples.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { DOCS_ROOT } = require('../lib/webhookDocs/build');
const {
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
} = require('../lib/webhookDocs/verifyExamples');
const { EXAMPLE_SECRET, MCP_PAGE_PATH, PARTNER_PAGE_PATH, mcpExampleCalls, partnerExampleCall, signExampleCall } = require('./fixtures/webhookDocsFixtures');

const realPageText = fs.readFileSync(path.join(DOCS_ROOT, PAGE_PATH), 'utf8');

/** Node that runs TypeScript as it is (22.18 or later) is what the TypeScript example needs. */
const typeStrippingMissing = process.features.typescript ? false : 'needs a Node that strips TypeScript types (22.18 or later)';

// --- Signing ----------------------------------------------------------------------------------------------------------------

test('a signature is what the Standard Webhooks reference gives for its own example', () => {
  // The example of the specification: github.com/standard-webhooks/standard-webhooks (specification/standard-webhooks.md) and its libraries
  const keyBytes = Buffer.from('MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'base64');
  const signature = signCall({ keyBytes, webhookId: 'msg_p5jXN8AQM9LWM0D4loKWxJek', timestamp: '1614265330', rawBody: '{"test": 2432232314}' });
  assert.equal(signature, 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
});

test('a signature covers the id, the time and every byte of the body', () => {
  const keyBytes = Buffer.from('0123456789abcdef0123456789abcdef');
  const call = { keyBytes, webhookId: 'evt_1', timestamp: '100', rawBody: '{"a":1}' };
  const signature = signCall(call);
  assert.match(signature, /^v1,[A-Za-z0-9+/]{43}=$/);
  for (const changed of [{ webhookId: 'evt_2' }, { timestamp: '101' }, { rawBody: '{"a":2}' }, { rawBody: '{"a": 1}' }, { keyBytes: Buffer.from('1123456789abcdef0123456789abcdef') }]) {
    assert.notEqual(signCall({ ...call, ...changed }), signature, JSON.stringify(changed));
  }
  assert.equal(signCall({ ...call, rawBody: '{"a":"é"}' }), signCall({ ...call, rawBody: '{"a":"\u00e9"}' }), 'a body is signed as UTF-8 text');
});

// --- Reading the page -------------------------------------------------------------------------------------------------------

test('the page has an example in each language it promises, found by the title of its tab', () => {
  const examples = extractVerifyExamples(realPageText);
  assert.deepEqual(Object.keys(examples), EXAMPLE_LANGUAGES.map((language) => language.id));
  assert.deepEqual(EXAMPLE_LANGUAGES.map((language) => language.title), ['TypeScript', 'Python', 'Go', 'Java', 'C#', 'Ruby', 'PHP']);

  const primitives = { typescript: 'createHmac', python: 'hmac.new', go: 'hmac.New', java: 'Mac.getInstance', csharp: 'HMACSHA256', ruby: 'OpenSSL::HMAC', php: 'hash_hmac' };
  for (const [languageId, primitive] of Object.entries(primitives)) {
    assert.ok(examples[languageId].includes(primitive), `the ${languageId} example uses ${primitive}`);
    assert.ok(examples[languageId].endsWith('\n'), `${languageId} ends with a line break`);
  }
});

test('a page without the section, with an unknown tab or with a language missing is an error that says which', () => {
  assert.throws(() => extractVerifyExamples('# Page\n\n## Something else\n'), /has no "## Check a call" section/);

  const withUnknownTab = '\n## Check a call\n\n```kotlin Kotlin\nfun main() {}\n```\n';
  assert.throws(() => extractVerifyExamples(withUnknownTab), /the example titled "Kotlin" is not one of TypeScript, Python, Go, Java, C#, Ruby, PHP/);

  const onlyTypeScript = '\n## Check a call\n\n```typescript TypeScript\nexport {};\n```\n';
  assert.throws(() => extractVerifyExamples(onlyTypeScript), /no example for Python, Go, Java, C#, Ruby, PHP under "Check a call"/);
});

test('an example in a later section is not taken for one of the section', () => {
  const pageText = `${realPageText}\n## After\n\n\`\`\`typescript TypeScript\nthrow new Error('outside the section');\n\`\`\`\n`;
  assert.ok(!extractVerifyExamples(pageText).typescript.includes('outside the section'));
});

test('the known call of the page is read with its secret, id, time, signature and one-line body', () => {
  const knownCall = extractKnownCall(realPageText);
  assert.match(knownCall.secret, /^whsec_[A-Za-z0-9+/]+=*$/);
  assert.match(knownCall.webhookId, /^evt_test_/);
  assert.match(knownCall.timestamp, /^\d+$/);
  assert.match(knownCall.signature, /^v1,/);
  assert.doesNotThrow(() => JSON.parse(knownCall.rawBody));
  assert.ok(!knownCall.rawBody.includes('\n'));
});

test('the signature on the page is the one its values make', () => {
  const knownCall = extractKnownCall(realPageText);
  assert.deepEqual(checkKnownCall(knownCall), []);

  const [problem, ...others] = checkKnownCall({ ...knownCall, rawBody: knownCall.rawBody.replace('"balance":80', '"balance":81') });
  assert.equal(others.length, 0);
  assert.match(problem, /the known call has the signature v1,.*, and its secret, id, time and body make v1,/);
});

test('a page without the section or a row of its table is an error that says what is missing', () => {
  assert.throws(() => extractKnownCall('# Page'), /has no "## Check your code against a known call" section/);
  const withoutSecretRow = realPageText.replace(/^\| Secret \|.*$/m, '');
  assert.throws(() => extractKnownCall(withoutSecretRow), /the known call has no "Secret" row/);
  const withoutBody = realPageText.replace(/```json\n\{"id":"evt_test[^\n]*\n```/, '');
  assert.throws(() => extractKnownCall(withoutBody), /the known call has no body/);
});

// --- The cases the examples are run against ---------------------------------------------------------------------------------

test('the cases cover a call that is right, a rotation, every way to be wrong and the edges of the clock', () => {
  const knownCall = extractKnownCall(realPageText);
  const cases = buildVectors(knownCall);

  assert.equal(new Set(cases.map((testCase) => testCase.name)).size, cases.length, 'every case has a name of its own');
  assert.ok(cases.length >= 16);

  const byName = Object.fromEntries(cases.map((testCase) => [testCase.name, testCase]));
  assert.equal(cases[0].name, 'the known call of the page');
  assert.equal(byName['the known call of the page'].expect, 'ok');
  assert.equal(byName['the known call of the page'].signature, knownCall.signature, 'the first case is the call of the page, as the page prints it');
  assert.equal(byName['the known call of the page'].now, Number(knownCall.timestamp), 'checked at the moment it was signed, as the page says');
  assert.equal(byName['a valid call'].expect, 'ok');
  assert.ok(Math.abs(byName['a valid call'].now - Number(knownCall.timestamp)) < 300, 'a valid call is checked within the allowed window');

  for (const name of ['a rotation, the new signature first', 'a rotation, the new signature second', 'a rotation, checked with the old secret']) {
    assert.equal(byName[name].expect, 'ok', name);
    assert.equal(byName[name].signature.split(' ').length, 2, `${name} has two signatures`);
  }
  assert.equal(byName['a body that was changed'].expect, 'does not match');
  assert.notEqual(byName['a body that was changed'].rawBody, byName['a valid call'].rawBody, 'the body of that case really is changed');
  assert.equal(byName['an id that was changed'].expect, 'does not match');
  assert.equal(byName['a secret that is wrong'].expect, 'does not match');
  assert.equal(byName['a signature without its version'].expect, 'does not match');

  const signedAt = Number(knownCall.timestamp);
  assert.equal(byName['a call that is 5 minutes old'].now - signedAt, 300);
  assert.equal(byName['a call that is 5 minutes old'].expect, 'ok');
  assert.equal(byName['a call that is over 5 minutes old'].now - signedAt, 301);
  assert.equal(byName['a call that is over 5 minutes old'].expect, 'outside the allowed window');
  assert.equal(signedAt - byName['a call from the future'].now, 301);
  assert.equal(byName['no id header'].id, null);
  assert.equal(byName['a timestamp that is not a number'].expect, 'not a number');
});

test('a body with characters outside ASCII is one of the cases, signed as UTF-8', () => {
  const knownCall = extractKnownCall(realPageText);
  const multibyteCase = buildVectors(knownCall).find((testCase) => testCase.name === 'a body with characters outside ASCII');
  assert.ok(/[^\x00-\x7f]/.test(multibyteCase.rawBody));
  const expectedSignature = signCall({
    keyBytes: Buffer.from(knownCall.secret.replace(/^whsec_/, ''), 'base64'),
    webhookId: knownCall.webhookId,
    timestamp: knownCall.timestamp,
    rawBody: multibyteCase.rawBody,
  });
  assert.equal(multibyteCase.signature, expectedSignature);
});

test('the cases as lines for Java: eight base64 fields, a dash where there is nothing', () => {
  const lines = toLineBasedCases([
    { name: 'a case', expect: 'ok', now: 1700000000, id: null, timestamp: '17', signature: null, secret: 'whsec_x', rawBody: '{"é":1}' },
  ]);
  assert.ok(lines.endsWith('\n'));
  const fields = lines.trimEnd().split('\t');
  assert.equal(fields.length, 8);
  const decode = (field) => Buffer.from(field, 'base64').toString('utf8');
  assert.equal(decode(fields[0]), 'a case');
  assert.equal(decode(fields[1]), 'ok');
  assert.equal(fields[2], '1700000000', 'the clock is a plain number');
  assert.equal(fields[3], '-', 'no id');
  assert.equal(decode(fields[4]), '17');
  assert.equal(fields[5], '-', 'no signature');
  assert.equal(decode(fields[6]), 'whsec_x');
  assert.equal(decode(fields[7]), '{"é":1}');
});

// --- The calls other pages show ---------------------------------------------------------------------------------------------

test('a call is read from its http block, with its body from the json block that follows or from the block itself', () => {
  const partnerCall = partnerExampleCall();
  const { verification, delivery } = mcpExampleCalls();
  const pageText = [
    '```http',
    'POST /widgetic/events HTTP/1.1',
    `webhook-id: ${partnerCall.webhookId}`,
    `webhook-timestamp: ${partnerCall.timestamp}`,
    `webhook-signature: ${partnerCall.signature}`,
    '```',
    '',
    '```json',
    JSON.stringify(JSON.parse(partnerCall.rawBody), null, 4),
    '```',
    '',
    'Some words between the two.',
    '',
    '```http',
    'POST /widgetic/mcp-events HTTP/1.1',
    `Webhook-Id: ${verification.webhookId}`,
    `webhook-timestamp: ${verification.timestamp}`,
    `webhook-signature: ${verification.signature}`,
    '',
    verification.rawBody,
    '```',
    '',
    '```json',
    '{ "challenge": "this json block belongs to no call" }',
    '```',
    '',
    '```http',
    'GET /not-a-webhook HTTP/1.1',
    'Accept: application/json',
    '```',
    '',
    '```http',
    'POST /widgetic/mcp-events HTTP/1.1',
    `webhook-id: ${delivery.webhookId}`,
    `webhook-timestamp: ${delivery.timestamp}`,
    `webhook-signature: ${delivery.signature}`,
    '```',
    '```json',
    JSON.stringify(JSON.parse(delivery.rawBody), null, 2),
    '```',
  ].join('\n');

  assert.deepEqual(extractExampleCalls(pageText), [partnerCall, verification, delivery]);
});

test('a block with a signature and no body is not a call', () => {
  const pageText = '```http\nPOST /x HTTP/1.1\nwebhook-id: evt_1\nwebhook-timestamp: 1\nwebhook-signature: v1,abc\n```\n\nAnd then words.\n';
  assert.deepEqual(extractExampleCalls(pageText), []);
});

test('the calls of a page are checked against the example secret, and the id in the headers against the id in the body', () => {
  const call = partnerExampleCall();
  const pageFor = (headers, body) => ['```http', 'POST /x HTTP/1.1', `webhook-id: ${headers.webhookId}`, `webhook-timestamp: ${headers.timestamp}`, `webhook-signature: ${headers.signature}`, '```', '```json', JSON.stringify(body, null, 2), '```'].join('\n');
  const body = JSON.parse(call.rawBody);
  const check = (pageText) => checkExampleCalls({ pageText, pagePath: 'docs/webhooks/x.mdx', secret: EXAMPLE_SECRET });

  assert.deepEqual(check(pageFor(call, body)), []);

  const tamperedBody = { ...body, data: { ...body.data, balance: 81 } };
  const [problem] = check(pageFor(call, tamperedBody));
  assert.match(problem, /^docs\/webhooks\/x\.mdx: the call evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b shows the signature v1,.*, and its id, time and body make v1,/);

  const otherId = signExampleCall({ webhookId: 'evt_other', timestamp: call.timestamp, body });
  assert.deepEqual(check(pageFor(otherId, body)), [
    'docs/webhooks/x.mdx: the call shows the webhook-id evt_other, but its body has the id evt_5f0c2a9e4b7d4c1e8a3b6d9f1c2e4a7b. The two are the same value.',
  ]);

  const wrongSecret = checkExampleCalls({ pageText: pageFor(call, body), pagePath: 'docs/webhooks/x.mdx', secret: 'whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
  assert.equal(wrongSecret.length, 1);
});

test('a page that shows no call is a problem of its own, not a pass', () => {
  assert.deepEqual(checkExampleCalls({ pageText: '# Nothing here\n', pagePath: 'docs/webhooks/x.mdx', secret: EXAMPLE_SECRET }), [
    'docs/webhooks/x.mdx shows no call the way it arrives (an http block with the webhook headers and a body).',
  ]);
});

test('the calls on the pages of partner webhooks and MCP events are signed with the example secret of the page about verifying', () => {
  const { secret } = extractKnownCall(realPageText);
  const partnerCalls = extractExampleCalls(fs.readFileSync(path.join(DOCS_ROOT, PARTNER_PAGE_PATH), 'utf8'));
  const mcpCalls = extractExampleCalls(fs.readFileSync(path.join(DOCS_ROOT, MCP_PAGE_PATH), 'utf8'));
  assert.equal(partnerCalls.length, 1, 'one call on the page of partner webhooks');
  assert.equal(mcpCalls.length, 2, 'the check and a delivery on the page of MCP events');

  for (const [pagePath] of [[PARTNER_PAGE_PATH], [MCP_PAGE_PATH]]) {
    assert.deepEqual(checkExampleCalls({ pageText: fs.readFileSync(path.join(DOCS_ROOT, pagePath), 'utf8'), pagePath, secret }), [], pagePath);
  }
});

// --- Running an example -----------------------------------------------------------------------------------------------------

test('the TypeScript example of the page behaves as the page says in every case', { skip: typeStrippingMissing }, () => {
  const { results, problems } = runVerifyExamples({ pageText: realPageText, languages: ['typescript'] });
  assert.deepEqual(problems, []);
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'passed');
  // Each case runs twice (the body as bytes and as text): the number of cases the driver reported
  const caseCount = buildVectors(extractKnownCall(realPageText)).length;
  assert.equal(results[0].detail, `${caseCount * 2} cases`);
});

test('an example that accepts every call is a failure, with the cases it got wrong', { skip: typeStrippingMissing }, () => {
  const acceptsEverything = realPageText.replace(/(```typescript TypeScript\n)[\s\S]*?(\n```)/, '$1export function verifyWidgeticWebhook(): void {}$2');
  assert.notEqual(acceptsEverything, realPageText, 'the page was changed');

  const { results, problems } = runVerifyExamples({ pageText: acceptsEverything, languages: ['typescript'] });
  assert.equal(results[0].status, 'failed');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^TypeScript: the example does not behave as the page says\./);
  assert.match(problems[0], /FAIL a body that was changed \(bytes\): expected does not match, got ok/);
  assert.match(problems[0], /FAIL a call that is over 5 minutes old/);
});

test('a signature on the page that its values do not make is a problem before any example runs', () => {
  const knownCall = extractKnownCall(realPageText);
  const wrongSignature = realPageText.replace(knownCall.signature, 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=');
  const { problems } = runVerifyExamples({ pageText: wrongSignature, languages: [] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /the known call has the signature v1,AAAA/);
});

test('a language whose toolchain is missing is skipped, and a problem when every example has to run', () => {
  const missingToolchainPath = process.env.PATH;
  // Run with a PATH that has nothing on it: python3 (and the others) cannot start, so those examples are skipped
  process.env.PATH = '/nonexistent-folder';
  try {
    const skipped = runVerifyExamples({ pageText: realPageText, languages: ['python', 'go'] });
    assert.deepEqual(skipped.results.map((result) => [result.language, result.status]), [['python', 'skipped'], ['go', 'skipped']]);
    assert.deepEqual(skipped.problems, []);

    const required = runVerifyExamples({ pageText: realPageText, languages: ['python'], requireAll: true });
    assert.equal(required.problems.length, 1);
    assert.match(required.problems[0], /^Python: python3 is not installed, and every example has to run\./);
  } finally {
    process.env.PATH = missingToolchainPath;
  }
});
