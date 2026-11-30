'use strict';

const { writeShellSingleQuoted } = require('../literals');
const { API_KEY_ENVIRONMENT_VARIABLE } = require('./shared');

/** The content type a sample sends for a file whose body is the bytes of the file: a picture when the endpoint takes one. */
function pickBinaryContentType(contentTypes) {
  return contentTypes.includes('image/png') ? 'image/png' : contentTypes[0];
}

/**
 * The cURL command of a call: the address with its query, the key as a bearer token (read from the environment, never typed in), the
 * headers the call requires, and the body.
 *
 * @param {object} model the call model
 * @returns {string}
 */
function renderCurl(model) {
  const lines = [`curl --request ${model.method} \\`, `  --url ${writeShellSingleQuoted(model.url)} \\`];

  if (model.takesKey) lines.push(`  --header "Authorization: Bearer $${API_KEY_ENVIRONMENT_VARIABLE}" \\`);
  for (const headerParameter of model.headerParameters) {
    lines.push(`  --header ${writeShellSingleQuoted(`${headerParameter.name}: ${headerParameter.value}`)} \\`);
  }
  // A key of its own for every request: a retry sends the same one, and the call is carried out once
  if (model.idempotencyRequired) lines.push('  --header "Idempotency-Key: $(uuidgen)" \\');

  if (model.body.kind === 'json') {
    lines.push("  --header 'Content-Type: application/json' \\");
    lines.push(`  --data ${writeShellSingleQuoted(model.jsonText)}`);
  } else if (model.body.kind === 'multipart') {
    for (const field of model.body.fields.filter((candidate) => candidate.isRequired)) {
      const fieldValue = field.isFile ? '@/path/to/file' : String(field.value);
      lines.push(`  --form ${writeShellSingleQuoted(`${field.name}=${fieldValue}`)} \\`);
    }
  } else if (model.body.kind === 'binary') {
    lines.push(`  --header ${writeShellSingleQuoted(`Content-Type: ${pickBinaryContentType(model.body.contentTypes)}`)} \\`);
    lines.push("  --data-binary '@/path/to/file'");
  }

  // The last line carries no continuation
  const lastIndex = lines.length - 1;
  lines[lastIndex] = lines[lastIndex].replace(/ \\$/, '');
  return lines.join('\n');
}

module.exports = { renderCurl };
