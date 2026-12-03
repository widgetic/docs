'use strict';

/**
 * The Mintlify overlay of the API reference.
 *
 * The OpenAPI description comes from the gateway and the docs do not edit it. What the API reference says on top of it (the name of the
 * API, the verb-first title of each endpoint, the key each kind of endpoint takes and the badge that says so, and, until the gateway says
 * them so itself, the few sentences of the description that the reference says in other words (`textFixes`), the words it leaves out
 * wherever they appear (`textSweeps`), the members it leaves out (`removals`) and the access levels it corrects (`accessLevelFixes`)) is written down in
 * `scripts/openapi-overlay.config.json`. This module turns that file and the description into an OpenAPI Overlay document
 * (https://spec.openapis.org/overlay/v1.0.0.html), which `docs.json` applies through the `overlays` list of the `openapi` object.
 *
 * Besides building the overlay it can apply one, with the small piece of JSONPath the overlay uses. That is what the tests and
 * `npm run build-openapi-overlay -- --check` use to prove that every action still finds what it targets and that the result is what the
 * reference expects: Mintlify skips an action whose target matches nothing, so a typo would otherwise pass without a word.
 *
 * Pure functions only, so the tests can run them on small descriptions.
 */

const { listSpecOperations } = require('./navigationCoverage');
const { PRODUCTION_SERVER_URL } = require('./openApiServerAddress');

/** The version of the Overlay Specification the document is written for. Mintlify reads 1.0 and 1.1. */
const OVERLAY_SPECIFICATION_VERSION = '1.0.0';

/** The longest badge text that fits beside an endpoint title in the sidebar. */
const MAX_BADGE_LENGTH = 20;

/** Where the public embed endpoints are served: the production address without the `/v1` prefix (the gateway mounts `/embed` at the root). */
const PUBLIC_EMBED_SERVER_URL = PRODUCTION_SERVER_URL.replace(/\/v1\/?$/, '');

/**
 * The first word of an endpoint title. A title that starts with anything else is refused, so the sidebar stays a list of things to do.
 * Add a verb here when a new endpoint needs one.
 */
