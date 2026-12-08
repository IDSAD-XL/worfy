# Critic: worfy-mcp-accounts — 2026-12-08

Plan: `docs/product/project-accounts/drafts/worfy-mcp-accounts.md`
Verdict: Split — the connector catalogue (draft Ticket 3) needs nothing from Vendor accounts, yet the whole Epic waits for all of `worfy-accounts`; cut it out so it can start once `worfy-integrations` is accepted.

## Objections

### 1. The catalogue waits for the entire `worfy-accounts` Epic without depending on any of it

Fact: `drafts/worfy-mcp-accounts.md:6` — «Идёт после Epic-а worfy-accounts (нужно понятие Vendor account)»; line 186, Ticket 3 «Каталог: проверка лицензии …, скрипт импорта, файл данных, поиск в Add integration» has no `Blocked by:`, and line 198 puts it in Wave 1; `drafts/worfy-accounts.md:346` makes that Epic's first Ticket a spike that `Waits: owner` on macOS and Windows, with 10 more Tickets after it.

Judgement: The owner asked for the marketplace in Add integration on its own terms ("интеграция claude marketplace что бы добавлять коннекторы можно было прямо из worfy"), and the draft's own Ticket list shows the catalogue touches only `src/shared/integrations/catalogue.ts` and the Add integration dialog, not Vendor accounts. Bundling it with the account-bound settings delays it by a whole Epic plus an owner-gated spike, for no technical reason. The Q27 decision ("MCP part after `worfy-accounts`") was made for the account-bound part; this asks the owner to confirm the catalogue may leave it.

Owner decision: accepted — «все да» (2026-12-08)

### 2. The account-switch dialog relies on a record of "servers the Project's Sessions used" that worfy does not keep

Fact: `src/main/vendors/claude/mcp-inventory.ts:14` — the MCP inventory answer "is kept in memory until the next run, never written to disk"; line 99 keeps "The last answer of each Project", i.e. every server Claude Code knows in that folder, not the ones a Session used; `drafts/worfy-mcp-accounts.md:139` has the dialog list «серверы старой папки, которыми пользовались Session-ы Project-а (по MCP inventory старого аккаунта)».

Judgement: After a worfy restart, or when no Claude Session has run in the Project since launch, the dialog has nothing to list. Even when it has an answer, the answer cannot tell "used" from "configured". Ticket 2 must therefore either run a fresh inventory in the old account's folder when the dialog opens (that is `worfy-accounts` Ticket 8, "MCP inventory under the Project's account", which Ticket 2's `Blocked by:` does not name), or add new per-Session storage of server names that no Ticket carries. Either way the Ticket is bigger than it reads. Also, `serviceOfServer` (`src/renderer/integrations/model.ts:106-109`) matches by substring and returns a service only when exactly one row matches. Once Ticket 3 adds about 107 rows, more server names will match several rows and fall through to Custom server.

Owner decision: accepted — «все да» (2026-12-08)

### 3. `claude mcp add --web` is dropped for a version reason that does not hold

Fact: `drafts/worfy-mcp-accounts.md:81-82` — «`claude mcp add --web` не используется: он требует Claude Code 2.1.330 и новее, а worfy держит Agent SDK на 0.3.332»; `project-accounts/brief.md:21` — «worfy собран на Agent SDK 0.3.332 (Claude Code 2.1.332)»; `research-каталоги-коннекторов.md:49-50` quotes the docs: v2.1.330 for Pro/Max, v2.1.332 for Team/Enterprise.

Judgement: The version worfy already ships meets both minimums. So the advisor's decision 8 narrows the owner's Q28 answer ("install link или `claude mcp add --web` под аккаунтом Project-а") on a false premise. `--web` runs under the Project's account folder, so it could avoid the risk the draft itself names, where the connector lands in whichever claude.ai account the browser has signed in. Ticket 4 should either weigh `--web` on its merits or state the real reason for leaving it out.

Owner decision: accepted — «все да» (2026-12-08)

## Alternative

Two Epics instead of one. (a) `worfy-connector-catalogue`, which starts once the owner accepts `worfy-integrations` (its Ticket 11). It holds the import script and data file for `claude-plugins-official`, search in Add integration, and how Add signs in from a row that has no `auth` field (`CatalogueEntry.auth` in `src/shared/integrations/catalogue.ts:21` is required; the plugin rows give only an address and a transport). The license check is short: GitHub reports `anthropics/claude-plugins-official` as Apache-2.0 (https://github.com/anthropics/claude-plugins-official/blob/main/LICENSE). (b) `worfy-mcp-accounts` after `worfy-accounts`, with draft Tickets 1, 2 (sized per objection 2), 4 and 5. The draft's single Epic is better only if the owner wants one acceptance pass and one feature document for all MCP work.

## What the critic cannot know

- How many users have servers configured in Claude Code that they would want to carry across an account switch. There is no product analytics.
- Whether the native CLI that Agent SDK 0.3.332 bundles exposes the `mcp add --web` subcommand when worfy runs it outside a terminal. Only the documented version minimum was checked.
- Whether Apache-2.0 on the repository covers the plugin entries' descriptions, which their vendors wrote. The license was read from the GitHub API, not from a legal review.
