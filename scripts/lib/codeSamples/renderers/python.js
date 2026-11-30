'use strict';

const { toSnakeCase } = require('../callModel');
const { quoteWithDoubleQuotes, writePythonLiteral } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, formatCall, getBoundValue, isBoundParameterShown } = require('./shared');

const INDENT_UNIT = '    ';
const PACKAGE_MODULE = 'api_sdk_py';

/**
 * The Python sample: `api_sdk_py`, whose methods take every parameter by keyword, under the names of the SDK (read from its documents).
 * The body is a dict with the keys of the JSON: the methods validate it into the model. A file is given as the path of the file, which
 * the SDK reads.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK documents say about the call
 * @returns {string}
 */
function renderPython(model, context) {
  const signature = context.signatures.python;
  if (!signature) throw new SampleUnavailableError('the Python SDK documents do not describe this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the Python SDK takes a file sent as the body without a content type of its own');

  const boundParameters = bindSdkParameters(model, signature.names, 'Python');
  const instanceName = toSnakeCase(signature.apiClassName);

  // Each argument is `name=value`, the value written at the indentation the call has inside `with`
  const argumentTexts = boundParameters.filter(isBoundParameterShown).map((boundParameter) => {
    const boundValue = getBoundValue(boundParameter, model);
    let valueText;
    if (boundValue.kind === 'body') valueText = writePythonLiteral(boundValue.value, 2);
    else if (boundValue.kind === 'idempotency') valueText = 'str(uuid.uuid4())';
    else if (boundValue.kind === 'file') valueText = quoteWithDoubleQuotes('./path/to/file');
    else valueText = writePythonLiteral(boundValue.value, 2);
    return `${boundParameter.sdkName}=${valueText}`;
  });

  const importLines = [];
  if (model.takesKey) importLines.push('import os');
  if (model.idempotencyRequired) importLines.push('import uuid');
  if (importLines.length > 0) importLines.push('');
  importLines.push(`import ${PACKAGE_MODULE}`);

  const configurationArgument = model.takesKey ? `access_token=os.environ["${API_KEY_ENVIRONMENT_VARIABLE}"]` : `host=${quoteWithDoubleQuotes(model.baseUrl)}`;
  const callStart = context.returnsValue ? `result = ${instanceName}.${signature.methodName}` : `${instanceName}.${signature.methodName}`;

  const lines = [
    ...importLines,
    '',
    `configuration = ${PACKAGE_MODULE}.Configuration(${configurationArgument})`,
    '',
    `with ${PACKAGE_MODULE}.ApiClient(configuration) as api_client:`,
    `${INDENT_UNIT}${instanceName} = ${PACKAGE_MODULE}.${signature.apiClassName}(api_client)`,
    formatCall(callStart, argumentTexts, INDENT_UNIT, INDENT_UNIT, { hasTrailingComma: true }),
  ];
  if (context.returnsValue) lines.push(`${INDENT_UNIT}print(result)`);
  return lines.join('\n');
}

module.exports = { PACKAGE_MODULE, renderPython };