const ALLOWED_TITLE_VERBS = new Set([
  'Add', 'Archive', 'Bind', 'Buy', 'Call', 'Change', 'Check', 'Clear', 'Confirm', 'Connect', 'Copy', 'Count', 'Create', 'Delete',
  'Describe', 'Discard', 'Duplicate', 'End', 'Export', 'Find', 'Get', 'List', 'Pause', 'Publish', 'Read', 'Remove', 'Replay', 'Report',
  'Resolve', 'Restore', 'Resume', 'Reset', 'Retranslate', 'Rotate', 'Save', 'Send', 'Set', 'Start', 'Stop', 'Unarchive', 'Update',
  'Upload', 'Validate', 'Verify',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

/** A member name as a bracket selector of a JSONPath: `['/compositions/{id}']`. */
function quoteMemberName(memberName) {
  return `['${String(memberName).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}']`;
}

/** The JSONPath of one operation: `$.paths['/compositions'].get`. */
function getOperationTarget(operationPath, method) {
  return `$.paths${quoteMemberName(operationPath)}.${method.toLowerCase()}`;
}

/**
 * The sentences of the gateway's description that the reference says in other words (`textFixes` of the config), worked out on the
 * description: what each action sets, and what is wrong with a fix.
 *
 * A fix names one object of the description (`target`), the text member of it (`field`), the words to replace (`from`, which must appear
 * exactly once) and the words to put there (`to`). Fixes of one member are applied one after the other, and the member is set once, with
 * the whole text. A fix whose `from` is no longer in the description is a problem on purpose: the gateway has been corrected at the source,
 * and the fix has done its work.
 *
 * @param {{ spec: object, fixes: unknown }} input the parsed description and `textFixes` of the config
 * @returns {{ problems: string[], actions: Array<{ target: string, field: string, text: string, reasons: string[] }> }}
 */
function planTextFixes({ spec, fixes }) {
  const problems = [];
  const plannedByMember = new Map();
  if (fixes === undefined) return { problems, actions: [] };
  if (!Array.isArray(fixes)) return { problems: ['textFixes must be a list.'], actions: [] };

  fixes.forEach((fix, fixIndex) => {
    const label = `textFixes[${fixIndex}]${isPlainObject(fix) && typeof fix.why === 'string' && fix.why !== '' ? ` (${fix.why})` : ''}`;
    for (const requiredField of ['why', 'target', 'field', 'from', 'to']) {
      if (!isPlainObject(fix) || typeof fix[requiredField] !== 'string' || fix[requiredField] === '') {
        problems.push(`${label} has no "${requiredField}".`);
        return;
      }
    }
    if (fix.from === fix.to) {
      problems.push(`${label} replaces text with the same text.`);
      return;
    }

    let nodes;
    try {
      nodes = selectNodes(spec, fix.target);
    } catch (error) {
      problems.push(`${label}: ${error.message}`);
      return;
    }
    if (nodes.length !== 1 || !isPlainObject(nodes[0].value) || typeof nodes[0].value[fix.field] !== 'string') {
      problems.push(`${label} targets ${fix.target}, which the specification does not have as one object with a text "${fix.field}".`);
      return;
    }

    const memberKey = `${fix.target}\u0000${fix.field}`;
    const planned = plannedByMember.get(memberKey) || { target: fix.target, field: fix.field, text: nodes[0].value[fix.field], reasons: [] };
    const occurrences = planned.text.split(fix.from).length - 1;
    if (occurrences === 0) {
      problems.push(`${label} replaces words that ${fix.target} no longer has in its "${fix.field}". The gateway has changed its description, so the fix has done its work: remove it from textFixes.`);
      return;
    }
    if (occurrences > 1) {
      problems.push(`${label} replaces words that appear ${occurrences} times in the "${fix.field}" of ${fix.target}. Make "from" longer, so it names one place.`);
      return;
    }
    // A function, not the text itself: `$&` or `$1` in the new words must stay as written.
    planned.text = planned.text.replace(fix.from, () => fix.to);
    planned.reasons.push(fix.why);
    plannedByMember.set(memberKey, planned);
  });

  return { problems, actions: [...plannedByMember.values()] };
}

/** A member of a JSONPath, as the overlay writes it: `.name` for a plain name, `['/a/{id}']` for any other, `[0]` for a list item. */
function appendToJsonPath(parentPath, key) {
  if (typeof key === 'number') return `${parentPath}[${key}]`;
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `${parentPath}.${key}` : `${parentPath}${quoteMemberName(key)}`;
}

/**
 * The words that the reference leaves out or says differently wherever the gateway writes them (`textSweeps` of the config), worked out
 * on the description: which texts change, and what is wrong with a sweep.
 *
 * Where a fix names one text, a sweep names some words and changes every `description` of the specification that has them: the same
 * sentence fragment is often repeated in the answers of fifteen endpoints, and fifteen fixes would only repeat each other. `to` may be
 * empty (the words are left out). A sweep that finds its words nowhere is a problem on purpose: the gateway has been corrected at the
 * source, and the sweep has done its work.
 *
 * @param {{ spec: object, sweeps: unknown }} input the parsed description and `textSweeps` of the config
 * @returns {{ problems: string[], actions: Array<{ target: string, field: string, text: string, reasons: string[] }>, sweptSpec: object }}
 *   `sweptSpec` is a copy of the description with the sweeps made, for the fixes that come after them
 */
function planTextSweeps({ spec, sweeps }) {
  const problems = [];
  if (sweeps === undefined) return { problems, actions: [], sweptSpec: spec };
  if (!Array.isArray(sweeps)) return { problems: ['textSweeps must be a list.'], actions: [], sweptSpec: spec };

  const validSweeps = [];
  sweeps.forEach((sweep, sweepIndex) => {
    const label = `textSweeps[${sweepIndex}]${isPlainObject(sweep) && typeof sweep.why === 'string' && sweep.why !== '' ? ` (${sweep.why})` : ''}`;
    for (const requiredField of ['why', 'from']) {
      if (!isPlainObject(sweep) || typeof sweep[requiredField] !== 'string' || sweep[requiredField] === '') {
        problems.push(`${label} has no "${requiredField}".`);
        return;
      }
    }
    if (typeof sweep.to !== 'string') {
      problems.push(`${label} has no "to" (it may be empty, which leaves the words out).`);
      return;
    }
    if (sweep.from === sweep.to) {
      problems.push(`${label} replaces text with the same text.`);
      return;
    }
    validSweeps.push({ why: sweep.why, from: sweep.from, to: sweep.to, label, occurrences: 0 });
  });
  if (problems.length > 0) return { problems, actions: [], sweptSpec: spec };

  const sweptSpec = cloneJson(spec);
  const actions = [];
  const visit = (node, nodePath) => {
    if (Array.isArray(node)) {
      node.forEach((item, itemIndex) => visit(item, appendToJsonPath(nodePath, itemIndex)));
      return;
    }
    if (!isPlainObject(node)) return;
    if (typeof node.description === 'string') {
      let text = node.description;
      const reasons = [];
      for (const sweep of validSweeps) {
        const parts = text.split(sweep.from);
        if (parts.length === 1) continue;
        sweep.occurrences += parts.length - 1;
        // join, not replace: `$&` or `$1` in the new words must stay as written.
        text = parts.join(sweep.to);
        if (!reasons.includes(sweep.why)) reasons.push(sweep.why);
      }
      if (reasons.length > 0) {
        node.description = text;
        actions.push({ target: nodePath, field: 'description', text, reasons });
      }
    }
    for (const [memberName, member] of Object.entries(node)) {
      if (member !== null && typeof member === 'object') visit(member, appendToJsonPath(nodePath, memberName));
    }
  };
  visit(sweptSpec, '$');

  for (const sweep of validSweeps) {
    if (sweep.occurrences === 0) {
      problems.push(`${sweep.label} sweeps words that no description of the specification has any more. The gateway has changed its descriptions, so the sweep has done its work: remove it from textSweeps.`);
    }
  }
  return { problems, actions, sweptSpec };
}

/**
 * The members of the description that the reference leaves out (`removals` of the config), worked out on the description: one action
 * for each, and what is wrong with a removal. A removal whose target the description no longer has is a problem on purpose: the gateway
 * has been corrected at the source, and the removal has done its work.
 *
 * @param {{ spec: object, removals: unknown }} input the parsed description and `removals` of the config
 * @returns {{ problems: string[], actions: Array<{ target: string, why: string }> }}
 */
function planRemovals({ spec, removals }) {
  const problems = [];
  const actions = [];
  if (removals === undefined) return { problems, actions };
  if (!Array.isArray(removals)) return { problems: ['removals must be a list.'], actions };

  removals.forEach((removal, removalIndex) => {
    const label = `removals[${removalIndex}]${isPlainObject(removal) && typeof removal.why === 'string' && removal.why !== '' ? ` (${removal.why})` : ''}`;
    for (const requiredField of ['why', 'target']) {
      if (!isPlainObject(removal) || typeof removal[requiredField] !== 'string' || removal[requiredField] === '') {
        problems.push(`${label} has no "${requiredField}".`);
        return;
      }
    }
    let nodes;
    try {
      nodes = selectNodes(spec, removal.target);
    } catch (error) {
      problems.push(`${label}: ${error.message}`);
      return;
    }
    if (nodes.length === 0) {
      problems.push(`${label} removes ${removal.target}, which the specification no longer has. The gateway has been corrected, so the removal has done its work: remove it from removals.`);
      return;
    }
    if (actions.some((action) => action.target === removal.target)) {
      problems.push(`${label} removes ${removal.target}, which an earlier removal removes already.`);
      return;
    }
    actions.push({ target: removal.target, why: removal.why });
  });
  return { problems, actions };
}

/**
 * The access levels the gateway gives to a few operations wrongly (`accessLevelFixes` of the config), worked out on the description: which
 * operation gets which level, and what is wrong with a fix.
 *
 * The access level (`x-access-level`) decides the pill beside an endpoint, the key its Authorizations block names, and what the key tables
 * of the SDK pages count. A fix names the operation, the level the gateway says now (`from`) and the level it should say (`to`). A fix whose
 * `from` is no longer what the gateway says is a problem on purpose: the gateway has been corrected at the source, and the fix has done its work.
 *
 * @param {{ spec: object, fixes: unknown }} input the parsed description and `accessLevelFixes` of the config
 * @returns {{ problems: string[], levelByOperationId: Map<string, string> }}
 */
function planAccessLevelFixes({ spec, fixes }) {
  const problems = [];
  const levelByOperationId = new Map();
  if (fixes === undefined) return { problems, levelByOperationId };
  if (!Array.isArray(fixes)) return { problems: ['accessLevelFixes must be a list.'], levelByOperationId };

  const operationById = new Map(listSpecOperations(spec).map((operation) => [operation.operationId, operation]));
  fixes.forEach((fix, fixIndex) => {
    const label = `accessLevelFixes[${fixIndex}]${isPlainObject(fix) && typeof fix.why === 'string' && fix.why !== '' ? ` (${fix.why})` : ''}`;
    for (const requiredField of ['why', 'operationId', 'from', 'to']) {
      if (!isPlainObject(fix) || typeof fix[requiredField] !== 'string' || fix[requiredField] === '') {
        problems.push(`${label} has no "${requiredField}".`);
        return;
      }
    }
    if (fix.from === fix.to) {
      problems.push(`${label} changes the access level of ${fix.operationId} to the one it has.`);
      return;
    }
    const operation = operationById.get(fix.operationId);
    if (!operation) {
      problems.push(`${label} names ${fix.operationId}, which the specification does not have (renamed or removed?).`);
      return;
    }
    if (levelByOperationId.has(fix.operationId)) {
      problems.push(`${label} names ${fix.operationId}, which an earlier fix names already.`);
      return;
    }
    if (operation.accessLevel !== fix.to) {
      if (operation.accessLevel !== fix.from) {
        problems.push(`${label} expects the gateway to say "${fix.from}" for ${fix.operationId}, and it says "${operation.accessLevel}".`);
        return;
      }
    } else {
      problems.push(`${label} changes ${fix.operationId} to "${fix.to}", which the gateway says itself now. The gateway has been corrected, so the fix has done its work: remove it from accessLevelFixes.`);
    }
    levelByOperationId.set(fix.operationId, fix.to);
  });
  return { problems, levelByOperationId };
}

/**
 * A copy of the description with the access levels of `accessLevelFixes` set, for everything that is worked out from the access levels. The
 * description given is left alone, and is returned as it is when no fix applies.
 *
 * @param {object} spec the parsed OpenAPI description
 * @param {unknown} fixes `accessLevelFixes` of the config
 * @returns {{ spec: object, problems: string[] }}
 */
function withAccessLevelFixes(spec, fixes) {
  const { problems, levelByOperationId } = planAccessLevelFixes({ spec, fixes });
  if (levelByOperationId.size === 0) return { spec, problems };
  const correctedSpec = cloneJson(spec);
  for (const operation of listSpecOperations(correctedSpec)) {
    if (levelByOperationId.has(operation.operationId)) {
      correctedSpec.paths[operation.path][operation.method.toLowerCase()]['x-access-level'] = levelByOperationId.get(operation.operationId);
    }
  }
  return { spec: correctedSpec, problems };
}

/**
 * What is wrong with the config as far as the description can tell, as sentences. An empty list means the overlay can be built.
 *
 * @param {{ spec: object, config: object }} input the parsed description and the parsed config
 * @returns {string[]}
 */
function findConfigProblems({ spec: gatewaySpec, config }) {
  const problems = [];
  // The access levels the gateway gives wrongly are corrected first: what follows is about the description the reference is built from.
  const levelFixes = withAccessLevelFixes(gatewaySpec, config.accessLevelFixes);
  problems.push(...levelFixes.problems);
  const spec = levelFixes.spec;
  const operations = listSpecOperations(spec).filter((operation) => !operation.isExcluded);
  const operationIds = new Set(operations.map((operation) => operation.operationId));
  const endpointTitles = isPlainObject(config.endpointTitles) ? config.endpointTitles : {};

  // 1. Every endpoint has a title that starts with a verb, and no two endpoints share one.
  const operationIdByTitle = new Map();
  for (const operation of operations) {
    const title = endpointTitles[operation.operationId];
    if (typeof title !== 'string' || title.trim() === '') {
      problems.push(`${operation.key} (${operation.operationId}) has no title: add "${operation.operationId}" to endpointTitles in scripts/openapi-overlay.config.json (the gateway calls it "${operation.summary}").`);
      continue;
    }
    const firstWord = title.trim().split(/\s+/)[0];
    if (!ALLOWED_TITLE_VERBS.has(firstWord)) {
      problems.push(`The title "${title}" of ${operation.operationId} starts with "${firstWord}", not a verb. Start with a verb (${[...ALLOWED_TITLE_VERBS].slice(0, 8).join(', ')}, ...) or add the verb to ALLOWED_TITLE_VERBS.`);
    }
    if (operationIdByTitle.has(title)) {
      problems.push(`The title "${title}" belongs to both ${operationIdByTitle.get(title)} and ${operation.operationId}.`);
    }
    operationIdByTitle.set(title, operation.operationId);
  }
  for (const operationId of Object.keys(endpointTitles)) {
    if (!operationIds.has(operationId)) problems.push(`endpointTitles has "${operationId}", which the specification does not have (renamed or removed?).`);
  }

  // 2. Every tag of the specification is described, and no description is left over.
  const tagDescriptions = isPlainObject(config.tags) ? config.tags : {};
  const tagsInUse = new Set(operations.map((operation) => operation.tag));
  for (const tag of tagsInUse) {
    if (!tagDescriptions[tag]) problems.push(`The tag "${tag}" has no description: add it to tags in scripts/openapi-overlay.config.json.`);
  }
  for (const tag of Object.keys(tagDescriptions)) {
    if (!tagsInUse.has(tag)) problems.push(`tags describes "${tag}", which no operation uses.`);
  }

  // 3. Every access level that takes a key has a security scheme of its own, so the Authorizations block of an endpoint says which key it
  //    takes. The level "public" takes none.
  const securitySchemes = isPlainObject(config.securitySchemes) ? config.securitySchemes : {};
  const levelsThatTakeAKey = new Set(operations.map((operation) => operation.accessLevel).filter((accessLevel) => accessLevel !== 'public'));
  const accessLevelBySchemeName = new Map();
  for (const accessLevel of levelsThatTakeAKey) {
    const scheme = securitySchemes[accessLevel];
    if (!isPlainObject(scheme) || !scheme.name || !scheme.description) {
      problems.push(`No security scheme for the access level "${accessLevel || '(none)'}": add securitySchemes.${accessLevel || '(none)'} with a name and a description to scripts/openapi-overlay.config.json.`);
      continue;
    }
    if (accessLevelBySchemeName.has(scheme.name)) {
      problems.push(`The access levels "${accessLevelBySchemeName.get(scheme.name)}" and "${accessLevel}" share the security scheme "${scheme.name}". Give each its own, so an endpoint says which key it takes.`);
    }
    accessLevelBySchemeName.set(scheme.name, accessLevel);
  }
  for (const accessLevel of Object.keys(securitySchemes)) {
    if (!levelsThatTakeAKey.has(accessLevel)) problems.push(`securitySchemes describes "${accessLevel}", which no endpoint that takes a key has.`);
  }
  if (!spec.components || !isPlainObject(spec.components.securitySchemes)) {
    problems.push('The specification has no components.securitySchemes for the overlay to replace.');
  }

  // 4. A badge (the pill next to an endpoint in the sidebar) belongs to an access level that endpoints have, and is a few words.
  const badges = isPlainObject(config.badges) ? config.badges : {};
  const accessLevelsInUse = new Set(operations.map((operation) => operation.accessLevel));
  for (const [accessLevel, badgeText] of Object.entries(badges)) {
    if (!accessLevelsInUse.has(accessLevel)) problems.push(`badges has "${accessLevel}", which no endpoint has as its access level.`);
    if (typeof badgeText !== 'string' || badgeText.trim() === '' || badgeText.length > MAX_BADGE_LENGTH) {
      problems.push(`The badge of "${accessLevel}" must be a few words (1 to ${MAX_BADGE_LENGTH} characters): a longer one does not fit beside a title in the sidebar.`);
    }
  }
  if (!config.info || !config.info.title || !config.info.description) problems.push('info needs a title and a description.');
  if (!Array.isArray(spec.servers) || spec.servers.length === 0) problems.push('The specification has no servers, so the production server cannot be described.');

  // 5. Every sentence the reference says in other words is still in the description, once; every word it sweeps away is still somewhere
  //    in it (the fixes are worked out on the description after the sweeps); and every member it removes is still there.
  const sweeps = planTextSweeps({ spec, sweeps: config.textSweeps });
  problems.push(...sweeps.problems);
  problems.push(...planTextFixes({ spec: sweeps.sweptSpec, fixes: config.textFixes }).problems);
  problems.push(...planRemovals({ spec, removals: config.removals }).problems);

  return problems;
}

/**
 * The overlay document for a description and a config. Throws when the config does not fit the description.
 *
 * Order matters, because the actions apply one after the other: the gateway's schemes go first, then the docs' own are added, then each
 * endpoint names the one of its access level.
 *
 * @param {{ spec: object, config: object }} input the parsed description and the parsed config
 * @returns {object} the Overlay document
 */
function buildOverlay({ spec: gatewaySpec, config }) {
  const problems = findConfigProblems({ spec: gatewaySpec, config });
  if (problems.length > 0) {
    throw new Error(`The overlay cannot be built:\n  - ${problems.join('\n  - ')}`);
  }

  // The operations as the reference has them: the access levels the gateway gives wrongly are the corrected ones (`accessLevelFixes`).
  const spec = withAccessLevelFixes(gatewaySpec, config.accessLevelFixes).spec;
  const correctedOperationIds = new Set((Array.isArray(config.accessLevelFixes) ? config.accessLevelFixes : []).map((fix) => fix.operationId));
  const operations = listSpecOperations(spec).filter((operation) => !operation.isExcluded);
  const actions = [];

  // The name of the API and where to ask: the gateway's own words ("API documentation for the Widgetic API Gateway") say nothing to a reader.
  actions.push({
    target: '$',
    description: 'Name the API and say where to ask',
    update: { info: cloneJson(config.info), externalDocs: cloneJson(config.externalDocs) },
  });

  // The server: the generator writes "Development server" on a laptop and keeps three environment variables the playground shows as inputs.
  actions.push({
    target: '$.servers[0]',
    description: 'One production server',
    update: { description: config.serverDescription },
  });
  actions.push({ target: '$.servers[0].variables', description: 'Drop the environment variables of the generator', remove: true });

  // Tag descriptions, one action each: an update on an array adds exactly one item, so no implementation has to guess how arrays merge.
  for (const [tagName, tagDescription] of Object.entries(config.tags)) {
    actions.push({ target: '$.tags', description: `Describe the tag ${tagName}`, update: { name: tagName, description: tagDescription } });
  }

  // Security. The gateway writes five schemes, four of which mean "a bearer token", and gives each operation two of them as alternatives,
  // which the playground shows as a choice between identical inputs. All of them go, and each access level that takes a key gets one scheme
  // of its own: the Authorizations block of an endpoint then says which key it takes (an organisation key, or a partner key).
  actions.push({
    target: '$.paths[*][*].security',
    description: 'Drop the lists of security schemes of the operations; each operation names the scheme of its access level below',
    remove: true,
  });
  for (const schemeName of Object.keys(spec.components.securitySchemes)) {
    actions.push({
      target: `$.components.securitySchemes${quoteMemberName(schemeName)}`,
      description: `Drop the scheme ${schemeName}`,
      remove: true,
    });
  }
  const schemesToAdd = {};
  for (const scheme of Object.values(config.securitySchemes)) {
    schemesToAdd[scheme.name] = { type: 'http', scheme: 'bearer', bearerFormat: scheme.bearerFormat, description: scheme.description };
  }
  actions.push({ target: '$.components.securitySchemes', description: 'Describe the key each access level takes', update: schemesToAdd });

  // One action for each endpoint: its title, its badge, the scheme it needs, and the server it is served from.
  for (const operation of operations) {
    const metadata = { title: config.endpointTitles[operation.operationId] };
    // The pill beside the endpoint in the sidebar says which key it takes, for the access levels that have one ("Partner key", "No key").
    const badge = isPlainObject(config.badges) ? config.badges[operation.accessLevel] : undefined;
    if (badge) metadata.tag = badge;
    const update = { 'x-mint': { metadata } };
    // A level the gateway gives wrongly is set in the description the reference reads, too, so nothing in it disagrees with the pill.
    if (correctedOperationIds.has(operation.operationId)) update['x-access-level'] = operation.accessLevel;
    // An endpoint of level "public" is called by a visitor's browser and takes no key.
    const scheme = config.securitySchemes[operation.accessLevel];
    if (scheme) update.security = [{ [scheme.name]: [] }];
    // The public embed endpoints are mounted at the root of the host, so the `/v1` of the first server would be wrong for them.
    if (operation.path.startsWith('/embed/')) {
      update.servers = [{ url: PUBLIC_EMBED_SERVER_URL, description: config.serverDescription }];
    }
    actions.push({
      target: getOperationTarget(operation.path, operation.method),
      description: operation.operationId,
      update,
    });
  }

  // The words the reference leaves out or says differently wherever the gateway writes them, and the sentences it says in other words:
  // one action for each text, set with the whole new text. The fixes are worked out on the text the sweeps left, so a text that has both
  // gets one action with both made (and both reasons).
  const sweeps = planTextSweeps({ spec, sweeps: config.textSweeps });
  const fixes = planTextFixes({ spec: sweeps.sweptSpec, fixes: config.textFixes }).actions;
  const textKey = (target, field) => `${target}\u0000${field}`;
  const sweepReasonsByText = new Map(sweeps.actions.map((swept) => [textKey(swept.target, swept.field), swept.reasons]));
  const fixedTexts = new Set(fixes.map((fixed) => textKey(fixed.target, fixed.field)));
  for (const swept of sweeps.actions) {
    if (fixedTexts.has(textKey(swept.target, swept.field))) continue; // the fix below sets this text with the sweep made as well
    actions.push({
      target: swept.target,
      description: `Reword the ${swept.field}: ${swept.reasons.join('; ')}`,
      update: { [swept.field]: swept.text },
    });
  }
  for (const fixed of fixes) {
    const reasons = [...new Set([...(sweepReasonsByText.get(textKey(fixed.target, fixed.field)) || []), ...fixed.reasons])];
    actions.push({
      target: fixed.target,
      description: `Reword the ${fixed.field}: ${reasons.join('; ')}`,
      update: { [fixed.field]: fixed.text },
    });
  }

  // What the reference leaves out. Last, so that nothing above is made on a member that is gone.
  for (const removed of planRemovals({ spec, removals: config.removals }).actions) {
    actions.push({ target: removed.target, description: `Remove ${removed.target}: ${removed.why}`, remove: true });
  }

  return {
    overlay: OVERLAY_SPECIFICATION_VERSION,
    info: { title: 'Widgetic API reference overlay', version: '1.0.0' },
    'x-generatedBy': 'scripts/build-openapi-overlay.js, from scripts/openapi-overlay.config.json. Do not edit by hand.',
    actions,
  };
}

/** The overlay as the text of its file: two-space JSON and a final newline, so a regenerated file shows no spurious diff. */
function serializeOverlay(overlay) {
  return `${JSON.stringify(overlay, null, 2)}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The piece of JSONPath the overlay uses: `$`, `.name`, `['name']`, `[0]`, `[*]` and `.*`. Anything else throws, so a path the tests cannot
// follow can never reach the overlay unnoticed.
// ---------------------------------------------------------------------------------------------------------------------------------

/**
 * @param {string} expression a JSONPath such as `$.paths['/widgets'].get`
 * @returns {Array<{ kind: 'member', name: string } | { kind: 'index', index: number } | { kind: 'wildcard' }>}
 */
function parseJsonPath(expression) {
  if (typeof expression !== 'string' || !expression.startsWith('$')) {
    throw new Error(`The JSONPath "${expression}" must start with $.`);
  }
  const segments = [];
  let position = 1;
  while (position < expression.length) {
    const rest = expression.slice(position);
    let match = /^\.\*/.exec(rest) || /^\[\*\]/.exec(rest);
    if (match) {
      segments.push({ kind: 'wildcard' });
      position += match[0].length;
      continue;
    }
    match = /^\.([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
    if (match) {
      segments.push({ kind: 'member', name: match[1] });
      position += match[0].length;
      continue;
    }
    match = /^\[(\d+)\]/.exec(rest);
    if (match) {
      segments.push({ kind: 'index', index: Number(match[1]) });
      position += match[0].length;
      continue;
    }
    if (rest.startsWith("['")) {
      let memberName = '';
      let offset = 2;
      let closed = false;
      while (offset < rest.length) {
        const character = rest[offset];
        if (character === '\\' && offset + 1 < rest.length) {
          memberName += rest[offset + 1];
          offset += 2;
          continue;
        }
        if (character === "'" && rest[offset + 1] === ']') {
          closed = true;
          offset += 2;
          break;
        }
        memberName += character;
        offset += 1;
      }
      if (!closed) throw new Error(`The JSONPath "${expression}" has a quoted name that is never closed.`);
      segments.push({ kind: 'member', name: memberName });
      position += offset;
      continue;
    }
    throw new Error(`The JSONPath "${expression}" uses syntax this overlay does not (at "${rest}").`);
  }
  return segments;
}

/** The nodes a JSONPath selects, each with the container it sits in, so a node can be removed or merged into. */
function selectNodes(root, expression) {
  let nodes = [{ container: null, key: null, value: root }];
  for (const segment of parseJsonPath(expression)) {
    const nextNodes = [];
    for (const node of nodes) {
      const value = node.value;
      if (segment.kind === 'member') {
        if (isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, segment.name)) {
          nextNodes.push({ container: value, key: segment.name, value: value[segment.name] });
        }
      } else if (segment.kind === 'index') {
        if (Array.isArray(value) && segment.index < value.length) {
          nextNodes.push({ container: value, key: segment.index, value: value[segment.index] });
        }
      } else if (Array.isArray(value)) {
        value.forEach((item, index) => nextNodes.push({ container: value, key: index, value: item }));
      } else if (isPlainObject(value)) {
        for (const key of Object.keys(value)) nextNodes.push({ container: value, key, value: value[key] });
      }
    }
    nodes = nextNodes;
  }
  return nodes;
}

/** `update` as the Overlay Specification and Mintlify read it: objects merge recursively, an array takes the value as new items, a primitive is replaced. */
function mergeUpdate(currentValue, updateValue) {
  if (isPlainObject(currentValue) && isPlainObject(updateValue)) {
    for (const [key, value] of Object.entries(updateValue)) {
      currentValue[key] = Object.prototype.hasOwnProperty.call(currentValue, key) ? mergeUpdate(currentValue[key], value) : cloneJson(value);
    }
    return currentValue;
  }
  if (Array.isArray(currentValue)) {
    if (Array.isArray(updateValue)) currentValue.push(...cloneJson(updateValue));
    else currentValue.push(cloneJson(updateValue));
    return currentValue;
  }
  return cloneJson(updateValue);
}

/**
 * Apply an overlay to a description, the way Mintlify does, and return the result; the description given is left alone.
 * Unlike Mintlify, an action whose target selects nothing is an error: here it means the overlay and the description have drifted apart.
 *
 * @param {object} spec the parsed OpenAPI description
 * @param {{ actions: Array<{ target: string, update?: unknown, remove?: boolean, description?: string }> }} overlay
 * @returns {{ result: object, problems: string[] }}
 */
function applyOverlay(spec, overlay) {
  const result = cloneJson(spec);
  const problems = [];

  overlay.actions.forEach((action, actionIndex) => {
    const label = `action ${actionIndex + 1} (${action.description || action.target})`;
    let nodes;
    try {
      nodes = selectNodes(result, action.target);
    } catch (error) {
      problems.push(`${label}: ${error.message}`);
      return;
    }
    if (nodes.length === 0) {
      problems.push(`${label} targets ${action.target}, which the specification does not have.`);
      return;
    }

    if (action.remove === true) {
      // Remove array items from the end, so an earlier removal does not move a later one.
      const sortedNodes = [...nodes].sort((first, second) => (Array.isArray(first.container) && Array.isArray(second.container) ? second.key - first.key : 0));
      for (const node of sortedNodes) {
        if (node.container === null) continue;
        if (Array.isArray(node.container)) node.container.splice(node.key, 1);
        else delete node.container[node.key];
      }
      return;
    }

    if (action.update !== undefined) {
      for (const node of nodes) {
        if (node.container === null) mergeUpdate(result, action.update);
        else node.container[node.key] = mergeUpdate(node.value, action.update);
      }
    }
  });

  return { result, problems };
}

/**
 * Whether the overlay does what the reference expects of it, proven on the description it is meant for: every action finds its target, and
 * the result has only the docs' own security schemes (one for each access level that takes a key, and each endpoint names exactly one), a
 * verb-first title on every endpoint, the badge of its access level and the right server for the public embed endpoints.
 *
 * @param {{ spec: object, overlay: object, config: object }} input
 * @returns {string[]} what is wrong, as sentences; empty when the overlay is good
 */
function findOverlayProblems({ spec, overlay, config }) {
  const { result, problems } = applyOverlay(spec, overlay);
  if (problems.length > 0) return problems;

  const found = [];
  const expectedSchemeNames = Object.values(config.securitySchemes).map((scheme) => scheme.name).sort();
  const schemeNames = Object.keys((result.components && result.components.securitySchemes) || {}).sort();
  if (JSON.stringify(schemeNames) !== JSON.stringify(expectedSchemeNames)) {
    found.push(`The result has the security schemes ${schemeNames.join(', ') || 'none'}; it should have exactly ${expectedSchemeNames.join(', ')}.`);
  }
  if (!result.info || result.info.title !== config.info.title) found.push(`The result is titled "${result.info && result.info.title}", not "${config.info.title}".`);
  if (!Array.isArray(result.servers) || !result.servers[0] || result.servers[0].variables) found.push('The first server still has variables.');

  for (const operation of listSpecOperations(result).filter((entry) => !entry.isExcluded)) {
    const operationNode = result.paths[operation.path][operation.method.toLowerCase()];
    const title = operationNode['x-mint'] && operationNode['x-mint'].metadata && operationNode['x-mint'].metadata.title;
    if (!title) found.push(`${operation.key} has no title after the overlay.`);

    // The badge of its access level, and no other: a pill left over from an earlier overlay would say the wrong key.
    const expectedBadge = (isPlainObject(config.badges) && config.badges[operation.accessLevel]) || undefined;
    const badge = operationNode['x-mint'] && operationNode['x-mint'].metadata && operationNode['x-mint'].metadata.tag;
    if (badge !== expectedBadge) {
      found.push(`${operation.key} should carry ${expectedBadge ? `the badge "${expectedBadge}"` : 'no badge'} (it carries ${badge ? `"${badge}"` : 'none'}).`);
    }

    // An endpoint names exactly the scheme of its access level, as the only alternative: two alternatives would be a choice in the playground.
    const security = operationNode.security;
    const expectedScheme = config.securitySchemes[operation.accessLevel];
    if (!expectedScheme) {
      if (security !== undefined) found.push(`${operation.key} takes no key and should name no security scheme.`);
    } else if (!Array.isArray(security) || security.length !== 1 || Object.keys(security[0]).length !== 1 || !(expectedScheme.name in security[0])) {
      found.push(`${operation.key} should name only ${expectedScheme.name} (it names ${JSON.stringify(security)}).`);
    }

    const isPublicEmbed = operation.path.startsWith('/embed/');
    const servedFrom = operationNode.servers && operationNode.servers[0] && operationNode.servers[0].url;
    if (isPublicEmbed && servedFrom !== PUBLIC_EMBED_SERVER_URL) found.push(`${operation.key} should be served from ${PUBLIC_EMBED_SERVER_URL}.`);
    if (!isPublicEmbed && operationNode.servers) found.push(`${operation.key} names a server of its own, which only the public embed endpoints should.`);
  }

  // A sentence the reference says in other words has the new words and not the old ones.
  for (const fix of Array.isArray(config.textFixes) ? config.textFixes : []) {
    const nodes = selectNodes(result, fix.target);
    const text = nodes.length === 1 && isPlainObject(nodes[0].value) ? nodes[0].value[fix.field] : undefined;
    if (typeof text !== 'string') {
      found.push(`The text "${fix.field}" of ${fix.target} is missing after the overlay.`);
      continue;
    }
    if (!text.includes(fix.to)) found.push(`The "${fix.field}" of ${fix.target} does not have the new words of "${fix.why}" after the overlay.`);
    if (text.includes(fix.from)) found.push(`The "${fix.field}" of ${fix.target} still has the old words of "${fix.why}" after the overlay.`);
  }

  // A word the reference sweeps away is in no description of the result.
  for (const sweep of Array.isArray(config.textSweeps) ? config.textSweeps : []) {
    const placesLeft = [];
    const visit = (node, nodePath) => {
      if (Array.isArray(node)) {
        node.forEach((item, itemIndex) => visit(item, appendToJsonPath(nodePath, itemIndex)));
      } else if (isPlainObject(node)) {
        if (typeof node.description === 'string' && node.description.includes(sweep.from)) placesLeft.push(nodePath);
        for (const [memberName, member] of Object.entries(node)) {
          if (member !== null && typeof member === 'object') visit(member, appendToJsonPath(nodePath, memberName));
        }
      }
    };
    visit(result, '$');
    if (placesLeft.length > 0) found.push(`The words of "${sweep.why}" are still in ${placesLeft.length} description${placesLeft.length === 1 ? '' : 's'} after the overlay, the first at ${placesLeft[0]}.`);
  }

  // A member the reference leaves out is not in the result.
  for (const removal of Array.isArray(config.removals) ? config.removals : []) {
    if (selectNodes(result, removal.target).length > 0) found.push(`${removal.target} is still in the result after the overlay ("${removal.why}").`);
  }

  // An access level the gateway gives wrongly is the corrected one in the result.
  const resultLevelByOperationId = new Map(listSpecOperations(result).map((operation) => [operation.operationId, operation.accessLevel]));
  for (const fix of Array.isArray(config.accessLevelFixes) ? config.accessLevelFixes : []) {
    if (resultLevelByOperationId.get(fix.operationId) !== fix.to) {
      found.push(`${fix.operationId} has the access level "${resultLevelByOperationId.get(fix.operationId)}" after the overlay, not "${fix.to}" ("${fix.why}").`);
    }
  }
  return found;
}

module.exports = {
  ALLOWED_TITLE_VERBS,
  OVERLAY_SPECIFICATION_VERSION,
  PUBLIC_EMBED_SERVER_URL,
  applyOverlay,
  buildOverlay,
  findConfigProblems,
  findOverlayProblems,
  getOperationTarget,
  parseJsonPath,
  planAccessLevelFixes,
  planRemovals,
  planTextFixes,
  planTextSweeps,
  quoteMemberName,
  selectNodes,
  serializeOverlay,
  withAccessLevelFixes,
};
