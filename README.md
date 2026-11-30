# Widgetic developer documentation

The [Mintlify](https://mintlify.com) site at **https://docs.widgetic.com**: the public REST API and its SDKs, the CLI, the MCP server for AI agents, webhooks, and the partner guides. It lives in its own repository (`widgetic/docs`); Mintlify deploys `main`.

Partners also have a step-by-step guide, the [Widgetic Partner integration guide](https://docs.superhuman.com/d/_do4kTYR8IRR/Widgetic-Partner-integration-guide_suGRjp1a) (order of work, a brief for an AI agent, a test plan, a go-live checklist). This site is the reference for every call and answer; the partner pages link to the matching sections of the guide, and the guide links back here. Keep both: change a fact in one, check the other.

## What is where

| Folder or file | What it holds |
| --- | --- |
| `docs/` | Guides: get started, API guides, SDKs, CLI, AI agents (MCP), webhooks, partners |
| `api-reference/` | The pages that introduce the reference (errors, pagination, limits) and one generated page for each webhook event (`events/`) |
| `resources/` | Examples, integrations, security, license |
| `openapi/` | The OpenAPI description, the overlays Mintlify applies to it, and snapshots the scripts write the pages from |
| `snippets/` | Generated fragments that pages import (`import X from '/snippets/x.mdx'`) |
| `docs.json` | Mintlify configuration: theme, navigation, redirects, the OpenAPI source |
| `style.css` | The one stylesheet (Mintlify has no other way to set what `docs.json` cannot) |
| `brand/`, `fonts/` | The logo and favicon, and the self-hosted code font with its license |
| `images/` | Pictures that an address has to reach. `images/quickstart/` holds the four portraits the last prompt of the quickstart tells an AI agent to save in the media library: the dots of the team gallery on the marketing site (`Frontend/site/src/lib/marketing/stipplePortraitData.ts`) drawn in `#0843B9`, four times their size (524 × 600 px, transparent). The prompt links to them by full address, and `npm test` fails when a linked file is missing or renamed |
| `scripts/` | Node scripts that sync, generate and check the docs (never published: see `.mintignore`) |
| `skill.md` | The agent skill the site publishes at `/skill.md` |

## Run it

Needs Node.js 20 or newer (22.18 or newer for the TypeScript signature example of `check-webhook-verify-examples`) and npm.

```bash
npm install
npm run dev        # preview at http://localhost:3003
npm run build      # mintlify validate: parses every page, fails on a broken one
npm run check      # every check below, one line each (run it before you push)
npm test           # the tests of the scripts
```

In the Widgetic code base, the `docs` session of Terminal Keeper (`.vscode/sessions.json` of the code base folder, next to `api` and the others) opens a terminal here and runs `npm run dev`.

Mintlify's v4 CLI has no `build` command; `npm run build` is `mintlify validate`. The preview does not serve `/llms.txt`, `/mcp`, `/skill.md` or the OpenAPI files, and a change to `docs.json`, `style.css`, an overlay or `.mintignore` needs the preview restarted.

## What is generated and what is written by hand

Do not edit a generated file: change its source, run its command, and commit both.

| Generated | From | Command |
| --- | --- | --- |
| `openapi/widgetic-api-public.json` | The gateway: `Services/api-gateway-service/client-sdk/openapi-spec-public.json` | `npm run sync-openapi` |
| `openapi/overlays/widgetic.overlay.json`: the name of the API, a verb-first title and a **Partner key** or **No key** label for every endpoint, the security schemes | The copy above and `scripts/openapi-overlay.config.json` | `npm run build-openapi-overlay` (also run by `sync-openapi`) |
| `openapi/overlays/code-samples.overlay.json`: cURL, TypeScript, Python, Go, Java, C#, Ruby, PHP and CLI samples | The copy, `openapi/sdk-signatures.json` (how each SDK names a call) and the CLI reference | `npm run generate-code-samples` (also run by `sync-openapi`) |
| `openapi/sdk-registry.json`, `snippets/sdk-*.mdx`, `snippets/key-access.mdx` | The package registries (npm, PyPI, Go modules, Maven Central, NuGet, RubyGems, Packagist, GitHub), the samples, the specification and `scripts/sdk-docs.config.json` | `npm run sync-sdk-docs` (`-- --offline` writes the snippets from the snapshot) |
| `openapi/webhook-events.json`, `openapi/widgetic-webhooks.json`, `api-reference/events/*.mdx`, `snippets/partner-*.mdx`, `snippets/mcp-event-limits.mdx`, `snippets/webhook-numbers.mdx` | The gateway (`partnerEventCatalog.ts` and the files that hold the numbers of delivery) and `scripts/webhook-docs.config.json` | `npm run sync-webhook-docs` (also run by `sync-openapi`) |
| `docs/cli/commands/*.mdx`, the CLI version pinned on the CLI pages | The CLI repository (`Frontend/cli/docs/commands`, made by `npm run docs` there) and the registry snapshot | `npm run sync-cli-docs` |
| `brand/logo-light.svg`, `brand/logo-dark.svg`, `brand/favicon.svg` | The marketing site: the outlines of `Frontend/site/src/lib/components/marketing/Logo.svelte` in the colours of the design tokens (`Frontend/design-system`), and `Frontend/site/static/favicon.svg` byte for byte | `npm run sync-brand-assets` |

Written by hand, and checked against the code by a script: `docs/agents/tools.mdx` and `docs/agents/authentication.mdx` (the gateway's tool contract and consent page), the CLI pages `docs/cli/*.mdx` (the CLI: its variables, exit codes and constants are listed in `scripts/cli-docs.config.json`), and every TypeScript example (the SDK).

### After a release

1. **Gateway:** a public endpoint has `x-visibility: public` and an `x-access-level` (`public`, `user` or `partner`) in its Swagger annotation; the access level becomes its **No key** or **Partner key** label. In `Services/api-gateway-service` run `npm run generate-schema-docs`; here run `npm run sync-openapi`. It needs a title for each new endpoint in `scripts/openapi-overlay.config.json` and stops with the line to add. Then add the endpoint to a group of `docs.json` (`npm run check-navigation -- --list-missing` prints the line) and a new event to `scripts/webhook-docs.config.json`.
2. **SDKs or the CLI:** publish them first. Then `npm run sync-sdk-docs` (versions, tags, install commands), `npm run sync-cli-docs` (the reference, and the version pinned on the CLI pages), `npm run check-cli-docs-drift`.
3. **A tool or a permission of the MCP server:** `npm run check-agent-docs-drift`, and edit the page it names.
4. `npm run check`, then `npm run check -- --live` once the release is out.

## The checks

`npm run check` runs every check in order and does not stop at the first failure. It shows one line for each, the output of the ones that failed and the notices of the ones that passed.

```bash
npm run check                                  # no network: before every push
npm run check -- --live                        # also the registries, the MCP server and docs.widgetic.com
npm run check -- --require-all                 # a check skipped for a missing checkout fails (a release check)
npm run check -- --only validate-links,check-navigation
npm run check -- --skip check-code-samples     # for example offline
```

| Check | It fails when | Needs |
| --- | --- | --- |
| `test` | A script is broken | Nothing |
| `build` | Mintlify cannot parse `docs.json`, a page or an OpenAPI file | Nothing |
| `validate-links` | An internal link, or its `#anchor`, does not open a page and a heading (Mintlify's own rule makes the anchor) | Nothing |
| `check-navigation` | An endpoint or a page is in no group of `docs.json`, or a group names one that does not exist | Nothing |
| `check-openapi-drift` | The OpenAPI copy, the overlay or the code samples are not what the gateway's description produces | The gateway checkout (`GATEWAY_ROOT`) |
| `check-sdk-docs-drift` | The SDK pages are not what the snapshot and the samples produce, or the gateway builds a package under another name. With `--live`: a registry has a release, a tag or a requirement the pages do not show | Registries for `--live` |
| `check-webhook-docs-drift` | An event, a field, a type or a number of delivery differs from the gateway, or a generated page is stale | The gateway checkout, otherwise it says what it did not compare |
| `check-webhook-verify-examples` | A signature example accepts a call it should refuse, refuses one it should accept, or does not compile (TypeScript, Python, Go, Java, C#, Ruby, PHP: the ones installed; `-- --require-all` for all) | The toolchains |
| `check-agent-docs-drift` | The tools or authentication page differs from the gateway's tool contract or consent page, or an address the gateway sends people to opens another page. With `--live`: also from what the MCP server publishes (`/.well-known/widgetic-mcp-contract`, the OAuth metadata, the redirect of the bare host) | The gateway checkout, or `--live` |
| `check-cli-docs-drift` | The CLI pages say a number, a variable, an exit code, a constant, a command or a flag that the CLI does not have | The CLI checkout (`CLI_ROOT`), otherwise it says what it did not compare |
| `check-embed-settings` | `docs/api/embed-settings.mdx` or the snapshot `openapi/embed-settings.json` does not list every setting of the Embed panel, with its attribute, its default and when it applies. `npm run sync-embed-settings` rewrites the snapshot from the site | Nothing for the page against the snapshot; the marketing site checkout (`SITE_ROOT`) for the snapshot against the panel, otherwise it says what it did not compare |
| `check-brand-assets` | The logo or the favicon in `brand/` is not the one the marketing site draws now, or `docs.json` points at another file | The marketing site and design system checkouts (`SITE_ROOT`, `DESIGN_SYSTEM_ROOT`), otherwise it says what it did not compare |
| `check-endpoint-mentions` | A page (or `docs.json`) names a call, such as `POST /tokens/exchange`, that is not an operation of the public OpenAPI description, or a route that only Widgetic's own apps use. What a page may name on purpose, with the reason, is in `scripts/endpoint-mentions.config.json` | Nothing; the gateway checkout adds the routes named without a method |
| `check-forbidden-text` | Any file of the repository holds text that must not be public: a mailbox on the Widgetic domain (crawlers collect addresses, and this repository is public), or the address of the old dashboard. The rules, why, what to write instead and the one file allowed to keep a rule's text are in `scripts/forbidden-text.config.json` | Nothing |
| `check-site-links` | A page links to an address on widgetic.com that is not a page of the site, carries a parameter the site does not read, or opens a settings page the dialog does not have. The pages the docs link to, with the file of the site that draws each, are in `scripts/site-links.config.json` | Nothing for the list; the marketing site checkout (`SITE_ROOT`) for the list against its routes, otherwise it says what it did not compare |
| `check-doc-urls` | Another repository (marketing site, gateway, CLI, SDKs) links to a page of this site that does not exist. With `--live`: docs.widgetic.com does not answer a page they link to | The other checkouts; `--live` for the network |
| `check-code-samples` | A TypeScript sample, or a TypeScript block on a page that imports `@widgetic/api-sdk-ts`, does not compile against the SDK | The compiler and the SDK, installed in `node_modules/.cache/code-samples-check` the first time |

The docs repository has no CI yet. Run `npm run check` locally, and `npm run check -- --live` after a release and on a schedule: a release does not touch this repository, so only the live run notices it. Before the site is deployed (or while its address still points at the old one), `--live` fails on `check-doc-urls`: that is the check saying the pages are not there yet.

The repository is public, so a key in a commit is public once it is pushed. Before a push to `main`, scan the commits that go out: `gitleaks detect --source . --redact --no-banner --exit-code=1 --log-opts="origin/main..HEAD"`. `.gitleaks.toml` adds the default rules and allows only the placeholders of the examples (`YOUR_API_KEY`, `wdg_org_your_api_key`) and three sample values written out in full, so a real key is still reported.

The checks that compare the pages with the gateway (`check-openapi-drift`, `check-sdk-docs-drift`, `check-webhook-docs-drift`, `check-agent-docs-drift`) read `GATEWAY_ROOT`, which defaults to your gateway checkout. That checkout can be ahead of what is released. For a release, hold them to `origin/main` of the gateway: export it to a folder, generate its description and its SDKs there, and point `GATEWAY_ROOT` at it. The generator needs Java 11 or newer (`/opt/homebrew/opt/openjdk@17/bin` first on `PATH`), and the checks run in an empty environment so that a `.env` of yours cannot change the server address:

```bash
GATEWAY=Services/api-gateway-service               # relative to the code base folder
git -C "$GATEWAY" fetch origin main
rm -rf /tmp/gw-main-export && mkdir -p /tmp/gw-main-export/client-sdk
git -C "$GATEWAY" archive origin/main | tar -x -C /tmp/gw-main-export
ln -s "$PWD/$GATEWAY/node_modules" /tmp/gw-main-export/node_modules
(cd /tmp/gw-main-export \
  && env -i HOME="$HOME" PATH="$PATH" npx tsx generateDocs.ts \
  && env -i HOME="$HOME" PATH="/opt/homebrew/opt/openjdk@17/bin:$PATH" npm run generate-all-public-sdks)

cd Frontend/docs-site
env -i HOME="$HOME" PATH="/opt/homebrew/opt/openjdk@17/bin:$PATH" GATEWAY_ROOT=/tmp/gw-main-export npm run check -- --require-all

unlink /tmp/gw-main-export/node_modules && rm -rf /tmp/gw-main-export      # when you are done
```

Two things about the code samples:

- The SDK built from the gateway can be ahead of the package on npm. A sample for a call that only the build has fails against the package until the next release. `scripts/code-samples.config.json` lists it under `notPublishedYet`, with the reason, and `check-code-samples` expects it to fail (and fails when it does not: the entry is out of date).
- A block that must not be compiled (a fragment, or code in another language that looks like TypeScript) is marked with `{/* check-code-samples: skip */}` on the line above its fence.

## Writing pages

- **Examples run as they are.** Declare the values an example stands in for, import what it uses, and read an answer from `data`, as the SDK returns it. Write request fields in camelCase (`externalId`, `expiresInSeconds`): the answers and the libraries do, and the snake_case spellings are only read for compatibility.
- **Say which key.** Use "organisation key" and "partner key" as [API keys](docs/api-keys.mdx) does, and link to it instead of explaining the difference again. The key table of that page is generated from the specification.
- **Numbers that the code owns are not typed.** A retry count, a timeout, a count of tools or commands comes from a snippet, or is listed in `scripts/cli-docs.config.json` with the phrase that states it, so a change in the code fails a check instead of leaving a wrong sentence.
- **Tables:** a code name in a table cell stays in one piece, and the first column keeps its name on one line (`style.css`). Put the name in code, in the first column.
- **A heading is an address.** Other pages and other repositories link to `#its-heading`. After a rename, `npm run validate-links` lists the pages to fix and `npm run check-doc-urls` the other repositories.
- A new page goes in a group of `docs.json`; `npm run check-navigation` fails on a page that no group lists, unless `scripts/navigation-coverage.config.json` hides it on purpose, with the reason.

## Navigation

`docs.json` has three tabs, **Guides**, **API reference** and **Resources**.

- The Guides groups are written by hand (Get started, Build, SDKs, CLI, AI agents (MCP), Webhooks and events, Partners).
- The API reference is **curated**: every operation is listed in a group as `"METHOD /path"`, under a tab-level `openapi` of `{ "source": "openapi/widgetic-api-public.json", "slug": "operationId" }`. Mintlify only makes pages for the operations the navigation lists, so a new endpoint never appears by itself: `check-navigation` fails until you list it.
- The URL of an endpoint page is `/api-reference/<tag>/<operationId in kebab-case>`. It depends on the tag and the `operationId`, not on the group, so an operation can move between groups without breaking a link. Renaming an `operationId` changes its URL: add a redirect.
- The webhook events are in the same tab, under **Webhook events**, from `openapi/widgetic-webhooks.json`.

## Design

The look is that of the **Site - Dashboard** Figma file (`GCC2aXrh3PEHlMWFaAOisR`) on Mintlify's `mint` theme: Inter, JetBrains Mono for code, the ten colours of the design system and its radii, in light and dark. Everything `docs.json` can set is set there (colours, fonts, code theme, navbar, contextual menu); `style.css` holds the rest and uses only the hooks Mintlify documents (`data-*` attributes, ids), never generated class names. A new colour is a design decision that goes into Figma first. The logo and the favicon are the ones of the marketing site, copied and not redrawn: when widgetic.com changes its logo, run `npm run sync-brand-assets` and commit `brand/` (`check-brand-assets` fails until you do).

## Deployment and the address

Mintlify deploys `main`: every push to it builds the site and replaces what is live, and Mintlify reports the build as the check run `Mintlify Deployment` on the commit. About a minute after a push, this prints `Mintlify Deployment completed success` for the last commit of the push (the other commits of the same push read `skipped`):

```bash
gh api repos/widgetic/docs/commits/<sha>/check-runs --jq '.check_runs[] | .name + " " + .status + " " + .conclusion'
```

The address of the site is `docs.widgetic.com`: the custom domain of the Mintlify project (Mintlify dashboard, Settings, Custom domain), with a CNAME at Cloudflare. Mintlify keeps answering on its default address (`widgetic.mintlify.app`), but nothing links to it: link to `docs.widgetic.com` only (`check-doc-urls` fails on the other). The domain of the project is also what the canonical links, `/llms.txt` and `/.well-known/mcp.json` are built from. This prints `rel="canonical" href="https://docs.widgetic.com/docs/introduction"` when the project holds the right one, and another domain when it does not. Until the CNAME points at Mintlify, `docs.widgetic.com` still answers with the old page, so ask the default address (the host is a variable on purpose: `check-doc-urls` fails on the literal address, and this is the one place that needs it):

```bash
PROJECT_HOST=widgetic.mintlify.app      # docs.widgetic.com once the CNAME points at Mintlify
curl -s "https://$PROJECT_HOST/docs/introduction" | grep -o 'rel="canonical" href="[^"]*"'
```

Redirects for pages that moved are in `docs.json`.

`.mintignore` keeps `scripts/` and the snapshots out of the site (Mintlify already ignores `README.md`, `LICENSE.md`, `node_modules` and the dot folders such as `.cursor`). Without it Mintlify adds every `.js` file of the project to every page, so each visitor's browser would download the maintenance scripts. After a deploy, this prints `0` (read a page, not the root: the root answers with a redirect that has no body):

```bash
curl -s https://docs.widgetic.com/docs/introduction | grep -c '_mintlify/custom/.*scripts/'
```
