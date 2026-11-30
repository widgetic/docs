'use strict';

/**
 * A description, the signatures its SDKs would have and the command of its CLI, each the size of a test: one read, one create with an
 * Idempotency-Key and a body, one read by id, one public endpoint, one upload. The code samples tests build on it.
 */

const SMALL_SPEC = {
  openapi: '3.0.0',
  info: { title: 'Widgetic API Gateway', version: '1.0.0' },
  servers: [{ url: 'https://api.widgetic.com/v1' }],
  paths: {
    '/widgets': {
      get: {
        operationId: 'getWidgets',
        summary: 'List widgets',
        tags: ['Widgets'],
        'x-access-level': 'user',
        parameters: [
          { name: 'page', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
          { name: 'size', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100 } },
          { name: 'canvasId', in: 'query', required: false, schema: { type: 'string', format: 'uuid' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string', format: 'date-time' } },
        ],
        responses: { 200: { description: 'ok' } },
      },
      post: {
        operationId: 'createWidget',
        summary: 'Create a widget',
        tags: ['Widgets'],
        'x-access-level': 'user',
        parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/NewWidget' } } } },
        responses: { 201: { description: 'created' } },
      },
    },
    '/widgets/{id}': {
      get: {
        operationId: 'getWidget',
        summary: 'Get a widget',
        tags: ['Widgets'],
        'x-access-level': 'user',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { 200: { description: 'ok' } },
      },
    },
    '/embed/entries/{table}': {
      post: {
        operationId: 'createEntry',
        summary: 'Append an entry',
        tags: ['Public embed'],
        'x-access-level': 'public',
        parameters: [{ name: 'table', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,31}$' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
        responses: { 201: { description: 'created' } },
      },
    },
    '/uploads': {
      post: {
        operationId: 'uploadFile',
        summary: 'Upload a file',
        tags: ['Uploads'],
        'x-access-level': 'user',
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: { file: { type: 'string', format: 'binary' }, label: { type: 'string' } },
              },
            },
          },
        },
        responses: { 201: { description: 'created' } },
      },
    },
  },
  components: {
    schemas: {
      NewWidget: {
        type: 'object',
        required: ['name', 'type'],
        properties: {
          name: { type: 'string', example: 'Spring promo' },
          type: { type: 'string', enum: ['chart', 'form'] },
          isPublic: { type: 'boolean' },
          expiresAt: { type: 'string', format: 'date-time' },
          color: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$', example: 'Example color' },
          extra: { type: 'string' },
        },
        example: { name: 'Spring promo', type: 'chart', isPublic: true, expiresAt: '2027-01-31T00:00:00Z', color: 'Example color', extra: 'x' },
      },
    },
  },
};

