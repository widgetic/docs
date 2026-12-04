'use strict';

/**
 * Tests for the rules of `check-doc-urls` (`scripts/lib/docUrls.js`): finding the addresses of the docs site in other code and
 * deciding whether the page each one opens exists.
 *
 * Run with: node --test scripts/__tests__/docUrls.test.js
 *
 * Each verdict is shown with the exact message it gives, and the cases that went wrong in the monorepo are here on purpose:
 * the comma-separated generator settings, the old /api/errors address, the /sdk address the SDK version gate answers with.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  checkDocUrl,
  checkLiveUrls,
  collectHeadingAnchors,
  collectNavigationPages,
  createDocsSiteIndex,
  findDocUrlsInText,
  findRedirectDestination,
  isIgnoredFile,
  isTestFile,
  parseDocUrlPath,
  resolveDocsPath,
  scanDirectory,
  slugifyHeading,
} = require('../lib/docUrls');

/** A small docs site: files by relative path (their text), the navigation and the redirects of `docs.json`. */
function siteWith({ files = {}, navigation = {}, redirects = [] } = {}) {
  return createDocsSiteIndex({
    docsConfig: { navigation, redirects },
    fileExists: (relativePath) => Object.prototype.hasOwnProperty.call(files, relativePath),
    readFileText: (relativePath) => files[relativePath],
  });
}

const SAMPLE_SITE = siteWith({
  files: {
    'index.mdx': '# Home',
    'docs/quickstart.mdx': '# Quickstart\n\n## Install the SDK\n',
    'api-reference/errors.mdx': '# Errors\n\n## Resource errors (404, 409, 410)\n\n## Validation errors (400)\n',
    'docs/hidden-page.mdx': '# Not in the navigation',
    'guides/index.mdx': '# Guides',
  },
  navigation: {
    tabs: [
      {
        tab: 'Guides',
        groups: [{ group: 'Start', pages: ['docs/quickstart', 'GET /v1/widgets'] }],
      },
      { tab: 'API', groups: [{ group: 'Errors', pages: ['api-reference/errors'] }] },
    ],
  },
  redirects: [
    { source: '/sdk', destination: '/docs/quickstart' },
    { source: '/start-here/:page', destination: '/docs/:page' },
    { source: '/old/:slug*', destination: '/docs/:slug*' },
    { source: '/dead-end', destination: '/nowhere' },
    { source: '/ping', destination: '/pong' },
    { source: '/pong', destination: '/ping' },
    { source: '/elsewhere', destination: 'https://example.com/page' },
  ],
});

// ---------------------------------------------------------------------------------------------------------------------
// Finding the addresses in a text
// ---------------------------------------------------------------------------------------------------------------------

test('an address is found with its path, its fragment and the line it is on', () => {
  const text = 'first line\nsee https://docs.widgetic.com/api-reference/errors#validation-errors-400 for details\n';
  assert.deepEqual(findDocUrlsInText(text), [
    {
      url: 'https://docs.widgetic.com/api-reference/errors#validation-errors-400',
      host: 'docs.widgetic.com',
      path: '/api-reference/errors',
      fragment: 'validation-errors-400',
      line: 2,
    },
  ]);
});

test('the home page is the path "/" whether the address ends with a slash or not', () => {
  const found = findDocUrlsInText('a https://docs.widgetic.com and b https://docs.widgetic.com/ and c http://docs.widgetic.com');
  assert.deepEqual(
    found.map((entry) => entry.path),
    ['/', '/', '/'],
  );
});

test('what closes a sentence, a bracket or bold text is not part of the address', () => {
  const text = [
    'Read [the docs](https://docs.widgetic.com/docs/quickstart).',
    'Or "https://docs.widgetic.com/resources/license", then stop.',
    '**https://docs.widgetic.com/docs/agents/overview**',
  ].join('\n');
  assert.deepEqual(
    findDocUrlsInText(text).map((entry) => entry.url),
    [
      'https://docs.widgetic.com/docs/quickstart',
      'https://docs.widgetic.com/resources/license',
      'https://docs.widgetic.com/docs/agents/overview',
    ],
  );
});

test('generator settings written as comma-separated lists give the address alone (the SDK scripts of the gateway)', () => {
  const text = '--additional-properties=developerOrganizationUrl=https://docs.widgetic.com/,licenseName=proprietary';
  const found = findDocUrlsInText(text);
  assert.equal(found.length, 1);
  assert.equal(found[0].url, 'https://docs.widgetic.com/');
  assert.equal(found[0].path, '/');
});

