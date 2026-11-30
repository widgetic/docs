'use strict';

const { lowerFirst } = require('../callModel');
const { writeCSharpRawString } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, formatCall, getBodyType, getBodyVariableName, getBoundValue, isBoundParameterShown } = require('./shared');

const INDENT_UNIT = '    ';
const PACKAGE_NAMESPACE = 'Widgetic.ApiSdk.Cs';

/** A value of a plain parameter as C# writes it. */
function writeCSharpScalar(value, parameterKind) {
  if (parameterKind === 'uuid') return `Guid.Parse(${JSON.stringify(String(value))})`;
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

/** The namespaces of `System` first, then the others in alphabetical order, as C# files list them. */
function sortUsings(namespaceNames) {
  const isSystem = (namespaceName) => namespaceName === 'System' || namespaceName.startsWith('System.');
  return [...namespaceNames].sort((first, second) => {
    if (isSystem(first) !== isSystem(second)) return isSystem(first) ? -1 : 1;
    return first.localeCompare(second);
  });
}

/**
 * The C# sample: `Widgetic.ApiSdk.Cs`. Every parameter is passed by name, so the optional ones the sample does not show are left out.
 * The body is the JSON as a raw string, turned into the model with Newtonsoft.Json, which the SDK itself uses.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK documents say about the call
 * @returns {string}
 */
function renderCSharp(model, context) {
  const signature = context.signatures.csharp;
  if (!signature) throw new SampleUnavailableError('the C# SDK documents do not describe this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the C# SDK takes a file sent as the body without a content type of its own');

  const boundParameters = bindSdkParameters(model, signature.names, 'C#');
  const usings = new Set(['System', `${PACKAGE_NAMESPACE}.Api`, `${PACKAGE_NAMESPACE}.Client`]);
  const bodySetupLines = [];

  const argumentTexts = boundParameters.filter(isBoundParameterShown).map((boundParameter) => {
    const boundValue = getBoundValue(boundParameter, model);
    let valueText;
    if (boundValue.kind === 'body') {
      usings.add('Newtonsoft.Json');
      const bodyType = getBodyType(signature, boundParameter.sdkName, 'C#');
      const bodyVariableName = getBodyVariableName(bodyType);
      // The type to read the JSON into: the model of the SDK, or the type of a body of any shape
      let deserializedType;
      if (bodyType.isModel) {
        usings.add(`${PACKAGE_NAMESPACE}.Model`);
        deserializedType = bodyType.name;
      } else if (bodyType.name === 'Object') {
        deserializedType = 'object';
      } else if (bodyType.name === 'Dictionary<string, Object>') {
        usings.add('System.Collections.Generic');
        deserializedType = 'Dictionary<string, object>';
      } else {
        throw new SampleUnavailableError(`the C# SDK takes a body of the type ${bodyType.name}, which the generator does not know how to write`);
      }
      bodySetupLines.push(`var ${bodyVariableName} = JsonConvert.DeserializeObject<${deserializedType}>(${writeCSharpRawString(model.jsonText, INDENT_UNIT)})!;`);
      valueText = bodyVariableName;
    } else if (boundValue.kind === 'idempotency') {
      valueText = 'Guid.NewGuid().ToString()';
    } else if (boundValue.kind === 'file') {
      valueText = 'System.IO.File.OpenRead("./path/to/file")';
    } else {
      valueText = writeCSharpScalar(boundValue.value, boundValue.parameterKind);
    }
    return `${boundParameter.sdkName}: ${valueText}`;
  });

  const instanceName = lowerFirst(signature.apiClassName);
  const configurationLines = model.takesKey
    ? ['var configuration = new Configuration', '{', `${INDENT_UNIT}AccessToken = Environment.GetEnvironmentVariable("${API_KEY_ENVIRONMENT_VARIABLE}")!,`, '};']
    : ['var configuration = new Configuration', '{', `${INDENT_UNIT}BasePath = "${model.baseUrl}",`, '};'];

  const callStart = context.returnsValue ? `var result = ${instanceName}.${signature.methodName}` : `${instanceName}.${signature.methodName}`;
  const lines = [
    ...sortUsings([...usings]).map((namespaceName) => `using ${namespaceName};`),
    '',
    ...configurationLines,
    `var ${instanceName} = new ${signature.apiClassName}(configuration);`,
    ...(bodySetupLines.length > 0 ? ['', ...bodySetupLines] : []),
    '',
    formatCall(callStart, argumentTexts, '', INDENT_UNIT, { suffix: ';' }),
  ];
  if (context.returnsValue) lines.push('Console.WriteLine(result);');
  return lines.join('\n');
}

module.exports = { PACKAGE_NAMESPACE, renderCSharp };
