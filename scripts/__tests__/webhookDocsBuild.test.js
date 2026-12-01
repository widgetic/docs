'use strict';

/**
 * Tests for what the webhook docs are written from and what is written (scripts/lib/webhookDocs/build.js): the check between the
 * gateway's snapshot and the docs' configuration, the OpenAPI 3.1 reference, the event pages and the generated snippets.
 *
 * The inputs are the real configuration and the real snapshot; a test that needs them different works on a deep copy. The numbers
 * of delivery are set by the test where it checks how a number is said.
 *
 * Run with: node --test scripts/__tests__/webhookDocsBuild.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  DOCS_ROOT,
  GENERATED_PAGE_MARKER,
  INPUT_PATHS,
  OUTPUT_PATHS,
  SNIPPET_OUTPUT_PATHS,
  buildOutputs,
  buildReference,
  checkConfigAgainstSnapshot,
  compareOutputsWithDisk,
  describeEmail,
  escapeMdxText,
  eventPageUrl,
  formatBytes,
  formatDuration,
  joinWithAnd,
  listEventPages,
  listGeneratedEventPages,
  readInputs,
  resolveShape,
  serializeSnapshot,
  writeOutputs,
} = require('../lib/webhookDocs/build');
const { findSchemaProblems } = require('../lib/webhookDocs/schemaCheck');
const { cloneRealInputs, makeScratchDocs, withFolder, writeTextFile } = require('./fixtures/webhookDocsFixtures');

/** Numbers that exercise the singular, the plural and the units: nothing like the gateway's own, so a number copied from the wrong place is seen. */
const PARTNER_DELIVERY = {
  maxAttempts: 3,
  retryDelaysSeconds: [60, 300],
  timeoutSeconds: 1,
  secretOverlapSeconds: 3600,
  maxReplyBytes: 2048,
  urlMaxLength: 123,
  maxEmailRecipients: 2,
  testEventsPerMinute: 7,
  replaysPerMinute: 8,
  userAgent: 'WidgeticPartnerEvents/9.9',
};
const MCP_DELIVERY = {
  retryDelaysSeconds: [2],
  deliveryTimeoutSeconds: 12,
  verifyTimeoutSeconds: 1,
  verificationCacheSeconds: 120,
  defaultLifetimeSeconds: 86_400,
  minLifetimeSeconds: 60,
  maxLifetimeSeconds: 172_800,
  maxSubscriptionsPerAccount: 9,
  maxSubscriptionsPerWidget: 3,
  dropAfterFailedDeliveries: 4,
  maxEventsPerMinute: 11,
  secretOverlapSeconds: 90,
  maxBodyBytes: 1000,
  maxReplyBytes: 4096,
  minSecretKeyBytes: 16,
  maxSecretKeyBytes: 32,
  userAgent: 'WidgeticMcpEvents/9.9',
  logRetentionDays: 1,
  maxEventsPerPage: 30,
  maxEventsPerReplay: 40,
};

function inputsWithKnownNumbers() {
  const inputs = cloneRealInputs();
  inputs.snapshot.partner.delivery = { ...PARTNER_DELIVERY };
  inputs.snapshot.mcp.delivery = { ...MCP_DELIVERY };
  return inputs;
}

/** The variables a numbers snippet exports, with their values. */
function readNumberValues(snippetText) {
  const values = {};
  for (const [, variableName, objectText] of snippetText.matchAll(/export const (partnerWebhook|mcpWebhook) = (\{[\s\S]*?\n\});/g)) {
    values[variableName] = JSON.parse(objectText);
  }
  return values;
}

/** The thing a `$ref` of the reference points at. */
function resolvePointer(reference, pointer) {
  return pointer.slice(2).split('/').reduce((node, key) => node?.[key], reference);
}

// --- Words and numbers -----------------------------------------------------------------------------------------------------

