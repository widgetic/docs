'use strict';

/**
 * What a code sample needs to know about one call, worked out once from the OpenAPI description.
 *
 * Every renderer (cURL, the SDKs, the CLI) writes the same request: the same example values for the same parameters, so the tabs of one
 * endpoint agree. This module reads the description (`$ref` resolved) and answers: where the call goes, which parameters it shows and with
 * which values, what its body is, and whether it needs an `Idempotency-Key`. Nothing here knows a language.
 *
 * Pure functions only, so the tests can run them on small descriptions.
 */

const { listSpecOperations } = require('../navigationCoverage');
const { PRODUCTION_SERVER_URL } = require('../openApiServerAddress');
const { PUBLIC_EMBED_SERVER_URL } = require('../openApiOverlay');

const EXAMPLE_UUID = '123e4567-e89b-12d3-a456-426614174000';
const IDEMPOTENCY_HEADER_NAME = 'Idempotency-Key';
const METHODS_WITHOUT_BODY = ['GET', 'HEAD', 'OPTIONS'];
/** How many optional query parameters a read shows: enough to say that they exist, few enough to read at a glance. */
const MOST_OPTIONAL_QUERY_PARAMETERS = 2;
/** How many properties of a body an example shows, the required ones always included. */
const MOST_BODY_PROPERTIES = 4;
/** Below this depth an object gets only the properties it requires; below the hard depth, where a schema would go on for ever, nothing. */
const MOST_SCHEMA_DEPTH = 3;
const HARD_SCHEMA_DEPTH = 8;

/** The kinds of value a parameter can be shown with. Anything else is `other`, and a sample leaves an optional one out. */
const SHOWN_PARAMETER_KINDS = new Set(['uuid', 'string', 'enum', 'integer', 'boolean']);

// ---------------------------------------------------------------------------------------------------------------------------------
// Reading the description
// ---------------------------------------------------------------------------------------------------------------------------------

/** Undoes the escaping a JSON pointer segment carries (`~1` is `/`, `~0` is `~`). */
function decodePointerSegment(segment) {
  return decodeURIComponent(segment).replace(/~1/g, '/').replace(/~0/g, '~');
}

/**
 * Follows `$ref` (local references only) until a node that is not one. A cycle, or a reference that points nowhere, gives back an empty
 * object, so a sample is still produced.
 */
function resolveReference(spec, node) {
  let current = node;
  const visitedReferences = new Set();

  while (current && typeof current.$ref === 'string') {
    const reference = current.$ref;
    if (visitedReferences.has(reference) || !reference.startsWith('#/')) return {};
    visitedReferences.add(reference);

    let target = spec;
    for (const segment of reference.slice(2).split('/').map(decodePointerSegment)) {
      target = target === undefined || target === null ? undefined : target[segment];
    }
    if (target === undefined || target === null) return {};
    current = target;
  }

  return current;
}

/** The parameters of a call: the ones of its path and its own, `$ref` resolved, its own winning. */
function collectParameters(spec, pathItem, operation) {
  const mergedParameters = new Map();
  for (const rawParameter of [...(pathItem.parameters || []), ...(operation.parameters || [])]) {
    const parameter = resolveReference(spec, rawParameter);
    if (!parameter || !parameter.name || !parameter.in) continue;
    mergedParameters.set(`${parameter.in}:${parameter.name}`, parameter);
  }
  return [...mergedParameters.values()];
}

/** The kind of value a parameter takes, as a typed SDK would have to write it. */
function classifyParameter(spec, parameter) {
  const schema = resolveReference(spec, parameter.schema) || {};
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return 'enum';
  if (schema.type === 'string' && schema.format === 'uuid') return 'uuid';
  if (schema.type === 'string' && (schema.format === 'date-time' || schema.format === 'date')) return 'datetime';
  if (schema.type === 'string') return 'string';
  if (schema.type === 'integer') return 'integer';
  if (schema.type === 'number') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  return 'other';
}

