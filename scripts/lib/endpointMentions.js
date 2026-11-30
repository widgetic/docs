'use strict';

/**
 * Keeps the pages to the public API: a page may name a call (`POST /widgets`) only when the public OpenAPI description has it, so a call
 * that only Widgetic's own apps make never reaches a developer who reads the pages. The documentation is for people who use their API
 * keys with their own accounts, and a private call is none of their business (and cannot be relied on: it may change without notice).
 *
 * A page names a call in one of three ways, and each is checked:
 *
 *  1. With its method (`POST /tokens/exchange`, `GET https://api.widgetic.com/v1/health`, `"GET /widgets"` in docs.json): the call must be
 *     an operation of the public description. One that the private description has and the public one has not is named as private; one
 *     that neither has is named as unknown (a typo, or a route that was removed). A raw request that goes to the reader's own server
 *     (`POST /widgetic/events HTTP/1.1` followed by `Host: yourcompany.com`) is not a call of the API and is not read.
 *  2. With the address of the API, as a sample does (`curl "https://api.widgetic.com/v1/widgets/$WIDGET_ID"`): the route must be one of the
 *     public description. The method is not read here (a sample says it with `-X`, or leaves it to the body), only the route.
 *  3. With its path alone, in code (`/tokens/exchange`): it must not be a path of the private description that the public one does not have.
 *     Only with the private description at hand (the gateway checked out).
 *
 * A path matches a route by its segments: a `{id}`, a `$ID` or an `ID` stands for any value, so `/compositions/$ID/entries/ratings` is the
 * route `/compositions/{id}/entries/{table}`.
 *
 * What a page may name on purpose (a route that was removed and that the page warns about, a route outside the API reference) is listed
 * with its reason in `scripts/endpoint-mentions.config.json`; an entry that no page needs any more is a problem too, so the list cannot
 * outlive its reasons.
 *
 * Pure: text and descriptions in, problems out. `scripts/lib/endpointMentionFiles.js` reads the files.
 */

/** The methods of an OpenAPI path item, as the description spells them. */
const OPERATION_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

/** The characters of a path of the API as a page writes it, including a `{id}` or a `${id}` that stands for a value. */
const PATH_CHARACTERS = String.raw`[A-Za-z0-9_\-./{}:$]`;

/** A method, then a path of the API (with the address of the API in front of it, or not): `POST /tokens/exchange`. Another host is not matched. */
const MENTIONED_OPERATION_PATTERN = new RegExp(String.raw`\b(GET|POST|PUT|PATCH|DELETE)\s+\x60?(?:https://api\.widgetic\.com)?(/${PATH_CHARACTERS}*)`, 'gu');

/** The address of the API (or the variable a sample keeps it in), then a route: `https://api.widgetic.com/v1/widgets`, `$WIDGETIC_API/widgets`. */
const MENTIONED_ADDRESS_PATTERN = new RegExp(String.raw`(?:https://api\.widgetic\.com(?:/v1)?|\$\{?WIDGETIC_API\}?)(/${PATH_CHARACTERS}*)`, 'gu');

/** A path in code on its own: `/tokens/exchange`. */
const MENTIONED_PATH_PATTERN = new RegExp(String.raw`\x60(/${PATH_CHARACTERS}+)\x60`, 'gu');

/** The `Host:` header on the line after a raw request, when there is one. */
const HOST_HEADER_AFTER_LINE_PATTERN = /^[^\n]*\n[ \t]*Host:[ \t]*(\S+)/iu;

/** The host of the API: a raw request to it is a call of the API. */
const API_HOST = 'api.widgetic.com';

/** What a segment of a route that stands for a value becomes. */
const VALUE_SEGMENT = '{}';

/**
 * One spelling for the paths that mean the same route: `/v1/widgets/{id}`, `/widgets/{widgetId}` and `/widgets/${widgetId}` are `/widgets/{}`.
 *
 * @param {string} rawPath a path as a description or a page writes it
 * @returns {string}
 */
function normalizePath(rawPath) {
  const withoutQuery = String(rawPath).split('?')[0].replace(/[.,;:)'"`]+$/u, '');
  const withoutVersion = withoutQuery.replace(/^\/v1(?=\/|$)/u, '');
  const withPlaceholders = withoutVersion.replace(/\$?\{[^}]*\}/gu, VALUE_SEGMENT);
  const withoutTrailingSlash = withPlaceholders.replace(/\/+$/u, '');
  return withoutTrailingSlash === '' ? '/' : withoutTrailingSlash;
}

/**
 * The path of a sample: as `normalizePath`, and a segment that is a shell variable (`$MANAGED_USER_ID`) or an upper-case word
 * (`COMPOSITION_ID`) stands for a value too.
 */
function normalizeSamplePath(rawPath) {
  const segments = normalizePath(rawPath)
    .split('/')
    .map((segment) => (/^\$/u.test(segment) || /^[A-Z][A-Z0-9_]{2,}$/u.test(segment) ? VALUE_SEGMENT : segment));
  return segments.join('/') || '/';
}

