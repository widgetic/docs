'use strict';

const { writeGoStringLiteral } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, getBodyType, getBodyVariableName, getBoundValue, isBoundParameterShown } = require('./shared');

const MODULE_PATH = 'github.com/widgetic/api-sdk-go';
const PACKAGE_ALIAS = 'widgetic';
const UUID_MODULE_PATH = 'github.com/google/uuid';

/** A value of a plain parameter as Go writes it: a string for a uuid too, as the SDK takes it. */
function writeGoScalar(value) {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

/**
 * The Go sample: `github.com/widgetic/api-sdk-go`. The key rides in the context, the call is a chain: the path parameters go in the
 * method, every other parameter and the body is a setter, then `Execute()`. The body is the JSON, read into the model of the SDK.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK documents say about the call
 * @returns {string}
 */
function renderGo(model, context) {
  const signature = context.signatures.go;
  if (!signature) throw new SampleUnavailableError('the Go SDK documents do not describe this call');
  if (model.body.kind === 'binary') throw new SampleUnavailableError('the Go SDK takes a file sent as the body without a content type of its own');

  const pathNames = signature.names;
  const setterNames = signature.setterNames || [];
  const boundParameters = bindSdkParameters(model, [...pathNames, ...setterNames], 'Go');

  const standardImports = new Set(['context', 'fmt', 'os']);
  const thirdPartyImports = new Set([`${PACKAGE_ALIAS} "${MODULE_PATH}"`]);
  const setupLines = [];
  const pathArgumentTexts = [];
  const setterTexts = [];
  let hasOpenedFile = false;

  boundParameters.forEach((boundParameter, index) => {
    if (!isBoundParameterShown(boundParameter)) return;
    const boundValue = getBoundValue(boundParameter, model);
    let valueText;

    if (boundValue.kind === 'body') {
      standardImports.add('encoding/json');
      standardImports.add('log');
      // The model is the one the Go SDK has for this call (its names differ from the other SDKs'); a body of any shape is a map
      const bodyType = getBodyType(signature, boundParameter.sdkName, 'Go');
      const bodyVariableName = getBodyVariableName(bodyType);
      setupLines.push(
        `\t${bodyVariableName}JSON := ${writeGoStringLiteral(model.jsonText)}`,
        `\tvar ${bodyVariableName} ${bodyType.isModel ? `${PACKAGE_ALIAS}.${bodyType.name}` : bodyType.name}`,
        `\tif err := json.Unmarshal([]byte(${bodyVariableName}JSON), &${bodyVariableName}); err != nil {`,
        '\t\tlog.Fatal(err)',
        '\t}',
        '',
      );
      valueText = bodyVariableName;
    } else if (boundValue.kind === 'idempotency') {
      thirdPartyImports.add(`"${UUID_MODULE_PATH}"`);
      valueText = 'uuid.NewString()';
    } else if (boundValue.kind === 'file') {
      standardImports.add('log');
      hasOpenedFile = true;
      setupLines.push('\tfile, err := os.Open("./path/to/file")', '\tif err != nil {', '\t\tlog.Fatal(err)', '\t}', '\tdefer file.Close()', '');
      valueText = 'file';
    } else {
      valueText = writeGoScalar(boundValue.value);
    }

    if (index < pathNames.length) pathArgumentTexts.push(valueText);
    else setterTexts.push(`.${setterNames[index - pathNames.length]}(${valueText})`);
  });

  const contextText = model.takesKey ? `context.WithValue(context.Background(), ${PACKAGE_ALIAS}.ContextAccessToken, os.Getenv("${API_KEY_ENVIRONMENT_VARIABLE}"))` : 'context.Background()';
  const configurationLines = model.takesKey
    ? [`\tclient := ${PACKAGE_ALIAS}.NewAPIClient(${PACKAGE_ALIAS}.NewConfiguration())`]
    : [
        `\tconfiguration := ${PACKAGE_ALIAS}.NewConfiguration()`,
        `\tconfiguration.Servers = ${PACKAGE_ALIAS}.ServerConfigurations{{URL: "${model.baseUrl}"}}`,
        `\tclient := ${PACKAGE_ALIAS}.NewAPIClient(configuration)`,
      ];

  const methodArguments = ['ctx', ...pathArgumentTexts].join(', ');
  const chainText = `client.${signature.apiClassName}.${signature.methodName}(${methodArguments})${setterTexts.join('')}.Execute()`;
  // `err` exists already when a file was opened, and `:=` needs a new name on its left
  const assignmentOperator = !context.returnsValue && hasOpenedFile ? '=' : ':=';
  const assignment = context.returnsValue ? 'result, _, err' : '_, err';

  // A long chain breaks before each setter, as gofmt leaves it
  const callLines = [];
  if (`\t${assignment} ${assignmentOperator} ${chainText}`.length <= 100 || setterTexts.length === 0) {
    callLines.push(`\t${assignment} ${assignmentOperator} ${chainText}`);
  } else {
    callLines.push(`\t${assignment} ${assignmentOperator} client.${signature.apiClassName}.${signature.methodName}(${methodArguments}).`);
    setterTexts.forEach((setterText) => callLines.push(`\t\t${setterText.slice(1)}.`));
    callLines.push('\t\tExecute()');
  }

  const lines = [
    'package main',
    '',
    'import (',
    ...[...standardImports].sort().map((importName) => `\t"${importName}"`),
    '',
    ...[...thirdPartyImports].sort().map((importLine) => `\t${importLine}`),
    ')',
    '',
    'func main() {',
    `\tctx := ${contextText}`,
    ...configurationLines,
    '',
    ...setupLines,
    ...callLines,
    '\tif err != nil {',
    '\t\tfmt.Fprintln(os.Stderr, err)',
    '\t\tos.Exit(1)',
    '\t}',
  ];
  if (context.returnsValue) lines.push('\tfmt.Println(result)');
  lines.push('}');
  return lines.join('\n');
}

module.exports = { MODULE_PATH, PACKAGE_ALIAS, renderGo };