/**
 * Strings that satisfy the patterns the description uses (names and keys of 1 to 128 characters, a hex colour), shortest first: the first one
 * that fits the schema is the example.
 */
const STRING_EXAMPLE_CANDIDATES = ['example', 'example-key', 'example-key-0123456789', 'example-key-0123456789-abcdefghijklmnopqrstuvwxyz', '#1D4ED8'];

/** What the formats the description uses look like; a format that is not here is not checked. */
const STRING_FORMAT_CHECKS = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  'date-time': /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  uri: /^[a-z][a-z0-9+.-]*:\/\/\S+$/i,
};

/** Whether a string meets the length, pattern and format a schema asks of it. */
function fitsStringSchema(schema, text) {
  if (typeof schema.minLength === 'number' && text.length < schema.minLength) return false;
  if (typeof schema.maxLength === 'number' && text.length > schema.maxLength) return false;
  const formatCheck = STRING_FORMAT_CHECKS[schema.format];
  if (formatCheck && !formatCheck.test(text)) return false;
  if (typeof schema.pattern === 'string') {
    try {
      if (!new RegExp(schema.pattern).test(text)) return false;
    } catch (error) {
      // A pattern JavaScript cannot read is not a reason to refuse the example
      return true;
    }
  }
  return true;
}

/** Whether a number is inside the limits a schema sets. */
function fitsNumberSchema(schema, number) {
  if (typeof schema.minimum === 'number' && number < schema.minimum) return false;
  if (typeof schema.maximum === 'number' && number > schema.maximum) return false;
  return true;
}

/** A number inside the limits of its schema: one (or one and a half) when that fits, else the limit it is closest to. */
function exampleForNumber(schema, isInteger) {
  let number = isInteger ? 1 : 1.5;
  if (typeof schema.minimum === 'number' && number < schema.minimum) number = schema.minimum;
  if (typeof schema.maximum === 'number' && number > schema.maximum) number = schema.maximum;
  return number;
}

/** What the name of a property says about its text: an email address, an address on the web. Undefined when it says nothing. */
function getStringHintForName(propertyName) {
  if (!propertyName) return undefined;
  if (/email/i.test(propertyName)) return 'user@example.com';
  if (/(url|uri|link|endpoint|website|homepage)$/i.test(propertyName)) return 'https://example.com';
  return undefined;
}

/** A string for a schema without an example of its own: what its format says, then what its name says, else a word that fits its pattern and length. */
function exampleForString(schema, propertyName = undefined) {
  if (schema.format === 'uuid') return EXAMPLE_UUID;
  if (schema.format === 'email') return 'user@example.com';
  if (schema.format === 'uri' || schema.format === 'url') return 'https://example.com';
  if (schema.format === 'date-time') return '2026-01-15T10:30:00Z';
  if (schema.format === 'date') return '2026-01-15';

  const hintedText = getStringHintForName(propertyName);
  if (hintedText !== undefined && fitsStringSchema(schema, hintedText)) return hintedText;

  const fittingCandidate = STRING_EXAMPLE_CANDIDATES.find((candidate) => fitsStringSchema(schema, candidate));
  if (fittingCandidate) return fittingCandidate;
  return typeof schema.minLength === 'number' ? 'example'.padEnd(schema.minLength, 'x') : 'example';
}