/** `POST /tokens/exchange` or `post /tokens/{id}` as `POST /tokens/{}`; undefined when it is not "METHOD /path". */
function normalizeOperation(operation) {
  const parts = /^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)$/iu.exec(String(operation).trim());
  return parts === null ? undefined : `${parts[1].toUpperCase()} ${normalizePath(parts[2])}`;
}

/** `GET /widgets/{}` for every operation of an OpenAPI description. */
function listOperationKeys(openApiDescription) {
  const operationKeys = new Set();
  for (const [route, pathItem] of Object.entries((openApiDescription && openApiDescription.paths) || {})) {
    for (const method of OPERATION_METHODS) {
      if (pathItem && pathItem[method]) operationKeys.add(`${method.toUpperCase()} ${normalizePath(route)}`);
    }
  }
  return operationKeys;
}

/** The normalized path of every route of an OpenAPI description. */
function listPaths(openApiDescription) {
  return new Set(Object.keys((openApiDescription && openApiDescription.paths) || {}).map(normalizePath));
}

/** Whether a route written with `{}` for each value fits a path of a page, which may name a value or write `{}` too. */
function segmentsMatch(routeSegments, pathSegments) {
  if (routeSegments.length !== pathSegments.length) return false;
  return routeSegments.every((segment, index) => segment === VALUE_SEGMENT || pathSegments[index] === VALUE_SEGMENT || segment === pathSegments[index]);
}

/**
 * What can be asked of a description: whether it has a call, or a route whatever its method. A path matches by segments, so a page that
 * names a value (`/compositions/{id}/entries/ratings`) is the route that takes it (`/compositions/{id}/entries/{table}`).
 */
function indexDescription(openApiDescription) {
  const operations = [];
  for (const [route, pathItem] of Object.entries((openApiDescription && openApiDescription.paths) || {})) {
    const segments = normalizePath(route).split('/');
    for (const method of OPERATION_METHODS) {
      if (pathItem && pathItem[method]) operations.push({ method: method.toUpperCase(), segments });
    }
  }
  return {
    hasOperation: (method, path) => operations.some((operation) => operation.method === method && segmentsMatch(operation.segments, path.split('/'))),
    hasPath: (path) => operations.some((operation) => segmentsMatch(operation.segments, path.split('/'))),
    /** Whether the path is the start of a route: `/embed` is the start of `/embed/compositions/{id}`. */
    hasRouteStartingWith: (path) => {
      const pathSegments = path.split('/');
      return operations.some((operation) => operation.segments.length > pathSegments.length && segmentsMatch(operation.segments.slice(0, pathSegments.length), pathSegments));
    },
  };
}

/** The one-based line of an offset in a text. */
function lineOfOffset(text, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (text.charCodeAt(index) === 10) line += 1;
  return line;
}

/**
 * Every call a text names with its method. A raw request that a `Host:` header sends to another server is the reader's own endpoint
 * (a webhook receiver), not a call of the API, and is left out.
 *
 * @param {string} text
 * @returns {{ method: string, path: string, key: string, line: number, start: number, end: number }[]} `key` is `POST /tokens/exchange`, the path normalized
 */
function findMentionedOperations(text) {
  const mentions = [];
  for (const match of text.matchAll(MENTIONED_OPERATION_PATTERN)) {
    const hostHeader = HOST_HEADER_AFTER_LINE_PATTERN.exec(text.slice(match.index));
    if (hostHeader !== null && hostHeader[1].toLowerCase() !== API_HOST) continue;
    const path = normalizePath(match[2]);
    mentions.push({ method: match[1], path, key: `${match[1]} ${path}`, line: lineOfOffset(text, match.index), start: match.index, end: match.index + match[0].length });
  }
  return mentions;
}

/**
 * Every route a text names with the address of the API, the way a sample does. A route that follows a method on the same spot is
 * already read by `findMentionedOperations`, with its method, and is not read twice.
 *
 * @param {string} text
 * @returns {{ path: string, line: number }[]}
 */
