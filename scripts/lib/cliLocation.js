'use strict';

/**
 * Where the CLI (the `@widgetic/cli` package, which owns the command reference) sits next to this repository.
 *
 * A checkout of the whole monorepo has it beside this folder, in `Frontend/cli`; a docs-only checkout has not, and sets `CLI_ROOT` or
 * goes without: the scripts that read the CLI then check what they can against the copy of the reference kept in this repository.
 */

const path = require('path');

const CLI_ROOT = process.env.CLI_ROOT ? path.resolve(process.env.CLI_ROOT) : path.resolve(__dirname, '../../../cli');

/** The folder of the CLI that holds the command reference it generates (`npm run docs` there). */
const CLI_REFERENCE_DIRECTORY = path.join(CLI_ROOT, 'docs', 'commands');

/** Where this site keeps its copy of that reference: data for the scripts, not published (`.mintignore` leaves the folder out). */
const SITE_REFERENCE_DIRECTORY = path.resolve(__dirname, '../../docs/cli/commands');

module.exports = { CLI_ROOT, CLI_REFERENCE_DIRECTORY, SITE_REFERENCE_DIRECTORY };
