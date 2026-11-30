'use strict';

/**
 * Tests for `scripts/lib/embedSettings.js`: the snapshot of the settings of the Embed panel, and the check that the page lists them all.
 *
 * Run with: node --test scripts/__tests__/embedSettings.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  EMBED_SETTINGS_PAGE,
  buildEmbedSettingsSnapshot,
  findEmbedSettingsPageProblems,
  findSnapshotDrift,
  readAttributesBySetting,
  readEventTriggerAttributes,
} = require('../lib/embedSettings');

const CONTRACT_SOURCE = `
export const EMBED_PROPERTY_WIRES = [
  {
    property: 'useIframe',
    attributes: [],
    carrier: 'not an attribute',
    consumed: []
  },
  {
    // A comment between two entries.
    property: 'embedTarget',
    attributes: ['embed-target', 'overlay'],
    consumed: []
  },
  {
    property: 'eventTriggers',
    attributes: ['event-trigger'],
    consumed: []
  }
];
`;

const WIRE_SOURCE = `
export const EVENT_TRIGGER_TO_ATTRIBUTE: Record<string, string> = {
	exitIntent: 'exit-intent',
	pageLoad: 'page-load',
	timesShown: 'times-shown',
};
export const EVENT_TRIGGER_FROM_ATTRIBUTE = {};
`;

const SCHEMA = {
  componentGroups: [
    {
      name: 'Embed Composition',
      components: [
        {
          propertyGroups: [
            {
              name: 'Basic options',
              properties: [{ name: 'useIframe', type: 'boolean', defaultValue: false, inputController: { type: 'switch', description: 'Use iframe' } }],
            },
            {
              name: 'Layout & overlay',
              properties: [
                {
                  name: 'embedTarget',
                  type: 'string',
                  defaultValue: 'overlay',
                  inputController: {
                    type: 'dropdown',
                    description: 'Embed target',
                    options: [
                      { label: 'Inline', value: 'site' },
                      { label: 'Overlay', value: 'overlay' },
                    ],
                  },
                },
              ],
            },
            {
              name: 'Triggers',
              properties: [
                {
                  name: 'eventTriggers',
                  type: 'string',
                  defaultValue: 'exitIntent',
                  inputController: { type: 'dropdown', description: 'Event triggers', options: [{ label: 'Exit intent', value: 'exitIntent' }] },
                  visibilityCondition: { dependsOn: 'embedTarget', condition: "embedTarget === 'overlay'" },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const PAGE = [
  '| Use iframe | `useIframe` | no attribute |',
  '| Embed target | `embedTarget` | `embed-target`, `overlay` | `site` is Inline (the label), `overlay` is Overlay |',
  '| Event triggers | `eventTriggers` | `event-trigger` | `exitIntent` is Exit intent (`exit-intent`), `page-load`, `times-shown` |',
].join('\n');

function buildSnapshot() {
  return buildEmbedSettingsSnapshot({ schema: SCHEMA, contractSource: CONTRACT_SOURCE, wireSource: WIRE_SOURCE });
}

test('the attributes of a setting are read from the table of the contract, with or without a comment before the entry', () => {
  const attributes = readAttributesBySetting(CONTRACT_SOURCE);
  assert.deepEqual(attributes.get('useIframe'), []);
  assert.deepEqual(attributes.get('embedTarget'), ['embed-target', 'overlay']);
  assert.deepEqual(attributes.get('eventTriggers'), ['event-trigger']);
});

test('the event-trigger value of each trigger is read from the wire', () => {
  assert.deepEqual(readEventTriggerAttributes(WIRE_SOURCE), { exitIntent: 'exit-intent', pageLoad: 'page-load', timesShown: 'times-shown' });
  assert.deepEqual(readEventTriggerAttributes('nothing here'), {});
});

test('the snapshot lists each setting with its group, label, default, choices, attributes and the condition that shows it', () => {
  const snapshot = buildSnapshot();
  assert.deepEqual(
    snapshot.settings.map((setting) => [setting.group, setting.key, setting.label]),
    [
      ['Basic options', 'useIframe', 'Use iframe'],
      ['Layout & overlay', 'embedTarget', 'Embed target'],
      ['Triggers', 'eventTriggers', 'Event triggers'],
    ],
  );
  const embedTarget = snapshot.settings[1];
  assert.equal(embedTarget.default, 'overlay');
  assert.deepEqual(embedTarget.attributes, ['embed-target', 'overlay']);
  assert.deepEqual(embedTarget.choices, [
    { label: 'Inline', value: 'site' },
    { label: 'Overlay', value: 'overlay' },
  ]);
  assert.equal(embedTarget.shownWhen, 'always');
  assert.equal(snapshot.settings[2].shownWhen, "embedTarget === 'overlay'");
});

test('a schema or a contract that has changed shape is reported, not turned into an empty snapshot', () => {
  assert.throws(() => buildEmbedSettingsSnapshot({ schema: {}, contractSource: CONTRACT_SOURCE, wireSource: WIRE_SOURCE }), /lists no setting/);
  assert.throws(() => buildEmbedSettingsSnapshot({ schema: SCHEMA, contractSource: 'nothing', wireSource: WIRE_SOURCE }), /lists no attributes/);
});

test('a page that has every label, key, attribute and choice has no problem', () => {
  assert.deepEqual(findEmbedSettingsPageProblems(buildSnapshot(), PAGE), []);
});

test('a page that leaves out a key, an attribute, a choice or a trigger value says which one', () => {
  const snapshot = buildSnapshot();
  const withoutAttribute = PAGE.replace('`event-trigger`', 'the trigger attribute');
  assert.match(findEmbedSettingsPageProblems(snapshot, withoutAttribute).join('\n'), /attribute `event-trigger` of "Event triggers"/);

  const withoutChoice = PAGE.replace('`site` is Inline (the label), ', '');
  assert.match(findEmbedSettingsPageProblems(snapshot, withoutChoice).join('\n'), /the choice `site` \(Inline\)/);

  const withoutKey = PAGE.replace('`useIframe`', 'the switch');
  assert.match(findEmbedSettingsPageProblems(snapshot, withoutKey).join('\n'), /its key `useIframe` of "Use iframe"/);

  const withoutLabel = PAGE.replace('Use iframe', 'The frame switch');
  assert.match(findEmbedSettingsPageProblems(snapshot, withoutLabel).join('\n'), /its label "Use iframe"/);

  const withoutTriggerValue = PAGE.replace('`times-shown`', 'the last one');
  assert.match(findEmbedSettingsPageProblems(snapshot, withoutTriggerValue).join('\n'), /`times-shown`, the `event-trigger` value of the trigger `timesShown`/);
});

test('an attribute written with its value in an example counts as mentioned', () => {
  const snapshot = buildSnapshot();
  const withExample = PAGE.replace('`event-trigger`', '`event-trigger="delay"`');
  assert.deepEqual(findEmbedSettingsPageProblems(snapshot, withExample), []);
});

test('the snapshot is compared with a fresh one: a setting that is new, gone or changed is a difference', () => {
  const committed = buildSnapshot();
  assert.deepEqual(findSnapshotDrift(committed, buildSnapshot()), []);

  const fresh = buildSnapshot();
  fresh.settings[1].default = 'site';
  assert.match(findSnapshotDrift(committed, fresh).join('\n'), /"embedTarget" \(Embed target\) changed in the Embed panel/);

  const withNewSetting = buildSnapshot();
  withNewSetting.settings.push({ ...withNewSetting.settings[0], key: 'newThing', label: 'New thing' });
  assert.match(findSnapshotDrift(committed, withNewSetting).join('\n'), /"newThing" \(New thing\) is a setting of the Embed panel that the snapshot does not have/);

  assert.match(findSnapshotDrift(withNewSetting, committed).join('\n'), /"newThing" is in the snapshot but no longer a setting/);

  const otherTriggers = buildSnapshot();
  otherTriggers.eventTriggerAttributes = { exitIntent: 'leaving' };
  assert.match(findSnapshotDrift(committed, otherTriggers).join('\n'), /`event-trigger` values of the triggers changed/);
});

test('the page of the settings and its snapshot are in this repository, and the page covers the snapshot', () => {
  const repositoryRoot = path.resolve(__dirname, '../..');
  const snapshot = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'openapi/embed-settings.json'), 'utf8'));
  const pageText = fs.readFileSync(path.join(repositoryRoot, EMBED_SETTINGS_PAGE), 'utf8');
  assert.ok(snapshot.settings.length > 0);
  assert.deepEqual(findEmbedSettingsPageProblems(snapshot, pageText), []);
});
