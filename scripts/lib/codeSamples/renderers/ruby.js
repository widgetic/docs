'use strict';

const { toSnakeCase } = require('../callModel');
const { writeRubyLiteral, writeRubyString } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, formatCall, getBoundValue, isBoundParameterShown } = require('./shared');

const INDENT_UNIT = '  ';
const PACKAGE_REQUIRE = 'api-sdk-rb';
const PACKAGE_MODULE = 'ApiSdkRb';

/** How Ruby writes a value of a bound parameter, at the indentation the argument has. */
function writeRubyValue(boundValue, indentLevel) {
  if (boundValue.kind === 'body') return writeRubyLiteral(boundValue.value, indentLevel);
  if (boundValue.kind === 'idempotency') return 'SecureRandom.uuid';
  if (boundValue.kind === 'file') return `File.new(${writeRubyString('./path/to/file')})`;
  return writeRubyLiteral(boundValue.value, indentLevel);
}

/**
 * The Ruby sample: `api-sdk-rb`. The required parameters are positional, in the order of the SDK; the optional ones go in a hash, as the
 * last argument, under the keys the SDK documents show. The body is a hash with the keys of the JSON.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK documents say about the call
 * @returns {string}
 */
function renderRuby(model, context) {
  const signature = context.signatures.ruby;
  if (!signature) throw new SampleUnavailableError('the Ruby SDK documents do not describe this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the Ruby SDK takes a file sent as the body without a content type of its own');

  const requiredNames = signature.names;
  const optionalNames = signature.optionalNames || [];
  const boundParameters = bindSdkParameters(model, [...requiredNames, ...optionalNames], 'Ruby');

  // The required ones are arguments; the optional ones that the sample shows are the keys of the last argument
  const positionalTexts = boundParameters
    .slice(0, requiredNames.length)
    .filter(isBoundParameterShown)
    .map((boundParameter) => writeRubyValue(getBoundValue(boundParameter, model), 1));

  // The optional ones are keywords of the last argument, which the SDK takes as one hash: `get_widgets(page: 1, size: 20)`
  const optionalTexts = boundParameters
    .slice(requiredNames.length)
    .filter(isBoundParameterShown)
    .map((boundParameter) => {
      const boundValue = getBoundValue(boundParameter, model);
      if (boundValue.kind === 'file' || boundValue.kind === 'idempotency') {
        throw new SampleUnavailableError('an optional file or key in the options hash is not written');
      }
      // The key is written as the SDK has it (`_until` for `until`)
      return `${boundParameter.sdkName}: ${writeRubyLiteral(boundValue.value, 1)}`;
    });
  const argumentTexts = [...positionalTexts, ...optionalTexts];

  const instanceName = toSnakeCase(signature.apiClassName);
  const requireLines = model.idempotencyRequired ? ["require 'securerandom'"] : [];
  requireLines.push(`require '${PACKAGE_REQUIRE}'`);

  const configureLines = model.takesKey
    ? [`${PACKAGE_MODULE}.configure do |config|`, `${INDENT_UNIT}config.access_token = ENV['${API_KEY_ENVIRONMENT_VARIABLE}']`, 'end']
    : [`${PACKAGE_MODULE}.configure do |config|`, `${INDENT_UNIT}config.host = '${new URL(model.baseUrl).host}'`, `${INDENT_UNIT}config.base_path = ''`, 'end'];

  const callStart = context.returnsValue ? `result = ${instanceName}.${signature.methodName}` : `${instanceName}.${signature.methodName}`;
  const lines = [
    ...requireLines,
    '',
    ...configureLines,
    '',
    `${instanceName} = ${PACKAGE_MODULE}::${signature.apiClassName}.new`,
    '',
    formatCall(callStart, argumentTexts, '', INDENT_UNIT),
  ];
  if (context.returnsValue) lines.push('puts result');
  return lines.join('\n');
}

module.exports = { PACKAGE_MODULE, PACKAGE_REQUIRE, renderRuby };
