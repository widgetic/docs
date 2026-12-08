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
  pickLogoMarkCut,
  planBrandAssets,
  readCssCustomProperties,
  readLogoOutlines,
  renderLogoSvg,
  resolveColor,
} = require('../lib/brandAssets');

const REPOSITORY_ROOT = path.resolve(__dirname, '../..');

/** A component shaped like the marketing site's `Logo.svelte` since 7 Dec 2026: the mark comes from the folder of the mark, the word is one outline. */
const LOGO_COMPONENT_SOURCE = `
<script lang="ts">
	import { logoMarkCutFor, logoMarkWidthFor } from '$lib/brand/logo-mark/logoMark';
	const lockupHeight = 32;
	const markHeight = 30.16;
	const markCut = logoMarkCutFor(markHeight);
	const markWidth = logoMarkWidthFor(markHeight);
	const markTop = Math.round(((lockupHeight - markHeight) / 2) * 100) / 100;
	const markClass = $derived(tone === 'white' ? 'fill-white' : tone === 'lightest-green' ? 'fill-lightest-green' : 'fill-primary');
	const wordmarkClass = $derived(tone === 'white' ? 'fill-white' : tone === 'lightest-green' ? 'fill-lightest-green' : 'fill-foreground');
</script>

<svg class={className} width="142" height="32" viewBox="0 0 142 32" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Widgetic">
	<title>Widgetic</title>
	<svg x="0" y={markTop} width={markWidth} height={markHeight} viewBox="0 0 {markCut.viewBoxWidth} {markCut.viewBoxHeight}">
		<path class={markClass} d={markCut.pathData} />
	</svg>
	<path
		class={wordmarkClass}
		d="M30 30
		L31 31Z"
	/>
</svg>
`;

/** The folder of the mark: one file for each cut, the name says which heights it is for (the box and the outline differ so the cut that is picked shows). */
const LOGO_MARK_FILES = {
  'logo-mark_master_40px-and-up.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="33" height="40" viewBox="0 0 33 40" fill="none">\n<!-- a comment -->\n<path d="M1 1L9 9Z" fill="#314F2F"/>\n</svg>',
  'logo-mark_small-cut_24px-to-40px.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="26.5" height="32" viewBox="0 0 26.5 32" fill="none">\n<path d="M2 2L3 3Z" fill="#314F2F"/>\n</svg>',
  'logo-mark_mini_under-24px.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="24" viewBox="0 0 20 24" fill="none">\n<path d="M4 4L5 5Z" fill="#314F2F"/>\n</svg>',
};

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
  return planBrandAssets({ logoComponentSource: LOGO_COMPONENT_SOURCE, logoMarkSvgByFileName: LOGO_MARK_FILES, designTokensCss: DESIGN_TOKENS_CSS, siteFaviconBytes: SITE_FAVICON_BYTES });
}

test('the mark is the cut of the folder for the height the component shows it at, put where the component puts it, and the word is the component\'s outline', () => {
  // 30.16 px high: the small cut (24 up to 40), 26.5 x 32 in its own box. The box is 24.98 wide (30.16 x 26.5 / 32) at y 0.92 (the lockup is 32 high).
  // The drawing fits the box (0.9425, the height decides) and is centred, so it starts a hair in from the left edge.
  assert.deepEqual(readLogoOutlines(LOGO_COMPONENT_SOURCE, LOGO_MARK_FILES), {
    markOutline: 'M2 2L3 3Z',
    markTransform: 'translate(0.0019 0.92) scale(0.9425)',
    markCutFile: 'logo-mark_small-cut_24px-to-40px.svg',
    wordmarkOutline: 'M30 30 L31 31Z',
  });
});