test('an address built at run time is skipped, because its page is not known', () => {
  assert.deepEqual(findDocUrlsInText('`https://docs.widgetic.com/docs/${pageName}`'), []);
  assert.deepEqual(findDocUrlsInText('see https://docs.widgetic.com/docs/* for all of them'), []);
});

test('the retired Mintlify address is found too, and other hosts are not', () => {
  const found = findDocUrlsInText('https://widgetic.mintlify.app/docs/quickstart https://example.com/docs/quickstart');
  assert.deepEqual(
    found.map((entry) => [entry.host, entry.path]),
    [['widgetic.mintlify.app', '/docs/quickstart']],
  );
});

test('a text without an address, or no text at all, gives nothing', () => {
  assert.deepEqual(findDocUrlsInText('nothing here'), []);
  assert.deepEqual(findDocUrlsInText(undefined), []);
});

test('the path loses its query string and trailing slash, and its escapes are decoded', () => {
  assert.deepEqual(parseDocUrlPath('/docs/quickstart/?utm_source=site#install'), { path: '/docs/quickstart', fragment: 'install' });
  assert.deepEqual(parseDocUrlPath('/docs/a%20b'), { path: '/docs/a b', fragment: '' });
  assert.deepEqual(parseDocUrlPath('/docs/%E0%A4%A'), { path: '/docs/%E0%A4%A', fragment: '' });
  assert.deepEqual(parseDocUrlPath(''), { path: '/', fragment: '' });
});

// ---------------------------------------------------------------------------------------------------------------------
// The anchors of a page and the pages of the navigation
// ---------------------------------------------------------------------------------------------------------------------

test('a heading becomes the anchor Mintlify gives it', () => {
  assert.equal(slugifyHeading('Resource errors (404, 409, 410)'), 'resource-errors-404-409-410');
  assert.equal(slugifyHeading('Validation errors (400)'), 'validation-errors-400');
  assert.equal(slugifyHeading('Use `POST /v1/widgets` with a [key](/keys)'), 'use-post-v1widgets-with-a-key');
  assert.equal(slugifyHeading('Managing widgets'), 'managing-widgets');
});

test('the anchors of a page are its headings, a custom id, the id of a tag and the title of a step, but not what is inside a code fence', () => {
  const anchors = collectHeadingAnchors(
    [
      '# Tools',
      '## Building {#build-it}',
      '### Managing widgets ###',
      '<h2 id="from-a-tag">Anything</h2>',
      '<Step title="Create the key">',
      '```bash',
      '# not a heading, a comment of the script',
      '```',
    ].join('\n'),
  );
  assert.deepEqual(
    [...anchors].sort(),
    ['build-it', 'create-the-key', 'from-a-tag', 'managing-widgets', 'tools'].sort(),
  );
});

test('the pages of the navigation are collected through tabs and groups, without the OpenAPI operations', () => {
  const pages = collectNavigationPages({
    tabs: [
      { tab: 'A', groups: [{ group: 'One', pages: ['docs/a', 'GET /v1/widgets', { group: 'Nested', pages: ['/docs/b'] }] }] },
      { tab: 'B', openapi: 'openapi/spec.json', groups: [{ group: 'Two', pages: ['api/c', 'POST /v1/widgets'] }] },
    ],
  });
  assert.deepEqual([...pages].sort(), ['api/c', 'docs/a', 'docs/b']);
});

test('the root page of a group is a page of the navigation, whatever the nesting', () => {
  const pages = collectNavigationPages({
    tabs: [
      {
        tab: 'A',
        groups: [{ group: 'One', pages: ['docs/a', { group: 'Nested', root: '/docs/b', pages: ['docs/b/c'] }] }],
      },
    ],
  });
  assert.deepEqual([...pages].sort(), ['docs/a', 'docs/b', 'docs/b/c']);
});

// ---------------------------------------------------------------------------------------------------------------------
// Redirects
// ---------------------------------------------------------------------------------------------------------------------

test('a redirect matches its exact path, with or without a slash at the end', () => {
  const redirects = [{ source: '/sdk', destination: '/docs/sdks/overview' }];
  assert.equal(findRedirectDestination('/sdk', redirects), '/docs/sdks/overview');
  assert.equal(findRedirectDestination('/sdk/', redirects), '/docs/sdks/overview');
  assert.equal(findRedirectDestination('/sdk/extra', redirects), null);
});

