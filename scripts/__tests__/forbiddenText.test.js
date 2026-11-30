'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compilePattern, describeMatch, findConfigurationProblems, findForbiddenText } = require('../lib/forbiddenText');
const { readConfiguration, readScannedFiles } = require('../lib/forbiddenTextFiles');

// The words below are built from parts: this file is scanned like every other, and must not hold what it tests for.
const MAILBOX = ['support', 'widgetic.com'].join('@');
const OTHER_MAILBOX = ['partners', 'Widgetic.com'].join('@');

const MAILBOX_RULE = {
  id: 'mailbox',
  pattern: '[A-Za-z0-9._%+-]+@widgetic[.]com',
  flags: 'i',
  problem: 'A mailbox on the Widgetic domain.',
  fix: 'Write "the support team".',
};

function configurationOf(overrides = {}) {
  return { rules: [MAILBOX_RULE], allowed: [], ...overrides };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Finding the text
// ---------------------------------------------------------------------------------------------------------------------------------

test('a match says the file, the line, the column, the rule and what to write instead', () => {
  const files = [{ file: 'docs/page.mdx', text: `First line.\nWrite to ${MAILBOX} today.\n` }];
  const { matches, unusedAllowances } = findForbiddenText({ files, configuration: configurationOf() });

  assert.deepEqual(unusedAllowances, []);
  assert.equal(matches.length, 1);
  assert.deepEqual(
    { file: matches[0].file, line: matches[0].line, column: matches[0].column, ruleId: matches[0].ruleId, text: matches[0].text, fix: matches[0].fix },
    { file: 'docs/page.mdx', line: 2, column: 10, ruleId: 'mailbox', text: MAILBOX, fix: 'Write "the support team".' },
  );
});

test('every match of a line is found, and the case of the flags is respected', () => {
  const files = [{ file: 'a.md', text: `${MAILBOX} and ${OTHER_MAILBOX}` }];
  const { matches } = findForbiddenText({ files, configuration: configurationOf() });
  assert.deepEqual(matches.map((match) => match.text), [MAILBOX, OTHER_MAILBOX]);

  const strict = configurationOf({ rules: [{ ...MAILBOX_RULE, flags: '' }] });
  const { matches: strictMatches } = findForbiddenText({ files, configuration: strict });
  assert.deepEqual(strictMatches.map((match) => match.text), [MAILBOX], 'without the flag i, a capital letter of the domain is not the domain');
});

test('text that is not forbidden is left alone: the word support, a mailbox of another domain, a link to a page', () => {
  const files = [
    {
      file: 'docs/page.mdx',
      text: ['Write to [the support team](/docs/introduction#need-help).', `Ada: ${['ada', 'example.com'].join('@')}`, 'widgetic.com is the site.'].join('\n'),
    },
  ];
  assert.deepEqual(findForbiddenText({ files, configuration: configurationOf() }).matches, []);
});

test('a line ending of Windows does not move the line numbers', () => {
  const files = [{ file: 'a.md', text: `one\r\ntwo\r\n${MAILBOX}\r\n` }];
  assert.equal(findForbiddenText({ files, configuration: configurationOf() }).matches[0].line, 3);
});

test('finding twice in a row gives the same answer: the compiled pattern keeps no position between lines', () => {
  const files = [{ file: 'a.md', text: `${MAILBOX}\n${MAILBOX}` }];
  const first = findForbiddenText({ files, configuration: configurationOf() }).matches;
  const second = findForbiddenText({ files, configuration: configurationOf() }).matches;
  assert.equal(first.length, 2);
  assert.deepEqual(second, first);
});

test('a match is described with where it is, what it is and what to do', () => {
  const [match] = findForbiddenText({ files: [{ file: 'docs/page.mdx', text: `x ${MAILBOX}` }], configuration: configurationOf() }).matches;
  const description = describeMatch(match);
  assert.match(description, /^docs\/page\.mdx:1:3 {2}\[mailbox\] {2}"/);
  assert.match(description, /Instead: Write "the support team"\./);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Allowances
// ---------------------------------------------------------------------------------------------------------------------------------

test('an allowance lets a rule stand in one file and nowhere else', () => {
  const files = [
    { file: 'resources/license.mdx', text: MAILBOX },
    { file: 'docs/page.mdx', text: MAILBOX },
  ];
  const configuration = configurationOf({ allowed: [{ rule: 'mailbox', file: 'resources/license.mdx', reason: 'It is the license.' }] });
  const { matches, unusedAllowances } = findForbiddenText({ files, configuration });

  assert.deepEqual(matches.map((match) => match.file), ['docs/page.mdx']);
  assert.deepEqual(unusedAllowances, []);
});

test('an allowance that allows nothing any more is reported, so it cannot hide the next time the text comes back', () => {
  const files = [{ file: 'resources/license.mdx', text: 'No address here.' }];
  const configuration = configurationOf({ allowed: [{ rule: 'mailbox', file: 'resources/license.mdx', reason: 'It is the license.' }] });
  const { matches, unusedAllowances } = findForbiddenText({ files, configuration });

  assert.deepEqual(matches, []);
  assert.equal(unusedAllowances.length, 1);
  assert.match(unusedAllowances[0], /rule "mailbox" for resources\/license\.mdx allows nothing any more/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The configuration
// ---------------------------------------------------------------------------------------------------------------------------------

test('a configuration that is right has no problems', () => {
  assert.deepEqual(findConfigurationProblems(configurationOf()), []);
});

test('a rule without an id, a pattern, a problem or a fix is a problem', () => {
  const problems = findConfigurationProblems({ rules: [{ id: 'a', pattern: 'x[y]' }, { pattern: 'z[w]', problem: 'p', fix: 'f' }] });
  assert.ok(problems.some((line) => line.includes('Rule "a" has no "problem"')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('Rule "a" has no "fix"')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('A rule has no "id"')), problems.join('\n'));
});

test('two rules with one id, and a pattern that is not a regular expression, are problems', () => {
  const problems = findConfigurationProblems({ rules: [MAILBOX_RULE, { ...MAILBOX_RULE }, { ...MAILBOX_RULE, id: 'broken', pattern: '([' }] });
  assert.ok(problems.some((line) => line.includes('Two rules have the id "mailbox"')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('Rule "broken" has a pattern that is not a regular expression')), problems.join('\n'));
});

test('a pattern that matches its own text is a problem, because the configuration is scanned too', () => {
  const problems = findConfigurationProblems({ rules: [{ ...MAILBOX_RULE, id: 'selfish', pattern: 'secret' }] });
  assert.ok(problems.some((line) => line.includes('Rule "selfish" has a pattern that matches its own text')), problems.join('\n'));
  assert.equal(compilePattern({ pattern: 'a', flags: 'g' }).flags, 'g', 'the flag g is never doubled');
});

test('an allowance without a reason, or for a rule that does not exist, is a problem', () => {
  const problems = findConfigurationProblems(
    configurationOf({ allowed: [{ rule: 'mailbox', file: 'a.md' }, { rule: 'missing', file: 'b.md', reason: 'Why.' }] }),
  );
  assert.ok(problems.some((line) => line.includes('The allowance for a.md has no "reason"')), problems.join('\n'));
  assert.ok(problems.some((line) => line.includes('names a rule that does not exist: "missing"')), problems.join('\n'));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The repository
// ---------------------------------------------------------------------------------------------------------------------------------

test('the configuration of this repository is right', () => {
  assert.deepEqual(findConfigurationProblems(readConfiguration()), []);
});

test('the rules of this repository find a key that belonged to one person, by its prefix and by the words that name it', () => {
  // Built from parts, like the mailbox above: this file is scanned too.
  const retiredPrefix = ['wgt', 'usr', ''].join('_');
  const retiredWording = ['Personal', 'keys'].join(' ');
  const configuration = readConfiguration();
  const files = [
    { file: 'docs/a.mdx', text: `A key that starts with ${retiredPrefix} is refused.` },
    { file: 'docs/b.mdx', text: `${retiredWording} from before workspace keys.` },
    { file: 'docs/c.mdx', text: 'A workspace key starts with wdg_org_ and a partner key with wgt_prt_.' },
  ];
  const { matches } = findForbiddenText({ files, configuration: { ...configuration, allowed: [] } });

  assert.deepEqual(
    matches.map((match) => `${match.file} ${match.ruleId}`),
    ['docs/a.mdx retired-key-prefix', 'docs/b.mdx retired-key-wording'],
  );
});

test('the files of this repository hold none of the forbidden text', () => {
  const configuration = readConfiguration();
  const files = readScannedFiles(configuration);
  assert.ok(files.length > 100, `only ${files.length} files were read`);
  assert.ok(files.some((file) => file.file === 'docs/introduction.mdx'), 'the pages are among the files read');
  assert.ok(!files.some((file) => file.file.startsWith('node_modules/') || file.file.startsWith('.git/')), 'dependencies and git are skipped');

  const { matches, unusedAllowances } = findForbiddenText({ files, configuration });
  assert.deepEqual(matches.map(describeMatch), []);
  assert.deepEqual(unusedAllowances, []);
});
