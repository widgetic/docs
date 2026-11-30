'use strict';

/**
 * Tests for the literal writers of the code samples (`scripts/lib/codeSamples/literals.js`): how an example value (parsed JSON) is written
 * as an object in TypeScript, a dict in Python, a hash in Ruby, and as a string for the languages that read the JSON into a model.
 *
 * Run with: node --test scripts/__tests__/codeSamplesLiterals.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  codeExpression,
  quoteWithDoubleQuotes,
  quoteWithSingleQuotes,
  writeCSharpRawString,
  writeGoStringLiteral,
  writeJavaTextBlock,
  writePhpStringLiteral,
  writePythonLiteral,
  writeRubyLiteral,
  writeRubyString,
  writeShellSingleQuoted,
  writeTypeScriptLiteral,
} = require('../lib/codeSamples/literals');

const EXAMPLE_VALUE = { name: 'Spring promo', size: 20, isPublic: true, tags: ['a', 'b'], owner: null, settings: { theme: 'dark' } };

test('TypeScript: objects open over lines with a trailing comma, short lists of scalars stay on a line', () => {
  assert.equal(
    writeTypeScriptLiteral(EXAMPLE_VALUE),
    ["{", "  name: 'Spring promo',", '  size: 20,', '  isPublic: true,', "  tags: ['a', 'b'],", '  owner: null,', '  settings: {', "    theme: 'dark',", '  },', '}'].join('\n'),
  );
});

test('TypeScript: a key that is not an identifier is quoted, a quote in a string is escaped, and empty containers are written closed', () => {
  assert.equal(writeTypeScriptLiteral({ 'x-key': "it's", empty: {}, none: [] }), ["{", "  'x-key': 'it\\'s',", '  empty: {},', '  none: [],', '}'].join('\n'));
});

test('TypeScript: the indentation level says where the closing bracket sits', () => {
  assert.equal(writeTypeScriptLiteral({ a: 1 }, 1), '{\n    a: 1,\n  }');
});

test('TypeScript: code placed in a value is written as it is, and a list holding it still reads as a list of scalars', () => {
  assert.equal(writeTypeScriptLiteral({ at: codeExpression("new Date('2027-01-31T00:00:00Z')") }), "{\n  at: new Date('2027-01-31T00:00:00Z'),\n}");
  assert.equal(writeTypeScriptLiteral([codeExpression('randomUUID()')]), '[randomUUID()]');
});

test('Python: booleans and null are capitalised, keys are in double quotes, nested objects are indented by four', () => {
  assert.equal(
    writePythonLiteral({ ok: true, no: false, nothing: null, nested: { a: [1, 2] } }),
    ['{', '    "ok": True,', '    "no": False,', '    "nothing": None,', '    "nested": {', '        "a": [1, 2],', '    },', '}'].join('\n'),
  );
});

test('Ruby: a key that can be a symbol is one, any other is a string with a hash rocket, and there is no trailing comma', () => {
  assert.equal(writeRubyLiteral({ name: 'x', 'two words': 1, list: [true] }), ['{', "  name: 'x',", "  'two words' => 1,", '  list: [true]', '}'].join('\n'));
});

test('Ruby: a text with a line break is written in double quotes, because single quotes do not read escapes', () => {
  assert.equal(writeRubyString('one\ntwo'), '"one\\ntwo"');
  assert.equal(writeRubyString("it's"), "'it\\'s'");
  assert.equal(writeRubyString('#{danger}\n'), '"\\#{danger}\\n"');
});

test('quotes: single quotes escape the backslash, the quote and the line breaks; double quotes are what JSON writes', () => {
  assert.equal(quoteWithSingleQuotes("a\\b'c\nd"), "'a\\\\b\\'c\\nd'");
  assert.equal(quoteWithDoubleQuotes('say "hi"'), '"say \\"hi\\""');
});

test('Go: a raw string between backticks, a quoted one when the text holds a backtick', () => {
  assert.equal(writeGoStringLiteral('{"a": 1}'), '`{"a": 1}`');
  assert.equal(writeGoStringLiteral('has ` tick'), '"has ` tick"');
});

test('Java: a text block with the indentation of the block, backslashes doubled and a run of three quotes broken', () => {
  assert.equal(writeJavaTextBlock('{\n  "a": 1\n}', '    '), '"""\n    {\n      "a": 1\n    }\n    """');
  assert.equal(writeJavaTextBlock('a\\b', ''), '"""\na\\\\b\n"""');
  assert.ok(!writeJavaTextBlock('x"""y', '').slice(3, -3).includes('"""'));
});

test('C#: a raw string that opens with more quotes than the longest run in the text, and at least three', () => {
  assert.equal(writeCSharpRawString('{"a": 1}', '  '), '"""\n  {"a": 1}\n  """');
  assert.equal(writeCSharpRawString('say """hi"""', ''), '""""\nsay """hi"""\n""""');
});

test('PHP: single quotes escape only the backslash and the quote, so the JSON of a body keeps its line breaks', () => {
  assert.equal(writePhpStringLiteral("{\n  \"a\": \"it's\"\n}"), "'{\n  \"a\": \"it\\'s\"\n}'");
});

test('shell: a single quote inside a single-quoted word is closed, escaped and opened again', () => {
  assert.equal(writeShellSingleQuoted("it's"), "'it'\\''s'");
});
