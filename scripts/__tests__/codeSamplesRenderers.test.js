'use strict';

/**
 * Tests for the renderers of the code samples (`scripts/lib/codeSamples/renderers`): the text of the sample of each language, written from
 * the call model and what the SDK of that language says. cURL, TypeScript and Python are compared whole; the others by the lines that
 * carry what the SDK needs (the class, the method, the body type, the way the key is given).
 *
 * Run with: node --test scripts/__tests__/codeSamplesRenderers.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCallModels } = require('../lib/codeSamples/callModel');
const { SAMPLE_LANGUAGES, renderSamplesForCall } = require('../lib/codeSamples/renderers');
const { renderCli } = require('../lib/codeSamples/renderers/cli');
const {
  SampleUnavailableError,
  bindSdkParameters,
  formatCall,
  getBodyType,
  getBodyVariableName,
  replaceValuesAtPaths,
} = require('../lib/codeSamples/renderers/shared');
const { SMALL_CLI_COMMANDS, SMALL_SIGNATURES, SMALL_SPEC } = require('./fixtures/codeSamplesFixtures');

const callModels = buildCallModels(SMALL_SPEC);
const sources = { signatureLanguages: SMALL_SIGNATURES, cliCommands: SMALL_CLI_COMMANDS };

/** The model of a call of the small description, by its operationId. */
function getModel(operationId) {
  const model = callModels.find((candidate) => candidate.operationId === operationId);
  assert.ok(model, `${operationId} is in the small description`);
  return model;
}

/** The samples of a call, by the label of their tab, and what was left out. */
function renderByLabel(operationId, overrideSources = sources) {
  const { samples, skipped } = renderSamplesForCall(getModel(operationId), overrideSources);
  return { byLabel: Object.fromEntries(samples.map((sample) => [sample.label, sample.source])), skipped, samples };
}

test('the tabs are in the order of the page, and each is highlighted as the language it is', () => {
  assert.deepEqual(
    SAMPLE_LANGUAGES.map((language) => `${language.label}:${language.lang}`),
    ['cURL:bash', 'TypeScript:typescript', 'Python:python', 'Go:go', 'Java:java', 'C#:csharp', 'Ruby:ruby', 'PHP:php', 'CLI:bash'],
  );
});

test('cURL: a read with the key from the environment, the address with the shown parameters', () => {
  const { byLabel } = renderByLabel('getWidgets');
  assert.equal(
    byLabel.cURL,
    ["curl --request GET \\", "  --url 'https://api.widgetic.com/v1/widgets?page=1&size=20' \\", '  --header "Authorization: Bearer $WIDGETIC_API_KEY"'].join('\n'),
  );
});

test('cURL: a create has its own Idempotency-Key and the body as JSON', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.equal(
    byLabel.cURL,
    [
      'curl --request POST \\',
      "  --url 'https://api.widgetic.com/v1/widgets' \\",
      '  --header "Authorization: Bearer $WIDGETIC_API_KEY" \\',
      '  --header "Idempotency-Key: $(uuidgen)" \\',
      "  --header 'Content-Type: application/json' \\",
      "  --data '{",
      '  "name": "Spring promo",',
      '  "type": "chart",',
      '  "isPublic": true,',
      '  "expiresAt": "2027-01-31T00:00:00Z"',
      "}'",
    ].join('\n'),
  );
});

test('TypeScript: the SDK takes the key as a string, the parameters as one object, and a date as a Date', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.equal(
    byLabel.TypeScript,
    [
      "import { WidgetsApi } from '@widgetic/api-sdk-ts';",
      "import { randomUUID } from 'node:crypto';",
      '',
      'const widgetsApi = new WidgetsApi(process.env.WIDGETIC_API_KEY!);',
      '',
      'const result = await widgetsApi.createWidget({',
      '  idempotencyKey: randomUUID(),',
      '  newWidget: {',
      "    name: 'Spring promo',",
      "    type: 'chart',",
      '    isPublic: true,',
      "    expiresAt: new Date('2027-01-31T00:00:00Z'),",
      '  },',
      '});',
      'console.log(result);',
    ].join('\n'),
  );
});

test('TypeScript: a call that gives nothing back is not logged, a public one is built from the host and no key', () => {
  const { byLabel } = renderByLabel('createEntry');
  assert.equal(
    byLabel.TypeScript,
    [
      "import { Configuration, PublicEmbedApi } from '@widgetic/api-sdk-ts';",
      '',
      "const publicEmbedApi = new PublicEmbedApi(new Configuration({ basePath: 'https://api.widgetic.com' }));",
      '',
      'await publicEmbedApi.createEntry({',
      "  table: 'example',",
      '  requestBody: {},',
      '});',
    ].join('\n'),
  );
});

