'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const {
  collapseWhiteSpace,
  readCodeSpans,
  readCommandsHoldingAWorkspace,
  readEnvironmentVariables,
  readExitCodes,
  readFlags,
  readGroupFacts,
  readIndexFacts,
  readSection,
  readSourceValue,
  readTableRows,
  splitTableRow,
  stripComments,
} = require('../lib/cliDocs/readers');

const PAGE = [
  '---',
  'title: Example',
  '---',
  '',
  'Intro.',
  '',
  '## First',
  '',
  'Text of the first section.',
  '',
  '```markdown',
  '## Not a heading',
  '```',
  '',
  '| Code | Meaning |',
  '|------|:-------:|',
  '| `0` | It worked. |',
  '| `1` | Anything else. |',
  '',
  'After the table.',
  '',
  '| Other | Table |',
  '|-------|-------|',
  '| `9` | Not read. |',
  '',
  '## Second',
  '',
  'Text of the second section.',
].join('\n');

describe('readSection', () => {
  it('returns the text between a heading and the next one', () => {
    const section = readSection(PAGE, 'First');
    assert.match(section, /Text of the first section/);
    assert.doesNotMatch(section, /Text of the second section/);
  });

  it('does not take a heading line inside a fenced block for the end of the section', () => {
    assert.match(readSection(PAGE, 'First'), /After the table/);
  });

  it('reads the last section to the end of the page', () => {
    assert.equal(readSection(PAGE, 'Second').trim(), 'Text of the second section.');
  });

  it('returns undefined when the page has no such section', () => {
    assert.equal(readSection(PAGE, 'Third'), undefined);
  });

  it('does not take a heading of a deeper level for a section', () => {
    assert.equal(readSection('## One\n\n### Two\n\ntext\n\n## Three\n', 'Two'), undefined);
  });
});

describe('tables', () => {
  it('splits a row into its cells', () => {
    assert.deepEqual(splitTableRow('| `a` | b c |'), ['`a`', 'b c']);
  });

  it('keeps an escaped pipe inside a cell', () => {
    assert.deepEqual(splitTableRow('| a \\| b | c |'), ['a | b', 'c']);
  });

  it('reads the rows of the first table without its header and its separator', () => {
    assert.deepEqual(readTableRows(readSection(PAGE, 'First')), [
      ['`0`', 'It worked.'],
      ['`1`', 'Anything else.'],
    ]);
  });

  it('reads nothing from a text with no table', () => {
    assert.deepEqual(readTableRows('Just text.\n'), []);
  });

  it('lists the code spans of a cell', () => {
    assert.deepEqual(readCodeSpans('`NO_UPDATE_NOTIFIER`, `WIDGETIC_NO_UPDATE_CHECK`'), ['NO_UPDATE_NOTIFIER', 'WIDGETIC_NO_UPDATE_CHECK']);
    assert.deepEqual(readCodeSpans('no code'), []);
  });

  it('makes every run of white space one space', () => {
    assert.equal(collapseWhiteSpace('a\n  b\t\tc'), 'a b c');
  });
});

const INDEX_PAGE = [
  '- `widgetic api <group> <command>`: 159 operations of the public REST API, in 15 groups.',
  '- `widgetic mcp <command>`: 56 tools of the MCP server (tool contract 1.26.0), the AI build tools.',
  '',
  '11 operations (`public-embed`) are left out of `--help` and of this reference.',
].join('\n');

describe('readIndexFacts', () => {
  it('reads the sizes the generated index states', () => {
    assert.deepEqual(readIndexFacts(INDEX_PAGE), {
      restOperations: 159,
      restGroups: 15,
      publicEmbedOperations: 11,
      mcpTools: 56,
      toolContractVersion: '1.26.0',
    });
  });

  it('says which sentence is missing when the generator changed its page', () => {
    assert.throws(() => readIndexFacts(INDEX_PAGE.replace('56 tools of the MCP server', 'many tools of the MCP server')), /N tools of the MCP server/);
    assert.throws(() => readIndexFacts('nothing'), /N operations of the public REST API/);
  });
});

describe('readGroupFacts', () => {
  const widgetsPage = ['## `widgetic api widgets get-widgets`', '', '- Reads.', '', '## `widgetic api widgets create-widget`', '', '- Writes.'].join('\n');
  const partnersPage = [
    '## `widgetic api partners get-my-partners`',
    '',
    '- Needs a partner API key (wgt_prt_…), or a key made in a partner workspace (wdg_org_…).',
    '',
    '## `widgetic api partners get-partner`',
    '',
    '- Needs a partner API key (wgt_prt_…), or a key made in a partner workspace (wdg_org_…).',
    '',
    '## `widgetic api partners list-things`',
    '',
    '- Reads.',
  ].join('\n');

  it('counts the commands of each group and those that need a partner key', () => {
    const groups = readGroupFacts({ 'api-widgets.mdx': widgetsPage, 'api-partners.mdx': partnersPage, 'index.mdx': INDEX_PAGE, 'mcp.mdx': '' });
    assert.deepEqual([...groups], [
      ['widgets', { commands: 2, partnerCommands: 0 }],
      ['partners', { commands: 3, partnerCommands: 2 }],
    ]);
  });
});

