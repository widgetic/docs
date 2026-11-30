'use strict';

/**
 * A small checker for the part of JSON Schema that the event reference uses: type (with `null`), enum, format, properties, required,
 * additionalProperties, items. It answers one question for the drift check: does the sample the gateway sends for an event fit the schema
 * the docs describe it with? The samples are what a test event sends, so a field the docs do not describe, one they describe wrongly, or
 * one that the sample no longer has, is a page that is wrong about what a receiver gets.
 *
 * It is not a validator for every schema: a keyword it does not know is not checked (it is ignored, not accepted as proof).
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** The JSON type names a value has, as JSON Schema counts them (an integer is also a number). */
function typeNamesOf(value) {
  if (value === null) return ['null'];
  if (Array.isArray(value)) return ['array'];
  if (typeof value === 'number') return Number.isInteger(value) ? ['integer', 'number'] : ['number'];
  return [typeof value];
}

/** True when the text is the format the schema names. Formats that are not known here are not checked. */
function fitsFormat(text, format) {
  switch (format) {
    case 'uuid':
      return UUID_PATTERN.test(text);
    case 'date-time':
      return DATE_TIME_PATTERN.test(text) && !Number.isNaN(Date.parse(text));
    case 'uri':
      try {
        return Boolean(new URL(text));
      } catch {
        return false;
      }
    default:
      return true;
  }
}

/**
 * @param {unknown} value the sample
 * @param {Record<string, any>} schema
 * @param {string} [location] where the value is, for the messages (`data.context.page`)
 * @returns {string[]} what does not fit; empty when the value fits
 */
function findSchemaProblems(value, schema, location = 'data') {
  const problems = [];
  if (!schema || typeof schema !== 'object') return problems;

  const allowedTypes = schema.type === undefined ? null : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (allowedTypes !== null && !typeNamesOf(value).some((typeName) => allowedTypes.includes(typeName))) {
    problems.push(`${location} is ${typeNamesOf(value)[0]}, the schema says ${allowedTypes.join(' or ')}`);
    return problems;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    problems.push(`${location} is ${JSON.stringify(value)}, which is not one of ${schema.enum.map((option) => JSON.stringify(option)).join(', ')}`);
  }
  if (typeof value === 'string' && schema.format && !fitsFormat(value, schema.format)) {
    problems.push(`${location} is ${JSON.stringify(value)}, which is not a ${schema.format}`);
  }

  if (Array.isArray(value) && schema.items) {
    value.forEach((item, index) => problems.push(...findSchemaProblems(item, schema.items, `${location}[${index}]`)));
  }

  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const properties = schema.properties ?? {};
    for (const requiredName of schema.required ?? []) {
      if (!(requiredName in value)) problems.push(`${location}.${requiredName} is missing, and the schema requires it`);
    }
    for (const [name, propertyValue] of Object.entries(value)) {
      if (name in properties) {
        problems.push(...findSchemaProblems(propertyValue, properties[name], `${location}.${name}`));
      } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        problems.push(...findSchemaProblems(propertyValue, schema.additionalProperties, `${location}.${name}`));
      } else if (schema.additionalProperties !== true) {
        // A key the schema does not list is a field the docs do not describe: an object that says nothing about it is not accepted.
        problems.push(`${location}.${name} is in the sample but the schema does not describe it`);
      }
    }
  }
  return problems;
}

module.exports = { findSchemaProblems, fitsFormat, typeNamesOf };
