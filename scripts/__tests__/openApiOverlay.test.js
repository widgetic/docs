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
} = require('../lib/openApiOverlay');
const { OVERLAY_PATH, SPEC_PATH, checkOverlayFile, generateOverlay } = require('../lib/openApiOverlayFiles');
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
  const specOperations = listSpecOperations(JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'))).filter((operation) => !operation.isExcluded);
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
