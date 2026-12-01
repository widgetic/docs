'use strict';

/**
 * The global variables of the site: the `variables` of docs.json.
 *
 * Mintlify puts the value in place of `{{name}}` when it builds the site, in every page and snippet, inside code blocks and inline code
 * as well. The HTML, the Markdown version of a page and `llms.txt` all carry the value, because the replacement is done before the page
 * is built (a `export const` in a snippet is not: the browser evaluates that, so a crawler would see the page without the number).
 *
 * A number that a release changes (the version of a package, the number of commands of the CLI) is therefore never typed on a page. It
 * lives here, and the scripts that read where it comes from write it:
 *
 *   `npm run sync-sdk-docs`   the release of every package, read from its registry (npm, PyPI, Maven Central, ...);
 *   `npm run sync-cli-docs`   what the CLI's own reference says about the CLI (its commands, its tool contract).
 *
 * A page writes `{{cliVersion}}`, and `npm run check-doc-variables` fails when a name is not defined or sits where Mintlify does not
 * replace it. The drift checks of the SDK and CLI pages compare what is in docs.json with what the sources say.
 *
 * What Mintlify does (tried with `mint dev` 4.3.97, and written down so the checks do not guess):
 *   - the name is letters and digits, starting with a letter, and its case matters; a value must be text;
 *   - a placeholder can have spaces inside the braces (`{{ cliVersion }}`) and can follow a `$`;
 *   - the front matter (title, description) is not replaced, nor is docs.json or an OpenAPI file;
 *   - a name that is not defined stays as written: in a code block that is only text, but in a paragraph MDX reads `{{name}}` as an
 *     expression and the page fails to build (`mint validate` reports it as `undefined-variable`);
 *   - the variables go inline in docs.json: a `{"$ref": "./variables.json"}` works in `mint dev`, but `mint validate` then calls every
 *     use undefined.
 *
 * Pure: it takes text and returns text or sentences. `docsVariablesFiles.js` reads and writes the files.
 */

/** The name of a variable, as Mintlify takes it. */
const VARIABLE_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;

/** A placeholder: `{{name}}`, with or without spaces inside the braces. A global pattern, so it is only used by `replace` and `matchAll`. */
const PLACEHOLDER_PATTERN = /\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g;

/** How far a name that is not defined can be from one that is, in single letters, for the page to be told "did you mean". */
const TYPO_DISTANCE = 2;

// ---------------------------------------------------------------------------------------------------------------------------------
// docs.json
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * The variables of the text of a docs.json.
 *
 * @returns {Object<string, string>} the name of each variable to its value (empty when docs.json has none)
 * @throws when docs.json is not JSON, or has a variable Mintlify would not take
 */
function readVariables(docsJsonText) {
  let docs;
  try {
    docs = JSON.parse(docsJsonText);
  } catch (error) {
    throw new Error(`docs.json is not JSON: ${error.message}`);
  }
  const variables = docs.variables === undefined ? {} : docs.variables;
  if (variables === null || typeof variables !== 'object' || Array.isArray(variables)) {
    throw new Error('The "variables" of docs.json must be an object of names to text.');
  }
  for (const [name, value] of Object.entries(variables)) {
    if (!VARIABLE_NAME_PATTERN.test(name)) {
      throw new Error(`docs.json: "${name}" is not a name Mintlify can use as a variable (letters and digits, starting with a letter; the variables go inline, not as a "$ref").`);
    }
    if (typeof value !== 'string') throw new Error(`docs.json: the variable ${name} must be text ("159", not 159): Mintlify only takes strings.`);
  }
  return variables;
}

/** The names in the order they are written: by code unit, so the same on every machine and every locale. */
function sortNames(names) {
  return [...names].sort((first, second) => (first < second ? -1 : first > second ? 1 : 0));
}

