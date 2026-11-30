'use strict';

/**
 * Tests for the pages' guard against private calls (`scripts/lib/endpointMentions.js`): the documentation is for developers who use their
 * API keys with their own accounts, so a page names only calls of the public API.
 *
 * Run with: node --test scripts/__tests__/endpointMentions.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  findConfigurationProblems,
  findEndpointMentionProblems,
  findMentionedAddresses,
  findMentionedOperations,
  findMentionedPaths,
  listOperationKeys,
  listPaths,
  normalizeOperation,
  normalizePath,
  normalizeSamplePath,
} = require('../lib/endpointMentions');
const { readConfiguration, readPages, readPrivateDescription, readPublicDescription } = require('../lib/endpointMentionFiles');

/** An OpenAPI description with the given operations: `{ '/widgets/{id}': ['get', 'delete'] }`. */
function descriptionWith(operationsByPath) {
  const paths = {};
  for (const [route, methods] of Object.entries(operationsByPath)) {
    paths[route] = Object.fromEntries(methods.map((method) => [method, { operationId: `${method}${route}` }]));
  }
  return { paths };
}

/** The public API has two routes; the private description has them and a call that only Widgetic's own apps make. */
const PUBLIC_DESCRIPTION = descriptionWith({ '/widgets': ['get', 'post'], '/widgets/{id}': ['get', 'delete'], '/tokens/validate': ['get'] });
const PRIVATE_DESCRIPTION = descriptionWith({
  '/widgets': ['get', 'post'],
  '/widgets/{id}': ['get', 'delete', 'patch'],
  '/tokens/validate': ['get'],
  '/tokens/exchange': ['post'],
});

function pageWith(text, file = 'docs/page.mdx') {
  return { file, text };
}

test('normalizePath gives one spelling to the paths that mean the same route', () => {
  assert.equal(normalizePath('/v1/widgets/{id}'), '/widgets/{}');
  assert.equal(normalizePath('/widgets/{widgetId}'), '/widgets/{}');
  assert.equal(normalizePath('/widgets/${widgetId}'), '/widgets/{}');
  assert.equal(normalizePath('/widgets/{id}/'), '/widgets/{}');
  assert.equal(normalizePath('/widgets?size=1'), '/widgets');
  assert.equal(normalizePath('/widgets.'), '/widgets');
  assert.equal(normalizePath('/v1'), '/');
  assert.equal(normalizePath('/v1beta/widgets'), '/v1beta/widgets', 'only the version segment is dropped');
});

test('normalizeOperation reads "METHOD /path" and nothing else', () => {
  assert.equal(normalizeOperation('post /partners/{partnerId}/credits/add'), 'POST /partners/{}/credits/add');
  assert.equal(normalizeOperation('GET /health'), 'GET /health');
  assert.equal(normalizeOperation('/health'), undefined);
  assert.equal(normalizeOperation('FETCH /health'), undefined);
});

test('listOperationKeys and listPaths read the operations of a description', () => {
  assert.deepEqual([...listOperationKeys(PUBLIC_DESCRIPTION)].sort(), ['DELETE /widgets/{}', 'GET /tokens/validate', 'GET /widgets', 'GET /widgets/{}', 'POST /widgets']);
  assert.deepEqual([...listPaths(PUBLIC_DESCRIPTION)].sort(), ['/tokens/validate', '/widgets', '/widgets/{}']);
  assert.deepEqual([...listOperationKeys(undefined)], [], 'no description, no operation');
});

test('findMentionedOperations finds a call named with its method, in prose, in code and in docs.json', () => {
  const text = [
    'Call `GET /widgets/{id}` first.', // 1
    'Then POST `/widgets` or `DELETE /v1/widgets/${widgetId}`.', // 2
    'curl -X POST "https://api.widgetic.com/v1/widgets"', // 3: no method directly before the path, not read
    '  "PUT /compositions/{id}",', // 4
    'GET https://api.widgetic.com/v1/tokens/validate', // 5
    'See GET /health.', // 6
  ].join('\n');

  assert.deepEqual(
    findMentionedOperations(text).map((mention) => `${mention.line}: ${mention.key}`),
    ['1: GET /widgets/{}', '2: POST /widgets', '2: DELETE /widgets/{}', '4: PUT /compositions/{}', '5: GET /tokens/validate', '6: GET /health'],
  );
});

