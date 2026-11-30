'use strict';

/**
 * Writes an example value (parsed JSON) as a literal of a language: an object in TypeScript, a dict in Python, a hash in Ruby.
 *
 * The languages that deserialise a JSON string into a model (Go, Java, C#, PHP) do not get a literal: they get the JSON as a string
 * literal, written by the `…StringLiteral` helpers below, because that is the one form that is right for every nested model.
 */

/** Longest a one-line list of scalars may be before it is broken over lines. */
const MOST_INLINE_LIST_WIDTH = 60;

/**
 * A piece of code placed in a value: `new Date('2027-01-31T00:00:00Z')` where the JSON has a string. A literal writer puts its text
 * where the value would be, as it is.
 */
class CodeExpression {
  constructor(text) {
    this.text = text;
  }
}

/** Marks `text` as code, for the literal writers. */
function codeExpression(text) {
  return new CodeExpression(text);
}

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RUBY_SYMBOL_PATTERN = /^[a-z_][A-Za-z0-9_]*$/;

/** A string in single quotes, with the backslash, the quote and the line breaks escaped: right for TypeScript, Ruby and PHP. */
function quoteWithSingleQuotes(text) {
  return `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
}

/**
 * A string for Ruby. Single quotes read no escapes (`'\n'` is a backslash and an n), so a text with a line break or a tab is written in
 * double quotes, the way JSON writes it, with the `#` that would start an interpolation escaped.
 */
function writeRubyString(text) {
  const asText = String(text);
  if (/[\n\r\t]/.test(asText)) return JSON.stringify(asText).replace(/#(?=[{$@])/g, '\\#');
  return `'${asText.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** A string in double quotes the way JSON writes it, which Python, Go and C# read the same way. */
function quoteWithDoubleQuotes(text) {
  return JSON.stringify(String(text));
}

/**
 * One dialect per language: how it writes the pieces of a literal. `writeEntry(key, valueText)` writes one `key: value` pair.
 */
const DIALECTS = {
  typescript: {
    indentUnit: '  ',
    openObject: '{',
    closeObject: '}',
    openList: '[',
    closeList: ']',
    nullText: 'null',
    trueText: 'true',
    falseText: 'false',
    hasTrailingComma: true,
    writeString: quoteWithSingleQuotes,
    writeEntry: (key, valueText) => `${IDENTIFIER_PATTERN.test(key) ? key : quoteWithSingleQuotes(key)}: ${valueText}`,
  },
  python: {
    indentUnit: '    ',
    openObject: '{',
    closeObject: '}',
    openList: '[',
    closeList: ']',
    nullText: 'None',
    trueText: 'True',
    falseText: 'False',
    hasTrailingComma: true,
    writeString: quoteWithDoubleQuotes,
    writeEntry: (key, valueText) => `${quoteWithDoubleQuotes(key)}: ${valueText}`,
  },
  ruby: {
    indentUnit: '  ',
    openObject: '{',
    closeObject: '}',
    openList: '[',
    closeList: ']',
    nullText: 'nil',
    trueText: 'true',
    falseText: 'false',
    hasTrailingComma: false,
    writeString: writeRubyString,
    writeEntry: (key, valueText) => (RUBY_SYMBOL_PATTERN.test(key) ? `${key}: ${valueText}` : `${writeRubyString(key)} => ${valueText}`),
  },
};

function isScalar(value) {
  return value === null || value === undefined || typeof value !== 'object' || value instanceof CodeExpression;
}

/**
 * Writes a value as a literal of a dialect. Objects and lists with content open over lines, one entry a line, unless it is a short list
 * of scalars; an empty one is written closed.
 *
 * @param {unknown} value the parsed JSON value
 * @param {object} dialect one of `DIALECTS`
 * @param {number} indentLevel how deep the literal starts (its closing bracket sits at this level)
 * @returns {string}
 */
function writeLiteral(value, dialect, indentLevel = 0) {
  if (value instanceof CodeExpression) return value.text;
  if (value === null || value === undefined) return dialect.nullText;
  if (typeof value === 'string') return dialect.writeString(value);
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? dialect.trueText : dialect.falseText;

  const innerIndentation = dialect.indentUnit.repeat(indentLevel + 1);
  const outerIndentation = dialect.indentUnit.repeat(indentLevel);
  const trailingComma = dialect.hasTrailingComma ? ',' : '';

  if (Array.isArray(value)) {
    if (value.length === 0) return `${dialect.openList}${dialect.closeList}`;
    const itemTexts = value.map((item) => writeLiteral(item, dialect, indentLevel + 1));
    const inlineText = `${dialect.openList}${itemTexts.join(', ')}${dialect.closeList}`;
    if (value.every(isScalar) && inlineText.length <= MOST_INLINE_LIST_WIDTH) return inlineText;
    return `${dialect.openList}\n${itemTexts.map((itemText) => `${innerIndentation}${itemText}`).join(',\n')}${trailingComma}\n${outerIndentation}${dialect.closeList}`;
  }

  const entries = Object.entries(value);
  if (entries.length === 0) return `${dialect.openObject}${dialect.closeObject}`;
  const entryTexts = entries.map(([key, entryValue]) => `${innerIndentation}${dialect.writeEntry(key, writeLiteral(entryValue, dialect, indentLevel + 1))}`);
  return `${dialect.openObject}\n${entryTexts.join(',\n')}${trailingComma}\n${outerIndentation}${dialect.closeObject}`;
}

/** A value as TypeScript writes it: `{ name: 'Example', size: 20 }`, opened over lines when it has content. */
function writeTypeScriptLiteral(value, indentLevel = 0) {
  return writeLiteral(value, DIALECTS.typescript, indentLevel);
}

/** A value as Python writes it: `{"name": "Example", "size": 20}`. */
function writePythonLiteral(value, indentLevel = 0) {
  return writeLiteral(value, DIALECTS.python, indentLevel);
}

/** A value as Ruby writes it: `{ name: 'Example', size: 20 }`. */
function writeRubyLiteral(value, indentLevel = 0) {
  return writeLiteral(value, DIALECTS.ruby, indentLevel);
}

/** A string for Go: a raw string between backticks, or a quoted one when the text holds a backtick itself. */
function writeGoStringLiteral(text) {
  return text.includes('`') ? JSON.stringify(text) : `\`${text}\``;
}

/**
 * A multi-line string for Java: a text block (Java 15 and later). Backslashes are doubled, because a text block reads escapes, and a
 * run of three quotes is broken so it cannot close the block.
 *
 * @param {string} text the JSON text, over several lines
 * @param {string} indentation the indentation of the lines of the block, and of its closing quotes
 * @returns {string}
 */
function writeJavaTextBlock(text, indentation) {
  const escapedText = text.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"');
  const indentedLines = escapedText
    .split('\n')
    .map((line) => (line.length > 0 ? `${indentation}${line}` : line))
    .join('\n');
  return `"""\n${indentedLines}\n${indentation}"""`;
}

/**
 * A multi-line string for C#: a raw string literal (C# 11 and later), which reads no escapes. It opens with more quotes than the
 * longest run of quotes in the text, and at least three.
 *
 * @param {string} text the JSON text, over several lines
 * @param {string} indentation the indentation of the lines of the literal, which C# strips by the closing quotes
 * @returns {string}
 */
function writeCSharpRawString(text, indentation) {
  const longestQuoteRun = Math.max(0, ...(text.match(/"+/g) || []).map((run) => run.length));
  const delimiter = '"'.repeat(Math.max(3, longestQuoteRun + 1));
  const indentedLines = text
    .split('\n')
    .map((line) => (line.length > 0 ? `${indentation}${line}` : line))
    .join('\n');
  return `${delimiter}\n${indentedLines}\n${indentation}${delimiter}`;
}

/**
 * A string for PHP in single quotes. Only the backslash and the quote are escaped there, and a line break stays a line break, so the
 * JSON of a body can sit in it over several lines (`ObjectSerializer::deserialize(json_decode('…'), …)`).
 */
function writePhpStringLiteral(text) {
  return `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** A string for a Bash single-quoted word: the quote is closed, escaped and opened again. */
function writeShellSingleQuoted(text) {
  return `'${String(text).replace(/'/g, "'\\''")}'`;
}

module.exports = {
  CodeExpression,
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
};