/** An example value for a path, query or header parameter. */
function exampleForParameter(spec, parameter) {
  const schema = resolveReference(spec, parameter.schema) || {};

  // A given example is used when it fits the schema (a path parameter with a pattern refuses a uuid, and so does the SDK)
  const givenExample = parameter.example !== undefined ? parameter.example : schema.example;
  if (givenExample !== undefined && isGivenExampleUsable(spec, schema, givenExample)) return givenExample;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (schema.format === 'uuid') return EXAMPLE_UUID;
  if (schema.type === 'string' && (typeof schema.pattern === 'string' || typeof schema.minLength === 'number' || typeof schema.maxLength === 'number')) return exampleForString(schema);

  // A page size reads better as a page of twenty than as a page of one, whatever its smallest value is
  if (schema.type === 'integer' && /^(size|limit|pagesize|perpage)$/i.test(parameter.name)) {
    return typeof schema.maximum === 'number' ? Math.min(20, schema.maximum) : 20;
  }

  switch (schema.type) {
    case 'integer':
      return exampleForNumber(schema, true);
    case 'number':
      return exampleForNumber(schema, false);
    case 'boolean':
      return true;
    default:
      break;
  }

  const lowerCaseName = parameter.name.toLowerCase();
  if (lowerCaseName.endsWith('id')) return EXAMPLE_UUID;
  if (lowerCaseName.includes('table')) return 'my_table';
  if (lowerCaseName.includes('feature')) return 'widgets.create';
  return 'example';
}

/**
 * Whether an example the description gives fits the schema it is given for. The descriptions carry examples that are placeholders
 * (`"Example role"` for a property that takes `primary` or `secondary`, `42` for one that takes `1`); a sample built on one would be
 * refused by the API and by every typed SDK, so such an example is left aside and one is made from the schema.
 *
 * Objects are checked property by property, and a property the schema does not know is let through.
 */
function isGivenExampleUsable(spec, rawSchema, value, depth = 0) {
  const schema = resolveReference(spec, rawSchema) || {};
  if (value === undefined) return false;
  if (value === null) return schema.nullable === true;
  if (Array.isArray(schema.enum)) return schema.enum.includes(value);
  if (depth > HARD_SCHEMA_DEPTH) return true;

  const alternatives = schema.oneOf || schema.anyOf;
  if (Array.isArray(alternatives) && alternatives.length > 0) return alternatives.some((alternative) => isGivenExampleUsable(spec, alternative, value, depth + 1));
  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) return schema.allOf.every((part) => isGivenExampleUsable(spec, part, value, depth + 1));

  switch (schema.type) {
    case 'string':
      return typeof value === 'string' && fitsStringSchema(schema, value);
    case 'integer':
      return Number.isInteger(value) && fitsNumberSchema(schema, value);
    case 'number':
      return typeof value === 'number' && fitsNumberSchema(schema, value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value) && value.every((item) => !schema.items || isGivenExampleUsable(spec, schema.items, item, depth + 1));
    default:
      break;
  }

  if (schema.type === 'object' || schema.properties) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const properties = schema.properties || {};
    return Object.entries(value).every(([name, propertyValue]) => !properties[name] || isGivenExampleUsable(spec, properties[name], propertyValue, depth + 1));
  }
  return true;
}

/** An empty object or an empty list. */
function isEmptyContainer(value) {
  if (Array.isArray(value)) return value.length === 0;
  return value !== null && typeof value === 'object' && Object.keys(value).length === 0;
}

/**
 * An example for a schema, resolved through `$ref`, short enough to read: the required properties first, then the others, four in all
 * unless more are required. A value the description gives as an example is used; the rest is made up from the schema.
 *
 * @param {object} spec the parsed OpenAPI description
 * @param {object} rawSchema the schema, or a `$ref` to it
 * @param {number} depth how deep in the example this is
 * @param {unknown} explicitExample an example of this schema from the media type, when the description has one
 * @param {string} [propertyName] the name of the property this is the schema of, which says what a text is (an address, an email)
 */
