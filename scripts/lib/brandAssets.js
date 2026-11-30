'use strict';

/**
 * The logo and the favicon of this site, made from the ones of the marketing site.
 *
 * Pure: it reads the text of the marketing site's `Logo.svelte` (the two outlines of the logo, the mark and the word "widgetic"), the text of
 * the design tokens (the colours) and the favicon, and says which files `brand/` holds. `scripts/sync-brand-assets.js` writes them and
 * `scripts/check-brand-assets.js` compares them with what is committed.
 *
 * The component draws the logo once and colours it with a Tailwind class for each tone it is shown in; the two tones this site needs are
 * the default one (`color`, for a light surface) and the lightest green (for the dark footer, and so for the dark mode here). Their classes
 * are named below and looked up in the component, so a tone that is renamed or recoloured there is noticed instead of copied wrongly.
 */

/** The folder of this repository that holds the files below. */
const BRAND_DIRECTORY = 'brand';

const LOGO_VIEW_BOX = '0 0 142 32';
const LOGO_WIDTH = 142;
const LOGO_HEIGHT = 32;

/** The file of each mode: the light mode shows the dark logo, the dark mode shows the light one (docs.json: `logo.light`, `logo.dark`). */
const LOGO_FILES = {
  light: `${BRAND_DIRECTORY}/logo-light.svg`,
  dark: `${BRAND_DIRECTORY}/logo-dark.svg`,
};

const FAVICON_FILE = `${BRAND_DIRECTORY}/favicon.svg`;

/**
 * The classes that colour the logo in the tone each mode needs, as the component names them (`fill-primary`, `fill-foreground`,
 * `fill-lightest-green`). A Tailwind `fill-<name>` paints with the design token `--color-<name>`.
 */
const LOGO_TONES = {
  light: { markClass: 'fill-primary', wordmarkClass: 'fill-foreground' },
  dark: { markClass: 'fill-lightest-green', wordmarkClass: 'fill-lightest-green' },
};

const GENERATED_NOTICE = 'Made by scripts/sync-brand-assets.js from the marketing site (Frontend/site). Do not edit: npm run sync-brand-assets.';

/**
 * The two outlines of the logo, in the order the component draws them: the mark first, then the word.
 *
 * @param {string} logoComponentSource the text of `Logo.svelte`
 * @returns {{ markOutline: string, wordmarkOutline: string }}
 */
function readLogoOutlines(logoComponentSource) {
  const viewBoxMatch = /viewBox="([^"]+)"/.exec(logoComponentSource);
  if (!viewBoxMatch || viewBoxMatch[1] !== LOGO_VIEW_BOX) {
    throw new Error(
      `The logo of the marketing site is drawn on a ${viewBoxMatch ? `"${viewBoxMatch[1]}"` : 'missing'} view box, not "${LOGO_VIEW_BOX}". Check the new drawing, then change LOGO_VIEW_BOX in scripts/lib/brandAssets.js.`,
    );
  }

  const outlines = [...logoComponentSource.matchAll(/<path\s+class=\{(\w+)\}\s+d="([^"]+)"\s*\/>/g)].map((match) => ({
    classVariable: match[1],
    outline: match[2].replace(/\s+/g, ' ').trim(),
  }));
  const [markPath, wordmarkPath] = outlines;
  if (outlines.length !== 2 || markPath.classVariable !== 'markClass' || wordmarkPath.classVariable !== 'wordmarkClass') {
    throw new Error(
      `Logo.svelte no longer draws the logo as two <path class={markClass} d="..."/> and <path class={wordmarkClass} d="..."/> (found ${outlines.length} path${outlines.length === 1 ? '' : 's'}: ${outlines.map((path) => path.classVariable).join(', ') || 'none'}). Read the new component, then change readLogoOutlines in scripts/lib/brandAssets.js.`,
    );
  }
  return { markOutline: markPath.outline, wordmarkOutline: wordmarkPath.outline };
}

