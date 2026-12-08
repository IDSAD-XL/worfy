# Critic: worfy-accounts — 2026-12-08

Plan: `docs/product/project-accounts/drafts/worfy-accounts.md`
Verdict: Reorder — the eleven tickets cover the right work, but their `Blocked by:` lines miss most real dependencies, so the waves `worfy:to-tickets` computes from them differ from the intended order and let sessions move into account folders before the readers can see them.

## Objections

### 1. The `Blocked by:` lines miss most dependencies; the computed waves will not match the intended order

Fact: In the draft's ticket list (`drafts/worfy-accounts.md:346-365`) only 2, 7, 8, 10 and 11 have a `Blocked by:` line: 7 is "Blocked by: 1, 3, 5" and 10 is "Blocked by: 4". Tickets 4, 5, 6 and 9 have none, although 4 stores "id аккаунта" from ticket 3's model, and 5 compares the Session's account "с аккаунтом Project-а" (`:247`), the field ticket 4 adds. Ticket 10's chip shows the Session's account from ticket 5, and its "Needs you" item is the one ticket 7 creates (`:251-253`). Ticket 7 does not name 2, although the orchestrator note `для-orchestrator-а-claude-config-dir.md:4-5` says the readers "должны знать каждую папку Claude Code раньше, чем первая Session уйдёт в папку аккаунта". `worfy:to-tickets` (`skills/to-tickets/SKILL.md:62`) builds the Waves table from `Blocked by:` alone, and the draft's own table says it will be built that way (`:369`).

Judgement: Built from these lines, wave 1 would be 1, 2, 3, 4, 5, 6 and 9, and wave 2 would be 7 and 10. Tickets 4, 5, 6 and 9 would then start before the Vendor account model exists. Ticket 5 would run alongside 4 even though it needs 4's field. Ticket 7 could ship while ticket 2 is still open, and that reproduces the data loss the draft describes: Orchestrator `forgetSession`, and Masking tables deleted. The fix is cheap: 4, 6 and 9 get `Blocked by: 3`; 5 gets `Blocked by: 3, 4`; 7 gets `Blocked by: 1, 2, 3, 5`; 10 gets `Blocked by: 5, 7` (or its Needs you part moves into 7).

Owner decision: accepted — «все да» (2026-12-08)

### 2. Ticket 2 depends on a bug ticket that does not exist yet, through a line no tool enforces

Fact: Ticket 2 says "Blocked by: Ticket бага с `CLAUDE_CONFIG_DIR` в shell, если он ещё не влит" (`drafts/worfy-accounts.md:348-349`). No ticket under `.scratch/` on `origin/main` 3efd012f3 covers that bug, and no PR mentions it. `bin/TICKETS.md` ("Blocked by") parses the line into numbers only when every item starts with digits, and counts only blockers "in the same epic". The note says the Epic "просто добавит папки в список" only "если этот Ticket сделает читателей «по списку папок», а не «по одной папке из env»" (`для-orchestrator-а-claude-config-dir.md:40-43`). `claudeHome(` is called at 105 places in 60 files under `src/main` on `origin/main`.

Judgement: The cost of ticket 2 depends on a choice made in a ticket nobody has written yet. If the bug ticket rewires the 60 files to "one folder from env", ticket 2 rewrites the same files a second time. Because the line is unparsed and points to another epic, `epic-status` will show ticket 2 as free to start the day the Epic is cut. Write the bug ticket now, scoped as "one module returning the list of folders", before the Epic is cut. Then hold ticket 2 with `Status: blocked` and a `Blocked reason:` naming that ticket's number.

Owner decision: accepted — «все да» (2026-12-08)

### 3. Ticket 3 puts the model under the whole Settings UI, and four tickets wait for all of it

Fact: Ticket 3 is "модель, хранение, отпечаток входа, Settings → Vendors (список, Rename, Remove), Terminal входа, метка первого аккаунта, «Copy settings», `mcp_oauth_credentials_store = "file"` в новой папке Codex, `CONTEXT.md`. Add account скрыт до Ticket-а 7" (`drafts/worfy-accounts.md:350-352`). Tickets 4, 5, 6 and 9 need only the account id and the folder from it (`:229-236`, `:268-272`). Ticket 10 of the map says "модель аккаунтов, Settings, чтение всех папок и Limits по аккаунту начинаются сразу" (`issues/10-что-должен-доказать-spike.md:29-30`).

Judgement: The model and its storage are on the critical path of four tickets. The login Terminal, Copy settings, the Codex config line and the Settings list are needed only when Add account becomes visible in ticket 7. Holding them all in one ticket delays wave 2 by the size of the UI work. Cut ticket 3 in two. Part 3a is the model, storage, login fingerprint and the `CONTEXT.md` entry; it blocks 4, 5, 6 and 9. Part 3b is Settings → Vendors, the login Terminal, Copy settings and the Codex `mcp_oauth_credentials_store` line; it is blocked by 3a and itself blocks 7.

Owner decision: accepted — «все да» (2026-12-08)

## Alternative

Keep the eleven tickets and the scope, but cut it as a strict chain on the critical path. Before the Epic: the shell `CLAUDE_CONFIG_DIR` bug ticket, scoped as a folder-list module. Wave 1: 1 (spike), 2 (blocked on that bug ticket), 3a (model). Wave 2: 3b, 4, 6, 9. Wave 3: 5. Wave 4: 7, Blocked by 1, 2, 3b, 5. Wave 5: 8 and 10. Wave 6: 11. This has one more wave than the draft's own line. But each wave follows from `Blocked by:` lines a tool can read, and the readers are guaranteed to be done before any Session runs in an account folder. The draft's order is shorter only because it relies on the orchestrator keeping dependencies in mind that no line records.

## What the critic cannot know

- How many worfy users hold more than one Claude or Codex account: there is no product analytics.
- What the "This session belongs to another account" dialog does in Agent SDK mode: the CLI is a native binary, and only the spike (ticket 1) answers that.
- Whether the shell `CLAUDE_CONFIG_DIR` bug ticket is already being drafted outside the repository: the search covered `.scratch/` on `origin/main` and GitHub PRs only.
