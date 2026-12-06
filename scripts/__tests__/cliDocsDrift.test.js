'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const {
  checkCliDocs,
  checkEnvironmentVariables,
  checkExitCodes,
  checkFindACommandPage,
  checkNamedThings,
  checkPinnedVersions,
  checkReferenceCopy,
  checkStatedNumbers,
  checkWrittenFor,
  findPinnedVersions,
} = require('../lib/cliDocs/drift');
const { renderWithVariables } = require('../lib/docsVariables');
const { readSiteVariables } = require('../lib/docsVariablesFiles');

// ---------------------------------------------------------------------------------------------------------------------------------
// A small CLI and the pages written from it. Every rule is tried by changing one thing of this set.
// ---------------------------------------------------------------------------------------------------------------------------------

const INDEX_PAGE = [
  '- `widgetic api <group> <command>`: 159 operations of the public REST API, in 2 groups.',
  '- `widgetic mcp <command>`: 56 tools of the MCP server (tool contract 1.26.0), the AI build tools.',
  '- `widgetic auth`, `widgetic doctor`, `widgetic schema`, `widgetic update`: log in, check the install, print a schema, update.',
  '',
  '## Exit codes',
  '',
  '| Code | Meaning |',
  '| --- | --- |',
  '| 0 | It worked. |',
  '| 1 | Anything else. |',
  '| 7 | This CLI is too old. |',
  '',
  '11 operations (`public-embed`) are left out of `--help` and of this reference.',
].join('\n');

const WIDGETS_PAGE = [
  '## `widgetic api widgets get-widgets`',
  '',
  '## `widgetic api widgets create-widget`',
  '',
  '## `widgetic api widgets get-widget`',
].join('\n');

const PARTNERS_PAGE = [
  '## `widgetic api partners get-my-partners`',
  '',
  '- Needs a partner API key (wgt_prt_…).',
  '',
  '## `widgetic api partners get-partner`',
  '',
  '- Needs a partner API key (wgt_prt_…).',
].join('\n');

const MCP_PAGE = [
  '### `widgetic mcp create-widget`',
  '',
  '- Tool: `create_widget`',
  '',
  '| `--expected-workspace <text>` | text | | The workspace the user means. |',
  '',
  '### `widgetic mcp get-profile`',
  '',
  '- Tool: `get_profile`',
].join('\n');

const REFERENCE_PAGES = { 'index.mdx': INDEX_PAGE, 'api-widgets.mdx': WIDGETS_PAGE, 'api-partners.mdx': PARTNERS_PAGE, 'mcp.mdx': MCP_PAGE };

const PAGES = {
  'getting-started': [
    'The package (current release **0.1.16**) has two halves:',
    '',
    '- `widgetic api <group> <command>` runs one operation: 159 of them today.',
    '- `widgetic mcp <command>` runs one tool: 56 today, at tool contract **1.26.0**.',
    '',
    'The CLI needs Node 22.12 or later.',
    '',
    '```bash',
    'widgetic mcp create-widget --wait',
    '```',
  ].join('\n'),
  configuration: [
    '## Environment variables',
    '',
    '| Variable | What it does |',
    '|----------|--------------|',
    '| `WIDGETIC_API_KEY` | The API key. |',
    '| `npm_config_registry` | The npm registry. |',
    '',
    'The folder is `$XDG_CONFIG_HOME/widgetic` when that is set.',
    '',
    '## Check the setup',
    '',
    '```text',
    '[ok]   CLI         @widgetic/cli/0.1.16 on Node 22.14.0 (linux)',
    '[ok]   Contracts   @widgetic/api-contracts 1.11.148: 170 REST operations, 56 MCP tools, tool contract 1.26.0',
    '```',
    '',
    'A new version asks: (runs `npm install -g @widgetic/cli@0.2.0`) [y/N]',
  ].join('\n'),
  'keys-and-workspaces': [
    '| Commands | The key they need |',
    '|----------|-------------------|',
    '| `widgetic api partners` (2 of 2 commands) | A partner key. |',
    '| The 11 `public-embed` operations | None. |',
    '',
    'Of the `widgetic mcp` commands, 1 take `--expected-workspace <name>`: the ones that start a widget.',
  ].join('\n'),
  'scripts-and-ci': [
    '## Exit codes',
    '',
    '| Code | Meaning | What to do |',
    '|------|---------|------------|',
    '| `0` | It worked. | |',
    '| `1` | Anything else. | Run `widgetic doctor`. |',
    '| `7` | Too old. | Run `widgetic update`. |',
    '',
    'The CLI tries a call at most three times.',
    '',
    '```yaml',
    '      - run: npm install -g @widgetic/cli@0.1.16',
    '```',
  ].join('\n'),
  'find-a-command': [
    '## From an endpoint to its command',
    '',
    'The last two parts of the address of an endpoint page are the group and the command:',
    '',
    '| The page | Its command |',
    '| --- | --- |',
    '| `/api-reference/widgets/get-widgets` | `widgetic api widgets get-widgets` |',
    '| `/api-reference/partners/get-my-partners` | `widgetic api partners get-my-partners` |',
    '',
    '## The groups of the REST API',
    '',
    '| Group | What it covers | In the API reference |',
    '| --- | --- | --- |',
    '| `partners` | A partner account. | [Partners](/api-reference/partners/get-my-partners) |',
    '| `widgets` | Your library of widgets. | [Widgets](/api-reference/widgets/get-widgets) |',
  ].join('\n'),
};

