'use strict';

const { lowerFirst } = require('../callModel');
const { writeJavaTextBlock } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, formatCall, getBodyType, getBodyVariableName, getBoundValue } = require('./shared');

const INDENT_UNIT = '    ';
const PACKAGE_ROOT = 'com.widgetic.api';
const CLASS_NAME = 'Example';

/** A value of a plain parameter as Java writes it. */
function writeJavaScalar(value, parameterKind) {
  if (parameterKind === 'uuid') return `UUID.fromString(${JSON.stringify(String(value))})`;
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

/**
 * The Java sample: `com.widgetic.api`. A Java method takes every parameter in order, so the optional ones the sample does not show are
 * `null`. The body is the JSON as a text block, turned into the model by the SDK's own `JSON.deserialize`.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK documents say about the call
 * @returns {string}
 */
function renderJava(model, context) {
  const signature = context.signatures.java;
  if (!signature) throw new SampleUnavailableError('the Java SDK documents do not describe this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the Java SDK takes a file sent as the body without a content type of its own');

  const boundParameters = bindSdkParameters(model, signature.names, 'Java');
  const imports = new Set([`${PACKAGE_ROOT}.ApiClient`, `${PACKAGE_ROOT}.ApiException`, `${PACKAGE_ROOT}.Configuration`, `${PACKAGE_ROOT}.api.${signature.apiClassName}`]);
  const bodySetupLines = [];

  const argumentTexts = boundParameters.map((boundParameter) => {
    const isShown = boundParameter.role === 'body' || boundParameter.catalogEntry.isShown;
    if (!isShown) return 'null';

    const boundValue = getBoundValue(boundParameter, model);
    if (boundValue.kind === 'body') {
      const bodyType = getBodyType(signature, boundParameter.sdkName, 'Java');
      const bodyVariableName = getBodyVariableName(bodyType);
      const callIndentation = INDENT_UNIT.repeat(2);
      imports.add(`${PACKAGE_ROOT}.JSON`);
      bodySetupLines.push(`${callIndentation}String ${bodyVariableName}Json = ${writeJavaTextBlock(model.jsonText, INDENT_UNIT.repeat(4))};`);
      if (bodyType.isModel) {
        imports.add(`${PACKAGE_ROOT}.model.${bodyType.name}`);
        bodySetupLines.push(`${callIndentation}${bodyType.name} ${bodyVariableName} = JSON.deserialize(${bodyVariableName}Json, ${bodyType.name}.class);`);
      } else if (bodyType.name === 'Object') {
        bodySetupLines.push(`${callIndentation}Object ${bodyVariableName} = JSON.deserialize(${bodyVariableName}Json, Object.class);`);
      } else if (bodyType.name === 'Map<String, Object>') {
        imports.add('com.google.gson.reflect.TypeToken');
        imports.add('java.util.Map');
        bodySetupLines.push(`${callIndentation}Map<String, Object> ${bodyVariableName} = JSON.deserialize(${bodyVariableName}Json, new TypeToken<Map<String, Object>>() {}.getType());`);
      } else {
        throw new SampleUnavailableError(`the Java SDK takes a body of the type ${bodyType.name}, which the generator does not know how to write`);
      }
      return bodyVariableName;
    }
    if (boundValue.kind === 'idempotency') {
      imports.add('java.util.UUID');
      return 'UUID.randomUUID().toString()';
    }
    if (boundValue.kind === 'file') {
      imports.add('java.io.File');
      return 'new File("./path/to/file")';
    }
    if (boundValue.parameterKind === 'uuid') imports.add('java.util.UUID');
    return writeJavaScalar(boundValue.value, boundValue.parameterKind);
  });

  const instanceName = lowerFirst(signature.apiClassName);
  const callIndentation = INDENT_UNIT.repeat(2);
  const callStart = context.returnsValue ? `var result = ${instanceName}.${signature.methodName}` : `${instanceName}.${signature.methodName}`;

  const clientLines = [
    `${callIndentation}ApiClient client = Configuration.getDefaultApiClient();`,
    model.takesKey
      ? `${callIndentation}client.setBearerToken(System.getenv("${API_KEY_ENVIRONMENT_VARIABLE}"));`
      : `${callIndentation}client.setBasePath("${model.baseUrl}");`,
  ];

  const bodyLines = [
    ...clientLines,
    '',
    `${callIndentation}${signature.apiClassName} ${instanceName} = new ${signature.apiClassName}(client);`,
    ...(bodySetupLines.length > 0 ? ['', ...bodySetupLines] : []),
    '',
    formatCall(callStart, argumentTexts, callIndentation, INDENT_UNIT, { suffix: ';' }),
  ];
  if (context.returnsValue) bodyLines.push(`${callIndentation}System.out.println(result);`);

  const importLines = [...imports].sort().map((importName) => `import ${importName};`);
  return [
    ...importLines,
    '',
    `public class ${CLASS_NAME} {`,
    `${INDENT_UNIT}public static void main(String[] args) throws ApiException {`,
    ...bodyLines,
    `${INDENT_UNIT}}`,
    '}',
  ].join('\n');
}

module.exports = { CLASS_NAME, PACKAGE_ROOT, renderJava };