test('a duration is said in its largest units, with the singular where it is one', () => {
  assert.equal(formatDuration(0), '0 seconds');
  assert.equal(formatDuration(1), '1 second');
  assert.equal(formatDuration(2), '2 seconds');
  assert.equal(formatDuration(60), '1 minute');
  assert.equal(formatDuration(90), '1 minute 30 seconds');
  assert.equal(formatDuration(7200), '2 hours');
  assert.equal(formatDuration(86_400), '1 day');
  assert.equal(formatDuration(160_560), '1 day 20 hours 36 minutes');
});

test('a size is in KiB when that is exact, otherwise in bytes', () => {
  assert.equal(formatBytes(16_384), '16 KiB');
  assert.equal(formatBytes(262_144), '256 KiB');
  assert.equal(formatBytes(1000), '1000 bytes');
});

test('a list is joined with commas and "and"', () => {
  assert.equal(joinWithAnd([]), '');
  assert.equal(joinWithAnd(['a']), 'a');
  assert.equal(joinWithAnd(['a', 'b']), 'a and b');
  assert.equal(joinWithAnd(['a', 'b', 'c']), 'a, b and c');
});

test('text for a page loses the characters MDX would read as code', () => {
  assert.equal(escapeMdxText('a <b> {c} | d'), 'a &lt;b> &#123;c&#125; \\| d');
});

test('the email column says what the partner can choose', () => {
  assert.equal(describeEmail({ delivery: 'webhook', alwaysEmailed: false }), 'Never');
  assert.equal(describeEmail({ delivery: 'all', alwaysEmailed: true }), 'Always');
  assert.equal(describeEmail({ delivery: 'all', alwaysEmailed: false }), 'Your choice');
});

// --- Events and shapes ------------------------------------------------------------------------------------------------------

test('there is a page for each event of a partner, then the two pages of MCP Events, each with a name of its own', () => {
  const inputs = cloneRealInputs();
  const pages = listEventPages(inputs);

  assert.equal(pages.length, inputs.snapshot.partner.events.length + 2);
  assert.deepEqual(pages.slice(-2).map((page) => [page.kind, page.slug, page.operationId]), [
    ['mcp', 'submission-created', 'submissionCreated'],
    ['mcp', 'verification', 'subscriptionVerification'],
  ]);
  assert.equal(new Set(pages.map((page) => page.slug)).size, pages.length, 'the slugs are unique');
  assert.equal(new Set(pages.map((page) => page.operationId)).size, pages.length, 'the operation ids are unique');

  const capPage = pages.find((page) => page.key === 'credits.managed_user_cap_reached');
  assert.equal(capPage.slug, 'credits-managed-user-cap-reached');
  assert.equal(capPage.operationId, 'creditsManagedUserCapReached');
  assert.equal(eventPageUrl(inputs.config, capPage), `/${inputs.config.pagesFolder}/credits-managed-user-cap-reached`);
});

test('a shape that extends another has its parent\'s fields first, and the parent counts as used', () => {
  const { config } = cloneRealInputs();
  const { schema, optionalNames, usedShapeNames } = resolveShape(config, 'InvoicePaidData');

  const fieldNames = Object.keys(schema.properties);
  assert.equal(fieldNames[0], 'invoiceNumber');
  assert.equal(fieldNames.at(-1), 'paidAt');
  assert.ok(schema.required.includes('paidAt'));
  assert.ok(!schema.required.includes('purpose'), 'a field the parent makes optional stays optional');
  assert.deepEqual(optionalNames, ['purpose']);
  assert.deepEqual(usedShapeNames, ['InvoicePaidData', 'InvoiceEventData']);
});

test('a shape that is not described is an error that names it', () => {
  const { config } = cloneRealInputs();
  assert.throws(() => resolveShape(config, 'NoSuchShape'), /The shape "NoSuchShape" is not in scripts\/webhook-docs\.config\.json/);
});

// --- The check between the gateway and the docs ------------------------------------------------------------------------------

test('the real configuration and the real snapshot agree', () => {
  assert.deepEqual(checkConfigAgainstSnapshot(cloneRealInputs()), []);
});