/** The text of the `variables` object, indented the way docs.json is, with the names in order. */
function renderVariablesBlock(variables) {
  const lines = sortNames(Object.keys(variables)).map((name) => `    ${JSON.stringify(name)}: ${JSON.stringify(variables[name])}`);
  return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n  }`;
}

/** The `variables` object of a docs.json that sits at the top, on lines of its own, as `writeVariables` writes it. */
const VARIABLES_BLOCK_PATTERN = /(\n  "variables": )\{[^{}]*\}/;

/**
 * docs.json with its `variables` replaced by `variables`. Only that object changes: the rest of the file keeps the way it is written (a
 * rewrite with `JSON.stringify` would put every short list on lines of its own). A file without the object gets it as its last key.
 *
 * @throws when the names or values are not ones Mintlify takes, or the result is not JSON
 */
function writeVariables(docsJsonText, variables) {
  for (const [name, value] of Object.entries(variables)) {
    if (!VARIABLE_NAME_PATTERN.test(name)) throw new Error(`"${name}" is not a name Mintlify can use as a variable (letters and digits, starting with a letter).`);
    if (typeof value !== 'string' || value === '') throw new Error(`The variable ${name} must be text that is not empty, and it is ${JSON.stringify(value)}.`);
  }
  const block = renderVariablesBlock(variables);
  let updated;
  if (VARIABLES_BLOCK_PATTERN.test(docsJsonText)) {
    updated = docsJsonText.replace(VARIABLES_BLOCK_PATTERN, (match, head) => `${head}${block}`);
  } else {
    const closing = /\n\}\s*$/.exec(docsJsonText);
    if (closing === null) throw new Error('docs.json does not end with a closing brace on a line of its own: the file changed shape, update writeVariables.');
    updated = `${docsJsonText.slice(0, closing.index)},\n  "variables": ${block}${docsJsonText.slice(closing.index)}`;
  }
  JSON.parse(updated);
  return updated;
}

/** docs.json with `ownedVariables` set and every other variable left as it is. */
function setVariables(docsJsonText, ownedVariables) {
  return writeVariables(docsJsonText, { ...readVariables(docsJsonText), ...ownedVariables });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// What a page says once Mintlify has built it
// ---------------------------------------------------------------------------------------------------------------------------------

/** The text with each placeholder of a defined variable replaced by its value: the page as the reader gets it. A name that is not defined stays. */
function renderWithVariables(text, variables) {
  return text.replace(PLACEHOLDER_PATTERN, (placeholder, name) => (Object.prototype.hasOwnProperty.call(variables, name) ? variables[name] : placeholder));
}

/**
 * Where each placeholder of a page is, and what surrounds it: in the front matter (not replaced), in a code block or inline code (a
 * name that is not defined stays as written, which is only text), or in a paragraph (a name that is not defined stops the page).
 *
 * @returns {Array<{ name: string, line: number, where: 'frontmatter'|'code'|'prose' }>} in the order of the page, `line` counted from 1
 */
function findPlaceholders(pageText) {
  const placeholders = [];
  const lines = pageText.split('\n');
  let inFrontMatter = lines[0] !== undefined && lines[0].trim() === '---';
  let openFence = null;

  lines.forEach((line, index) => {
    if (inFrontMatter) {
      if (index > 0 && line.trim() === '---') {
        inFrontMatter = false;
        return;
      }
      for (const match of line.matchAll(PLACEHOLDER_PATTERN)) placeholders.push({ name: match[1], line: index + 1, where: 'frontmatter' });
      return;
    }

    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (openFence === null && fence) {
      openFence = { character: fence[1][0], length: fence[1].length };
      return;
    }
    if (openFence !== null) {
      const closes = fence && fence[1][0] === openFence.character && fence[1].length >= openFence.length && fence[2].trim() === '';
      if (closes) openFence = null;
      else for (const match of line.matchAll(PLACEHOLDER_PATTERN)) placeholders.push({ name: match[1], line: index + 1, where: 'code' });
      return;
    }

    for (const match of line.matchAll(PLACEHOLDER_PATTERN)) {
      // An odd number of backticks before it on the line: it is inside inline code
      const backticksBefore = (line.slice(0, match.index).match(/`/g) || []).length;
      placeholders.push({ name: match[1], line: index + 1, where: backticksBefore % 2 === 1 ? 'code' : 'prose' });
    }
  });
  return placeholders;
}

/** The number of single-letter changes (insert, delete, change) that turn `first` into `second`. */
function countLetterChanges(first, second) {
  let previousRow = Array.from({ length: second.length + 1 }, (unused, index) => index);
  for (let row = 1; row <= first.length; row += 1) {
    const currentRow = [row];
    for (let column = 1; column <= second.length; column += 1) {
      const substitution = previousRow[column - 1] + (first[row - 1] === second[column - 1] ? 0 : 1);
      currentRow[column] = Math.min(previousRow[column] + 1, currentRow[column - 1] + 1, substitution);
    }
    previousRow = currentRow;
  }
  return previousRow[second.length];
}

