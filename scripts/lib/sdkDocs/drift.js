'use strict';

/**
 * What can make the SDK pages wrong without anyone editing them, and how each is found:
 *
 *  1. a snippet is not what its inputs produce (somebody edited it, or an input changed and `npm run sync-sdk-docs -- --offline`
 *     was not run);
 *  2. a version variable of docs.json (`{{cliVersion}}` on a page) is not the release the registry snapshot has;
 *  3. a page imports a snippet that is not there, or a generated snippet is imported by no page;
 *  4. the gateway names a package differently from the docs (only when the gateway is checked out);
 *  5. a registry has a release the docs do not show yet (only with `--live`: it needs the network).
 *
 * Everything that reads the outside world is a parameter, so the tests run it on scratch folders.
 */

const fs = require('fs');
const path = require('path');

const { DOCS_ROOT, INPUT_PATHS, SDK_VARIABLE_PATTERN, SNIPPET_PATHS, buildRegistryVariables, buildSnippets, findStaleSnippets, readInputs } = require('./build');
const { listMdxFilesIn } = require('./pageFiles');
const { fetchRegistrySnapshot } = require('./registries');
const { findStaleVariables } = require('../docsVariables');
const { readSiteVariables } = require('../docsVariablesFiles');

/** The folders whose pages can import a snippet. */
const MDX_FOLDERS = ['docs', 'api-reference', 'resources', 'snippets'];

const SNIPPET_IMPORT_PATTERN = /import\s+[\w{}\s,]+\s+from\s+['"](\/snippets\/[^'"]+)['"]/g;

function listMdxFiles(docsRoot) {
  return MDX_FOLDERS.flatMap((folder) => listMdxFilesIn(path.join(docsRoot, folder)));
}

