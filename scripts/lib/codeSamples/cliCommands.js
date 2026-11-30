'use strict';

/**
 * The commands of the Widgetic CLI, read from its command reference (`docs/cli/commands/api-*.mdx`).
 *
 * The CLI builds its commands from the same OpenAPI description, and its `npm run docs` writes those pages: a heading per command
 * (`widgetic api widgets create-widget`), the operation it runs, and a table of its flags. A CLI sample takes the command and the
 * flag names from there, so it can only name what the CLI has.
 */

const fs = require('fs');
const path = require('path');

const { toComparableName } = require('./callModel');

const CLI_COMMANDS_DIRECTORY = path.resolve(__dirname, '../../../docs/cli/commands');

const COMMAND_HEADING_PATTERN = /^## `(widgetic api [^`]+)`\s*$/;
const OPERATION_PATTERN = /^- Operation: `(\w+)`/;
const FLAG_ROW_PATTERN = /^\| `(--[a-z0-9-]+)(?: <([^`]*)>)?` \| ([^|]*) \| ([^|]*) \|/;

/**
 * Reads the commands of one page of the command reference.
 *
 * @param {string} mdxText the text of the page
 * @returns {Array<{ operationId: string, commandPath: string, flags: Array<object> }>}
 */
function parseCliCommandPage(mdxText) {
  const commands = [];
  let currentCommand = null;

  for (const line of mdxText.split('\n')) {
    const headingMatch = line.match(COMMAND_HEADING_PATTERN);
    if (headingMatch) {
      currentCommand = { operationId: '', commandPath: headingMatch[1], flags: [] };
      commands.push(currentCommand);
      continue;
    }
    if (!currentCommand) continue;

    const operationMatch = line.match(OPERATION_PATTERN);
    if (operationMatch) {
      currentCommand.operationId = operationMatch[1];
      continue;
    }

    const flagMatch = line.match(FLAG_ROW_PATTERN);
    if (flagMatch) {
      currentCommand.flags.push({
        flagName: flagMatch[1],
        comparableName: toComparableName(flagMatch[1]),
        valueShape: flagMatch[2] || null,
        takes: flagMatch[3].trim(),
        isRequired: flagMatch[4].trim().toLowerCase() === 'yes',
      });
    }
  }

  return commands.filter((command) => command.operationId.length > 0);
}

/**
 * Reads every page of the command reference that holds REST commands (`api-*.mdx`).
 *
 * @param {string} directory the folder of the pages
 * @returns {Map<string, { commandPath: string, flags: Array<object> }>} the command of each operation, by operation id
 */
function readCliCommands(directory = CLI_COMMANDS_DIRECTORY) {
  const commandsByOperationId = new Map();

  const pageNames = fs
    .readdirSync(directory)
    .filter((fileName) => /^api-.+\.mdx$/.test(fileName))
    .sort();

  for (const pageName of pageNames) {
    const pageText = fs.readFileSync(path.join(directory, pageName), 'utf8');
    for (const { operationId, commandPath, flags } of parseCliCommandPage(pageText)) {
      commandsByOperationId.set(operationId, { commandPath, flags });
    }
  }

  return commandsByOperationId;
}

module.exports = { CLI_COMMANDS_DIRECTORY, parseCliCommandPage, readCliCommands };
