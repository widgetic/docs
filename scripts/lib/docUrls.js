/**
 * Rules of `check-doc-urls`: the addresses of this documentation site that other code links to.
 *
 * The marketing site, the blog, the gateway (the SDK version gate, the OAuth metadata, the redirect of the MCP host), the
 * CLI, the SDK packages and the READMEs all link to pages of docs.widgetic.com. A page that moves or goes breaks those links
 * silently, because nothing in this repository knows about them. This module finds the addresses in the source text of the
 * other repositories and decides, from `docs.json` and the `.mdx` files, whether the page each one opens exists here.
 *
 * Everything here is pure (text in, verdicts out) except `scanDirectory`, which walks a folder, and `checkLiveUrls`, which
 * asks the network through a function it is given. `scripts/check-doc-urls.js` wires them to the disk and to `fetch`.
 */

const fs = require('fs');
const path = require('path');

const { isIgnoredByMintlify, parseMintIgnore } = require('./mintIgnore');

const DOCS_HOST = 'docs.widgetic.com';

// The address the site answered on before it had a domain of its own. It still answers, but nothing should link to it.
const RETIRED_HOSTS = ['widgetic.mintlify.app'];

// Paths Mintlify itself serves on every site (they have no page of ours behind them).
const PLATFORM_PATHS = ['/llms.txt', '/llms-full.txt', '/sitemap.xml', '/robots.txt', '/skill.md', '/mcp'];
const PLATFORM_PATH_PREFIXES = ['/.well-known/'];

// The path of the MCP server of the docs site. A client speaks to it with a POST (streamable HTTP), so a HEAD or a GET gets
// "405 Method Not Allowed" from a server that works: the live check asks it what a client asks first instead.
const MCP_ENDPOINT_PATHS = ['/mcp'];

// The first message of the protocol, and what a server that is up puts in its answer: its name, under `serverInfo`.
const MCP_INITIALIZE_MESSAGE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'check-doc-urls', version: '1.0.0' } },
});
const MCP_SERVER_NAME_MARKER = '"serverInfo"';

// The name of the server comes in the first lines of the answer: reading stops after this many characters.
const MAXIMUM_MCP_ANSWER_CHARACTERS = 20_000;

// The files of the repository that Mintlify serves as they are, each at its own path, so anyone can download them:
//   - the OpenAPI descriptions the API reference reads (`/openapi/widgetic-api-public.json`); only a file that sits directly in the
//     folder counts;
//   - the pictures of the `images` folder, which may sit in subfolders (`/images/quickstart/tom-kelich.png`): the prompt of the
//     quickstart links to four of them, so that an AI agent can fetch them into the media library.
// A file that `.mintignore` lists is left out of the site, so it is not served.
const SERVED_FILE_PATTERN = /^(?:openapi\/[^/]+\.json|images\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|gif|svg))$/;

// An address of the site: the host, an optional port and the path with its query string and fragment. The characters that end an
// address in source text (quotes, brackets, spaces, backslashes) are not part of it, nor is the comma: no page of the site has one
// in its path, while generator settings are written as comma-separated lists ("developerOrganizationUrl=<address>,licenseName=...").
const DOC_URL_PATTERN = /https?:\/\/(docs\.widgetic\.com|widgetic\.mintlify\.app)(?::\d+)?((?:\/[^\s"'`<>()[\]{}\\|^,]*)?)/gi;

// What commonly follows an address in prose or code and is not part of it.
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?*]+$/;

// The entries of a `pages` list that are OpenAPI operations ("GET /v1/widgets"), not page paths.
const OPENAPI_OPERATION_ENTRY_PATTERN = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|WEBHOOK)\s/i;

const MAXIMUM_REDIRECT_HOPS = 5;
const MAXIMUM_FILE_SIZE_IN_BYTES = 1_500_000;

// Folders that never hold source a person wrote: dependencies, build output, generated SDKs, notes and tool state.
const EXCLUDED_DIRECTORY_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  'target',
  '.svelte-kit',
  '.next',
  '.turbo',
  '.cache',
  '.vitest',
  '.wrangler',
  '.output',
  '.venv',
  '__pycache__',
  '.specstory',
  '.cursor',
  // The generated SDKs: their text comes from the generator templates, which are scanned.
  'client-sdk',
  // Internal engineering notes: they quote addresses as history, not as links people follow.
  '__docs',
]);

