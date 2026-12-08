'use strict';

/**
 * The logo and the favicon of this site, made from the ones of the marketing site.
 *
 * Pure: it reads the text of the marketing site's `Logo.svelte` (the outline of the word "widgetic" and where the mark sits), the SVG files of
 * the folder of the mark it draws from (`src/lib/brand/logo-mark`: one file for each optical cut, chosen by the height the mark is shown at),
 * the text of the design tokens (the colours) and the favicon, and says which files `brand/` holds. `scripts/sync-brand-assets.js` writes
 * them and `scripts/check-brand-assets.js` compares them with what is committed.
 *
 * Since 7 Dec 2026 the component holds no path of the mark ("make sure the logo SVG is taken from one place only"): it draws the cut for its
 * height from the folder, in a drawing of its own at the top left of the lockup. The logo files here put the same cut in the same place, as a
 * group with a transform, so the mark is the same drawing and the same position as on the site, and a new export of the mark reaches this
 * site with `npm run sync-brand-assets`.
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

const LOGO_MARK_NUMBER = '(\\d+(?:\\.\\d+)?)';

/**
 * What the name of a file of the folder of the mark says: which heights (px) its cut is for. `logo-mark_master_40px-and-up.svg` is for 40 and
 * up, `logo-mark_small-cut_24px-to-40px.svg` from 24 up to (not including) 40, `logo-mark_mini_under-24px.svg` under 24. The site reads the
 * names the same way (`parseLogoMarkSvg.js`), so a size range is changed there by renaming a file and follows here.
 */
function readLogoMarkFileName(fileName) {
  const nameMatch = /^logo-mark_([a-z0-9]+(?:-[a-z0-9]+)*)_(.+)\.svg$/.exec(fileName);
  if (!nameMatch) throw new Error(`"${fileName}" in the folder of the mark is not named logo-mark_<cut>_<size range>.svg.`);
  const sizeRange = nameMatch[2];
  let rangeMatch;
  if ((rangeMatch = new RegExp(`^${LOGO_MARK_NUMBER}px-and-up$`).exec(sizeRange))) return { fileName, minHeight: Number(rangeMatch[1]), maxHeight: Infinity };
  if ((rangeMatch = new RegExp(`^${LOGO_MARK_NUMBER}px-to-${LOGO_MARK_NUMBER}px$`).exec(sizeRange))) {
    return { fileName, minHeight: Number(rangeMatch[1]), maxHeight: Number(rangeMatch[2]) };
  }
  if ((rangeMatch = new RegExp(`^under-${LOGO_MARK_NUMBER}px$`).exec(sizeRange))) return { fileName, minHeight: 0, maxHeight: Number(rangeMatch[1]) };
  throw new Error(`"${fileName}": the size range "${sizeRange}" is none of "<n>px-and-up", "<a>px-to-<b>px" and "under-<n>px". Read how the site names the cuts of the mark, then change readLogoMarkFileName in scripts/lib/brandAssets.js.`);
}

/** The box of a cut and its one outline: an exported file has a view box that begins at 0 0 and exactly one path. */
function readLogoMarkDrawing(svgText, fileName) {
  const boxMatch = new RegExp(`viewBox="0 0 ${LOGO_MARK_NUMBER} ${LOGO_MARK_NUMBER}"`).exec(svgText);
  if (!boxMatch) throw new Error(`"${fileName}" in the folder of the mark has no view box that begins at 0 0.`);
  const pathTags = svgText.match(/<path\b[^>]*>/g) || [];
  if (pathTags.length !== 1) throw new Error(`"${fileName}" in the folder of the mark must draw the mark with exactly one path, it has ${pathTags.length}.`);
  const outlineMatch = /\sd="([^"]+)"/.exec(pathTags[0]);
  if (!outlineMatch) throw new Error(`The path of "${fileName}" in the folder of the mark has no d.`);
  return { viewBoxWidth: Number(boxMatch[1]), viewBoxHeight: Number(boxMatch[2]), outline: outlineMatch[1].replace(/\s+/g, ' ').trim() };
}

/**
 * The cut of the mark the component draws at `shownHeight`: the file whose size range holds it. The ranges of the folder must start at 0, follow
 * each other and end open, as on the site, so that exactly one file holds any height.
 *
 * @param {Record<string, string>} logoMarkSvgByFileName the text of each `logo-mark_*.svg` of the site's folder, keyed by its file name
 * @param {number} shownHeight the height (px) the component shows the mark at
 * @returns {{ fileName: string, viewBoxWidth: number, viewBoxHeight: number, outline: string }}
 */
