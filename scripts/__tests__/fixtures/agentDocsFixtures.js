'use strict';

/**
 * A three-tool contract and the pages of the "AI agents (MCP)" group that agree with it: what the drift checks of those pages are tried on.
 * The tests of the checks against the gateway (`agentDocsDrift.test.js`) and against the live host (`agentDocsLive.test.js`) share it.
 */

const { AGENT_NAVIGATION_GROUP, AGENT_PAGES, CONTRACT_EXAMPLE_HEADING } = require('../../lib/agentDocsDrift');

/** A tool as the contract snapshot stores it. */
function contractTool(name, scope, annotations, description) {
  return {
    name,
    description,
    annotations,
    securitySchemes: [{ type: 'oauth2', scopes: [scope] }],
  };
}

const READ_TOOL = contractTool(
  'get_thing',
  'widgetic.read',
  { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  'Use this to read a thing. It uses no credits.',
);
const WRITE_TOOL = contractTool(
  'make_thing',
  'widgetic.write',
  { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  'Use this to make a thing. Each call uses 20 credits, charged up front.',
);
const PUBLISH_TOOL = contractTool(
  'publish_thing',
  'widgetic.publish',
  { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  'Use this to publish a thing.',
);

const CONTRACT_VERSION = '1.2.3';

const snapshotText = (tools = [READ_TOOL, WRITE_TOOL, PUBLISH_TOOL]) => JSON.stringify({ contractVersion: CONTRACT_VERSION, tools });

/** A tools page that agrees with the three tools above. */
const TOOLS_PAGE = [
  '---',
  'title: Tools reference',
  '---',
  '',
  '## At a glance',
  '',
  '| Tool | What it does | Permission | Credits |',
  '|---|---|---|---|',
  '| `get_thing` | Reads a thing | `widgetic.read` | 0 |',
  '| `make_thing` | Makes a thing | `widgetic.write` | 20 |',
  '| `publish_thing` | Publishes a thing | `widgetic.publish` | 0 |',
  '',
  '<Accordion title="get_thing" icon="eye">',
  '  Reads.',
  '</Accordion>',
  '<Accordion title="make_thing" icon="pen">',
  '  Makes.',
  '</Accordion>',
  '<Accordion title="publish_thing" icon="rocket">',
  '  Publishes.',
  '</Accordion>',
  '',
  '## What the tool flags mean',
  '',
  '| Tool | Reads only | Can change or replace | Interacts with the outside world |',
  '|---|---|---|---|',
  '| `get_thing` | yes | no | no |',
  '| `make_thing` | no | no (it adds a draft) | no |',
  '| `publish_thing` | no | yes (it replaces what embeds show) | yes (it is public) |',
  '',
].join('\n');

const SCOPE_DESCRIPTIONS = {
  openid: 'Confirm that you are signed in to Widgetic',
  'widgetic.read': 'See your things',
  'widgetic.write': "Make things. It uses your plan's credits",
};

/** The gateway source the scope descriptions are read from. */
const SCOPE_SOURCE = [
  'export const MCP_SCOPE_DESCRIPTIONS = {',
  "  openid: 'Confirm that you are signed in to Widgetic',",
  "  'widgetic.read': 'See your things',",
  '  \'widgetic.write\': "Make things. It uses your plan\'s credits",',
  '} as const satisfies Record<string, string>;',
  '',
  '/** The page that explains to a developer how a client connects to Widgetic. */',
  "export const MCP_AUTHENTICATION_DOCS_URL = 'https://docs.widgetic.com/docs/agents/authentication';",
  '',
].join('\n');

/** The gateway source the address the bare MCP host redirects to is read from. */
const HOST_SOURCE = [
  '/** Where a browser that opens the bare MCP host lands. */',
  "export const DEFAULT_MCP_DOCS_URL = 'https://docs.widgetic.com/docs/agents/overview';",
  '',
].join('\n');

/** An authentication page that agrees with the descriptions above. */
const AUTHENTICATION_PAGE = [
  '## Sign in with Widgetic',
  '',
  '### Permissions',
  '',
  '| Permission | What you are told you are approving |',
  '|---|---|',
  '| `openid` | Confirm that you are signed in to Widgetic |',
  '| `widgetic.read` | See your things |',
  "| `widgetic.write` | Make things. It uses your plan's credits |",
  '',
  '## Errors',
  '',
  '| Status | Meaning | What to do |',
  '|---|---|---|',
  '| `403 forbidden` | Not on the plan | Change plan |',
  '',
].join('\n');

/** A "Build your own client" page whose contract document example agrees with the three tools above. */
const BUILD_A_CLIENT_PAGE = [
  '---',
  'title: Build your own client',
  '---',
  '',
  '## The protocol in short',
  '',
  'Call `get_thing` first.',
  '',
  `${CONTRACT_EXAMPLE_HEADING}`,
  '',
  '```bash',
  'curl -s https://mcp.widgetic.com/.well-known/widgetic-mcp-contract',
  '```',
  '',
  '```json',
  '{',
  '  "schemaVersion": 1,',
  '  "server": "widgetic",',
  `  "contractVersion": "${CONTRACT_VERSION}",`,
  '  "toolCount": 3,',
  '  "tools": ["get_thing", "make_thing", "..."]',
  '}',
  '```',
  '',
  'Use it before a release.',
  '',
  '## Questions before a build',
  '',
  'Pass `media_ids` and read `status_text`. `publish_thing` needs a permission.',
  '',
].join('\n');

const MENTION_PAGES = {
  'tools.mdx': TOOLS_PAGE,
  'authentication.mdx': AUTHENTICATION_PAGE,
  'build-a-client.mdx': BUILD_A_CLIENT_PAGE,
};

const NAVIGATION = JSON.stringify({
  navigation: {
    tabs: [
      {
        tab: 'Documentation',
        groups: [
          { group: 'Getting Started', pages: ['docs/introduction'] },
          { group: AGENT_NAVIGATION_GROUP, pages: [...AGENT_PAGES] },
        ],
      },
    ],
  },
});

const everyPageExists = () => true;

module.exports = {
  AUTHENTICATION_PAGE,
  BUILD_A_CLIENT_PAGE,
  CONTRACT_VERSION,
  HOST_SOURCE,
  MENTION_PAGES,
  NAVIGATION,
  PUBLISH_TOOL,
  READ_TOOL,
  SCOPE_DESCRIPTIONS,
  SCOPE_SOURCE,
  TOOLS_PAGE,
  WRITE_TOOL,
  contractTool,
  everyPageExists,
  snapshotText,
};
