'use strict';

/**
 * Tests for the overlay of the API reference (`scripts/lib/openApiOverlay.js`), which `build-openapi-overlay.js`, `sync-openapi.js` and
 * `check-openapi-drift.js` use.
 *
 * Run with: node --test scripts/__tests__/openApiOverlay.test.js
 *
 * The overlay is written by a generator and judged by applying it, so what is tested is the pair: each rule is shown with a description or a
 * config that breaks it, and the message the maintainer would read is asserted. The last tests run on the real files, so a spec that
 * comes in with an endpoint nobody titled fails here before it reaches the docs.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  PUBLIC_EMBED_SERVER_URL,
  applyOverlay,
  buildOverlay,
  findConfigProblems,
  findOverlayProblems,
  getOperationTarget,
  parseJsonPath,
  quoteMemberName,
  selectNodes,
  serializeOverlay,
  withAccessLevelFixes,
} = require('../lib/openApiOverlay');
const { CONFIG_PATH, OVERLAY_PATH, SPEC_PATH, checkOverlayFile, generateOverlay } = require('../lib/openApiOverlayFiles');
const { listSpecOperations } = require('../lib/navigationCoverage');

/** A description the size of a test: one user, one partner and one public endpoint, and the five security schemes the gateway writes. */
function smallSpecification() {
  const gatewaySecurity = [{ ApiKeyAuth: [] }, { BearerAuth: [] }];
  return {
    openapi: '3.0.0',
    info: { title: 'Widgetic API Gateway', version: '1.0.0', description: 'API documentation for the Widgetic API Gateway' },
    servers: [{ url: 'https://api.widgetic.com/v1', description: 'Development server', variables: { env: { default: 'development' } } }],
    tags: [],
    paths: {
      '/widgets': {
        get: { operationId: 'getWidgets', summary: 'Get widgets', tags: ['Widgets'], 'x-access-level': 'user', security: gatewaySecurity },
      },
      '/partners/{partnerId}/contract': {
        get: { operationId: 'getPartnerContract', summary: 'Get contract', tags: ['Partners'], 'x-access-level': 'partner', security: gatewaySecurity },
      },
      '/embed/compositions/{compositionId}': {
        get: { operationId: 'getPublicCompositionEmbed', summary: 'Embed', tags: ['Public Embed'], 'x-access-level': 'public' },
      },
    },
    components: {
      securitySchemes: {
        apiKeyAuth: { type: 'http', scheme: 'bearer' },
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'Authorization' },
        webhookSignature: { type: 'apiKey', in: 'header', name: 'X-Webhook-Signature' },
      },
    },
  };
}

function smallConfig() {
  return {
    info: { title: 'Widgetic API', description: 'Create, publish and embed widgets.', contact: { name: 'Widgetic developer support', url: 'https://docs.widgetic.com' } },
    externalDocs: { description: 'Developer documentation', url: 'https://docs.widgetic.com' },
    serverDescription: 'Production server',
    securitySchemes: {
      user: { name: 'bearerAuth', bearerFormat: 'API key', description: 'Send your API key as a bearer token.' },
      partner: { name: 'partnerAuth', bearerFormat: 'Partner key', description: 'For partners: send a partner key as a bearer token.' },
    },
    tags: { Widgets: 'Reusable pieces.', Partners: 'Run Widgetic for your customers.', 'Public Embed': 'What a published widget calls.' },
    endpointTitles: { getWidgets: 'List widgets', getPartnerContract: 'Get a partner contract', getPublicCompositionEmbed: 'Resolve a composition embed' },
  };
}