function pickLogoMarkCut(logoMarkSvgByFileName, shownHeight) {
  const cuts = Object.entries(logoMarkSvgByFileName)
    .map(([fileName, svgText]) => ({ ...readLogoMarkFileName(fileName), ...readLogoMarkDrawing(svgText, fileName) }))
    .sort((first, second) => first.minHeight - second.minHeight);
  if (cuts.length === 0) throw new Error('The folder of the mark holds no logo-mark_*.svg file.');
  if (cuts[0].minHeight !== 0) throw new Error(`"${cuts[0].fileName}": the smallest cut of the mark must be "under-<n>px", so that no height is without a cut.`);
  for (let index = 1; index < cuts.length; index += 1) {
    if (cuts[index].minHeight !== cuts[index - 1].maxHeight) {
      throw new Error(`"${cuts[index - 1].fileName}" and "${cuts[index].fileName}" leave a gap or an overlap in the size ranges of the mark.`);
    }
  }
  if (cuts[cuts.length - 1].maxHeight !== Infinity) throw new Error(`"${cuts[cuts.length - 1].fileName}": the largest cut of the mark must be "<n>px-and-up".`);
  return cuts.find((cut) => shownHeight >= cut.minHeight && shownHeight < cut.maxHeight);
}

/** One number the component declares for the lockup, such as `const markHeight = 30.16;`. */
function readComponentNumber(logoComponentSource, name) {
  const match = new RegExp(`const\\s+${name}\\s*=\\s*${LOGO_MARK_NUMBER}\\s*;`).exec(logoComponentSource);
  if (!match) {
    throw new Error(`Logo.svelte no longer declares "const ${name} = <number>;", which the placement of the mark is read from. Read the new component, then change readLogoOutlines in scripts/lib/brandAssets.js.`);
  }
  return Number(match[1]);
}

/** A number as short as it can be: four decimals at most, no trailing zeros. */
function shortNumber(value) {
  return String(Number(value.toFixed(4)));
}

/**
 * The two outlines of the logo and where the mark sits: the mark is the cut of the folder for the height the component shows it at, drawn in a
 * box of its own at the top left of the lockup (`<svg x="0" y={markTop} width={markWidth} height={markHeight} viewBox="0 0 <cut>">`, which fits
 * the cut in the box and centres it, as every drawing is), and the word is one outline of the component.
 *
 * @param {string} logoComponentSource the text of `Logo.svelte`
 * @param {Record<string, string>} logoMarkSvgByFileName the text of each `logo-mark_*.svg` of the folder the component draws the mark from
 * @returns {{ markOutline: string, markTransform: string, markCutFile: string, wordmarkOutline: string }}
 */
