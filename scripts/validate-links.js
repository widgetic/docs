#!/usr/bin/env node

/**
 * Validate internal links in documentation
 *
 * This script checks that every internal link in the MDX pages points at a page that exists and,
 * when it has a `#anchor`, at a heading that exists on that page, preventing broken links in the
 * documentation. The checks themselves live in `scripts/lib/linkValidation.js`.
 *
 * Usage:
 *   npm run validate-links
 *   node scripts/validate-links.js
 */

const path = require('node:path');
const { validateLinks } = require('./lib/linkValidation');

const DOCS_ROOT = path.resolve(__dirname, '..');

function main() {
  console.log('🔍 Validating documentation links...\n');

  const { fileCount, linkCount, anchorCount, errors } = validateLinks({ docsRoot: DOCS_ROOT });
  console.log(`Found ${fileCount} MDX files\n`);
  console.log(`Checked ${linkCount} internal links, ${anchorCount} of them with an anchor\n`);

  if (errors.length === 0) {
    console.log('✅ All links are valid!');
    return 0;
  }

  console.log(`❌ Found ${errors.length} broken links:\n`);

  for (const error of errors) {
    console.log(`  ${error.file}`);
    console.log(`    → ${error.link}`);
    console.log(`    ${error.message}\n`);
  }

  return 1;
}

try {
  process.exit(main());
} catch (error) {
  console.error('❌ Error validating links:', error.message);
  process.exit(1);
}