test('":name" matches one segment and ":name*" the rest of the path, and both are put in the destination', () => {
  const redirects = [
    { source: '/start-here/:page', destination: '/docs/:page' },
    { source: '/old/:slug*', destination: '/docs/:slug*' },
  ];
  assert.equal(findRedirectDestination('/start-here/overview', redirects), '/docs/overview');
  assert.equal(findRedirectDestination('/start-here/a/b', redirects), null);
  assert.equal(findRedirectDestination('/old/a/b/c', redirects), '/docs/a/b/c');
});

// ---------------------------------------------------------------------------------------------------------------------
// The verdict on an address
// ---------------------------------------------------------------------------------------------------------------------

function verdictFor(address) {
  const [found] = findDocUrlsInText(address);
  return checkDocUrl(found, SAMPLE_SITE);
}

test('a page of the navigation is ok, and so is its Markdown version', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/docs/quickstart'), { status: 'ok', message: 'The page exists.' });
  assert.equal(verdictFor('https://docs.widgetic.com/docs/quickstart.md').status, 'ok');
});

test('a page with a file but outside the navigation is ok (it is served), and so is the index of a folder', () => {
  assert.equal(verdictFor('https://docs.widgetic.com/docs/hidden-page').status, 'ok');
  assert.equal(verdictFor('https://docs.widgetic.com/guides').status, 'ok');
});

test('the home page is always ok', () => {
  assert.equal(verdictFor('https://docs.widgetic.com').status, 'ok');
  assert.equal(siteWith({ navigation: { tabs: [{ tab: 'A', groups: [{ group: 'G', pages: ['docs/first'] }] }] } }).findPageSlug('/'), 'docs/first');
});

test('what Mintlify serves on every site is ok without a page of ours', () => {
  for (const platformPath of ['/llms.txt', '/sitemap.xml', '/robots.txt', '/skill.md', '/.well-known/widgetic-mcp-contract']) {
    assert.equal(verdictFor(`https://docs.widgetic.com${platformPath}`).status, 'ok', platformPath);
  }
});

test('an OpenAPI description of the repository is ok: the site serves it at its own path', () => {
  const siteWithDescriptions = siteWith({
    files: {
      'openapi/widgetic-api-public.json': '{}',
      'openapi/overlays/widgetic.overlay.json': '{}',
      'openapi/sdk-registry.json': '{}',
      '.mintignore': '# What the site leaves out\nscripts/\n\nopenapi/sdk-registry.json\nopenapi/*.private.json\n',
    },
  });
  const verdictOf = (address) => checkDocUrl(findDocUrlsInText(address)[0], siteWithDescriptions);

  assert.deepEqual(verdictOf('https://docs.widgetic.com/openapi/widgetic-api-public.json'), {
    status: 'ok',
    message: 'A file of the site.',
  });
  // A file that does not exist, a file `.mintignore` leaves out, one in a subfolder and a way out of the folder are not served.
  assert.equal(verdictOf('https://docs.widgetic.com/openapi/not-there.json').status, 'missing-page');
  assert.equal(verdictOf('https://docs.widgetic.com/openapi/sdk-registry.json').status, 'missing-page');
  assert.equal(verdictOf('https://docs.widgetic.com/openapi/overlays/widgetic.overlay.json').status, 'missing-page');
  assert.equal(verdictOf('https://docs.widgetic.com/openapi/../docs.json').status, 'missing-page');
});

test('a picture of the images folder is ok: the site serves it at its own path (the quickstart prompt links to four)', () => {
  const siteWithPictures = siteWith({
    files: {
      'images/quickstart/tom-kelich.png': 'png',
      'images/logo.svg': 'svg',
      'images/notes.txt': 'not a picture',
      '.mintignore': '# What the site leaves out\nscripts/\n\nimages/private/\n',
      'images/private/draft.png': 'png',
    },
  });
  const verdictOf = (address) => checkDocUrl(findDocUrlsInText(address)[0], siteWithPictures);

  // A picture in a subfolder, and one directly in the folder.
  assert.deepEqual(verdictOf('https://docs.widgetic.com/images/quickstart/tom-kelich.png'), { status: 'ok', message: 'A file of the site.' });
  assert.equal(verdictOf('https://docs.widgetic.com/images/logo.svg').status, 'ok');
  // A picture that is not there, a folder `.mintignore` leaves out, a file that is not a picture and a way out of the folder are not served.
  assert.equal(verdictOf('https://docs.widgetic.com/images/quickstart/not-there.png').status, 'missing-page');
  assert.equal(verdictOf('https://docs.widgetic.com/images/private/draft.png').status, 'missing-page');
  assert.equal(verdictOf('https://docs.widgetic.com/images/notes.txt').status, 'missing-page');
  assert.equal(verdictOf('https://docs.widgetic.com/images/../docs.json').status, 'missing-page');
});

