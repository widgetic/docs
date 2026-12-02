'use strict';

/**
 * A small, complete set of inputs for the SDK pages: what the snippets and the version variables of docs.json are built from, and a
 * scratch copy of the docs repository that holds them. The tests of the snippets and of the drift check share it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { SAMPLE_LANGUAGES } = require('../../lib/sdkDocs/renderSnippets');
const { INPUT_PATHS } = require('../../lib/sdkDocs/build');

// --- A small, complete set of inputs ----------------------------------------------------------------------------------------

function sdkEntry(id, label, registry, packageName, extra = {}) {
  return { id, label, registry, packageName, registryUrl: `https://example.test/${id}`, installCommand: `install ${packageName}`, installLanguage: 'bash', ...extra };
}

const CONFIG = {
  languageOrder: SAMPLE_LANGUAGES.map((language) => language.id),
  sdks: [
    sdkEntry('typescript', 'TypeScript', 'npm', '@widgetic/api-sdk-ts', {
      requirement: 'Node.js 18 or later',
      requirementEvidence: 'on Node.js 18, 20 and 22.',
      requirementVerifiedWith: '3.0.0',
    }),
    sdkEntry('python', 'Python', 'PyPI', 'api-sdk-py', { requirementWhenNotDeclared: 'Python 3.7 or later' }),
    sdkEntry('go', 'Go', 'Go modules', 'github.com/widgetic/api-sdk-go'),
    sdkEntry('java', 'Java', 'Maven Central', 'com.widgetic:api-sdk-java', { installLanguage: 'xml' }),
    sdkEntry('csharp', 'C#', 'NuGet', 'Widgetic.ApiSdk.Cs'),
    sdkEntry('ruby', 'Ruby', 'RubyGems', 'api-sdk-rb'),
    sdkEntry('php', 'PHP', 'Packagist', 'widgetic/api-sdk-php'),
    sdkEntry('bash', 'Bash', 'GitHub', 'widgetic/api-sdk-bash', { requirementWhenNotDeclared: 'Bash 4.3 or later' }),
  ],
  toolPackages: [{ packageName: '@widgetic/cli', variableName: 'cliVersion', purpose: 'The CLI', href: '/docs/cli/getting-started' }],
};

const REGISTRY = {
  sdks: {
    typescript: { latest: '3.0.0', declaredRequirement: 'Node.js 26.12.1 or later' },
    python: { latest: '1.11.151', declaredRequirement: null },
    go: { latest: '1.11.151', declaredRequirement: 'Go 1.18 or later' },
    java: { latest: '1.11.151', declaredRequirement: 'Java 8 or later' },
    csharp: { latest: '1.11.151', declaredRequirement: '.NET 8 or later' },
    ruby: { latest: '1.11.151', declaredRequirement: 'Ruby 2.7 or later' },
    php: { latest: '1.11.151', declaredRequirement: 'PHP ^7.4 or ^8.0' },
    bash: { latest: '1.11.151', declaredRequirement: null },
  },
  toolPackages: { '@widgetic/cli': { latest: '0.1.16', declaredRequirement: 'Node.js 22.12.0 or later' } },
};

/** The overlay holds one action per operation, named after it, with a sample for each language. */
function overlayWith(...operationIds) {
  return {
    actions: operationIds.map((operationId) => ({
      target: `$.paths['/${operationId}'].get`,
      description: operationId,
      update: {
        'x-codeSamples': [
          { lang: 'bash', label: 'cURL', source: `curl ${operationId}` },
          ...SAMPLE_LANGUAGES.map((language) => ({ lang: language.fence, label: language.label, source: `${language.label} ${operationId}` })),
        ],
      },
    })),
  };
}

const SIGNATURES = {
  languages: {
    typescript: {
      'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'createWidget', names: ['idempotencyKey', 'newWidget'] },
      'GET /partners/{}/contract': { apiClassName: 'PartnersApi', methodName: 'getPartnerContract', names: ['partnerId'] },
    },
    python: { 'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'create_widget', names: ['idempotency_key', 'new_widget'] } },
    go: { 'POST /widgets': { apiClassName: 'WidgetsAPI', methodName: 'CreateWidget', names: [], setterNames: ['IdempotencyKey', 'CreateWidgetRequest'] } },
    java: { 'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'createWidget', names: ['idempotencyKey', 'newWidget'] } },
    csharp: { 'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'CreateWidget', names: ['idempotencyKey', 'newWidget'] } },
    ruby: { 'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'create_widget', names: ['idempotency_key', 'new_widget'] } },
    php: { 'POST /widgets': { apiClassName: 'WidgetsApi', methodName: 'createWidget', names: ['idempotency_key', 'new_widget'] } },
  },
};

const SPEC = {
  paths: {
    '/widgets': {
      post: { operationId: 'createWidget', tags: ['Widgets'], 'x-access-level': 'user' },
      parameters: [],
    },
    '/partners/{partnerId}/contract': { get: { operationId: 'getPartnerContract', tags: ['Partners'], 'x-access-level': 'partner' } },
  },
};

const TYPESCRIPT_SIGNATURES = {
  'POST /widgets': { apiClassName: 'WidgetsApi' },
  'GET /partners/{}/contract': { apiClassName: 'PartnersApi' },
};

const TAG_DESCRIPTIONS = { Widgets: 'The reusable pieces.', Partners: 'Run Widgetic for your customers.' };

/** A docs.json as the repository has it (on lines of its own, the closing brace last), with no variables yet. */
const DOCS_JSON_TEXT = `${JSON.stringify({ $schema: 'https://mintlify.com/docs.json', name: 'Scratch docs', navigation: { pages: ['docs/sdks/overview'] } }, null, 2)}\n`;

/** A scratch copy of the docs repository with just the inputs of the snippets, and a docs.json that has no variables yet. */
function makeScratchRepository() {
  const docsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-docs-'));
  const files = {
    [INPUT_PATHS.config]: CONFIG,
    [INPUT_PATHS.registry]: REGISTRY,
    [INPUT_PATHS.spec]: SPEC,
    [INPUT_PATHS.codeSamplesOverlay]: overlayWith('getWidgets', 'createWidget'),
    [INPUT_PATHS.signatures]: SIGNATURES,
    [INPUT_PATHS.overlayConfig]: { tags: TAG_DESCRIPTIONS },
  };
  for (const [relativePath, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(docsRoot, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(docsRoot, relativePath), JSON.stringify(content));
  }
  fs.writeFileSync(path.join(docsRoot, 'docs.json'), DOCS_JSON_TEXT);
  return docsRoot;
}

module.exports = { CONFIG, DOCS_JSON_TEXT, REGISTRY, SIGNATURES, SPEC, TAG_DESCRIPTIONS, TYPESCRIPT_SIGNATURES, makeScratchRepository, overlayWith };
