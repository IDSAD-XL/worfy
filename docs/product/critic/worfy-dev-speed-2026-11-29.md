# Critic: worfy-dev-speed — 2026-11-29

Plan: `.scratch/worfy-dev-speed/spec.md`
Verdict: Split — the speed-up comes from Ticket 02's cut of macOS e2e on a PR, which does not need the Linux job of Ticket 01. The 15 min target also needs a change to `windows-e2e`, and the spec leaves that job out of scope.

## Objections

### 1. Once macOS leaves the critical path, `windows-e2e` becomes it at 17–21 min, and the spec keeps that job "as is", so the ≤ 15 min median cannot be reached

Fact: In run 46219291449 (PR #2398, 2026-11-29), `windows-e2e (3/4)` ran from 03:13:19Z to 03:33:01Z (19.7 min, no queue) and `windows-e2e (4/4)` took 8.4 min. The critic took the 19 latest successful PR runs of `ci.yml` (GitHub API, `actions/runs/<id>/jobs`) that ran `macos-e2e` and have every `windows-e2e` shard. In 15 of them the last `windows-e2e` shard ended 16–22 min after the run started. `scripts/ci-scope.mjs:219-222` says "windows-e2e with Playwright's --shard" and sets `E2E_SHARDS = { 'macos-e2e': 3, 'windows-e2e': 4 }`. `spec.md:187` says "Windows e2e and `windows / full-suite` on every PR stay as they are". Ticket 02, item 5, runs `windows-e2e` "on the same spec files" as `linux-e2e`. `spec.md:30` gives only the median shard time, "8,6–12,2 min".

Judgement: `windows-e2e` is in `ci-ok` and runs the full spec set on every PR that changes the app. Its shards are split by file count, not by time. So after Ticket 02 the run still waits about 20 min on Windows, and Ticket 09 will report the 15 min target as missed. worfy-throughput 59 already named this case for a follow-up ticket. The epic needs one more item: split `windows-e2e` by measured time with `scripts/e2e-shard.mjs`, and add shards if needed. Without it, Tickets 01 and 02 do not reach the main goal.

Owner decision:

### 2. `linux-e2e` repeats the full e2e set that `windows-e2e` already runs in `ci-ok` without a queue, on a platform the app does not ship for

Fact: `.github/workflows/ci.yml:64-65`: "windows-e2e: pnpm test:e2e on Windows in 4 shards, whenever macos-e2e runs, on the same spec files. It blocks ci-ok". `spec.md:29-30` says the Windows queue is ≈ 0. `electron-builder.yml` has targets only under `mac:` (`:92`) and `win:` (`:108`); there is no `linux:`. `.scratch/worfy-throughput/issues/59-e2e-на-macos-runner-в-два-worker-а.md:57`: "Windows runners share the limit of 20 jobs with Linux".

Judgement: Ticket 02, item 3, cuts `macos-e2e` on a PR down to a smoke set plus the specs of macOS paths. That cut is what takes macOS off the critical path. Cross-platform coverage of the remaining specs on a PR already comes from `windows-e2e`. Ticket 01 adds a third run of the same set: a new job, an xvfb setup, a `platform-only.json` table, and a wait of at least 20 runs before Ticket 02. Its four shards draw on the same 20-job pool that Windows uses. That costs one ticket at `Risk: high`, a soak period of several days, and new xvfb-only flaky tests, all for a platform that no user runs.

Owner decision:

### 3. The open PR #2398 (worfy-harness-guarantees 05) edits `implementer.md` and `land` too, but the spec makes only Ticket 06 wait for it

Fact: `gh pr view 2398` (state OPEN, "worfy-harness-guarantees/05: guard: merge only through land") changes `harness/agents/implementer.md`, `harness/bin/land`, `harness/hooks/guard.mjs` and `docs/features/skills-agents-and-hooks.md`. `spec.md:235-236` names only "06 ещё делит `guard.mjs` с worfy-harness-guarantees 05". Ticket 03 edits `implementer.md` (steps 5–6, `:131-142`) and Ticket 05 edits `land` (`:95-117`, `docsEntry` `:1086`). Both are unblocked: 03 is in Wave 1, and 05 has `Blocked by: —`.

Judgement: Started before #2398 merges, Tickets 03 and 05 work on the same two files in parallel with it. Their `file:line` trail shifts, and each needs a rebase, possibly with one more review round. The cost is small if Wave 1 starts after #2398 is merged. The spec should say that for 03 and 05 as it does for 06.

Owner decision:

## Alternative

Split Ticket 02 in two:
- **02a: macOS on a PR runs only the smoke set and the specs of macOS paths; `windows-e2e` is split by measured time.** On a PR, `macos-e2e` gets the smoke shard and the specs of macOS paths; the push to `main` keeps the full set. `windows-e2e` moves from Playwright `--shard` to `scripts/e2e-shard.mjs` over `test/e2e/timings.json`, with as many shards as keep the longest one at 10 min or less. ADR-0083 gets an Amendment. 02a has `Blocked by: —` and goes into Wave 1, after #2398.
- **Ticket 01 and the `ci-ok` half of 02 are dropped**, or kept as a later ticket. That ticket would start only if Ticket 09 shows `windows-e2e` cannot be brought under 15 min.

This plan reaches the target one wave sooner, with no soak period and no xvfb risk. The spec's plan wins only if a Linux e2e run catches regressions that Windows misses. The spec names no such case.

## What the critic cannot know

- The 15-of-19 count comes from one sample of the latest successful PR runs. It is not a median over the month, and the retrospective scripts that gave the spec's numbers are outside the repository.
- Whether reshuffling `windows-e2e` by time, with more shards, gets the longest Windows shard under about 12 min. Neither the plan nor the critic measured it. Windows job start-up (checkout, install, the Electron cache) also sets a floor.
- There is no product analytics. How often macOS-only regressions would reach `main` after the cut is not known, under either plan.