function findAction(overlay, target) {
  return overlay.actions.filter((action) => action.target === target);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// JSONPath
// ---------------------------------------------------------------------------------------------------------------------------------

test('an operation is targeted by its path in quotes, so a path with braces and slashes is one name', () => {
  assert.equal(getOperationTarget('/compositions/{compositionId}', 'GET'), "$.paths['/compositions/{compositionId}'].get");
  assert.equal(quoteMemberName("it's"), "['it\\'s']");
});

test('the JSONPath the overlay uses is read into names, positions and wildcards', () => {
  assert.deepEqual(parseJsonPath("$.paths['/a/{id}'].get"), [
    { kind: 'member', name: 'paths' },
    { kind: 'member', name: '/a/{id}' },
    { kind: 'member', name: 'get' },
  ]);
  assert.deepEqual(parseJsonPath('$.servers[0].variables'), [
    { kind: 'member', name: 'servers' },
    { kind: 'index', index: 0 },
    { kind: 'member', name: 'variables' },
  ]);
  assert.deepEqual(parseJsonPath('$.paths[*][*].security'), [
    { kind: 'member', name: 'paths' },
    { kind: 'wildcard' },
    { kind: 'wildcard' },
    { kind: 'member', name: 'security' },
  ]);
  assert.deepEqual(parseJsonPath('$'), []);
});

test('a JSONPath the tests cannot follow is refused, instead of selecting nothing and passing', () => {
  assert.throws(() => parseJsonPath('paths.a'), /must start with \$/);
  assert.throws(() => parseJsonPath('$..security'), /uses syntax this overlay does not/);
  assert.throws(() => parseJsonPath('$.paths[?(@.get)]'), /uses syntax this overlay does not/);
  assert.throws(() => parseJsonPath("$.paths['/a"), /never closed/);
});

test('a selection finds the nodes that exist and none of the others', () => {
  const document = { paths: { '/a': { get: { security: [1] }, post: {} }, '/b': { get: { security: [2] } } } };
  assert.equal(selectNodes(document, '$.paths[*][*].security').length, 2);
  assert.equal(selectNodes(document, "$.paths['/a'].post.security").length, 0);
  assert.equal(selectNodes(document, '$.paths.*').length, 2);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Applying an overlay
// ---------------------------------------------------------------------------------------------------------------------------------

test('an update merges objects, adds to a list and replaces a value, and the description it is applied to is left alone', () => {
  const original = { info: { title: 'Old', contact: { name: 'A' } }, tags: [{ name: 'One' }], count: 1 };
  const snapshot = JSON.stringify(original);
  const { result, problems } = applyOverlay(original, {
    actions: [
      { target: '$.info', update: { title: 'New', contact: { email: 'a@b.c' } } },
      { target: '$.tags', update: { name: 'Two' } },
      { target: '$', update: { count: 2 } },
    ],
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(result, { info: { title: 'New', contact: { name: 'A', email: 'a@b.c' } }, tags: [{ name: 'One' }, { name: 'Two' }], count: 2 });
  assert.equal(JSON.stringify(original), snapshot);
});

test('a removal deletes members and list items, and the items of one list go from the end', () => {
  const { result, problems } = applyOverlay(
    { a: { variables: { x: 1 }, keep: true }, list: [1, 2, 3] },
    { actions: [{ target: '$.a.variables', remove: true }, { target: '$.list[*]', remove: true }] },
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(result, { a: { keep: true }, list: [] });
});

test('an action that finds nothing is a problem here, though Mintlify would skip it without a word', () => {
  const { problems } = applyOverlay({ info: {} }, { actions: [{ target: '$.servers[0]', description: 'One production server', update: { description: 'x' } }] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /action 1 \(One production server\) targets \$\.servers\[0\], which the specification does not have/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Building the overlay
// ---------------------------------------------------------------------------------------------------------------------------------

test('an overlay built for a description does what the reference expects of it', () => {
  const spec = smallSpecification();
  const config = smallConfig();
  const overlay = buildOverlay({ spec, config });

  assert.equal(overlay.overlay, '1.0.0');
  assert.equal('extends' in overlay, false, 'extends would only turn auto-discovery on');
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);

  const { result } = applyOverlay(spec, overlay);
  assert.equal(result.info.title, 'Widgetic API');
  assert.equal(result.info.version, '1.0.0', 'the version is the gateway\'s');
  assert.equal(result.servers[0].description, 'Production server');
  assert.equal(result.servers[0].variables, undefined);
  assert.deepEqual(Object.keys(result.components.securitySchemes).sort(), ['bearerAuth', 'partnerAuth'], 'the five schemes of the gateway are replaced by one for each kind of key');
  assert.deepEqual(result.components.securitySchemes.bearerAuth, { type: 'http', scheme: 'bearer', bearerFormat: 'API key', description: 'Send your API key as a bearer token.' });
  assert.equal(result.components.securitySchemes.partnerAuth.bearerFormat, 'Partner key');
  assert.deepEqual(result.tags.map((tag) => tag.name), ['Widgets', 'Partners', 'Public Embed']);
});

test('each endpoint gets its title and the one security scheme of its access level, so the page says which key it takes', () => {
  const spec = smallSpecification();
  const { result } = applyOverlay(spec, buildOverlay({ spec, config: smallConfig() }));

  const widgets = result.paths['/widgets'].get;
  assert.deepEqual(widgets['x-mint'], { metadata: { title: 'List widgets' } });
  assert.deepEqual(widgets.security, [{ bearerAuth: [] }]);

  const contract = result.paths['/partners/{partnerId}/contract'].get;
  assert.deepEqual(contract['x-mint'], { metadata: { title: 'Get a partner contract' } });
  assert.deepEqual(contract.security, [{ partnerAuth: [] }]);
});

test('a public endpoint asks for no key and is served without the version prefix', () => {
  const spec = smallSpecification();
  const { result } = applyOverlay(spec, buildOverlay({ spec, config: smallConfig() }));
  const embed = result.paths['/embed/compositions/{compositionId}'].get;
  assert.equal(embed.security, undefined);
  assert.deepEqual(embed.servers, [{ url: PUBLIC_EMBED_SERVER_URL, description: 'Production server' }]);
  assert.equal(PUBLIC_EMBED_SERVER_URL, 'https://api.widgetic.com');
  assert.equal(result.paths['/widgets'].get.servers, undefined);
});

test('the badge of an access level is the pill beside its endpoints, and the usual level has none', () => {
  const spec = smallSpecification();
  const config = { ...smallConfig(), badges: { partner: 'Partner key', public: 'No key' } };
  const overlay = buildOverlay({ spec, config });
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);

  const { result } = applyOverlay(spec, overlay);
  assert.deepEqual(result.paths['/partners/{partnerId}/contract'].get['x-mint'].metadata, { title: 'Get a partner contract', tag: 'Partner key' });
  assert.deepEqual(result.paths['/embed/compositions/{compositionId}'].get['x-mint'].metadata, { title: 'Resolve a composition embed', tag: 'No key' });
  assert.deepEqual(result.paths['/widgets'].get['x-mint'].metadata, { title: 'List widgets' }, 'an organisation key opens most of the API: no pill');
});

test('the gateway\'s schemes are removed before the docs\' own are added, because the actions run in order and one name is in both', () => {
  const overlay = buildOverlay({ spec: smallSpecification(), config: smallConfig() });
  const targets = overlay.actions.map((action) => action.target);
  assert.ok(targets.indexOf('$.paths[*][*].security') < targets.indexOf("$.paths['/widgets'].get"));
  assert.ok(targets.indexOf("$.components.securitySchemes['bearerAuth']") < targets.indexOf('$.components.securitySchemes'));
});

test('the file is two-space JSON with a final newline, so rebuilding it shows no diff', () => {
  const overlay = buildOverlay({ spec: smallSpecification(), config: smallConfig() });
  const text = serializeOverlay(overlay);
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(JSON.parse(text), overlay);
  assert.equal(text, serializeOverlay(buildOverlay({ spec: smallSpecification(), config: smallConfig() })));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// What is refused
// ---------------------------------------------------------------------------------------------------------------------------------

test('an endpoint without a title is named, with the line to add and what the gateway calls it', () => {
  const config = smallConfig();
  delete config.endpointTitles.getWidgets;
  const problems = findConfigProblems({ spec: smallSpecification(), config });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /GET \/widgets \(getWidgets\) has no title: add "getWidgets" to endpointTitles in scripts\/openapi-overlay\.config\.json \(the gateway calls it "Get widgets"\)/);
  assert.throws(() => buildOverlay({ spec: smallSpecification(), config }), /The overlay cannot be built/);
});

test('a title has to start with a verb', () => {
  const config = smallConfig();
  config.endpointTitles.getWidgets = 'Widgets list';
  const [problem] = findConfigProblems({ spec: smallSpecification(), config });
  assert.match(problem, /The title "Widgets list" of getWidgets starts with "Widgets", not a verb/);
});

test('two endpoints cannot share a title, because the sidebar would show the same line twice', () => {
  const config = smallConfig();
  config.endpointTitles.getPartnerContract = 'List widgets';
  const problems = findConfigProblems({ spec: smallSpecification(), config });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /The title "List widgets" belongs to both getWidgets and getPartnerContract/);
});

test('a title for an endpoint the description no longer has is reported as left over', () => {
  const config = smallConfig();
  config.endpointTitles.deleteEverything = 'Delete everything';
  assert.match(findConfigProblems({ spec: smallSpecification(), config }).join('\n'), /endpointTitles has "deleteEverything", which the specification does not have/);
});

test('every tag is described and no description is left over', () => {
  const config = smallConfig();
  delete config.tags.Widgets;
  config.tags.Gone = 'No endpoint uses this.';
  const problems = findConfigProblems({ spec: smallSpecification(), config }).join('\n');
  assert.match(problems, /The tag "Widgets" has no description/);
  assert.match(problems, /tags describes "Gone", which no operation uses/);
});

test('every access level that takes a key needs a security scheme with a name and a description', () => {
  const config = smallConfig();
  assert.deepEqual(findConfigProblems({ spec: smallSpecification(), config }), []);
  delete config.securitySchemes.partner;
  assert.match(findConfigProblems({ spec: smallSpecification(), config }).join('\n'), /No security scheme for the access level "partner": add securitySchemes\.partner/);

  const withoutDescription = smallConfig();
  delete withoutDescription.securitySchemes.user.description;
  assert.match(findConfigProblems({ spec: smallSpecification(), config: withoutDescription }).join('\n'), /No security scheme for the access level "user"/);
});

test('two access levels cannot share a scheme, because the page could not say which key an endpoint takes', () => {
  const config = smallConfig();
  config.securitySchemes.partner.name = 'bearerAuth';
  assert.match(findConfigProblems({ spec: smallSpecification(), config }).join('\n'), /The access levels "user" and "partner" share the security scheme "bearerAuth"/);
});

test('a scheme for an access level that no endpoint takes a key for is reported as left over', () => {
  const config = smallConfig();
  config.securitySchemes.public = { name: 'publicAuth', description: 'No key is needed.' };
  assert.match(findConfigProblems({ spec: smallSpecification(), config }).join('\n'), /securitySchemes describes "public", which no endpoint that takes a key has/);
});

test('a badge for an access level no endpoint has is reported as left over, and one too long for the sidebar is refused', () => {
  const config = { ...smallConfig(), badges: { partner: 'Partner key', admin: 'Staff key' } };
  assert.match(findConfigProblems({ spec: smallSpecification(), config }).join('\n'), /badges has "admin", which no endpoint has as its access level/);

  const tooLong = { ...smallConfig(), badges: { partner: 'The key of a partner that has a contract' } };
  assert.match(findConfigProblems({ spec: smallSpecification(), config: tooLong }).join('\n'), /The badge of "partner" must be a few words/);

  const empty = { ...smallConfig(), badges: { partner: '  ' } };
  assert.match(findConfigProblems({ spec: smallSpecification(), config: empty }).join('\n'), /The badge of "partner" must be a few words/);
});

test('a description without security schemes cannot be given the docs\' own', () => {
  const spec = smallSpecification();
  delete spec.components;
  assert.match(findConfigProblems({ spec, config: smallConfig() }).join('\n'), /no components\.securitySchemes for the overlay to replace/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Judging an overlay that was edited by hand or built for another description
// ---------------------------------------------------------------------------------------------------------------------------------

test('an overlay that leaves a scheme of the gateway in place is caught, because the playground would offer it', () => {
  const spec = smallSpecification();
  const config = smallConfig();
  const overlay = buildOverlay({ spec, config });
  overlay.actions = overlay.actions.filter((action) => action.target !== "$.components.securitySchemes['ApiKeyAuth']");
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /The result has the security schemes .*ApiKeyAuth.*; it should have exactly bearerAuth, partnerAuth/);
});

test('an endpoint that names two schemes is caught, because the playground shows two alternatives as a choice', () => {
  const spec = smallSpecification();
  const config = smallConfig();
  const overlay = buildOverlay({ spec, config });
  const [widgetsAction] = findAction(overlay, "$.paths['/widgets'].get");
  widgetsAction.update.security = [{ bearerAuth: [] }, { partnerAuth: [] }];
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /GET \/widgets should name only bearerAuth/);
});

test('a partner endpoint that names the scheme of the other level is caught', () => {
  const spec = smallSpecification();
  const config = smallConfig();
  const overlay = buildOverlay({ spec, config });
  const [contractAction] = findAction(overlay, "$.paths['/partners/{partnerId}/contract'].get");
  contractAction.update.security = [{ bearerAuth: [] }];
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /GET \/partners\/\{partnerId\}\/contract should name only partnerAuth/);
});

test('an overlay that no longer fits the description is caught at the action that finds nothing', () => {
  const spec = smallSpecification();
  const config = smallConfig();
  const overlay = buildOverlay({ spec, config });
  delete spec.paths['/widgets'];
  const problems = findOverlayProblems({ spec, overlay, config });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /getWidgets\) targets \$\.paths\['\/widgets'\]\.get, which the specification does not have/);
});

test('a badge that is missing, or that is on an endpoint of another level, is caught after the overlay is applied', () => {
  const spec = smallSpecification();
  const config = { ...smallConfig(), badges: { partner: 'Partner key' } };
  const overlay = buildOverlay({ spec, config });

  const [contractAction] = findAction(overlay, "$.paths['/partners/{partnerId}/contract'].get");
  delete contractAction.update['x-mint'].metadata.tag;
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /GET \/partners\/\{partnerId\}\/contract should carry the badge "Partner key" \(it carries none\)/);

  contractAction.update['x-mint'].metadata.tag = 'Partner key';
  const [widgetsAction] = findAction(overlay, "$.paths['/widgets'].get");
  widgetsAction.update['x-mint'].metadata.tag = 'Partner key';
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /GET \/widgets should carry no badge \(it carries "Partner key"\)/);
});

test('an endpoint a hand edit left without a title is caught after the overlay is applied', () => {
  const spec = smallSpecification();
  const config = smallConfig();
  const overlay = buildOverlay({ spec, config });
  const [widgetsAction] = findAction(overlay, "$.paths['/widgets'].get");
  delete widgetsAction.update['x-mint'];
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /GET \/widgets has no title after the overlay/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Sentences the reference says in other words
// ---------------------------------------------------------------------------------------------------------------------------------

/** A description in which `GET /widgets` has a text of three sentences, and a config that rewords the middle one. */
function specificationWithText() {
  const spec = smallSpecification();
  spec.paths['/widgets'].get.description = 'Lists widgets. An old sentence. The last one.';
  spec.paths['/widgets'].get.responses = { 403: { description: 'Refused (an old reason)' } };
  return spec;
}

function configWithTextFix(fix) {
  return {
    ...smallConfig(),
    textFixes: [{ why: 'The old sentence says what is not true', target: "$.paths['/widgets'].get", field: 'description', from: 'An old sentence.', to: 'A new sentence.', ...fix }],
  };
}

test('a sentence the reference says in other words is set in one action, with the whole new text', () => {
  const spec = specificationWithText();
  const config = configWithTextFix({});
  const overlay = buildOverlay({ spec, config });

  const textActions = findAction(overlay, "$.paths['/widgets'].get").filter((action) => action.update && action.update.description !== undefined);
  assert.equal(textActions.length, 1);
  assert.deepEqual(textActions[0].update, { description: 'Lists widgets. A new sentence. The last one.' });
  assert.match(textActions[0].description, /The old sentence says what is not true/);

  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);
  const { result } = applyOverlay(spec, overlay);
  assert.equal(result.paths['/widgets'].get.description, 'Lists widgets. A new sentence. The last one.');
  assert.equal(spec.paths['/widgets'].get.description, 'Lists widgets. An old sentence. The last one.', 'the description the gateway wrote is left alone');
});

test('two fixes of one text are made one after the other and set once, and a fix can target a response', () => {
  const spec = specificationWithText();
  const config = configWithTextFix({});
  config.textFixes.push({ why: 'The last one is not true either', target: "$.paths['/widgets'].get", field: 'description', from: 'The last one.', to: 'The new end.' });
  config.textFixes.push({ why: 'The reason is gone', target: "$.paths['/widgets'].get.responses['403']", field: 'description', from: '(an old reason)', to: '(a new reason)' });
  const overlay = buildOverlay({ spec, config });

  const { result } = applyOverlay(spec, overlay);
  assert.equal(result.paths['/widgets'].get.description, 'Lists widgets. A new sentence. The new end.');
  assert.equal(result.paths['/widgets'].get.responses['403'].description, 'Refused (a new reason)');
  assert.equal(findAction(overlay, "$.paths['/widgets'].get").filter((action) => action.update && action.update.description !== undefined).length, 1);
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);
});

test('the new words are written as they are, even when they hold what a replacement would read as a pattern', () => {
  const spec = specificationWithText();
  const config = configWithTextFix({ to: 'It costs $& or $1 dollars.' });
  const overlay = buildOverlay({ spec, config });
  const { result } = applyOverlay(spec, overlay);
  assert.equal(result.paths['/widgets'].get.description, 'Lists widgets. It costs $& or $1 dollars. The last one.');
});

test('a fix whose words the gateway no longer writes is reported, so it is removed once the gateway is corrected', () => {
  const spec = specificationWithText();
  spec.paths['/widgets'].get.description = 'Lists widgets. A new sentence. The last one.';
  const problems = findConfigProblems({ spec, config: configWithTextFix({}) });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /replaces words that \$\.paths\['\/widgets'\]\.get no longer has in its "description"/);
  assert.match(problems[0], /remove it from textFixes/);
  assert.throws(() => buildOverlay({ spec, config: configWithTextFix({}) }), /The overlay cannot be built/);
});

test('a fix has to name one place: words that appear twice, a missing reason and a target that is not a text are refused', () => {
  const spec = specificationWithText();
  spec.paths['/widgets'].get.description = 'An old sentence. An old sentence.';
  assert.match(findConfigProblems({ spec, config: configWithTextFix({}) }).join('\n'), /appear 2 times in the "description"/);

  assert.match(findConfigProblems({ spec: specificationWithText(), config: configWithTextFix({ why: '' }) }).join('\n'), /textFixes\[0\] has no "why"/);
  assert.match(findConfigProblems({ spec: specificationWithText(), config: configWithTextFix({ to: 'An old sentence.' }) }).join('\n'), /replaces text with the same text/);
  assert.match(findConfigProblems({ spec: specificationWithText(), config: configWithTextFix({ field: 'summary' }) }).join('\n'), /no longer has in its "summary"/);
  assert.match(findConfigProblems({ spec: specificationWithText(), config: configWithTextFix({ target: "$.paths['/gone'].get" }) }).join('\n'), /which the specification does not have as one object with a text "description"/);
  assert.match(findConfigProblems({ spec: specificationWithText(), config: { ...smallConfig(), textFixes: 'no' } }).join('\n'), /textFixes must be a list/);
});

test('an overlay that leaves the old words in, or loses the text, is caught after it is applied', () => {
  const spec = specificationWithText();
  const config = configWithTextFix({});
  const overlay = buildOverlay({ spec, config });
  const textAction = findAction(overlay, "$.paths['/widgets'].get").find((action) => action.update && action.update.description !== undefined);

  textAction.update.description = 'Lists widgets. An old sentence. A new sentence. The last one.';
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /still has the old words of "The old sentence says what is not true"/);

  textAction.update.description = 'Lists widgets.';
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /does not have the new words of "The old sentence says what is not true"/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Words the gateway repeats, members the reference leaves out and levels it corrects
// ---------------------------------------------------------------------------------------------------------------------------------

/** A description in which three descriptions end with the same words, and a schema has a field (with its example) that the reference leaves out. */
function specificationWithRepeatedWords() {
  const spec = smallSpecification();
  spec.paths['/widgets'].get.description = 'Lists widgets (`workspaceId`; `personal` no longer names one).';
  spec.paths['/widgets'].get.parameters = [{ name: 'workspaceId', in: 'query', description: 'The workspace; `personal` no longer names one.' }];
  spec.paths['/widgets'].get.responses = { 200: { description: 'Fine.' }, 400: { description: 'A bad id; `personal` no longer names one.' } };
  spec.components.schemas = {
    Widget: {
      type: 'object',
      properties: { id: { type: 'string' }, kind: { type: 'string', description: 'The kind of workspace.' } },
      example: { id: 'w1', kind: 'organization' },
    },
  };
  return spec;
}

function configWithSweep(sweep) {
  return { ...smallConfig(), textSweeps: [{ why: 'The word is not offered any more', from: '; `personal` no longer names one', to: '', ...sweep }] };
}

test('a sweep changes every description that has its words, one action each, and leaves the others alone', () => {
  const spec = specificationWithRepeatedWords();
  const config = configWithSweep({});
  const overlay = buildOverlay({ spec, config });
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);

  const sweepTargets = overlay.actions.filter((action) => /The word is not offered any more/.test(action.description || '')).map((action) => action.target);
  assert.deepEqual(sweepTargets.sort(), ["$.paths['/widgets'].get", "$.paths['/widgets'].get.parameters[0]", "$.paths['/widgets'].get.responses['400']"].sort());

  const { result } = applyOverlay(spec, overlay);
  assert.equal(result.paths['/widgets'].get.description, 'Lists widgets (`workspaceId`).');
  assert.equal(result.paths['/widgets'].get.parameters[0].description, 'The workspace.');
  assert.equal(result.paths['/widgets'].get.responses['400'].description, 'A bad id.');
  assert.equal(result.paths['/widgets'].get.responses['200'].description, 'Fine.');
  assert.match(spec.paths['/widgets'].get.description, /personal/, 'the description the gateway wrote is left alone');
});

test('a sweep and a fix of one text make one action, with both made and both reasons', () => {
  const spec = specificationWithRepeatedWords();
  const config = configWithSweep({});
  config.textFixes = [{ why: 'The verb is old', target: "$.paths['/widgets'].get", field: 'description', from: 'Lists widgets', to: 'Finds widgets' }];
  const overlay = buildOverlay({ spec, config });

  const textActions = findAction(overlay, "$.paths['/widgets'].get").filter((action) => action.update && action.update.description !== undefined);
  assert.equal(textActions.length, 1);
  assert.deepEqual(textActions[0].update, { description: 'Finds widgets (`workspaceId`).' });
  assert.match(textActions[0].description, /The word is not offered any more; The verb is old/);
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);
});

test('the new words of a sweep are written as they are, even when they hold what a replacement would read as a pattern', () => {
  const spec = specificationWithRepeatedWords();
  const { result } = applyOverlay(spec, buildOverlay({ spec, config: configWithSweep({ to: ' costs $& or $1' }) }));
  assert.equal(result.paths['/widgets'].get.description, 'Lists widgets (`workspaceId` costs $& or $1).');
});

test('a sweep that finds its words nowhere is reported, so it is removed once the gateway is corrected', () => {
  const problems = findConfigProblems({ spec: smallSpecification(), config: configWithSweep({}) });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /textSweeps\[0\] \(The word is not offered any more\) sweeps words that no description of the specification has any more/);
  assert.match(problems[0], /remove it from textSweeps/);
  assert.throws(() => buildOverlay({ spec: smallSpecification(), config: configWithSweep({}) }), /The overlay cannot be built/);
});

test('a sweep needs a reason, words to find and words to put there (which may be none), and is refused when it changes nothing', () => {
  const spec = specificationWithRepeatedWords();
  const problemsOf = (config) => findConfigProblems({ spec, config }).join('\n');
  assert.match(problemsOf(configWithSweep({ why: '' })), /textSweeps\[0\] has no "why"/);
  assert.match(problemsOf(configWithSweep({ from: '' })), /textSweeps\[0\] \(The word is not offered any more\) has no "from"/);
  assert.match(problemsOf(configWithSweep({ to: undefined })), /has no "to" \(it may be empty/);
  assert.match(problemsOf(configWithSweep({ from: 'same', to: 'same' })), /replaces text with the same text/);
  assert.match(problemsOf({ ...smallConfig(), textSweeps: 'no' }), /textSweeps must be a list/);
});

test('an overlay that leaves swept words in a description is caught after it is applied', () => {
  const spec = specificationWithRepeatedWords();
  const config = configWithSweep({});
  const overlay = buildOverlay({ spec, config });
  overlay.actions = overlay.actions.filter((action) => action.target !== "$.paths['/widgets'].get.responses['400']");
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /The words of "The word is not offered any more" are still in 1 description after the overlay, the first at \$\.paths\['\/widgets'\]\.get\.responses\['400'\]/);
});

function configWithRemovals() {
  const why = 'Not offered any more';
  return {
    ...smallConfig(),
    removals: [
      { why, target: '$.components.schemas.Widget.properties.kind' },
      { why, target: '$.components.schemas.Widget.example.kind' },
    ],
  };
}

test('a removal takes a member out of the result, after every other action, and the description it is applied to is left alone', () => {
  const spec = specificationWithRepeatedWords();
  const config = configWithRemovals();
  const overlay = buildOverlay({ spec, config });
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);

  const removals = overlay.actions.filter((action) => action.remove === true && /Not offered any more/.test(action.description));
  assert.deepEqual(removals.map((action) => action.target), ['$.components.schemas.Widget.properties.kind', '$.components.schemas.Widget.example.kind']);
  assert.equal(overlay.actions[overlay.actions.length - 1].remove, true, 'the removals come last');

  const { result } = applyOverlay(spec, overlay);
  assert.deepEqual(Object.keys(result.components.schemas.Widget.properties), ['id']);
  assert.deepEqual(result.components.schemas.Widget.example, { id: 'w1' });
  assert.ok('kind' in spec.components.schemas.Widget.properties, 'the description the gateway wrote is left alone');
});

