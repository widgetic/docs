'use strict';

const { lowerFirst } = require('../callModel');
const { codeExpression, writeTypeScriptLiteral } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE, SampleUnavailableError, bindSdkParameters, getBoundValue, isBoundParameterShown, replaceValuesAtPaths } = require('./shared');

const PACKAGE_NAME = '@widgetic/api-sdk-ts';

/**
 * The TypeScript sample: `@widgetic/api-sdk-ts`, whose API classes take the key as a string and whose methods take one request object.
 *
 * The names come from the source of the SDK (see `readTypeScriptSignatures`): the request object has the properties of the request
 * interface of the method, the body under the name of its model (`newWidget`), or `requestBody` when the body has no model. A date in
 * the body is a `Date` there, not the text. The samples are type-checked against the SDK by `npm run check-code-samples`.
 *
 * @param {object} model the call model
 * @param {{ signatures: object, returnsValue: boolean }} context what the SDK says about the call
 * @returns {string}
 */
function renderTypeScript(model, context) {
  const signature = context.signatures.typescript;
  if (!signature) throw new SampleUnavailableError('the source of the TypeScript SDK does not describe this call');
  if (model.body.kind === 'binary') {
    throw new SampleUnavailableError('the TypeScript SDK takes a file sent as the body without a content type of its own');
  }

  const boundParameters = bindSdkParameters(model, signature.names, 'TypeScript');
  const apiClassName = signature.apiClassName;
  const instanceName = lowerFirst(apiClassName);
  const imports = new Set();
  const requestEntries = {};

  // The properties in the order of the request interface of the SDK
  for (const boundParameter of boundParameters.filter(isBoundParameterShown)) {
    const boundValue = getBoundValue(boundParameter, model);
    if (boundValue.kind === 'body') {
      // A date is a `Date` for the SDK: the JSON text becomes `new Date('…')`
      requestEntries[boundParameter.sdkName] = replaceValuesAtPaths(boundValue.value, model.body.dateTimePaths || [], (dateText) => codeExpression(`new Date('${dateText}')`));
    } else if (boundValue.kind === 'idempotency') {
      imports.add("import { randomUUID } from 'node:crypto';");
      requestEntries[boundParameter.sdkName] = codeExpression('randomUUID()');
    } else if (boundValue.kind === 'file') {
      imports.add("import { openAsBlob } from 'node:fs';");
      requestEntries[boundParameter.sdkName] = codeExpression("await openAsBlob('./path/to/file')");
    } else {
      requestEntries[boundParameter.sdkName] = boundValue.value;
    }
  }

  const importLines = [`import { ${[apiClassName, ...(model.takesKey ? [] : ['Configuration'])].sort().join(', ')} } from '${PACKAGE_NAME}';`, ...[...imports].sort()];

  const constructorArgument = model.takesKey ? `process.env.${API_KEY_ENVIRONMENT_VARIABLE}!` : `new Configuration({ basePath: '${model.baseUrl}' })`;

  const requestText = writeRequestObject(requestEntries);
  const callText = `${instanceName}.${signature.methodName}(${requestText})`;
  const lines = [...importLines, '', `const ${instanceName} = new ${apiClassName}(${constructorArgument});`, ''];

  if (context.returnsValue) {
    lines.push(`const result = await ${callText};`, 'console.log(result);');
  } else {
    lines.push(`await ${callText};`);
  }
  return lines.join('\n');
}

/** The request object: one property a line, a value written as a literal (code placed in it, as it is). */
function writeRequestObject(requestEntries) {
  const entryNames = Object.keys(requestEntries);
  if (entryNames.length === 0) return '';

  const entryLines = entryNames.map((entryName) => {
    const keyText = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(entryName) ? entryName : `'${entryName}'`;
    return `  ${keyText}: ${writeTypeScriptLiteral(requestEntries[entryName], 1)},`;
  });
  return `{\n${entryLines.join('\n')}\n}`;
}

module.exports = { PACKAGE_NAME, renderTypeScript };
