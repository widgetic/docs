'use strict';

/**
 * The anchors of an MDX page: what a link such as `/docs/webhooks/mcp-events#subscribe` can point at.
 *
 * `validate-links` used to check only that the page of a link exists, so a heading that was renamed
 * left every link to it quietly broken (the page opens, at the top). This module lists what a page
 * can be linked to, so the check can say which anchor is missing.
 *
 * A page has an anchor for
 *   - every heading, with the id Mintlify gives it (see `slugifyHeading`),
 *   - every `id="..."` it writes itself,
 *   - every heading of a snippet that the page imports and shows, because a snippet is part of the page.
 *
 * The titles of Steps, Tabs and Cards are not anchors: Mintlify gives them no id of their own
 * (an Accordion gets `<title>-accordion-title`, which no link uses).
 *
 * Code blocks are skipped: a `## comment` inside a shell example is not a heading.
 */

const fs = require('node:fs');
const path = require('node:path');

/** Dropped from a heading without leaving a gap: `Who is this for?` is `who-is-this-for`, `a,b` is `ab` */
const DROPPED_WITHOUT_GAP = /[,:;?*~[\]{}<>\\]/g;

/** A run of spaces, hyphens, dots, exclamation marks and parentheses is one hyphen: `1. Install` is `1-install` */
const GAP_RUN = /[\s.!()-]+/g;

/** Emoji leave nothing behind, but the spaces around them already became hyphens: `a 🚀 b` is `a--b` */
const EMOJI = /[\p{Extended_Pictographic}\uFE0F\u200D]/gu;

/** `import Name from '/snippets/file.mdx'` */
const DEFAULT_SNIPPET_IMPORT = /^import\s+([A-Za-z_$][\w$]*)\s+from\s+['"](\/snippets\/[^'"]+\.mdx)['"]/gm;

/** An `id="..."` written on any element */
const EXPLICIT_ID = /\bid=(?:"([^"]+)"|'([^']+)')/g;

/**
 * The text of a heading without its Markdown: links keep their words, code keeps its characters,
 * emphasis marks and inline HTML go.
 *
 * @param {string} headingText The heading as written after its `#` signs
 * @returns {string}
 */