test('a removal of a member the gateway no longer has is reported, so it is removed once the gateway is corrected', () => {
  const spec = specificationWithRepeatedWords();
  delete spec.components.schemas.Widget.properties.kind;
  const problems = findConfigProblems({ spec, config: configWithRemovals() });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /removals\[0\] \(Not offered any more\) removes \$\.components\.schemas\.Widget\.properties\.kind, which the specification no longer has/);
  assert.match(problems[0], /remove it from removals/);
});

test('a removal needs a reason and a target, names a member once, and a target that cannot be followed is refused', () => {
  const spec = specificationWithRepeatedWords();
  const removalWith = (removal) => ({ ...smallConfig(), removals: [{ why: 'x', target: '$.components.schemas.Widget.properties.kind', ...removal }] });
  const problemsOf = (config) => findConfigProblems({ spec, config }).join('\n');
  assert.match(problemsOf(removalWith({ why: '' })), /removals\[0\] has no "why"/);
  assert.match(problemsOf(removalWith({ target: '' })), /removals\[0\] \(x\) has no "target"/);
  assert.match(problemsOf(removalWith({ target: '$..kind' })), /removals\[0\] \(x\): .*uses syntax this overlay does not/);
  assert.match(problemsOf({ ...smallConfig(), removals: 'no' }), /removals must be a list/);
  const twice = { ...smallConfig(), removals: [removalWith({}).removals[0], removalWith({}).removals[0]] };
  assert.match(problemsOf(twice), /removals\[1\] \(x\) removes \$\.components\.schemas\.Widget\.properties\.kind, which an earlier removal removes already/);
});