/**
 * What docs.json holds when it is current for this CLI: what `{{name}}` is on the pages. `cliContractOperations` is the operations of the
 * reference (159) and the ones that browsers call (11), which is what `widgetic doctor` counts.
 */
const VARIABLES = {
  cliContractOperations: '170',
  cliContractsVersion: '1.11.148',
  cliMcpTools: '56',
  cliRestOperations: '159',
  cliToolContractVersion: '1.26.0',
  cliVersion: '0.1.16',
};

/**
 * The pages as the files hold them: a number that a release changes is a variable. `PAGES` above is what the reader gets from them, with
 * the numbers in place, and it is what the rules of each sentence read.
 */
const SOURCE_PAGES = {
  'getting-started': PAGES['getting-started']
    .replace('(current release **0.1.16**)', '(current release **{{cliVersion}}**)')
    .replace('159 of them today', '{{cliRestOperations}} of them today')
    .replace('56 today, at tool contract **1.26.0**', '{{cliMcpTools}} today, at tool contract **{{cliToolContractVersion}}**'),
  configuration: PAGES.configuration
    .replace('@widgetic/cli/0.1.16 on Node', '@widgetic/cli/{{cliVersion}} on Node')
    .replace(
      '@widgetic/api-contracts 1.11.148: 170 REST operations, 56 MCP tools, tool contract 1.26.0',
      '@widgetic/api-contracts {{cliContractsVersion}}: {{cliContractOperations}} REST operations, {{cliMcpTools}} MCP tools, tool contract {{cliToolContractVersion}}',
    ),
  'keys-and-workspaces': PAGES['keys-and-workspaces'],
  'scripts-and-ci': PAGES['scripts-and-ci'].replace('@widgetic/cli@0.1.16', '@widgetic/cli@{{cliVersion}}'),
  'find-a-command': PAGES['find-a-command'],
};

const CONFIG = {
  systemVariables: ['XDG_CONFIG_HOME'],
  writtenFor: [
    {
      name: 'a call is tried at most 3 times',
      file: 'src/constants.ts',
      pattern: 'MAX_ATTEMPTS:\\s*([\\d_]+)',
      value: 3,
      page: 'scripts-and-ci',
      phrase: 'at most three times',
    },
  ],
};

const CLI = {
  packageVersion: '0.1.16',
  contractsVersion: '1.11.148',
  referencePages: REFERENCE_PAGES,
  sourceFiles: {
    'package.json': '{"version":"0.1.16","engines":{"node":">=22.12.0"}}',
    'src/errors.ts': 'export const EXIT_CODES = { ok: 0, failure: 1, upgrade: 7 } as const;',
    'src/constants.ts': 'export const RETRY_CONFIG = { MAX_ATTEMPTS: 3 } as const;',
    'src/config.ts': "const key = env.WIDGETIC_API_KEY; const registry = env.npm_config_registry; const folder = env.XDG_CONFIG_HOME; program.option('--wait');",
  },
};

const INPUT = { pages: SOURCE_PAGES, siteReferencePages: REFERENCE_PAGES, registryVersion: '0.1.16', config: CONFIG, cli: CLI, variables: VARIABLES };

/** The set of pages with one text of one page changed: `from` must be there, so a test cannot change nothing. */
function withChange(pages, pageName, from, to) {
  assert.ok(pages[pageName].includes(from), `the fixture of ${pageName} has no "${from}"`);
  return { ...pages, [pageName]: pages[pageName].replace(from, to) };
}

