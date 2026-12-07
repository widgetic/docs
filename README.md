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
| `images/` | Pictures that an address has to reach. `images/quickstart/` holds the four portraits the last prompt of the quickstart tells an AI agent to save in the media library: the dots of the team gallery on the marketing site (`Frontend/site/src/lib/marketing/stipplePortraitData.ts`) drawn in `#0843B9`, four times their size (524 × 600 px, transparent). The prompt links to them by full address, and `npm test` fails when a linked file is missing or renamed. `images/ui-components/` holds one picture of each piece of Widgetic's own that a partner mounts, shown on `docs/partners/ui-components.mdx` and nowhere else (the page of each piece links to that gallery, so a picture is not shown twice): `file-browser.webp`, `composition-editor.webp`, `embed-editor.webp`, `widget-creator.webp` and `workflows.webp`. They are exported from the frames of the Figma file `GCC2aXrh3PEHlMWFaAOisR` (nodes `291-2059`, `198-1774`, `1526-8310`, `2048-126` and `1737-8057`) and saved as WebP; the Embed Editor's frame is `Embed / Assistant / Question`, exported at 1600 px wide. Replace one when its piece changes look |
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

Mintlify's v4 CLI has no `build` command; `npm run build` is `mintlify validate`. The preview does not serve `/llms.txt`, `/mcp`, `/skill.md` or the OpenAPI files (`/openapi/widgetic-api-public.json` answers 404 in it and 200 on the published site: see "Deployment and the address"; no page links to that address, see below), and a change to `docs.json`, `style.css`, an overlay or `.mintignore` needs the preview restarted.

## What is generated and what is written by hand

Do not edit a generated file: change its source, run its command, and commit both.

| Generated | From | Command |
| --- | --- | --- |
| `openapi/widgetic-api-public.json` | The gateway: `Services/api-gateway-service/client-sdk/openapi-spec-public.json` | `npm run sync-openapi` |
| `openapi/overlays/widgetic.overlay.json`: the name of the API, a verb-first title and a **Partner key** or **No key** label for every endpoint, the security schemes | The copy above and `scripts/openapi-overlay.config.json` | `npm run build-openapi-overlay` (also run by `sync-openapi`) |
| `openapi/overlays/code-samples.overlay.json`: cURL, TypeScript, Python, Go, Java, C#, Ruby, PHP and CLI samples | The copy, `openapi/sdk-signatures.json` (how each SDK names a call) and the copy of the CLI's command reference (`docs/cli/commands`, below) | `npm run generate-code-samples` (also run by `sync-openapi`) |
| `openapi/sdk-registry.json`, `snippets/sdk-*.mdx`, `snippets/key-access.mdx`, and the release variables of `docs.json` (`typescriptSdkVersion`, `cliVersion` and the others) | The package registries (npm, PyPI, Go modules, Maven Central, NuGet, RubyGems, Packagist, GitHub), the samples, the specification and `scripts/sdk-docs.config.json` | `npm run sync-sdk-docs` (`-- --offline` writes the snippets and the variables from the snapshot) |
| `openapi/webhook-events.json`, `openapi/widgetic-webhooks.json`, `api-reference/events/*.mdx`, `snippets/partner-*.mdx`, `snippets/mcp-event-limits.mdx`, `snippets/webhook-numbers.mdx` | The gateway (`partnerEventCatalog.ts` and the files that hold the numbers of delivery) and `scripts/webhook-docs.config.json` | `npm run sync-webhook-docs` (also run by `sync-openapi`) |
| `docs/cli/commands/*.mdx` (a copy that is **not published**: it is data, see "The command reference" below), and the numbers of the CLI in the variables of `docs.json` (`cliRestOperations`, `cliMcpTools` and the others) | The CLI repository (`Frontend/cli/docs/commands`, made by `npm run docs` there, and its lock file) | `npm run sync-cli-docs` |
| `brand/logo-light.svg`, `brand/logo-dark.svg`, `brand/favicon.svg` | The marketing site: the outlines of `Frontend/site/src/lib/components/marketing/Logo.svelte` in the colours of the design tokens (`Frontend/design-system`), and `Frontend/site/static/favicon.svg` byte for byte | `npm run sync-brand-assets` |

