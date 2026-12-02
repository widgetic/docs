'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { findConfigurationProblems, findSiteFactsProblems, findSiteLinkProblems, findSiteLinks } = require('../lib/siteLinks');
const { readConfiguration, readLinkedFiles, readSiteFacts } = require('../lib/siteLinkFiles');

// The address of the old dashboard is built from parts: this file is scanned by `check-forbidden-text` like every other.
const OLD_DASHBOARD_ADDRESS = ['https://app', 'widgetic.com'].join('.');

function configurationOf(overrides = {}) {
  return {
    pages: [
      { path: '/', route: 'src/routes/+page.svelte', what: 'Home.' },
      { path: '/workspaces', route: 'src/routes/(authenticated)/workspaces/+page.svelte', what: 'The dashboard.' },
      { path: '/signup', route: 'src/routes/signup/+page.svelte', what: 'Create an account.' },
    ],
    settingsPages: ['api-keys'],
    hints: { '/support': 'There is no support page.' },
    allowed: [],
    ...overrides,
  };
}

function linksIn(text, file = 'docs/page.mdx') {
  return findSiteLinks([{ file, text }]);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Finding the links
// ---------------------------------------------------------------------------------------------------------------------------------

test('a link to the site is found with its file, its line, the path it names and its parameters', () => {
  const links = linksIn('First line.\nOpen [the keys](https://widgetic.com/workspaces?settings=api-keys) now.');
  assert.deepEqual(links, [
    {
      file: 'docs/page.mdx',
      line: 2,
      address: 'https://widgetic.com/workspaces?settings=api-keys',
      path: '/workspaces',
      parameterNames: ['settings'],
      settingsPage: 'api-keys',
    },
  ]);
});

test('the end of a sentence, the bracket of a link and the quotes of a string are not part of the address', () => {
  const text = [
    'See https://widgetic.com/pricing.',
    'And [it](https://widgetic.com/signup), or **https://widgetic.com**',
    '"href": "https://widgetic.com/legal/terms"',
    '<a href=\\"https://widgetic.com/legal/security\\">',
    'User-Agent: WidgeticPartnerEvents/1.0 (+https://widgetic.com)',
  ].join('\n');
  assert.deepEqual(
    linksIn(text).map((link) => link.address),
    ['https://widgetic.com/pricing', 'https://widgetic.com/signup', 'https://widgetic.com', 'https://widgetic.com/legal/terms', 'https://widgetic.com/legal/security', 'https://widgetic.com'],
  );
});

test('a trailing slash and a fragment do not change the page, and www is the same site', () => {
  const links = linksIn('https://widgetic.com/pricing/ and https://www.widgetic.com/pricing#faq and https://widgetic.com/');
  assert.deepEqual(links.map((link) => link.path), ['/pricing', '/pricing', '/']);
});

test('the other hosts of Widgetic are not links to the site', () => {
  const text = [
    'https://api.widgetic.com/v1/widgets',
    'https://docs.widgetic.com/docs/quickstart',
    'https://cdn.widgetic.com/sdks/browser/embed-sdk.js',
    'https://mcp.widgetic.com',
    'https://widgetic.com.example.org/page',
    'https://widgetic.community/page',
  ].join('\n');
  assert.deepEqual(linksIn(text), []);
});

test('the address of the old dashboard is not a link to the site: the forbidden text check is what keeps it out', () => {
  assert.deepEqual(linksIn(`Open ${OLD_DASHBOARD_ADDRESS}/workspaces`), []);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Judging the links
// ---------------------------------------------------------------------------------------------------------------------------------

test('links to listed pages are fine, with or without the settings page the dashboard opens', () => {
  const links = linksIn('https://widgetic.com/signup https://widgetic.com/workspaces https://widgetic.com/workspaces?settings=api-keys https://widgetic.com');
  const { problems, unusedPages } = findSiteLinkProblems({ links, configuration: configurationOf() });
  assert.deepEqual(problems, []);
  assert.deepEqual(unusedPages, []);
});

test('a link to a page the site is not known to have says where it is and what to do, with the hint of the path when there is one', () => {
  const links = linksIn('Write to [support](https://widgetic.com/support). Or see https://widgetic.com/careers');
  const { problems } = findSiteLinkProblems({ links, configuration: configurationOf() });

  assert.equal(problems.length, 2);
  assert.match(problems[0], /^docs\/page\.mdx:1: https:\/\/widgetic\.com\/support is not a page the site is known to have\. There is no support page\.$/);
  assert.match(problems[1], /https:\/\/widgetic\.com\/careers is not a page the site is known to have\. If it opens a page of the site, list it in scripts\/site-links\.config\.json/);
});

test('a parameter the site is not known to read, and a settings page that does not exist, are problems', () => {
  const links = linksIn('https://widgetic.com/workspaces?plan=pro https://widgetic.com/workspaces?settings=nowhere');
  const { problems } = findSiteLinkProblems({ links, configuration: configurationOf() });

  assert.equal(problems.length, 2);
  assert.match(problems[0], /carries "plan", which this check does not know the site to read\. Only "settings" is\./);
  assert.match(problems[1], /opens the settings page "nowhere", which is not one of "api-keys"\./);
});

test('an allowance lets one link stand in one file, and it is reported when it allows nothing any more', () => {
  const configuration = configurationOf({ allowed: [{ file: 'resources/license.mdx', path: '/terms', reason: 'It is generated.' }] });

  const allowedLinks = findSiteLinks([
    { file: 'resources/license.mdx', text: 'https://widgetic.com/terms' },
    { file: 'docs/page.mdx', text: 'https://widgetic.com/terms' },
  ]);
  const { problems } = findSiteLinkProblems({ links: allowedLinks, configuration });
  assert.equal(problems.length, 1, 'only the link outside the allowed file is a problem');
  assert.match(problems[0], /^docs\/page\.mdx:1: /);

  const { problems: afterTheLinkWentAway } = findSiteLinkProblems({ links: linksIn('https://widgetic.com'), configuration });
  assert.ok(afterTheLinkWentAway.some((problem) => problem.includes('The allowance for /terms in resources/license.mdx allows nothing any more')), afterTheLinkWentAway.join('\n'));
});

test('a listed page that nothing links to is reported, so the list does not keep pages the docs left', () => {
  const links = linksIn('https://widgetic.com/signup');
  const { unusedPages } = findSiteLinkProblems({ links, configuration: configurationOf() });
  assert.deepEqual(unusedPages.sort(), ['/', '/workspaces']);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The configuration and the site
// ---------------------------------------------------------------------------------------------------------------------------------

test('a configuration that is right has no problems', () => {
  assert.deepEqual(findConfigurationProblems(configurationOf()), []);
});

test('a page needs its path, a +page route and a description, and a path is listed once', () => {
  const problems = findConfigurationProblems({
    pages: [
      { path: 'pricing', route: 'src/routes/pricing/+page.svelte', what: 'Plans.' },
      { path: '/privacy', route: 'src/routes/privacy/+server.ts', what: 'Redirects.' },
      { path: '/signup', route: 'src/routes/signup/+page.svelte' },
      { path: '/signup', route: 'src/routes/signup/+page.svelte', what: 'Again.' },
    ],
  });
  assert.ok(problems.some((line) => line.includes('Page "pricing" needs a "path" that starts with a slash')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('Page "/privacy" needs a "route": the +page file')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('Page "/signup" needs a "what"')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('Two pages have the path "/signup"')), problems.join('\n'));
});

test('an allowance needs a reason', () => {
  const problems = findConfigurationProblems(configurationOf({ allowed: [{ file: 'a.mdx', path: '/terms' }] }));
  assert.ok(problems.some((line) => line.includes('The allowance for /terms in a.mdx needs a "reason"')), problems.join('\n'));
});

test('a page whose route file is gone, and a settings page the dialog does not have, are problems of the site', () => {
  const configuration = configurationOf();
  const existingRouteFiles = new Set(['src/routes/+page.svelte', 'src/routes/signup/+page.svelte']);
  const problems = findSiteFactsProblems({ configuration, existingRouteFiles, settingsPageIds: ['workspace', 'team'] });

  assert.equal(problems.length, 2);
  assert.match(problems[0], /^\/workspaces is listed with the route src\/routes\/\(authenticated\)\/workspaces\/\+page\.svelte, which the site does not have/);
  assert.match(problems[1], /The settings page "api-keys" is listed, but the dialog has only "workspace", "team"\./);

  assert.deepEqual(
    findSiteFactsProblems({
      configuration,
      existingRouteFiles: new Set(configuration.pages.map((page) => page.route)),
      settingsPageIds: ['workspace', 'api-keys'],
    }),
    [],
  );
});

// ---------------------------------------------------------------------------------------------------------------------------------
// This repository
// ---------------------------------------------------------------------------------------------------------------------------------

test('the configuration of this repository is right', () => {
  assert.deepEqual(findConfigurationProblems(readConfiguration()), []);
});

test('every link of these docs to the Widgetic site opens a listed page', () => {
  const configuration = readConfiguration();
  const files = readLinkedFiles(configuration);
  assert.ok(files.some((file) => file.file === 'docs/introduction.mdx'), 'the pages are among the files read');
  assert.ok(files.some((file) => file.file === 'docs.json'), 'the navigation is among the files read');

  const links = findSiteLinks(files);
  assert.ok(links.length >= 10, `only ${links.length} links to the site were found`);
  const { problems, unusedPages } = findSiteLinkProblems({ links, configuration });
  assert.deepEqual(problems, []);
  assert.deepEqual(unusedPages, []);
});

test('with the site checked out, every listed page has its route file and every settings page exists', (context) => {
  const configuration = readConfiguration();
  const siteFacts = readSiteFacts(configuration);
  if (!siteFacts) {
    context.skip('the site is not checked out next to this repository');
    return;
  }
  assert.deepEqual(findSiteFactsProblems({ configuration, ...siteFacts }), []);
});
