'use strict';

/**
 * Tests for what counts as drift between the gateway's OpenAPI description and the docs' copy (`scripts/lib/openApiDrift.js`).
 *
 * Run with: node --test scripts/__tests__/openApiDrift.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSpecForDrift } = require('../lib/openApiDrift');

function descriptionText(overrides = {}) {
  return JSON.stringify({
    openapi: '3.0.0',
    info: { title: 'Gateway', version: '1.0.0' },
    servers: [{ url: 'https://api.widgetic.com/v1', description: 'Production server', variables: { env: { default: 'production' } } }],
    paths: { '/widgets': { get: { operationId: 'getWidgets', summary: 'Get widgets', tags: ['Widgets'] } } },
    ...overrides,
  });
}

test('formatting is not drift', () => {
  assert.equal(normalizeSpecForDrift(descriptionText()), normalizeSpecForDrift(JSON.stringify(JSON.parse(descriptionText()), null, 4)));
});

test('a description generated on a development machine is the same description: the server text follows the environment', () => {
  const developmentServers = [{ url: 'https://api.widgetic.com/v1', description: 'Development server', variables: { env: { default: 'development' } } }];
  assert.equal(normalizeSpecForDrift(descriptionText()), normalizeSpecForDrift(descriptionText({ servers: developmentServers })));
});

test('the address of the server is still drift', () => {
  const otherServers = [{ url: 'http://localhost:3000/v1', description: 'Production server' }];
  assert.notEqual(normalizeSpecForDrift(descriptionText()), normalizeSpecForDrift(descriptionText({ servers: otherServers })));
});

test('code samples the docs add are not drift', () => {
  const withSamples = JSON.parse(descriptionText());
  withSamples.paths['/widgets'].get['x-codeSamples'] = [{ lang: 'cURL', source: 'curl …' }];
  withSamples.paths['/widgets'].get['x-code-samples'] = [{ lang: 'TypeScript', source: 'await …' }];
  assert.equal(normalizeSpecForDrift(descriptionText()), normalizeSpecForDrift(JSON.stringify(withSamples)));
});

test('a changed operation is drift', () => {
  const renamed = JSON.parse(descriptionText());
  renamed.paths['/widgets'].get.summary = 'List widgets';
  assert.notEqual(normalizeSpecForDrift(descriptionText()), normalizeSpecForDrift(JSON.stringify(renamed)));
});

test('a description without servers can be compared', () => {
  const withoutServers = JSON.parse(descriptionText());
  delete withoutServers.servers;
  assert.doesNotThrow(() => normalizeSpecForDrift(JSON.stringify(withoutServers)));
});