Written by hand, and checked against the code by a script: `docs/agents/tools.mdx` and `docs/agents/authentication.mdx` (the gateway's tool contract and consent page), the CLI pages `docs/cli/*.mdx` (the CLI: its variables, exit codes and constants are listed in `scripts/cli-docs.config.json`; the groups of `find-a-command.mdx` are compared with the copy of the command reference), and every TypeScript example (the SDK).

### After a release

A release does not change these pages by itself, and nothing below is done **during** a deployment. Most releases change nothing a developer can see. When one does, whoever deploys it suggests at the end what could be added, edited or removed, and only what is required: when nothing is, the docs are not mentioned at all. The list starts when the owner has said yes.

The pages that carry a number the release changes: the SDK versions and the other packages (`/docs/sdks/overview`, `#other-packages`) and the release of the CLI (`/docs/cli/getting-started`), written by `npm run sync-sdk-docs`; the number of tools and the tool contract version (`/docs/cli/getting-started`), written by `npm run sync-cli-docs`; the contract version in the example of `docs/agents/build-a-client.mdx`, which is typed by hand and which `npm run check-agent-docs-drift` names when the gateway's contract has moved; and the changelog (`/docs/reference/changelog`), written by hand.

1. **Gateway:** a public endpoint has `x-visibility: public` and an `x-access-level` (`public`, `user` or `partner`) in its Swagger annotation; the access level becomes its **No key** or **Partner key** label. In `Services/api-gateway-service` run `npm run generate-schema-docs`; here run `npm run sync-openapi`. It needs a title for each new endpoint in `scripts/openapi-overlay.config.json` and stops with the line to add. Then add the endpoint to a group of `docs.json` (`npm run check-navigation -- --list-missing` prints the line) and a new event to `scripts/webhook-docs.config.json`.
2. **SDKs or the CLI:** publish them first. Then `npm run sync-sdk-docs` (the versions table, the install commands and the release variables of `docs.json`), `npm run sync-cli-docs` (the copy of the command reference, and the numbers of the CLI in the variables of `docs.json`; it edits no page and not the navigation), `npm run check-cli-docs-drift` (it names a group of the CLI that `docs/cli/find-a-command.mdx` does not list yet). No page needs an edit for a new release number: the pages say `{{cliVersion}}`, `{{typescriptSdkVersion}}` and so on (see "A number that a release changes").
3. **A tool or a permission of the MCP server:** `npm run check-agent-docs-drift`, and edit the page it names.
4. **What the release removed, changed or added**, in the pages that are written by hand: search them for the name (`git grep -n "<name>" -- docs api-reference resources`), take out what is gone, correct what changed, and add what is new where a reader looks for it. For a name that must not come back, add a rule to `scripts/forbidden-text.config.json`. A field or a call that only Widgetic's own apps use is not for the docs: the gateway marks it `x-internal: true` (a field) or `x-visibility: private` (a route), and the public description leaves it out.
5. **The changelog:** a line in `docs/reference/changelog.mdx` for everything a developer can see that was removed, changed or added (see "Writing pages").
6. `npm run check`, then `npm run check -- --live` once the release is out.

### A number that a release changes

A package release, a count of commands or tools: it is written **once**, in the `variables` object of `docs.json`, and a page says `{{name}}`. Mintlify puts the value in when it builds the page, in a paragraph, in inline code and in a code block alike (`npm install -g @widgetic/cli@{{cliVersion}}`), in the pages and in the snippets. The site cannot read a registry while it builds, and a package does not push its number here, so the numbers are read by the two sync commands and written into the object. Nobody edits it by hand: each script owns its own keys, and the drift checks fail when a value is not what the registry or the CLI says.

| Variable | Is | Written by |
| --- | --- | --- |
| `typescriptSdkVersion`, `pythonSdkVersion`, `goSdkVersion`, `javaSdkVersion`, `csharpSdkVersion`, `rubySdkVersion`, `phpSdkVersion`, `bashSdkVersion` | The release of each SDK on its registry | `npm run sync-sdk-docs` |
| `embedSdkVersion`, `uiSdkVersion`, `cliVersion` | The release of the embed script, the UI components and the CLI on npm | `npm run sync-sdk-docs` |
| `cliRestOperations`, `cliContractOperations`, `cliMcpTools`, `cliToolContractVersion`, `cliContractsVersion` | The operations and the tools of the CLI, the version of the tool contract and the release of the contracts it was built with (what `widgetic doctor` prints) | `npm run sync-cli-docs` |

A variable is replaced in the body of a page and of a snippet. It is **not** replaced in the front matter (`title`, `description`), in `docs.json` or in an OpenAPI file, so a number that has to be there is written out, or left out. A name that is not defined stays as it was written in a code block, and stops the page from building in a paragraph. `npm run check-doc-variables` reports both before Mintlify does, and a typo with the name it is nearest to. A new number goes in the generator that owns it (`scripts/lib/sdkDocs/build.js` or `scripts/lib/cliDocs/variables.js`), not in `docs.json`, so the next sync keeps it.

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
| `validate-links` | An internal link, or its `#anchor`, does not open a page and a heading (Mintlify's own rule makes the anchor). A link to an endpoint page (`/api-reference/widgets/get-widgets`) is checked against the operations the navigation lists; a link to a file that `.mintignore` leaves out is broken | Nothing |
| `check-navigation` | An endpoint or a page is in no group of `docs.json`, or a group names one that does not exist. The files `.mintignore` leaves out are not pages and need no group | Nothing |
| `check-openapi-drift` | The OpenAPI copy, the overlay or the code samples are not what the gateway's description produces | The gateway checkout (`GATEWAY_ROOT`) |
| `check-sdk-docs-drift` | The SDK pages are not what the snapshot and the samples produce, or a release variable of `docs.json` is not the one of the snapshot, or the gateway builds a package under another name. With `--live`: a registry has a release or a requirement the pages do not show | Registries for `--live` |
| `check-webhook-docs-drift` | An event, a field, a type or a number of delivery differs from the gateway, or a generated page is stale | The gateway checkout, otherwise it says what it did not compare |
| `check-webhook-verify-examples` | A signature example accepts a call it should refuse, refuses one it should accept, or does not compile (TypeScript, Python, Go, Java, C#, Ruby, PHP: the ones installed; `-- --require-all` for all) | The toolchains |
| `check-agent-docs-drift` | The tools or authentication page differs from the gateway's tool contract or consent page, or an address the gateway sends people to opens another page. With `--live`: also from what the MCP server publishes (`/.well-known/widgetic-mcp-contract`, the OAuth metadata, the redirect of the bare host) | The gateway checkout, or `--live` |
| `check-cli-docs-drift` | The CLI pages say a number, an environment variable, an exit code, a constant, a command or a flag that the CLI does not have, a number variable of `docs.json` is not what the CLI reference says, `find-a-command` does not list the groups of the reference or links a group to a page that is not its own, or a page writes the release of the CLI as a number instead of `{{cliVersion}}` | The CLI checkout (`CLI_ROOT`), otherwise it says what it did not compare |
| `check-embed-settings` | `docs/api/embed-settings.mdx` or the snapshot `openapi/embed-settings.json` does not list every setting of the Embed panel, with its attribute, its default and when it applies. `npm run sync-embed-settings` rewrites the snapshot from the site | Nothing for the page against the snapshot; the marketing site checkout (`SITE_ROOT`) for the snapshot against the panel, otherwise it says what it did not compare |
| `check-brand-assets` | The logo or the favicon in `brand/` is not the one the marketing site draws now, or `docs.json` points at another file | The marketing site and design system checkouts (`SITE_ROOT`, `DESIGN_SYSTEM_ROOT`), otherwise it says what it did not compare |
| `check-endpoint-mentions` | A page (or `docs.json`) names a call, such as `POST /tokens/exchange`, that is not an operation of the public OpenAPI description, or a route that only Widgetic's own apps use. What a page may name on purpose, with the reason, is in `scripts/endpoint-mentions.config.json` | Nothing; the gateway checkout adds the routes named without a method |
| `check-forbidden-text` | Any file of the repository holds text that must not be public, or that the docs no longer say: a mailbox on the Widgetic domain (crawlers collect addresses, and this repository is public), the address of the old dashboard, a kind of key or of workspace that does not exist, the older rate limit headers, or a field that only Widgetic's own apps read. The rules, why, what to write instead and the files allowed to keep a rule's text are in `scripts/forbidden-text.config.json`. A name that was removed from the product goes there, so that no page can bring it back | Nothing |
| `check-site-links` | A page links to an address on widgetic.com that is not a page of the site, carries a parameter the site does not read, or opens a settings page the dialog does not have. The pages the docs link to, with the file of the site that draws each, are in `scripts/site-links.config.json` | Nothing for the list; the marketing site checkout (`SITE_ROOT`) for the list against its routes, otherwise it says what it did not compare |
| `check-doc-urls` | Another repository (marketing site, gateway, CLI, SDKs) links to a page of this site that does not exist. With `--live`: docs.widgetic.com does not answer a page they link to (the MCP server, `/mcp`, answers only a POST, so it is asked with its first message and must answer with its name) | The other checkouts; `--live` for the network |
| `check-doc-variables` | A page or a snippet uses `{{name}}` for a variable that `docs.json` does not define (Mintlify stops building the page), or puts one in the front matter, where it is not replaced | Nothing |
| `check-code-samples` | A TypeScript sample, or a TypeScript block on a page that imports `@widgetic/api-sdk-ts`, does not compile against the SDK | The compiler and the SDK, installed in `node_modules/.cache/code-samples-check` the first time, and again whenever the registry's `latest` has moved (the check asks which version it is; with no network it uses the one installed and says so) |

The docs repository has no CI yet. Run `npm run check` locally, and `npm run check -- --live` after a release and on a schedule: a release does not touch this repository, so only the live run notices it.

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

**What the snapshot follows.** `openapi/widgetic-api-public.json` is the description of the gateway release that comes **next**, synced from the gateway's working tree (export it as above, from the working tree and not from `origin/main`) so that the reference, the samples and the pages are ready when it ships. The docs go out after that release, never before: until then `check-openapi-drift` and the test that holds `openapi/sdk-signatures.json` to the SDKs (in `npm test`) fail against the released export, because it does not have what the snapshot has, and `check-code-samples` against npm expects the unreleased calls to be missing (`notPublishedYet`, below). When the release is out, run the block above again with the released `origin/main`: all of it has to pass, and the entries that say "not published yet" or "not in a CLI release yet" are the ones the checks then ask you to remove.

Two things about the code samples:

- The SDK built from the gateway can be ahead of the package on npm. A sample for a call that only the build has fails against the package until the next release, and so does a snippet on a page that reads a field only the build has. `scripts/code-samples.config.json` lists the operation, or the page (by the path of its file), under `notPublishedYet`, with the reason, and `check-code-samples` expects it to fail (and fails when it does not: the entry is out of date). Check it against the package built from the gateway too: `npm run check-code-samples -- --package <the .tgz>`, which has to pass all of it.
- A block that must not be compiled (a fragment, or code in another language that looks like TypeScript) is marked with `{/* check-code-samples: skip */}` on the line above its fence.

## Writing pages

- **Examples run as they are.** Declare the values an example stands in for, import what it uses, and read an answer from `data`, as the SDK returns it. Write request fields in camelCase (`externalId`, `expiresInSeconds`): the answers and the libraries do, and the snake_case spellings are only read for compatibility.
- **Say which key.** Use "organisation key" and "partner key" as [API keys](docs/api-keys.mdx) does, and link to it instead of explaining the difference again. The key table of that page is generated from the specification.
- **Numbers that the code owns are not typed.** A package release is a variable (`{{cliVersion}}`, see "A number that a release changes"). A retry count, a timeout, a count of tools or commands is one as well, or comes from a snippet, or is listed in `scripts/cli-docs.config.json` with the phrase that states it, so a change in the code fails a check instead of leaving a wrong sentence.
- **Tables:** a code name in a table cell stays in one piece, and the first column keeps its name on one line (`style.css`). Put the name in code, in the first column.
- **A heading is an address.** Other pages and other repositories link to `#its-heading`. After a rename, `npm run validate-links` lists the pages to fix and `npm run check-doc-urls` the other repositories.
- A new page goes in a group of `docs.json`; `npm run check-navigation` fails on a page that no group lists, unless `scripts/navigation-coverage.config.json` hides it on purpose, with the reason.
- **The changelog is part of the change.** A page that is added, removed or corrected, and a release that changes what a page says, get a line in `docs/reference/changelog.mdx` (`/docs/reference/changelog`), in the same commit, at the top of the current month, newest first. The line starts with a bold lead-in, the thing that changed and its version when it has one (`**CLI 0.1.17:**`), then says what a developer notices: what was removed, changed or added, the names they will see (the route, field, header, tool or command, the error code, the limit), what they have to do, if anything, and a link to the page that explains it. A correction to the docs alone says "documentation only; the API did not change". Leave out what a developer cannot use. The version of the tool contract in the first paragraph of the page moves with each contract. No check can tell that a line is missing: look at the diff before you push.

## Navigation

`docs.json` has three tabs, **Guides**, **API reference** and **Resources**.

- The Guides groups are written by hand (Get started, Build, SDKs, CLI, MCP, Webhooks and events, Partners).
- The API reference is **curated**: every operation is listed in a group as `"METHOD /path"`, under a tab-level `openapi` of `{ "source": "openapi/widgetic-api-public.json", "slug": "operationId" }`. Mintlify only makes pages for the operations the navigation lists, so a new endpoint never appears by itself: `check-navigation` fails until you list it.
- The URL of an endpoint page is `/api-reference/<tag>/<operationId in kebab-case>`. It depends on the tag and the `operationId`, not on the group, so an operation can move between groups without breaking a link. Renaming an `operationId` changes its URL: add a redirect.
- The webhook events are in the same tab, under **Webhook events**, from `openapi/widgetic-webhooks.json`.

### The command reference

The CLI generates a page for each group of commands, and `npm run sync-cli-docs` copies them to `docs/cli/commands/`. They are **not pages of the site**: `.mintignore` leaves the folder out, `docs.json` does not list them, and `/docs/cli/commands` with everything under it redirects to [Find a command](docs/cli/find-a-command.mdx). The reader finds a command where the endpoint is, in the CLI tab of its page in the API reference, and `find-a-command.mdx` says how a command maps to an endpoint (the last two parts of the address of an endpoint page are the group and the command, which `scripts/__tests__/endpointPages.test.js` checks on every command).

The files stay in the repository because the scripts read them: the CLI tab (`scripts/lib/codeSamples/cliCommands.js`), the check of the Quickstart prompt, and the numbers of the CLI in the variables of `docs.json`. The check that the CLI has no more groups than `find-a-command.mdx` lists is `check-cli-docs-drift`. To publish the pages again, take `docs/cli/commands/` out of `.mintignore` and list the pages in a group of `docs.json`.

## Design

The look is that of the **Site - Dashboard** Figma file (`GCC2aXrh3PEHlMWFaAOisR`) on Mintlify's `mint` theme: Inter, JetBrains Mono for code, the ten colours of the design system and its radii, in light and dark. Everything `docs.json` can set is set there (colours, fonts, code theme, navbar, contextual menu); `style.css` holds the rest and uses only the hooks Mintlify documents (`data-*` attributes, ids), never generated class names. A new colour is a design decision that goes into Figma first. The logo and the favicon are the ones of the marketing site, copied and not redrawn: when widgetic.com changes its logo, run `npm run sync-brand-assets` and commit `brand/` (`check-brand-assets` fails until you do).

## Deployment and the address

Mintlify deploys `main`: every push to it builds the site and replaces what is live, and Mintlify reports the build as the check run `Mintlify Deployment` on the commit. About a minute after a push, this prints `Mintlify Deployment completed success` for the last commit of the push (the other commits of the same push read `skipped`):

```bash
gh api repos/widgetic/docs/commits/<sha>/check-runs --jq '.check_runs[] | .name + " " + .status + " " + .conclusion'
```

The address of the site is `docs.widgetic.com`: the custom domain of the Mintlify project (Mintlify dashboard, Settings, Custom domain), with a CNAME at Cloudflare. Mintlify keeps answering on its default address (`widgetic.mintlify.app`), but nothing links to it: link to `docs.widgetic.com` only (`check-doc-urls` fails on the other). The domain of the project is also what the canonical links, `/llms.txt` and `/.well-known/mcp.json` are built from. This prints `rel="canonical" href="https://docs.widgetic.com/docs/introduction"` when the project holds the right one, and another domain when it does not:

```bash
curl -s https://docs.widgetic.com/docs/introduction | grep -o 'rel="canonical" href="[^"]*"'
```

`/.well-known/mcp.json` is cached for a day (`cache-control: public, max-age=86400`), so after a change of the domain it can keep showing the old address until the copy expires. This asks for a fresh copy (the query string makes it a new address), and its `url` is `https://docs.widgetic.com/mcp` when the project holds the right domain:

```bash
curl -s "https://docs.widgetic.com/.well-known/mcp.json?fresh=$(date +%s)"
```

The JSON files of `openapi/` are served from their path in the repository on the published site (`/openapi/widgetic-api-public.json`). The preview of `npm run dev` does not serve them (it answers 404 there), so no page links to that address: the API reference, the SDK overview and the changelog link the description of the API at its address on GitHub, `https://raw.githubusercontent.com/widgetic/docs/main/openapi/widgetic-api-public.json`, which opens from the preview and from the published site alike. It shows the file on `main`, so it is the description of the last push; a test (`scripts/__tests__/openApiLink.test.js`) holds every link to it to that address. This prints `200 application/json` and the size of the file (about a megabyte) for the copy the published site serves:

```bash
curl -s -o /dev/null -w '%{http_code} %{content_type} %{size_download} bytes\n' https://docs.widgetic.com/openapi/widgetic-api-public.json
```

The numbers of a release are variables (see "A number that a release changes"), and the published page has to show the value, not the name. Mintlify reads the variables of `docs.json` when it builds, so look at the first deploy that carries them, and at every deploy that changes `docs.json`. This prints `0`, and prints more when a `{{name}}` reached a page without its value (the page does not use the braces for anything else; the one that does, Scripts and CI, has the GitHub Actions expression `${{ secrets.WIDGETIC_API_KEY }}`):

```bash
curl -s https://docs.widgetic.com/docs/cli/getting-started | grep -c '{{'
```

Redirects for pages that moved are in `docs.json`.

`.mintignore` keeps `scripts/`, the snapshots and the copy of the command reference (`docs/cli/commands/`) out of the site (Mintlify already ignores `README.md`, `LICENSE.md`, `node_modules` and the dot folders such as `.cursor`). Without it Mintlify adds every `.js` file of the project to every page, so each visitor's browser would download the maintenance scripts, and it would publish the 17 generated command pages. After a deploy, this prints `0` (read a page, not the root: the root answers with a redirect that has no body):

```bash
curl -s https://docs.widgetic.com/docs/introduction | grep -c '_mintlify/custom/.*scripts/'
```

And this prints an address that ends in `/docs/cli/find-a-command` (a page of the command reference opens nothing: its address redirects):

```bash
curl -s -o /dev/null -w '%{redirect_url}\n' https://docs.widgetic.com/docs/cli/commands/api-widgets
```
