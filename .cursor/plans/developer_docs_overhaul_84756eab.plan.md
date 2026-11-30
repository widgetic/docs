---
name: Developer docs overhaul
overview: Bring the Mintlify developer docs up to date with the code (8 SDKs, MCP, CLI, webhooks, organisation vs partner keys), restyle them with the Widgetic Figma tokens, and move them to docs.widgetic.com with checks that keep them current.
todos:
  - id: domain-cutover
    content: Add docs.widgetic.com in Mintlify, repoint the Cloudflare CNAME (TXT records first), remove the old v2 docs, update marketing links, redirects and canonical, and add a link check for docs.widgetic.com URLs used across repos
    status: completed
  - id: design-system
    content: Apply the Figma tokens in docs.json (colors, Inter and JetBrains Mono, navbar, contextual menu, codeblocks), export the real logo and favicon into brand/, add the minimal style.css, and preview against Figma and the three references
    status: completed
  - id: information-architecture
    content: Restructure navigation and write the landing page (ways-to-build tiles), a Tally-style API introduction, verb-first endpoint titles and curated sidebar groups with a navigation coverage check
    status: completed
  - id: openapi-overlay
    content: Add the Mintlify overlay (title, description, tag descriptions, single security scheme, Partner key tag from x-access-level) and extend sync-openapi and check-openapi-drift to copy and verify it
    status: completed
  - id: code-samples-pipeline
    content: Gateway script that builds cURL, TypeScript, Python, Go, Java, C#, Ruby, PHP and CLI samples for all 170 operations into the overlay; replace generate-code-samples.js; set autogenerate false once the coverage check passes
    status: completed
  - id: sdk-docs
    content: Replace resources/sdks.mdx with an SDKs section (registry-generated version matrix, per-language install, auth, first call, idempotency, errors, the 16 API classes), remove the false claims, and list the gateway-side release fixes (engines.node, dist-tags, Maven Central, README, licenses) for the generator and publish script
    status: completed
  - id: keys-and-partners
    content: Write the organisation vs partner key page from x-access-level and the gateway auth rules, add the partner section with cross-links to the Superhuman Partner guide, and verify partner claims against the code
    status: completed
  - id: webhooks-hub
    content: "Build the Webhooks and events hub: restructured partner webhooks, MCP Events (Preview), shared multi-language signature verification, and a generated OpenAPI 3.1 webhooks reference from partnerEventCatalog.ts"
    status: completed
  - id: mcp-docs
    content: "Extend the AI agents docs: MCP Events, the .well-known contract document, several agents on one account, questions before a build, progress and uploads, HTTP vs tool errors; verify the ChatGPT availability wording"
    status: completed
  - id: cli-docs
    content: "Extend the CLI docs: configuration and environment variables, workspace hold, retries, secrets, --wait and exit codes, update check, partner-key commands, CI recipes; keep the command reference generated"
    status: completed
  - id: drift-guards
    content: Add sync-cli-docs and check-cli-docs-drift, check-sdk-docs-drift, a live mode for check-agent-docs-drift, webhook events vs PARTNER_EVENT_TYPES, samples and navigation coverage, and an MDX SDK snippet type-check; keep build, tests and link checks green
    status: completed
  - id: qa-and-changelog
    content: Run mintlify validate and a local preview, review pages in the browser at desktop and mobile widths against Figma and the references, and add a changelog entry
    status: completed
isProject: false
---

# Widgetic developer docs: current, complete and on brand

## Review of the current state



