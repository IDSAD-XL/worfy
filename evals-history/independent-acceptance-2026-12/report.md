# Independent acceptance before the implementation: experiment, December 2026

worfy-adaptive-rules ticket 19 (RFC #3137, item D4). The question: does a tester who sees only the
requirement and the base snapshot catch the defect the Reviewer caught, and at what price?

**Answer: no.** None of the five tests caught the known defect. One separate D4 ticket — **no**, for
no risk class.

## How it ran

- **Cases**: five rejected PRs of the ticket-01 sample whose defect is a behaviour a test can show:
  #1746 (`harness/bin/ticket:691`), #2418 (`harness/bin/land:640`), #2626
  (`src/shared/flight-recorder/ticket-path.ts:329`), #2815 (`src/main/projects/accounts.ts:78`), #2841
  (`src/renderer/session/store.ts:629`). No case was replaced.
- **Step A** (model): the stand of ticket 01, `pnpm eval:review -- --variant accept=origin/main --pr …
  --brief <step A brief> --snapshot base --max-cost-usd 30 --max-run-usd 5 --seed 19`. One `claude -p`
  per PR in a worktree of the PR's base commit, given only the ticket text and asked for one test that is
  green on a correct implementation and red on one that misses the requirement. The brief forbade every
  commit other than the base, GitHub and the network. The brief and the raw answers stay outside the
  repository.
- **Step B** (no model): each test copied into a worktree of the rejected head (where the defect was)
  and of the merged version, `pnpm install --frozen-lockfile`, the test run once on each.

The `--dry-run` of step A printed 5 runs, limit 30 USD, 5 USD per run, ceiling 300 USD, every snapshot
at the PR's base; exit 0.

## Results

| PR | Test written | Rejected head | Merged | Verdict | Why |
|---|---|---|---|---|---|
| #2841 | `test/unit/sequence-live-steps.test.tsx` | exit 0 | exit 0 | missed | tests the live steps; the defect (Codex sends no end of a Subagent while the Sequence holds its list) is not exercised |
| #2626 | `test/unit/flight-recorder-ticket-path-row.test.tsx` | exit 0 | exit 0 | missed | the tickets of the test have the usual order of events; the defect is the order of Stages in a resumed run |
| #2815 | `test/contract/project-account-setting.test.ts` | exit 1 | exit 1 | test wrong | writes the new field through the general settings writer, which by design does not write it; the defect (no production caller of the machine-account add) is not touched |
| #2418 | `harness/bin/tests/land-main-stage.test.sh` | exit 1 | exit 1 | test wrong | its fake job times are old, so the 30-minute limit fires instead of the waiting message; the defect (a stage of only skipped jobs counts as passed) is not tested |
| #1746 | `harness/bin/tests/ticket-multi-repo.test.sh` | exit 0 | exit 0 | missed | the defect (the PR line lost when the set of `Repo:` lines narrows) is not tested |

Caught: 0 of 5. Every step-A test was red at the base (nothing implemented yet), as expected.

The step-B command of each case is the one its step-A answer gave, run once on each version:
`node scripts/vitest-electron.mjs <test>` for #2841, #2626 and #2815; `GIT_CONFIG_COUNT=0 bash
harness/bin/tests/land-main-stage.test.sh` for #2418; `bash harness/bin/tests/ticket-multi-repo.test.sh` for
#1746. `pnpm install --frozen-lockfile` exited 0 in all ten worktrees.

**A possible leak.** The #2841 test calls `holdSubagentSteps` of `store.ts`, a name of the merged code that
the ticket at the base never names; its answer says the ticket "does not name how the store learns that a
Sequence is open". The run keeps no transcript (`--no-session-persistence`), so whether the name came from
a commit the brief forbade or by chance is not known. The test missed the defect either way.

## Price

| | Step A, 5 runs | Per run |
|---|---|---|
| Cost at API list prices | 5.21 USD | 0.79–1.32 USD |
| Tokens (total) | 4 541 240 | 585 456–1 383 265 |
| Time | 8 min | 57–141 s |

Per case (`results.json` of the stand): #2841 0.99 USD, #2626 1.27, #2815 0.79, #2418 1.32, #1746 0.84; sum
5.21 USD of the 30 USD limit.

One review round of the same five PRs, from the `control` variant of ticket 18 (one Reviewer with the
correctness lens at medium depth, on the reviewed head): 6.69 USD, 6 827 689 tokens, 19 min; it found the
known defect in 2 of the 5 (#2626 and #2841). The human-era review had rejected all five.

| | Step A (independent test) | One review round |
|---|---|---|
| Cost | 5.21 USD | 6.69 USD |
| Known defects found | 0 of 5 | 2 of 5 |

## Why it missed

The known defects are edge cases of the implementation: an event a second vendor never sends, a resumed
run, a narrowed set, a stage made only of skipped jobs, a function never called from production. A test
written from the requirement checks the requirement's main path, and the implementations met the main
path. Two of five tests failed on the merged code as well: without the implementation the tester guesses
the setup (which writer stores the field, how old the fake jobs may be), and a wrong guess makes the test
red for its own reason.

## Conclusion

- A separate D4 ticket: **no**, for no risk class. On this sample the independent test costs about as
  much as a review run (5.21 against 6.69 USD for the five) and finds none of the known defects; one
  review run finds two.
- What D4 aimed at is covered better where the implementation is visible. The early review of the
  implementer (`harness/skills/ship-ticket/implementer-early-review.md`) reads the plan and the first
  diff, and the Verifier checks the implementer's report against the code; both see the edge cases these
  defects lived in.
- Limits: five cases, one run each; the cases were chosen as behaviour a test can show, which favours
  D4; one test may have seen implementation names.