function findMentionedAddresses(text) {
  const namedWithMethod = findMentionedOperations(text);
  const mentions = [];
  for (const match of text.matchAll(MENTIONED_ADDRESS_PATTERN)) {
    if (namedWithMethod.some((mention) => match.index >= mention.start && match.index < mention.end)) continue;
    if (/^\/v1\$?\{/u.test(match[1])) continue; // `https://api.widgetic.com/v1${path}`: the sample builds the route itself
    const path = normalizeSamplePath(match[1]);
    if (path === '/') continue; // the address alone, not a route
    mentions.push({ path, line: lineOfOffset(text, match.index) });
  }
  return mentions;
}

/** Every path a text names alone, in code. */
function findMentionedPaths(text) {
  const mentions = [];
  for (const match of text.matchAll(MENTIONED_PATH_PATTERN)) {
    mentions.push({ path: normalizePath(match[1]), line: lineOfOffset(text, match.index) });
  }
  return mentions;
}

/**
 * The problems of a configuration: an allowance without the reason for it cannot be judged later, and one that is malformed is a typo.
 *
 * @param {{ allowedCalls?: { operation: string, reason: string }[], allowedPaths?: { path: string, reason: string }[] }} configuration
 * @returns {string[]}
 */
function findConfigurationProblems(configuration) {
  const problems = [];
  for (const allowedCall of configuration.allowedCalls || []) {
    if (normalizeOperation(allowedCall.operation || '') === undefined) problems.push(`allowedCalls: "${allowedCall.operation}" is not "METHOD /path".`);
    if (!allowedCall.reason) problems.push(`allowedCalls: "${allowedCall.operation}" has no reason.`);
  }
  for (const allowedPath of configuration.allowedPaths || []) {
    if (!/^\/\S*$/u.test(allowedPath.path || '')) problems.push(`allowedPaths: "${allowedPath.path}" is not a path.`);
    if (!allowedPath.reason) problems.push(`allowedPaths: "${allowedPath.path}" has no reason.`);
  }
  return problems;
}

/**
 * What the pages say about the API that they should not.
 *
 * @param {object} input
 * @param {{ file: string, text: string }[]} input.pages the pages (and docs.json) to read
 * @param {object} input.publicDescription the OpenAPI description of the public API
 * @param {object} [input.privateDescription] the OpenAPI description with every call; without it only what is outside the public API is found,
 *   and a route named alone in code is not judged
 * @param {{ allowedCalls?: { operation: string, reason: string }[], allowedPaths?: { path: string, reason: string }[] }} [input.configuration]
 * @returns {string[]} one sentence for each problem; a page's start with `file:line`
 */
function findEndpointMentionProblems({ pages, publicDescription, privateDescription, configuration = {} }) {
  const problems = findConfigurationProblems(configuration);
  const publicIndex = indexDescription(publicDescription);
  const privateIndex = privateDescription ? indexDescription(privateDescription) : undefined;

  // Whether a page used each allowance, so that an allowance nobody needs is reported.
  const allowedCallUse = new Map((configuration.allowedCalls || []).map((allowedCall) => [normalizeOperation(allowedCall.operation || ''), false]));
  const allowedPathUse = new Map((configuration.allowedPaths || []).map((allowedPath) => [normalizePath(allowedPath.path), false]));

  /** Whether a path is named on purpose; the allowance is marked as used. */
  function isAllowedPath(path) {
    const allowedPath = [...allowedPathUse.keys()].find((candidate) => segmentsMatch(candidate.split('/'), path.split('/')));
    if (allowedPath === undefined) return false;
    allowedPathUse.set(allowedPath, true);
    return true;
  }

  for (const page of pages) {
    for (const mention of findMentionedOperations(page.text)) {
      if (publicIndex.hasOperation(mention.method, mention.path)) continue;
      if (allowedCallUse.has(mention.key)) {
        allowedCallUse.set(mention.key, true);
        continue;
      }
      problems.push(
        privateIndex && privateIndex.hasOperation(mention.method, mention.path)
          ? `${page.file}:${mention.line}: "${mention.key}" is a call of Widgetic's own apps, not of the public API. Take it out of the page.`
          : `${page.file}:${mention.line}: "${mention.key}" is not a call of the public API. Fix the call, or list it in allowedCalls of scripts/endpoint-mentions.config.json if the page names it on purpose.`,
      );
    }

    for (const mention of findMentionedAddresses(page.text)) {
      if (publicIndex.hasPath(mention.path) || publicIndex.hasRouteStartingWith(mention.path) || isAllowedPath(mention.path)) continue;
      problems.push(
        privateIndex && privateIndex.hasPath(mention.path)
          ? `${page.file}:${mention.line}: "${mention.path}" is a route of Widgetic's own apps, not of the public API. Take it out of the page.`
          : `${page.file}:${mention.line}: "${mention.path}" is not a route of the public API. Fix the route, or list it in allowedPaths of scripts/endpoint-mentions.config.json if the page names it on purpose.`,
      );
    }

    if (privateIndex === undefined) continue; // a path named alone is judged only against what is private
    for (const mention of findMentionedPaths(page.text)) {
      if (publicIndex.hasPath(mention.path) || !privateIndex.hasPath(mention.path) || isAllowedPath(mention.path)) continue;
      problems.push(
        `${page.file}:${mention.line}: "${mention.path}" is a route of Widgetic's own apps, not of the public API. Take it out of the page, or list it in allowedPaths of scripts/endpoint-mentions.config.json if it only looks like one.`,
      );
    }
  }

  for (const [operation, wasUsed] of allowedCallUse) {
    if (!wasUsed) problems.push(`allowedCalls: "${operation}" is named by no page (or is a call of the public API): take it out of scripts/endpoint-mentions.config.json.`);
  }
  for (const [path, wasUsed] of allowedPathUse) {
    if (!wasUsed) problems.push(`allowedPaths: "${path}" is named by no page (or is a route of the public API): take it out of scripts/endpoint-mentions.config.json.`);
  }
  return problems;
}

module.exports = {
  findConfigurationProblems,
  findEndpointMentionProblems,
  findMentionedAddresses,
  findMentionedOperations,
  findMentionedPaths,
  listOperationKeys,
  listPaths,
  normalizeOperation,
  normalizePath,
  normalizeSamplePath,
};