// A folder named like this is a git worktree (a second checkout of a repository), so its files would be counted twice.
const EXCLUDED_DIRECTORY_PREFIXES = ['_wt-'];

const SCANNED_FILE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.svelte', '.md', '.mdx', '.mdc', '.json', '.yml', '.yaml', '.html',
  '.txt', '.toml', '.sh', '.py', '.rb', '.php', '.go', '.java', '.cs',
]);

const EXCLUDED_FILE_NAMES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);

/**
 * Finds every address of the docs site in a text, with the line it is on.
 * An address that is built at run time (`https://docs.widgetic.com/docs/${page}`) is skipped: its page is not known.
 * @param {string} text
 * @returns {Array<{ url: string, host: string, path: string, fragment: string, line: number }>}
 */
function findDocUrlsInText(text) {
  const foundUrls = [];
  if (typeof text !== 'string' || (!text.includes(DOCS_HOST) && !RETIRED_HOSTS.some((host) => text.includes(host)))) {
    return foundUrls;
  }

  // The line of a match is counted incrementally, so a long file is walked once.
  let lineNumber = 1;
  let lastCountedIndex = 0;

  for (const match of text.matchAll(DOC_URL_PATTERN)) {
    const hostName = match[1].toLowerCase();
    const matchedPathText = match[2] || '';
    // The punctuation that ends a sentence or closes bold text is not part of the address.
    const pathText = matchedPathText.replace(TRAILING_PUNCTUATION_PATTERN, '');
    const rawUrl = match[0].slice(0, match[0].length - (matchedPathText.length - pathText.length));
    const nextCharacter = text[match.index + match[0].length];

    // A template placeholder or a wildcard means the address is not a single page. A star after a slash ("/docs/*") is a wildcard;
    // a star after anything else closes bold text in Markdown ("**https://.../quickstart**") and was removed above.
    const isBuiltAtRunTime = /[$*]/.test(pathText) || /\/\*+$/.test(matchedPathText) || nextCharacter === '{';
    if (isBuiltAtRunTime) continue;

    for (let index = lastCountedIndex; index < match.index; index += 1) {
      if (text.charCodeAt(index) === 10) lineNumber += 1;
    }
    lastCountedIndex = match.index;

    const parsedAddress = parseDocUrlPath(pathText);
    foundUrls.push({
      url: rawUrl,
      host: hostName,
      path: parsedAddress.path,
      fragment: parsedAddress.fragment,
      line: lineNumber,
    });
  }

  return foundUrls;
}

/**
 * Splits what follows the host into the page path and the fragment, and normalises the path: no query string, no trailing
 * slash (except the root), percent-escapes decoded.
 * @param {string} rawPathAndFragment e.g. "/api-reference/errors/#validation-errors-400"
 * @returns {{ path: string, fragment: string }}
 */
function parseDocUrlPath(rawPathAndFragment) {
  const withoutFragmentIndex = rawPathAndFragment.indexOf('#');
  const fragment = withoutFragmentIndex === -1 ? '' : rawPathAndFragment.slice(withoutFragmentIndex + 1);
  const pathAndQuery = withoutFragmentIndex === -1 ? rawPathAndFragment : rawPathAndFragment.slice(0, withoutFragmentIndex);
  const queryIndex = pathAndQuery.indexOf('?');
  const rawPath = queryIndex === -1 ? pathAndQuery : pathAndQuery.slice(0, queryIndex);

  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    // A malformed escape: keep the text as it is, the page lookup will report it as missing.
  }

  const normalisedPath = decodedPath === '' ? '/' : decodedPath.length > 1 ? decodedPath.replace(/\/+$/, '') : decodedPath;
  return { path: normalisedPath || '/', fragment };
}

