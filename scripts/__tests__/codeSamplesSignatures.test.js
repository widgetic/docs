'use strict';

/**
 * Tests for the reading of the SDKs (`scripts/lib/codeSamples/sdkSignatures.js`): how each SDK names a call, read from the API documents
 * the generator of the SDKs writes, and from the source of the TypeScript SDK.
 *
 * Run with: node --test scripts/__tests__/codeSamplesSignatures.test.js
 *
 * Each document below is cut from a real one (a table of methods, the signature line, the table of parameters), so a change in what the
 * generator writes shows here before it reaches a sample. The last tests run on the snapshot kept in the repository.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  SDK_LANGUAGE_IDS,
  SDK_SIGNATURES_PATH,
  checkSdkSignatureSnapshot,
  findSdkSignature,
  normalizeOperationKey,
  parseSdkApiDocument,
  readTypeScriptSignatures,
  serializeSdkSignatureSnapshot,
  splitAtTopLevelCommas,
} = require('../lib/codeSamples/sdkSignatures');

/** What each language's document says about `POST /widgets` (`createWidget`) and a read with optional parameters. */
const DOCUMENTS = {
  python: `Method | HTTP request | Description
------------- | ------------- | -------------
[**create_widget**](WidgetsApi.md#create_widget) | **POST** /widgets | Create Widget
[**get_widgets**](WidgetsApi.md#get_widgets) | **GET** /widgets | List Widgets

# **create_widget**
> CreateWidget201Response create_widget(idempotency_key, new_widget)

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **idempotency_key** | **str**|  | 
 **new_widget** | [**NewWidget**](NewWidget.md)|  | 

# **get_widgets**
> GetWidgets200Response get_widgets(page=page, size=size)

### Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **page** | **int**|  | [optional] 
 **size** | **int**|  | [optional] 
`,
  ruby: `| Method | HTTP request | Description |
| ------ | ------------ | ----------- |
| [**create_widget**](WidgetsApi.md#create_widget) | **POST** /widgets | Create Widget |
| [**get_widgets**](WidgetsApi.md#get_widgets) | **GET** /widgets | List Widgets |

## create_widget

> <CreateWidget201Response> create_widget(idempotency_key, new_widget)

### Parameters

| Name | Type | Description | Notes |
| ---- | ---- | ----------- | ----- |
| **idempotency_key** | **String** |  |  |
| **new_widget** | [**NewWidget**](NewWidget.md) |  |  |

## get_widgets

> <GetWidgets200Response> get_widgets(opts)

### Examples

\`\`\`ruby
opts = {
  page: 56, # Integer |
  size: 56 # Integer |
}
\`\`\`

### Parameters

| Name | Type | Description | Notes |
| ---- | ---- | ----------- | ----- |
| **page** | **Integer** |  | [optional] |
`,
  java: `| Method | HTTP request | Description |
|------------- | ------------- | -------------|
| [**createWidget**](WidgetsApi.md#createWidget) | **POST** /widgets | Create Widget |
| [**getWidgets**](WidgetsApi.md#getWidgets) | **GET** /widgets | List Widgets |

# **createWidget**
> CreateWidget201Response createWidget(idempotencyKey, newWidget)

### Parameters

| Name | Type | Description | Notes |
|------------- | ------------- | ------------- | -------------|
| **idempotencyKey** | **String**|  | |
| **newWidget** | [**NewWidget**](NewWidget.md)|  | |

# **getWidgets**
> GetWidgets200Response getWidgets(page, size)

### Parameters

| Name | Type | Description | Notes |
|------------- | ------------- | ------------- | -------------|
| **page** | **Integer**|  | [optional] |
| **size** | **Integer**|  | [optional] |
`,
  csharp: `| Method | HTTP request | Description |
|--------|--------------|-------------|
| [**CreateWidget**](WidgetsApi.md#createwidget) | **POST** /widgets | Create Widget |
| [**GetWidgets**](WidgetsApi.md#getwidgets) | **GET** /widgets | List Widgets |

# **CreateWidget**
> CreateWidget201Response CreateWidget (string idempotencyKey, NewWidget newWidget)

### Parameters

| Name | Type | Description | Notes |
|------|------|-------------|-------|
| **idempotencyKey** | **string** |  |  |
| **newWidget** | [**NewWidget**](NewWidget.md) |  |  |

# **GetWidgets**
> GetWidgets200Response GetWidgets (int? page = null, int? size = null)

### Parameters

| Name | Type | Description | Notes |
|------|------|-------------|-------|
| **page** | **int?** |  | [optional]  |
`,
  php: `| Method | HTTP request | Description |
| ------------- | ------------- | ------------- |
| [**createWidget()**](WidgetsApi.md#createWidget) | **POST** /widgets | Create Widget |
| [**getWidgets()**](WidgetsApi.md#getWidgets) | **GET** /widgets | List Widgets |

## \`createWidget()\`

\`\`\`php
createWidget($idempotency_key, $new_widget): \\WidgeticApi\\Model\\CreateWidget201Response
\`\`\`

### Parameters

| Name | Type | Description | Notes |
| ------------- | ------------- | ------------- | ------------- |
| **idempotency_key** | **string**|  | |
| **new_widget** | [**\\WidgeticApi\\Model\\NewWidget**](../Model/NewWidget.md)|  | |

## \`getWidgets()\`

\`\`\`php
getWidgets($page, $size): \\WidgeticApi\\Model\\GetWidgets200Response
\`\`\`
`,
  go: `Method | HTTP request | Description
------------- | ------------- | -------------
[**CreateWidget**](WidgetsAPI.md#CreateWidget) | **Post** /widgets | Create Widget
[**GetWidgets**](WidgetsAPI.md#GetWidgets) | **Get** /widgets | List Widgets

## CreateWidget

> CreateWidget201Response CreateWidget(ctx).IdempotencyKey(idempotencyKey).CreateWidgetRequest(createWidgetRequest).Execute()

### Other Parameters

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **idempotencyKey** | **string** |  | 
 **createWidgetRequest** | [**CreateWidgetRequest**](CreateWidgetRequest.md) |  | 

## GetWidgets

> GetWidgets200Response GetWidgets(ctx).Page(page).Size(size).Execute()
`,
};