test('an overlay that leaves a removed member in the result is caught after it is applied', () => {
  const spec = specificationWithRepeatedWords();
  const config = configWithRemovals();
  const overlay = buildOverlay({ spec, config });
  overlay.actions = overlay.actions.filter((action) => action.target !== '$.components.schemas.Widget.example.kind');
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /\$\.components\.schemas\.Widget\.example\.kind is still in the result after the overlay \("Not offered any more"\)/);
});

/** A description with a partner call that the gateway labels as one of any key. */
function specificationWithWronglyLabelledOperation() {
  const spec = smallSpecification();
  spec.paths['/partners/{partnerId}/contract'].post = {
    operationId: 'createPartnerThing',
    summary: 'Create a thing',
    tags: ['Partners'],
    'x-access-level': 'user',
    security: [{ ApiKeyAuth: [] }],
  };
  return spec;
}

function configWithLevelFix(fix) {
  const config = smallConfig();
  config.endpointTitles.createPartnerThing = 'Create a partner thing';
  config.badges = { partner: 'Partner key', public: 'No key' };
  config.accessLevelFixes = [{ why: 'Only a partner can make one', operationId: 'createPartnerThing', from: 'user', to: 'partner', ...fix }];
  return config;
}

test('a call the gateway labels wrongly gets the corrected level: its key, its pill and the level in the description', () => {
  const spec = specificationWithWronglyLabelledOperation();
  const config = configWithLevelFix({});
  const overlay = buildOverlay({ spec, config });
  assert.deepEqual(findOverlayProblems({ spec, overlay, config }), []);

  const { result } = applyOverlay(spec, overlay);
  const corrected = result.paths['/partners/{partnerId}/contract'].post;
  assert.equal(corrected['x-access-level'], 'partner');
  assert.deepEqual(corrected.security, [{ partnerAuth: [] }]);
  assert.deepEqual(corrected['x-mint'].metadata, { title: 'Create a partner thing', tag: 'Partner key' });
  assert.equal(spec.paths['/partners/{partnerId}/contract'].post['x-access-level'], 'user', 'the description the gateway wrote is left alone');

  const untouched = findAction(overlay, "$.paths['/partners/{partnerId}/contract'].get")[0];
  assert.equal('x-access-level' in untouched.update, false, 'a call that is not corrected is not given a level');
});

