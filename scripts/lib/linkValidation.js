'use strict';

/**
 * Checks the internal links of the MDX pages: the page a link names must exist, and so must the
 * heading after the `#`.
 *
 * A page is a file that the site publishes: a file in a folder `.mintignore` leaves out (the command reference the CLI generates)
 * is not one, and a link to it is broken. A page that Mintlify generates from the OpenAPI description (`/api-reference/widgets/get-widgets`)
 * has no file, so its address is looked up in the endpoint pages the navigation lists (`endpointPages.js`); it has no headings to check.
 *
 * `scripts/validate-links.js` is the command line of this module; the tests call `validateLinks`
 * on a small folder instead.
 */

const fs = require('node:fs');
const path = require('node:path');
const { isEndpointPageAddress, readEndpointPages } = require('./endpointPages');
const { collectAnchors, removeCodeBlocks } = require('./markdownAnchors');
const { isIgnoredByMintlify, readMintIgnoreEntries } = require('./mintIgnore');

/** Folders that hold MDX pages and snippets (snippets are shown inside pages, so their links count) */
const MDX_ROOT_FOLDERS = ['docs', 'api-reference', 'resources', 'snippets'];

/** The ways a link is written in MDX */
const LINK_PATTERNS = [
  /\[([^\]]+)\]\(([^)]+)\)/g, // Markdown link: [text](url)
  /href="([^"]+)"/g, // href attribute
  /href='([^']+)'/g,
];

/** Targets that are not pages of this site */
const EXTERNAL_LINK = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * Every MDX file under the folders above, as paths relative to the docs root, except the ones `.mintignore` leaves out of the site.
 *
 * @param {string} docsRoot Absolute path of the folder the docs live in
 * @param {string[]} [ignoredEntries] What `.mintignore` lists (read from the docs root when it is not given)
 * @returns {string[]}
 */