test('TypeScript: a file is opened as a Blob, and what is not needed is not imported', () => {
  const { byLabel } = renderByLabel('uploadFile');
  assert.match(byLabel.TypeScript, /import \{ openAsBlob \} from 'node:fs';/);
  assert.match(byLabel.TypeScript, /file: await openAsBlob\('\.\/path\/to\/file'\),/);
  assert.doesNotMatch(byLabel.TypeScript, /randomUUID/);
});

test('Python: the configuration takes the key as the access token, the parameters are keywords, a date stays text', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.equal(
    byLabel.Python,
    [
      'import os',
      'import uuid',
      '',
      'import api_sdk_py',
      '',
      'configuration = api_sdk_py.Configuration(access_token=os.environ["WIDGETIC_API_KEY"])',
      '',
      'with api_sdk_py.ApiClient(configuration) as api_client:',
      '    widgets_api = api_sdk_py.WidgetsApi(api_client)',
      '    result = widgets_api.create_widget(',
      '        idempotency_key=str(uuid.uuid4()),',
      '        new_widget={',
      '            "name": "Spring promo",',
      '            "type": "chart",',
      '            "isPublic": True,',
      '            "expiresAt": "2027-01-31T00:00:00Z",',
      '        },',
      '    )',
      '    print(result)',
    ].join('\n'),
  );
});

test('Python: a short call stays on one line, and a parameter the language renamed keeps its original name in the call', () => {
  const { byLabel } = renderByLabel('getWidgets');
  assert.match(byLabel.Python, /^ {4}result = widgets_api\.get_widgets\(page=1, size=20\)$/m);
});

test('Go: the model of the Go SDK (a request), the context carries the key, the setters are chained in the order of the document', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.match(byLabel.Go, /widgetic "github\.com\/widgetic\/api-sdk-go"/);
  assert.match(byLabel.Go, /ctx := context\.WithValue\(context\.Background\(\), widgetic\.ContextAccessToken, os\.Getenv\("WIDGETIC_API_KEY"\)\)/);
  assert.match(byLabel.Go, /var createWidgetRequest widgetic\.CreateWidgetRequest/);
  assert.match(byLabel.Go, /json\.Unmarshal\(\[\]byte\(createWidgetRequestJSON\), &createWidgetRequest\)/);
  assert.match(byLabel.Go, /client\.WidgetsAPI\.CreateWidget\(ctx\)\.\n\t\tIdempotencyKey\(uuid\.NewString\(\)\)\.\n\t\tCreateWidgetRequest\(createWidgetRequest\)\.\n\t\tExecute\(\)/);
});

test('Go: a public call has no key in its context, and a body of any shape is a map', () => {
  const { byLabel } = renderByLabel('createEntry');
  assert.match(byLabel.Go, /ctx := context\.Background\(\)/);
  assert.match(byLabel.Go, /configuration\.Servers = widgetic\.ServerConfigurations\{\{URL: "https:\/\/api\.widgetic\.com"\}\}/);
  assert.match(byLabel.Go, /var body map\[string\]interface\{\}/);
  assert.match(byLabel.Go, /client\.PublicEmbedAPI\.CreateEntry\(ctx, "example"\)\.RequestBody\(body\)\.Execute\(\)/);
});

test('Java: the key is set as the bearer token, the body is read into the model with the SDK’s own JSON, parameters are in order', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.match(byLabel.Java, /import com\.widgetic\.api\.model\.NewWidget;/);
  assert.match(byLabel.Java, /client\.setBearerToken\(System\.getenv\("WIDGETIC_API_KEY"\)\);/);
  assert.match(byLabel.Java, /NewWidget newWidget = JSON\.deserialize\(newWidgetJson, NewWidget\.class\);/);
  assert.match(byLabel.Java, /widgetsApi\.createWidget\(UUID\.randomUUID\(\)\.toString\(\), newWidget\)/);
});

test('Java: a body of any shape is a Map, read with a type token', () => {
  const { byLabel } = renderByLabel('createEntry');
  assert.match(byLabel.Java, /Map<String, Object> body = JSON\.deserialize\(bodyJson, new TypeToken<Map<String, Object>>\(\) \{\}\.getType\(\)\);/);
  assert.match(byLabel.Java, /client\.setBasePath\("https:\/\/api\.widgetic\.com"\);/);
});