test('the corrected description is the same one for everything that reads access levels, and leaves the one it is given alone', () => {
  const spec = specificationWithWronglyLabelledOperation();
  const snapshot = JSON.stringify(spec);
  const fixes = configWithLevelFix({}).accessLevelFixes;
  const corrected = withAccessLevelFixes(spec, fixes);
  assert.deepEqual(corrected.problems, []);
  assert.equal(corrected.spec.paths['/partners/{partnerId}/contract'].post['x-access-level'], 'partner');
  assert.equal(JSON.stringify(spec), snapshot);
  assert.equal(withAccessLevelFixes(spec, undefined).spec, spec, 'no fixes: the very description it was given');
});

test('a level fix whose call the gateway has corrected is reported, so it is removed once the gateway says it itself', () => {
  const spec = specificationWithWronglyLabelledOperation();
  spec.paths['/partners/{partnerId}/contract'].post['x-access-level'] = 'partner';
  const problems = findConfigProblems({ spec, config: configWithLevelFix({}) });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /accessLevelFixes\[0\] \(Only a partner can make one\) changes createPartnerThing to "partner", which the gateway says itself now/);
  assert.match(problems[0], /remove it from accessLevelFixes/);
});

test('a level fix has to fit what the gateway says: the level it expects, a call that exists, a reason, and one fix for a call', () => {
  const spec = specificationWithWronglyLabelledOperation();
  const problemsOf = (config, specification = spec) => findConfigProblems({ spec: specification, config }).join('\n');

  const publicSpec = specificationWithWronglyLabelledOperation();
  publicSpec.paths['/partners/{partnerId}/contract'].post['x-access-level'] = 'public';
  assert.match(problemsOf(configWithLevelFix({}), publicSpec), /expects the gateway to say "user" for createPartnerThing, and it says "public"/);

  assert.match(problemsOf(configWithLevelFix({ operationId: 'noSuchCall' })), /names noSuchCall, which the specification does not have/);
  assert.match(problemsOf(configWithLevelFix({ why: '' })), /accessLevelFixes\[0\] has no "why"/);
  assert.match(problemsOf(configWithLevelFix({ from: '' })), /accessLevelFixes\[0\] \(Only a partner can make one\) has no "from"/);
  assert.match(problemsOf(configWithLevelFix({ from: 'partner', to: 'partner' })), /to the one it has/);
  assert.match(problemsOf({ ...configWithLevelFix({}), accessLevelFixes: 'no' }), /accessLevelFixes must be a list/);
  const twice = configWithLevelFix({});
  twice.accessLevelFixes.push({ ...twice.accessLevelFixes[0] });
  assert.match(problemsOf(twice), /accessLevelFixes\[1\] .* names createPartnerThing, which an earlier fix names already/);
});

