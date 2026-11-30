'use strict';

/**
 * What the package registries say about the Widgetic SDKs: the newest release, the npm tags and what the package declares it needs to
 * run. The SDK pages show this (snippets/sdk-versions.mdx), so the numbers on them cannot go stale: `npm run sync-sdk-docs` reads
 * them here, writes openapi/sdk-registry.json, and `npm run check-sdk-docs-drift -- --live` fails when a registry has moved on.
 *
 * Every registry has its own answer, so each has a small pure parser (tested on the real shapes) and a fetcher that only builds the
 * address and hands the answer to it. The network goes through `io` (`getJson`, `getText`), so the tests never touch it.
 */

const { highestPlainVersion, stripVersionPrefix } = require('./versions');

/** The Maven Central repository folder of a `group:artifact` name, e.g. `com/widgetic/api-sdk-java`. */
function mavenFolder(packageName) {
  const [groupId, artifactId] = packageName.split(':');
  return `${groupId.split('.').join('/')}/${artifactId}`;
}

// --- Describing what a package declares -----------------------------------------------------------------------------------

/** `>=26.12.1` becomes "Node.js 26.12.1 or later"; a range that is anything else is shown as written ("Node.js ^20 || ^22"). */
function describeLowerBound(productName, range) {
  const lowerBound = /^>=\s*(\d+(?:\.\d+)*)$/.exec(String(range).trim());
  return lowerBound ? `${productName} ${lowerBound[1]} or later` : `${productName} ${String(range).trim()}`;
}

/**
 * The target framework of a NuGet package as a person writes it: `net8.0` is ".NET 8 or later" (a newer runtime runs it),
 * `netstandard2.0` is ".NET Standard 2.0".
 */
function describeTargetFramework(targetFramework) {
  const modern = /^net(\d+)\.\d+$/.exec(targetFramework);
  if (modern) return `.NET ${modern[1]} or later`;
  const standard = /^netstandard(\d+\.\d+)$/.exec(targetFramework);
  if (standard) return `.NET Standard ${standard[1]}`;
  const framework = /^net(\d)(\d)(\d)?$/.exec(targetFramework);
  if (framework) return `.NET Framework ${framework[1]}.${framework[2]}${framework[3] ? `.${framework[3]}` : ''}`;
  return targetFramework;
}

/** What a POM compiles for is the oldest Java that runs it, and Java's old numbering ("1.8") is "Java 8 or later". */
function describeJavaVersion(javaVersion) {
  const legacy = /^1\.(\d+)$/.exec(javaVersion);
  return `Java ${legacy ? legacy[1] : javaVersion} or later`;
}

// --- Parsers: one registry answer in, `{ latest, tags, declaredRequirement }` out ------------------------------------------

/**
 * @param {object} packument what `registry.npmjs.org/<package>` answers (the full or the abbreviated form)
 * @returns {{ latest: string|null, tags: Object<string,string>, declaredRequirement: string|null }}
 */
function parseNpmPackument(packument) {
  // Sorted, so the snapshot does not change when npm lists the same tags in another order
  const tags = Object.fromEntries(Object.entries(packument['dist-tags'] || {}).sort(([firstTag], [secondTag]) => firstTag.localeCompare(secondTag)));
  const latest = tags.latest || null;
  const latestManifest = latest ? (packument.versions || {})[latest] : null;
  const nodeRange = latestManifest && latestManifest.engines && latestManifest.engines.node;
  return { latest, tags, declaredRequirement: nodeRange ? describeLowerBound('Node.js', nodeRange) : null };
}

/** @param {object} projectJson what `pypi.org/pypi/<package>/json` answers */
function parsePypiProject(projectJson) {
  const info = projectJson.info || {};
  const releases = Object.keys(projectJson.releases || {});
  // `info.version` is what pip installs; the highest plain release is the fallback for a project that yanked it.
  const latest = info.version || highestPlainVersion(releases);
  return { latest: latest || null, tags: {}, declaredRequirement: info.requires_python ? describeLowerBound('Python', info.requires_python) : null };
}

/**
 * @param {Array<{number: string, prerelease: boolean, ruby_version: string|null}>} versionsJson what
 *   `rubygems.org/api/v1/versions/<gem>.json` answers (the `gems/<gem>.json` answer does not carry the Ruby version)
 */
function parseRubyGemVersions(versionsJson) {
  const releases = versionsJson.filter((release) => !release.prerelease);
  const latest = highestPlainVersion(releases.map((release) => release.number));
  const latestRelease = releases.find((release) => release.number === latest);
  const rubyRange = latestRelease && latestRelease.ruby_version;
  return { latest, tags: {}, declaredRequirement: rubyRange ? describeLowerBound('Ruby', rubyRange) : null };
}

/** @param {object} indexJson what `api.nuget.org/v3-flatcontainer/<id>/index.json` answers: `{ versions: [...] }` */
function parseNugetIndex(indexJson) {
  return { latest: highestPlainVersion(indexJson.versions), tags: {}, declaredRequirement: null };
}