test('without a .mintignore every description in the folder is served', () => {
  const siteWithoutIgnoreFile = siteWith({ files: { 'openapi/widgetic-webhooks.json': '{}' } });
  const [found] = findDocUrlsInText('https://docs.widgetic.com/openapi/widgetic-webhooks.json');
  assert.equal(checkDocUrl(found, siteWithoutIgnoreFile).status, 'ok');
});

test('a page file that `.mintignore` leaves out is not a page: its address is missing, unless a redirect leads it to one', () => {
  const files = {
    'docs/cli/find-a-command.mdx': '# Find a command',
    'docs/cli/commands/index.mdx': '# The command reference the CLI generates',
    'docs/cli/commands/api-widgets.mdx': '# widgetic api widgets',
    '.mintignore': '# What the site leaves out\nscripts/\n\ndocs/cli/commands/\n',
  };
  const navigation = { groups: [{ group: 'CLI', pages: ['docs/cli/find-a-command'] }] };
  const withoutRedirect = siteWith({ files, navigation });
  const withRedirect = siteWith({
    files,
    navigation,
    redirects: [
      { source: '/docs/cli/commands', destination: '/docs/cli/find-a-command' },
      { source: '/docs/cli/commands/:slug*', destination: '/docs/cli/find-a-command' },
    ],
  });
  const verdictOf = (site, address) => checkDocUrl(findDocUrlsInText(address)[0], site);

  // The page that is published is ok, with or without a redirect.
  assert.equal(verdictOf(withoutRedirect, 'https://docs.widgetic.com/docs/cli/find-a-command').status, 'ok');
  // The files are on the disk, and still no address opens them.
  assert.deepEqual(verdictOf(withoutRedirect, 'https://docs.widgetic.com/docs/cli/commands/api-widgets'), {
    status: 'missing-page',
    message: 'There is no page at /docs/cli/commands/api-widgets.',
  });
  assert.equal(verdictOf(withoutRedirect, 'https://docs.widgetic.com/docs/cli/commands').status, 'missing-page');
  // A redirect gives the old address a page to end on.
  assert.deepEqual(verdictOf(withRedirect, 'https://docs.widgetic.com/docs/cli/commands/api-widgets'), {
    status: 'redirected',
    message: 'Redirects to /docs/cli/find-a-command.',
  });
  assert.equal(verdictOf(withRedirect, 'https://docs.widgetic.com/docs/cli/commands').status, 'redirected');
});

test('the old /api/errors address has no page: the message names the path', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/api/errors#validation-error'), {
    status: 'missing-page',
    message: 'There is no page at /api/errors.',
  });
});

test('the /sdk address the SDK version gate answers with is ok while a redirect leads it to a page', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/sdk'), { status: 'redirected', message: 'Redirects to /docs/quickstart.' });
});

test('a redirect with a placeholder leads to the page it names', () => {
  assert.equal(verdictFor('https://docs.widgetic.com/start-here/quickstart').status, 'redirected');
  assert.equal(verdictFor('https://docs.widgetic.com/old/quickstart').status, 'redirected');
});

test('a redirect to a path without a page is a missing page, and the message says where it leads', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/dead-end'), {
    status: 'missing-page',
    message: 'There is no page at /dead-end (a redirect leads to /nowhere, which has no page).',
  });
});

test('redirects that lead to each other are reported instead of followed for ever', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/ping'), {
    status: 'missing-page',
    message: 'The redirects of /ping never reach a page (they loop).',
  });
  assert.equal(resolveDocsPath('/ping', SAMPLE_SITE).kind, 'loop');
});

test('a redirect to another site is valid: it is not a page of this one', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/elsewhere'), {
    status: 'redirected',
    message: 'Redirects to https://example.com/page.',
  });
});

test('a fragment that is a heading of the page is ok', () => {
  assert.equal(verdictFor('https://docs.widgetic.com/api-reference/errors#resource-errors-404-409-410').status, 'ok');
  assert.equal(verdictFor('https://docs.widgetic.com/docs/quickstart#install-the-sdk').status, 'ok');
});

