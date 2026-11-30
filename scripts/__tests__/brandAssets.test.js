'use strict';

/**
 * Tests for the logo and favicon of this site (`scripts/lib/brandAssets.js`): they are the marketing site's, made from its component, its
 * design tokens and its favicon, and a change on that side must be noticed instead of copied wrongly.
 *
 * Run with: node --test scripts/__tests__/brandAssets.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  FAVICON_FILE,
  LOGO_FILES,
  LOGO_VIEW_BOX,
  colorOfFillClass,
  findBrandAssetProblems,
  findDocsConfigProblems,
  planBrandAssets,
  readCssCustomProperties,
  readLogoOutlines,
  renderLogoSvg,
  resolveColor,
} = require('../lib/brandAssets');

const REPOSITORY_ROOT = path.resolve(__dirname, '../..');

/** A component shaped like the marketing site's `Logo.svelte`, with short outlines. */
const LOGO_COMPONENT_SOURCE = `
<script lang="ts">
	const markClass = $derived(tone === 'white' ? 'fill-white' : tone === 'lightest-green' ? 'fill-lightest-green' : 'fill-primary');
	const wordmarkClass = $derived(tone === 'white' ? 'fill-white' : tone === 'lightest-green' ? 'fill-lightest-green' : 'fill-foreground');
</script>

<svg class={className} width="142" height="32" viewBox="0 0 142 32" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Widgetic">
	<title>Widgetic</title>
	<path
		class={markClass}
		d="M1 1L2 2Z"
	/>
	<path
		class={wordmarkClass}
		d="M30 30
		L31 31Z"
	/>
</svg>
`;

/** The shape of the design tokens: the primitives, a semantic layer that points at them, and a dark block that redefines the semantic names. */
const DESIGN_TOKENS_CSS = `
@theme {
	/* --color-dark: a comment that names a token must not count as a declaration */
	--color-dark: #152E1A;
	--color-deep-forest-green: #204427;
	--color-sage-green: #4cbf61;
	--color-lightest-green: #edfbef;
}
:root {
	--foreground: var(--color-dark);
	--primary: var(--color-deep-forest-green);
}
.dark {
	--foreground: var(--color-lightest-green);
	--primary: var(--color-sage-green);
}
@theme inline {
	--color-foreground: var(--foreground);
	--color-primary: var(--primary);
}
`;

const SITE_FAVICON_BYTES = Buffer.from('<svg id="favicon"/>');

function planFixtureAssets() {
  return planBrandAssets({ logoComponentSource: LOGO_COMPONENT_SOURCE, designTokensCss: DESIGN_TOKENS_CSS, siteFaviconBytes: SITE_FAVICON_BYTES });
}

test('the outlines of the logo are read from the two paths of the component, mark first', () => {
  assert.deepEqual(readLogoOutlines(LOGO_COMPONENT_SOURCE), { markOutline: 'M1 1L2 2Z', wordmarkOutline: 'M30 30 L31 31Z' });
});

test('a component with another view box, another number of paths or other class names is refused, so a redraw is read before it is copied', () => {
  assert.throws(() => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace(LOGO_VIEW_BOX, '0 0 150 32')), /"0 0 150 32" view box, not "0 0 142 32"/);
  assert.throws(() => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace(/<path[\s\S]*?\/>\s*(?=<path)/, '')), /found 1 path: wordmarkClass/);
  assert.throws(() => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace(/markClass\}/, 'otherClass}')), /found 2 paths: otherClass, wordmarkClass/);
});

test('the custom properties of the design tokens skip comments and keep the first value of a name, the light one', () => {
  const properties = readCssCustomProperties(DESIGN_TOKENS_CSS);
  assert.equal(properties.get('--color-dark'), '#152E1A');
  assert.equal(properties.get('--primary'), 'var(--color-deep-forest-green)');
  assert.equal(properties.get('--foreground'), 'var(--color-dark)');
});

test('a fill class paints with the colour its token ends in, through the semantic layer', () => {
  const properties = readCssCustomProperties(DESIGN_TOKENS_CSS);
  assert.equal(colorOfFillClass(properties, 'fill-primary'), '#204427');
  assert.equal(colorOfFillClass(properties, 'fill-foreground'), '#152e1a');
  assert.equal(colorOfFillClass(properties, 'fill-lightest-green'), '#edfbef');
});

test('a colour that cannot be followed to a hex value is an error that names the token', () => {
  const properties = readCssCustomProperties('--color-a: var(--color-b); --color-b: var(--color-a); --color-c: oklch(0.5 0.1 150); --color-d: var(--missing);');
  assert.throws(() => resolveColor(properties, '--color-a'), /round in a circle: --color-a -> --color-b -> --color-a/);
  assert.throws(() => resolveColor(properties, '--color-c'), /--color-c is "oklch\(0.5 0.1 150\)"/);
  assert.throws(() => resolveColor(properties, '--color-d'), /no --missing \(named by --color-d\)/);
});