function findAllMdxFiles(docsRoot, ignoredEntries = readMintIgnoreEntries(docsRoot)) {
  const files = [];

  const walkDirectory = (directoryPath) => {
    if (!fs.existsSync(directoryPath)) return;

    for (const entry of fs.readdirSync(directoryPath, { withFileTypes: true })) {
      const fullPath = path.join(directoryPath, entry.name);

      if (entry.isDirectory()) {
        walkDirectory(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.mdx') && !isIgnoredByMintlify(path.relative(docsRoot, fullPath), ignoredEntries)) {
        files.push(path.relative(docsRoot, fullPath));
      }
    }
  };

  for (const folder of MDX_ROOT_FOLDERS) walkDirectory(path.join(docsRoot, folder));
  return files.sort();
}

/**
 * The internal links of a page. Links inside code blocks are examples, not links, so they are left out.
 *
 * @param {string} content The MDX text
 * @returns {string[]}
 */
function extractLinks(content) {
  const links = [];
  const contentWithoutCode = removeCodeBlocks(content);

  for (const pattern of LINK_PATTERNS) {
    for (const match of contentWithoutCode.matchAll(new RegExp(pattern.source, pattern.flags))) {
      // The URL is the last group; a Markdown link may carry a title after it: [text](/page "title")
      const url = (match[2] ?? match[1]).trim().split(/\s+/)[0];

      if (url === '' || url === '#' || EXTERNAL_LINK.test(url)) continue;
      links.push(url);
    }
  }

  return links;
}

/**
 * Splits a link into the page it names and its anchor.
 *
 * @param {string} link For example `/docs/webhooks/mcp-events?x=1#subscribe`
 * @returns {{ pagePath: string, anchor: string }}
 */
function splitLink(link) {
  const hashIndex = link.indexOf('#');
  const beforeHash = hashIndex === -1 ? link : link.slice(0, hashIndex);
  const rawAnchor = hashIndex === -1 ? '' : link.slice(hashIndex + 1);

  let anchor = rawAnchor;
  try {
    anchor = decodeURIComponent(rawAnchor);
  } catch {
    // A stray `%` is not an encoded character: keep the anchor as it was written
  }

  return { pagePath: beforeHash.split('?')[0], anchor };
}

/**
 * The file a link points at, or null when there is none. A link without a page (`#subscribe`) points
 * at the page it is written on.
 *
 * A file that `.mintignore` leaves out of the site is not a target: the file is there, and no address opens it.
 *
 * @param {object} options
 * @param {string} options.pagePath The path part of the link
 * @param {string} options.fromFile The page the link is on, relative to the docs root
 * @param {string} options.docsRoot Absolute path of the docs folder
 * @param {string[]} [options.ignoredEntries] What `.mintignore` lists (nothing is left out when it is not given)
 * @returns {string | null} An absolute path
 */
function resolveInternalLink({ pagePath, fromFile, docsRoot, ignoredEntries = [] }) {
  if (pagePath === '') return path.resolve(docsRoot, fromFile);

  let targetPath = pagePath;
  if (targetPath.startsWith('./') || targetPath.startsWith('../')) {
    targetPath = path.relative(docsRoot, path.resolve(docsRoot, path.dirname(fromFile), targetPath));
  } else if (targetPath.startsWith('/')) {
    targetPath = targetPath.slice(1);
  }

  const candidatePaths = [
    targetPath,
    `${targetPath}.mdx`,
    `${targetPath}.md`,
    path.join(targetPath, 'index.mdx'),
    path.join(targetPath, 'index.md'),
  ];

  for (const candidatePath of candidatePaths) {
    const fullPath = path.resolve(docsRoot, candidatePath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) continue;
    if (isIgnoredByMintlify(path.relative(docsRoot, fullPath), ignoredEntries)) continue;
    return fullPath;
  }

  return null;
}

/**
 * The anchors of the page that look most like a missing one, to put in the message.
 *
 * @param {string} missingAnchor The anchor a link asked for
 * @param {Iterable<string>} availableAnchors The anchors the page has
 * @returns {string[]} Up to three
 */
function suggestAnchors(missingAnchor, availableAnchors) {
  const sharedPrefixLength = (candidate) => {
    let length = 0;
    while (length < candidate.length && length < missingAnchor.length && candidate[length] === missingAnchor[length]) {
      length += 1;
    }
    return length;
  };

  return [...availableAnchors]
    .map((candidate) => ({ candidate, shared: sharedPrefixLength(candidate) }))
    .filter(({ shared }) => shared >= 4)
    .sort((first, second) => second.shared - first.shared || first.candidate.length - second.candidate.length)
    .slice(0, 3)
    .map(({ candidate }) => candidate);
}

/**
 * Checks every link of every page.
 *
 * @param {object} options
 * @param {string} options.docsRoot Absolute path of the folder the docs live in
 * @param {Array<{ slug: string }>} [options.endpointPages] The endpoint pages Mintlify generates (`endpointPages.js`); read from `docs.json` when not given
 * @returns {{ fileCount: number, linkCount: number, anchorCount: number, errors: Array<{ file: string, link: string, message: string }> }}
 */
function validateLinks({ docsRoot, endpointPages = readEndpointPages(docsRoot) }) {
  const ignoredEntries = readMintIgnoreEntries(docsRoot);
  const files = findAllMdxFiles(docsRoot, ignoredEntries);
  const endpointPageSlugs = new Set(endpointPages.map((page) => page.slug));
  const errors = [];
  const anchorsByFile = new Map();
  let linkCount = 0;
  let anchorCount = 0;

  const anchorsOf = (absolutePath) => {
    if (!anchorsByFile.has(absolutePath)) {
      const source = fs.readFileSync(absolutePath, 'utf8');
      anchorsByFile.set(absolutePath, collectAnchors({ source, docsRoot }));
    }
    return anchorsByFile.get(absolutePath);
  };

  for (const file of files) {
    const content = fs.readFileSync(path.resolve(docsRoot, file), 'utf8');

    for (const link of extractLinks(content)) {
      linkCount += 1;
      const { pagePath, anchor } = splitLink(link);
      const targetFile = resolveInternalLink({ pagePath, fromFile: file, docsRoot, ignoredEntries });

      if (targetFile === null) {
        // A page Mintlify generates from the OpenAPI description has no file and no headings to look for.
        if (isEndpointPageAddress(pagePath, endpointPageSlugs)) continue;

        // A file that is there and that the site does not publish gets a message of its own: the fix is another link, not another file.
        const leftOutFile = ignoredEntries.length > 0 ? resolveInternalLink({ pagePath, fromFile: file, docsRoot }) : null;
        const message =
          leftOutFile === null
            ? 'Link target not found'
            : `Link target ${path.relative(docsRoot, leftOutFile)} is left out of the site by .mintignore: no address opens it`;
        errors.push({ file, link, message });
        continue;
      }

      // Only pages have headings to link to (a link to an image or a JSON file has none)
      const isPage = targetFile.endsWith('.mdx') || targetFile.endsWith('.md');
      if (anchor === '' || !isPage) continue;

      anchorCount += 1;
      const availableAnchors = anchorsOf(targetFile);
      if (availableAnchors.has(anchor)) continue;

      const targetName = path.relative(docsRoot, targetFile);
      const suggestions = suggestAnchors(anchor, availableAnchors);
      const hint = suggestions.length > 0 ? ` Did you mean ${suggestions.map((name) => `#${name}`).join(', ')}?` : '';
      errors.push({ file, link, message: `Anchor "#${anchor}" not found in ${targetName}.${hint}` });
    }
  }

  return { fileCount: files.length, linkCount, anchorCount, errors };
}

module.exports = {
  MDX_ROOT_FOLDERS,
  extractLinks,
  findAllMdxFiles,
  resolveInternalLink,
  splitLink,
  suggestAnchors,
  validateLinks,
};