const DISAGREEMENTS = [
  {
    name: 'an event the configuration does not describe',
    change: ({ config }) => delete config.events['invoice.paid'],
    expected: /The gateway sends "invoice\.paid" and scripts\/webhook-docs\.config\.json has no entry for it/,
  },
  {
    name: 'a group the configuration does not know',
    change: ({ config }) => delete config.groups.payments,
    expected: /"invoice\.paid" is in the group "payments" of the gateway/,
  },
  {
    name: 'a shared note that does not exist',
    change: ({ config }) => (config.sharedNotes = {}),
    expected: /"workflow\.created" uses the shared note "workflow", which "sharedNotes"/,
  },
  {
    name: 'a shape that does not exist',
    change: ({ config }) => (config.events['invoice.paid'].shape = 'NoSuchShape'),
    expected: /"invoice\.paid" says its data is "NoSuchShape"/,
  },
  {
    name: 'an event the gateway has no sample for',
    change: ({ snapshot }) => delete snapshot.partner.samples['invoice.paid'],
    expected: /The gateway has no sample of the data of "invoice\.paid"/,
  },
  {
    name: 'a field that is described and not sent',
    change: ({ config }) => (config.shapes.InvoicePaidData.properties.bogus = { type: 'string', description: 'Not sent.' }),
    expected: /invoice\.paid: data\.bogus is missing, and the schema requires it/,
  },
  {
    name: 'a field that is sent and not described',
    change: ({ config }) => delete config.shapes.InvoicePaidData.properties.paidAt,
    expected: /invoice\.paid: data\.paidAt is in the sample but the schema does not describe it/,
  },
  {
    name: 'a field with another type than the sample shows',
    change: ({ snapshot }) => (snapshot.partner.samples['invoice.paid'].total = '119'),
    expected: /invoice\.paid: data\.total is string, the schema says number/,
  },
  {
    name: 'an event that is described and gone',
    change: ({ snapshot }) => (snapshot.partner.events = snapshot.partner.events.filter((event) => event.type !== 'credits.low')),
    expected: /scripts\/webhook-docs\.config\.json describes "credits\.low", which the gateway does not send any more/,
  },
  {
    name: 'a shape that no event uses',
    change: ({ config }) => (config.shapes.UsedByNobody = { description: 'Nothing sends it.', properties: {} }),
    expected: /The shape "UsedByNobody" of scripts\/webhook-docs\.config\.json is used by no event/,
  },
  {
    name: 'an MCP event the reference does not describe',
    change: ({ snapshot }) => snapshot.mcp.events.push({ ...snapshot.mcp.events[0], name: 'widget.deleted' }),
    expected: /The gateway offers the MCP event "widget\.deleted", which the reference does not describe/,
  },
  {
    name: 'no MCP event any more',
    change: ({ snapshot }) => (snapshot.mcp.events = []),
    expected: /The gateway offers no MCP event "submission\.created" any more/,
  },
  {
    name: 'an example of the MCP event that does not fit the gateway\'s schema',
    change: ({ config }) => (config.mcp.submissionCreated.example.data.entry_id = 42),
    expected: /submission\.created: data\.entry_id is integer, the schema says string/,
  },
  {
    name: 'an example of the MCP event with another name',
    change: ({ config }) => (config.mcp.submissionCreated.example.name = 'submission.removed'),
    expected: /The example of the MCP event is named "submission\.removed", the gateway calls it "submission\.created"/,
  },
];

for (const { name, change, expected } of DISAGREEMENTS) {
  test(`the check finds ${name}`, () => {
    const inputs = cloneRealInputs();
    change(inputs);
    const problems = checkConfigAgainstSnapshot(inputs);
    assert.ok(
      problems.some((problem) => expected.test(problem)),
      `no problem matches ${expected}; the problems are:\n${problems.join('\n')}`
    );
  });
}

