'use strict';

/**
 * Tests for which SDK the scratch project of `check-code-samples` holds, and when it installs another one.
 *
 * The folder `node_modules/.cache/code-samples-check` is kept between runs, and its marker used to be the spec that was asked for
 * (`@widgetic/api-sdk-ts@latest`), the same word for every release. A folder made while `latest` was 3.1.1 went on checking the samples
 * against 3.1.1 after 3.2.1 was published, and 49 of 249 samples that 3.2.1 compiles failed (7 Dec 2026). The marker now says what npm
 * installed (`@widgetic/api-sdk-ts@latest => 3.2.1`), every run asks the registry what `latest` means, and the SDK is installed again when
 * it is another one. These tests never touch the network or the compiler: `npm` and `tsc` are stand-ins that record what they were asked.
 *
 * Run with: node --test scripts/__tests__/codeSamplesSdkInstall.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  DEFAULT_SDK_PACKAGE,
  INSTALL_MARKER_FILE,
  decideSdkInstall,
  fingerprintSdkPackage,
  resolveRegistryVersion,
  typeCheckSamples,
} = require('../lib/codeSamples/typeCheck');

/** Puts the compiler and an SDK of the given version into a scratch project, as `npm install` leaves them. */
function writeInstalledSdk(workDirectory, version) {
  const sdkDirectory = path.join(workDirectory, 'node_modules/@widgetic/api-sdk-ts');
  fs.mkdirSync(sdkDirectory, { recursive: true });
  fs.writeFileSync(path.join(sdkDirectory, 'package.json'), JSON.stringify({ name: '@widgetic/api-sdk-ts', version }));
  fs.mkdirSync(path.join(workDirectory, 'node_modules/.bin'), { recursive: true });
  fs.writeFileSync(path.join(workDirectory, 'node_modules/.bin/tsc'), '');
}

/** A scratch project in a temporary folder, with an SDK installed and a marker when the test says so. */
function makeScratchProject(t, { installedVersion, marker } = {}) {
  const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'code-samples-install-'));
  t.after(() => fs.rmSync(workDirectory, { recursive: true, force: true }));
  if (installedVersion) writeInstalledSdk(workDirectory, installedVersion);
  if (marker !== undefined) fs.writeFileSync(path.join(workDirectory, INSTALL_MARKER_FILE), marker);
  return workDirectory;
}

/**
 * A stand-in for `spawnSync`: `npm view` answers with the version the registry has (null: no network), `npm install` writes the SDK it
 * was asked for into the project (at `installedVersion`, which a test can make differ from the lookup), and `tsc` finds no error.
 */
function makeFakeCommands({ registryVersion, installedVersion = registryVersion, installFails = false }) {
  const calls = [];
  const run = (command, args, options = {}) => {
    calls.push({ command, args, cwd: options.cwd });
    if (command === 'npm' && args[0] === 'view') {
      if (registryVersion === null) return { status: 1, stdout: '', stderr: 'npm ERR! code ENOTFOUND' };
      return { status: 0, stdout: `${JSON.stringify(registryVersion)}\n`, stderr: '' };
    }
    if (command === 'npm' && args[0] === 'install') {
      if (installFails) return { status: 1, stdout: '', stderr: 'npm ERR! code ENOTFOUND' };
      writeInstalledSdk(options.cwd, installedVersion);
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command.endsWith(path.join('node_modules', '.bin', 'tsc'))) return { status: 0, stdout: '', stderr: '' };
    throw new Error(`unexpected command: ${command} ${args.join(' ')}`);
  };
  return {
    run,
    installs: () => calls.filter((call) => call.command === 'npm' && call.args[0] === 'install'),
    lookups: () => calls.filter((call) => call.command === 'npm' && call.args[0] === 'view'),
    compilations: () => calls.filter((call) => call.command.endsWith('tsc')),
  };
}

test('a folder made when latest was 3.1.1 installs 3.2.1 once latest has moved (the 49 of 249 samples that failed on 7 Dec 2026)', (t) => {
  // What the check wrote before the version was part of the marker: the spec, the same word for every release
  const workDirectory = makeScratchProject(t, { installedVersion: '3.1.1', marker: DEFAULT_SDK_PACKAGE });
  const commands = makeFakeCommands({ registryVersion: '3.2.1' });
  const logMessages = [];

  const result = typeCheckSamples({ samples: [], workDirectory, log: (message) => logMessages.push(message), runCommand: commands.run });

  assert.equal(commands.installs().length, 1);
  assert.ok(commands.installs()[0].args.includes(DEFAULT_SDK_PACKAGE), 'it asks npm for the spec, which npm resolves to the newest version');
  assert.equal(result.sdkVersion, '3.2.1');
  assert.equal(fs.readFileSync(path.join(workDirectory, INSTALL_MARKER_FILE), 'utf8'), `${DEFAULT_SDK_PACKAGE} => 3.2.1`);
  assert.match(logMessages.join('\n'), /the scratch project has "@widgetic\/api-sdk-ts@latest", the check asks for "@widgetic\/api-sdk-ts@latest => 3\.2\.1"/);
});

