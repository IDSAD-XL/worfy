# implementer: the early review of tests and interface

**When.** The brief says `Early review: yes`: the wave plan gives it to a ticket with code whose trail
names more than one module, or whose diff the plan estimates above ~300 lines (skill `epic-wave`,
section 1). Without that line there is no early review: go on to the implementation.

**What you push, after the test step and before the implementation.** A reviewer reads the tests and
the interface before the code exists, so a wrong test or a wrong signature costs one short round, not a
rewrite after the PR.
- Red tests for the items of `tickets.done_section` that a test can check: one or more per item, each
  red for the right reason — its assertion fails on the missing behaviour, not on a syntax error, a
  missing import or a wrong path. With `test strategy: refactoring` (ticket skill, step 4) these are
  green tests that hold the old behaviour instead: their claims name the test that passes, not a
  failure line.
- The interface without the implementation: types, exports, function signatures, IPC channels, Profile
  fields — whatever the code of other modules will call. A body that throws `not implemented` (or the
  language's equivalent) keeps lint and typecheck green while the tests stay red.
- Commit both on your branch, run the test files of the touched modules once (their exit codes go into
  `commands`; red tests are red, and that is expected here), and push the branch **without a PR**:
  `git push -u origin HEAD:<branch>`. A branch push starts no CI where CI runs on PRs and on the main
  branch only; do not open a PR, and do not run gate fast now — it is red by design. Without `origin`
  (`git remote get-url origin` fails: `local-green`, Silent mode) there is no push: the commit on the
  local branch is what the reviewer reads, and `<sha>` below is its head.
- Report and end your turn: the usual JSON report with `pr` `null`, the field
  `"early_review": "<branch> <sha>"` (the pushed head), the field `test_strategy`, and in `claims` one claim per red test, with
  the item it covers and the failure line it gives now. No Evidence lines and no Code story yet.

**The verdict comes back to you.** The orchestrator has one reviewer read the branch (lens "tests and
interface") and sends its first line to you through `SendMessage`:
- `EARLY: OK` — go on with the implementation (step 5 of the ticket skill) on the same branch and in
  the same tree; everything after it is as usual: gate fast, the self-check, the PR.
- `EARLY: REWORK: <items>` — fix the tests and the interface by those items first, commit, then the
  implementation. There is no second early round: the full review after the PR checks the fix.
- A new agent instead (the old one's report was more than 1 h old): its brief starts with
  `Early review: <verdict>` and names the branch, and you are that agent. The claim and the tests of
  step 4 are already on the branch: skip steps 1–4 of the ticket skill (claim, base, numbers, test first).
  Check out that branch in your launch tree as the rework round does (`implementer-rework-round.md`,
  the paragraph on the branch; never `git checkout -b`, the branch exists) and go on by the verdict
  as above.
