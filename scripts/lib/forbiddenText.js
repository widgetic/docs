'use strict';

/**
 * Words that must not appear anywhere in this repository, and the check that keeps them out.
 *
 * Some things are right to leave out of public documentation and easy to write back in by accident: a mailbox on the Widgetic domain (crawlers
 * collect addresses from public pages, and this repository is public), the address of the old dashboard, the prefix of a kind of key that was
 * never live. `scripts/forbidden-text.config.json` lists them as rules; this module finds them.
 *
 * Pure: it reads the text it is given and returns problems. `scripts/lib/forbiddenTextFiles.js` reads the repository and
 * `scripts/check-forbidden-text.js` reports.
 */

/** What a rule of the configuration is made of. */
const RULE_FIELDS = ['id', 'pattern', 'problem', 'fix'];

/** A rule's pattern as a regular expression that finds every match on a line (the flag `g` is always on). */
function compilePattern(rule) {
  const flags = String(rule.flags || '').replace(/[gy]/g, '');
  return new RegExp(rule.pattern, `${flags}g`);
}

/**
 * What is wrong with the configuration itself: a rule without a field, two rules with one id, a pattern that is not a regular expression,
 * a pattern that matches its own text (the configuration is scanned too, so it would report itself: write one letter of it inside `[ ]`, as
 * in `app[.]example`), an allowance that names no rule or gives no reason.
 */
function findConfigurationProblems(configuration) {
  const problems = [];
  const rules = Array.isArray(configuration && configuration.rules) ? configuration.rules : [];
  if (rules.length === 0) problems.push('The configuration has no "rules".');

  const seenIds = new Set();
  for (const rule of rules) {
    const label = rule && rule.id ? `Rule "${rule.id}"` : 'A rule';
    for (const field of RULE_FIELDS) {
      if (!rule || typeof rule[field] !== 'string' || rule[field].trim() === '') problems.push(`${label} has no "${field}".`);
    }
    if (!rule || typeof rule.id !== 'string') continue;
    if (seenIds.has(rule.id)) problems.push(`Two rules have the id "${rule.id}".`);
    seenIds.add(rule.id);
    if (typeof rule.pattern !== 'string') continue;
    try {
      if (compilePattern(rule).test(rule.pattern)) {
        problems.push(`${label} has a pattern that matches its own text, so the configuration would report itself: write one letter of it inside [ ], as in app[.]example.`);
      }
    } catch (error) {
      problems.push(`${label} has a pattern that is not a regular expression: ${error.message}`);
    }
  }

  for (const allowance of Array.isArray(configuration && configuration.allowed) ? configuration.allowed : []) {
    const label = `The allowance for ${allowance && allowance.file ? allowance.file : 'a file'}`;
    if (!allowance || !seenIds.has(allowance.rule)) problems.push(`${label} names a rule that does not exist: "${allowance && allowance.rule}".`);
    if (!allowance || typeof allowance.file !== 'string' || allowance.file === '') problems.push('An allowance has no "file".');
    if (!allowance || typeof allowance.reason !== 'string' || allowance.reason.trim() === '') problems.push(`${label} has no "reason": say why the text has to stay.`);
  }
  return problems;
}

/**
 * Every place the rules forbid, in the files given.
 *
 * @param {object} options
 * @param {Array<{ file: string, text: string }>} options.files  the files to read; `file` is relative to the repository, with `/`
 * @param {object} options.configuration                          `{ rules: [{ id, pattern, flags?, problem, fix }], allowed: [{ rule, file, reason }] }`
 * @returns {{ matches: Array<{ file: string, line: number, column: number, ruleId: string, text: string, problem: string, fix: string }>, unusedAllowances: string[] }}
 *   `matches` are the places that are wrong. `unusedAllowances` name an allowance that no longer allows anything: it is removed, or it
 *   would hide the next time the text comes back.
 */
function findForbiddenText({ files, configuration }) {
  const rules = (configuration.rules || []).map((rule) => ({ rule, expression: compilePattern(rule) }));
  const allowances = (configuration.allowed || []).map((allowance) => ({ ...allowance, used: false }));
  const matches = [];

  for (const { file, text } of files) {
    const lines = text.split(/\r?\n/);
    lines.forEach((lineText, lineIndex) => {
      for (const { rule, expression } of rules) {
        expression.lastIndex = 0;
        for (const found of lineText.matchAll(expression)) {
          const allowance = allowances.find((candidate) => candidate.rule === rule.id && candidate.file === file);
          if (allowance) {
            allowance.used = true;
            continue;
          }
          matches.push({
            file,
            line: lineIndex + 1,
            column: found.index + 1,
            ruleId: rule.id,
            text: found[0],
            problem: rule.problem,
            fix: rule.fix,
          });
        }
      }
    });
  }

  const unusedAllowances = allowances
    .filter((allowance) => !allowance.used)
    .map((allowance) => `The allowance of rule "${allowance.rule}" for ${allowance.file} allows nothing any more: remove it from the configuration.`);
  return { matches, unusedAllowances };
}

/** One match as the line a person reads: where it is, what it is, and what to do. */
function describeMatch(match) {
  const shown = match.text.length > 60 ? `${match.text.slice(0, 57)}...` : match.text;
  return `${match.file}:${match.line}:${match.column}  [${match.ruleId}]  "${shown}"\n      ${match.problem}\n      Instead: ${match.fix}`;
}

module.exports = { compilePattern, describeMatch, findConfigurationProblems, findForbiddenText };
