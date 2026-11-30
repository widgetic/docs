'use strict';

const { lowerFirst } = require('../callModel');
const { writePhpStringLiteral } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, formatCall, getBodyType, getBodyVariableName, getBoundValue, isBoundParameterShown } = require('./shared');

const INDENT_UNIT = '    ';
const PACKAGE_NAMESPACE = 'WidgeticApi';

/** A value of a plain parameter as PHP writes it. */
function writePhpScalar(value) {
  if (typeof value === 'string') return writePhpStringLiteral(value);
  return String(value);
}

/**
 * The PHP sample: `WidgeticApi`. Every parameter is passed by name (PHP 8), so the optional ones the sample does not show are left
 * out. The body is the JSON, turned into the model by the SDK's `ObjectSerializer`: a model made from an array takes the names of its
 * PHP properties, not the names of the JSON, and the serializer reads the JSON as the API writes it.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK documents say about the call
 * @returns {string}
 */
function renderPhp(model, context) {
  const signature = context.signatures.php;
  if (!signature) throw new SampleUnavailableError('the PHP SDK documents do not describe this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the PHP SDK takes a file sent as the body without a content type of its own');

  const boundParameters = bindSdkParameters(model, signature.names, 'PHP');
  const uses = new Set([`${PACKAGE_NAMESPACE}\\Api\\${signature.apiClassName}`, `${PACKAGE_NAMESPACE}\\Configuration`]);
  const bodySetupLines = [];

  const argumentTexts = boundParameters.filter(isBoundParameterShown).map((boundParameter) => {
    const boundValue = getBoundValue(boundParameter, model);
    let valueText;
    if (boundValue.kind === 'body') {
      const bodyType = getBodyType(signature, boundParameter.sdkName, 'PHP');
      const bodyVariableName = `$${getBodyVariableName(bodyType)}`;
      bodySetupLines.push(`${bodyVariableName}Json = ${writePhpStringLiteral(model.jsonText)};`);
      if (bodyType.isModel) {
        uses.add(`${PACKAGE_NAMESPACE}\\ObjectSerializer`);
        uses.add(`${PACKAGE_NAMESPACE}\\Model\\${bodyType.name}`);
        bodySetupLines.push(`${bodyVariableName} = ObjectSerializer::deserialize(json_decode(${bodyVariableName}Json), ${bodyType.name}::class);`);
      } else if (bodyType.name === 'object') {
        bodySetupLines.push(`${bodyVariableName} = json_decode(${bodyVariableName}Json);`);
      } else if (bodyType.name === 'array<string,mixed>') {
        bodySetupLines.push(`${bodyVariableName} = json_decode(${bodyVariableName}Json, true);`);
      } else {
        throw new SampleUnavailableError(`the PHP SDK takes a body of the type ${bodyType.name}, which the generator does not know how to write`);
      }
      valueText = bodyVariableName;
    } else if (boundValue.kind === 'idempotency') {
      valueText = 'bin2hex(random_bytes(16))';
    } else if (boundValue.kind === 'file') {
      valueText = "new \\SplFileObject('./path/to/file')";
    } else {
      valueText = writePhpScalar(boundValue.value);
    }
    return `${boundParameter.sdkName}: ${valueText}`;
  });

  const instanceName = `$${lowerFirst(signature.apiClassName)}`;
  const configurationLine = model.takesKey
    ? `$config = Configuration::getDefaultConfiguration()->setAccessToken(getenv('${API_KEY_ENVIRONMENT_VARIABLE}'));`
    : `$config = Configuration::getDefaultConfiguration()->setHost('${model.baseUrl}');`;

  const callStart = context.returnsValue ? `$result = ${instanceName}->${signature.methodName}` : `${instanceName}->${signature.methodName}`;
  const lines = [
    '<?php',
    '',
    "require_once __DIR__ . '/vendor/autoload.php';",
    '',
    ...[...uses].sort().map((className) => `use ${className};`),
    '',
    configurationLine,
    `${instanceName} = new ${signature.apiClassName}(new GuzzleHttp\\Client(), $config);`,
    ...(bodySetupLines.length > 0 ? ['', ...bodySetupLines] : []),
    '',
    formatCall(callStart, argumentTexts, '', INDENT_UNIT, { suffix: ';', hasTrailingComma: true }),
  ];
  if (context.returnsValue) lines.push('print_r($result);');
  return lines.join('\n');
}

module.exports = { PACKAGE_NAMESPACE, renderPhp };