test('the plan holds one logo for each mode, in the marketing site colours, and the favicon unchanged', () => {
  const plannedFiles = planFixtureAssets();
  assert.deepEqual(
    plannedFiles.map((plannedFile) => plannedFile.file),
    [LOGO_FILES.light, LOGO_FILES.dark, FAVICON_FILE],
  );

  const [lightLogo, darkLogo, favicon] = plannedFiles;
  const lightText = lightLogo.content.toString();
  assert.match(lightText, /<path fill="#204427" d="M1 1L2 2Z"\/>/);
  assert.match(lightText, /<path fill="#152e1a" d="M30 30 L31 31Z"\/>/);
  const darkText = darkLogo.content.toString();
  assert.match(darkText, /<path fill="#edfbef" d="M1 1L2 2Z"\/>/);
  assert.match(darkText, /<path fill="#edfbef" d="M30 30 L31 31Z"\/>/);
  assert.equal(Buffer.compare(favicon.content, SITE_FAVICON_BYTES), 0);
});

test('a logo file keeps the size and the view box of the drawing and names itself for screen readers', () => {
  const text = renderLogoSvg({ markOutline: 'M1 1Z', wordmarkOutline: 'M2 2Z', markColor: '#000000', wordmarkColor: '#111111' });
  assert.match(text, /^<svg width="142" height="32" viewBox="0 0 142 32" /);
  assert.match(text, /aria-label="Widgetic"/);
  assert.match(text, /<title>Widgetic<\/title>/);
  assert.ok(text.endsWith('</svg>\n'));
});

test('the plan is refused when the component stops colouring the logo with a class this site is made with', () => {
  const recoloured = LOGO_COMPONENT_SOURCE.replaceAll("'fill-lightest-green'", "'fill-pale-green'");
  assert.throws(
    () => planBrandAssets({ logoComponentSource: recoloured, designTokensCss: DESIGN_TOKENS_CSS, siteFaviconBytes: SITE_FAVICON_BYTES }),
    /no longer colours the logo with 'fill-lightest-green', which the dark logo/,
  );
});

test('a committed file that is missing or differs is reported, and a current one is not', () => {
  const plannedFiles = planFixtureAssets();
  const current = new Map(plannedFiles.map((plannedFile) => [plannedFile.file, plannedFile.content]));
  assert.deepEqual(findBrandAssetProblems(plannedFiles, current), []);

  const behind = new Map(current);
  behind.set(LOGO_FILES.light, Buffer.from('an older logo'));
  behind.set(FAVICON_FILE, undefined);
  const problems = findBrandAssetProblems(plannedFiles, behind);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /brand\/logo-light\.svg is not what the marketing site draws now \(the light logo: the mark in #204427 and the word in #152e1a\)/);
  assert.match(problems[1], /brand\/favicon\.svg is missing/);
});

test('docs.json must point at the three files this module keeps current', () => {
  assert.deepEqual(
    findDocsConfigProblems({ logo: { light: '/brand/logo-light.svg', dark: '/brand/logo-dark.svg' }, favicon: '/brand/favicon.svg' }),
    [],
  );
  const problems = findDocsConfigProblems({ logo: { light: '/brand/old.svg', dark: '/brand/logo-dark.svg' } });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /"logo.light" is "\/brand\/old.svg", not "\/brand\/logo-light.svg"/);
  assert.match(problems[1], /"favicon" is undefined, not "\/brand\/favicon.svg"/);
});

test('the committed logos are the two outlines of the logo in the colours of the tones, each file with no colour but its own', () => {
  for (const [mode, expectedColors] of Object.entries({ light: ['#204427', '#152e1a'], dark: ['#edfbef', '#edfbef'] })) {
    const text = fs.readFileSync(path.join(REPOSITORY_ROOT, LOGO_FILES[mode]), 'utf8');
    assert.match(text, new RegExp(`viewBox="${LOGO_VIEW_BOX}"`), `${LOGO_FILES[mode]} keeps the view box of the drawing`);
    const fills = [...text.matchAll(/<path fill="(#[0-9a-f]{6})" d="/g)].map((match) => match[1]);
    assert.deepEqual(fills, expectedColors, `${LOGO_FILES[mode]} has two outlines, the mark and the word`);
    assert.equal((text.match(/<path /g) || []).length, 2, `${LOGO_FILES[mode]} draws nothing but the mark and the word`);
  }
});
