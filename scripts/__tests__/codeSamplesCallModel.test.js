'use strict';

/**
 * Tests for the call model of the code samples (`scripts/lib/codeSamples/callModel.js`): the example values, the parameters a sample shows
 * and the body it sends, worked out once from the OpenAPI description for every language.
 *
 * Run with: node --test scripts/__tests__/codeSamplesCallModel.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  EXAMPLE_UUID,
  buildCallModels,
  collectDateTimePaths,
  exampleForParameter,
  exampleForSchema,
  isGivenExampleUsable,
  resolveReference,
  toCamelCase,
  toComparableName,
  toPascalCase,
  toSnakeCase,
} = require('../lib/codeSamples/callModel');
const { SMALL_SPEC } = require('./fixtures/codeSamplesFixtures');

/** A description that only holds schemas, for the example tests. */
function specificationWith(schemas) {
  return { openapi: '3.0.0', paths: {}, components: { schemas } };
}

const emptySpecification = specificationWith({});

test('names: camelCase for the TypeScript SDK, snake_case for Python and Ruby, PascalCase for the API class, one comparable form across languages', () => {
  assert.equal(toCamelCase('partner_id'), 'partnerId');
  assert.equal(toCamelCase('Idempotency-Key'), 'idempotencyKey');
  assert.equal(toSnakeCase('managedUserId'), 'managed_user_id');
  assert.equal(toSnakeCase('X-Managed-User-Id'), 'x_managed_user_id');
  assert.equal(toPascalCase('managed users'), 'ManagedUsers');
  assert.equal(toComparableName('canvas_id'), toComparableName('CanvasId'));
});

test('references: a $ref is followed, a cycle and a reference that points nowhere give an empty object', () => {
  const spec = specificationWith({ A: { $ref: '#/components/schemas/B' }, B: { type: 'string' }, Loop: { $ref: '#/components/schemas/Loop' } });
  assert.deepEqual(resolveReference(spec, { $ref: '#/components/schemas/A' }), { type: 'string' });
  assert.deepEqual(resolveReference(spec, { $ref: '#/components/schemas/Loop' }), {});
  assert.deepEqual(resolveReference(spec, { $ref: '#/components/schemas/Nowhere' }), {});
});

test('examples: the required properties come first, then the others, four in all unless more are required', () => {
  const schema = {
    type: 'object',
    required: ['b'],
    properties: { a: { type: 'string' }, b: { type: 'integer' }, c: { type: 'boolean' }, d: { type: 'string' }, e: { type: 'string' }, f: { type: 'string' } },
  };
  assert.deepEqual(Object.keys(exampleForSchema(emptySpecification, schema)), ['b', 'a', 'c', 'd']);

  const manyRequired = { type: 'object', required: ['a', 'b', 'c', 'd', 'e'], properties: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [name, { type: 'string' }])) };
  assert.equal(Object.keys(exampleForSchema(emptySpecification, manyRequired)).length, 5);
});

test('examples: an enum gives its first value, a number stays inside its limits, a string fits its pattern and length', () => {
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', enum: ['primary', 'secondary'] }), 'primary');
  assert.equal(exampleForSchema(emptySpecification, { type: 'integer', minimum: 100, maximum: 200 }), 100);
  assert.equal(exampleForSchema(emptySpecification, { type: 'integer', maximum: 0 }), 0);
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' }), '#1D4ED8');
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', pattern: '^[A-Za-z0-9_-]{20,128}$' }), 'example-key-0123456789');
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', minLength: 12 }), 'example-key-0123456789');
  // A minimum longer than any of the words is made by padding the shortest
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', minLength: 60 }), 'example'.padEnd(60, 'x'));
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', format: 'uuid' }), EXAMPLE_UUID);
  assert.equal(exampleForSchema(emptySpecification, { type: 'string', format: 'date-time' }), '2026-01-15T10:30:00Z');
});

test('examples: the name of a property says what a text is, when the schema does not', () => {
  const schema = { type: 'object', required: ['contactEmail', 'callbackUrl', 'label'], properties: { contactEmail: { type: 'string' }, callbackUrl: { type: 'string' }, label: { type: 'string' } } };
  assert.deepEqual(exampleForSchema(emptySpecification, schema), { contactEmail: 'user@example.com', callbackUrl: 'https://example.com', label: 'example' });
  // The placeholder a generator wrote for an address is replaced; a placeholder for a plain text is kept
  const withPlaceholders = { ...schema, example: { contactEmail: 'Example contactEmail', label: 'Example label' } };
  assert.deepEqual(exampleForSchema(emptySpecification, withPlaceholders), { contactEmail: 'user@example.com', callbackUrl: 'https://example.com', label: 'Example label' });
});

