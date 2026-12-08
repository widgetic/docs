'use strict';

/**
 * Where the marketing site and the design system sit next to this repository.
 *
 * The logo and the favicon of this site are the ones of the marketing site, not a redrawing of them: `npm run sync-brand-assets` copies them
 * from `Frontend/site`, and `npm run check-brand-assets` fails when the copy is behind. A checkout of the whole monorepo has both folders
 * beside this one; a docs-only checkout sets `SITE_ROOT` and `DESIGN_SYSTEM_ROOT` or goes without (the check then says what it did not compare).
 */

const path = require('path');

/** "Frontend": the folder this site sits in, next to the site and the design system. */
const FRONTEND_ROOT = path.resolve(__dirname, '../../..');

const SITE_ROOT = process.env.SITE_ROOT ? path.resolve(process.env.SITE_ROOT) : path.join(FRONTEND_ROOT, 'site');
const DESIGN_SYSTEM_ROOT = process.env.DESIGN_SYSTEM_ROOT ? path.resolve(process.env.DESIGN_SYSTEM_ROOT) : path.join(FRONTEND_ROOT, 'design-system');

/** The component that draws the logo of the header and the footer of the marketing site: the mark and the word "widgetic" as outlines. */
const SITE_LOGO_COMPONENT = path.join(SITE_ROOT, 'src/lib/components/marketing/Logo.svelte');

/**
 * The folder of the marketing site that holds the drawing of the mark (7 Dec 2026): one `logo-mark_<cut>_<size range>.svg` for each optical cut
 * of the logo family. `Logo.svelte` no longer holds a path of the mark; it draws the cut for its height from this folder, so the logo of this
 * site is made from this folder and the component together.
 */
const SITE_LOGO_MARK_DIRECTORY = path.join(SITE_ROOT, 'src/lib/brand/logo-mark');

/** The favicon of the marketing site (`app.html` links it next to a 48x48 `favicon.ico` made from the same drawing). */
const SITE_FAVICON = path.join(SITE_ROOT, 'static/favicon.svg');

/** The design tokens the logo's colours are named in (`fill-primary` is `--color-primary`, and so on). */
const DESIGN_TOKENS_FILE = path.join(DESIGN_SYSTEM_ROOT, 'src/lib/styles/tokens.css');

/**
 * The three files that define the embed settings of the Embed panel: the schema (labels, controls, defaults, the condition that shows each
 * one), the table of the attribute that carries each one, and the `event-trigger` value of each trigger. `npm run sync-embed-settings` reads
 * them and `docs/api/embed-settings.mdx` lists what they define.
 */
const SITE_EMBED_SCHEMA = path.join(SITE_ROOT, 'static/embed-schema.json');
const SITE_EMBED_CONTRACT = path.join(SITE_ROOT, 'src/lib/embedContract.ts');
const SITE_EMBED_TRIGGER_WIRE = path.join(SITE_ROOT, 'src/lib/embedTriggerWire.ts');

/** The routes of the marketing site and the dashboard (SvelteKit's file-based routing): which addresses of widgetic.com are real pages. */
const SITE_ROUTES_DIRECTORY = path.join(SITE_ROOT, 'src/routes');

module.exports = {
  SITE_ROOT,
  DESIGN_SYSTEM_ROOT,
  SITE_LOGO_COMPONENT,
  SITE_LOGO_MARK_DIRECTORY,
  SITE_FAVICON,
  DESIGN_TOKENS_FILE,
  SITE_EMBED_SCHEMA,
  SITE_EMBED_CONTRACT,
  SITE_EMBED_TRIGGER_WIRE,
  SITE_ROUTES_DIRECTORY,
};
