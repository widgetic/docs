'use strict';

/**
 * What every language renderer shares: the name of the environment variable, the way an SDK signature is matched to the parameters of
 * a call, and the error a renderer raises when it cannot write a sample it can vouch for.
 */

const { IDEMPOTENCY_HEADER_NAME, lowerFirst, toComparableName } = require('../callModel');

/** The environment variable every sample reads the key from. */
const API_KEY_ENVIRONMENT_VARIABLE = 'WIDGETIC_API_KEY';

/** How wide a line of a sample may get before its arguments are put on a line each. */
const MOST_CALL_LINE_WIDTH = 88;

/**
 * Raised by a renderer that cannot write a correct sample for a call (the SDK names a parameter the description does not, the body is a
 * file the SDK takes in a way the generator does not know). The sample is left out and the report says why; any other error is a bug.
 */
class SampleUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SampleUnavailableError';
  }
}

/** Whether a catalog entry is the `Idempotency-Key` header. */
function isIdempotencyEntry(catalogEntry) {
  return Boolean(catalogEntry) && catalogEntry.location === 'header' && String(catalogEntry.name).toLowerCase() === IDEMPOTENCY_HEADER_NAME.toLowerCase();
}

/**
 * Matches the parameters of an SDK method to the parameters and the body of the call, by name (`canvas_id`, `canvasId` and `CanvasId`
 * are one name). A name that matches no parameter is the body, once; anything else is a mismatch, and no sample is written.
 *
 * @param {object} model the call model
 * @param {string[]} sdkNames the parameter names as the SDK writes them, in the order it takes them
 * @param {string} languageId the language, for the message of a mismatch
 * @returns {Array<{ sdkName: string, role: 'path'|'query'|'header'|'body', catalogEntry: object|null }>}
 */
function bindSdkParameters(model, sdkNames, languageId) {
  const catalogByName = new Map(model.catalog.map((catalogEntry) => [toComparableName(catalogEntry.name), catalogEntry]));
  const boundParameters = [];
  let isBodyBound = false;

  for (const sdkName of sdkNames) {
    // A generator renames a parameter that is a reserved word of the language: `from` is `var_from` in Python, `_file` in Java
    const comparableName = toComparableName(sdkName);
    const catalogEntry = catalogByName.get(comparableName) || (comparableName.startsWith('var') ? catalogByName.get(comparableName.slice('var'.length)) : undefined);
    if (catalogEntry) {
      boundParameters.push({ sdkName, role: catalogEntry.location, catalogEntry });
      continue;
    }
    if (model.body.kind === 'json' && !isBodyBound) {
      boundParameters.push({ sdkName, role: 'body', catalogEntry: null });
      isBodyBound = true;
      continue;
    }
    throw new SampleUnavailableError(`the ${languageId} SDK takes a parameter ${sdkName} that ${model.operationId} does not have`);
  }

  // Everything the sample shows has to have a place in the call
  for (const catalogEntry of model.catalog) {
    if (catalogEntry.isShown && !boundParameters.some((bound) => bound.catalogEntry === catalogEntry)) {
      throw new SampleUnavailableError(`the ${languageId} SDK has no parameter for ${catalogEntry.name} of ${model.operationId}`);
    }
  }
  if (model.body.kind === 'json' && !isBodyBound) {
    throw new SampleUnavailableError(`the ${languageId} SDK has no parameter for the body of ${model.operationId}`);
  }

  return boundParameters;
}

/**
 * The type the SDK of a language gives the body, as its own documents write it: the name of its model (the models are named differently
 * from one language to the next: Go's `CreateCompositionRequest` is `NewComposition` elsewhere), or the type of a body of any shape
 * (`Object`, `Map<String, Object>`, `map[string]interface{}`).
 *
 * @param {object} signature the signature of the call in that language
 * @param {string} sdkName the name of the body parameter in the SDK (Go's setter is capitalised, its documents are not)
 * @param {string} languageLabel the language, for the message
 * @returns {{ isModel: boolean, name: string }} `name` is the model, or the type text of a body that is not a model
 */
