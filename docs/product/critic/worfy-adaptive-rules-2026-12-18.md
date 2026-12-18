# Critic: worfy-adaptive-rules — 2026-12-18

Plan: `.scratch/worfy-adaptive-rules/spec.md`
Verdict: Reorder — the tickets are the right ones, but the Reviewer split (C1, Tickets 02 and 03) reaches main before the experiment that may reject it (Ticket 18), and two tickets rely on things their blockers do not deliver.

## Objections

### 1. The C1 split (Tickets 02, 03) merges before Ticket 18 tests it, so a "stop" for C1 has nothing left to stop

Fact: `spec.md:72-75` (owner decision 3) makes "Reviewer по специализации (C1)" one of the experiment variants with the rule "вариант теряет больше одной известной ошибки … — отклоняется"; `issues/18-…:5` says `Blocked by: 01, 02, 03` and `:22` defines the variant as "`c1` — main после Ticket-ов 02 и 03"; `spec.md:195-196` holds back only "правки, которые могут ослабить review (04, 06)"; Ticket 07 (`issues/07-…:5`, `Blocked by: 02, 05`, Wave 3) edits `reviewer-lens-implementer-report.md`, the file Ticket 02 creates.

Judgement: By the time Ticket 18 can print `stop: c1`, Tickets 02 and 03 are merged and Ticket 07 is building on the lens files in the same Wave, so the owner's stop rule turns into a revert of three PRs instead of a decision not to merge. The stand already takes any git ref (`--variant <name>=<git ref>`, `issues/01-…`, item 1), and the `a4` variant is already run from an unmerged experiment branch, so `c1` can be run the same way and 02, 03 (and through them 07, 04, 08) can wait for the result.

Owner decision:
Orchestrator 2026-12-18 (owner's overnight autonomy): accepted — 02 and 03 are reviewed but merge only after Ticket 18 prints no `stop: c1`; `c1` runs from the head of PR 03 (stacked on 02), and `stop: c1` closes both PRs unmerged and re-cuts 07, 04 and 08.

### 2. Ticket 15 sets `WORFY_STATUS_BY_APP=1` for every Session the app starts, but the app builds the block only for the Orchestrator

Fact: `spec.md:103-104` says "Приложение ставит её только там, где само строит блок"; `issues/15-…:30-31` says "`guardVariables` добавляет `WORFY_STATUS_BY_APP=1` каждой Session-и, которую запускает приложение", and its test (`:44-45`) asks for it in both `guardVariables(false)` and `guardVariables(true)`; `guardVariables` goes into `sessionEnv` (`src/main/vendors/claude/options.ts:921-925`), the environment of every `sessionOptions` launch (`src/main/vendors/claude/query.ts:476`), including plain Session Nodes and scheduled runs (`src/main/agent/app-node-sessions.ts`); the block is parsed only in the Orchestrator hub (`src/main/agent/orchestrator.ts:918-919`, `src/main/agent/orchestrator-transcript.ts:49`); `harness/hooks/inject-rules.mjs:27-29` hands the `orchestrator` part to "any other Session" without `WORFY_SESSION_KIND`.

Judgement: After Tickets 15–17, a plain Session or a scheduled run started by worfy still gets the orchestrator rules but is told not to write the block, and no part of the app builds one for it: the owner loses the block in those chats with nothing in its place. The variable has to go only on the Orchestrator's launch (or Ticket 14 has to cover Session Nodes too), and the test of Ticket 15 should check that a plain Session does not get it.

Owner decision:
Orchestrator 2026-12-18 (owner's overnight autonomy): accepted — Ticket 15 sets `WORFY_STATUS_BY_APP=1` only on the Orchestrator's launch (`launch.orchestrator`), not in `guardVariables`, and its test checks that a plain Session Node and a scheduled run do not get it.

### 3. Ticket 19 counts on the stand of Ticket 01 for runs the stand cannot make

Fact: `issues/19-…:23` (step A) runs "Отдельный агент в worktree базового снимка (база PR)" that writes a test, and `:28` says "Снимки и предел бюджета — стендом Ticket-а 01"; the stand of Ticket 01 makes a snapshot only "на SHA проверенной головы из `--labels` (поле `head`)" (`issues/01-…:71`), and each run's brief "запускает одного `worfy:reviewer` с линзой «корректность»" (`:74-75`), with no option for another brief or a base snapshot.

Judgement: As written, Ticket 19 either needs features of the stand that Ticket 01 does not include, or runs by hand, and then the `--max-cost-usd` cap and `--dry-run` it relies on for its unapproved 30 USD budget do not apply. Either Ticket 01 adds a `--brief <file>` option and a `base` snapshot (a small addition, and its contract tests should cover the cap on that path), or Ticket 19 states its own cap mechanism.

Owner decision:
Orchestrator 2026-12-18 (owner's overnight autonomy): accepted — Ticket 01 gains `--brief <file>` and `--snapshot base` with contract tests of `--max-cost-usd` and `--dry-run` on that path; Ticket 19 runs step A through the stand, its 30 USD budget approved under the owner's overnight permission for paid tests.

## Alternative

Keep all 19 tickets and the Waves, with three changes. First, run `c1` like `a4`, from an experiment branch made of the heads of the PRs of 02 and 03; 02 and 03 merge only after Ticket 18 has no `stop: c1`, and 07, 04 and 08 keep their place behind them. This costs the time of one experiment run on the review tickets; the B1, B2 and B3 tickets and Tickets 05, 09 do not depend on it. Second, Ticket 15 sets the variable only on the Orchestrator's launch. Third, Ticket 01 gains a brief option and a base snapshot for Ticket 19. The plan as written is faster only if C1 is assumed to pass, and the owner made C1 a variant that can fail.

## What the critic cannot know

- The labelled sample of 40 PRs and its 60 known defects live outside the repository: whether "60" in Ticket 18 matches the sample, and whether the snapshots' `head` SHAs still exist on GitHub, was not checked.
- How often the owner reads the status block in plain Session Nodes and scheduled runs, compared to the Orchestrator Node, is not known: there is no product analytics.
- Whether `claude -p --plugin-dir <copy of harness/>` loads the copy as `worfy:reviewer` while the installed worfy plugin is also enabled was not tried. The pilot stand uses the same flag (`scripts/eval-pilot/lib.mjs:585`), but with the plugin at `/eval/plugin` inside a container (`scripts/eval-pilot/lib.mjs:26`).
