'use strict';

/**
 * What `sync-cli-docs` changes, as functions of text, so that each part is tested without touching the disk:
 *
 *   - which pages of the generated reference are copied and which are removed.
 *
 * The copy in `docs/cli/commands/` is data for the scripts, not pages of the site (`.mintignore` leaves the folder out): the CLI tab of
 * every endpoint page, the check of the Quickstart prompt and the numbers of the CLI are read from it. So the navigation of `docs.json` does
 * not list those files, and this module does not edit it.
 *
 * The numbers the pages written by hand say about the CLI are variables of docs.json (`variables.js` builds them, `docsVariables.js` writes
 * them), so there is no sentence to rewrite here either.
 */

/**
 * The files to write and the files to remove so that this site's copy is the CLI's reference. A file that is the same is not written, so
 * that a run that changes nothing says so.
 *
 * @param {object} input
 * @param {Record<string, string>} input.cliPages the pages the CLI wrote, by file name (`api-widgets.mdx`)
 * @param {Record<string, string>} input.sitePages the pages of this site's copy, by file name
 * @returns {{ write: string[], remove: string[] }} file names
 */
function planReferenceCopy({ cliPages, sitePages }) {
  return {
    write: Object.keys(cliPages).filter((name) => sitePages[name] !== cliPages[name]).sort(),
    remove: Object.keys(sitePages).filter((name) => !(name in cliPages)).sort(),
  };
}

module.exports = { planReferenceCopy };
