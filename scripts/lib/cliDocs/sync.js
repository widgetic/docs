'use strict';

/**
 * What `sync-cli-docs` changes, as functions of text, so that each part is tested without touching the disk:
 *
 *   - which pages of the generated reference are copied and which are removed;
 *   - the "Command reference" group of the navigation, which lists one page for each file of the reference;
 *   - the release of the CLI that the pages written by hand pin.
 */

const { PINNED_VERSION_PATTERNS } = require('./drift');

/**
 * The reference pages in the order the sidebar shows them: the index, then the groups of the REST API by name, then what is left (the
 * MCP tools). `fileNames` are file names (`api-widgets.mdx`); the result is the path of each page without its extension, the way
 * `docs.json` lists it.
 */
function orderReferencePages(fileNames) {
  const names = fileNames.map((fileName) => fileName.replace(/\.mdx$/, ''));
  const rank = (name) => (name === 'index' ? 0 : name.startsWith('api-') ? 1 : 2);
  return names
    .sort((left, right) => rank(left) - rank(right) || left.localeCompare(right))
    .map((name) => `docs/cli/commands/${name}`);
}

/**
 * The files to write and the files to remove so that this site's copy is the CLI's reference. A file that is the same is not written, so
 * that a run that changes nothing says so.
 *
 * @returns {{ write: string[], remove: string[] }} file names
 */
function planReferenceCopy({ cliPages, sitePages }) {
  return {
    write: Object.keys(cliPages).filter((name) => sitePages[name] !== cliPages[name]).sort(),
    remove: Object.keys(sitePages).filter((name) => !(name in cliPages)).sort(),
  };
}

/**
 * `docs.json` with the pages of the group "Command reference" replaced by `pagePaths`. Only the lines of that list change: the rest of
 * the file keeps the way it is written (a rewrite with `JSON.stringify` would put every short list on lines of its own).
 *
 * @throws when the group is not in the text, or when the result is not JSON
 */
function updateReferenceNavigation(navigationText, pagePaths) {
  const groupPattern = /("group": "Command reference",\s*"pages": \[\n)((?:[ \t]*"[^"\n]*",?\n)*)([ \t]*\])/;
  const match = groupPattern.exec(navigationText);
  if (match === null) {
    throw new Error('docs.json has no group "Command reference" with a list of pages on lines of their own: the navigation changed shape, update updateReferenceNavigation.');
  }
  const indentation = /^([ \t]*)/.exec(match[2])[1] || '  ';
  const lines = pagePaths.map((pagePath, index) => `${indentation}"${pagePath}"${index < pagePaths.length - 1 ? ',' : ''}\n`);
  const updated = navigationText.replace(groupPattern, `${match[1]}${lines.join('')}${match[3]}`);
  JSON.parse(updated);
  return updated;
}

/**
 * The page with every place that pins the release of the CLI (see `PINNED_VERSION_PATTERNS`) written for `version`.
 *
 * @returns {{ text: string, changes: number }} the new text and how many places were not at `version`
 */
function rewritePinnedVersions(pageText, version) {
  let changes = 0;
  let text = pageText;
  for (const pattern of PINNED_VERSION_PATTERNS) {
    text = text.replace(pattern, (mention, pinned) => {
      if (pinned === version) return mention;
      changes += 1;
      return mention.replace(pinned, version);
    });
  }
  return { text, changes };
}

module.exports = { orderReferencePages, planReferenceCopy, rewritePinnedVersions, updateReferenceNavigation };