/** Every `--name: value;` of a stylesheet. A name declared twice keeps its first value: the light mode comes before the `.dark` block. */
function readCssCustomProperties(cssText) {
  const withoutComments = String(cssText).replace(/\/\*[\s\S]*?\*\//g, '');
  const properties = new Map();
  for (const match of withoutComments.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
    if (!properties.has(match[1])) properties.set(match[1], match[2].trim());
  }
  return properties;
}

/**
 * The hex colour a custom property ends in, following `var(--other)` references (`--color-primary` is `var(--primary)`, which is
 * `var(--color-deep-forest-green)`, which is `#204427`).
 */
function resolveColor(properties, propertyName, followedNames = []) {
  if (followedNames.includes(propertyName)) {
    throw new Error(`The design tokens go round in a circle: ${[...followedNames, propertyName].join(' -> ')}.`);
  }
  const value = properties.get(propertyName);
  if (value === undefined) {
    throw new Error(`The design tokens have no ${propertyName}${followedNames.length > 0 ? ` (named by ${followedNames[followedNames.length - 1]})` : ''}.`);
  }
  const referenceMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
  if (referenceMatch) return resolveColor(properties, referenceMatch[1], [...followedNames, propertyName]);
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  throw new Error(`${propertyName} is "${value}" in the design tokens, which is not a #rrggbb colour. Change resolveColor in scripts/lib/brandAssets.js to read it.`);
}

/** The colour a Tailwind `fill-<name>` class paints with, from the design tokens. */
function colorOfFillClass(properties, fillClass) {
  const name = fillClass.replace(/^fill-/, '');
  return resolveColor(properties, `--color-${name}`);
}

/** One logo file: the two outlines in the colours of one tone. */
function renderLogoSvg({ markOutline, wordmarkOutline, markColor, wordmarkColor }) {
  return [
    `<svg width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" viewBox="${LOGO_VIEW_BOX}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Widgetic">`,
    `  <!-- ${GENERATED_NOTICE} -->`,
    '  <title>Widgetic</title>',
    `  <path fill="${markColor}" d="${markOutline}"/>`,
    `  <path fill="${wordmarkColor}" d="${wordmarkOutline}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/**
 * The files of `brand/` that come from the marketing site.
 *
 * @param {{ logoComponentSource: string, designTokensCss: string, siteFaviconBytes: Buffer }} sources
 * @returns {{ file: string, content: Buffer, describes: string }[]} every file with the text it should hold
 */
function planBrandAssets({ logoComponentSource, designTokensCss, siteFaviconBytes }) {
  const { markOutline, wordmarkOutline } = readLogoOutlines(logoComponentSource);
  const properties = readCssCustomProperties(designTokensCss);

  const logoFiles = Object.entries(LOGO_TONES).map(([mode, tone]) => {
    for (const toneClass of [tone.markClass, tone.wordmarkClass]) {
      if (!logoComponentSource.includes(`'${toneClass}'`)) {
        throw new Error(
          `Logo.svelte no longer colours the logo with '${toneClass}', which the ${mode} logo of this site is made with. Read the component, then change LOGO_TONES in scripts/lib/brandAssets.js.`,
        );
      }
    }
    const markColor = colorOfFillClass(properties, tone.markClass);
    const wordmarkColor = colorOfFillClass(properties, tone.wordmarkClass);
    return {
      file: LOGO_FILES[mode],
      content: Buffer.from(renderLogoSvg({ markOutline, wordmarkOutline, markColor, wordmarkColor })),
      describes: `the ${mode} logo: the mark in ${markColor} and the word in ${wordmarkColor}`,
    };
  });

  return [
    ...logoFiles,
    { file: FAVICON_FILE, content: Buffer.from(siteFaviconBytes), describes: 'the favicon of the marketing site, byte for byte' },
  ];
}

/**
 * What differs between the files `brand/` should hold and the ones it holds.
 *
 * @param {{ file: string, content: Buffer, describes: string }[]} plannedFiles
 * @param {Map<string, Buffer | undefined>} committedFiles the content of each planned file as committed (undefined when it is missing)
 * @returns {string[]} one sentence for each file that is missing or different
 */
function findBrandAssetProblems(plannedFiles, committedFiles) {
  const problems = [];
  for (const plannedFile of plannedFiles) {
    const committedContent = committedFiles.get(plannedFile.file);
    if (committedContent === undefined) {
      problems.push(`${plannedFile.file} is missing (it is ${plannedFile.describes}).`);
    } else if (Buffer.compare(committedContent, plannedFile.content) !== 0) {
      problems.push(`${plannedFile.file} is not what the marketing site draws now (${plannedFile.describes}).`);
    }
  }
  return problems;
}

/**
 * The logo and favicon docs.json points at, against the files of `brand/`: the three paths must be the ones this module makes.
 *
 * @param {{ logo?: { light?: string, dark?: string }, favicon?: unknown }} docsConfig
 * @returns {string[]}
 */
function findDocsConfigProblems(docsConfig) {
  const problems = [];
  const expectedPaths = {
    'logo.light': `/${LOGO_FILES.light}`,
    'logo.dark': `/${LOGO_FILES.dark}`,
    favicon: `/${FAVICON_FILE}`,
  };
  const actualPaths = {
    'logo.light': docsConfig && docsConfig.logo && docsConfig.logo.light,
    'logo.dark': docsConfig && docsConfig.logo && docsConfig.logo.dark,
    favicon: docsConfig && docsConfig.favicon,
  };
  for (const [key, expectedPath] of Object.entries(expectedPaths)) {
    if (actualPaths[key] !== expectedPath) {
      problems.push(`docs.json "${key}" is ${JSON.stringify(actualPaths[key])}, not "${expectedPath}": the file that npm run sync-brand-assets keeps current.`);
    }
  }
  return problems;
}

module.exports = {
  BRAND_DIRECTORY,
  FAVICON_FILE,
  LOGO_FILES,
  LOGO_TONES,
  LOGO_VIEW_BOX,
  colorOfFillClass,
  findBrandAssetProblems,
  findDocsConfigProblems,
  planBrandAssets,
  readCssCustomProperties,
  readLogoOutlines,
  renderLogoSvg,
  resolveColor,
};
