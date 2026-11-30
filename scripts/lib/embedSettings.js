'use strict';

/**
 * The embed settings of the Embed panel, and the page that documents them.
 *
 * Every composition has the same list of embed settings. The marketing site defines it (`static/embed-schema.json`: the label, the
 * kind of control, the default and the condition that shows each one) and says which attribute of the `<widgetic>` tag carries it
 * (`src/lib/embedContract.ts`). `docs/api/embed-settings.mdx` lists all of them. Nothing here reads a file: it turns those two sources
 * into a snapshot (`openapi/embed-settings.json`, so the check can run where the marketing site is not checked out), compares a
 * snapshot with a fresh one, and looks in the page for every setting, attribute and choice of a snapshot.
 *
 * Pure: `scripts/lib/embedSettingsFiles.js` reads and writes the files, `scripts/check-embed-settings.js` and
 * `scripts/sync-embed-settings.js` run it.
 */

/** The page that lists every setting. */
const EMBED_SETTINGS_PAGE = 'docs/api/embed-settings.mdx';

/** The file the snapshot is committed in. */
const EMBED_SETTINGS_SNAPSHOT_FILE = 'openapi/embed-settings.json';

/**
 * The attribute(s) of each setting, from the `property: '…', attributes: […]` entries of `embedContract.ts`.
 *
 * @param {string} contractSource the text of `embedContract.ts`
 * @returns {Map<string, string[]>} the setting key, and the attributes that carry it (none for a setting that is not an attribute)
 */
function readAttributesBySetting(contractSource) {
  const attributesBySetting = new Map();
  const entryPattern = /property:\s*'([A-Za-z]+)',\s*attributes:\s*\[([^\]]*)\]/g;
  for (const entry of String(contractSource).matchAll(entryPattern)) {
    const attributes = [...entry[2].matchAll(/'([a-z-]+)'/g)].map((attribute) => attribute[1]);
    attributesBySetting.set(entry[1], attributes);
  }
  return attributesBySetting;
}

/**
 * The value of the `event-trigger` attribute for each choice of "Event triggers", from `EVENT_TRIGGER_TO_ATTRIBUTE` of `embedTriggerWire.ts`.
 *
 * @param {string} wireSource the text of `embedTriggerWire.ts`
 * @returns {Record<string, string>} for example `{ exitIntent: 'exit-intent' }`
 */
function readEventTriggerAttributes(wireSource) {
  const blockMatch = /EVENT_TRIGGER_TO_ATTRIBUTE[^{]*\{([^}]*)\}/.exec(String(wireSource));
  const attributes = {};
  if (!blockMatch) return attributes;
  for (const entry of blockMatch[1].matchAll(/([A-Za-z]+):\s*'([a-z-]+)'/g)) attributes[entry[1]] = entry[2];
  return attributes;
}

/**
 * Every setting of the schema, in the order the panel shows them.
 *
 * @param {{ componentGroups?: unknown[] }} schema the parsed `embed-schema.json`
 * @param {Map<string, string[]>} attributesBySetting see `readAttributesBySetting`
 */
function listSettings(schema, attributesBySetting) {
  const settings = [];
  for (const componentGroup of schema.componentGroups || []) {
    for (const component of componentGroup.components || []) {
      for (const propertyGroup of component.propertyGroups || []) {
        for (const property of propertyGroup.properties || []) {
          const control = property.inputController || {};
          const setting = {
            key: property.name,
            group: propertyGroup.name,
            label: control.description || property.name,
            control: control.type || 'text',
            default: property.defaultValue === undefined ? null : property.defaultValue,
            attributes: attributesBySetting.get(property.name) || [],
            shownWhen: property.visibilityCondition ? property.visibilityCondition.condition : 'always',
          };
          if (Array.isArray(control.options) && control.options.length > 0) {
            setting.choices = control.options.map((option) => ({ label: option.label, value: option.value }));
          }
          if (control.config && (control.config.min !== undefined || control.config.max !== undefined)) {
            setting.range = { min: control.config.min, max: control.config.max };
          }
          settings.push(setting);
        }
      }
    }
  }
  return settings;
}

/**
 * The snapshot: the settings, and the `event-trigger` value of each trigger.
 *
 * @param {{ schema: object, contractSource: string, wireSource: string }} sources
 */
