'use strict';

/**
 * The TypeScript code the pages show that calls the TypeScript SDK, found in the MDX files, so `npm run check-code-samples` can
 * type-check it against the package like the samples of the API reference: a page that tells readers to call a method the SDK does
 * not have fails the same check.
 *
 * Two kinds of fence are taken:
 *   - a fence that imports `@widgetic/api-sdk-ts`: checked as a module of its own, which also starts a new "scope" on the page;
 *   - a TypeScript fence after it that has no import of its own: a page shows an example in steps (the client is made in the
 *     first fence, the next ones use it), so it is checked as the code that follows the last fence that imported the SDK, in a
 *     block of its own so its names cannot clash with the names above. Only the lines of that fence are reported.
 * A shell command, a configuration file or a fence of another language is not code for the SDK. A fence that is not meant to be
 * compiled (code of another library, a sketch) is left out by writing the MDX comment in SKIP_MARKER above it (a blank line may
 * come between).
 */

const fs = require('fs');
const path = require('path');

const { DOCS_ROOT, listMdxFilesIn } = require('./pageFiles');

const SDK_IMPORT_PATTERN = /from\s+['"]@widgetic\/api-sdk-ts['"]/;
const IMPORT_STATEMENT_PATTERN = /^\s*import\s/m;
const TYPESCRIPT_FENCE_LANGUAGES = new Set(['ts', 'typescript']);
/** Written on the line above a fence, this keeps the fence out of the check (it renders as nothing). */
const SKIP_MARKER = '{/* check-code-samples: skip */}';

/** The folders of pages whose code is checked. The snippets folder is left out: what it holds is the overlay's samples, checked already. */
const CHECKED_FOLDERS = ['docs', 'api-reference', 'resources'];

/**
 * @param {string} pageText the text of an MDX file
 * @returns {Array<{ language: string, source: string, line: number }>} every fenced code block, with the line of its opening fence
 */
function findCodeFences(pageText) {
  const fences = [];
  const lines = pageText.split('\n');
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const opening = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(lines[lineIndex]);
    if (!opening) continue;
    const [, indentation, fence, language] = opening;
    const closing = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    const sourceLines = [];
    let closingIndex = lineIndex + 1;
    while (closingIndex < lines.length && !closing.test(lines[closingIndex])) {
      // Code inside a tab or a list is indented as far as its fence: that indentation is not part of the code
      sourceLines.push(lines[closingIndex].startsWith(indentation) ? lines[closingIndex].slice(indentation.length) : lines[closingIndex].trimStart());
      closingIndex += 1;
    }
    fences.push({ language: language.toLowerCase(), source: sourceLines.join('\n'), line: lineIndex + 1 });
    lineIndex = closingIndex;
  }
  return fences;
}

/**
 * Whether the page asks for the fence to be left alone: the closest line above the fence that is not blank is the skip marker.
 *
 * @param {string[]} pageLines the lines of the page
 * @param {number} fenceLine the (1-based) line the fence opens on
 */
function isMarkedToSkip(pageLines, fenceLine) {
  let lineIndex = fenceLine - 2;
  while (lineIndex >= 0 && pageLines[lineIndex].trim() === '') lineIndex -= 1;
  return lineIndex >= 0 && pageLines[lineIndex].trim() === SKIP_MARKER;
}

/**
 * Every TypeScript fence of the pages that imports the SDK, and the fences that go on from one.
 *
 * A fence that goes on from another is returned with the code it follows in front of it, in a block of its own, and with
 * `reportedWindow` saying where its own lines start in that text (`firstLine`) and by how much to shift a line number to give the
 * number inside the fence on the page (`lineShift`), so an error of the code above is not reported twice.
 *
 * @param {string} [docsRoot]
 * @returns {{ samples: Array<{ operationId: string, source: string, reportedWindow?: { firstLine: number, lineShift: number } }>, origins: Map<string, string> }}
 *   what `typeCheckSamples` takes, and for each sample the place to point a reader at ("docs/sdks/getting-started.mdx line 40")
 */
function collectPageTypeScriptSnippets(docsRoot = DOCS_ROOT) {
  const samples = [];
  const origins = new Map();
  for (const folder of CHECKED_FOLDERS) {
    for (const pageFile of listMdxFilesIn(path.join(docsRoot, folder))) {
      const relativePath = path.relative(docsRoot, pageFile);
      const fileStem = relativePath.replace(/\.mdx$/, '').replace(/[^A-Za-z0-9]+/g, '-');
      const pageText = fs.readFileSync(pageFile, 'utf8');
      const pageLines = pageText.split('\n');
      let snippetNumber = 0;
      // The code of the last fence that imported the SDK: what the fences after it can use
      let scopeSource = null;
      for (const fence of findCodeFences(pageText)) {
        if (!TYPESCRIPT_FENCE_LANGUAGES.has(fence.language)) continue;
        if (isMarkedToSkip(pageLines, fence.line)) continue;

        const importsSdk = SDK_IMPORT_PATTERN.test(fence.source);
        const goesOnFromScope = !importsSdk && scopeSource !== null && !IMPORT_STATEMENT_PATTERN.test(fence.source);
        if (!importsSdk && !goesOnFromScope) continue;

        snippetNumber += 1;
        const sampleName = `page-${fileStem}-${snippetNumber}`;
        origins.set(sampleName, `${relativePath} line ${fence.line}`);
        if (importsSdk) {
          scopeSource = fence.source;
          samples.push({ operationId: sampleName, source: fence.source });
          continue;
        }

        // The scope, then the fence in a block: `{` is the line after the scope, so the fence starts two lines after its end
        const scopeLineCount = scopeSource.split('\n').length;
        samples.push({
          operationId: sampleName,
          source: `${scopeSource}\n{\n${fence.source}\n}`,
          reportedWindow: { firstLine: scopeLineCount + 2, lineShift: scopeLineCount + 1 },
        });
      }
    }
  }
  return { samples, origins };
}

module.exports = { SKIP_MARKER, collectPageTypeScriptSnippets, findCodeFences };