function getBodyType(signature, sdkName, languageLabel) {
  const types = signature.types || {};
  const type = types[sdkName] || types[lowerFirst(sdkName)];
  if (!type) throw new SampleUnavailableError(`the ${languageLabel} SDK documents do not give the type of the body ${sdkName}`);
  return type.model ? { isModel: true, name: type.model } : { isModel: false, name: type.scalar };
}

/** The name a sample gives the variable that holds the body: the model's name in camelCase, `body` when it has none. */
function getBodyVariableName(bodyType) {
  return bodyType.isModel ? lowerFirst(bodyType.name) : 'body';
}

/**
 * A copy of a value where the strings at the given paths (see `collectDateTimePaths`) are replaced by what `makeReplacement` writes
 * for them. The original is left as it is.
 */
function replaceValuesAtPaths(value, paths, makeReplacement) {
  const copiedValue = JSON.parse(JSON.stringify(value));
  for (const valuePath of paths) {
    if (valuePath.length === 0) continue;
    let parent = copiedValue;
    for (const segment of valuePath.slice(0, -1)) parent = parent === null || parent === undefined ? undefined : parent[segment];
    const lastSegment = valuePath[valuePath.length - 1];
    if (parent !== null && parent !== undefined && typeof parent[lastSegment] === 'string') parent[lastSegment] = makeReplacement(parent[lastSegment]);
  }
  return copiedValue;
}

/**
 * What a sample writes for a bound parameter: the JSON body, a key of its own, a file, or a plain value. The renderer writes it in the
 * way its language does.
 *
 * @returns {{ kind: 'body', value: unknown } | { kind: 'idempotency' } | { kind: 'file' } | { kind: 'scalar', value: unknown, parameterKind: string }}
 */
function getBoundValue(boundParameter, model) {
  if (boundParameter.role === 'body') return { kind: 'body', value: model.body.example };
  const catalogEntry = boundParameter.catalogEntry;
  if (isIdempotencyEntry(catalogEntry)) return { kind: 'idempotency' };
  if (catalogEntry.isFile) return { kind: 'file' };
  return { kind: 'scalar', value: catalogEntry.value, parameterKind: catalogEntry.kind };
}

/** Whether the sample should show the value of a bound parameter: the body always, the others when the model shows them. */
function isBoundParameterShown(boundParameter) {
  return boundParameter.role === 'body' || Boolean(boundParameter.catalogEntry && boundParameter.catalogEntry.isShown);
}

/**
 * Writes a call: on one line when it is short and has no multi-line argument, one argument a line otherwise.
 *
 * @param {string} callStart everything up to the opening bracket, `result = api.get_widgets`
 * @param {string[]} argumentTexts the arguments; one may span lines (it starts at the indentation of the arguments)
 * @param {string} indentation the indentation of the call
 * @param {string} indentUnit one level of indentation
 * @param {object} [options] `closingBracket` (default `)`), `openingBracket` (default `(`), `hasTrailingComma`, `suffix` (default none)
 * @returns {string}
 */
function formatCall(callStart, argumentTexts, indentation, indentUnit, options = {}) {
  const { openingBracket = '(', closingBracket = ')', hasTrailingComma = false, suffix = '' } = options;
  if (argumentTexts.length === 0) return `${indentation}${callStart}${openingBracket}${closingBracket}${suffix}`;

  const oneLineText = `${indentation}${callStart}${openingBracket}${argumentTexts.join(', ')}${closingBracket}${suffix}`;
  if (!argumentTexts.some((text) => text.includes('\n')) && oneLineText.length <= MOST_CALL_LINE_WIDTH) return oneLineText;

  const argumentIndentation = `${indentation}${indentUnit}`;
  const argumentLines = argumentTexts.map((text) => `${argumentIndentation}${text}`).join(',\n');
  return `${indentation}${callStart}${openingBracket}\n${argumentLines}${hasTrailingComma ? ',' : ''}\n${indentation}${closingBracket}${suffix}`;
}

module.exports = {
  API_KEY_ENVIRONMENT_VARIABLE,
  MOST_CALL_LINE_WIDTH,
  SampleUnavailableError,
  bindSdkParameters,
  formatCall,
  getBodyType,
  getBodyVariableName,
  getBoundValue,
  isBoundParameterShown,
  isIdempotencyEntry,
  replaceValuesAtPaths,
};