test('an overlay that leaves a call at the level the gateway gives it is caught after it is applied', () => {
  const spec = specificationWithWronglyLabelledOperation();
  const config = configWithLevelFix({});
  const overlay = buildOverlay({ spec, config });
  const levelAction = findAction(overlay, "$.paths['/partners/{partnerId}/contract'].post")[0];
  levelAction.update['x-access-level'] = 'user';
  assert.match(findOverlayProblems({ spec, overlay, config }).join('\n'), /createPartnerThing has the access level "user" after the overlay, not "partner"/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The real files
// ---------------------------------------------------------------------------------------------------------------------------------

test('every operation of the real description has a title and one of the verbs', () => {
  const { problems } = generateOverlay();
  assert.deepEqual(problems, []);
});

test('the overlay on disk is exactly what the real description and config produce', () => {
  assert.deepEqual(checkOverlayFile(), [], `Run "npm run build-openapi-overlay" to rewrite ${OVERLAY_PATH}`);
});

test('the real overlay puts the Partner key pill on every partner endpoint and the No key pill on every public one', () => {
  const { text } = generateOverlay();
  const overlay = JSON.parse(text);
  // The levels the gateway gives wrongly are the corrected ones (accessLevelFixes), the same as everything else that reads them.
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const correctedSpec = withAccessLevelFixes(JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8')), config.accessLevelFixes).spec;
  const specOperations = listSpecOperations(correctedSpec).filter((operation) => !operation.isExcluded);
  const badgeByOperationId = new Map();
  for (const action of overlay.actions) {
    const metadata = action.update && action.update['x-mint'] && action.update['x-mint'].metadata;
    if (metadata) badgeByOperationId.set(action.description, metadata.tag);
  }
  for (const operation of specOperations) {
    const expected = { partner: 'Partner key', public: 'No key' }[operation.accessLevel];
    assert.equal(badgeByOperationId.get(operation.operationId), expected, `${operation.key} (${operation.accessLevel})`);
  }
  assert.equal(specOperations.filter((operation) => operation.accessLevel === 'partner').length, [...badgeByOperationId.values()].filter((badge) => badge === 'Partner key').length);
});

test('the real overlay titles every operation once', () => {
  const { text } = generateOverlay();
  const overlay = JSON.parse(text);
  const titles = overlay.actions.map((action) => action.update && action.update['x-mint'] && action.update['x-mint'].metadata.title).filter(Boolean);
  const specOperations = listSpecOperations(JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8')));
  assert.equal(titles.length, specOperations.filter((operation) => !operation.isExcluded).length);
  assert.equal(new Set(titles).size, titles.length);
});

test('every call of the Managed Users group takes a partner key in the reference, because only a partner has managed users', () => {
  const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const correctedSpec = withAccessLevelFixes(JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8')), config.accessLevelFixes).spec;
  const managedUserCalls = listSpecOperations(correctedSpec).filter((operation) => operation.tag === 'Managed Users' && !operation.isExcluded);
  assert.ok(managedUserCalls.length >= 18, `only ${managedUserCalls.length} calls are in the group`);
  assert.deepEqual(managedUserCalls.filter((operation) => operation.accessLevel !== 'partner').map((operation) => operation.key), []);
});

test('the reference the real files make speaks of no workspace of one person, no kind of workspace and no canvas with several widgets', () => {
  const spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const overlay = JSON.parse(fs.readFileSync(OVERLAY_PATH, 'utf8'));
  const { result, problems } = applyOverlay(spec, overlay);
  assert.deepEqual(problems, []);

  // Built from parts, like the words of forbiddenText.test.js: the forbidden-text check reads this file too.
  const wordsTheReferenceDoesNotUse = [
    ['personal', 'workspace'].join(' '),
    ['personal', 'project'].join(' '),
    ["person's", 'own', 'workspace'].join(' '),
    ['personal', 'key'].join(' '),
    'workspaceType',
    ['every', 'widget', 'on', 'it'].join(' '),
    ['widgets', 'on', 'this', 'canvas'].join(' '),
    ['secondary', 'widgets'].join(' '),
    ['also', 'holds', 'somebody', "else's", 'widgets'].join(' '),
  ];
  const text = JSON.stringify(result).toLowerCase();
  for (const words of wordsTheReferenceDoesNotUse) {
    assert.ok(!text.includes(words.toLowerCase()), `the reference still says "${words}": add a textFix, a textSweep or a removal to scripts/openapi-overlay.config.json`);
  }
});

test('the reference the real files make lists none of the fields that only Widgetic\'s own apps read, in a schema or in its example, and keeps the ones a developer works with', () => {
  const spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const overlay = JSON.parse(fs.readFileSync(OVERLAY_PATH, 'utf8'));
  const { result, problems } = applyOverlay(spec, overlay);
  assert.deepEqual(problems, []);

  // Where a widget's code is kept, who made a thing and the build the editor follows are for Widgetic's own apps: nothing a developer sends
  // uses them. The gateway marks them `x-internal` so the next description leaves them out; until then these are removals of the config.
  const fieldsOfWidgeticsOwnApps = {
    Widget: ['creatorId', 'shareId', 'jsPath', 'thumbnailSvg', 'repoId', 'databaseId', 'version', 'lastCommitSha', 'projectFolder'],
    Composition: ['creatorId', 'databaseId', 'direct', 'lastEditedBy', 'lastEditedAt'],
    NewComposition: ['creatorId'],
    Canvas: ['creatorId', 'activeOperation'],
  };
  for (const [schemaName, fieldNames] of Object.entries(fieldsOfWidgeticsOwnApps)) {
    const schema = result.components.schemas[schemaName];
    for (const fieldName of fieldNames) {
      assert.equal(schema.properties[fieldName], undefined, `${schemaName} still lists ${fieldName}: add a removal to scripts/openapi-overlay.config.json`);
      assert.equal(schema.example && schema.example[fieldName], undefined, `the example of ${schemaName} still shows ${fieldName}: add a removal for it too`);
    }
  }

  // What a code generation tells its editor is not part of what an operation tells a developer.
  const metadata = result.components.schemas.GetOperationResponse.properties.data.properties.metadata;
  for (const fieldName of ['plan', 'outcome', 'clarification', 'nextSteps', 'codeChanges', 'startedBy', 'stage', 'streamTail', 'thinkingTail']) {
    assert.equal((metadata.properties || {})[fieldName], undefined, `the metadata of an operation still lists ${fieldName}`);
  }
  assert.doesNotMatch(metadata.description, /code generation|clientCapabilities|streamTail|thinkingTail|codeChanges/);

  // The fields a developer reads or controls are still there.
  const fieldsOfDevelopers = {
    Widget: ['id', 'name', 'description', 'type', 'content', 'isPublic', 'isDraft', 'canvasId', 'hasUnpublishedChanges', 'publishedAt', 'organizationId', 'managedUserId', 'createdAt', 'updatedAt'],
    Composition: ['id', 'widgetId', 'name', 'content', 'contentVersion', 'status', 'embedSettings', 'design', 'projectId', 'managedUserId', 'createdAt', 'updatedAt'],
    NewComposition: ['name', 'widgetId', 'content', 'status', 'embedSettings', 'design', 'databaseSchema', 'projectId', 'managedUserId', 'managedUserExternalId'],
    Canvas: ['id', 'persistenceKey', 'canvasContent', 'primaryWidgetId', 'managedUserId', 'createdAt', 'updatedAt'],
  };
  for (const [schemaName, fieldNames] of Object.entries(fieldsOfDevelopers)) {
    for (const fieldName of fieldNames) {
      assert.notEqual(result.components.schemas[schemaName].properties[fieldName], undefined, `${schemaName} lost ${fieldName}, which a developer works with`);
    }
  }
});

test('the reference the real files make says, on every call that names a managed user and on each field and header for it, that only a partner has managed users', () => {
  const spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
  const overlay = JSON.parse(fs.readFileSync(OVERLAY_PATH, 'utf8'));
  const { result, problems } = applyOverlay(spec, overlay);
  assert.deepEqual(problems, []);

  /** The node a `$ref` of the form `#/components/...` points at, or the node itself. */
  const resolveReference = (node) => {
    if (!node || typeof node.$ref !== 'string') return node;
    return node.$ref.replace(/^#\//, '').split('/').reduce((value, key) => (value ? value[key] : undefined), result);
  };
  /** Every property a body schema declares, directly, through a `$ref` or through `allOf`. */
  const bodyProperties = (schemaNode) => {
    const schema = resolveReference(schemaNode);
    const properties = { ...((schema && schema.properties) || {}) };
    for (const part of (schema && schema.allOf) || []) Object.assign(properties, bodyProperties(part));
    return properties;
  };

  // The request-side fields of the calls that are open to every key: a call of partner level says so with its own pill.
  const managedUserFieldNames = new Set(['managedUserId', 'managedUserExternalId']);
  const fields = [];
  for (const pathItem of Object.values(result.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method) || operation['x-access-level'] === 'partner') continue;
      const operationFields = [];
      for (const parameter of operation.parameters || []) {
        const resolved = resolveReference(parameter);
        if (resolved && resolved.in === 'query' && managedUserFieldNames.has(resolved.name)) {
          operationFields.push({ label: `${operation.operationId}: ${resolved.name} (query)`, description: resolved.description || '' });
        }
      }
      const media = Object.values((operation.requestBody && operation.requestBody.content) || {});
      for (const { schema } of media) {
        for (const [name, property] of Object.entries(bodyProperties(schema))) {
          if (managedUserFieldNames.has(name)) {
            operationFields.push({ label: `${operation.operationId}: ${name} (body)`, description: (resolveReference(property) || {}).description || '' });
          }
        }
      }
      if (operationFields.length === 0) continue;
      // The paragraph is wrapped in the gateway's source, so a line break can fall anywhere between two words.
      const operationText = String(operation.description || '').replace(/\s+/g, ' ');
      assert.match(operationText, /only a partner has managed users/i, `${operation.operationId} names a managed user but does not say that only a partner has them`);
      fields.push(...operationFields);
    }
  }
  assert.ok(fields.length >= 17, `only ${fields.length} fields that name a managed user were found`);

  // The released description gives this field no words at all, so there is nothing for a fix to reword: the text of its call says it.
  // The gateway source describes it now; once the release has it, the field has words, this goes and the field is held to the rule too.
  const fieldsWithoutWords = fields.filter((field) => field.description === '').map((field) => field.label);
  assert.deepEqual(
    fieldsWithoutWords,
    ['createCompositionFromWidget: managedUserId (body)'],
    'a field that was missing its description has one now: take it off this list, the rule below holds it',
  );
  assert.deepEqual(
    fields.filter((field) => field.description !== '' && !field.description.includes('Partners only')).map((field) => field.label),
    [],
    'a field that names a managed user must say "Partners only": add a textFix to scripts/openapi-overlay.config.json',
  );

  // The two headers that make a call for one managed user say which key can send them.
  for (const name of ['ManagedUserScopeId', 'ManagedUserScopeExternalId']) {
    const header = result.components.parameters[name];
    assert.match(header.description, /Only a partner's API key can send it/, `${name} does not say who can send it`);
    assert.match(header.description, /MANAGED_USER_SCOPE_NOT_ALLOWED/);
    assert.match(header.description, /MANAGED_USER_NOT_FOUND/);
  }
});