/** What each parser should make of the document above: the names (and for Go and Ruby what is not in \`names\`), the model of the body. */
const EXPECTED = {
  python: { create: { methodName: 'create_widget', names: ['idempotency_key', 'new_widget'], model: ['new_widget', 'NewWidget'] }, read: { names: ['page', 'size'], optionalNames: ['page', 'size'] } },
  ruby: { create: { methodName: 'create_widget', names: ['idempotency_key', 'new_widget'], model: ['new_widget', 'NewWidget'] }, read: { names: [], takesOptionsHash: true, optionalNames: ['page', 'size'] } },
  java: { create: { methodName: 'createWidget', names: ['idempotencyKey', 'newWidget'], model: ['newWidget', 'NewWidget'] }, read: { names: ['page', 'size'] } },
  csharp: { create: { methodName: 'CreateWidget', names: ['idempotencyKey', 'newWidget'], model: ['newWidget', 'NewWidget'] }, read: { names: ['page', 'size'], optionalNames: ['page', 'size'] } },
  php: { create: { methodName: 'createWidget', names: ['idempotency_key', 'new_widget'], model: ['new_widget', 'NewWidget'] }, read: { names: ['page', 'size'] } },
  go: { create: { methodName: 'CreateWidget', names: [], setterNames: ['IdempotencyKey', 'CreateWidgetRequest'], model: ['createWidgetRequest', 'CreateWidgetRequest'] }, read: { names: [], setterNames: ['Page', 'Size'] } },
};