function exampleForSchema(spec, rawSchema, depth = 0, explicitExample = undefined, propertyName = undefined) {
  const schema = resolveReference(spec, rawSchema) || {};
  const candidateExample = explicitExample !== undefined ? explicitExample : schema.example;
  const isCandidateObject = candidateExample !== null && typeof candidateExample === 'object' && !Array.isArray(candidateExample);
  // The example of an object that lists its properties is a source of values, each checked on its own below: one placeholder in it
  // (`"hex": "Example hex"`) costs the example that one value and not the rest. Any other example has to fit the schema as a whole.
  const isPropertyByProperty = Boolean(schema.properties) && isCandidateObject;
  // An empty list shows nothing of what the list holds: when the schema says what it holds, the example is made from that
  const isEmptyListWithItems = Array.isArray(candidateExample) && candidateExample.length === 0 && Boolean(schema.items);
  // A placeholder the generator of the description wrote (`"Example webhookUrl"`) says less than the name of a property that is an address
  const isPlaceholderForHintedName = typeof candidateExample === 'string' && /^Example \w+$/.test(candidateExample) && getStringHintForName(propertyName) !== undefined;
  const givenExample =
    candidateExample !== undefined && !isEmptyListWithItems && !isPlaceholderForHintedName && (isPropertyByProperty || isGivenExampleUsable(spec, schema, candidateExample))
      ? candidateExample
      : undefined;
  const hasGivenObject = givenExample !== null && typeof givenExample === 'object' && !Array.isArray(givenExample);

  // A schema that lists its properties is cut to a readable length; one that does not is the example as it is
  if (givenExample !== undefined && !(schema.properties && hasGivenObject)) return givenExample;
  if (depth > HARD_SCHEMA_DEPTH) return {};

  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const mergedExample = {};
    for (const part of schema.allOf) {
      const partExample = exampleForSchema(spec, part, depth + 1);
      if (partExample && typeof partExample === 'object' && !Array.isArray(partExample)) Object.assign(mergedExample, partExample);
    }
    return mergedExample;
  }

  const alternatives = schema.oneOf || schema.anyOf;
  if (Array.isArray(alternatives) && alternatives.length > 0) return exampleForSchema(spec, alternatives[0], depth + 1);

  if (schema.type === 'object' || schema.properties) {
    const properties = schema.properties || {};
    const requiredNames = (schema.required || []).filter((name) => properties[name]);
    // The optional ones in the order the given example has them (its author put the ones that matter first), then the order of the schema
    const givenNames = hasGivenObject ? Object.keys(givenExample).filter((name) => properties[name]) : [];
    const optionalNames = depth > MOST_SCHEMA_DEPTH ? [] : [...new Set([...givenNames, ...Object.keys(properties)])].filter((name) => !requiredNames.includes(name));
    const exampleObject = {};
    const mostProperties = Math.max(MOST_BODY_PROPERTIES, requiredNames.length);
    for (const name of [...requiredNames, ...optionalNames]) {
      if (Object.keys(exampleObject).length >= mostProperties) break;
      const givenValue = hasGivenObject ? givenExample[name] : undefined;
      const propertyExample = exampleForSchema(spec, properties[name], depth + 1, givenValue, name);
      // An optional property that has nothing to show (a free-form object nobody gave an example for) is left out
      const hasNothingToShow = givenValue === undefined && isEmptyContainer(propertyExample);
      if (hasNothingToShow && !requiredNames.includes(name)) continue;
      exampleObject[name] = propertyExample;
    }
    return exampleObject;
  }

  if (schema.type === 'array') {
    return [schema.items ? exampleForSchema(spec, schema.items, depth + 1, undefined, propertyName) : 'example'];
  }

  if (schema.default !== undefined) return schema.default;

  switch (schema.type) {
    case 'string':
      return exampleForString(schema, propertyName);
    case 'integer':
      return exampleForNumber(schema, true);
    case 'number':
      return exampleForNumber(schema, false);
    case 'boolean':
      return true;
    default:
      return 'example';
  }
}

/** The properties a schema lists, the parts of an `allOf` merged. */
function listSchemaProperties(spec, rawSchema, depth = 0) {
  const schema = resolveReference(spec, rawSchema) || {};
  const mergedProperties = { ...(schema.properties || {}) };
  if (Array.isArray(schema.allOf) && depth < HARD_SCHEMA_DEPTH) {
    for (const part of schema.allOf) Object.assign(mergedProperties, listSchemaProperties(spec, part, depth + 1));
  }
  return mergedProperties;
}