/** Every `import X from '/snippets/…'` of the pages: `{ page, snippetPath }` with both relative to the docs repository. */
function findSnippetImports(docsRoot) {
  const imports = [];
  for (const pageFile of listMdxFiles(docsRoot)) {
    const pageText = fs.readFileSync(pageFile, 'utf8');
    for (const match of pageText.matchAll(SNIPPET_IMPORT_PATTERN)) {
      imports.push({ page: path.relative(docsRoot, pageFile), snippetPath: match[1].replace(/^\//, '') });
    }
  }
  return imports;
}

// --- The gateway's names for the packages ----------------------------------------------------------------------------------

/** First capture group of a pattern in a file, or null when the file or the pattern is not there. */
function readFirstMatch(filePath, pattern) {
  if (!fs.existsSync(filePath)) return null;
  const match = pattern.exec(fs.readFileSync(filePath, 'utf8'));
  return match ? match[1] : null;
}

/**
 * The package each SDK is published as, read from the manifests the gateway generates or keeps. The Bash client is a script, not a
 * package, so it has none.
 *
 * @param {string} gatewayRoot the folder of the API gateway service
 * @returns {Object<string, string|null>} the SDK id to its package name, `null` where the manifest could not be read
 */
function readGatewayPackageNames(gatewayRoot) {
  const sdkDirectory = path.join(gatewayRoot, 'client-sdk');
  const javaGroupId = readFirstMatch(path.join(sdkDirectory, 'client-java/pom.xml'), /<groupId>([^<]+)<\/groupId>/);
  const javaArtifactId = readFirstMatch(path.join(sdkDirectory, 'client-java/pom.xml'), /<artifactId>([^<]+)<\/artifactId>/);
  const typescriptManifestPath = path.join(gatewayRoot, 'scripts/sdk/public-package/package.template.json');
  let typescriptName = null;
  try {
    if (fs.existsSync(typescriptManifestPath)) typescriptName = JSON.parse(fs.readFileSync(typescriptManifestPath, 'utf8')).name || null;
  } catch {
    typescriptName = null;
  }
  const phpManifestPath = path.join(sdkDirectory, 'client-php/composer.json');
  let phpName = null;
  try {
    if (fs.existsSync(phpManifestPath)) phpName = JSON.parse(fs.readFileSync(phpManifestPath, 'utf8')).name || null;
  } catch {
    phpName = null;
  }
  return {
    typescript: typescriptName,
    python: readFirstMatch(path.join(sdkDirectory, 'client-python/setup.py'), /^NAME\s*=\s*"([^"]+)"/m),
    go: readFirstMatch(path.join(sdkDirectory, 'client-go/go.mod'), /^module\s+(\S+)/m),
    java: javaGroupId && javaArtifactId ? `${javaGroupId}:${javaArtifactId}` : null,
    csharp: readFirstMatch(path.join(sdkDirectory, 'client-csharp/src/Widgetic.ApiSdk.Cs/Widgetic.ApiSdk.Cs.csproj'), /<PackageId>([^<]+)<\/PackageId>/),
    ruby: readFirstMatch(path.join(sdkDirectory, 'client-ruby/api-sdk-rb.gemspec'), /^\s*s\.name\s*=\s*"([^"]+)"/m),
    php: phpName,
  };
}

// --- All of it -------------------------------------------------------------------------------------------------------------

/**
 * @param {{
 *   docsRoot?: string,
 *   gatewayRoot?: string,
 *   live?: boolean,
 *   io?: { getJson: Function, getText: Function },
 * }} [options] `io` is needed when `live` is
 * @returns {Promise<{ problems: string[], warnings: string[], notices: string[] }>} problems fail the check, warnings are for a person to look at
 */
async function findSdkDocsDrift({ docsRoot = DOCS_ROOT, gatewayRoot, live = false, io } = {}) {
  const problems = [];
  const warnings = [];
  const notices = [];

  // 1. The snippets are what their inputs produce
  let inputs;
  try {
    inputs = readInputs(docsRoot);
  } catch (error) {
    return { problems: [error.message], warnings, notices };
  }
  const snippets = buildSnippets(inputs);
  for (const stalePath of findStaleSnippets(snippets, docsRoot)) {
    problems.push(`${stalePath} is not what ${Object.values(INPUT_PATHS).join(', ')} produce: run npm run sync-sdk-docs -- --offline.`);
  }

  // 2. The version variables of docs.json are the releases of the snapshot (what a page written by hand shows with `{{cliVersion}}`)
  try {
    problems.push(
      ...findStaleVariables({
        variables: readSiteVariables(docsRoot),
        expected: buildRegistryVariables(inputs),
        source: `the registry snapshot (${INPUT_PATHS.registry})`,
        fix: 'npm run sync-sdk-docs -- --offline',
        orphanPattern: SDK_VARIABLE_PATTERN,
      }),
    );
  } catch (error) {
    problems.push(error.message);
  }

  // 3. The pages and the snippets belong together
  const imports = findSnippetImports(docsRoot);
  for (const { page, snippetPath } of imports) {
    if (!fs.existsSync(path.join(docsRoot, snippetPath))) problems.push(`${page} imports ${snippetPath}, which does not exist.`);
  }
  const importedSnippetPaths = new Set(imports.map(({ snippetPath }) => snippetPath));
  for (const generatedPath of Object.values(SNIPPET_PATHS)) {
    if (!importedSnippetPaths.has(generatedPath)) problems.push(`${generatedPath} is generated but no page imports it: import it where the page needs it, or remove it from scripts/lib/sdkDocs/build.js.`);
  }

  // 4. The gateway and the docs agree on the names
  if (gatewayRoot && fs.existsSync(gatewayRoot)) {
    const gatewayNames = readGatewayPackageNames(gatewayRoot);
    for (const sdk of inputs.config.sdks) {
      if (!(sdk.id in gatewayNames)) continue;
      const gatewayName = gatewayNames[sdk.id];
      if (gatewayName === null) warnings.push(`${sdk.label}: the gateway's manifest for ${sdk.packageName} could not be read, so its name was not compared.`);
      else if (gatewayName !== sdk.packageName) problems.push(`${sdk.label}: the gateway builds the package "${gatewayName}", the docs say "${sdk.packageName}" (scripts/sdk-docs.config.json).`);
    }
  } else {
    notices.push('The gateway is not checked out: the package names were not compared with its manifests.');
  }

  // 5. The registries have nothing the docs do not show
  if (live) {
    if (!io) throw new Error('A live check needs a network (`io`).');
    const liveSnapshot = await fetchRegistrySnapshot(inputs.config, io);
    for (const sdk of inputs.config.sdks) {
      const shown = inputs.registry.sdks[sdk.id];
      const current = liveSnapshot.sdks[sdk.id];
      if (!shown) {
        problems.push(`${sdk.label}: openapi/sdk-registry.json has no entry: run npm run sync-sdk-docs.`);
      } else if (JSON.stringify(shown) !== JSON.stringify(current)) {
        const detail = shown.latest !== current.latest ? `${sdk.registry} has ${current.latest}, the docs show ${shown.latest}` : `what ${sdk.registry} says about ${sdk.packageName} has changed`;
        problems.push(`${sdk.label}: ${detail}: run npm run sync-sdk-docs.`);
      }
      if (sdk.requirement && sdk.requirementVerifiedWith && current.latest !== sdk.requirementVerifiedWith) {
        warnings.push(`${sdk.label}: "${sdk.requirement}" was checked with ${sdk.requirementVerifiedWith}, and ${current.latest} is out. Check it again, or drop "requirement" from scripts/sdk-docs.config.json if the package declares it now.`);
      }
    }
    for (const tool of inputs.config.toolPackages) {
      const shown = inputs.registry.toolPackages[tool.packageName];
      const current = liveSnapshot.toolPackages[tool.packageName];
      if (!shown || JSON.stringify(shown) !== JSON.stringify(current)) {
        problems.push(`${tool.packageName}: npm has ${current.latest}, the docs show ${shown ? shown.latest : 'nothing'}: run npm run sync-sdk-docs.`);
      }
    }
  }

  return { problems, warnings, notices };
}

module.exports = { findSdkDocsDrift, findSnippetImports, listMdxFiles, readGatewayPackageNames };