- **Address.** The new docs only exist at `widgetic.mintlify.app`. `docs.widgetic.com` (Cloudflare, same zone as `widgetic.com`) still serves the old v2 "Widgetic API Reference" home and returns 404 for the new pages. Gateway error links, the MCP root redirect, SDK package metadata and the OpenAPI license URL already point at `docs.widgetic.com`. The marketing site points at the mintlify.app address ([siteNavigation.ts](../site/src/lib/marketing/siteNavigation.ts), [helpLinks.ts](../site/src/lib/settings/helpLinks.ts)).
- **SDKs.** Eight are published (TypeScript, Python, Ruby, C#, Java, PHP, Go, Bash). [resources/sdks.mdx](resources/sdks.mdx) documents TypeScript only, tells readers other languages must use plain HTTP, and lists 12 of the 16 API classes. [scripts/generate-code-samples.js](scripts/generate-code-samples.js) repeats the same obsolete claim.
- **API reference.** 170 operations, only 45 with a sample, all TypeScript (`x-code-samples`). Spec metadata is generic (title "Widgetic API Gateway", version 1.0.0, no tag descriptions, duplicate and unused security schemes). The spec already marks every operation with `x-access-level` (public 11, user 99, partner 60), and nothing uses it.
- **MCP, CLI, webhooks.** Documented and in sync with the code today: MCP contract 1.26.0 with 56 tools (live `.well-known/widgetic-mcp-contract`), CLI 0.1.16 (npm), 20 partner events. Missing: MCP Events, the contract document, several agents on one account, questions before a build, CLI operational details, signature verification outside JavaScript, and a "which key do I need" page.
- **Superhuman "MCP & CLI" pages.** An internal runbook that trails the code (contract 1.25.0 "not live", CLI 0.1.9 to 0.1.12, still describes `wgt_usr_` keys and a personal workspace). Used for topics and wording only; the code is the source of truth.
- **Design.** [docs.json](docs.json) colors do not match the Figma tokens, logo and favicon are placeholders, `topbar` is not a key Mintlify renders (it is `navbar`), and there are no fonts, custom CSS or contextual menu.



## Decisions and principles

- Docs move to `docs.widgetic.com`; the old v2 docs are removed.
- Organisation-key and partner-key docs both live on the site and cross-link with the Superhuman Partner integration guide.
- Generated artifacts (SDKs, OpenAPI spec, CLI command reference) are never hand-edited. Problems are fixed at the source (gateway routes, generator templates, publish script) and regenerated.
- Docs-only changes go in a Mintlify overlay, so `openapi/widgetic-api-public.json` stays a pure copy and `check-openapi-drift` stays meaningful.
- Anything that can drift (versions, counts, events, tool names) is generated or covered by a check. New scripts use descriptive camelCase names, comments and concise logs that print once per run.
- Styling stays Tailwind-first. One `style.css` is the only CSS file, because Mintlify needs it for theming.

```mermaid
flowchart LR
  gatewayRoutes[Gateway routes and OpenAPI] --> publicSpec[Public OpenAPI spec]
  publicSpec --> sdkGenerator[SDK generator for 8 languages]
  sdkGenerator --> samplesScript[New samples script in the gateway]
  cliTable[CLI command table] --> samplesScript
  samplesScript --> docsOverlay[Docs overlay with samples and metadata]
  publicSpec --> syncOpenapi[sync-openapi]
  docsOverlay --> syncOpenapi
  syncOpenapi --> docsSite[docs-site]
  registries[Package registries and npm] --> versionSnippet[Generated version snippet]
  versionSnippet --> docsSite
  mcpContract[Live MCP contract document] --> driftChecks[Drift checks in CI]
  driftChecks --> docsSite
  docsSite --> mintlifyBuild[Mintlify at docs.widgetic.com]
```

## Planning



### 1. Move to docs.widgetic.com

- Add the domain in Mintlify (`mint add-domain docs.widgetic.com`), add its two verification TXT records in Cloudflare, then point the `docs` CNAME at `cname.mintlify.builders`. The record is proxied today, so follow Mintlify's proxied-domain order and expect brief certificate provisioning. I prepare the exact records; applying them needs your Cloudflare and Mintlify access.
- Delete the old v2 docs project or route in Cloudflare once the new site answers.
- Repoint the marketing links to the new address and landing page. Keep the redirects in `docs.json` (add old v2 paths I can identify) and the custom 404.
- Make sure the default `*.mintlify.app` address does not outrank the custom domain (canonical, per Mintlify guidance).
- New check: every `docs.widgetic.com/...` URL used in the gateway, CLI, MCP and site sources resolves on the new site.

### 2. Design: Figma to Mintlify

- [docs.json](docs.json): primary `#204427`, light `#4cbf61`, dark `#152e1a`; Inter for text and JetBrains Mono for code; `navbar` with Dashboard and "Get an API key" actions; `styling.codeblocks`; contextual menu (copy page, view as Markdown, open in ChatGPT, Claude, Cursor, connect MCP); OG thumbnails.
- Real Widgetic logo and favicon (light and dark) exported from the Figma file into `brand/`, replacing the placeholder violet "W" SVGs.
- One small `style.css`: 12 and 18 px radii, `#e5e5e5` borders, `#f5f5f5` canvas, the single soft shadow, focus ring, reduced motion. Selectors use Mintlify's stable hooks (`data-layout-item`, `data-component-name`); page-local layout uses Tailwind `className` on MDX components.
- Compare local previews with Figma Foundations and the three references (Typeform, Tally, Modem) in the browser. Keep the `mint` theme unless another built-in theme fits better.

### 3. Information architecture

- Home: "Ways to build" tiles (REST API and SDKs, CLI, AI agents (MCP), Webhooks and events, Embed), each with a short snippet (Typeform style), plus "Get an API key" and "Which key do I need?".
- Keep the three tabs (Guides, API reference, Resources). Guides are grouped as Get started, Build, SDKs, CLI, AI agents (MCP), Webhooks and events, Partners (Modem-style sidebar groups).
- API introduction in the Tally style: base URL, auth, response envelope, errors, rate limits, idempotency, pagination, a webhook tip, and "ask the assistant".
- Verb-first endpoint titles and curated sidebar groups in `docs.json`. A coverage check fails the build if an operation is missing from the navigation.

### 4. API reference and samples

- Overlay (`openapi/overlays/`): real title and description ("Widgetic API", `/v1`), tag descriptions, one security scheme (drop duplicates and the unused `webhookSignature`), and a "Partner key" / "Any key" / "No key" tag from `x-access-level` via `x-mint.metadata.tag`.
- Samples for all 170 operations: cURL, TypeScript, Python, Go, Java, C#, Ruby, PHP and CLI.
  - TypeScript stays as authored in the gateway (type-checked by `scripts/checkSdkSamples.ts`); the missing ones are generated from the SDK signatures.
  - Other languages come from the generator's per-operation examples (`client-sdk/client-*/docs/*Api.md`), normalized to `WIDGETIC_API_KEY` (the Python example also lacks `import os`).
  - CLI samples come from the same command table the CLI reference uses.
- A new gateway script, run after `generate-sdk-*`, writes the samples overlay. `sync-openapi` copies spec and overlay; `check-openapi-drift` covers both. Replace the obsolete `scripts/generate-code-samples.js`.
- Set `api.examples.autogenerate: false` once coverage is 170 of 170 (checked in CI). Verify in a preview that overlay-merged samples render without duplicates; if not, fall back to a generated full spec copy.
- Webhook events reference: a generated OpenAPI 3.1 file with `webhooks` (20 partner events plus the MCP `submission.created`) built from `partnerEventCatalog.ts` and `partnerEventSamples.ts`, as its own navigation element.

### 5. SDKs section

- Replace `resources/sdks.mdx` with an SDKs section: a matrix of language, package, registry, install and runtime (generated from the registries, so versions cannot go stale), then per-language tabs for install, configuring the key, first call, idempotency, error handling and pagination.
- Document all 16 TypeScript API classes and map them to API groups. Explain the version rule (the package version is the API version it was built from; TypeScript `latest` and `legacy` tags).
- Remove the false statements ("no SDK for other languages", "8 languages for every endpoint").
- Fix at the source, then document: TypeScript `engines.node >=26.12.1` in `scripts/sdk/public-package/package.template.json`, npm `latest` (3.0.0) versus the API version (1.11.151), Java on Maven Central at 1.11.66, the empty npm README, and inconsistent licenses across SDKs (MIT, "Widgetic Integration License", Nonstandard, proprietary).

### 6. Keys and partners

- New "API keys: organisation and partner" page: what each key can call (derived from `x-access-level` and the gateway auth rules, not prose), prefixes (`wdg_org_`, `wgt_prt_`), scopes and presets, plan restrictions (`WORKSPACE_LOCKED`), how to create and rotate.
- "Partner key" badge on the 60 partner operations. Partner section (managed users, editor sessions, notifications, go-live) cross-linked with the Superhuman Partner integration guide in both directions.
- Check the partner statements against the code before publishing (one-workspace model, a `wdg_org_` key in a partner's home workspace also acting as a partner, versus the guide's `wgt_prt_` wording).

### 7. MCP, CLI and webhooks content

- AI agents (MCP): add MCP Events (Preview), the contract document (`/.well-known/widgetic-mcp-contract`), "Several agents on one account" (what is shared, what is not protected, check `list_widgets` before retrying), "Questions before a build", "While a build runs" (progress and uploads) for client builders, and a clean split between HTTP errors and tool errors. Exclude owner steps, env flags and internal paths.
- CLI ([docs/cli/getting-started.mdx](docs/cli/getting-started.mdx)): configuration and environment variables, workspace hold (`--expected-workspace`, `WIDGETIC_WORKSPACE`), retries and idempotency, secrets via `@path` and `-`, `--wait` and exit codes, update check and its switches, `doctor`, `schema`, `completion`, which commands need a partner key, CI recipes (GitHub Actions). The command reference stays generated.
- Webhooks and events hub: partner webhooks restructured in the Typeform style (setup, signing, timeout, retries, replay and test, payload examples), MCP Events, a short "which one do I need", and one "Verify signatures" page with Standard Webhooks examples in JavaScript, Python, Go, Ruby, PHP, Java and C#. The event table is generated from `PARTNER_EVENT_TYPES`.

### 8. Drift guards and release

- New in `package.json`: `sync-cli-docs` and `check-cli-docs-drift` (CLI repo to `docs/cli/commands`, npm version versus the pinned one), `check-sdk-docs-drift` (registries and `publish-public-sdks.sh` versus the matrix), a live mode for `check-agent-docs-drift` using the `.well-known` contract (no gateway checkout needed), webhook events versus `PARTNER_EVENT_TYPES`, samples and navigation coverage, and a type-check of SDK snippets in MDX.
- Keep `npm run build`, `check-openapi-drift`, `check-agent-docs-drift`, `validate-links` and `npm test` green, and add a changelog entry.

## Suggested delivery order

1. Design, logo, `docs.json` and the IA skeleton with the landing page; then the DNS cutover.
2. Overlay, samples pipeline, API reference navigation and badges.
3. SDKs section and version snippet.
4. Keys and partners, webhooks and events hub.
5. MCP and CLI additions.
6. Drift guards and changelog.

The gateway-side SDK release fixes from item 5 are tracked separately and do not block the docs work.

## Needs your input or a check before publishing

- Logo: I export it from the Figma file; if the file has no logo component I need the SVGs.
- ChatGPT: the public connect page sends readers to the ChatGPT app directory, while the Superhuman notes say the plugin was pending review and ChatGPT sat behind an off-until-launch switch (others get `403 access_denied`). Confirm the status, or I word it as a limited rollout.
- MCP Events: confirm "Preview" is the right label (built and on, but no real subscriber has used it yet).
- SDK license and version policy: which license each package should state, and whether `latest` should track the API version.
- Superhuman "MCP & CLI" pages: suggest adding a banner that they trail the code and point to `docs.widgetic.com`.