test('findMentionedOperations leaves out a call that goes to another host', () => {
  const text = ['`POST https://yourcompany.com/widgetic/events`', 'POST https://hooks.example.com/widgetic/mcp-events'].join('\n');
  assert.deepEqual(findMentionedOperations(text), [], 'only the address of the API is read after a method');
});

test('findMentionedOperations leaves out a raw request to the reader\'s own server, and keeps one to the API', () => {
  const requestToReader = ['```http', 'POST /widgetic/events HTTP/1.1', 'Host: yourcompany.com', 'Content-Type: application/json', '```'].join('\n');
  assert.deepEqual(findMentionedOperations(requestToReader), []);

  const requestToApi = ['```http', 'POST /tokens/exchange HTTP/1.1', 'Host: api.widgetic.com', '```'].join('\n');
  assert.deepEqual(findMentionedOperations(requestToApi).map((mention) => mention.key), ['POST /tokens/exchange']);

  const requestWithoutHost = ['```http', 'POST /tokens/exchange HTTP/1.1', 'Content-Type: application/json', '```'].join('\n');
  assert.deepEqual(findMentionedOperations(requestWithoutHost).map((mention) => mention.key), ['POST /tokens/exchange'], 'no Host header, no excuse');
});

test('findMentionedPaths finds a path named alone in code', () => {
  assert.deepEqual(findMentionedPaths('The `/tokens/exchange` route and `/widgets/{id}`.\nNot /plain/text.'), [
    { path: '/tokens/exchange', line: 1 },
    { path: '/widgets/{}', line: 1 },
  ]);
});

test('a call of the public API is no problem', () => {
  const problems = findEndpointMentionProblems({
    pages: [pageWith('`GET /widgets`, `POST /widgets`, `DELETE /widgets/{id}` and GET https://api.widgetic.com/v1/tokens/validate.')],
    publicDescription: PUBLIC_DESCRIPTION,
    privateDescription: PRIVATE_DESCRIPTION,
  });
  assert.deepEqual(problems, []);
});

test('a call that only Widgetic\'s own apps make is named as such, with its page and line', () => {
  const problems = findEndpointMentionProblems({
    pages: [pageWith('A line.\nA token from `POST /tokens/exchange` works.\nAnd `PATCH /widgets/{id}`.', 'docs/authentication.mdx')],
    publicDescription: PUBLIC_DESCRIPTION,
    privateDescription: PRIVATE_DESCRIPTION,
  });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^docs\/authentication\.mdx:2: "POST \/tokens\/exchange" is a call of Widgetic's own apps, not of the public API\./u);
  assert.match(problems[1], /^docs\/authentication\.mdx:3: "PATCH \/widgets\/\{\}" is a call of Widgetic's own apps/u);
});

test('a call that no description has is unknown, with the way to allow it', () => {
  const problems = findEndpointMentionProblems({ pages: [pageWith('`POST /widgts`')], publicDescription: PUBLIC_DESCRIPTION, privateDescription: PRIVATE_DESCRIPTION });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /"POST \/widgts" is not a call of the public API\. Fix the call, or list it in allowedCalls/u);
});

test('without the private description a call outside the public API is still found', () => {
  const problems = findEndpointMentionProblems({ pages: [pageWith('`POST /tokens/exchange`')], publicDescription: PUBLIC_DESCRIPTION });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /"POST \/tokens\/exchange" is not a call of the public API/u);
});