test('a folder that holds what latest means today installs nothing, and the compiler still runs', (t) => {
  const workDirectory = makeScratchProject(t, { installedVersion: '3.2.1', marker: `${DEFAULT_SDK_PACKAGE} => 3.2.1` });
  const commands = makeFakeCommands({ registryVersion: '3.2.1' });

  const result = typeCheckSamples({ samples: [], workDirectory, runCommand: commands.run });

  assert.equal(commands.installs().length, 0);
  assert.equal(commands.compilations().length, 1);
  assert.equal(result.sdkVersion, '3.2.1');
});

test('the registry is asked from inside the scratch project, so that it reads the configuration the install reads', (t) => {
  const workDirectory = makeScratchProject(t, { installedVersion: '3.2.1', marker: `${DEFAULT_SDK_PACKAGE} => 3.2.1` });
  const commands = makeFakeCommands({ registryVersion: '3.2.1' });

  typeCheckSamples({ samples: [], workDirectory, runCommand: commands.run });

  assert.equal(commands.lookups().length, 1);
  assert.deepEqual(commands.lookups()[0].args, ['view', DEFAULT_SDK_PACKAGE, 'version', '--json']);
  assert.equal(commands.lookups()[0].cwd, workDirectory);
});

test('with no network the SDK that is installed is used, and the run says so', (t) => {
  const workDirectory = makeScratchProject(t, { installedVersion: '3.2.1', marker: `${DEFAULT_SDK_PACKAGE} => 3.2.1` });
  const commands = makeFakeCommands({ registryVersion: null });
  const logMessages = [];

  const result = typeCheckSamples({ samples: [], workDirectory, log: (message) => logMessages.push(message), runCommand: commands.run });

  assert.equal(commands.installs().length, 0);
  assert.equal(result.sdkVersion, '3.2.1');
  assert.match(logMessages.join('\n'), /Could not ask the registry which version @widgetic\/api-sdk-ts@latest is now: checking against the SDK that is installed \(3\.2\.1\)/);
});

test('a folder an older run made (the marker is the bare spec) is used as it is with no network, and renewed as soon as the registry answers', (t) => {
  const workDirectory = makeScratchProject(t, { installedVersion: '3.1.1', marker: DEFAULT_SDK_PACKAGE });

  const offline = makeFakeCommands({ registryVersion: null });
  typeCheckSamples({ samples: [], workDirectory, runCommand: offline.run });
  assert.equal(offline.installs().length, 0);

  const online = makeFakeCommands({ registryVersion: '3.2.1' });
  const result = typeCheckSamples({ samples: [], workDirectory, runCommand: online.run });
  assert.equal(online.installs().length, 1);
  assert.equal(result.sdkVersion, '3.2.1');
});

test('the first run installs, and the marker names the version npm installed, not the one the lookup saw', (t) => {
  const workDirectory = makeScratchProject(t);
  // The registry moved between the lookup and the install
  const firstRun = makeFakeCommands({ registryVersion: '3.2.1', installedVersion: '3.2.2' });

  const result = typeCheckSamples({ samples: [], workDirectory, runCommand: firstRun.run });

  assert.equal(firstRun.installs().length, 1);
  assert.equal(result.sdkVersion, '3.2.2');
  assert.equal(fs.readFileSync(path.join(workDirectory, INSTALL_MARKER_FILE), 'utf8'), `${DEFAULT_SDK_PACKAGE} => 3.2.2`);

  // The next run finds what it is asked for, and installs nothing
  const secondRun = makeFakeCommands({ registryVersion: '3.2.2' });
  typeCheckSamples({ samples: [], workDirectory, runCommand: secondRun.run });
  assert.equal(secondRun.installs().length, 0);
});

test('a marker with no SDK behind it installs again: a half-deleted cache is not trusted', (t) => {
  const workDirectory = makeScratchProject(t, { marker: `${DEFAULT_SDK_PACKAGE} => 3.2.1` });
  const commands = makeFakeCommands({ registryVersion: '3.2.1' });

  typeCheckSamples({ samples: [], workDirectory, runCommand: commands.run });

  assert.equal(commands.installs().length, 1);
});

test('an install that fails stops the check with the error of npm', (t) => {
  const workDirectory = makeScratchProject(t);
  const commands = makeFakeCommands({ registryVersion: null, installFails: true });

  assert.throws(() => typeCheckSamples({ samples: [], workDirectory, runCommand: commands.run }), /npm install failed:\nnpm ERR! code ENOTFOUND/);
});