test('examples: a given example is used when it fits, and only the values that do not fit are made up again', () => {
  const schema = {
    type: 'object',
    required: ['name', 'role', 'hex'],
    properties: { name: { type: 'string' }, role: { type: 'string', enum: ['primary', 'secondary'] }, hex: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' } },
    example: { name: 'Brand blue', role: 'Example role', hex: 'Example hex' },
  };
  assert.deepEqual(exampleForSchema(emptySpecification, schema), { name: 'Brand blue', role: 'primary', hex: '#1D4ED8' });
});

test('examples: an empty list as an example gives way to one made from what the list holds', () => {
  const schema = { type: 'object', required: ['recipients'], properties: { recipients: { type: 'array', items: { type: 'string', format: 'email' } } }, example: { recipients: [] } };
  assert.deepEqual(exampleForSchema(emptySpecification, schema), { recipients: ['user@example.com'] });
});

test('examples: past the third level an object keeps only what it requires, and what is required goes on to its leaves', () => {
  const deep = (level) => ({ type: 'object', required: ['next'], properties: { next: level, extra: { type: 'string' } } });
  const spec = emptySpecification;
  const schema = deep(deep(deep(deep(deep({ type: 'object', required: ['leaf'], properties: { leaf: { type: 'string' }, optional: { type: 'string' } } })))));
  const example = exampleForSchema(spec, schema);
  assert.deepEqual(example.next.next.next.next.next, { leaf: 'example' });
  // The first levels still show an optional property or two
  assert.equal(example.extra, 'example');
});

test('examples: a free-form object nobody gave an example for is left out when optional and written empty when required', () => {
  const schema = { type: 'object', required: ['must'], properties: { must: { type: 'object' }, may: { type: 'object' }, label: { type: 'string' } } };
  assert.deepEqual(exampleForSchema(emptySpecification, schema), { must: {}, label: 'example' });
});

test('given examples: one that does not fit its schema is not usable, one that does is', () => {
  const spec = emptySpecification;
  assert.equal(isGivenExampleUsable(spec, { type: 'string', enum: ['a'] }, 'Example'), false);
  assert.equal(isGivenExampleUsable(spec, { type: 'integer', minimum: 1, maximum: 5 }, 42), false);
  assert.equal(isGivenExampleUsable(spec, { type: 'integer', minimum: 1, maximum: 100 }, 42), true);
  assert.equal(isGivenExampleUsable(spec, { type: 'string', format: 'uuid' }, 'not-a-uuid'), false);
  assert.equal(isGivenExampleUsable(spec, { type: 'string', nullable: true }, null), true);
  assert.equal(isGivenExampleUsable(spec, { type: 'array', items: { type: 'integer' } }, [1, 'two']), false);
  assert.equal(isGivenExampleUsable(spec, { type: 'object', properties: { a: { type: 'integer' } } }, { a: 'x' }), false);
  assert.equal(isGivenExampleUsable(spec, { type: 'object', properties: { a: { type: 'integer' } } }, { a: 1, unknown: 'fine' }), true);
});

test('parameters: a given example that does not fit the pattern of a path parameter gives way to one that does', () => {
  const parameter = { name: 'adapterId', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' }, example: EXAMPLE_UUID };
  assert.equal(exampleForParameter(emptySpecification, parameter), 'example');
  assert.equal(exampleForParameter(emptySpecification, { name: 'id', in: 'path', schema: { type: 'string', format: 'uuid' } }), EXAMPLE_UUID);
  // A page size reads better as a page of twenty
  assert.equal(exampleForParameter(emptySpecification, { name: 'size', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } }), 20);
  assert.equal(exampleForParameter(emptySpecification, { name: 'size', in: 'query', schema: { type: 'integer', maximum: 10 } }), 10);
});

test('dates: the paths of the strings the schema gives the format date-time are found, in objects, lists and merged schemas', () => {
  const spec = specificationWith({
    Base: { type: 'object', properties: { createdAt: { type: 'string', format: 'date-time' } } },
    Item: { allOf: [{ $ref: '#/components/schemas/Base' }, { type: 'object', properties: { label: { type: 'string' } } }] },
  });
  const schema = {
    type: 'object',
    properties: {
      expiresAt: { type: 'string', format: 'date-time' },
      day: { type: 'string', format: 'date' },
      note: { type: 'string' },
      items: { type: 'array', items: { $ref: '#/components/schemas/Item' } },
    },
  };
  const example = { expiresAt: '2027-01-31T00:00:00Z', day: '2027-01-31', note: 'x', items: [{ createdAt: '2027-01-01T00:00:00Z', label: 'y' }] };
  assert.deepEqual(collectDateTimePaths(spec, schema, example), [['expiresAt'], ['day'], ['items', 0, 'createdAt']]);
});

test('call models: the address, the shown parameters and the Idempotency-Key of each call of the small description', () => {
  const models = Object.fromEntries(buildCallModels(SMALL_SPEC).map((model) => [model.operationId, model]));

  // A read shows the first two optional parameters of a kind every SDK can write: the date-time one is left out
  assert.equal(models.getWidgets.url, 'https://api.widgetic.com/v1/widgets?page=1&size=20');
  assert.deepEqual(models.getWidgets.catalog.filter((entry) => entry.isShown).map((entry) => entry.name), ['page', 'size']);
  assert.equal(models.getWidgets.catalog.find((entry) => entry.name === 'from').isShown, false);
  assert.equal(models.getWidgets.takesKey, true);

  // A create has an Idempotency-Key, which is shown and is never an example header
  assert.equal(models.createWidget.idempotencyRequired, true);
  assert.deepEqual(models.createWidget.headerParameters, []);
  assert.equal(models.createWidget.catalog.find((entry) => entry.name === 'Idempotency-Key').isShown, true);
  assert.equal(models.createWidget.body.kind, 'json');
  assert.equal(models.createWidget.body.schemaName, 'NewWidget');
  assert.deepEqual(models.createWidget.body.dateTimePaths, [['expiresAt']]);

  // A path parameter is written into the address
  assert.equal(models.getWidget.url, `https://api.widgetic.com/v1/widgets/${EXAMPLE_UUID}`);
});

test('call models: a public endpoint takes no key and is served from the root of the host', () => {
  const entry = buildCallModels(SMALL_SPEC).find((model) => model.operationId === 'createEntry');
  assert.equal(entry.takesKey, false);
  assert.equal(entry.isPublicEmbed, true);
  assert.equal(entry.baseUrl, 'https://api.widgetic.com');
  assert.equal(entry.url, 'https://api.widgetic.com/embed/entries/example');
});

test('call models: the fields of a multipart form are parameters, the file one is marked and the required ones are shown', () => {
  const upload = buildCallModels(SMALL_SPEC).find((model) => model.operationId === 'uploadFile');
  assert.equal(upload.body.kind, 'multipart');
  const fileEntry = upload.catalog.find((entry) => entry.name === 'file');
  assert.equal(fileEntry.location, 'form');
  assert.equal(fileEntry.isFile, true);
  assert.equal(fileEntry.isShown, true);
  assert.equal(upload.catalog.find((entry) => entry.name === 'label').isShown, false);
});

test('call models: a body the config gives wins over one made from the schema', () => {
  const models = buildCallModels(SMALL_SPEC, { bodyExamples: { createEntry: { values: { email: 'ada@example.com' } } } });
  const entry = models.find((model) => model.operationId === 'createEntry');
  assert.deepEqual(entry.body.example, { values: { email: 'ada@example.com' } });
  assert.match(entry.jsonText, /"email": "ada@example.com"/);
});

test('call models: a required parameter of a kind the SDK samples do not write is reported', () => {
  const spec = JSON.parse(JSON.stringify(SMALL_SPEC));
  spec.paths['/widgets/{id}'].get.parameters.push({ name: 'filter', in: 'query', required: true, schema: { type: 'object' } });
  const model = buildCallModels(spec).find((candidate) => candidate.operationId === 'getWidget');
  assert.equal(model.sdkProblems.length, 1);
  assert.match(model.sdkProblems[0], /required parameter filter/);
});