test('a component that is drawn another way is refused, so a redraw is read before it is copied', () => {
  assert.throws(
    () => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace(LOGO_VIEW_BOX, '0 0 150 32'), LOGO_MARK_FILES),
    /"0 0 150 32" view box, not "0 0 142 32"/,
  );
  // the mark drawn as a path of the lockup again (the way it was before the folder of the mark)
  const markAsAPath = LOGO_COMPONENT_SOURCE.replace(/<svg x="0"[\s\S]*?<\/svg>/, '<path class={markClass} d="M1 1L2 2Z" />');
  assert.throws(() => readLogoOutlines(markAsAPath, LOGO_MARK_FILES), /no longer draws the mark as <svg x="0" y=\{markTop\}/);
  // the mark's place worked out another way
  const otherTop = LOGO_COMPONENT_SOURCE.replace('/ 2) * 100) / 100', '/ 3) * 100) / 100');
  assert.throws(() => readLogoOutlines(otherTop, LOGO_MARK_FILES), /no longer draws the mark as <svg x="0" y=\{markTop\}/);
  // the word as two paths, or not by the class this module looks for
  const twoWords = LOGO_COMPONENT_SOURCE.replace(/<\/svg>\s*$/, '<path class={wordmarkClass} d="M1 1Z" /></svg>');
  assert.throws(() => readLogoOutlines(twoWords, LOGO_MARK_FILES), /one <path class=\{wordmarkClass\} d="..."\/> \(found 2\)/);
  assert.throws(() => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace('class={wordmarkClass}\n\t\td=', 'class={otherClass}\n\t\td='), LOGO_MARK_FILES), /\(found 0\)/);
  // a number the placement is read from, gone or changed
  assert.throws(() => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace('const markHeight = 30.16;', 'const markHeight = height;'), LOGO_MARK_FILES), /no longer declares "const markHeight = <number>;"/);
  assert.throws(() => readLogoOutlines(LOGO_COMPONENT_SOURCE.replace('const lockupHeight = 32;', 'const lockupHeight = 40;'), LOGO_MARK_FILES), /lockup height of 40, not 32/);
});

test('the cut of the mark is the file whose size range holds the height, the range ends being the next cut\'s start', () => {
  assert.equal(pickLogoMarkCut(LOGO_MARK_FILES, 30.16).fileName, 'logo-mark_small-cut_24px-to-40px.svg');
  assert.equal(pickLogoMarkCut(LOGO_MARK_FILES, 24).fileName, 'logo-mark_small-cut_24px-to-40px.svg');
  assert.equal(pickLogoMarkCut(LOGO_MARK_FILES, 23.99).fileName, 'logo-mark_mini_under-24px.svg');
  assert.equal(pickLogoMarkCut(LOGO_MARK_FILES, 40).fileName, 'logo-mark_master_40px-and-up.svg');
  assert.deepEqual(
    { ...pickLogoMarkCut(LOGO_MARK_FILES, 40), fileName: undefined },
    { fileName: undefined, minHeight: 40, maxHeight: Infinity, viewBoxWidth: 33, viewBoxHeight: 40, outline: 'M1 1L9 9Z' },
  );
});