/**
 * The anchor Mintlify gives a heading: the text in lower case, without punctuation, with the spaces turned into hyphens.
 * "Resource errors (404, 409, 410)" becomes "resource-errors-404-409-410".
 * @param {string} headingText
 * @returns {string}
 */
function slugifyHeading(headingText) {
  return headingText
    .replace(/<[^>]*>/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*~]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

/**
 * Every anchor a page offers: its headings (with a `{#custom-id}` where there is one), the `id` of a tag, and the titles of the
 * components that Mintlify turns into anchors. Over-counting is deliberate: an anchor that is missing from this set really is
 * missing from the page, while one that is present may still be wrong.
 * @param {string} mdxText
 * @returns {Set<string>}
 */
function collectHeadingAnchors(mdxText) {
  const anchors = new Set();
  let isInsideCodeFence = false;

  for (const line of mdxText.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      isInsideCodeFence = !isInsideCodeFence;
      continue;
    }
    if (isInsideCodeFence) continue;

    const headingMatch = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      const headingText = headingMatch[1];
      const customIdMatch = /\s*\{#([A-Za-z0-9_-]+)\}\s*$/.exec(headingText);
      // A custom id replaces the anchor made from the text of the heading.
      anchors.add(customIdMatch ? customIdMatch[1] : slugifyHeading(headingText));
    }

    for (const idMatch of line.matchAll(/\bid=["']([^"']+)["']/g)) anchors.add(idMatch[1]);
    for (const titleMatch of line.matchAll(/<(?:Step|Accordion|Expandable|Tab|Card)\b[^>]*?\btitle=["']([^"']+)["']/g)) {
      anchors.add(slugifyHeading(titleMatch[1]));
    }
    for (const labelMatch of line.matchAll(/<Update\b[^>]*?\blabel=["']([^"']+)["']/g)) {
      anchors.add(slugifyHeading(labelMatch[1]));
    }
  }

  return anchors;
}

/**
 * The pages listed in the navigation of `docs.json`, whatever the nesting (tabs, anchors, dropdowns, groups): the strings of every
 * `pages` list, without the OpenAPI operations ("GET /v1/widgets"), which are generated pages with addresses of their own.
 * @param {unknown} navigationNode
 * @param {Set<string>} [collectedPages]
 * @returns {Set<string>}
 */
function collectNavigationPages(navigationNode, collectedPages = new Set()) {
  if (Array.isArray(navigationNode)) {
    for (const entry of navigationNode) collectNavigationPages(entry, collectedPages);
    return collectedPages;
  }
  if (navigationNode && typeof navigationNode === 'object') {
    for (const [key, value] of Object.entries(navigationNode)) {
      if (key === 'root' && typeof value === 'string') {
        // The page a group's title opens is a page of the navigation too.
        if (value.trim() !== '') collectedPages.add(value.replace(/^\/+/, ''));
      } else if (key === 'pages' && Array.isArray(value)) {
        for (const entry of value) {
          if (typeof entry === 'string') {
            if (!OPENAPI_OPERATION_ENTRY_PATTERN.test(entry)) collectedPages.add(entry.replace(/^\/+/, ''));
          } else {
            collectNavigationPages(entry, collectedPages);
          }
        }
      } else if (value && typeof value === 'object') {
        collectNavigationPages(value, collectedPages);
      }
    }
  }
  return collectedPages;
}

