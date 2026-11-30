'use strict';

/**
 * Checks the internal links of the MDX pages: the page a link names must exist, and so must the
 * heading after the `#`.
 *
 * `scripts/validate-links.js` is the command line of this module; the tests call `validateLinks`
 * on a small folder instead.
 */

const fs = require('node:fs');
const path = require('node:path');
const { collectAnchors, removeCodeBlocks } = require('./markdownAnchors');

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
 * Every MDX file under the folders above, as paths relative to the docs root.
 *
 * @param {string} docsRoot Absolute path of the folder the docs live in
 * @returns {string[]}
 */
function findAllMdxFiles(docsRoot) {
  const files = [];

  const walkDirectory = (directoryPath) => {
    if (!fs.existsSync(directoryPath)) return;

    for (const entry of fs.readdirSync(directoryPath, { withFileTypes: true })) {
      const fullPath = path.join(directoryPath, entry.name);

      if (entry.isDirectory()) {
        walkDirectory(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.mdx')) {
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
 * @param {object} options
 * @param {string} options.pagePath The path part of the link
 * @param {string} options.fromFile The page the link is on, relative to the docs root
 * @param {string} options.docsRoot Absolute path of the docs folder
 * @returns {string | null} An absolute path
 */
function resolveInternalLink({ pagePath, fromFile, docsRoot }) {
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
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) return fullPath;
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
 * @returns {{ fileCount: number, linkCount: number, anchorCount: number, errors: Array<{ file: string, link: string, message: string }> }}
 */
function validateLinks({ docsRoot }) {
  const files = findAllMdxFiles(docsRoot);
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
      const targetFile = resolveInternalLink({ pagePath, fromFile: file, docsRoot });

      if (targetFile === null) {
        errors.push({ file, link, message: 'Link target not found' });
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
