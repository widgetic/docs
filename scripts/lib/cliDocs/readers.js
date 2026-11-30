'use strict';

/**
 * Readers for the three things the CLI pages are checked against: the generated reference (what the CLI says about itself), the source of
 * the CLI (what it does) and the Markdown tables and sentences of the pages written by hand (what the documentation says).
 *
 * They only read text and return plain data, so each one is tested on a short example. When a text does not have the shape a reader
 * relies on (the generator changed its pages, a constant was renamed), a reader throws an error that says which text and what is missing:
 * a changed shape is a reason to update the reader, not a difference to report.
 */

// ---------------------------------------------------------------------------------------------------------------------------------
// Markdown: sections and tables
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * The text of the section that starts at the `## <heading>` line, up to the next `## ` line. A `## ` line inside a fenced block (a
 * Markdown example) is not a heading. `undefined` when the page has no such section.
 */
function readSection(pageText, heading) {
  const lines = pageText.split('\n');
  let insideFence = false;
  let startIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      insideFence = !insideFence;
      continue;
    }
    if (insideFence || !/^## /.test(line)) continue;
    if (startIndex !== -1) return lines.slice(startIndex + 1, index).join('\n');
    if (line.trim() === `## ${heading}`) startIndex = index;
  }
  return startIndex === -1 ? undefined : lines.slice(startIndex + 1).join('\n');
}

/** The cells of one table row: `| a | b |` gives `['a', 'b']`. A `\|` inside a cell is part of it. */
function splitTableRow(line) {
  const cells = line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'));
  return cells;
}

/** The rows of the first table of a text, without its header row and its separator row: an array of arrays of cells. */
function readTableRows(sectionText) {
  const rows = [];
  let headerSeen = false;
  for (const line of sectionText.split('\n')) {
    if (!line.trim().startsWith('|')) {
      // A table ends at the first line that is not a row; only the first table is read.
      if (headerSeen) break;
      continue;
    }
    const cells = splitTableRow(line);
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    rows.push(cells);
  }
  return rows;
}

/** Every code span of a cell: `` `A`, `B` `` gives `['A', 'B']`. */
function readCodeSpans(cell) {
  return [...cell.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);
}

/** The text with every run of white space made one space, so a phrase is found whichever way the page wraps its lines. */
function collapseWhiteSpace(text) {
  return text.replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The generated reference
// ---------------------------------------------------------------------------------------------------------------------------------

/** What the index page of the reference states about the CLI: the size of both halves and the tool contract they were built from. */
function readIndexFacts(indexPage) {
  const rest = /(\d+) operations of the public REST API, in (\d+) groups/.exec(indexPage);
  const tools = /(\d+) tools of the MCP server \(tool contract (\d+(?:\.\d+)*)\)/.exec(indexPage);
  const publicEmbed = /(\d+) operations \(`public-embed`\)/.exec(indexPage);
  const missing = [
    [rest, '"N operations of the public REST API, in N groups"'],
    [tools, '"N tools of the MCP server (tool contract X.Y.Z)"'],
    [publicEmbed, '"N operations (`public-embed`)"'],
  ].find(([match]) => match === null);
  if (missing) {
    throw new Error(`docs/cli/commands/index.mdx has no sentence like ${missing[1]}: did the generator change its page? Update readIndexFacts.`);
  }
  return {
    restOperations: Number(rest[1]),
    restGroups: Number(rest[2]),
    publicEmbedOperations: Number(publicEmbed[1]),
    mcpTools: Number(tools[1]),
    toolContractVersion: tools[2],
  };
}

/**
 * For each group of the REST API (`api-widgets.mdx` is `widgets`): how many commands it has and how many of them say that they need a
 * partner key. A map from the name of the group to `{ commands, partnerCommands }`.
 */
function readGroupFacts(apiPages) {
  const groups = new Map();
  for (const [fileName, text] of Object.entries(apiPages)) {
    const match = /^api-(.+)\.mdx$/.exec(fileName);
    if (!match) continue;
    groups.set(match[1], {
      commands: [...text.matchAll(/^## `widgetic api [a-z0-9-]+ [a-z0-9-]+`/gm)].length,
      partnerCommands: [...text.matchAll(/^- Needs a partner API key/gm)].length,
    });
  }
  return groups;
}

/** The `widgetic mcp` commands that take `--expected-workspace`, by name. */
function readCommandsHoldingAWorkspace(mcpPage) {
  const names = [];
  for (const section of mcpPage.split(/^### `widgetic mcp /m).slice(1)) {
    if (section.includes('`--expected-workspace <text>`')) names.push(/^([a-z0-9-]+)`/.exec(section)[1]);
  }
  return names;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The source of the CLI
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * The code of a source file without its comments. A `//` that follows a `:` is part of an address (`https://...`), not a comment.
 * Enough for reading names out of the code of the CLI: it is not a parser of TypeScript.
 */
function stripComments(sourceText) {
  return sourceText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

/** The environment variables that are not Widgetic's own and that the CLI reads on purpose: npm's and the update notifier's. */
const OTHER_ENVIRONMENT_VARIABLES = ['NO_UPDATE_NOTIFIER', 'npm_config_registry'];

/** Every environment variable the code of the CLI names: `WIDGETIC_*`, and the other ones in `OTHER_ENVIRONMENT_VARIABLES`. */
function readEnvironmentVariables(sourceTexts) {
  const names = new Set();
  for (const sourceText of sourceTexts.map(stripComments)) {
    for (const match of sourceText.matchAll(/\bWIDGETIC_[A-Z][A-Z_]*\b/g)) names.add(match[0]);
    for (const name of OTHER_ENVIRONMENT_VARIABLES) {
      if (new RegExp(`\\b${name}\\b`).test(sourceText)) names.add(name);
    }
  }
  return names;
}

/** Every flag the code of the CLI names (`--wait`, `--with-key`): the ones the generated reference does not list are in here. */
function readFlags(sourceTexts) {
  const flags = new Set();
  for (const sourceText of sourceTexts.map(stripComments)) {
    for (const match of sourceText.matchAll(/--[a-z][a-z0-9-]*/g)) flags.add(match[0]);
  }
  return flags;
}

/** The exit codes of the CLI, from the `EXIT_CODES` object of `src/errors.ts`: `{ ok: 0, failure: 1, ... }` as a map from name to number. */
function readExitCodes(errorsSource) {
  const block = /EXIT_CODES\s*=\s*\{([^}]*)\}/.exec(stripComments(errorsSource));
  if (!block) throw new Error('src/errors.ts has no EXIT_CODES object: did the CLI change how it names its exit codes? Update readExitCodes.');
  const codes = new Map();
  for (const entry of block[1].matchAll(/([A-Za-z]+)\s*:\s*(\d+)/g)) codes.set(entry[1], Number(entry[2]));
  return codes;
}

/**
 * The value that the first group of a pattern captures in a source text, without the `_` that TypeScript allows inside a number
 * (`2_000`), or `undefined` when the pattern finds nothing. A JSON file (it starts with a brace) has no comments to take out, and a
 * glob such as `dist/**` in it would look like the start of one.
 */
function readSourceValue(sourceText, pattern) {
  const code = sourceText.trimStart().startsWith('{') ? sourceText : stripComments(sourceText);
  const match = new RegExp(pattern).exec(code);
  return match === null || match[1] === undefined ? undefined : match[1].replace(/_/g, '');
}

module.exports = {
  OTHER_ENVIRONMENT_VARIABLES,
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
};
