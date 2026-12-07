'use strict';

/**
 * Type-checks the TypeScript samples against the SDK they call.
 *
 * Every TypeScript sample is written to a file of its own in a scratch project that has the SDK installed, and `tsc` reads them all. A
 * sample the SDK would refuse (a property it does not have, a date given as text, a value its enum does not list) is a type error, with the
 * name of the endpoint it is for. This is what keeps the samples honest between releases of the SDK.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { applyOverlay } = require('../openApiOverlay');
const { listSpecOperations } = require('../navigationCoverage');

/** The compiler and the Node types the scratch project installs next to the SDK. */
const TYPESCRIPT_PACKAGES = ['typescript@5', '@types/node@22'];
/** The SDK, when nothing else is asked for: what `npm install @widgetic/api-sdk-ts` gives today. */
const DEFAULT_SDK_PACKAGE = '@widgetic/api-sdk-ts@latest';
/** The file of the scratch project that says which SDK is installed in it (`<spec> => <version>`, see `fingerprintSdkPackage`). */
const INSTALL_MARKER_FILE = '.installed-sdk-package';
/** How long the registry has to say which version a spec such as `@widgetic/api-sdk-ts@latest` means today. */
const REGISTRY_LOOKUP_TIMEOUT_MS = 30000;

const TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    module: 'NodeNext',
    moduleResolution: 'NodeNext',
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: ['node'],
  },
  include: ['samples/*.ts'],
};

/**
 * The TypeScript samples of the description once the overlays are applied: `{ operationId, source }` for each endpoint that has one.
 *
 * @param {object} spec the parsed OpenAPI description
 * @param {object} overlay the code samples overlay
 * @returns {{ samples: Array<{ operationId: string, source: string }>, problems: string[] }}
 */
function collectTypeScriptSamples(spec, overlay) {
  const { result: appliedSpec, problems } = applyOverlay(spec, overlay);
  const samples = [];
  if (problems.length > 0) return { samples, problems };

  for (const operation of listSpecOperations(spec).filter((candidate) => !candidate.isExcluded)) {
    const operationNode = appliedSpec.paths[operation.path][operation.method.toLowerCase()];
    const typeScriptSample = (operationNode['x-codeSamples'] || []).find((sample) => sample.label === 'TypeScript');
    if (typeScriptSample) samples.push({ operationId: operation.operationId, source: typeScriptSample.source });
  }
  return { samples, problems };
}

/**
 * The errors `tsc` printed, grouped by the endpoint whose sample has them: lines like
 * `samples/createWidget.ts(7,3): error TS2322: Type 'string' is not assignable to type 'number'.`
 *
 * A sample can have a window: the part of its text that is its own, when it carries code of another sample in front of it (a page that
 * shows an example in steps). An error above the window belongs to the other sample, which reports it, and the line numbers of the
 * errors inside it are given from the first line of the window.
 *
 * @param {string} compilerOutput what `tsc` wrote
 * @param {Map<string, { firstLine: number, lineShift: number }>} [windowsByOperation] operationId to the window of its own lines
 * @returns {Map<string, string[]>} operationId to its error messages
 */