function stripInlineMarkdown(headingText) {
  return headingText
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    // Emphasis made with underscores (`_italic_`) goes; an underscore inside a word (`webhook_id`) stays
    .replace(/(^|[^\p{L}\p{N}_])(_{1,2})(?=\S)([^_]+?)\2(?![\p{L}\p{N}_])/gu, '$1$3')
    .replace(/[`*~]/g, '');
}

/**
 * What the Markdown processor does to a heading before Mintlify reads its text for the id: straight
 * quotes become curly ones (so `It's` is linked as `#it’s`), `--` and `---` an em dash, `...` an ellipsis.
 *
 * @param {string} text Plain heading text
 * @returns {string}
 */
function applySmartPunctuation(text) {
  return text
    .replace(/\.\.\./g, '…')
    .replace(/-{2,3}/g, '—')
    .replace(/(^|[\s([{—–-])"/g, '$1“')
    .replace(/"/g, '”')
    .replace(/(^|[\s([{—–-])'(?=\S)/g, '$1‘')
    .replace(/'/g, '’');
}

/**
 * The id Mintlify gives a heading. It was worked out from the pages Mintlify renders (see the test),
 * not from a specification:
 *   - lower case, and the Markdown (links, code, emphasis) is gone;
 *   - `, : ; ? * ~ [ ] { }` are removed without leaving a gap (`a,b` is `ab`);
 *   - a run of spaces, hyphens, dots, `!` and parentheses is one hyphen (`a. b` and `a(b)` give `a-b`);
 *   - emoji are removed afterwards, so the hyphens beside them stay (`a 🚀 b` is `a--b`);
 *   - hyphens at the start and the end go;
 *   - everything else stays: letters in any script, digits, `_ / & + = | # $ ^ % @`, dashes, curly quotes.
 *
 * @param {string} headingText The heading as written after its `#` signs
 * @returns {string}
 */
function slugifyHeading(headingText) {
  const plainText = applySmartPunctuation(stripInlineMarkdown(headingText)).trim().toLowerCase();

  return plainText
    .replace(DROPPED_WITHOUT_GAP, '')
    .replace(GAP_RUN, '-')
    .replace(EMOJI, '')
    .replace(/^-+|-+$/g, '');
}

/**
 * The text of an MDX page without its fenced code blocks, so that nothing inside an example is read
 * as a heading, an import or a component. Lines are kept (as empty lines) so that numbers stay true.
 *
 * @param {string} source The MDX text
 * @returns {string}
 */
function removeCodeBlocks(source) {
  const keptLines = [];
  let openFence = null;

  for (const line of source.split('\n')) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);

    if (openFence === null) {
      if (fenceMatch) {
        openFence = fenceMatch[1];
        keptLines.push('');
        continue;
      }
      keptLines.push(line);
      continue;
    }

    // A fence closes with the same character, at least as many times
    if (fenceMatch && fenceMatch[1][0] === openFence[0] && fenceMatch[1].length >= openFence.length) {
      openFence = null;
    }
    keptLines.push('');
  }

  return keptLines.join('\n');
}

/**
 * The anchors a page makes itself, in the order they appear. A heading that repeats gets `-2`, `-3`
 * and so on (`Repeat`, `Repeat`, `Repeat` are `repeat`, `repeat-2`, `repeat-3`).
 *
 * @param {string} source The MDX text
 * @returns {string[]}
 */
function readOwnAnchors(source) {
  const textWithoutCode = removeCodeBlocks(source);
  const anchors = [];
  const timesSeen = new Map();

  const addHeadingAnchor = (slug) => {
    if (slug === '') return;
    const seenBefore = timesSeen.get(slug) ?? 0;
    timesSeen.set(slug, seenBefore + 1);
    anchors.push(seenBefore === 0 ? slug : `${slug}-${seenBefore + 1}`);
  };

  for (const line of textWithoutCode.split('\n')) {
    const headingMatch = line.match(/^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (headingMatch) addHeadingAnchor(slugifyHeading(headingMatch[2]));
  }

  for (const match of textWithoutCode.matchAll(EXPLICIT_ID)) {
    anchors.push(match[1] ?? match[2]);
  }

  return anchors;
}

/**
 * The snippets a page imports and shows (`import Name from '/snippets/x.mdx'` and `<Name />`).
 *
 * @param {string} source The MDX text
 * @returns {string[]} Paths such as `/snippets/partner-events.mdx`
 */
function readUsedSnippets(source) {
  const textWithoutCode = removeCodeBlocks(source);
  const usedSnippets = [];

  for (const match of textWithoutCode.matchAll(DEFAULT_SNIPPET_IMPORT)) {
    const [, componentName, snippetPath] = match;
    const isShown = new RegExp(`<${componentName}(?:[\\s/>])`).test(textWithoutCode);
    if (isShown) usedSnippets.push(snippetPath);
  }

  return usedSnippets;
}

/**
 * Every anchor a link to this page can use: its own and those of the snippets it shows.
 *
 * @param {object} options
 * @param {string} options.source The MDX text of the page
 * @param {string} options.docsRoot The folder the docs live in (snippets are read from `<docsRoot>/snippets`)
 * @returns {Set<string>}
 */
function collectAnchors({ source, docsRoot }) {
  const anchors = new Set(readOwnAnchors(source));
  const snippetsAlreadyRead = new Set();

  // A snippet can show another snippet, so the walk goes down until no new file turns up
  const addSnippetAnchors = (pageOrSnippetSource) => {
    for (const snippetPath of readUsedSnippets(pageOrSnippetSource)) {
      if (snippetsAlreadyRead.has(snippetPath)) continue;
      snippetsAlreadyRead.add(snippetPath);

      const snippetFile = path.join(docsRoot, snippetPath.slice(1));
      if (!fs.existsSync(snippetFile)) continue;

      const importedSnippetSource = fs.readFileSync(snippetFile, 'utf8');
      for (const anchor of readOwnAnchors(importedSnippetSource)) anchors.add(anchor);
      addSnippetAnchors(importedSnippetSource);
    }
  };

  addSnippetAnchors(source);
  return anchors;
}

module.exports = {
  applySmartPunctuation,
  collectAnchors,
  readOwnAnchors,
  readUsedSnippets,
  removeCodeBlocks,
  slugifyHeading,
  stripInlineMarkdown,
};