function readLogoOutlines(logoComponentSource, logoMarkSvgByFileName) {
  const viewBoxMatch = /viewBox="([^"]+)"/.exec(logoComponentSource);
  if (!viewBoxMatch || viewBoxMatch[1] !== LOGO_VIEW_BOX) {
    throw new Error(
      `The logo of the marketing site is drawn on a ${viewBoxMatch ? `"${viewBoxMatch[1]}"` : 'missing'} view box, not "${LOGO_VIEW_BOX}". Check the new drawing, then change LOGO_VIEW_BOX in scripts/lib/brandAssets.js.`,
    );
  }

  // The mark: how the component places it. Anything else than what is copied here is read before it is copied.
  const drawsMarkInABox =
    /<svg\s+x="0"\s+y=\{markTop\}\s+width=\{markWidth\}\s+height=\{markHeight\}\s+viewBox="0 0 \{markCut\.viewBoxWidth\} \{markCut\.viewBoxHeight\}"\s*>\s*<path\s+class=\{markClass\}\s+d=\{markCut\.pathData\}\s*\/>\s*<\/svg>/.test(
      logoComponentSource,
    );
  const placesMarkAsCopied =
    /const\s+markCut\s*=\s*logoMarkCutFor\(markHeight\)\s*;/.test(logoComponentSource) &&
    /const\s+markWidth\s*=\s*logoMarkWidthFor\(markHeight\)\s*;/.test(logoComponentSource) &&
    /const\s+markTop\s*=\s*Math\.round\(\(\(lockupHeight - markHeight\) \/ 2\) \* 100\) \/ 100\s*;/.test(logoComponentSource);
  if (!drawsMarkInABox || !placesMarkAsCopied) {
    throw new Error(
      'Logo.svelte no longer draws the mark as <svg x="0" y={markTop} width={markWidth} height={markHeight} viewBox="0 0 {markCut.viewBoxWidth} {markCut.viewBoxHeight}"><path class={markClass} d={markCut.pathData} /></svg> with markCut, markWidth and markTop as it computes them now. Read the new component, then change readLogoOutlines in scripts/lib/brandAssets.js.',
    );
  }
  const lockupHeight = readComponentNumber(logoComponentSource, 'lockupHeight');
  const markHeight = readComponentNumber(logoComponentSource, 'markHeight');
  if (lockupHeight !== LOGO_HEIGHT) {
    throw new Error(`Logo.svelte now has a lockup height of ${lockupHeight}, not ${LOGO_HEIGHT}. Check the new drawing, then change LOGO_HEIGHT and LOGO_VIEW_BOX in scripts/lib/brandAssets.js.`);
  }
  const markCut = pickLogoMarkCut(logoMarkSvgByFileName, markHeight);
  const markWidth = Math.round(markHeight * (markCut.viewBoxWidth / markCut.viewBoxHeight) * 100) / 100;
  const markTop = Math.round(((lockupHeight - markHeight) / 2) * 100) / 100;
  // A drawing fits its box and is centred in it (preserveAspectRatio "xMidYMid meet"): a scale, then the free space on each side.
  const markScale = Math.min(markWidth / markCut.viewBoxWidth, markHeight / markCut.viewBoxHeight);
  const markOffsetX = (markWidth - markCut.viewBoxWidth * markScale) / 2;
  const markOffsetY = markTop + (markHeight - markCut.viewBoxHeight * markScale) / 2;

  // The word: one outline.
  const wordmarkPaths = [...logoComponentSource.matchAll(/<path\s+class=\{wordmarkClass\}\s+d="([^"]+)"\s*\/>/g)];
  if (wordmarkPaths.length !== 1) {
    throw new Error(
      `Logo.svelte no longer draws the word as one <path class={wordmarkClass} d="..."/> (found ${wordmarkPaths.length}). Read the new component, then change readLogoOutlines in scripts/lib/brandAssets.js.`,
    );
  }
  return {
    markOutline: markCut.outline,
    markTransform: `translate(${shortNumber(markOffsetX)} ${shortNumber(markOffsetY)}) scale(${shortNumber(markScale)})`,
    markCutFile: markCut.fileName,
    wordmarkOutline: wordmarkPaths[0][1].replace(/\s+/g, ' ').trim(),
  };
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

/** One logo file: the mark (placed where the site places it) and the word, in the colours of one tone. */
function renderLogoSvg({ markOutline, markTransform, wordmarkOutline, markColor, wordmarkColor }) {
  return [
    `<svg width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" viewBox="${LOGO_VIEW_BOX}" fill="none" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Widgetic">`,
    `  <!-- ${GENERATED_NOTICE} -->`,
    '  <title>Widgetic</title>',
    `  <g transform="${markTransform}"><path fill="${markColor}" d="${markOutline}"/></g>`,
    `  <path fill="${wordmarkColor}" d="${wordmarkOutline}"/>`,
    '</svg>',
    '',
  ].join('\n');
}

/**
 * The files of `brand/` that come from the marketing site.
 *
 * @param {{ logoComponentSource: string, logoMarkSvgByFileName: Record<string, string>, designTokensCss: string, siteFaviconBytes: Buffer }} sources
 * @returns {{ file: string, content: Buffer, describes: string }[]} every file with the text it should hold
 */
function planBrandAssets({ logoComponentSource, logoMarkSvgByFileName, designTokensCss, siteFaviconBytes }) {
  const { markOutline, markTransform, wordmarkOutline } = readLogoOutlines(logoComponentSource, logoMarkSvgByFileName);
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
      content: Buffer.from(renderLogoSvg({ markOutline, markTransform, wordmarkOutline, markColor, wordmarkColor })),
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
  pickLogoMarkCut,
  planBrandAssets,
  readCssCustomProperties,
  readLogoOutlines,
  renderLogoSvg,
  resolveColor,
};
