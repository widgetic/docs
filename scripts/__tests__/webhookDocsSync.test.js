'use strict';

/**
 * Tests for the work of `npm run sync-webhook-docs` (scripts/lib/webhookDocs/sync.js), on scratch folders with a fake gateway reader.
 *
 * Run with: node --test scripts/__tests__/webhookDocsSync.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { GENERATED_PAGE_MARKER, INPUT_PATHS, OUTPUT_PATHS, buildOutputs, readInputs, serializeSnapshot } = require('../lib/webhookDocs/build');
const { syncWebhookDocs } = require('../lib/webhookDocs/sync');
const { cloneRealInputs, withFolder, writeTextFile } = require('./fixtures/webhookDocsFixtures');

/** A docs repository that has the configuration and, unless told otherwise, the snapshot, and nothing generated. */
function makeInputsOnlyDocs({ withSnapshot = true } = {}) {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-webhook-sync-'));
  const { config, snapshot } = cloneRealInputs();
  writeTextFile(docsRoot, INPUT_PATHS.config, `${JSON.stringify(config, null, 2)}\n`);
  if (withSnapshot) writeTextFile(docsRoot, INPUT_PATHS.snapshot, serializeSnapshot({ partner: snapshot.partner, mcp: snapshot.mcp }));
  return docsRoot;
}

/** What the gateway says now, as the reader returns it. `change` edits a deep copy first. */
function gatewayEvents(change = () => {}) {
  const { snapshot } = cloneRealInputs();
  const events = { partner: snapshot.partner, mcp: snapshot.mcp };
  change(events);
  return events;
}

/** A folder that exists, standing for the gateway: the fake reader does not look inside it. */
function makeGatewayFolder() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-sync-gateway-'));
}

function neverCalled() {
  throw new Error('the gateway must not be read in this run');
}

test('offline, the pages and the snippets are written from the snapshot that is there, and the gateway is not read', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    const logs = [];
    const result = await syncWebhookDocs({ docsRoot, offline: true, readGateway: neverCalled, log: (message) => logs.push(message) });

    const expectedPaths = [...buildOutputs(readInputs(docsRoot)).keys()];
    assert.equal(result.snapshotChanged, false);
    assert.deepEqual([...result.written].sort(), expectedPaths.sort());
    assert.deepEqual(result.unchanged, []);
    assert.deepEqual(result.removed, []);
    for (const relativePath of expectedPaths) assert.ok(fs.existsSync(path.join(docsRoot, relativePath)), `${relativePath} was written`);
    assert.match(logs.join('\n'), /✅ Written: /);
  });
});

test('a second run has nothing to write', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    await syncWebhookDocs({ docsRoot, offline: true });
    const logs = [];
    const result = await syncWebhookDocs({ docsRoot, offline: true, log: (message) => logs.push(message) });

    assert.deepEqual(result.written, []);
    assert.equal(result.unchanged.length, buildOutputs(readInputs(docsRoot)).size);
    assert.match(logs.join('\n'), /already current/);
  });
});

test('offline needs the snapshot, and says how to get it', async () => {
  await withFolder(
    () => makeInputsOnlyDocs({ withSnapshot: false }),
    async (docsRoot) => {
      await assert.rejects(() => syncWebhookDocs({ docsRoot, offline: true }), /openapi\/webhook-events\.json does not exist yet: run npm run sync-webhook-docs/);
    }
  );
});

test('online, the snapshot is written from what the gateway says, and then the files are written from it', async () => {
  await withFolder(
    () => makeInputsOnlyDocs({ withSnapshot: false }),
    async (docsRoot) => {
      const gatewayRoot = makeGatewayFolder();
      try {
        const logs = [];
        const readGateway = async (folder) => {
          assert.equal(folder, gatewayRoot, 'the reader is given the folder of the gateway');
          return gatewayEvents();
        };
        const result = await syncWebhookDocs({ docsRoot, gatewayRoot, readGateway, log: (message) => logs.push(message) });

        assert.equal(result.snapshotChanged, true);
        assert.ok(fs.existsSync(path.join(docsRoot, INPUT_PATHS.snapshot)));
        assert.equal(fs.readFileSync(path.join(docsRoot, INPUT_PATHS.snapshot), 'utf8'), serializeSnapshot(gatewayEvents()));
        assert.equal(result.written.length, buildOutputs(readInputs(docsRoot)).size);
        assert.match(logs.join('\n'), /📡 Reading the events and the numbers of delivery from /);
        assert.match(logs.join('\n'), /✅ openapi\/webhook-events\.json written/);

        // Nothing changed at the gateway: the second run changes nothing
        const second = await syncWebhookDocs({ docsRoot, gatewayRoot, readGateway, log: (message) => logs.push(message) });
        assert.equal(second.snapshotChanged, false);
        assert.deepEqual(second.written, []);
        assert.match(logs.join('\n'), /✅ openapi\/webhook-events\.json is already current/);
      } finally {
        fs.rmSync(gatewayRoot, { recursive: true, force: true });
      }
    }
  );
});

