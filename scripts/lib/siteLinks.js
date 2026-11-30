'use strict';

/**
 * The links from these docs to the Widgetic site (widgetic.com: the marketing pages and the dashboard), and the check that each one opens a
 * page that exists.
 *
 * A link that was right when it was written stops being right when the site moves: the dashboard used to be on its own address, and a sign-up
 * link or a support link can point at a page that was never there. `scripts/site-links.config.json` lists every page of the site the docs link
 * to, with the file of the site that draws it; a link to any other page fails, and (with the site checked out) so does a listed page whose file
 * is gone.
 *
 * Pure: it reads the text it is given and the facts it is given about the site. `scripts/lib/siteLinkFiles.js` reads the files and
 * `scripts/check-site-links.js` reports.
 */

/**
 * An address on the Widgetic site: `https://widgetic.com`, optionally `www.`, and what follows up to a space, a bracket, a quote or a
 * backslash (a JSON string escapes its quotes). `docs.widgetic.com`, `api.widgetic.com` and the other hosts do not match: the text before the
 * name has to be the two slashes.
 */
const SITE_ADDRESS = /https?:\/\/(?:www\.)?widgetic\.com(?![A-Za-z0-9.-])([^\s)\]"'<>`\\]*)/g;

/** What a sentence puts after an address: the full stop, the comma, the emphasis that closes. */
const SENTENCE_END = /[.,;:!?*_]+$/;

/**
 * Every address of the Widgetic site in the files, with the path it names and the parameters it carries.
 *
 * @param {Array<{ file: string, text: string }>} files
 * @returns {Array<{ file: string, line: number, address: string, path: string, parameterNames: string[], settingsPage: string | null }>}
 */
function findSiteLinks(files) {
  const links = [];
  for (const { file, text } of files) {
    text.split(/\r?\n/).forEach((lineText, lineIndex) => {
      for (const found of lineText.matchAll(SITE_ADDRESS)) {
        const rest = found[1].replace(SENTENCE_END, '');
        let parsed;
        try {
          parsed = new URL(`https://widgetic.com${rest}`);
        } catch {
          continue;
        }
        const path = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname;
        links.push({
          file,
          line: lineIndex + 1,
          address: `https://widgetic.com${rest}`,
          path,
          parameterNames: [...parsed.searchParams.keys()],
          settingsPage: parsed.searchParams.get('settings'),
        });
      }
    });
  }
  return links;
}

/** What is wrong with the configuration itself: a page without its path, route file or description, a path listed twice, an allowance without a reason. */
function findConfigurationProblems(configuration) {
  const problems = [];
  const pages = Array.isArray(configuration && configuration.pages) ? configuration.pages : [];
  if (pages.length === 0) problems.push('The configuration lists no "pages".');

  const seenPaths = new Set();
  for (const page of pages) {
    const label = page && page.path ? `Page "${page.path}"` : 'A page';
    if (!page || typeof page.path !== 'string' || !page.path.startsWith('/')) problems.push(`${label} needs a "path" that starts with a slash.`);
    if (!page || typeof page.route !== 'string' || !/(^|\/)\+page\.[a-z]+$/.test(page.route)) {
      problems.push(`${label} needs a "route": the +page file of the site that draws it (a +server file only redirects, and a redirect is not a page to link to).`);
    }
    if (!page || typeof page.what !== 'string' || page.what.trim() === '') problems.push(`${label} needs a "what": what the reader finds there.`);
    if (page && typeof page.path === 'string') {
      if (seenPaths.has(page.path)) problems.push(`Two pages have the path "${page.path}".`);
      seenPaths.add(page.path);
    }
  }

  for (const allowance of Array.isArray(configuration && configuration.allowed) ? configuration.allowed : []) {
    const label = `The allowance for ${allowance && allowance.path ? allowance.path : 'a path'} in ${allowance && allowance.file ? allowance.file : 'a file'}`;
    if (!allowance || typeof allowance.file !== 'string' || typeof allowance.path !== 'string') problems.push('An allowance needs a "file" and a "path".');
    if (!allowance || typeof allowance.reason !== 'string' || allowance.reason.trim() === '') problems.push(`${label} needs a "reason": say why the link has to stay.`);
  }
  return problems;
}