test('a folder of the mark that leaves a height without a cut, or that is not what an export looks like, is refused', () => {
  const { 'logo-mark_small-cut_24px-to-40px.svg': small, ...withoutSmall } = LOGO_MARK_FILES;
  assert.throws(() => pickLogoMarkCut(withoutSmall, 30.16), /leave a gap or an overlap/);
  assert.throws(() => pickLogoMarkCut({ ...withoutSmall, 'logo-mark_small-cut_24px-to-39px.svg': small }, 30.16), /leave a gap or an overlap/);
  const { 'logo-mark_mini_under-24px.svg': mini, ...withoutMini } = LOGO_MARK_FILES;
  assert.throws(() => pickLogoMarkCut(withoutMini, 30.16), /smallest cut of the mark must be "under-<n>px"/);
  const { 'logo-mark_master_40px-and-up.svg': master, ...withoutMaster } = LOGO_MARK_FILES;
  assert.throws(() => pickLogoMarkCut(withoutMaster, 30.16), /largest cut of the mark must be "<n>px-and-up"/);
  assert.throws(() => pickLogoMarkCut({}, 30.16), /holds no logo-mark_\*\.svg file/);
  assert.throws(() => pickLogoMarkCut({ ...LOGO_MARK_FILES, 'logo-mark_small-cut_around-30px.svg': small }, 30.16), /size range "around-30px" is none of/);
  assert.throws(() => pickLogoMarkCut({ ...LOGO_MARK_FILES, 'mark.svg': small }, 30.16), /is not named logo-mark_<cut>_<size range>\.svg/);
  assert.throws(
    () => pickLogoMarkCut({ ...LOGO_MARK_FILES, 'logo-mark_small-cut_24px-to-40px.svg': small.replace('viewBox="0 0 26.5 32"', 'viewBox="1 1 26.5 32"') }, 30.16),
    /has no view box that begins at 0 0/,
  );
  assert.throws(
    () => pickLogoMarkCut({ ...LOGO_MARK_FILES, 'logo-mark_small-cut_24px-to-40px.svg': small.replace('</svg>', '<path d="M5 5Z"/></svg>') }, 30.16),
    /exactly one path, it has 2/,
  );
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
  assert.match(lightText, /<g transform="translate\(0\.0019 0\.92\) scale\(0\.9425\)"><path fill="#204427" d="M2 2L3 3Z"\/><\/g>/);
  assert.match(lightText, /<path fill="#152e1a" d="M30 30 L31 31Z"\/>/);
  const darkText = darkLogo.content.toString();
  assert.match(darkText, /<g transform="translate\(0\.0019 0\.92\) scale\(0\.9425\)"><path fill="#edfbef" d="M2 2L3 3Z"\/><\/g>/);
  assert.match(darkText, /<path fill="#edfbef" d="M30 30 L31 31Z"\/>/);
  assert.equal(Buffer.compare(favicon.content, SITE_FAVICON_BYTES), 0);
});

test('a logo file keeps the size and the view box of the drawing and names itself for screen readers', () => {
  const text = renderLogoSvg({ markOutline: 'M1 1Z', markTransform: 'translate(0 1) scale(0.5)', wordmarkOutline: 'M2 2Z', markColor: '#000000', wordmarkColor: '#111111' });
  assert.match(text, /^<svg width="142" height="32" viewBox="0 0 142 32" /);
  assert.match(text, /aria-label="Widgetic"/);
  assert.match(text, /<title>Widgetic<\/title>/);
  assert.ok(text.endsWith('</svg>\n'));
});

test('the plan is refused when the component stops colouring the logo with a class this site is made with', () => {
  const recoloured = LOGO_COMPONENT_SOURCE.replaceAll("'fill-lightest-green'", "'fill-pale-green'");
  assert.throws(
    () => planBrandAssets({ logoComponentSource: recoloured, logoMarkSvgByFileName: LOGO_MARK_FILES, designTokensCss: DESIGN_TOKENS_CSS, siteFaviconBytes: SITE_FAVICON_BYTES }),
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

test('the committed logos are the two outlines of the logo in the colours of the tones (the mark in a group that places it), each file with no colour but its own', () => {
  for (const [mode, expectedColors] of Object.entries({ light: ['#204427', '#152e1a'], dark: ['#edfbef', '#edfbef'] })) {
    const text = fs.readFileSync(path.join(REPOSITORY_ROOT, LOGO_FILES[mode]), 'utf8');
    assert.match(text, new RegExp(`viewBox="${LOGO_VIEW_BOX}"`), `${LOGO_FILES[mode]} keeps the view box of the drawing`);
    const fills = [...text.matchAll(/<path fill="(#[0-9a-f]{6})" d="/g)].map((match) => match[1]);
    assert.deepEqual(fills, expectedColors, `${LOGO_FILES[mode]} has two outlines, the mark and the word`);
    assert.equal((text.match(/<path /g) || []).length, 2, `${LOGO_FILES[mode]} draws nothing but the mark and the word`);
    assert.match(text, /<g transform="translate\([-\d. ]+\) scale\([\d.]+\)"><path fill="#[0-9a-f]{6}" d="[^"]+"\/><\/g>/, `${LOGO_FILES[mode]} places the mark with one group`);
  }
});