/**
 * Where an example holds a date: the paths (`['expiresAt']`, `['items', 0, 'at']`) of its strings that the schema gives the format
 * `date-time` or `date`. A typed TypeScript SDK takes a `Date` there, not the text.
 *
 * @returns {Array<Array<string|number>>}
 */
function collectDateTimePaths(spec, rawSchema, value, pathSoFar = [], collectedPaths = [], depth = 0) {
  if (value === null || value === undefined || depth > HARD_SCHEMA_DEPTH) return collectedPaths;
  const schema = resolveReference(spec, rawSchema) || {};

  const alternatives = schema.oneOf || schema.anyOf;
  if (Array.isArray(alternatives) && alternatives.length > 0) {
    const matchingAlternative = alternatives.find((alternative) => isGivenExampleUsable(spec, alternative, value)) || alternatives[0];
    return collectDateTimePaths(spec, matchingAlternative, value, pathSoFar, collectedPaths, depth + 1);
  }

  if (typeof value === 'string') {
    if (schema.format === 'date-time' || schema.format === 'date') collectedPaths.push(pathSoFar);
    return collectedPaths;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectDateTimePaths(spec, schema.items, item, [...pathSoFar, index], collectedPaths, depth + 1));
    return collectedPaths;
  }
  if (typeof value === 'object') {
    const properties = listSchemaProperties(spec, schema);
    const valueSchema = schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : undefined;
    for (const [name, propertyValue] of Object.entries(value)) {
      const propertySchema = properties[name] || valueSchema;
      if (propertySchema) collectDateTimePaths(spec, propertySchema, propertyValue, [...pathSoFar, name], collectedPaths, depth + 1);
    }
  }
  return collectedPaths;
}

/** The first example an `examples` map holds, or undefined. */
function firstNamedExample(examples) {
  const firstExample = Object.values(examples || {})[0];
  return firstExample && typeof firstExample === 'object' ? firstExample.value : undefined;
}

/**
 * What a call sends as its body: JSON (with the name of its schema when it has one, which the SDKs name the property after), a multipart
 * form (its fields), the bytes of a file, or nothing.
 */