/** The defined name that `name` is a few letters away from (a typo), or `undefined`. */
function findNearName(name, definedNames) {
  let nearest;
  let nearestDistance = TYPO_DISTANCE + 1;
  for (const definedName of sortNames(definedNames)) {
    const distance = countLetterChanges(name.toLowerCase(), definedName.toLowerCase());
    if (distance < nearestDistance) {
      nearest = definedName;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/**
 * Every placeholder of the pages against the variables of docs.json.
 *
 * A name that is not defined is a problem where it stops the page (a paragraph), and in a code block only when it is a few letters
 * from a name that is defined: a code block is also where another tool's template says `{{name}}`. A placeholder in the front matter is
 * a problem whatever the name, because nothing replaces it there.
 *
 * @param {{ pages: Object<string, string>, variables: Object<string, string> }} input `pages` maps a path (`docs/cli/getting-started.mdx`) to its text
 * @returns {string[]} one sentence for each problem
 */
function checkPlaceholders({ pages, variables }) {
  const problems = [];
  const definedNames = Object.keys(variables);
  for (const [pagePath, pageText] of Object.entries(pages)) {
    for (const { name, line, where } of findPlaceholders(pageText)) {
      const place = `${pagePath}:${line}`;
      if (where === 'frontmatter') {
        problems.push(`${place} has {{${name}}} in the front matter, where Mintlify does not replace it: write the text out.`);
        continue;
      }
      if (definedNames.includes(name)) continue;
      const nearName = findNearName(name, definedNames);
      const suggestion = nearName === undefined ? '' : ` Did you mean {{${nearName}}}?`;
      if (where === 'prose') {
        problems.push(`${place} uses {{${name}}}, which docs.json does not define: Mintlify leaves it as written and the page fails to build.${suggestion}`);
      } else if (nearName !== undefined) {
        problems.push(`${place} has {{${name}}} in code, and docs.json does not define it.${suggestion}`);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The variables a script writes
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * The variables of docs.json against the ones a script produces: each one must be there with the value the source gives, and a name
 * the script would have produced once, and does not any more, must be gone.
 *
 * @param {object} input
 * @param {Object<string,string>} input.variables the variables of docs.json
 * @param {Object<string,string>} input.expected what the sources say, by name
 * @param {string} input.source where `expected` comes from, as a sentence names it ("the registry snapshot (openapi/sdk-registry.json)")
 * @param {string} input.fix the command that writes them ("npm run sync-sdk-docs -- --offline")
 * @param {RegExp} [input.orphanPattern] the names this script owns by their shape: one of them that is not expected is left over
 * @param {Object<string,string>} [input.sources] a source for one variable that is not `source`
 * @returns {string[]} one sentence for each problem
 */
function findStaleVariables({ variables, expected, source, fix, orphanPattern, sources = {} }) {
  const problems = [];
  for (const name of sortNames(Object.keys(expected))) {
    const origin = sources[name] || source;
    if (!Object.prototype.hasOwnProperty.call(variables, name)) {
      problems.push(`docs.json has no variable ${name}, and ${origin} says ${expected[name]}: run ${fix}.`);
    } else if (variables[name] !== expected[name]) {
      problems.push(`docs.json says ${name} is ${variables[name]}, and ${origin} says ${expected[name]}: run ${fix}.`);
    }
  }
  if (orphanPattern) {
    for (const name of sortNames(Object.keys(variables))) {
      if (orphanPattern.test(name) && !Object.prototype.hasOwnProperty.call(expected, name)) {
        problems.push(`docs.json has the variable ${name}, and ${source} has nothing for it (any more): remove it from docs.json, or run ${fix}.`);
      }
    }
  }
  return problems;
}

/** What changed between two sets of variables, as `name (old → new)`, for a script to say what it wrote. */
function describeVariableChanges(before, after) {
  const changes = [];
  for (const name of sortNames(Object.keys(after))) {
    if (!Object.prototype.hasOwnProperty.call(before, name)) changes.push(`${name} (new: ${after[name]})`);
    else if (before[name] !== after[name]) changes.push(`${name} (${before[name]} → ${after[name]})`);
  }
  return changes;
}

module.exports = {
  PLACEHOLDER_PATTERN,
  VARIABLE_NAME_PATTERN,
  checkPlaceholders,
  describeVariableChanges,
  findNearName,
  findPlaceholders,
  findStaleVariables,
  readVariables,
  renderVariablesBlock,
  renderWithVariables,
  setVariables,
  sortNames,
  writeVariables,
};