test('nothing is built from inputs that disagree, and the error lists every disagreement', () => {
  const inputs = cloneRealInputs();
  delete inputs.config.events['invoice.paid'];
  delete inputs.snapshot.partner.samples['credits.low'];
  assert.throws(
    () => buildOutputs(inputs),
    (error) => {
      assert.match(error.message, /The gateway's events and scripts\/webhook-docs\.config\.json do not agree/);
      assert.match(error.message, /has no entry for it/);
      assert.match(error.message, /no sample of the data of "credits\.low"/);
      return true;
    }
  );
});

// --- The reference ----------------------------------------------------------------------------------------------------------

test('the reference is an OpenAPI 3.1 description with a webhook for every event, the two of MCP Events last', () => {
  const inputs = cloneRealInputs();
  const reference = buildReference(inputs);

  assert.equal(reference.openapi, '3.1.0');
  assert.deepEqual(Object.keys(reference.webhooks), [...inputs.snapshot.partner.events.map((event) => event.type), 'submission.created', 'verification']);

  const tagNames = new Set(reference.tags.map((tag) => tag.name));
  for (const [key, webhook] of Object.entries(reference.webhooks)) {
    assert.ok(webhook.post.operationId && webhook.post.summary, `${key} has an operation id and a summary`);
    assert.equal(webhook.post.tags.length, 1);
    assert.ok(tagNames.has(webhook.post.tags[0]), `${key} is in a tag the reference lists`);
    assert.ok(webhook.post.responses['200'] && webhook.post.responses.default, `${key} says how to answer`);
    // A delivery can be answered with 410 to end it; the check of an address is not a delivery
    assert.equal('410' in webhook.post.responses, key !== 'verification', `${key} and the answer 410`);
  }
});

test('the tags are the groups that have an event, in the order of the configuration, then MCP Events', () => {
  const inputs = cloneRealInputs();
  inputs.config.groups.nothingHappensHere = { title: 'Empty', tag: 'Empty group', description: 'No event is in it.' };
  const reference = buildReference(inputs);

  const expected = Object.values(inputs.config.groups)
    .filter((group) => group.tag !== 'Empty group')
    .map((group) => group.tag);
  assert.deepEqual(reference.tags.map((tag) => tag.name), [...expected, inputs.config.mcp.tag]);
});

test('every $ref of the reference points at something that is in it', () => {
  const reference = buildReference(cloneRealInputs());
  const pointers = [...JSON.stringify(reference).matchAll(/"\$ref":"(#\/[^"]+)"/g)].map((match) => match[1]);
  assert.ok(pointers.length > 40);
  for (const pointer of pointers) assert.ok(resolvePointer(reference, pointer), `${pointer} is not in the reference`);
});

test('the schemas are the shapes events use, and the data of the MCP event', () => {
  const inputs = cloneRealInputs();
  const reference = buildReference(inputs);
  assert.deepEqual(Object.keys(reference.components.schemas).sort(), [...Object.keys(inputs.config.shapes), 'SubmissionCreatedData'].sort());
});

test('the example next to a schema is one that schema accepts', () => {
  const reference = buildReference(cloneRealInputs());
  for (const [key, webhook] of Object.entries(reference.webhooks)) {
    const { schema, example } = webhook.post.requestBody.content['application/json'];
    const withData = { ...schema, properties: { ...schema.properties } };
    if (schema.properties.data?.$ref) withData.properties.data = resolvePointer(reference, schema.properties.data.$ref);
    assert.deepEqual(findSchemaProblems(example, withData, 'body'), [], `the example of ${key}`);
  }
  const answer = reference.webhooks.verification.post.responses['200'].content['application/json'];
  assert.deepEqual(findSchemaProblems(answer.example, answer.schema, 'answer'), []);
});

test('no call carries a status tag, whether it is a call of a partner or one of MCP events', () => {
  const reference = buildReference(cloneRealInputs());
  for (const [key, webhook] of Object.entries(reference.webhooks)) {
    assert.equal(webhook.post['x-mint'], undefined, key);
  }
  for (const key of ['submission.created', 'verification', 'invoice.paid']) {
    assert.ok(reference.webhooks[key], `${key} is described`);
  }
});

test('the words of the reference carry no status label of a feature that is not finished', () => {
  const reference = buildReference(cloneRealInputs());
  assert.doesNotMatch(JSON.stringify(reference), /\bin preview\b/i);
});

test('the description of an event says how it reaches the partner, and a shared note comes after the notes of the event', () => {
  const inputs = cloneRealInputs();
  const reference = buildReference(inputs);

  const paid = reference.webhooks['invoice.paid'].post.description;
  assert.match(paid, /It is emailed whatever you choose, listed in your dashboard and sent to your webhook\./);
  assert.match(paid, /`webhookEvents` is `null` or lists `invoice\.paid`/);

  const webhookOnly = reference.webhooks['entry.created'].post.description;
  assert.match(webhookOnly, /It goes to your webhook only: it is not emailed and not listed in your dashboard\./);

  const workflow = reference.webhooks['workflow.published'].post.description;
  const sharedNote = inputs.config.sharedNotes.workflow;
  assert.ok(workflow.includes(sharedNote));
  assert.ok(workflow.indexOf(inputs.config.events['workflow.published'].notes) < workflow.indexOf(sharedNote));
});

test('the answers describe the numbers of delivery the snapshot has', () => {
  const reference = buildReference(inputsWithKnownNumbers());

  const partnerAnswers = reference.webhooks['invoice.paid'].post.responses;
  assert.match(partnerAnswers['200'].description, /within 1 second\. Widgetic reads at most 2 KiB/);
  assert.match(partnerAnswers.default.description, /no answer within 1 second.*up to 3 times in all/);

  const mcpAnswers = reference.webhooks['submission.created'].post.responses;
  assert.match(mcpAnswers['200'].description, /within 12 seconds\. Widgetic reads at most 4 KiB/);
  assert.match(mcpAnswers.default.description, /tried again after 2 seconds\. After 4 failed deliveries in a row the subscription is removed/);

  const verification = reference.webhooks.verification.post.description;
  assert.match(verification, /remembered for 2 minutes/);
  assert.match(verification, /Your address has 1 second to answer\./);
});

// --- Pages and snippets -----------------------------------------------------------------------------------------------------

test('everything written comes from the two inputs: the reference, four snippets and a page for each event', () => {
  const inputs = cloneRealInputs();
  const outputs = buildOutputs(inputs);

  const expectedPaths = [OUTPUT_PATHS.reference, ...SNIPPET_OUTPUT_PATHS, ...listEventPages(inputs).map((page) => `${inputs.config.pagesFolder}/${page.slug}.mdx`)];
  assert.deepEqual([...outputs.keys()].sort(), expectedPaths.sort());
  assert.equal(SNIPPET_OUTPUT_PATHS.length, 4);
});

test('the page of an event is front matter that says it is generated and names the entry of the reference', () => {
  const inputs = cloneRealInputs();
  const label = inputs.snapshot.partner.events.find((event) => event.type === 'invoice.paid').label;
  const outputs = buildOutputs(inputs);
  assert.equal(
    outputs.get('api-reference/events/invoice-paid.mdx'),
    ['---', `# ${GENERATED_PAGE_MARKER} from openapi/widgetic-webhooks.json: do not edit.`, `title: ${JSON.stringify(label)}`, 'openapi: "openapi/widgetic-webhooks.json webhook invoice.paid"', '---', ''].join('\n')
  );
});

test('the front matter of every page names an event the reference has', () => {
  const inputs = cloneRealInputs();
  const outputs = buildOutputs(inputs);
  const reference = JSON.parse(outputs.get(OUTPUT_PATHS.reference));
  let pageCount = 0;
  for (const [relativePath, text] of outputs) {
    if (!relativePath.startsWith(`${inputs.config.pagesFolder}/`)) continue;
    pageCount += 1;
    const [, key] = /^openapi: "openapi\/widgetic-webhooks\.json webhook ([^"]+)"$/m.exec(text);
    assert.ok(key in reference.webhooks, `${relativePath} names ${key}`);
    assert.ok(text.includes(GENERATED_PAGE_MARKER), `${relativePath} says that it is generated`);
  }
  assert.equal(pageCount, Object.keys(reference.webhooks).length);
});