function describeRequestBody(spec, operation, exampleOverride = undefined) {
  const requestBody = resolveReference(spec, operation.requestBody);
  if (!requestBody || !requestBody.content) return { kind: 'none' };

  const jsonContent = requestBody.content['application/json'];
  if (jsonContent) {
    const schemaNode = jsonContent.schema;
    const givenExample = jsonContent.example !== undefined ? jsonContent.example : firstNamedExample(jsonContent.examples);
    // An example the config gives wins: it is for a body the description cannot say anything about (an object of any shape)
    const example = exampleOverride !== undefined ? exampleOverride : exampleForSchema(spec, schemaNode, 0, givenExample);
    const schemaName = schemaNode && typeof schemaNode.$ref === 'string' ? schemaNode.$ref.split('/').pop() : null;
    const dateTimePaths = collectDateTimePaths(spec, schemaNode, example);
    return { kind: 'json', example, schemaName, dateTimePaths, isRequired: requestBody.required === true };
  }

  const multipartContent = requestBody.content['multipart/form-data'];
  if (multipartContent) {
    const schema = resolveReference(spec, multipartContent.schema) || {};
    const requiredNames = new Set(schema.required || []);
    const fields = Object.entries(schema.properties || {}).map(([name, rawProperty]) => {
      const property = resolveReference(spec, rawProperty) || {};
      const isFile = property.format === 'binary';
      return {
        name,
        isFile,
        isRequired: requiredNames.has(name),
        kind: isFile ? 'file' : classifyParameter(spec, { schema: property }),
        value: isFile ? null : exampleForSchema(spec, property, MOST_SCHEMA_DEPTH),
      };
    });
    return { kind: 'multipart', fields };
  }

  // The bytes of a file as they are, under the content type of the file
  const contentTypes = Object.keys(requestBody.content);
  const firstContent = requestBody.content[contentTypes[0]] || {};
  const firstSchema = resolveReference(spec, firstContent.schema) || {};
  if (firstSchema.format === 'binary') return { kind: 'binary', contentTypes };

  return { kind: 'none' };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------------------------

/** First character lower case: `NewManagedUser` is `newManagedUser`, as the SDK names the property. */
function lowerFirst(text) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** First character upper case: `getWidgets` is `GetWidgets`. */
function upperFirst(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** `partner_id`, `partner-id` and `Partner Id` are `partnerId`: how the TypeScript SDK names a parameter. */
function toCamelCase(text) {
  const words = String(text).split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words
    .map((word, index) => (index === 0 ? lowerFirst(word) : upperFirst(word)))
    .join('')
    .replace(/^([a-z]+)/, (head) => head);
}

/** `managedUserId` and `X-Managed-User-Id` are `managed_user_id` and `x_managed_user_id`. */
function toSnakeCase(text) {
  return String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
}

/** `Managed Users` is `ManagedUsers`, the name an SDK class carries before `Api`. */
function toPascalCase(text) {
  return String(text)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(upperFirst)
    .join('');
}

/** A name compared across languages: `canvas_id`, `canvasId` and `CanvasId` are the same name. */
function toComparableName(text) {
  return String(text).replace(/[^A-Za-z0-9]/g, '').toLowerCase();
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------------------------------------------------------------

function describeParameter(spec, parameter) {
  return {
    name: parameter.name,
    location: parameter.in,
    value: exampleForParameter(spec, parameter),
    kind: classifyParameter(spec, parameter),
    isRequired: parameter.required === true,
  };
}

/**
 * Everything a sample needs, worked out once: the address, the parameters worth showing, the body, and the names the SDKs use.
 *
 * @param {object} spec the parsed OpenAPI description
 * @param {string} method lower case HTTP method
 * @param {string} pathTemplate the path as the description writes it
 * @param {object} pathItem the path item of the description
 * @param {object} operation the operation
 * @param {{ bodyExamples?: Record<string, unknown> }} [options] the bodies the config gives for operations whose body has no structure
 * @returns {object} the call model (see the top of this file)
 */
function buildCallModel(spec, method, pathTemplate, pathItem, operation, options = {}) {
  const upperCaseMethod = method.toUpperCase();
  const parameters = collectParameters(spec, pathItem, operation);
  const accessLevel = operation['x-access-level'] || '';
  const isPublicEmbed = pathTemplate.startsWith('/embed/');
  // The public embed endpoints are served from the root of the host: see openApiOverlay.js
  const baseUrl = isPublicEmbed ? PUBLIC_EMBED_SERVER_URL : PRODUCTION_SERVER_URL;

  const pathParameters = parameters.filter((parameter) => parameter.in === 'path').map((parameter) => describeParameter(spec, parameter));

  // Required query parameters always; optional ones only for a read, only a couple of them, and only of a kind every SDK can write
  const queryParameters = [];
  let optionalQueryParametersShown = 0;
  for (const parameter of parameters.filter((candidate) => candidate.in === 'query')) {
    const described = describeParameter(spec, parameter);
    if (described.isRequired) {
      queryParameters.push(described);
    } else if (upperCaseMethod === 'GET' && SHOWN_PARAMETER_KINDS.has(described.kind) && optionalQueryParametersShown < MOST_OPTIONAL_QUERY_PARAMETERS) {
      optionalQueryParametersShown += 1;
      queryParameters.push(described);
    }
  }

  // The headers that are not the key: shown when required (the Idempotency-Key is its own thing, and `Authorization` is the key)
  const headerParameters = parameters
    .filter((parameter) => parameter.in === 'header')
    .filter((parameter) => !['authorization', IDEMPOTENCY_HEADER_NAME.toLowerCase()].includes(String(parameter.name).toLowerCase()))
    .map((parameter) => describeParameter(spec, parameter))
    .filter((described) => described.isRequired);

  const bodyExamples = options.bodyExamples || {};
  const body = METHODS_WITHOUT_BODY.includes(upperCaseMethod)
    ? { kind: 'none' }
    : describeRequestBody(spec, operation, operation.operationId ? bodyExamples[operation.operationId] : undefined);
  const jsonText = body.kind === 'json' ? JSON.stringify(body.example, null, 2) : null;

  const idempotencyParameter = parameters.find(
    (parameter) => parameter.in === 'header' && String(parameter.name).toLowerCase() === IDEMPOTENCY_HEADER_NAME.toLowerCase(),
  );
  const idempotencyRequired = Boolean(idempotencyParameter && idempotencyParameter.required === true);

  // Every parameter the description has, shown or not: an SDK names them all, and a sample is matched against its signature by name
  const shownParameters = new Set([...pathParameters, ...queryParameters, ...headerParameters].map((parameter) => `${parameter.location}:${parameter.name}`));
  const catalog = parameters.map((parameter) => ({
    ...describeParameter(spec, parameter),
    isShown: shownParameters.has(`${parameter.in}:${parameter.name}`) || (idempotencyRequired && parameter === idempotencyParameter),
  }));
  // The fields of a multipart form are parameters of the SDK method too; the required ones are shown
  if (body.kind === 'multipart') {
    for (const field of body.fields) {
      catalog.push({ name: field.name, location: 'form', value: field.value, kind: field.kind, isRequired: field.isRequired, isShown: field.isRequired, isFile: field.isFile });
    }
  }

  const examplePath = pathTemplate.replace(/\{([^}]+)\}/g, (_match, name) => {
    const found = pathParameters.find((parameter) => parameter.name === name);
    return encodeURIComponent(String(found ? found.value : 'example'));
  });
  const queryString =
    queryParameters.length > 0
      ? '?' + queryParameters.map((parameter) => `${encodeURIComponent(parameter.name)}=${encodeURIComponent(String(parameter.value))}`).join('&')
      : '';


  const operationId = operation.operationId || 'execute';
  const tag = (operation.tags && operation.tags[0]) || 'API';

  // Reasons a typed SDK sample cannot be written with confidence: the sample is left out, and the report says why
  const sdkProblems = [];
  for (const parameter of [...pathParameters, ...queryParameters, ...headerParameters]) {
    if (parameter.isRequired && !SHOWN_PARAMETER_KINDS.has(parameter.kind)) {
      sdkProblems.push(`the required parameter ${parameter.name} is of a kind (${parameter.kind}) the SDK samples do not write`);
    }
  }

  return {
    key: `${upperCaseMethod} ${pathTemplate}`,
    operationId,
    method: upperCaseMethod,
    pathTemplate,
    tag,
    accessLevel,
    takesKey: accessLevel !== 'public',
    baseUrl,
    isPublicEmbed,
    url: `${baseUrl}${examplePath}${queryString}`,
    pathParameters,
    queryParameters,
    headerParameters,
    catalog,
    body,
    jsonText,
    idempotencyRequired,
    sdkProblems,
  };
}

/** The call models of every operation of a description that has a page, in the order of the description. */
function buildCallModels(spec, options = {}) {
  const models = [];
  for (const operation of listSpecOperations(spec)) {
    if (operation.isExcluded) continue;
    const pathItem = spec.paths[operation.path];
    const operationNode = pathItem[operation.method.toLowerCase()];
    models.push(buildCallModel(spec, operation.method.toLowerCase(), operation.path, pathItem, operationNode, options));
  }
  return models;
}

module.exports = {
  EXAMPLE_UUID,
  IDEMPOTENCY_HEADER_NAME,
  SHOWN_PARAMETER_KINDS,
  buildCallModel,
  buildCallModels,
  classifyParameter,
  collectDateTimePaths,
  collectParameters,
  describeRequestBody,
  exampleForParameter,
  exampleForSchema,
  isGivenExampleUsable,
  lowerFirst,
  resolveReference,
  toCamelCase,
  toComparableName,
  toPascalCase,
  toSnakeCase,
  upperFirst,
};