function buildEmbedSettingsSnapshot({ schema, contractSource, wireSource }) {
  const attributesBySetting = readAttributesBySetting(contractSource);
  const settings = listSettings(schema, attributesBySetting);
  if (settings.length === 0) throw new Error('The embed schema lists no setting: its shape may have changed.');
  if (attributesBySetting.size === 0) throw new Error('embedContract.ts lists no attributes: its shape may have changed.');
  return {
    description: 'The embed settings of the Embed panel. Made by `npm run sync-embed-settings` from Frontend/site (static/embed-schema.json, src/lib/embedContract.ts, src/lib/embedTriggerWire.ts). Do not edit by hand.',
    eventTriggerAttributes: readEventTriggerAttributes(wireSource),
    settings,
  };
}

/**
 * What differs between the committed snapshot and a fresh one.
 *
 * @returns {string[]} one line for each setting that was added, removed or changed
 */
function findSnapshotDrift(committedSnapshot, freshSnapshot) {
  const problems = [];
  const committedByKey = new Map((committedSnapshot.settings || []).map((setting) => [setting.key, setting]));
  const freshByKey = new Map(freshSnapshot.settings.map((setting) => [setting.key, setting]));

  for (const [key, freshSetting] of freshByKey) {
    const committedSetting = committedByKey.get(key);
    if (!committedSetting) problems.push(`"${key}" (${freshSetting.label}) is a setting of the Embed panel that the snapshot does not have.`);
    else if (JSON.stringify(committedSetting) !== JSON.stringify(freshSetting)) problems.push(`"${key}" (${freshSetting.label}) changed in the Embed panel since the snapshot was made.`);
  }
  for (const key of committedByKey.keys()) {
    if (!freshByKey.has(key)) problems.push(`"${key}" is in the snapshot but no longer a setting of the Embed panel.`);
  }
  if (JSON.stringify(committedSnapshot.eventTriggerAttributes) !== JSON.stringify(freshSnapshot.eventTriggerAttributes)) {
    problems.push('The `event-trigger` values of the triggers changed in the Embed panel since the snapshot was made.');
  }
  return problems;
}

/** Whether the text of a page has `value` written as code (between backticks). */
function mentionsAsCode(pageText, value) {
  return pageText.includes('`' + value + '`');
}

/**
 * What the page leaves out: each setting by its label and its key, each attribute, each choice of a dropdown and each `event-trigger`
 * value. A key, an attribute and a value are looked for as code (between backticks), a label as text.
 *
 * @param {ReturnType<typeof buildEmbedSettingsSnapshot>} snapshot
 * @param {string} pageText
 * @returns {string[]}
 */
function findEmbedSettingsPageProblems(snapshot, pageText) {
  const problems = [];
  const missing = (what, setting) => problems.push(`${EMBED_SETTINGS_PAGE} does not mention ${what} of "${setting.label}" (${setting.group}).`);

  for (const setting of snapshot.settings) {
    if (!pageText.includes(setting.label)) missing(`its label "${setting.label}"`, setting);
    if (!mentionsAsCode(pageText, setting.key)) missing(`its key \`${setting.key}\``, setting);
    for (const attribute of setting.attributes) {
      if (!mentionsAsCode(pageText, attribute) && !pageText.includes('`' + attribute + '=')) missing(`its attribute \`${attribute}\``, setting);
    }
    for (const choice of setting.choices || []) {
      if (!mentionsAsCode(pageText, choice.value)) missing(`the choice \`${choice.value}\` (${choice.label})`, setting);
    }
  }
  for (const [choice, attributeValue] of Object.entries(snapshot.eventTriggerAttributes)) {
    if (!mentionsAsCode(pageText, attributeValue)) problems.push(`${EMBED_SETTINGS_PAGE} does not mention \`${attributeValue}\`, the \`event-trigger\` value of the trigger \`${choice}\`.`);
  }
  return problems;
}

module.exports = {
  EMBED_SETTINGS_PAGE,
  EMBED_SETTINGS_SNAPSHOT_FILE,
  buildEmbedSettingsSnapshot,
  findEmbedSettingsPageProblems,
  findSnapshotDrift,
  listSettings,
  readAttributesBySetting,
  readEventTriggerAttributes,
};