test('the table of events has a row for each event, in its group, with a link to its page', () => {
  const inputs = cloneRealInputs();
  inputs.config.groups.nothingHappensHere = { title: 'Empty group', tag: 'Empty', description: 'No event is in it.' };
  const snippet = buildOutputs(inputs).get(OUTPUT_PATHS.partnerEvents);

  assert.ok(!snippet.includes('Empty group'), 'a group without an event has no section');
  for (const definition of inputs.snapshot.partner.events) {
    const row = snippet.split('\n').find((line) => line.startsWith(`| [\`${definition.type}\`]`));
    assert.ok(row, `a row for ${definition.type}`);
    assert.ok(row.includes(`(/${inputs.config.pagesFolder}/${definition.type.replace(/[._]/g, '-')})`), row);
    assert.ok(row.endsWith(`| ${describeEmail(definition)} |`), row);
  }
  const headings = [...snippet.matchAll(/^### (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(headings, Object.values(inputs.config.groups).filter((group) => group.title !== 'Empty group').map((group) => group.title));
});

test('the table of tries has a row for each attempt, with the time since the event added up', () => {
  const snippet = buildOutputs(inputsWithKnownNumbers()).get(OUTPUT_PATHS.partnerRetries);
  const rows = snippet.split('\n').filter((line) => /^\| \d /.test(line));
  assert.deepEqual(rows, [
    '| 1 | When the event is told | At once |',
    '| 2 | 1 minute after attempt 1 failed | 1 minute |',
    '| 3 | 5 minutes after attempt 2 failed | 6 minutes |',
  ]);
});

test('the limits of MCP Events are said from the snapshot, in the units a reader uses', () => {
  const snippet = buildOutputs(inputsWithKnownNumbers()).get(OUTPUT_PATHS.mcpLimits);
  const expectedRows = [
    '| Subscriptions | 9 for one account, and 3 for one widget |',
    '| How long a subscription lasts | 1 day unless you ask for another with `ttlMs`: at least 1 minute, at most 2 days. `refreshBefore` in the answer says when it ends |',
    '| Time your address has to answer | 12 seconds for an event, 1 second for the verification call |',
    '| Tries for an event | The first, and 1 retry after 2 seconds |',
    '| Failed deliveries that end a subscription | 4 in a row (a delivery fails when the first try and every retry failed) |',
    '| Events for one subscription | At most 11 a minute; more are dropped, not queued |',
    '| Size of a call | At most 1000 bytes; a call is much smaller |',
    '| Size of your answer | Widgetic reads at most 4 KiB of it |',
    '| Your secret | `whsec_` and a base64 key of 16 to 32 bytes. A new secret on an existing subscription is used at once, and the old one signs beside it for 1 minute 30 seconds |',
    '| The log of events | Kept 1 day. One `events/subscribe` sends at most 40 missed events again, and `events/poll` returns at most 30 |',
  ];
  for (const row of expectedRows) assert.ok(snippet.includes(row), `the table has the row: ${row}`);
});

test('the numbers snippet gives each sentence its number, said the way the sentence needs it', () => {
  const values = readNumberValues(buildOutputs(inputsWithKnownNumbers()).get(OUTPUT_PATHS.numbers));

  assert.deepEqual(values.partnerWebhook, {
    attempts: 3,
    retries: 2,
    timeout: '1 second',
    maxReply: '2 KiB',
    maxUrlLength: 123,
    maxRecipients: 2,
    testEventsPerMinute: 7,
    replaysPerMinute: 8,
    secretOverlap: '1 hour',
    retryDelays: '1 minute and 5 minutes',
    retryWindow: '6 minutes',
  });
  assert.deepEqual(values.mcpWebhook, {
    subscriptionsPerAccount: 9,
    subscriptionsPerWidget: 3,
    defaultLifetime: '1 day',
    minLifetime: '1 minute',
    maxLifetime: '2 days',
    deliveryTimeout: '12 seconds',
    verifyTimeout: '1 second',
    verificationCache: '2 minutes',
    retryDelays: '2 seconds',
    retries: 1,
    dropAfterFailedDeliveries: 4,
    eventsPerMinute: 11,
    maxBody: '1000 bytes',
    maxReply: '4 KiB',
    minSecretBytes: 16,
    maxSecretBytes: 32,
    secretOverlap: '1 minute 30 seconds',
    logRetention: '1 day',
    maxEventsPerReplay: 40,
    maxEventsPerPage: 30,
  });
});

test('the time a partner webhook is tried for is the total of its pauses: whole hours from two on, the exact time below', () => {
  const retryWindowFor = (retryDelaysSeconds) => {
    const inputs = cloneRealInputs();
    inputs.snapshot.partner.delivery.retryDelaysSeconds = retryDelaysSeconds;
    return readNumberValues(buildOutputs(inputs).get(OUTPUT_PATHS.numbers)).partnerWebhook.retryWindow;
  };

  const real = cloneRealInputs().snapshot.partner.delivery.retryDelaysSeconds;
  const realTotal = real.reduce((sum, seconds) => sum + seconds, 0);
  assert.equal(retryWindowFor(real), `about ${Math.round(realTotal / 3600)} hours`);

  assert.equal(retryWindowFor([60, 300]), '6 minutes');
  assert.equal(retryWindowFor([3600]), '1 hour');
  assert.equal(retryWindowFor([3600, 1800]), 'about 2 hours', '1.5 hours is rounded up to two');
  assert.equal(retryWindowFor([5400, 5400, 7200]), 'about 5 hours');
  assert.equal(retryWindowFor([1800, 1500]), '55 minutes');
});

test('every generated file says that it is generated, and what from', () => {
  const outputs = buildOutputs(cloneRealInputs());
  for (const snippetPath of SNIPPET_OUTPUT_PATHS) {
    const text = outputs.get(snippetPath);
    assert.ok(text.startsWith('{/* Generated by `npm run sync-webhook-docs`'), snippetPath);
    assert.ok(text.includes('do not edit'), snippetPath);
    assert.ok(text.endsWith('\n'), `${snippetPath} ends with a line break`);
  }
  assert.ok(outputs.get(OUTPUT_PATHS.reference).endsWith('}\n'));
});

// --- The snapshot -----------------------------------------------------------------------------------------------------------

test('the snapshot is JSON with a comment that says not to edit it, and the file in the repository is in exactly that format', () => {
  const { snapshot } = readInputs(DOCS_ROOT);
  const text = serializeSnapshot({ partner: snapshot.partner, mcp: snapshot.mcp });

  const parsed = JSON.parse(text);
  assert.deepEqual(Object.keys(parsed), ['_comment', 'partner', 'mcp']);
  assert.match(parsed._comment, /do not edit/);
  assert.ok(text.endsWith('}\n'));
  assert.equal(text, fs.readFileSync(path.join(DOCS_ROOT, INPUT_PATHS.snapshot), 'utf8'));
});

test('inputs that are not there are an error that says what to run', () => {
  return withFolder(
    () => fs.mkdtempSync(path.join(require('os').tmpdir(), 'widgetic-no-snapshot-')),
    (emptyRoot) => {
      assert.throws(() => readInputs(emptyRoot), /openapi\/webhook-events\.json does not exist yet: run npm run sync-webhook-docs/);
      writeTextFile(emptyRoot, INPUT_PATHS.snapshot, '{}');
      assert.throws(() => readInputs(emptyRoot), /Could not read scripts\/webhook-docs\.config\.json/);
      writeTextFile(emptyRoot, INPUT_PATHS.config, '{ not json');
      assert.throws(() => readInputs(emptyRoot), /Could not read scripts\/webhook-docs\.config\.json: /);
    }
  );
});

// --- The disk ---------------------------------------------------------------------------------------------------------------

test('what is on disk is compared with what the inputs produce: a file that differs, one that is missing, a page nobody needs', async () => {
  await withFolder(makeScratchDocs, (docsRoot) => {
    const inputs = readInputs(docsRoot);
    const outputs = buildOutputs(inputs);
    assert.deepEqual(compareOutputsWithDisk(outputs, inputs.config, docsRoot), { stale: [], missing: [], leftOver: [] });

    fs.appendFileSync(path.join(docsRoot, OUTPUT_PATHS.mcpLimits), 'edited by hand');
    fs.rmSync(path.join(docsRoot, OUTPUT_PATHS.reference));
    writeTextFile(docsRoot, 'api-reference/events/old-event.mdx', `---\n# ${GENERATED_PAGE_MARKER}: do not edit.\ntitle: "Old"\n---\n`);
    writeTextFile(docsRoot, 'api-reference/events/hand-written.mdx', '---\ntitle: "Written by a person"\n---\n');

    assert.deepEqual(compareOutputsWithDisk(outputs, inputs.config, docsRoot), {
      stale: [OUTPUT_PATHS.mcpLimits],
      missing: [OUTPUT_PATHS.reference],
      leftOver: ['api-reference/events/old-event.mdx'],
    });
  });
});

test('writing puts back what differs, removes the page of an event that is gone and leaves a page a person wrote', async () => {
  await withFolder(makeScratchDocs, (docsRoot) => {
    const inputs = readInputs(docsRoot);
    const outputs = buildOutputs(inputs);

    fs.appendFileSync(path.join(docsRoot, OUTPUT_PATHS.mcpLimits), 'edited by hand');
    fs.rmSync(path.join(docsRoot, 'api-reference/events/invoice-paid.mdx'));
    writeTextFile(docsRoot, 'api-reference/events/old-event.mdx', `---\n# ${GENERATED_PAGE_MARKER}: do not edit.\n---\n`);
    writeTextFile(docsRoot, 'api-reference/events/hand-written.mdx', '---\ntitle: "Written by a person"\n---\n');

    const result = writeOutputs(outputs, inputs.config, docsRoot);
    assert.deepEqual([...result.written].sort(), [OUTPUT_PATHS.mcpLimits, 'api-reference/events/invoice-paid.mdx'].sort());
    assert.deepEqual(result.removed, ['api-reference/events/old-event.mdx']);
    assert.equal(result.unchanged.length, outputs.size - 2);
    assert.ok(fs.existsSync(path.join(docsRoot, 'api-reference/events/hand-written.mdx')));
    assert.ok(!fs.existsSync(path.join(docsRoot, 'api-reference/events/old-event.mdx')));

    // A second run has nothing left to do
    const secondRun = writeOutputs(outputs, inputs.config, docsRoot);
    assert.deepEqual(secondRun, { written: [], unchanged: [...outputs.keys()], removed: [] });
  });
});

test('only the pages that say they are generated are listed as generated, and a folder that is not there has none', async () => {
  await withFolder(makeScratchDocs, (docsRoot) => {
    const inputs = readInputs(docsRoot);
    writeTextFile(docsRoot, 'api-reference/events/hand-written.mdx', '---\ntitle: "Written by a person"\n---\n');
    const generated = listGeneratedEventPages(inputs.config, docsRoot);
    assert.equal(generated.length, listEventPages(inputs).length);
    assert.ok(!generated.includes('api-reference/events/hand-written.mdx'));
    assert.deepEqual(listGeneratedEventPages({ ...inputs.config, pagesFolder: 'no/such/folder' }, docsRoot), []);
  });
});