test('a package file built with npm pack is installed again when it is built again, never asked about to the registry', (t) => {
  const workDirectory = makeScratchProject(t);
  const packageFile = path.join(workDirectory, 'widgetic-api-sdk-ts-3.2.1.tgz');
  fs.writeFileSync(packageFile, 'the package as built the first time');

  const firstRun = makeFakeCommands({ registryVersion: null });
  typeCheckSamples({ samples: [], workDirectory, sdkPackage: packageFile, runCommand: firstRun.run });
  assert.equal(firstRun.installs().length, 1);
  assert.equal(firstRun.lookups().length, 0);
  assert.match(fs.readFileSync(path.join(workDirectory, INSTALL_MARKER_FILE), 'utf8'), /\.tgz sha256:[0-9a-f]{64}$/);

  const sameFile = makeFakeCommands({ registryVersion: null });
  typeCheckSamples({ samples: [], workDirectory, sdkPackage: packageFile, runCommand: sameFile.run });
  assert.equal(sameFile.installs().length, 0);

  // Same name, same version, other content: what the samples are checked against has changed
  fs.writeFileSync(packageFile, 'the package as built after a change in the gateway');
  const builtAgain = makeFakeCommands({ registryVersion: null });
  typeCheckSamples({ samples: [], workDirectory, sdkPackage: packageFile, runCommand: builtAgain.run });
  assert.equal(builtAgain.installs().length, 1);
});

test('resolveRegistryVersion gives the version npm view prints, the newest one for a range, and null for anything it cannot read', () => {
  const answering = (result) => () => result;
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@latest', { runCommand: answering({ status: 0, stdout: '"3.2.1"\n' }) }), '3.2.1');
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@^3', { runCommand: answering({ status: 0, stdout: '["3.1.0","3.2.0","3.2.1"]\n' }) }), '3.2.1');
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@latest', { runCommand: answering({ status: 1, stdout: '{"error":{"code":"E404"}}' }) }), null, 'a failed lookup');
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@latest', { runCommand: answering({ status: null, stdout: '' }) }), null, 'a lookup that timed out');
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@latest', { runCommand: answering({ status: 0, stdout: 'not json' }) }), null, 'an answer that is no JSON');
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@latest', { runCommand: answering({ status: 0, stdout: '""' }) }), null, 'an empty version');
  assert.equal(resolveRegistryVersion('@widgetic/api-sdk-ts@latest', { runCommand: answering({ status: 0, stdout: '{"name":"x"}' }) }), null, 'an answer that is no version');
});

test('fingerprintSdkPackage joins the spec to the version it means, and is null when the registry cannot be asked', () => {
  const registryHas = (version) => () => ({ status: 0, stdout: `${JSON.stringify(version)}\n` });
  assert.equal(fingerprintSdkPackage('@widgetic/api-sdk-ts@next', { runCommand: registryHas('3.3.0-next.1') }), '@widgetic/api-sdk-ts@next => 3.3.0-next.1');
  assert.equal(fingerprintSdkPackage('@widgetic/api-sdk-ts@latest', { runCommand: () => ({ status: 1, stdout: '' }) }), null);
});

test('decideSdkInstall installs when nothing is there or the SDK is another one, and keeps what is named', () => {
  const spec = DEFAULT_SDK_PACKAGE;
  const named = `${spec} => 3.2.1`;

  assert.deepEqual(decideSdkInstall({ installedMarker: named, fingerprint: named, sdkPackage: spec, isInstalled: true }), { install: false });
  assert.equal(decideSdkInstall({ installedMarker: named, fingerprint: named, sdkPackage: spec, isInstalled: false }).install, true, 'the marker says yes and the files are gone');
  assert.equal(decideSdkInstall({ installedMarker: `${spec} => 3.1.1`, fingerprint: named, sdkPackage: spec, isInstalled: true }).install, true, 'latest moved');
  assert.equal(decideSdkInstall({ installedMarker: spec, fingerprint: named, sdkPackage: spec, isInstalled: true }).install, true, 'a marker with no version');
  assert.equal(decideSdkInstall({ installedMarker: null, fingerprint: named, sdkPackage: spec, isInstalled: true }).install, true, 'no marker');
  assert.equal(decideSdkInstall({ installedMarker: '@widgetic/api-sdk-ts@next => 3.3.0-next.1', fingerprint: named, sdkPackage: spec, isInstalled: true }).install, true, 'another spec');

  const offlineKept = decideSdkInstall({ installedMarker: named, fingerprint: null, sdkPackage: spec, isInstalled: true });
  assert.equal(offlineKept.install, false);
  assert.match(offlineKept.notice, /Could not ask the registry/);
  assert.equal(decideSdkInstall({ installedMarker: '@widgetic/api-sdk-ts@next => 3.3.0-next.1', fingerprint: null, sdkPackage: spec, isInstalled: true }).install, true, 'offline, and the folder was made for another spec');
});