for (const languageId of Object.keys(DOCUMENTS)) {
  test(`${languageId}: a document gives the class, the method, the parameters in order, what the call returns and the model of the body`, () => {
    const { entries, problems } = parseSdkApiDocument(languageId, DOCUMENTS[languageId], 'WidgetsApi');
    assert.deepEqual(problems, []);
    assert.equal(entries.length, 2);

    const create = entries.find((entry) => entry.key === 'POST /widgets');
    assert.equal(create.apiClassName, 'WidgetsApi');
    // PHP writes the type with its namespace and Ruby between angle brackets
    assert.equal(create.returnType.replace(/^\\WidgeticApi\\Model\\/, '').replace(/^<(.*)>$/, '$1'), 'CreateWidget201Response');
    const expectedCreate = EXPECTED[languageId].create;
    assert.equal(create.methodName, expectedCreate.methodName);
    assert.deepEqual(create.names, expectedCreate.names);
    if (expectedCreate.setterNames) assert.deepEqual(create.setterNames, expectedCreate.setterNames);
    assert.deepEqual(create.types[expectedCreate.model[0]], { model: expectedCreate.model[1] });

    // The key is the verb and the path, whatever case the verb is written in
    const read = entries.find((entry) => entry.key === 'GET /widgets');
    for (const [field, value] of Object.entries(EXPECTED[languageId].read)) assert.deepEqual(read[field], value, `${languageId} read.${field}`);
  });
}

test('a type that is a link to a map or a list is not a model, and the escapes of the documents are undone', () => {
  const document = `Method | HTTP request | Description
------------- | ------------- | -------------
[**patch_item**](ItemsApi.md#patch_item) | **PATCH** /items/{itemId} | Patch

# **patch_item**
> Item patch_item(item_id, request_body)

Name | Type | Description  | Notes
------------- | ------------- | ------------- | -------------
 **item_id** | **str**|  | 
 **request_body** | [**Dict[str, object]**](object.md)|  | 
 **list** | [**Map&lt;String, Object&gt;**](Object.md)|  | 
`;
  const { entries } = parseSdkApiDocument('python', document, 'ItemsApi');
  assert.deepEqual(entries[0].types.request_body, { scalar: 'Dict[str, object]' });
  assert.deepEqual(entries[0].types.list, { scalar: 'Map<String, Object>' });
  assert.equal(entries[0].key, 'PATCH /items/{}');
});

test('a method of the table that has no signature line is a problem, not a silent gap', () => {
  const document = `Method | HTTP request | Description
------------- | ------------- | -------------
[**ghost**](GhostApi.md#ghost) | **GET** /ghost | Not documented
`;
  const { entries, problems } = parseSdkApiDocument('python', document, 'GhostApi');
  assert.equal(entries.length, 0);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /no signature line for GhostApi\.ghost/);
});

test('keys: the names of the path parameters do not matter, the verb is upper case', () => {
  assert.equal(normalizeOperationKey('get', '/widgets/{id}/entries/{entryId}'), 'GET /widgets/{}/entries/{}');
  assert.equal(normalizeOperationKey('Post', '/widgets'), 'POST /widgets');
  assert.deepEqual(splitAtTopLevelCommas('a, Dictionary<string, Object> b, c(d, e)'), ['a', 'Dictionary<string, Object> b', 'c(d, e)']);
});