test('a route named alone is judged only with the private description, and only when the public API does not have it', () => {
  const pages = [pageWith('The `/tokens/exchange` route, `/tokens/validate` and `/widgets`.')];

  const withPrivate = findEndpointMentionProblems({ pages, publicDescription: PUBLIC_DESCRIPTION, privateDescription: PRIVATE_DESCRIPTION });
  assert.equal(withPrivate.length, 1);
  assert.match(withPrivate[0], /^docs\/page\.mdx:1: "\/tokens\/exchange" is a route of Widgetic's own apps/u);

  const withoutPrivate = findEndpointMentionProblems({ pages, publicDescription: PUBLIC_DESCRIPTION });
  assert.deepEqual(withoutPrivate, [], 'nothing can say that a route named alone is private');
});

test('an allowed call and an allowed path are no problem while a page needs them', () => {
  const configuration = {
    allowedCalls: [{ operation: 'GET /health', reason: 'the liveness route' }, { operation: 'POST /partners/{partnerId}/credits/add', reason: 'removed' }],
    allowedPaths: [{ path: '/tokens/exchange', reason: 'a different thing with the same name' }],
  };
  const problems = findEndpointMentionProblems({
    pages: [pageWith('`GET https://api.widgetic.com/health`, `POST /partners/{id}/credits/add` and the `/tokens/exchange` word.')],
    publicDescription: PUBLIC_DESCRIPTION,
    privateDescription: PRIVATE_DESCRIPTION,
    configuration,
  });
  assert.deepEqual(problems, []);
});

test('an allowance that no page needs any more is a problem, so the list cannot outlive its reasons', () => {
  const configuration = {
    allowedCalls: [{ operation: 'GET /health', reason: 'the liveness route' }, { operation: 'GET /widgets', reason: 'public now' }],
    allowedPaths: [{ path: '/old/route', reason: 'it looked private' }],
  };
  const problems = findEndpointMentionProblems({
    pages: [pageWith('Nothing here, except `GET /widgets`.')],
    publicDescription: PUBLIC_DESCRIPTION,
    privateDescription: PRIVATE_DESCRIPTION,
    configuration,
  });
  assert.equal(problems.length, 3);
  assert.match(problems.join('\n'), /allowedCalls: "GET \/health" is named by no page/u);
  assert.match(problems.join('\n'), /allowedCalls: "GET \/widgets" is named by no page \(or is a call of the public API\)/u);
  assert.match(problems.join('\n'), /allowedPaths: "\/old\/route" is named by no page/u);
});

test('a route named with the address of the API is judged without the private description too', () => {
  const pages = [pageWith('```bash\ncurl "https://api.widgetic.com/v1/oembed/widgets/$WIDGET_ID"\n```')];
  const configuration = { allowedCalls: [], allowedPaths: [{ path: '/oembed/widgets/{id}', reason: 'outside the description, on purpose' }] };

  assert.equal(findEndpointMentionProblems({ pages, publicDescription: PUBLIC_DESCRIPTION }).length, 1, 'no description has it');
  assert.deepEqual(findEndpointMentionProblems({ pages, publicDescription: PUBLIC_DESCRIPTION, configuration }), [], 'named on purpose, with a reason');
  assert.match(
    findEndpointMentionProblems({ pages: [pageWith('Nothing.')], publicDescription: PUBLIC_DESCRIPTION, configuration }).join('\n'),
    /allowedPaths: "\/oembed\/widgets\/\{\}" is named by no page/u,
    'and the allowance goes when the page does',
  );
});

test('a sample that names a route with the address of the API is judged by its route, whatever the method', () => {
  const pages = [
    pageWith(
      [
        'curl -sS "https://api.widgetic.com/v1/widgets/$WIDGET_ID"', // 1: public
        'curl -X POST "$WIDGETIC_API/tokens/exchange"', // 2: private
        'curl -X DELETE "https://api.widgetic.com/v1/widgets/WIDGET_ID/"', // 3: public
        'The embed routes answer at `https://api.widgetic.com/embed`.', // 4: the start of a route
        'const read = (path) => fetch(`https://api.widgetic.com/v1${path}`);', // 5: built by the sample
        'Open https://api.widgetic.com/ to see the API.', // 6: the address alone
      ].join('\n'),
    ),
  ];
  const publicDescription = descriptionWith({ '/widgets/{id}': ['get', 'delete'], '/embed/widgets/{id}': ['get'] });
  const problems = findEndpointMentionProblems({ pages, publicDescription, privateDescription: PRIVATE_DESCRIPTION });

  assert.equal(problems.length, 1);
  assert.match(problems[0], /^docs\/page\.mdx:2: "\/tokens\/exchange" is a route of Widgetic's own apps/u);
});

test('a route named after a method is not read a second time as an address', () => {
  const problems = findEndpointMentionProblems({
    pages: [pageWith('`GET https://api.widgetic.com/health`')],
    publicDescription: PUBLIC_DESCRIPTION,
    configuration: { allowedCalls: [{ operation: 'GET /health', reason: 'the liveness route' }], allowedPaths: [] },
  });
  assert.deepEqual(problems, [], 'the allowance of the call covers it; no allowance of the path is needed');
});

test('findMentionedAddresses reads the address of the API, with a version or a variable, and puts a placeholder where a value stands', () => {
  assert.deepEqual(findMentionedAddresses('curl "https://api.widgetic.com/v1/compositions/$COMPOSITION_ID/entries/ratings"'), [
    { path: '/compositions/{}/entries/ratings', line: 1 },
  ]);
  assert.deepEqual(findMentionedAddresses('curl "$WIDGETIC_API/partners/$WIDGETIC_PARTNER_ID/storage" and "${WIDGETIC_API}/widgets"'), [
    { path: '/partners/{}/storage', line: 1 },
    { path: '/widgets', line: 1 },
  ]);
  assert.deepEqual(findMentionedAddresses('https://api.widgetic.com/\nhttps://api.widgetic.com/v1\nhttps://api.widgetic.com/v1${path}'), [], 'no route, no mention');
  assert.deepEqual(findMentionedAddresses('GET https://api.widgetic.com/v1/widgets'), [], 'read with its method already');
  assert.deepEqual(findMentionedAddresses('https://yourcompany.com/widgetic/events'), [], 'another host');
});

test('normalizeSamplePath turns a shell variable or an upper-case word into a value, and leaves a literal alone', () => {
  assert.equal(normalizeSamplePath('/managed-users/$MANAGED_USER_ID/editor-sessions'), '/managed-users/{}/editor-sessions');
  assert.equal(normalizeSamplePath('/embed/compositions/COMPOSITION_ID/frame'), '/embed/compositions/{}/frame');
  assert.equal(normalizeSamplePath('/compositions/{id}/entries/ratings'), '/compositions/{}/entries/ratings');
  assert.equal(normalizeSamplePath('/v1/tokens/validate'), '/tokens/validate');
});

test('findConfigurationProblems asks for a well formed call or path and a reason for each', () => {
  assert.deepEqual(findConfigurationProblems({ allowedCalls: [{ operation: 'GET /health', reason: 'the liveness route' }], allowedPaths: [{ path: '/x', reason: 'why' }] }), []);

  const problems = findConfigurationProblems({
    allowedCalls: [{ operation: '/health', reason: 'no method' }, { operation: 'GET /health' }],
    allowedPaths: [{ path: 'x', reason: 'no slash' }, { path: '/x' }],
  });
  assert.equal(problems.length, 4);
  assert.match(problems[0], /"\/health" is not "METHOD \/path"/u);
  assert.match(problems[1], /"GET \/health" has no reason/u);
  assert.match(problems[2], /"x" is not a path/u);
  assert.match(problems[3], /"\/x" has no reason/u);
});

test('the pages of this repository name no call outside the public API', () => {
  const problems = findEndpointMentionProblems({
    pages: readPages(),
    publicDescription: readPublicDescription(),
    privateDescription: readPrivateDescription(),
    configuration: readConfiguration(),
  });
  assert.deepEqual(problems, [], `Run \`npm run check-endpoint-mentions\`:\n${problems.join('\n')}`);
});

test('the guard would have caught the token exchange: the public description has no such call', () => {
  const problems = findEndpointMentionProblems({ pages: [pageWith('A token from `POST /tokens/exchange`.')], publicDescription: readPublicDescription() });
  assert.equal(problems.length, 1);
});