test('a fragment that is not a heading of the page is a missing anchor, not a missing page', () => {
  assert.deepEqual(verdictFor('https://docs.widgetic.com/api-reference/errors#rate-limit-exceeded'), {
    status: 'missing-anchor',
    message: 'The page api-reference/errors has no heading for #rate-limit-exceeded.',
  });
});

test('the retired Mintlify address is always a problem, whatever the page', () => {
  assert.deepEqual(verdictFor('https://widgetic.mintlify.app/docs/quickstart'), {
    status: 'retired-host',
    message: 'widgetic.mintlify.app is the address the site had before docs.widgetic.com: link to docs.widgetic.com instead.',
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Which files are looked at
// ---------------------------------------------------------------------------------------------------------------------

test('tests and test data are recognised, and ordinary source is not', () => {
  assert.equal(isTestFile('src/lib/thing.test.ts'), true);
  assert.equal(isTestFile('src/lib/thing.spec.js'), true);
  assert.equal(isTestFile('tests/mcpHostRouter.test.ts'), true);
  assert.equal(isTestFile('src/config/__tests__/mcpPublicHost.test.ts'), true);
  assert.equal(isTestFile('tests/fixtures/mcpToolContract.snapshot.json'), true);
  assert.equal(isTestFile('src/config/mcpPublicHost.ts'), false);
  assert.equal(isTestFile('src/latest-news.ts'), false);
});

test('a file is ignored by its exact path, a folder by its path with a slash at the end', () => {
  const ignoredFiles = [{ path: 'a/b.ts', reason: 'x' }, { path: 'c/d/', reason: 'y' }];
  assert.equal(isIgnoredFile('a/b.ts', ignoredFiles), true);
  assert.equal(isIgnoredFile('a/b.tsx', ignoredFiles), false);
  assert.equal(isIgnoredFile('c/d/e/f.ts', ignoredFiles), true);
  assert.equal(isIgnoredFile('c/dd/f.ts', ignoredFiles), false);
});

test('scanning a folder finds the addresses in source and skips dependencies, generated SDKs, worktrees, tests and ignored files', () => {
  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'check-doc-urls-'));
  const writeFile = (relativePath, text) => {
    const filePath = path.join(temporaryDirectory, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
  };

  try {
    writeFile('site/src/nav.ts', "export const docs = 'https://docs.widgetic.com/docs/quickstart';\n");
    writeFile('site/node_modules/pkg/index.js', "const a = 'https://docs.widgetic.com/from-a-dependency';");
    writeFile('gateway/client-sdk/README.md', 'https://docs.widgetic.com/from-a-generated-sdk');
    writeFile('_wt-copy/src/nav.ts', "const a = 'https://docs.widgetic.com/from-a-worktree';");
    writeFile('site/src/nav.test.ts', "const a = 'https://docs.widgetic.com/from-a-test';");
    writeFile('gateway/src/unused.ts', "const a = 'https://docs.widgetic.com/from-an-ignored-file';");
    writeFile('site/src/image.png', 'https://docs.widgetic.com/from-a-binary-extension');
    writeFile('README.md', 'Docs: https://docs.widgetic.com/docs/quickstart\n');

    const { occurrences, scannedFileCount } = scanDirectory({
      rootDirectory: temporaryDirectory,
      ignoredFiles: [{ path: 'gateway/src/unused.ts', reason: 'not used' }],
    });

    assert.deepEqual(
      occurrences.map((entry) => [entry.file, entry.line, entry.path]).sort(),
      [
        ['README.md', 1, '/docs/quickstart'],
        ['site/src/nav.ts', 1, '/docs/quickstart'],
      ],
    );
    assert.equal(scannedFileCount, 2);
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// The live check
// ---------------------------------------------------------------------------------------------------------------------

test('the live check reports each page with the status the site answers, tries GET when HEAD is refused, and reports a network error', async () => {
  const requests = [];
  const answers = {
    'https://docs.example/docs/quickstart': { HEAD: 200 },
    'https://docs.example/docs/gone': { HEAD: 404 },
    'https://docs.example/docs/head-refused': { HEAD: 405, GET: 200 },
  };
  const fakeFetch = async (address, { method }) => {
    requests.push(`${method} ${address}`);
    if (address.endsWith('/docs/offline')) throw new Error('getaddrinfo ENOTFOUND docs.example');
    return { status: answers[address][method], body: null };
  };

  const results = await checkLiveUrls(['/docs/quickstart', '/docs/gone', '/docs/head-refused', '/docs/offline'], {
    baseOrigin: 'https://docs.example/',
    fetchImpl: fakeFetch,
    concurrency: 2,
  });

  assert.deepEqual(results, [
    { path: '/docs/quickstart', httpStatus: 200, isOk: true },
    { path: '/docs/gone', httpStatus: 404, isOk: false },
    { path: '/docs/head-refused', httpStatus: 200, isOk: true },
    { path: '/docs/offline', httpStatus: null, isOk: false, errorMessage: 'getaddrinfo ENOTFOUND docs.example' },
  ]);
  assert.ok(requests.includes('GET https://docs.example/docs/head-refused'));
  assert.ok(!requests.includes('GET https://docs.example/docs/gone'));
});

test('the live check asks the MCP server with the first message of the protocol, because it answers HEAD and GET with 405', async () => {
  const requests = [];
  const fakeFetch = async (address, { method, headers, body }) => {
    requests.push({ method, address, headers, body });
    if (method === 'HEAD' && address.endsWith('/docs/quickstart')) return new Response(null, { status: 200 });
    if (method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
    return new Response(
      'event: message\ndata: {"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"Developer documentation","version":"1.0.0"}},"jsonrpc":"2.0","id":1}\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  };

  const results = await checkLiveUrls(['/docs/quickstart', '/mcp'], { baseOrigin: 'https://docs.example', fetchImpl: fakeFetch });

  assert.deepEqual(results, [
    { path: '/docs/quickstart', httpStatus: 200, isOk: true },
    { path: '/mcp', httpStatus: 200, isOk: true },
  ]);
  assert.deepEqual(
    requests.map(({ method, address }) => `${method} ${address}`),
    ['HEAD https://docs.example/docs/quickstart', 'POST https://docs.example/mcp'],
  );
  const mcpRequest = requests.find(({ method }) => method === 'POST');
  assert.match(mcpRequest.headers.accept, /text\/event-stream/);
  assert.equal(JSON.parse(mcpRequest.body).method, 'initialize');
});

test('the live check does not take another page at the MCP path for the MCP server, and says why', async () => {
  const answers = {
    'https://old-page.example/mcp': () => new Response('<html>the old page</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    'https://missing.example/mcp': () => new Response('Not Found', { status: 404 }),
    'https://refused.example/mcp': () => new Response('Method Not Allowed', { status: 405 }),
    'https://offline.example/mcp': () => {
      throw new Error('getaddrinfo ENOTFOUND offline.example');
    },
  };
  const fakeFetch = async (address) => answers[address]();
  const askMcpPath = async (baseOrigin) => (await checkLiveUrls(['/mcp'], { baseOrigin, fetchImpl: fakeFetch }))[0];

  assert.deepEqual(await askMcpPath('https://old-page.example'), {
    path: '/mcp',
    httpStatus: 200,
    isOk: false,
    errorMessage: 'answers 200 to the MCP "initialize" message, but not with the name of a server',
  });
  assert.deepEqual(await askMcpPath('https://missing.example'), { path: '/mcp', httpStatus: 404, isOk: false });
  assert.deepEqual(await askMcpPath('https://refused.example'), { path: '/mcp', httpStatus: 405, isOk: false });
  assert.deepEqual(await askMcpPath('https://offline.example'), {
    path: '/mcp',
    httpStatus: null,
    isOk: false,
    errorMessage: 'getaddrinfo ENOTFOUND offline.example',
  });
});

test('the live check stops reading the MCP answer once the server has named itself, even when the event stream stays open', { timeout: 5000 }, async () => {
  let wasStreamCancelled = false;
  const encoder = new TextEncoder();
  const fakeFetch = async () => {
    const openStream = new ReadableStream({
      start(controller) {
        // The name arrives in two pieces, and the server never ends the stream.
        controller.enqueue(encoder.encode('event: message\ndata: {"result":{"serverI'));
        controller.enqueue(encoder.encode('nfo":{"name":"Developer documentation"}}}\n\n'));
      },
      cancel() {
        wasStreamCancelled = true;
      },
    });
    return new Response(openStream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };

  const results = await checkLiveUrls(['/mcp'], { baseOrigin: 'https://docs.example', fetchImpl: fakeFetch });

  assert.deepEqual(results, [{ path: '/mcp', httpStatus: 200, isOk: true }]);
  assert.equal(wasStreamCancelled, true);
});
