'use strict';

/**
 * The code samples of one call, in every language: cURL, the seven SDKs and the CLI.
 *
 * `lang` is what Mintlify highlights the sample as, `label` the name of its tab.
 */

const { SDK_LANGUAGE_IDS, findSdkSignature } = require('../sdkSignatures');
const { renderCli } = require('./cli');
const { renderCSharp } = require('./csharp');
const { renderCurl } = require('./curl');
const { renderGo } = require('./go');
const { renderJava } = require('./java');
const { renderPhp } = require('./php');
const { renderPython } = require('./python');
const { renderRuby } = require('./ruby');
const { SampleUnavailableError } = require('./shared');
const { renderTypeScript } = require('./typescript');

/** The languages of the samples, in the order of the tabs. */
const SAMPLE_LANGUAGES = [
  { id: 'curl', lang: 'bash', label: 'cURL', render: renderCurl },
  { id: 'typescript', lang: 'typescript', label: 'TypeScript', render: renderTypeScript },
  { id: 'python', lang: 'python', label: 'Python', render: renderPython },
  { id: 'go', lang: 'go', label: 'Go', render: renderGo },
  { id: 'java', lang: 'java', label: 'Java', render: renderJava },
  { id: 'csharp', lang: 'csharp', label: 'C#', render: renderCSharp },
  { id: 'ruby', lang: 'ruby', label: 'Ruby', render: renderRuby },
  { id: 'php', lang: 'php', label: 'PHP', render: renderPhp },
  { id: 'cli', lang: 'bash', label: 'CLI', render: renderCli },
];

/**
 * Writes the samples of a call. A language that cannot be written with confidence is left out, and the reason is returned.
 *
 * @param {object} model the call model
 * @param {{ signatureLanguages: object, cliCommands: Map<string, object> }} sources what the SDK documents and the CLI reference say
 * @returns {{ samples: Array<{ lang: string, label: string, source: string }>, skipped: Array<{ languageId: string, reason: string }> }}
 */
function renderSamplesForCall(model, sources) {
  const signatures = {};
  for (const languageId of SDK_LANGUAGE_IDS) {
    signatures[languageId] = findSdkSignature(sources.signatureLanguages, languageId, model.method, model.pathTemplate);
  }
  const cliCommand = sources.cliCommands.get(model.operationId);

  const samples = [];
  const skipped = [];

  for (const language of SAMPLE_LANGUAGES) {
    // The CLI has no command for the endpoints that take no key, and says so in the reference: nothing to report
    if (language.id === 'cli' && !cliCommand && !model.takesKey) continue;

    // Whether the call gives something back is what each SDK says
    const ownSignature = signatures[language.id];
    const context = { signatures, cliCommand, returnsValue: Boolean(ownSignature) && ownSignature.returnType !== null };

    try {
      samples.push({ lang: language.lang, label: language.label, source: language.render(model, context) });
    } catch (error) {
      if (!(error instanceof SampleUnavailableError)) throw error;
      skipped.push({ languageId: language.id, reason: error.message });
    }
  }

  return { samples, skipped };
}

module.exports = { SAMPLE_LANGUAGES, renderSamplesForCall };