test('C#: the configuration carries the key, the body is read into the model, the arguments are named', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.match(byLabel['C#'], /AccessToken = Environment\.GetEnvironmentVariable\("WIDGETIC_API_KEY"\)!,/);
  assert.match(byLabel['C#'], /var newWidget = JsonConvert\.DeserializeObject<NewWidget>\("""/);
  assert.match(byLabel['C#'], /idempotencyKey: Guid\.NewGuid\(\)\.ToString\(\),\n\s+newWidget: newWidget/);
});

test('Ruby: the key is configured once, the required parameters go first and the body is a hash', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.match(byLabel.Ruby, /require 'api-sdk-rb'/);
  assert.match(byLabel.Ruby, /config\.access_token = ENV\['WIDGETIC_API_KEY'\]/);
  assert.match(byLabel.Ruby, /widgets_api = ApiSdkRb::WidgetsApi\.new/);
  assert.match(byLabel.Ruby, /widgets_api\.create_widget\(\n {2}SecureRandom\.uuid,\n {2}\{\n {4}name: 'Spring promo',/);
});

test('Ruby: the optional parameters go in the options hash of the SDK, written as keywords', () => {
  const { byLabel } = renderByLabel('getWidgets');
  assert.match(byLabel.Ruby, /^result = widgets_api\.get_widgets\(page: 1, size: 20\)$/m);
});

test('PHP: the key is set on the configuration, the model is read from the JSON, the arguments are named', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.match(byLabel.PHP, /Configuration::getDefaultConfiguration\(\)->setAccessToken\(getenv\('WIDGETIC_API_KEY'\)\)/);
  assert.match(byLabel.PHP, /ObjectSerializer::deserialize\(json_decode\(\$newWidgetJson\), NewWidget::class\)/);
  assert.match(byLabel.PHP, /idempotency_key: bin2hex\(random_bytes\(16\)\),\n\s+new_widget: \$newWidget,/);
});

test('CLI: a body with a property that has no flag is handed over as JSON on standard input', () => {
  const { byLabel } = renderByLabel('createWidget');
  assert.equal(
    byLabel.CLI,
    ["widgetic api widgets create-widget --data - <<'EOF'", '{', '  "name": "Spring promo",', '  "type": "chart",', '  "isPublic": true,', '  "expiresAt": "2027-01-31T00:00:00Z"', '}', 'EOF'].join('\n'),
  );
});

test('CLI: parameters are flags, with the value the flag takes', () => {
  const { byLabel } = renderByLabel('getWidgets');
  assert.equal(byLabel.CLI, 'widgetic api widgets get-widgets --page 1 --size 20');
});

test('CLI: when every property has a flag the body is written as flags; a switch is bare, a secret is read from a file, long commands break', () => {
  const model = getModel('createWidget');
  const flag = (flagName, takes) => ({ flagName, comparableName: flagName.replace(/^--/, '').replace(/-/g, ''), takes, isRequired: false });
  const cliCommand = {
    commandPath: 'widgetic api widgets create-widget',
    flags: [flag('--name', 'text'), flag('--type', 'one of: chart, form'), flag('--is-public', 'switch'), flag('--expires-at', 'text'), flag('--data', 'JSON, `@path` or `-`')],
  };
  assert.equal(
    renderCli(model, { cliCommand }),
    [
      'widgetic api widgets create-widget \\',
      "  --name 'Spring promo' \\",
      '  --type chart \\',
      '  --is-public \\',
      '  --expires-at 2027-01-31T00:00:00Z',
    ].join('\n'),
  );

  // A flag that takes a secret is never written with the text on the command line
  const secretCommand = { commandPath: 'widgetic api widgets create-widget', flags: [flag('--name', 'a secret: @path or - for standard input'), ...cliCommand.flags.slice(1)] };
  assert.match(renderCli(model, { cliCommand: secretCommand }), /--name @\.\/name\.txt/);

  // A switch can only be turned on: a property that is false is a reason to send the whole body instead
  const falseModel = { ...model, body: { ...model.body, example: { ...model.body.example, isPublic: false } } };
  assert.match(renderCli(falseModel, { cliCommand }), /--data -/);
});

test('CLI: no command for a call is a reason, except for the public calls, which the CLI never had', () => {
  assert.throws(() => renderCli(getModel('uploadFile'), { cliCommand: undefined }), SampleUnavailableError);
  const { skipped } = renderByLabel('createEntry');
  assert.ok(!skipped.some((item) => item.languageId === 'cli'));
  assert.ok(renderByLabel('uploadFile').skipped.some((item) => item.languageId === 'cli'));
});

test('a language the SDK documents do not describe is left out, with the reason; the others are still written', () => {
  const { byLabel, skipped } = renderByLabel('getWidgets');
  assert.deepEqual(skipped.map((item) => item.languageId), ['java', 'csharp', 'php']);
  assert.match(skipped[0].reason, /the Java SDK documents do not describe this call/);
  assert.deepEqual(Object.keys(byLabel), ['cURL', 'TypeScript', 'Python', 'Go', 'Ruby', 'CLI']);
});

test('binding: the SDK parameters are matched to the call by name, the unmatched one is the body', () => {
  const bound = bindSdkParameters(getModel('createWidget'), ['idempotency_key', 'new_widget'], 'Python');
  assert.deepEqual(bound.map((item) => [item.sdkName, item.role]), [['idempotency_key', 'header'], ['new_widget', 'body']]);

  const getBound = bindSdkParameters(getModel('getWidget'), ['id'], 'Python');
  assert.deepEqual(getBound.map((item) => item.role), ['path']);
});

test('binding: a reserved word the generator renamed (`from` is `var_from`) is still found', () => {
  const bound = bindSdkParameters(getModel('getWidgets'), ['page', 'size', 'canvas_id', 'var_from'], 'Python');
  assert.deepEqual(bound.map((item) => item.catalogEntry.name), ['page', 'size', 'canvasId', 'from']);
});

test('binding: what the SDK takes and the call has not, or the other way round, is no sample', () => {
  assert.throws(() => bindSdkParameters(getModel('getWidget'), ['id', 'surprise'], 'Python'), /the Python SDK takes a parameter surprise that getWidget does not have/);
  assert.throws(() => bindSdkParameters(getModel('createWidget'), ['new_widget'], 'Python'), /has no parameter for Idempotency-Key of createWidget/);
  assert.throws(() => bindSdkParameters(getModel('createWidget'), ['idempotency_key'], 'Python'), /has no parameter for the body of createWidget/);
});

test('body types: a model is named as the SDK names it, a body of any shape by its type, and a document without the type is a gap', () => {
  assert.deepEqual(getBodyType(SMALL_SIGNATURES.go['POST /widgets'], 'CreateWidgetRequest', 'Go'), { isModel: true, name: 'CreateWidgetRequest' });
  assert.deepEqual(getBodyType(SMALL_SIGNATURES.java['POST /embed/entries/{}'], 'requestBody', 'Java'), { isModel: false, name: 'Map<String, Object>' });
  assert.throws(() => getBodyType({ types: {} }, 'body', 'Go'), SampleUnavailableError);
  assert.equal(getBodyVariableName({ isModel: true, name: 'NewWidget' }), 'newWidget');
  assert.equal(getBodyVariableName({ isModel: false, name: 'Object' }), 'body');
});

test('values at paths: a copy is made, the original is not touched, a path that leads nowhere is skipped', () => {
  const original = { a: { at: '2027-01-01T00:00:00Z' }, list: [{ at: '2027-02-02T00:00:00Z' }], keep: 1 };
  const copy = replaceValuesAtPaths(original, [['a', 'at'], ['list', 0, 'at'], ['missing', 'at'], []], (text) => text.toUpperCase().replace('T', '_'));
  assert.deepEqual(copy, { a: { at: '2027-01-01_00:00:00Z' }, list: [{ at: '2027-02-02_00:00:00Z' }], keep: 1 });
  assert.equal(original.a.at, '2027-01-01T00:00:00Z');
});

test('call formatting: one line while it is short, an argument a line when it is not or when one spans lines', () => {
  assert.equal(formatCall('api.get', ['page=1', 'size=2'], '  ', '    '), '  api.get(page=1, size=2)');
  assert.equal(formatCall('api.get', [], '', '  '), 'api.get()');
  assert.equal(formatCall('api.get', ['a=1', 'b={\n  "x": 1\n}'], '', '  ', { hasTrailingComma: true }), 'api.get(\n  a=1,\n  b={\n  "x": 1\n},\n)');
  const longArgument = 'x'.repeat(90);
  assert.equal(formatCall('call', [longArgument], '', '  '), `call(\n  ${longArgument}\n)`);
});
