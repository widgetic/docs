'use strict';

/**
 * Tests for the small schema checker that compares the sample of an event with the schema the docs describe it with
 * (scripts/lib/webhookDocs/schemaCheck.js).
 *
 * Run with: node --test scripts/__tests__/webhookDocsSchemaCheck.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { findSchemaProblems, fitsFormat, typeNamesOf } = require('../lib/webhookDocs/schemaCheck');

const INVOICE_SCHEMA = {
  type: 'object',
  required: ['invoiceNumber', 'total'],
  properties: {
    invoiceNumber: { type: 'string' },
    total: { type: 'number' },
    dueDate: { type: 'string', format: 'date-time' },
    purpose: { type: 'string', enum: ['contract', 'credits'] },
    note: { type: ['string', 'null'] },
    lines: { type: 'array', items: { type: 'object', required: ['amount'], properties: { amount: { type: 'integer' } } } },
  },
};

test('an integer is a number as well, a decimal is not an integer', () => {
  assert.deepEqual(typeNamesOf(3), ['integer', 'number']);
  assert.deepEqual(typeNamesOf(3.5), ['number']);
  assert.deepEqual(typeNamesOf('3'), ['string']);
  assert.deepEqual(typeNamesOf(null), ['null']);
  assert.deepEqual(typeNamesOf([]), ['array']);
  assert.deepEqual(typeNamesOf({}), ['object']);
  assert.deepEqual(typeNamesOf(true), ['boolean']);
});

test('formats: a uuid, a date and time and an address are told from text that is none of them', () => {
  assert.equal(fitsFormat('7d5f3c1a-2b64-4c0e-9a51-6f1e2d3c4b5a', 'uuid'), true);
  assert.equal(fitsFormat('7d5f3c1a-2b64-4c0e-9a51', 'uuid'), false);
  assert.equal(fitsFormat('2026-11-10T09:30:05.000Z', 'date-time'), true);
  assert.equal(fitsFormat('2026-11-10T09:30:05+02:00', 'date-time'), true);
  assert.equal(fitsFormat('2026-11-10', 'date-time'), false);
  assert.equal(fitsFormat('2026-13-45T25:61:61Z', 'date-time'), false);
  assert.equal(fitsFormat('https://example.com/a', 'uri'), true);
  assert.equal(fitsFormat('not an address', 'uri'), false);
  assert.equal(fitsFormat('anything', 'email'), true, 'a format it does not know is not checked');
});

test('a sample that fits has no problem', () => {
  const sample = { invoiceNumber: 'TEST-0001', total: 119, dueDate: '2026-11-15T00:00:00.000Z', purpose: 'contract', note: null, lines: [{ amount: 100 }, { amount: 19 }] };
  assert.deepEqual(findSchemaProblems(sample, INVOICE_SCHEMA), []);
});

test('a field that the schema requires and the sample lacks is reported with its place', () => {
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A' }, INVOICE_SCHEMA, 'data'), ['data.total is missing, and the schema requires it']);
});

test('a field the sample has and the schema does not describe is reported', () => {
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A', total: 1, secret: 'x' }, INVOICE_SCHEMA), ['data.secret is in the sample but the schema does not describe it']);
});

test('additionalProperties lets other fields through, as true or as a schema they must fit', () => {
  const open = { type: 'object', additionalProperties: true };
  assert.deepEqual(findSchemaProblems({ anything: 1 }, open), []);
  const strings = { type: 'object', additionalProperties: { type: 'string' } };
  assert.deepEqual(findSchemaProblems({ a: 'x' }, strings), []);
  assert.deepEqual(findSchemaProblems({ a: 2 }, strings), ['data.a is integer, the schema says string']);
});

test('a value of another type is reported once, without looking inside it', () => {
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 5, total: 1 }, INVOICE_SCHEMA), ['data.invoiceNumber is integer, the schema says string']);
  assert.deepEqual(findSchemaProblems([], INVOICE_SCHEMA), ['data is array, the schema says object']);
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A', total: 1, note: 4 }, INVOICE_SCHEMA), ['data.note is integer, the schema says string or null']);
});

test('null fits a schema that allows it and no other', () => {
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A', total: 1, note: null }, INVOICE_SCHEMA), []);
  assert.deepEqual(findSchemaProblems({ invoiceNumber: null, total: 1 }, INVOICE_SCHEMA), ['data.invoiceNumber is null, the schema says string']);
});

test('a value outside the choices and a text of the wrong format are reported', () => {
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A', total: 1, purpose: 'gift' }, INVOICE_SCHEMA), ['data.purpose is "gift", which is not one of "contract", "credits"']);
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A', total: 1, dueDate: 'tomorrow' }, INVOICE_SCHEMA), ['data.dueDate is "tomorrow", which is not a date-time']);
});

test('the items of a list are checked, and the message says which one', () => {
  assert.deepEqual(findSchemaProblems({ invoiceNumber: 'A', total: 1, lines: [{ amount: 1 }, { amount: 'x' }, {}] }, INVOICE_SCHEMA), [
    'data.lines[1].amount is string, the schema says integer',
    'data.lines[2].amount is missing, and the schema requires it',
  ]);
});

test('a schema that says nothing accepts everything, and a keyword it does not know is ignored', () => {
  assert.deepEqual(findSchemaProblems({ a: 1 }, undefined), []);
  assert.deepEqual(findSchemaProblems({ a: 1 }, null), []);
  assert.deepEqual(findSchemaProblems('text', { minLength: 99 }), []);
  assert.deepEqual(findSchemaProblems({ a: 1 }, { type: 'object', additionalProperties: true, minProperties: 5 }), []);
});