/** The target framework named in the first dependency group of a `.nuspec`, as a person writes it. */
function parseNuspecTargetFramework(nuspecText) {
  const group = /<group\s+targetFramework="([^"]+)"/.exec(nuspecText);
  return group ? describeTargetFramework(group[1]) : null;
}

/** @param {string} metadataXml a `maven-metadata.xml` */
function parseMavenMetadata(metadataXml) {
  const versions = [...metadataXml.matchAll(/<version>([^<]+)<\/version>/g)].map((match) => match[1]);
  return { latest: highestPlainVersion(versions), tags: {}, declaredRequirement: null };
}

/** The Java release a POM compiles for: its `java.version` property. */
function parsePomJavaVersion(pomText) {
  const property = /<java\.version>([^<]+)<\/java\.version>/.exec(pomText);
  return property ? describeJavaVersion(property[1].trim()) : null;
}

/**
 * Packagist sends its releases "minified" (composer/2.0): a release only lists the fields that differ from the one before it, and
 * `"__unset"` removes a field. Reading `require` of an older release without undoing that finds nothing.
 */
function expandMinifiedPackagistReleases(minifiedReleases) {
  const expandedReleases = [];
  let previousRelease = {};
  for (const minifiedRelease of minifiedReleases) {
    const expandedRelease = { ...previousRelease };
    for (const [field, value] of Object.entries(minifiedRelease)) {
      if (value === '__unset') delete expandedRelease[field];
      else expandedRelease[field] = value;
    }
    expandedReleases.push(expandedRelease);
    previousRelease = expandedRelease;
  }
  return expandedReleases;
}

/** @param {object} packagistJson what `repo.packagist.org/p2/<vendor>/<package>.json` answers */
function parsePackagistPackage(packagistJson, packageName) {
  const minifiedReleases = (packagistJson.packages && packagistJson.packages[packageName]) || [];
  const releases = packagistJson.minified === 'composer/2.0' ? expandMinifiedPackagistReleases(minifiedReleases) : minifiedReleases;
  const latest = highestPlainVersion(releases.map((release) => release.version));
  const latestRelease = releases.find((release) => latest && stripVersionPrefix(release.version) === latest);
  const phpConstraint = latestRelease && latestRelease.require && latestRelease.require.php;
  // Composer writes "or" as `||`, which would also cut a table cell in two: the words say the same.
  return { latest, tags: {}, declaredRequirement: phpConstraint ? `PHP ${phpConstraint.replace(/\s*\|\|?\s*/g, ' or ')}` : null };
}

/** @param {string} listText what the Go module proxy answers at `<module>/@v/list`: one version per line */
function parseGoVersionList(listText) {
  return { latest: highestPlainVersion(listText.split('\n').map((line) => line.trim()).filter(Boolean)), tags: {}, declaredRequirement: null };
}

/** The Go release a module asks for: the `go` line of its `go.mod`. */
function parseGoModGoVersion(goModText) {
  const directive = /^go\s+(\d+(?:\.\d+)+)\s*$/m.exec(goModText);
  return directive ? describeLowerBound('Go', `>=${directive[1]}`) : null;
}

/** @param {Array<{name: string}>} tags what `api.github.com/repos/<owner>/<repo>/tags` answers */
function parseGitHubTags(tags) {
  return { latest: highestPlainVersion(tags.map((tag) => tag.name)), tags: {}, declaredRequirement: null };
}

// --- Fetchers ---------------------------------------------------------------------------------------------------------------

const NPM_ABBREVIATED_METADATA = { accept: 'application/vnd.npm.install-v1+json' };

async function fetchNpmPackage(packageName, io) {
  const address = `https://registry.npmjs.org/${packageName.replace('/', '%2F')}`;
  return parseNpmPackument(await io.getJson(address, { headers: NPM_ABBREVIATED_METADATA }));
}

async function fetchPypiPackage(packageName, io) {
  return parsePypiProject(await io.getJson(`https://pypi.org/pypi/${packageName}/json`));
}

async function fetchRubyGem(packageName, io) {
  return parseRubyGemVersions(await io.getJson(`https://rubygems.org/api/v1/versions/${packageName}.json`));
}

async function fetchNugetPackage(packageName, io) {
  const lowerCaseId = packageName.toLowerCase();
  const parsed = parseNugetIndex(await io.getJson(`https://api.nuget.org/v3-flatcontainer/${lowerCaseId}/index.json`));
  if (!parsed.latest) return parsed;
  const nuspecText = await io.getText(`https://api.nuget.org/v3-flatcontainer/${lowerCaseId}/${parsed.latest}/${lowerCaseId}.nuspec`);
  return { ...parsed, declaredRequirement: parseNuspecTargetFramework(nuspecText) };
}