test('a number that changed at the gateway changes the snapshot and the files that say it, and only those', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    const gatewayRoot = makeGatewayFolder();
    try {
      await syncWebhookDocs({ docsRoot, offline: true });

      const attemptsNow = readInputs(docsRoot).snapshot.partner.delivery.maxAttempts;
      const readGateway = async () => gatewayEvents(({ partner }) => (partner.delivery.maxAttempts = attemptsNow + 2));
      const result = await syncWebhookDocs({ docsRoot, gatewayRoot, readGateway });

      assert.equal(result.snapshotChanged, true);
      assert.ok(result.written.includes(OUTPUT_PATHS.numbers), 'the numbers snippet says the new number');
      assert.ok(result.written.includes(OUTPUT_PATHS.reference), 'the reference says it in its answers');
      assert.ok(result.unchanged.includes(OUTPUT_PATHS.partnerEvents), 'the table of events does not mention attempts');
      assert.ok(fs.readFileSync(path.join(docsRoot, OUTPUT_PATHS.numbers), 'utf8').includes(`"attempts": ${attemptsNow + 2}`));
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

test('online without the gateway checked out is refused, and offline is what to run instead', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    await assert.rejects(() => syncWebhookDocs({ docsRoot, readGateway: neverCalled }), /The gateway is not checked out .*sync-webhook-docs -- --offline/);
    await assert.rejects(() => syncWebhookDocs({ docsRoot, gatewayRoot: path.join(docsRoot, 'no-such-folder'), readGateway: neverCalled }), /The gateway is not checked out/);
  });
});

test('an event the gateway added is kept in the snapshot, and the pages wait for it to be described', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    const gatewayRoot = makeGatewayFolder();
    try {
      await syncWebhookDocs({ docsRoot, offline: true });
      const snapshotBefore = fs.readFileSync(path.join(docsRoot, INPUT_PATHS.snapshot), 'utf8');
      const pageBefore = fs.readFileSync(path.join(docsRoot, 'api-reference/events/invoice-paid.mdx'), 'utf8');

      const readGateway = async () =>
        gatewayEvents(({ partner }) => {
          partner.events.push({ ...partner.events[0], type: 'invoice.refunded', label: 'Invoice refunded' });
          partner.samples['invoice.refunded'] = partner.samples['invoice.issued'];
        });

      await assert.rejects(
        () => syncWebhookDocs({ docsRoot, gatewayRoot, readGateway }),
        /The gateway sends "invoice\.refunded" and scripts\/webhook-docs\.config\.json has no entry for it/
      );

      // The snapshot says what the gateway says, so the check of the config finds the gap; no page was touched
      assert.notEqual(fs.readFileSync(path.join(docsRoot, INPUT_PATHS.snapshot), 'utf8'), snapshotBefore);
      assert.equal(fs.readFileSync(path.join(docsRoot, 'api-reference/events/invoice-paid.mdx'), 'utf8'), pageBefore);
      assert.ok(!fs.existsSync(path.join(docsRoot, 'api-reference/events/invoice-refunded.mdx')));
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

test('the page of an event that is gone is removed, a page a person wrote is not', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    const gatewayRoot = makeGatewayFolder();
    try {
      await syncWebhookDocs({ docsRoot, offline: true });
      assert.ok(fs.existsSync(path.join(docsRoot, 'api-reference/events/credits-low.mdx')), 'the page exists before the event is gone');
      writeTextFile(docsRoot, 'api-reference/events/hand-written.mdx', '---\ntitle: "Written by a person"\n---\n');

      // The event is gone at the gateway and from the configuration (the shape it used goes with it)
      const config = JSON.parse(fs.readFileSync(path.join(docsRoot, INPUT_PATHS.config), 'utf8'));
      delete config.events['credits.low'];
      delete config.shapes.CreditsLowData;
      writeTextFile(docsRoot, INPUT_PATHS.config, `${JSON.stringify(config, null, 2)}\n`);
      const readGateway = async () =>
        gatewayEvents(({ partner }) => {
          partner.events = partner.events.filter((event) => event.type !== 'credits.low');
          delete partner.samples['credits.low'];
        });

      const logs = [];
      const result = await syncWebhookDocs({ docsRoot, gatewayRoot, readGateway, log: (message) => logs.push(message) });

      assert.deepEqual(result.removed, ['api-reference/events/credits-low.mdx']);
      assert.ok(!fs.existsSync(path.join(docsRoot, 'api-reference/events/credits-low.mdx')));
      assert.ok(fs.existsSync(path.join(docsRoot, 'api-reference/events/hand-written.mdx')));
      assert.match(logs.join('\n'), /🧹 Removed the pages of events that are gone: api-reference\/events\/credits-low\.mdx/);
      assert.ok(!fs.readFileSync(path.join(docsRoot, OUTPUT_PATHS.partnerEvents), 'utf8').includes('credits.low'));
      assert.ok(fs.readFileSync(path.join(docsRoot, 'api-reference/events/invoice-paid.mdx'), 'utf8').includes(GENERATED_PAGE_MARKER));
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});

test('a gateway that cannot be read stops the run before anything is written', async () => {
  await withFolder(makeInputsOnlyDocs, async (docsRoot) => {
    const gatewayRoot = makeGatewayFolder();
    try {
      const readGateway = async () => {
        throw new Error('Could not read these numbers from the gateway: MAX_DELIVERY_ATTEMPTS');
      };
      await assert.rejects(() => syncWebhookDocs({ docsRoot, gatewayRoot, readGateway }), /Could not read these numbers from the gateway/);
      assert.ok(!fs.existsSync(path.join(docsRoot, OUTPUT_PATHS.reference)), 'nothing was generated');
    } finally {
      fs.rmSync(gatewayRoot, { recursive: true, force: true });
    }
  });
});