describe('readCommandsHoldingAWorkspace', () => {
  const mcpPage = [
    '### `widgetic mcp create-widget`',
    '',
    '| `--expected-workspace <text>` | text | | The workspace the user means. |',
    '',
    '### `widgetic mcp get-profile`',
    '',
    '| `--json` | | | Print JSON. |',
    '',
    '### `widgetic mcp save-workflow`',
    '',
    '| `--expected-workspace <text>` | text | | The workspace the user means. |',
  ].join('\n');

  it('names the commands whose table has the flag', () => {
    assert.deepEqual(readCommandsHoldingAWorkspace(mcpPage), ['create-widget', 'save-workflow']);
  });
});

describe('stripComments', () => {
  it('takes out line comments and block comments', () => {
    const code = ['const a = 1; // the first', '/* a block', 'over two lines */', 'const b = 2;'].join('\n');
    assert.equal(stripComments(code).replace(/\s+/g, ' ').trim(), 'const a = 1; const b = 2;');
  });

  it('leaves the two slashes of an address', () => {
    assert.match(stripComments("const url = 'https://registry.npmjs.org'; // npm"), /https:\/\/registry\.npmjs\.org/);
  });
});

describe('what the code of the CLI names', () => {
  const sources = [
    [
      '// WIDGETIC_ONLY_IN_A_COMMENT is not read',
      'const key = environment.env.WIDGETIC_API_KEY;',
      "const quiet = environment.env['NO_UPDATE_NOTIFIER'];",
      "const registry = environment.env.npm_config_registry ?? 'https://registry.npmjs.org';",
      "const prefix = 'WIDGETIC_';",
      "program.option('--wait', 'Keep asking');",
      '// --not-a-flag in a comment',
    ].join('\n'),
    "const profile = process.env.WIDGETIC_PROFILE; // --profile <name>\nprogram.option('--with-key');",
  ];

  it('lists the environment variables, WIDGETIC_* and the two of other programs', () => {
    assert.deepEqual([...readEnvironmentVariables(sources)].sort(), ['NO_UPDATE_NOTIFIER', 'WIDGETIC_API_KEY', 'WIDGETIC_PROFILE', 'npm_config_registry']);
  });

  it('lists the flags, leaving the comments out', () => {
    assert.deepEqual([...readFlags(sources)].sort(), ['--wait', '--with-key']);
  });
});

describe('readExitCodes', () => {
  const errorsSource = [
    '/** 0 ok */',
    'export const EXIT_CODES = {',
    '\tok: 0,',
    '\tfailure: 1,',
    '\tupgrade: 7',
    '} as const;',
  ].join('\n');

  it('reads the names and the numbers', () => {
    assert.deepEqual([...readExitCodes(errorsSource)], [
      ['ok', 0],
      ['failure', 1],
      ['upgrade', 7],
    ]);
  });

  it('says what changed when the object is gone', () => {
    assert.throws(() => readExitCodes('export const CODES = {};'), /no EXIT_CODES object/);
  });
});

describe('readSourceValue', () => {
  it('reads the first group of the pattern and drops the separators of a number', () => {
    assert.equal(readSourceValue('BACKGROUND_TIMEOUT_MILLISECONDS: 2_000,', 'BACKGROUND_TIMEOUT_MILLISECONDS:\\s*([\\d_]+)'), '2000');
  });

  it('reads nothing from a comment', () => {
    assert.equal(readSourceValue('// MAX_ATTEMPTS: 9\nMAX_ATTEMPTS: 3', 'MAX_ATTEMPTS:\\s*(\\d+)'), '3');
  });

  it('is undefined when the pattern finds nothing', () => {
    assert.equal(readSourceValue('const a = 1;', 'MAX_ATTEMPTS:\\s*(\\d+)'), undefined);
  });

  it('does not take a glob in a JSON file for a comment', () => {
    const packageJson = '{"files":["dist/**/*.js"],"engines":{"node":">=22.12.0"}}';
    assert.equal(readSourceValue(packageJson, '"node":\\s*">=(\\d+\\.\\d+\\.\\d+)"'), '22.12.0');
  });
});
