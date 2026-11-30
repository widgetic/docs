'use strict';

const { toComparableName } = require('../callModel');
const { writeShellSingleQuoted } = require('../literals');
const { SampleUnavailableError, isIdempotencyEntry } = require('./shared');

/** How wide a command may be before its flags are put on a line each. */
const MOST_COMMAND_LINE_WIDTH = 100;

/** A word of the command line: bare when it is safe, in single quotes otherwise. */
function writeShellWord(value) {
  const text = String(value);
  return /^[A-Za-z0-9_.:@/+-]+$/.test(text) ? text : writeShellSingleQuoted(text);
}

/** Whether a flag takes a secret: the CLI refuses the text itself on the command line and takes `@path` or `-` instead. */
function takesSecret(flag) {
  return flag.takes.startsWith('a secret');
}

/**
 * How a flag and its value are written: a switch is the bare flag (only `true` can be written), a secret is read from a file, anything
 * else is the flag and its value. Null when the flag cannot say this value.
 */
function writeFlagText(flag, value) {
  if (flag.takes === 'switch') return value === true ? flag.flagName : null;
  if (takesSecret(flag)) return `${flag.flagName} @./${flag.flagName.replace(/^--/, '')}.txt`;
  return `${flag.flagName} ${writeShellWord(value)}`;
}

/** Finds the flag of the command that carries a parameter, by name. */
function findFlag(cliCommand, parameterName) {
  return cliCommand.flags.find((flag) => flag.comparableName === toComparableName(parameterName));
}

/**
 * Whether a property of the body can be a flag of its own: the CLI has a flag for it, and the value is a plain one. A boolean is a
 * switch, so only `true` can be written with one.
 */
function canBeFlag(cliCommand, propertyName, propertyValue) {
  const flag = findFlag(cliCommand, propertyName);
  if (!flag || flag.takes.startsWith('JSON')) return false;
  if (propertyValue === null || typeof propertyValue === 'object') return false;
  if (typeof propertyValue === 'boolean') return flag.takes === 'switch' && propertyValue === true;
  if (takesSecret(flag)) return typeof propertyValue === 'string';
  return flag.takes !== 'switch';
}

/**
 * The command of the CLI: `widgetic api <group> <command>` with a flag for each parameter. The body is written as flags when each of
 * its properties has one, and as `--data -` (the whole body as JSON, read from standard input) when one has not or is not a plain value.
 *
 * @param {object} model the call model
 * @param {{ cliCommand: object|undefined }} context the command of the CLI that runs the call
 * @returns {string}
 */
function renderCli(model, context) {
  const cliCommand = context.cliCommand;
  if (!cliCommand) throw new SampleUnavailableError('the CLI has no command for this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the CLI takes no file sent as the body');

  const flagTexts = [];
  // The body as JSON, handed over on standard input: no quoting to get wrong, and it reads as the JSON it is
  let heredocText = null;

  // Parameters of the address and the form: a flag of the same name each; the Idempotency-Key is made by the CLI itself
  for (const catalogEntry of model.catalog.filter((entry) => entry.isShown && !isIdempotencyEntry(entry))) {
    const flag = findFlag(cliCommand, catalogEntry.name);
    if (!flag) throw new SampleUnavailableError(`the CLI command has no flag for ${catalogEntry.name}`);
    if (catalogEntry.isFile) {
      flagTexts.push(`${flag.flagName} ./path/to/file`);
      continue;
    }
    const flagText = writeFlagText(flag, catalogEntry.value);
    if (flagText !== null) flagTexts.push(flagText);
  }

  if (model.body.kind === 'json') {
    const bodyEntries = Object.entries(model.body.example);
    const isObjectBody = model.body.example !== null && typeof model.body.example === 'object' && !Array.isArray(model.body.example);
    const everyPropertyHasFlag = isObjectBody && bodyEntries.length > 0 && bodyEntries.every(([name, value]) => canBeFlag(cliCommand, name, value));

    if (everyPropertyHasFlag) {
      for (const [name, value] of bodyEntries) {
        flagTexts.push(writeFlagText(findFlag(cliCommand, name), value));
      }
    } else {
      const dataFlag = cliCommand.flags.find((flag) => flag.flagName === '--data');
      if (!dataFlag) throw new SampleUnavailableError('the CLI command takes no --data');
      flagTexts.push('--data -');
      heredocText = `<<'EOF'\n${model.jsonText}\nEOF`;
    }
  }

  // On one line when it is short; a flag a line (with the usual continuation) when it is not
  const oneLineText = [cliCommand.commandPath, ...flagTexts].join(' ');
  const commandText =
    oneLineText.length <= MOST_COMMAND_LINE_WIDTH
      ? oneLineText
      : [cliCommand.commandPath, ...flagTexts.map((flagText) => `  ${flagText}`)].join(' \\\n');
  return heredocText ? `${commandText} ${heredocText}` : commandText;
}

module.exports = { renderCli };