/**
 * The links that do not open a page of the site, and the listed pages nothing links to.
 *
 * A link is wrong when its path is not a listed page, when it carries a parameter other than `settings`, or when `settings` names a page of
 * the settings dialog that the configuration does not list. A path the configuration has a hint for says what to write instead.
 *
 * @param {{ links: ReturnType<typeof findSiteLinks>, configuration: object }} input
 * @returns {{ problems: string[], unusedPages: string[] }}
 */
function findSiteLinkProblems({ links, configuration }) {
  const listedPaths = new Set((configuration.pages || []).map((page) => page.path));
  const listedSettingsPages = new Set(configuration.settingsPages || []);
  const hints = configuration.hints || {};
  const allowances = (configuration.allowed || []).map((allowance) => ({ ...allowance, used: false }));
  const usedPaths = new Set();
  const problems = [];

  for (const link of links) {
    const where = `${link.file}:${link.line}`;
    const allowance = allowances.find((candidate) => candidate.file === link.file && candidate.path === link.path);
    if (allowance) {
      allowance.used = true;
      continue;
    }

    if (!listedPaths.has(link.path)) {
      const hint = hints[link.path] || 'If it opens a page of the site, list it in scripts/site-links.config.json with the file of the site that draws it.';
      problems.push(`${where}: ${link.address} is not a page the site is known to have. ${hint}`);
      continue;
    }
    usedPaths.add(link.path);

    const unknownParameters = link.parameterNames.filter((name) => name !== 'settings');
    if (unknownParameters.length > 0) {
      problems.push(`${where}: ${link.address} carries ${unknownParameters.map((name) => `"${name}"`).join(', ')}, which this check does not know the site to read. Only "settings" is.`);
    }
    if (link.settingsPage !== null && !listedSettingsPages.has(link.settingsPage)) {
      problems.push(`${where}: ${link.address} opens the settings page "${link.settingsPage}", which is not one of ${[...listedSettingsPages].map((id) => `"${id}"`).join(', ')}.`);
    }
  }

  const unusedPages = [...listedPaths].filter((path) => !usedPaths.has(path)).filter((path) => !allowances.some((allowance) => allowance.path === path));
  const unusedAllowances = allowances
    .filter((allowance) => !allowance.used)
    .map((allowance) => `The allowance for ${allowance.path} in ${allowance.file} allows nothing any more: remove it from the configuration.`);
  return { problems: [...problems, ...unusedAllowances], unusedPages };
}

/**
 * What the configuration says that the site, checked out, does not bear out: a page whose route file is not there, a settings page the dialog
 * does not have.
 *
 * @param {{ configuration: object, existingRouteFiles: Set<string>, settingsPageIds: string[] }} input
 *   `existingRouteFiles` are the files of the site (relative to it) among the listed routes that exist; `settingsPageIds` are the pages of the dialog.
 */
function findSiteFactsProblems({ configuration, existingRouteFiles, settingsPageIds }) {
  const problems = [];
  for (const page of configuration.pages || []) {
    if (!existingRouteFiles.has(page.route)) problems.push(`${page.path} is listed with the route ${page.route}, which the site does not have: the page moved or is gone.`);
  }
  for (const settingsPage of configuration.settingsPages || []) {
    if (!settingsPageIds.includes(settingsPage)) {
      problems.push(`The settings page "${settingsPage}" is listed, but the dialog has only ${settingsPageIds.map((id) => `"${id}"`).join(', ')}.`);
    }
  }
  return problems;
}

module.exports = { findConfigurationProblems, findSiteFactsProblems, findSiteLinkProblems, findSiteLinks };