describe('the set of pages the tests start from', () => {
  it('agrees with the small CLI', () => {
    const { problems } = checkCliDocs(INPUT);
    assert.deepEqual(problems, []);
  });

  it('is the same pages twice: with the variables, and with the numbers they stand for', () => {
    for (const name of Object.keys(PAGES)) {
      assert.equal(renderWithVariables(SOURCE_PAGES[name], VARIABLES), PAGES[name], `${name}: the source with its variables put in is the published page`);
    }
    assert.ok(Object.values(SOURCE_PAGES).some((text) => text.includes('{{cliVersion}}')), 'the source pages do use variables');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------

describe('checkReferenceCopy', () => {
  it('accepts a copy that is the CLI reference', () => {
    assert.deepEqual(checkReferenceCopy({ cliPages: REFERENCE_PAGES, sitePages: { ...REFERENCE_PAGES } }), []);
  });

  it('reports a page that is missing, one that differs and one that is left over, by name', () => {
    const problems = checkReferenceCopy({
      cliPages: { 'a.mdx': 'new', 'b.mdx': 'changed', 'c.mdx': 'same' },
      sitePages: { 'b.mdx': 'old', 'c.mdx': 'same', 'd.mdx': 'gone' },
    });
    assert.equal(problems.length, 3);
    assert.match(problems[0], /commands\/a\.mdx is not here/);
    assert.match(problems[1], /commands\/b\.mdx is not the page the CLI generates/);
    assert.match(problems[2], /commands\/d\.mdx is a page the CLI no longer generates/);
    for (const problem of problems) assert.match(problem, /sync-cli-docs/);
  });
});

describe('checkPinnedVersions', () => {
  it('finds the three places that pin a release, and not the example of the question the CLI asks', () => {
    const mentions = findPinnedVersions(
      [
        'current release **0.1.16**',
        '@widgetic/cli/0.1.16 on Node 22.14.0',
        'npm install -g @widgetic/cli@0.1.16',
        'Update now? (runs `npm install -g @widgetic/cli@0.2.0`) [y/N]',
      ].join('\n'),
    );
    assert.deepEqual(mentions.map((mention) => mention.version), ['0.1.16', '0.1.16', '0.1.16']);
  });

  it('accepts pages that write the release as {{cliVersion}}', () => {
    assert.deepEqual(checkPinnedVersions({ pages: SOURCE_PAGES, registryVersion: '0.1.16', cliVersion: '0.1.16' }), []);
  });

  it('reports each place that writes the release as a number, the one that is right today as well: it is wrong after the next release', () => {
    const problems = checkPinnedVersions({ pages: PAGES, registryVersion: '0.1.16' });
    assert.equal(problems.length, 3);
    assert.match(problems[0], /^docs\/cli\/getting-started\.mdx writes the release of the CLI as a number, 0\.1\.16 \("current release \*\*0\.1\.16\*\*"\): write \{\{cliVersion\}\} there/);
    assert.match(problems[1], /^docs\/cli\/configuration\.mdx writes the release of the CLI as a number, 0\.1\.16/);
    assert.match(problems[2], /^docs\/cli\/scripts-and-ci\.mdx writes the release of the CLI as a number, 0\.1\.16 \("npm install -g @widgetic\/cli@0\.1\.16"\)/);
  });

  it('says to sync the registry first when the CLI is ahead of the snapshot of npm', () => {
    const [problem] = checkPinnedVersions({ pages: SOURCE_PAGES, registryVersion: '0.1.16', cliVersion: '0.1.17' });
    assert.match(problem, /CLI is at 0\.1\.17/);
    assert.match(problem, /sync-sdk-docs/);
  });

  it('says that the checkout is old when the CLI is behind', () => {
    const [problem] = checkPinnedVersions({ pages: SOURCE_PAGES, registryVersion: '0.1.16', cliVersion: '0.1.15' });
    assert.match(problem, /old checkout/);
  });
});

describe('checkStatedNumbers', () => {
  const run = (pages, overrides = {}) => checkStatedNumbers({ pages, siteReferencePages: REFERENCE_PAGES, contractsVersion: '1.11.148', ...overrides });

  it('accepts numbers that are the reference', () => {
    assert.deepEqual(run(PAGES), []);
  });

  it('reports a wrong number of REST operations and of tools', () => {
    const [operations] = run(withChange(PAGES, 'getting-started', '159 of them today', '158 of them today'));
    assert.match(operations, /getting-started\.mdx says the number of REST operations is 158, and the reference says 159/);
    const [tools] = run(withChange(PAGES, 'getting-started', '56 today', '55 today'));
    assert.match(tools, /the number of MCP tools is 55, and the reference says 56/);
  });

  it('reports a wrong tool contract in the first steps and in the output of doctor', () => {
    const [first] = run(withChange(PAGES, 'getting-started', '**1.26.0**', '**1.25.0**'));
    assert.match(first, /tool contract is 1\.25\.0, and the reference says 1\.26\.0/);
    const [second] = run(withChange(PAGES, 'configuration', 'tool contract 1.26.0', 'tool contract 1.25.0'));
    assert.match(second, /shows tool contract 1\.25\.0/);
  });

  it('counts the operations that browsers call in what doctor prints', () => {
    const [problem] = run(withChange(PAGES, 'configuration', '170 REST operations', '159 REST operations'));
    assert.match(problem, /REST operations `widgetic doctor` counts is 159, and the reference says 170/);
  });

  it('compares the version of the contracts only when the CLI is known', () => {
    const pages = withChange(PAGES, 'configuration', 'api-contracts 1.11.148', 'api-contracts 1.11.100');
    assert.match(run(pages)[0], /api-contracts 1\.11\.100 .* the CLI is built from 1\.11\.148/);
    assert.deepEqual(run(pages, { contractsVersion: undefined }), []);
  });

  it('reports a group that needs a partner key and is not on the page, and one that is not a group', () => {
    const missing = run(withChange(PAGES, 'keys-and-workspaces', '`widgetic api partners` (2 of 2 commands)', '`widgetic api widgets` (0 of 3 commands)'));
    assert.ok(missing.some((problem) => /does not name `widgetic api partners`/.test(problem)));
    const unknown = run(withChange(PAGES, 'keys-and-workspaces', '`widgetic api partners` (2 of 2 commands)', '`widgetic api partners` (2 of 2 commands), `widgetic api ghosts` (1 of 1)'));
    assert.ok(unknown.some((problem) => /`widgetic api ghosts`, which is not a group/.test(problem)));
  });

  it('reports wrong counts for a group', () => {
    const [problem] = run(withChange(PAGES, 'keys-and-workspaces', '(2 of 2 commands)', '(1 of 2 commands)'));
    assert.match(problem, /says 1 of 2 commands of `widgetic api partners` need a partner key, and the reference says 2 of 2/);
  });

  it('reports a wrong number of operations that no key is needed for, and of commands that hold a workspace', () => {
    const [embed] = run(withChange(PAGES, 'keys-and-workspaces', 'The 11 `public-embed`', 'The 12 `public-embed`'));
    assert.match(embed, /`public-embed` operations is 12, and the reference says 11/);
    const [holding] = run(withChange(PAGES, 'keys-and-workspaces', 'commands, 1 take', 'commands, 2 take'));
    assert.match(holding, /take `--expected-workspace` is 2, and the reference says 1/);
  });

  it('reports a sentence that was reworded instead of checking nothing', () => {
    const problems = run(withChange(PAGES, 'getting-started', '159 of them today', 'many of them'));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /getting-started\.mdx has no sentence like "159 of them today"/);
  });

  it('finds a sentence that the page breaks over two lines', () => {
    assert.deepEqual(run(withChange(PAGES, 'getting-started', '159 of them today', '159 of\nthem today')), []);
  });
});

describe('checkEnvironmentVariables', () => {
  const sourceTexts = Object.values(CLI.sourceFiles);
  const run = (configurationPage, overrides = {}) => checkEnvironmentVariables({ configurationPage, sourceTexts, systemVariables: ['XDG_CONFIG_HOME'], ...overrides });

  it('accepts a table that lists what the code reads', () => {
    assert.deepEqual(run(PAGES.configuration), []);
  });

  it('reports a variable that the code reads and the table does not list', () => {
    const [problem] = run(withChange(PAGES, 'configuration', '| `WIDGETIC_API_KEY` | The API key. |\n', '').configuration);
    assert.match(problem, /does not list WIDGETIC_API_KEY/);
  });

  it('reports a variable that the table lists and the code does not read', () => {
    const [problem] = run(withChange(PAGES, 'configuration', '| `npm_config_registry` |', '| `WIDGETIC_GHOST`, `npm_config_registry` |').configuration);
    assert.match(problem, /lists WIDGETIC_GHOST .* does not read it/);
  });

  it('reads a cell that lists two variables', () => {
    const page = '## Environment variables\n\n| Variable | What |\n|---|---|\n| `WIDGETIC_API_KEY`, `npm_config_registry` | Both. |\n';
    assert.deepEqual(run(page, { systemVariables: [] }), []);
  });

  it('checks the variables of the operating system by the words of the page, in both directions', () => {
    const [unexplained] = run(PAGES.configuration.replace('$XDG_CONFIG_HOME/widgetic', 'a folder'));
    assert.match(unexplained, /does not mention XDG_CONFIG_HOME, and the CLI reads it/);
    const [ghost] = run(`${PAGES.configuration}\n\nOn Windows it is %APPDATA%.`, { systemVariables: ['XDG_CONFIG_HOME', 'APPDATA'] });
    assert.match(ghost, /mentions APPDATA, and the CLI does not read it/);
  });

  it('says so when the page has no section of environment variables', () => {
    const [problem] = run('## Something else\n');
    assert.match(problem, /no "Environment variables" section/);
  });
});

describe('checkExitCodes', () => {
  const errorsSource = CLI.sourceFiles['src/errors.ts'];

  it('accepts the codes of the code and of the reference', () => {
    assert.deepEqual(checkExitCodes({ scriptsPage: PAGES['scripts-and-ci'], indexPage: INDEX_PAGE, errorsSource }), []);
  });

  it('reports a code that the page does not explain', () => {
    const [problem] = checkExitCodes({
      scriptsPage: PAGES['scripts-and-ci'],
      indexPage: INDEX_PAGE,
      errorsSource: 'export const EXIT_CODES = { ok: 0, failure: 1, upgrade: 7, teapot: 8 } as const;',
    });
    assert.match(problem, /explains the exit codes 0, 1, 7, and the CLI \(src\/errors\.ts\) has 0, 1, 7, 8/);
  });

  it('reports a code that the generated reference has and the page does not', () => {
    const [problem] = checkExitCodes({ scriptsPage: PAGES['scripts-and-ci'], indexPage: INDEX_PAGE.replace('| 7 |', '| 6 |') });
    assert.match(problem, /the generated reference \(docs\/cli\/commands\/index\.mdx\) has 0, 1, 6/);
  });

  it('checks only the reference when the CLI is not there', () => {
    assert.deepEqual(checkExitCodes({ scriptsPage: PAGES['scripts-and-ci'], indexPage: INDEX_PAGE }), []);
  });

  it('says so when a page has no table of exit codes', () => {
    assert.match(checkExitCodes({ scriptsPage: 'Nothing.', indexPage: INDEX_PAGE })[0], /no "Exit codes" section/);
    assert.match(checkExitCodes({ scriptsPage: PAGES['scripts-and-ci'], indexPage: 'Nothing.' })[0], /reference has no "Exit codes" table/);
  });
});

describe('checkWrittenFor', () => {
  const readCliFile = (filePath) => CLI.sourceFiles[filePath];
  const [entry] = CONFIG.writtenFor;
  const run = (overrides = {}) => checkWrittenFor({ entries: [entry], pages: PAGES, readCliFile, ...overrides });

  it('accepts a CLI and a page that still say what the entry says', () => {
    assert.deepEqual(run(), []);
  });

  it('reports a value of the CLI that moved, and says which side to update', () => {
    const [problem] = run({ readCliFile: () => 'MAX_ATTEMPTS: 4' });
    assert.match(problem, /the CLI now has 4 \(src\/constants\.ts\) and docs\/cli\/scripts-and-ci\.mdx was written for 3/);
    assert.match(problem, /"value" and "phrase"/);
  });

  it('reports words of the page that changed', () => {
    const [problem] = run({ pages: withChange(PAGES, 'scripts-and-ci', 'at most three times', 'a few times') });
    assert.match(problem, /no longer says "at most three times"/);
  });

  it('checks the words alone when the CLI is not there', () => {
    assert.deepEqual(run({ readCliFile: undefined }), []);
    assert.equal(run({ readCliFile: undefined, pages: withChange(PAGES, 'scripts-and-ci', 'at most three times', 'often') }).length, 1);
  });

  it('reports a pattern that finds nothing and a file that is gone', () => {
    assert.match(run({ readCliFile: () => 'const a = 1;' })[0], /is not found in src\/constants\.ts/);
    assert.match(run({ readCliFile: () => undefined })[0], /reads src\/constants\.ts, which the CLI does not have/);
  });

  it('reports an entry about a page that is not written by hand', () => {
    assert.match(run({ entries: [{ ...entry, page: 'ghost' }] })[0], /about the page "ghost"/);
  });

  it('compares a value the entry writes as text, like a version', () => {
    const versionEntry = { ...entry, file: 'package.json', pattern: '"node":\\s*">=(\\d+\\.\\d+\\.\\d+)"', value: '22.12.0', page: 'getting-started', phrase: 'Node 22.12 or later' };
    assert.deepEqual(run({ entries: [versionEntry] }), []);
    assert.match(run({ entries: [{ ...versionEntry, value: '20.0.0' }] })[0], /the CLI now has 22\.12\.0/);
  });
});

describe('checkNamedThings', () => {
  const sourceTexts = Object.values(CLI.sourceFiles);

  it('accepts what the reference and the code have', () => {
    assert.deepEqual(checkNamedThings({ pages: PAGES, siteReferencePages: REFERENCE_PAGES, sourceTexts }).problems, []);
  });

  it('reports a flag that the code does not have', () => {
    const pages = withChange(PAGES, 'getting-started', 'create-widget --wait', 'create-widget --waiting');
    const { problems } = checkNamedThings({ pages, siteReferencePages: REFERENCE_PAGES, sourceTexts });
    assert.ok(problems.some((problem) => /--waiting is not a flag of the CLI/.test(problem)));
  });

  it('reports a command that the reference does not have', () => {
    const pages = withChange(PAGES, 'getting-started', 'create-widget --wait', 'make-widget --wait');
    const { problems } = checkNamedThings({ pages, siteReferencePages: REFERENCE_PAGES, sourceTexts });
    assert.ok(problems.some((problem) => /"widgetic mcp make-widget" is not a command of the CLI/.test(problem)));
  });

  it('reports a variable that the code does not read', () => {
    const pages = withChange(PAGES, 'configuration', 'The npm registry.', 'The npm registry, or WIDGETIC_GHOST.');
    const { problems } = checkNamedThings({ pages, siteReferencePages: REFERENCE_PAGES, sourceTexts });
    assert.ok(problems.some((problem) => /WIDGETIC_GHOST is not an environment variable/.test(problem)));
  });

  it('knows the names that are npm\'s and not a tool', () => {
    const { problems } = checkNamedThings({ pages: PAGES, siteReferencePages: REFERENCE_PAGES, sourceTexts });
    assert.ok(!problems.some((problem) => /npm_config_registry/.test(problem)));
    const withFolder = { ...PAGES, configuration: `${PAGES.configuration}\n\nNot inside a \`node_modules\` folder.` };
    assert.deepEqual(checkNamedThings({ pages: withFolder, siteReferencePages: REFERENCE_PAGES, sourceTexts }).problems, []);
  });

  it('accepts what a page itself names when the CLI is not there, and says so', () => {
    const pages = withChange(PAGES, 'getting-started', 'create-widget --wait', 'create-widget --waiting');
    const { problems, notices } = checkNamedThings({ pages, siteReferencePages: REFERENCE_PAGES, sourceTexts: undefined });
    assert.deepEqual(problems, []);
    assert.match(notices[0], /CLI is not checked out/);
  });
});

describe('checkCliDocs', () => {
  it('says what it could not compare when the CLI is not checked out', () => {
    const { problems, notices } = checkCliDocs({ ...INPUT, cli: undefined });
    assert.deepEqual(problems, []);
    assert.ok(notices.some((notice) => /not checked out next to this repository/.test(notice)));
  });

  it('still checks the numbers and the release without the CLI', () => {
    const pages = withChange(SOURCE_PAGES, 'getting-started', '{{cliRestOperations}} of them today', '150 of them today');
    const { problems } = checkCliDocs({ ...INPUT, pages, cli: undefined });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /getting-started\.mdx says the number of REST operations is 150, and the reference says 159/);
    const typedIn = checkCliDocs({ ...INPUT, pages: PAGES, cli: undefined });
    assert.equal(typedIn.problems.length, 3, 'every place that writes the release as a number is reported');
  });

  it('reads the pages as the reader gets them: a number typed in is checked like the number of a variable', () => {
    const { problems } = checkCliDocs({ ...INPUT, pages: withChange(SOURCE_PAGES, 'configuration', '{{cliContractOperations}} REST operations', '159 REST operations') });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /configuration\.mdx says the number of REST operations `widgetic doctor` counts is 159, and the reference says 170/);
  });

  it('compares the copy of the reference with the CLI when it is there', () => {
    const cli = { ...CLI, referencePages: { ...REFERENCE_PAGES, 'api-new.mdx': '## `widgetic api new thing`' } };
    const { problems } = checkCliDocs({ ...INPUT, cli });
    assert.deepEqual(problems, ['docs/cli/commands/api-new.mdx is not here, and the CLI generates it. Run `npm run sync-cli-docs`.']);
  });
});

describe('the variables of docs.json that the reference decides', () => {
  const run = (variables, overrides = {}) => checkCliDocs({ ...INPUT, variables, ...overrides });

  it('are the numbers of the generated index: operations, tools, tool contract, and the operations that doctor counts', () => {
    assert.deepEqual(run(VARIABLES).problems, []);
  });

  it('a number that is not the reference is one problem that names the variable and the command, not one for each sentence it is in', () => {
    const { problems } = run({ ...VARIABLES, cliMcpTools: '55' });
    assert.deepEqual(problems, ['docs.json says cliMcpTools is 55, and the reference (docs/cli/commands/index.mdx) says 56: run npm run sync-cli-docs.']);
  });

  it('a variable that was never written is reported the same way, and the sentences that use it are still read', () => {
    const withoutOne = { ...VARIABLES };
    delete withoutOne.cliRestOperations;
    assert.deepEqual(run(withoutOne).problems, ['docs.json has no variable cliRestOperations, and the reference (docs/cli/commands/index.mdx) says 159: run npm run sync-cli-docs.']);
    assert.deepEqual(run({}).problems.length, 5, 'docs.json without any of them lacks the five the reference decides');
  });

  it('the release of the contracts is the one of the CLI lock file, and is only compared while the CLI is there', () => {
    const stale = { ...VARIABLES, cliContractsVersion: '1.11.100' };
    assert.deepEqual(run(stale).problems, ['docs.json says cliContractsVersion is 1.11.100, and the CLI (its package-lock.json) says 1.11.148: run npm run sync-cli-docs.']);
    assert.deepEqual(run(stale, { cli: undefined }).problems, [], 'without the CLI there is nothing to compare it with');
  });

  it('the release of the CLI is the one on npm whatever docs.json says: the SDK check is the one that reports docs.json', () => {
    assert.deepEqual(run({ ...VARIABLES, cliVersion: '0.0.1' }).problems, []);
  });

  it('a placeholder no variable defines leaves its sentence unread, which is reported', () => {
    const pages = withChange(SOURCE_PAGES, 'getting-started', '{{cliMcpTools}} today', '{{cliMcpTool}} today');
    const { problems } = run(VARIABLES, { pages });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /getting-started\.mdx has no sentence like "56 today, at tool contract \*\*1\.26\.0\*\*"/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------

describe('checkFindACommandPage', () => {
  const run = (pageText) => checkFindACommandPage({ pageText, siteReferencePages: REFERENCE_PAGES });
  const change = (from, to) => withChange(PAGES, 'find-a-command', from, to)['find-a-command'];
  const widgetsRow = '| `widgets` | Your library of widgets. | [Widgets](/api-reference/widgets/get-widgets) |';

  it('accepts a page whose examples read the address as the command and whose table lists every group', () => {
    assert.deepEqual(run(PAGES['find-a-command']), []);
  });

  it('reports a group of the reference that the table does not list', () => {
    assert.deepEqual(run(change(`\n${widgetsRow}`, '')), [
      'docs/cli/find-a-command.mdx does not list `widgets` in its table of groups, and `widgetic api widgets` is a group of the reference. Add a row that links to one of its endpoints.',
    ]);
  });

  it('reports a row for a group the reference does not have, and a group listed twice', () => {
    assert.deepEqual(run(change(widgetsRow, `${widgetsRow}\n| \`gadgets\` | Gadgets. | [Gadgets](/api-reference/gadgets/get-gadgets) |`)), [
      'docs/cli/find-a-command.mdx lists `gadgets` among the groups of the REST API, and the reference has no group of that name.',
    ]);
    assert.deepEqual(run(change(widgetsRow, `${widgetsRow}\n${widgetsRow}`)), ['docs/cli/find-a-command.mdx lists `widgets` twice in its table of groups.']);
  });

  it('reports a row with no link to an endpoint page, or a link that is not one', () => {
    const expected = 'docs/cli/find-a-command.mdx has no link to an endpoint page of the API reference in the row of `widgets`, like [Widgets](/api-reference/widgets/get-widgets).';
    assert.deepEqual(run(change('| [Widgets](/api-reference/widgets/get-widgets) |', '| Widgets |')), [expected]);
    assert.deepEqual(run(change('(/api-reference/widgets/get-widgets) |', '(/docs/cli/commands/api-widgets) |')), [expected]);
    assert.deepEqual(run(change('(/api-reference/widgets/get-widgets) |', '(/api-reference/widgets) |')), [expected]);
  });

  it('reports a row that lands in another group, or on a command its group does not have', () => {
    assert.deepEqual(run(change('[Widgets](/api-reference/widgets/get-widgets)', '[Widgets](/api-reference/partners/get-my-partners)')), [
      'docs/cli/find-a-command.mdx links `widgets` to /api-reference/partners/get-my-partners, a page of the group `partners`: the row has to land in its own group.',
    ]);
    assert.deepEqual(run(change('[Widgets](/api-reference/widgets/get-widgets)', '[Widgets](/api-reference/widgets/get-gadgets)')), [
      'docs/cli/find-a-command.mdx links `widgets` to /api-reference/widgets/get-gadgets, and `widgetic api widgets` has no command get-gadgets (the address of an endpoint page is its group and its command).',
    ]);
  });

  it('lets the one group that is spelled two ways land on the page of its own address, and no other group on it', () => {
    // Mintlify writes the tag "A/B Testing" into an address as `ab-testing`; the group of the CLI is `a-b-testing`
    const referencePages = { ...REFERENCE_PAGES, 'api-a-b-testing.mdx': '## `widgetic api a-b-testing list-workspace-ab-tests`' };
    const abRow = '| `a-b-testing` | The A/B tests. | [A/B Testing](/api-reference/ab-testing/list-workspace-ab-tests) |';
    const withRow = change(widgetsRow, `${abRow}\n${widgetsRow}`);
    assert.deepEqual(checkFindACommandPage({ pageText: withRow, siteReferencePages: referencePages }), []);

    const widgetsOnTheirPage = withRow.replace('(/api-reference/widgets/get-widgets)', '(/api-reference/ab-testing/list-workspace-ab-tests)');
    assert.deepEqual(checkFindACommandPage({ pageText: widgetsOnTheirPage, siteReferencePages: referencePages }), [
      'docs/cli/find-a-command.mdx links `widgets` to /api-reference/ab-testing/list-workspace-ab-tests, a page of the group `ab-testing`: the row has to land in its own group.',
    ]);
  });

  it('reports an example whose command is not the address read as a command, or is not a command', () => {
    assert.deepEqual(run(change('| `widgetic api widgets get-widgets` |', '| `widgetic api widgets create-widget` |')), [
      'docs/cli/find-a-command.mdx says the command of /api-reference/widgets/get-widgets is `widgetic api widgets create-widget`, and the last two parts of the address make `widgetic api widgets get-widgets`.',
    ]);
    assert.deepEqual(
      run(change('| `/api-reference/widgets/get-widgets` | `widgetic api widgets get-widgets` |', '| `/api-reference/widgets/get-gadgets` | `widgetic api widgets get-gadgets` |')),
      ['docs/cli/find-a-command.mdx shows `widgetic api widgets get-gadgets` as an example, and the reference has no such command.'],
    );
    assert.deepEqual(run(change('| `/api-reference/widgets/get-widgets` |', '| `/docs/widgets/get-widgets` |')), [
      'docs/cli/find-a-command.mdx shows /docs/widgets/get-widgets as the page of an endpoint, and that is not an address like /api-reference/<group>/<command>.',
    ]);
  });

  it('reports a section that is gone, so that a reworded page does not quietly check nothing', () => {
    assert.match(run(change('## The groups of the REST API', '## The groups')).join('\n'), /has no "The groups of the REST API" section/);
    assert.match(run(change('## From an endpoint to its command', '## From an endpoint')).join('\n'), /has no "From an endpoint to its command" section/);
  });

  it('reports a group that is not written as code', () => {
    const [problem] = run(change('| `widgets` |', '| widgets |'));
    assert.match(problem, /has a row in its table of groups with no group in its first cell \("widgets"\)/);
  });

  it('is part of checkCliDocs when the page is there, and does not need the page when it is not (a set of pages that is not the site)', () => {
    const withoutRow = withChange(SOURCE_PAGES, 'find-a-command', `\n${widgetsRow}`, '');
    assert.equal(checkCliDocs({ ...INPUT, pages: withoutRow }).problems.length, 1);

    const { 'find-a-command': removedPage, ...pagesWithout } = SOURCE_PAGES;
    assert.ok(removedPage.length > 0);
    assert.deepEqual(checkCliDocs({ ...INPUT, pages: pagesWithout }).problems, []);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The real pages, without the CLI: what a docs-only checkout can still check
// ---------------------------------------------------------------------------------------------------------------------------------

describe('the real CLI pages', () => {
  const docsRoot = path.resolve(__dirname, '../..');
  const config = JSON.parse(fs.readFileSync(path.join(docsRoot, 'scripts/cli-docs.config.json'), 'utf8'));
  const readAll = (directory, extension) =>
    Object.fromEntries(
      fs
        .readdirSync(directory)
        .filter((name) => name.endsWith(extension))
        .map((name) => [name, fs.readFileSync(path.join(directory, name), 'utf8')]),
    );
  const pages = Object.fromEntries(config.handWrittenPages.map((name) => [name, fs.readFileSync(path.join(docsRoot, 'docs/cli', `${name}.mdx`), 'utf8')]));
  const siteReferencePages = readAll(path.join(docsRoot, 'docs/cli/commands'), '.mdx');
  const registry = JSON.parse(fs.readFileSync(path.join(docsRoot, 'openapi/sdk-registry.json'), 'utf8'));
  const registryVersion = registry.toolPackages['@widgetic/cli'].latest;

  it('lists every page written by hand that is in docs/cli', () => {
    const files = fs.readdirSync(path.join(docsRoot, 'docs/cli')).filter((name) => name.endsWith('.mdx')).map((name) => name.replace(/\.mdx$/, ''));
    assert.deepEqual([...files].sort(), [...config.handWrittenPages].sort());
  });

  it('agree with the generated reference and the release on npm, with the variables of docs.json put in', () => {
    const { problems } = checkCliDocs({ pages, siteReferencePages, registryVersion, config, cli: undefined, variables: readSiteVariables(docsRoot) });
    assert.deepEqual(problems, []);
  });

  it('write the release of the CLI and its numbers as variables, so that a release does not touch them', () => {
    assert.deepEqual(checkPinnedVersions({ pages, registryVersion, cliVersion: undefined }), []);
    assert.match(pages['getting-started'], /current release \*\*\{\{cliVersion\}\}\*\*/);
    assert.match(pages['getting-started'], /\{\{cliRestOperations\}\} of them today/);
  });

  it('has a phrase on its page for every constant the config lists', () => {
    const problems = checkWrittenFor({ entries: config.writtenFor, pages, readCliFile: undefined });
    assert.deepEqual(problems, []);
  });

  it('give "Find a command" a row for every group of the generated reference: take one away and the rule says which', () => {
    const pageText = pages['find-a-command'];
    assert.deepEqual(checkFindACommandPage({ pageText, siteReferencePages }), []);

    const withoutWidgets = pageText.replace(/^\| `widgets` \|.*\n/m, '');
    assert.notEqual(withoutWidgets, pageText, 'the real page has a row for widgets');
    assert.deepEqual(checkFindACommandPage({ pageText: withoutWidgets, siteReferencePages }), [
      'docs/cli/find-a-command.mdx does not list `widgets` in its table of groups, and `widgetic api widgets` is a group of the reference. Add a row that links to one of its endpoints.',
    ]);
  });
});