function groupCompilerErrors(compilerOutput, windowsByOperation = new Map()) {
  const errorsByOperation = new Map();
  let currentOperation = null;
  for (const line of compilerOutput.split('\n')) {
    const errorMatch = line.match(/^samples\/([^(]+)\.ts\((\d+),(\d+)\): error (TS\d+): (.*)$/);
    if (errorMatch) {
      const window = windowsByOperation.get(errorMatch[1]);
      const lineNumber = Number(errorMatch[2]);
      if (window && lineNumber < window.firstLine) {
        // Not this sample's own code: the sample it was copied from reports it
        currentOperation = null;
        continue;
      }
      currentOperation = errorMatch[1];
      const messages = errorsByOperation.get(currentOperation) || [];
      messages.push(`line ${window ? lineNumber - window.lineShift : lineNumber}: ${errorMatch[4]} ${errorMatch[5]}`);
      errorsByOperation.set(currentOperation, messages);
    } else if (/^\s+\S/.test(line) && currentOperation) {
      // The lines of an error that go on, indented
      const messages = errorsByOperation.get(currentOperation);
      messages[messages.length - 1] += ` ${line.trim()}`;
    }
  }
  return errorsByOperation;
}

/**
 * An error that says the SDK has no such call: what a sample for a call that is not published yet gets. The package can lack
 * - a method or a field (`Property 'x' does not exist on type`),
 * - a whole group of calls, a class such as `ABTestingApi` that a new release adds (`Module '"@widgetic/api-sdk-ts"' has no exported member 'XApi'`),
 * - a parameter of a call that exists (`Object literal may only specify known properties, but 'x' does not exist in type 'YRequest'`: the compiler words it
 *   with "but" and a suggestion when a name is close to it, and with "and" when none is).
 * Anything else, such as a wrong type or an unknown name, is a real problem of the sample.
 */
const MISSING_CALL_ERROR = new RegExp(
  [
    "^line \\d+: TS(?:2339|2551) Property '[^']+' does not exist on type",
    "^line \\d+: TS2305 Module '\"@widgetic/api-sdk-ts\"' has no exported member '[A-Za-z0-9]+Api'",
    "^line \\d+: TS(?:2353|2561) Object literal may only specify known properties, (?:but|and) '[^']+' does not exist in type '[A-Za-z0-9]+Request'",
  ].join('|'),
);

/**
 * Judges the errors of a check against the package that is published. The SDK built from the gateway can be ahead of the package on npm: a
 * call it has and the package has not yet gives a type error that only a release removes. The configuration lists those operations with the
 * reason (`notPublishedYet`), so that the check is green for what is known and red for anything else.
 *
 * An entry names an operation of the API reference (its sample is named after it) or a page of the docs (the path of its file, such as
 * `docs/partners/managed-users.mdx`): a page shows a call or a field that the package on npm lacks, in a snippet whose number on the page
 * moves whenever the page is edited, so the entry names the page and `excuseKeyOf` says which entry a sample belongs to.
 *
 * - An error in a sample that is not listed is a problem (`unexpected`), and so is an error of another kind in a sample that is listed:
 *   the entry excuses a missing call or field, not a wrong value.
 * - A listed entry whose samples have no error is a problem (`stale`): the package has the call now, and the entry has to go. So is one
 *   that is no sample of the API reference and no page with a checked snippet any more.
 * - A listed entry whose sample fails because the call is missing is `expected`: the reader of the check is told, not stopped.
 *
 * @param {{ errorsByOperation: Map<string, string[]>, notPublishedYet: Record<string, string>, sampleNames: string[], excuseKeyOf?: (sampleName: string) => string }} input
 *   `excuseKeyOf` gives the entry of `notPublishedYet` that a sample belongs to: the sample's own name unless the caller says otherwise
 * @returns {{ unexpected: Map<string, string[]>, expected: string[], stale: Array<{ operationId: string, why: string }> }}
 *   `unexpected` is by sample name; `expected` and `stale` are by entry (`operationId` is the operation or the page path of the entry)
 */
function judgeErrorsAgainstPublishedPackage({ errorsByOperation, notPublishedYet, sampleNames, excuseKeyOf = (sampleName) => sampleName }) {
  const unexpected = new Map();
  const expected = new Set();
  const entriesWithErrors = new Set();
  for (const [sampleName, messages] of errorsByOperation) {
    const entry = excuseKeyOf(sampleName);
    if (!Object.prototype.hasOwnProperty.call(notPublishedYet, entry)) {
      unexpected.set(sampleName, messages);
      continue;
    }
    entriesWithErrors.add(entry);
    const otherMessages = messages.filter((message) => !MISSING_CALL_ERROR.test(message));
    if (otherMessages.length > 0) unexpected.set(sampleName, otherMessages);
    else expected.add(entry);
  }

  const sampleEntries = new Set(sampleNames.map(excuseKeyOf));
  const stale = [];
  for (const entry of Object.keys(notPublishedYet)) {
    if (!sampleEntries.has(entry)) stale.push({ operationId: entry, why: 'has no TypeScript sample in the API reference or on a page any more' });
    else if (!entriesWithErrors.has(entry)) stale.push({ operationId: entry, why: 'type-checks against the published package now' });
  }
  return { unexpected, expected: [...expected], stale };
}

/**
 * The version that an npm spec such as `@widgetic/api-sdk-ts@latest` means in the registry today, or null when the registry cannot be asked
 * (no network, the lookup timed out, or the answer is not a version). A range answers with the highest version it matches.
 *
 * @param {string} sdkPackage an npm spec
 * @param {{ runCommand?: typeof spawnSync, cwd?: string }} [options] `runCommand` is how a command is run (a test gives its own); `cwd`
 *   is where npm runs, the scratch project, so that it reads the same configuration as the install that follows
 * @returns {string | null}
 */
function resolveRegistryVersion(sdkPackage, { runCommand = spawnSync, cwd } = {}) {
  const lookup = runCommand('npm', ['view', sdkPackage, 'version', '--json'], { cwd, encoding: 'utf8', timeout: REGISTRY_LOOKUP_TIMEOUT_MS });
  if (lookup.status !== 0 || !lookup.stdout) return null;
  try {
    const answer = JSON.parse(lookup.stdout);
    const versions = Array.isArray(answer) ? answer : [answer];
    const newestVersion = versions[versions.length - 1];
    return typeof newestVersion === 'string' && newestVersion !== '' ? newestVersion : null;
  } catch (parseError) {
    return null;
  }
}

/** Whether the SDK is given as a package file built with `npm pack` (the check makes the path of a file absolute before it gets here). */
function isPackageFile(sdkPackage) {
  return path.isAbsolute(sdkPackage) && fs.existsSync(sdkPackage) && fs.statSync(sdkPackage).isFile();
}

/**
 * What the marker file of the scratch project has to say for the SDK that is asked for, so that "the SDK that is there" can be told from
 * "the SDK that is asked for today": the spec and what it means now.
 *
 * - A spec of the registry (`@widgetic/api-sdk-ts@latest`, a tag, a range) is `<spec> => <version>`, the version the registry gives it
 *   today (`@widgetic/api-sdk-ts@latest => 3.2.1`). The spec alone cannot tell: `latest` moves with every release, and a scratch project
 *   made when it meant 3.1.1 went on checking against 3.1.1 and failed 49 of 249 samples that 3.2.1 compiles (7 Dec 2026).
 * - A package file (`--package ./api-sdk-ts-3.2.1.tgz`) is `<path> sha256:<hash of its content>`: a file that is built again keeps its
 *   name and its version, and its content is what the samples are checked against.
 * - null when the registry cannot be asked (no network, or a spec that is no name of the registry, such as a git address): the caller keeps
 *   the SDK that was installed for this spec and says so.
 *
 * @param {string} sdkPackage an npm spec or the path of a package file
 * @param {{ runCommand?: typeof spawnSync, cwd?: string }} [options] see `resolveRegistryVersion`
 * @returns {string | null}
 */
function fingerprintSdkPackage(sdkPackage, options = {}) {
  if (isPackageFile(sdkPackage)) {
    return `${sdkPackage} sha256:${crypto.createHash('sha256').update(fs.readFileSync(sdkPackage)).digest('hex')}`;
  }
  const registryVersion = resolveRegistryVersion(sdkPackage, options);
  return registryVersion === null ? null : `${sdkPackage} => ${registryVersion}`;
}

/**
 * Whether the scratch project has to install the SDK (and the compiler) again, and what to tell the reader about it.
 *
 * - Nothing is installed yet: install.
 * - The marker is what the SDK asked for means today: keep it. Any other marker (another version, another package file, or the bare spec
 *   an older run wrote before the version was part of it): install, so the check never judges the samples against an SDK that is not the
 *   one it names.
 * - The registry cannot be asked: the SDK that was installed for this spec stays and the run says so; the check works with no network once
 *   it has been installed. When none was installed for this spec, install, which fails with the npm error when there is no network.
 *
 * @param {{ installedMarker: string | null, fingerprint: string | null, sdkPackage: string, isInstalled: boolean }} input
 *   `installedMarker` is what the marker file says (null: there is none), `fingerprint` what `fingerprintSdkPackage` says now (null: the
 *   registry could not be asked) and `isInstalled` whether the compiler and the SDK are both in the scratch project
 * @returns {{ install: boolean, reason?: string, notice?: string }}
 */
function decideSdkInstall({ installedMarker, fingerprint, sdkPackage, isInstalled }) {
  if (!isInstalled) return { install: true, reason: 'the compiler or the SDK is not in the scratch project yet' };
  if (fingerprint === null) {
    const wasInstalledForThisSpec = installedMarker !== null && (installedMarker === sdkPackage || installedMarker.startsWith(`${sdkPackage} => `));
    if (wasInstalledForThisSpec) return { install: false, notice: `Could not ask the registry which version ${sdkPackage} is now: checking against the SDK that is installed` };
    return { install: true, reason: `no SDK was installed for ${sdkPackage}` };
  }
  if (installedMarker === fingerprint) return { install: false };
  return {
    install: true,
    reason: installedMarker === null ? 'no SDK was installed by a check before' : `the scratch project has "${installedMarker}", the check asks for "${fingerprint}"`,
  };
}

/**
 * What the marker file says once npm has installed the SDK: the fingerprint, with the version npm actually installed for a spec of the
 * registry (the registry may have moved since the lookup, and the next run then installs again).
 *
 * @param {{ sdkPackage: string, fingerprint: string | null, installedVersion: string }} input
 * @returns {string}
 */
function markerOfInstalledSdk({ sdkPackage, fingerprint, installedVersion }) {
  if (fingerprint === null) return sdkPackage;
  if (isPackageFile(sdkPackage)) return fingerprint;
  return `${sdkPackage} => ${installedVersion}`;
}

/** The version of the SDK that is in the scratch project, or 'unknown' when it is not there. */
function readInstalledSdkVersion(sdkPackageJsonPath) {
  return fs.existsSync(sdkPackageJsonPath) ? JSON.parse(fs.readFileSync(sdkPackageJsonPath, 'utf8')).version : 'unknown';
}

/**
 * Type-checks the samples. Installs the compiler and the SDK in the scratch folder when they are not there yet, and again when the SDK that
 * is there is not the one asked for today (`@latest` moves with every release): that needs the network, and so does the lookup of the
 * version (`npm view`). With no network the SDK that is installed is used, and the run says so.
 *
 * @param {{ samples: Array<{ operationId: string, source: string, reportedWindow?: { firstLine: number, lineShift: number } }>, workDirectory: string, sdkPackage?: string, log?: (message: string) => void, runCommand?: typeof spawnSync }} input
 *   `runCommand` is how `npm` and `tsc` are run: a test gives its own
 * @returns {{ errorsByOperation: Map<string, string[]>, sdkVersion: string, checkedCount: number }}
 */
function typeCheckSamples({ samples, workDirectory, sdkPackage = DEFAULT_SDK_PACKAGE, log = () => {}, runCommand = spawnSync }) {
  fs.mkdirSync(path.join(workDirectory, 'samples'), { recursive: true });
  fs.writeFileSync(path.join(workDirectory, 'package.json'), JSON.stringify({ name: 'widgetic-code-samples-check', private: true, type: 'module' }, null, 2));
  fs.writeFileSync(path.join(workDirectory, 'tsconfig.json'), JSON.stringify(TSCONFIG, null, 2));

  // Install again when the SDK that is there is not the one asked for today. The marker names what npm installed (`<spec> => <version>`),
  // not only what was asked for: `latest` moves with every release, so the spec alone cannot say (see `fingerprintSdkPackage`)
  const sdkPackageJsonPath = path.join(workDirectory, 'node_modules/@widgetic/api-sdk-ts/package.json');
  const installMarkerPath = path.join(workDirectory, INSTALL_MARKER_FILE);
  const installedMarker = fs.existsSync(installMarkerPath) ? fs.readFileSync(installMarkerPath, 'utf8').trim() : null;
  const fingerprint = fingerprintSdkPackage(sdkPackage, { runCommand, cwd: workDirectory });
  const installDecision = decideSdkInstall({
    installedMarker,
    fingerprint,
    sdkPackage,
    isInstalled: fs.existsSync(path.join(workDirectory, 'node_modules/.bin/tsc')) && fs.existsSync(sdkPackageJsonPath),
  });
  if (installDecision.notice) log(`${installDecision.notice} (${readInstalledSdkVersion(sdkPackageJsonPath)})`);
  if (installDecision.install) {
    log(`Installing ${[...TYPESCRIPT_PACKAGES, sdkPackage].join(', ')} in ${workDirectory} (${installDecision.reason}) ...`);
    const installation = runCommand('npm', ['install', '--no-audit', '--no-fund', '--silent', ...TYPESCRIPT_PACKAGES, sdkPackage], { cwd: workDirectory, encoding: 'utf8' });
    if (installation.status !== 0) throw new Error(`npm install failed:\n${installation.stderr || installation.stdout}`);
    fs.writeFileSync(installMarkerPath, markerOfInstalledSdk({ sdkPackage, fingerprint, installedVersion: readInstalledSdkVersion(sdkPackageJsonPath) }));
  }

  // The samples of the last run go, so a removed endpoint leaves no file behind
  for (const fileName of fs.readdirSync(path.join(workDirectory, 'samples'))) fs.rmSync(path.join(workDirectory, 'samples', fileName));
  for (const sample of samples) fs.writeFileSync(path.join(workDirectory, 'samples', `${sample.operationId}.ts`), `${sample.source}\n`);

  const compilation = runCommand(path.join(workDirectory, 'node_modules/.bin/tsc'), ['-p', '.'], { cwd: workDirectory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const windowsByOperation = new Map(samples.filter((sample) => sample.reportedWindow).map((sample) => [sample.operationId, sample.reportedWindow]));
  const errorsByOperation = groupCompilerErrors(`${compilation.stdout || ''}${compilation.stderr || ''}`, windowsByOperation);
  if (compilation.status !== 0 && errorsByOperation.size === 0) throw new Error(`tsc failed without a sample error:\n${compilation.stdout}${compilation.stderr}`);

  return { errorsByOperation, sdkVersion: readInstalledSdkVersion(sdkPackageJsonPath), checkedCount: samples.length };
}

module.exports = {
  DEFAULT_SDK_PACKAGE,
  INSTALL_MARKER_FILE,
  MISSING_CALL_ERROR,
  TSCONFIG,
  TYPESCRIPT_PACKAGES,
  collectTypeScriptSamples,
  decideSdkInstall,
  fingerprintSdkPackage,
  groupCompilerErrors,
  judgeErrorsAgainstPublishedPackage,
  resolveRegistryVersion,
  typeCheckSamples,
};