function escapeRegularExpression(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Turns the `source` of a Mintlify redirect into a pattern. `:name` matches one path segment, `:name*` matches the rest of the path.
 * @param {string} redirectSource e.g. "/start-here/:slug*"
 * @returns {{ pattern: RegExp, parameterNames: string[] }}
 */
function compileRedirectSource(redirectSource) {
  const parameterNames = [];
  let patternSource = '^';
  let lastIndex = 0;

  for (const match of redirectSource.matchAll(/:([A-Za-z0-9_]+)(\*)?/g)) {
    patternSource += escapeRegularExpression(redirectSource.slice(lastIndex, match.index));
    patternSource += match[2] ? '(.*)' : '([^/]+)';
    parameterNames.push(match[1]);
    lastIndex = match.index + match[0].length;
  }
  patternSource += `${escapeRegularExpression(redirectSource.slice(lastIndex))}/?$`;

  return { pattern: new RegExp(patternSource), parameterNames };
}

/**
 * Where a redirect of `docs.json` sends a path, or `null` when no redirect matches.
 * @param {string} pathname
 * @param {Array<{ source: string, destination: string }>} redirects
 * @returns {string|null}
 */
function findRedirectDestination(pathname, redirects) {
  for (const redirect of redirects) {
    if (typeof redirect?.source !== 'string' || typeof redirect?.destination !== 'string') continue;
    const { pattern, parameterNames } = compileRedirectSource(redirect.source);
    const match = pattern.exec(pathname);
    if (!match) continue;

    const capturedValues = Object.fromEntries(parameterNames.map((name, index) => [name, match[index + 1] ?? '']));
    const destinationPath = redirect.destination.replace(/:([A-Za-z0-9_]+)\*?/g, (_whole, name) => capturedValues[name] ?? '');
    // A destination on another site is not a page of this one: it counts as valid, so it is returned as it is.
    return destinationPath;
  }
  return null;
}

/**
 * The index of a docs site: which pages exist, which redirects apply and which anchors a page has.
 * @param {{ docsConfig: object, fileExists: (relativePath: string) => boolean, readFileText: (relativePath: string) => string }} options
 */
function createDocsSiteIndex({ docsConfig, fileExists, readFileText }) {
  const navigationPages = collectNavigationPages(docsConfig.navigation ?? {});
  const redirects = Array.isArray(docsConfig.redirects) ? docsConfig.redirects : [];
  const anchorCache = new Map();
  const mintIgnoreEntries = readMintIgnoreEntries({ fileExists, readFileText });

  /** Whether `.mintignore` leaves a file out of the site: it is then neither served nor a page, whatever the disk holds. */
  function isLeftOutOfTheSite(relativePath) {
    return isIgnoredByMintlify(relativePath, mintIgnoreEntries);
  }

  /** Whether a path is a file of the repository that the site serves as it is (an OpenAPI description or a picture). */
  function isServedFile(pathname) {
    const relativePath = pathname.replace(/^\/+/, '');
    if (!SERVED_FILE_PATTERN.test(relativePath) || !fileExists(relativePath)) return false;
    return !isLeftOutOfTheSite(relativePath);
  }

  /** Whether a page file of the repository is published: it exists and `.mintignore` does not leave it out. */
  function isPublishedPageFile(relativePath) {
    return fileExists(relativePath) && !isLeftOutOfTheSite(relativePath);
  }

  /** The page slug a path opens ("docs/agents/tools"), or `null` when no page of this site is at that path. */
  function findPageSlug(pathname) {
    // The root opens the page called "index" and, without one, the first page of the navigation.
    if (pathname === '/') return isPublishedPageFile('index.mdx') || isPublishedPageFile('index.md') ? 'index' : [...navigationPages][0] ?? null;

    const slug = pathname.replace(/^\/+/, '');
    const markdownSuffixMatch = /^(.*)\.md$/.exec(slug);
    const slugToFind = markdownSuffixMatch ? markdownSuffixMatch[1] : slug;

    if (navigationPages.has(slugToFind)) return slugToFind;
    if (isPublishedPageFile(`${slugToFind}.mdx`) || isPublishedPageFile(`${slugToFind}.md`)) return slugToFind;
    if (isPublishedPageFile(`${slugToFind}/index.mdx`) || isPublishedPageFile(`${slugToFind}/index.md`)) return `${slugToFind}/index`;
    return null;
  }

  /** The anchors of a page, read once, or `null` when the file cannot be read. */
  function readAnchors(pageSlug) {
    if (anchorCache.has(pageSlug)) return anchorCache.get(pageSlug);
    let anchors = null;
    for (const candidate of [`${pageSlug}.mdx`, `${pageSlug}.md`]) {
      if (!fileExists(candidate)) continue;
      try {
        anchors = collectHeadingAnchors(readFileText(candidate));
      } catch (error) {
        console.error(`[check-doc-urls] Could not read ${candidate}: ${error.message}`);
      }
      break;
    }
    anchorCache.set(pageSlug, anchors);
    return anchors;
  }

  return { navigationPages, redirects, findPageSlug, readAnchors, isServedFile };
}

/**
 * The files and folders `.mintignore` leaves out of the site: its lines without the comments, the blank lines and the patterns
 * with a wildcard (the file lists whole files and folders, which end with a slash). Empty when the file is missing or unreadable.
 * @param {{ fileExists: (relativePath: string) => boolean, readFileText: (relativePath: string) => string }} options
 * @returns {string[]}
 */
function readMintIgnoreEntries({ fileExists, readFileText }) {
  try {
    if (!fileExists('.mintignore')) return [];
    return parseMintIgnore(readFileText('.mintignore'));
  } catch (error) {
    console.error(`[check-doc-urls] Could not read .mintignore: ${error.message}`);
    return [];
  }
}

/**
 * Follows the redirects of the site from a path to the page it ends on.
 * @returns {{ kind: 'page'|'redirect'|'external'|'missing'|'loop', pageSlug?: string, finalPath: string, hops: string[] }}
 */
function resolveDocsPath(pathname, siteIndex) {
  const hops = [];
  let currentPath = pathname;

  for (let hopCount = 0; hopCount <= MAXIMUM_REDIRECT_HOPS; hopCount += 1) {
    const redirectDestination = findRedirectDestination(currentPath, siteIndex.redirects);

    if (redirectDestination !== null) {
      if (/^https?:\/\//i.test(redirectDestination)) {
        return { kind: 'external', finalPath: redirectDestination, hops };
      }
      const destinationAddress = parseDocUrlPath(redirectDestination);
      if (hops.includes(destinationAddress.path) || destinationAddress.path === currentPath) {
        return { kind: 'loop', finalPath: destinationAddress.path, hops };
      }
      hops.push(destinationAddress.path);
      currentPath = destinationAddress.path;
      continue;
    }

    const pageSlug = siteIndex.findPageSlug(currentPath);
    if (pageSlug === null) return { kind: 'missing', finalPath: currentPath, hops };
    return { kind: hops.length === 0 ? 'page' : 'redirect', pageSlug, finalPath: currentPath, hops };
  }

  return { kind: 'loop', finalPath: currentPath, hops };
}

function isPlatformPath(pathname) {
  return PLATFORM_PATHS.includes(pathname) || PLATFORM_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Decides whether an address found in source opens a page of this site.
 *
 * Statuses: `ok`, `redirected` (valid through a redirect of `docs.json`), `retired-host` (the address from before the custom
 * domain), `missing-page` (no page, no redirect) and `missing-anchor` (the page exists, the #fragment is not one of its headings).
 * The first three kinds of problem are told apart because a missing anchor only lands the reader at the top of the right page.
 * @param {{ host: string, path: string, fragment: string }} foundUrl
 * @param {ReturnType<typeof createDocsSiteIndex>} siteIndex
 * @returns {{ status: string, message: string }}
 */
function checkDocUrl(foundUrl, siteIndex) {
  if (RETIRED_HOSTS.includes(foundUrl.host)) {
    return {
      status: 'retired-host',
      message: `${foundUrl.host} is the address the site had before ${DOCS_HOST}: link to ${DOCS_HOST} instead.`,
    };
  }

  if (isPlatformPath(foundUrl.path)) return { status: 'ok', message: 'Served by Mintlify itself.' };
  if (siteIndex.isServedFile(foundUrl.path)) return { status: 'ok', message: 'A file of the site.' };

  const resolution = resolveDocsPath(foundUrl.path, siteIndex);

  if (resolution.kind === 'missing') {
    const viaRedirect = resolution.hops.length > 0 ? ` (a redirect leads to ${resolution.finalPath}, which has no page)` : '';
    return { status: 'missing-page', message: `There is no page at ${foundUrl.path}${viaRedirect}.` };
  }
  if (resolution.kind === 'loop') {
    return { status: 'missing-page', message: `The redirects of ${foundUrl.path} never reach a page (they loop).` };
  }
  if (resolution.kind === 'external') {
    return { status: 'redirected', message: `Redirects to ${resolution.finalPath}.` };
  }

  if (foundUrl.fragment) {
    const pageAnchors = siteIndex.readAnchors(resolution.pageSlug);
    if (pageAnchors && !pageAnchors.has(foundUrl.fragment)) {
      return {
        status: 'missing-anchor',
        message: `The page ${resolution.pageSlug} has no heading for #${foundUrl.fragment}.`,
      };
    }
  }

  if (resolution.kind === 'redirect') {
    return { status: 'redirected', message: `Redirects to ${resolution.finalPath}.` };
  }
  return { status: 'ok', message: 'The page exists.' };
}

/**
 * Whether a file is a test or test data. Their addresses are made up on purpose (a page called "other"), so they are not checked.
 * @param {string} relativePath with forward slashes
 */
function isTestFile(relativePath) {
  return (
    /(^|\/)(__tests__|__mocks__|tests?|fixtures|e2e|playwright)\//.test(relativePath) ||
    /\.(test|spec)\.[a-z]+$/i.test(relativePath) ||
    /\.snap$/.test(relativePath)
  );
}

function isIgnoredFile(relativePath, ignoredFiles) {
  return ignoredFiles.some((ignored) =>
    ignored.path.endsWith('/') ? relativePath.startsWith(ignored.path) : relativePath === ignored.path,
  );
}

/**
 * Walks a folder and collects the addresses of the docs site in its source files.
 * Dependencies, build output, generated SDKs, tests and the files the configuration ignores are skipped.
 * @param {{ rootDirectory: string, ignoredFiles?: Array<{ path: string, reason: string }>, onUnreadableFile?: (relativePath: string, error: Error) => void }} options
 * @returns {{ occurrences: Array<{ file: string, line: number, url: string, host: string, path: string, fragment: string }>, scannedFileCount: number }}
 */
function scanDirectory({ rootDirectory, ignoredFiles = [], onUnreadableFile = () => {} }) {
  const occurrences = [];
  let scannedFileCount = 0;

  function walk(directoryPath) {
    let directoryEntries;
    try {
      directoryEntries = fs.readdirSync(directoryPath, { withFileTypes: true });
    } catch (error) {
      onUnreadableFile(path.relative(rootDirectory, directoryPath).split(path.sep).join('/'), error);
      return;
    }

    for (const entry of directoryEntries) {
      const entryPath = path.join(directoryPath, entry.name);
      if (entry.isSymbolicLink()) continue;

      if (entry.isDirectory()) {
        if (EXCLUDED_DIRECTORY_NAMES.has(entry.name)) continue;
        if (EXCLUDED_DIRECTORY_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
        walk(entryPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (EXCLUDED_FILE_NAMES.has(entry.name) || entry.name.endsWith('.min.js') || entry.name.endsWith('.map')) continue;
      if (!SCANNED_FILE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;

      const relativePath = path.relative(rootDirectory, entryPath).split(path.sep).join('/');
      if (isTestFile(relativePath) || isIgnoredFile(relativePath, ignoredFiles)) continue;

      try {
        if (fs.statSync(entryPath).size > MAXIMUM_FILE_SIZE_IN_BYTES) continue;
        const fileText = fs.readFileSync(entryPath, 'utf8');
        scannedFileCount += 1;
        for (const foundUrl of findDocUrlsInText(fileText)) occurrences.push({ file: relativePath, ...foundUrl });
      } catch (error) {
        onUnreadableFile(relativePath, error);
      }
    }
  }

  walk(rootDirectory);
  return { occurrences, scannedFileCount };
}

/**
 * Reads the text of an answer until `marker` has arrived, the answer ends or `maximumCharacters` are in, then closes it: an
 * answer that is an event stream may stay open after its message.
 * @param {Response} response
 * @param {string} marker
 * @param {number} maximumCharacters
 * @returns {Promise<string>} what was read (it holds `marker` when the server sent it)
 */
async function readAnswerUntil(response, marker, maximumCharacters) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return typeof response.text === 'function' ? (await response.text()).slice(0, maximumCharacters) : '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let answerText = '';
  try {
    while (!answerText.includes(marker) && answerText.length < maximumCharacters) {
      const { done, value } = await reader.read();
      if (done) break;
      answerText += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return answerText;
}

/**
 * Asks the live site for each page path and reports the status it answers with (redirects are followed).
 * Run it right after a deploy or a change of the domain; it is the one check that needs the network.
 * A page is asked with HEAD (and GET when HEAD is refused). The MCP server (`MCP_ENDPOINT_PATHS`) answers only a POST, so it is
 * asked with the first message of the protocol, and it is up when it answers with its name.
 * @param {string[]} pagePaths unique paths such as "/docs/quickstart"
 * @param {{ baseOrigin: string, fetchImpl: typeof fetch, concurrency?: number, timeoutMs?: number }} options
 * @returns {Promise<Array<{ path: string, httpStatus: number|null, isOk: boolean, errorMessage?: string }>>}
 */
async function checkLiveUrls(pagePaths, { baseOrigin, fetchImpl, concurrency = 6, timeoutMs = 15000 }) {
  const results = new Array(pagePaths.length);
  let nextIndex = 0;

  // The body of an answer is not needed: closing it frees the connection.
  async function closeAnswer(response) {
    if (response.body && typeof response.body.cancel === 'function') {
      await response.body.cancel().catch(() => {});
    }
  }

  async function requestOnce(address, method) {
    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), timeoutMs);
    try {
      const response = await fetchImpl(address, { method, redirect: 'follow', signal: abortController.signal });
      await closeAnswer(response);
      return response.status;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  // A server that is up names itself in its answer to `initialize`; a page of another kind at the same path (a 404, a login, the
  // old site) does not, so a 200 alone is not enough.
  async function requestMcpInitialize(address) {
    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => abortController.abort(), timeoutMs);
    try {
      const response = await fetchImpl(address, {
        method: 'POST',
        redirect: 'follow',
        signal: abortController.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: MCP_INITIALIZE_MESSAGE,
      });
      const httpStatus = response.status;
      if (httpStatus < 200 || httpStatus >= 300) {
        await closeAnswer(response);
        return { httpStatus, isOk: false };
      }
      const answerText = await readAnswerUntil(response, MCP_SERVER_NAME_MARKER, MAXIMUM_MCP_ANSWER_CHARACTERS);
      if (answerText.includes(MCP_SERVER_NAME_MARKER)) return { httpStatus, isOk: true };
      return {
        httpStatus,
        isOk: false,
        errorMessage: `answers ${httpStatus} to the MCP "initialize" message, but not with the name of a server`,
      };
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  // One path, asked the way its kind of address wants to be asked.
  async function askPath(address, pagePath) {
    if (MCP_ENDPOINT_PATHS.includes(pagePath)) return requestMcpInitialize(address);

    let httpStatus = await requestOnce(address, 'HEAD');
    // Some servers do not answer HEAD the way they answer GET.
    if ([403, 405, 501].includes(httpStatus)) httpStatus = await requestOnce(address, 'GET');
    return { httpStatus, isOk: httpStatus >= 200 && httpStatus < 300 };
  }

  async function worker() {
    while (nextIndex < pagePaths.length) {
      const index = nextIndex;
      nextIndex += 1;
      const pagePath = pagePaths[index];
      const address = `${baseOrigin.replace(/\/+$/, '')}${pagePath}`;
      try {
        results[index] = { path: pagePath, ...(await askPath(address, pagePath)) };
      } catch (error) {
        results[index] = { path: pagePath, httpStatus: null, isOk: false, errorMessage: error.message };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, pagePaths.length) }, worker));
  return results;
}

module.exports = {
  DOCS_HOST,
  RETIRED_HOSTS,
  findDocUrlsInText,
  parseDocUrlPath,
  slugifyHeading,
  collectHeadingAnchors,
  collectNavigationPages,
  compileRedirectSource,
  findRedirectDestination,
  createDocsSiteIndex,
  resolveDocsPath,
  checkDocUrl,
  isTestFile,
  isIgnoredFile,
  scanDirectory,
  checkLiveUrls,
};