test('TypeScript: the request interface gives the properties, the Raw method the address, and Promise<void> means nothing comes back', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'widgetic-ts-sdk-'));
  try {
    fs.writeFileSync(
      path.join(directory, 'WidgetsApi.ts'),
      `export interface CreateWidgetRequest {
    idempotencyKey: string;
    newWidget: NewWidget;
}

export interface GetWidgetsRequest {
    page?: number;
    from?: Date;
}

export interface DeleteWidgetRequest {
    id: string;
}

export class WidgetsApi extends runtime.BaseAPI {

    async createWidgetRaw(requestParameters: CreateWidgetRequest, initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<runtime.ApiResponse<CreateWidget201Response>> {
        const response = await this.request({
            path: \`/widgets\`,
            method: 'POST',
        }, initOverrides);
    }

    async createWidget(requestParameters: CreateWidgetRequest, initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<CreateWidget201Response> {
        const response = await this.createWidgetRaw(requestParameters, initOverrides);
        return await response.value();
    }

    async getWidgetsRaw(requestParameters: GetWidgetsRequest, initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<runtime.ApiResponse<GetWidgets200Response>> {
        const response = await this.request({
            path: \`/widgets\`,
            method: 'GET',
        }, initOverrides);
    }

    async getWidgets(requestParameters: GetWidgetsRequest = {}, initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<GetWidgets200Response> {
        const response = await this.getWidgetsRaw(requestParameters, initOverrides);
        return await response.value();
    }

    async deleteWidgetRaw(requestParameters: DeleteWidgetRequest, initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<runtime.ApiResponse<void>> {
        const response = await this.request({
            path: \`/widgets/{id}\`.replace(\`{\${"id"}}\`, encodeURIComponent(String(requestParameters['id']))),
            method: 'DELETE',
        }, initOverrides);
    }

    async deleteWidget(requestParameters: DeleteWidgetRequest, initOverrides?: RequestInit | runtime.InitOverrideFunction): Promise<void> {
        await this.deleteWidgetRaw(requestParameters, initOverrides);
    }
}
`,
    );
    const { entries, problems } = readTypeScriptSignatures(directory);
    assert.deepEqual(problems, []);
    assert.equal(entries.length, 3);

    const create = entries.find((entry) => entry.key === 'POST /widgets');
    assert.equal(create.apiClassName, 'WidgetsApi');
    assert.equal(create.methodName, 'createWidget');
    assert.equal(create.returnType, 'CreateWidget201Response');
    assert.deepEqual(create.names, ['idempotencyKey', 'newWidget']);
    assert.deepEqual(create.types.newWidget, { model: 'NewWidget' });
    assert.deepEqual(create.types.idempotencyKey, { scalar: 'string' });

    // All-optional parameters come with a default (`= {}`): the optional ones are still the interface's
    const read = entries.find((entry) => entry.key === 'GET /widgets');
    assert.deepEqual(read.names, ['page', 'from']);
    assert.deepEqual(read.optionalNames, ['page', 'from']);
    assert.deepEqual(read.types.from, { scalar: 'Date' });

    const remove = entries.find((entry) => entry.key === 'DELETE /widgets/{}');
    assert.equal(remove.returnType, null);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the snapshot is written one call a line with the keys sorted, and reads back as what it was written from', () => {
  const languages = { python: { 'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'create_widget' }, 'GET /widgets': { apiClassName: 'WidgetsApi', methodName: 'get_widgets' } }, go: {} };
  const text = serializeSdkSignatureSnapshot(languages);
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(JSON.parse(text).languages, languages);
  assert.ok(text.indexOf('"GET /widgets"') < text.indexOf('"POST /widgets"'));
  assert.equal(serializeSdkSignatureSnapshot(languages), text);
});

test('a snapshot is not judged without the gateway to ask', () => {
  assert.deepEqual(checkSdkSignatureSnapshot({ sdkDirectory: path.join(os.tmpdir(), 'no-such-gateway-folder') }), []);
});

test('the snapshot in the repository has every language, and every language has the same calls', () => {
  const snapshot = JSON.parse(fs.readFileSync(SDK_SIGNATURES_PATH, 'utf8'));
  for (const languageId of SDK_LANGUAGE_IDS) assert.ok(snapshot.languages[languageId], `${languageId} is in the snapshot`);

  const pythonKeys = Object.keys(snapshot.languages.python).sort();
  // A floor that catches an empty or cut snapshot (the API has 169 calls now); it is not the count itself, which a release of the gateway moves
  assert.ok(pythonKeys.length >= 150, `the snapshot has ${pythonKeys.length} calls`);
  for (const languageId of SDK_LANGUAGE_IDS) assert.deepEqual(Object.keys(snapshot.languages[languageId]).sort(), pythonKeys, `${languageId} describes the same calls as Python`);
});

test('the snapshot: the TypeScript SDK names the body after its model, the Go SDK after its request, and a body of any shape has no model', () => {
  const snapshot = JSON.parse(fs.readFileSync(SDK_SIGNATURES_PATH, 'utf8'));
  const typescript = findSdkSignature(snapshot.languages, 'typescript', 'POST', '/widgets');
  assert.equal(typescript.apiClassName, 'WidgetsApi');
  assert.deepEqual(typescript.types.newWidget, { model: 'NewWidget' });

  const go = findSdkSignature(snapshot.languages, 'go', 'POST', '/widgets');
  assert.ok(go.setterNames.includes('CreateWidgetRequest'));
  assert.deepEqual(go.types.createWidgetRequest, { model: 'CreateWidgetRequest' });

  const record = findSdkSignature(snapshot.languages, 'java', 'POST', '/compositions/{id}/database/{table}');
  assert.deepEqual(record.types.body, { scalar: 'Object' });
});