/** What the API documents and the source of each SDK say about the calls of `SMALL_SPEC`. */
const SMALL_SIGNATURES = {
  typescript: {
    'GET /widgets': { apiClassName: 'WidgetsApi', methodName: 'getWidgets', returnType: 'GetWidgets200Response', names: ['page', 'size', 'canvasId', 'from'], optionalNames: ['page', 'size', 'canvasId', 'from'], types: {} },
    'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'createWidget', returnType: 'CreateWidget201Response', names: ['idempotencyKey', 'newWidget'], optionalNames: [], types: { newWidget: { model: 'NewWidget' } } },
    'GET /widgets/{}': { apiClassName: 'WidgetsApi', methodName: 'getWidget', returnType: 'GetWidget200Response', names: ['id'], optionalNames: [], types: {} },
    'POST /embed/entries/{}': { apiClassName: 'PublicEmbedApi', methodName: 'createEntry', returnType: null, names: ['table', 'requestBody'], optionalNames: [], types: { requestBody: { scalar: '{ [key: string]: any; }' } } },
    'POST /uploads': { apiClassName: 'UploadsApi', methodName: 'uploadFile', returnType: 'UploadFile201Response', names: ['file', 'label'], optionalNames: ['label'], types: {} },
  },
  python: {
    'GET /widgets': { apiClassName: 'WidgetsApi', methodName: 'get_widgets', returnType: 'GetWidgets200Response', names: ['page', 'size', 'canvas_id', 'var_from'], types: {} },
    'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'create_widget', returnType: 'CreateWidget201Response', names: ['idempotency_key', 'new_widget'], types: { new_widget: { model: 'NewWidget' } } },
    'GET /widgets/{}': { apiClassName: 'WidgetsApi', methodName: 'get_widget', returnType: 'GetWidget200Response', names: ['id'], types: {} },
    'POST /embed/entries/{}': { apiClassName: 'PublicEmbedApi', methodName: 'create_entry', returnType: null, names: ['table', 'request_body'], types: { request_body: { scalar: 'Dict[str, object]' } } },
    'POST /uploads': { apiClassName: 'UploadsApi', methodName: 'upload_file', returnType: 'UploadFile201Response', names: ['file', 'label'], types: {} },
  },
  go: {
    'GET /widgets': { apiClassName: 'WidgetsAPI', methodName: 'GetWidgets', returnType: 'GetWidgets200Response', names: [], setterNames: ['Page', 'Size', 'CanvasId', 'From'], types: {} },
    'POST /widgets': { apiClassName: 'WidgetsAPI', methodName: 'CreateWidget', returnType: 'CreateWidget201Response', names: [], setterNames: ['IdempotencyKey', 'CreateWidgetRequest'], types: { createWidgetRequest: { model: 'CreateWidgetRequest' } } },
    'POST /embed/entries/{}': { apiClassName: 'PublicEmbedAPI', methodName: 'CreateEntry', returnType: null, names: ['table'], setterNames: ['RequestBody'], types: { requestBody: { scalar: 'map[string]interface{}' } } },
  },
  java: {
    'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'createWidget', returnType: 'CreateWidget201Response', names: ['idempotencyKey', 'newWidget'], types: { newWidget: { model: 'NewWidget' } } },
    'POST /embed/entries/{}': { apiClassName: 'PublicEmbedApi', methodName: 'createEntry', returnType: null, names: ['table', 'requestBody'], types: { requestBody: { scalar: 'Map<String, Object>' } } },
    'GET /widgets/{}': { apiClassName: 'WidgetsApi', methodName: 'getWidget', returnType: 'GetWidget200Response', names: ['id'], types: {} },
  },
  csharp: {
    'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'CreateWidget', returnType: 'CreateWidget201Response', names: ['idempotencyKey', 'newWidget'], types: { newWidget: { model: 'NewWidget' } } },
    'GET /widgets/{}': { apiClassName: 'WidgetsApi', methodName: 'GetWidget', returnType: 'GetWidget200Response', names: ['id'], types: {} },
  },
  ruby: {
    'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'create_widget', returnType: 'CreateWidget201Response', names: ['idempotency_key', 'new_widget'], optionalNames: [], takesOptionsHash: false, types: { new_widget: { model: 'NewWidget' } } },
    'GET /widgets': { apiClassName: 'WidgetsApi', methodName: 'get_widgets', returnType: 'GetWidgets200Response', names: [], optionalNames: ['page', 'size', 'canvas_id', '_from'], takesOptionsHash: true, types: {} },
  },
  php: {
    'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'createWidget', returnType: 'CreateWidget201Response', names: ['idempotency_key', 'new_widget'], types: { new_widget: { model: 'NewWidget' } } },
    'POST /embed/entries/{}': { apiClassName: 'PublicEmbedApi', methodName: 'createEntry', returnType: null, names: ['table', 'request_body'], types: { request_body: { scalar: 'array<string,mixed>' } } },
  },
};

/** The command the CLI has for `getWidgets` and `createWidget`, as its command reference lists them. */
const SMALL_CLI_COMMANDS = new Map([
  [
    'getWidgets',
    {
      commandPath: 'widgetic api widgets get-widgets',
      flags: [
        { flagName: '--page', comparableName: 'page', valueShape: 'number', takes: 'number', isRequired: false },
        { flagName: '--size', comparableName: 'size', valueShape: 'number', takes: 'number', isRequired: false },
      ],
    },
  ],
  [
    'createWidget',
    {
      commandPath: 'widgetic api widgets create-widget',
      flags: [
        { flagName: '--name', comparableName: 'name', valueShape: 'text', takes: 'text', isRequired: true },
        { flagName: '--type', comparableName: 'type', valueShape: 'chart|form', takes: 'one of: chart, form', isRequired: true },
        { flagName: '--is-public', comparableName: 'ispublic', valueShape: null, takes: 'switch', isRequired: false },
        { flagName: '--data', comparableName: 'data', valueShape: 'json|@file|-', takes: 'JSON, `@path` or `-`', isRequired: false },
      ],
    },
  ],
]);

module.exports = { SMALL_CLI_COMMANDS, SMALL_SIGNATURES, SMALL_SPEC };