async function fetchMavenPackage(packageName, io) {
  const folder = mavenFolder(packageName);
  const artifactId = packageName.split(':')[1];
  const parsed = parseMavenMetadata(await io.getText(`https://repo1.maven.org/maven2/${folder}/maven-metadata.xml`));
  if (!parsed.latest) return parsed;
  const pomText = await io.getText(`https://repo1.maven.org/maven2/${folder}/${parsed.latest}/${artifactId}-${parsed.latest}.pom`);
  return { ...parsed, declaredRequirement: parsePomJavaVersion(pomText) };
}

async function fetchPackagistPackage(packageName, io) {
  return parsePackagistPackage(await io.getJson(`https://repo.packagist.org/p2/${packageName}.json`), packageName);
}

async function fetchGoModule(packageName, io) {
  const parsed = parseGoVersionList(await io.getText(`https://proxy.golang.org/${packageName}/@v/list`));
  if (!parsed.latest) return parsed;
  const goModText = await io.getText(`https://proxy.golang.org/${packageName}/@v/v${parsed.latest}.mod`);
  return { ...parsed, declaredRequirement: parseGoModGoVersion(goModText) };
}

async function fetchGitHubRepository(packageName, io) {
  return parseGitHubTags(await io.getJson(`https://api.github.com/repos/${packageName}/tags?per_page=100`));
}

/** Which fetcher answers for a registry, by the name the config gives it. */
const REGISTRY_FETCHERS = {
  npm: fetchNpmPackage,
  PyPI: fetchPypiPackage,
  RubyGems: fetchRubyGem,
  NuGet: fetchNugetPackage,
  'Maven Central': fetchMavenPackage,
  Packagist: fetchPackagistPackage,
  'Go modules': fetchGoModule,
  GitHub: fetchGitHubRepository,
};

/**
 * Reads every SDK and tool package of the config from its registry.
 *
 * It stops at the first failure with the package named, and returns nothing partial: a snapshot with one registry missing would put
 * a hole in the table the pages show.
 *
 * @param {{ sdks: Array<{id: string, registry: string, packageName: string}>, toolPackages: Array<{packageName: string}> }} config
 * @param {{ getJson: Function, getText: Function }} io
 * @returns {Promise<{ sdks: Object, toolPackages: Object }>} the snapshot kept in openapi/sdk-registry.json
 */
async function fetchRegistrySnapshot(config, io) {
  const sdks = {};
  for (const sdk of config.sdks) {
    const fetcher = REGISTRY_FETCHERS[sdk.registry];
    if (!fetcher) throw new Error(`The ${sdk.label || sdk.id} SDK names a registry (${sdk.registry}) that scripts/lib/sdkDocs/registries.js does not know.`);
    try {
      const answer = await fetcher(sdk.packageName, io);
      if (!answer.latest) throw new Error(`${sdk.registry} lists no plain release of ${sdk.packageName}.`);
      sdks[sdk.id] = { packageName: sdk.packageName, registry: sdk.registry, latest: answer.latest, tags: answer.tags, declaredRequirement: answer.declaredRequirement };
    } catch (error) {
      throw new Error(`Could not read ${sdk.packageName} from ${sdk.registry}: ${error.message}`);
    }
  }

  const toolPackages = {};
  for (const tool of config.toolPackages) {
    try {
      const answer = await fetchNpmPackage(tool.packageName, io);
      if (!answer.latest) throw new Error(`npm lists no latest release of ${tool.packageName}.`);
      toolPackages[tool.packageName] = { latest: answer.latest, declaredRequirement: answer.declaredRequirement };
    } catch (error) {
      throw new Error(`Could not read ${tool.packageName} from npm: ${error.message}`);
    }
  }
  return { sdks, toolPackages };
}

/** The network, for real: `fetch` with a name, a timeout and a clear error when a registry does not answer. */
function createNetworkIo({ fetchImplementation = globalThis.fetch, timeoutMilliseconds = 30_000, githubToken = process.env.GITHUB_TOKEN } = {}) {
  async function request(address, { headers = {} } = {}) {
    const requestHeaders = { 'user-agent': 'widgetic-docs-sync (https://docs.widgetic.com)', ...headers };
    if (githubToken && address.startsWith('https://api.github.com/')) requestHeaders.authorization = `Bearer ${githubToken}`;
    const response = await fetchImplementation(address, { headers: requestHeaders, signal: AbortSignal.timeout(timeoutMilliseconds) });
    if (!response.ok) throw new Error(`${address} answered ${response.status}`);
    return response;
  }
  return {
    getJson: async (address, options) => (await request(address, options)).json(),
    getText: async (address, options) => (await request(address, options)).text(),
  };
}

module.exports = {
  REGISTRY_FETCHERS,
  createNetworkIo,
  describeJavaVersion,
  describeLowerBound,
  describeTargetFramework,
  expandMinifiedPackagistReleases,
  fetchRegistrySnapshot,
  mavenFolder,
  parseGitHubTags,
  parseGoModGoVersion,
  parseGoVersionList,
  parseMavenMetadata,
  parseNpmPackument,
  parseNugetIndex,
  parseNuspecTargetFramework,
  parsePackagistPackage,
  parsePomJavaVersion,
  parsePypiProject,
  parseRubyGemVersions,
};
