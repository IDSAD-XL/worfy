# epic-wave, section 4: checks and gate before merge

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Checks before merge** (a `check` Stage in the Pipeline, section 0). Before a PR merges — in a set,
the old way or one after another — every Check of the Pipeline has its mark on the PR's head:
`check/<name>` `success` or `skipped`. The orchestrator sets the marks, on the head SHA
(`gh pr view <N> --json headRefOid`):

```bash
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/ticket" mark <epic> <NN> check/<name> skipped --sha "$sha"); echo "EXIT=$?"   # or pending, success, failure
```

- `skipped` — the project's rules (`rules.md`) say the PR does not need this check.
- `pending` — the PR needs it and the check is asked for. `success` or `failure` — its verdict. A
  check another session runs (worfy: `windows`, the session on the Windows PC) reports the commit it
  checked, the exit code of its gate full and the gate's verdict line: exit code 0 and the line
  `[gate] green (…)` on the PR's head — `success` (a gate of the release before prints the same line
  with a Russian word in place of `green`: the same verdict, for one release); red — `failure`: the PR is not merged and goes
  to a rework round (section 3, a fresh implementer) with that report; "could not verify", or a report on
  another commit — no new mark, and the PR waits.
- A check that answers on the main branch after the merge. The project's rules (`rules.md`) may say
  that a PR needs a Check another session runs, but not on its own head (worfy: `windows` for a PR of
  scope `pc`). Such a PR merges by the rest of its conditions, unless the main branch is red there
  (below). Its mark is `success` on the head once the PR's CI is green, and the wave report lists the
  PR as "checked after the wave", so that nobody reads the mark as a check of that head.
  - When to ask. After a wave that merged at least one such PR, ask that session for its check on the
    SHA of the last merge of the wave. A wave that merged no such PR asks for nothing. A PR merged
    outside a wave (skill `/worfy:ship-ticket`, step 9) is asked for right after its merge, on its
    merge commit, by the session that merged it. Ask the same way you ask for a check of a PR's head.
    A request that has no report yet is replaced by a newer one: one check on the newer SHA answers
    both.
  - Its report names the commit, the exit code and the verdict line, as for a PR's head. Green — the
    check is done.
  - Red — that session reruns the failed tests right away, on the same SHA and in the same worktree, to
    check for a flaky test: `"${CLAUDE_PLUGIN_ROOT}/bin/gate-failures" rerun --last` runs each failed
    test of the newest red gate run of that worktree alone and writes a rerun file next to the failure
    records of that run. It takes the e2e lock and the screen check itself when the profile sets
    `F workflow.e2e_lock`; nobody takes them by hand. The gate's verdict does not change: there is no
    rerun inside a gate run. `--dry-run` prints the tests and an estimate of the time without running
    them; `--file <path>` and `--limit N` narrow a long rerun, and a test left out stays unconfirmed,
    not flaky.
    - Exit 0 — every rerun test is green alone: a flaky test. The main branch is not red only when
      the rerun output has no line `step without tests, not rerun: <step>`. The rerun names a failed
      step without tests (lint, typecheck, a build) on such a line and runs nothing for it, so with
      such a line the main branch is red, as with exit 2. A rerun narrowed by `--file` prints no such
      line; the gate's own line `--- failure records: <file> (<n> tests, <m> steps without tests)`
      then decides: `<m>` above 0 is red.
    - Exit 2 — at least one test is red alone: the main branch is red there, and that session records
      it in the one place the project's rules name for it (worfy: an open GitHub issue with the label
      `pc-main-red`, its title the SHA, its body the report). That session also clears it.
    - Exit 3 — the rerun confirmed nothing green: a step without tests failed (lint, typecheck, a
      build), a test has no rerun command, or the rerun was refused. It counts as exit 2. A refusal
      over the worktree (HEAD is not that SHA, the worktree is not clean) is fixed first, and the
      rerun runs again.
  - After a red check the report also carries the rerun's exit code and the block that
    `"${CLAUDE_PLUGIN_ROOT}/bin/gate-failures" export --run <id>` prints. `<id>` is the id of the red
    run, `<tag>/<run>`, the first word of the rerun's first line; the export takes the rerun files of
    that run with it. A refused rerun prints only `gate-failures rerun: <reason>` on stderr; then
    `<id>` is the first word of the line `"${CLAUDE_PLUGIN_ROOT}/bin/gate-failures" list` prints for
    that run: the newest line with the first 12 characters of the checked SHA and no `imported`
    mark (the list is newest first). No such line —
    the gate saved no records (its report ends with `--- failure records: not saved, <why>`): no
    block, and the report says the records were not sent. It checks the text for personal data first: a finding is exit 2 and no block,
    and the report then says the records were not sent. Where the block goes is the project's rule
    (worfy: with the main branch red, into the issue `pc-main-red`; green on the rerun, a comment on
    the PR whose merge commit was checked; a message between the sessions when neither can be
    written). A long export comes in parts: one comment per part.
  - The session that asked for the check reads the records, not a retelling of them:
    `"${CLAUDE_PLUGIN_ROOT}/bin/gate-failures" import --gh <owner/repo> --issue <N>` (or `--pr <N>`;
    only the body and the comments whose author is the profile's `F github.account` count), or
    `import -` with the text of a message on stdin, then
    `"${CLAUDE_PLUGIN_ROOT}/bin/gate-failures" report --days 14`. The first three lines of the report
    go into the wave report (outside a wave, into the report of the session that merged the PR). A
    test flaky in two different runs (another SHA or another computer) within 14 days is a quarantine
    candidate of the report. A script of the project may turn the candidates of `report --json` into
    quarantine entries; it only prints them: the entry is written by a person or the orchestrator
    under the project's quarantine rules, never by a command.
  - The record is written so that the read below finds it: a record it does not find reads as green.
    Worfy: `gh label create pc-main-red --force --color B60205 --description "main is red on the PC gate full"`
    first, so the label exists, then `gh issue create --label pc-main-red`. An issue opened without
    the label is not found by the read below.
  - Before merging any PR that needs this check — in a wave or not — read that place (worfy:
    `gh issue list --label pc-main-red --state open`). While the main branch is red there, no PR that
    needs this check merges, and the wave report says so with the SHA. Other PRs merge as before.
    On the `land` path `land` reads it itself when the state file has `red_elsewhere` ("Merge with
    land" below): give it the place and the command that names the PRs which need this check, and
    the PR waits with a reason naming the issue.
  - The exception is the PR that fixes that red: a fix forward or a revert of the PR that broke it.
    Its description names the record (worfy: the issue, without a GitHub word that closes it on
    merge). It merges on its other conditions plus that session's check of the failing tests on its
    head.
  - Right after the fix merges, ask that session for its check on the fix's merge commit. A green
    check there, or on a later SHA of the main branch, ends the red, and that session clears the
    record.
  - How long a fix forward may take before the PR that broke it is reverted is the project's rule
    (worfy: 1 h from the record, then the orchestrator reverts it by hand). There is no automatic
    revert.
  - A check not asked for yet, or with no report yet, holds no merge.
- A check a CI runner may answer. The project's rules (`rules.md`) may name, for a Check, a scope
  command, a dispatch command (with `$ref` for the branch), the workflow of that dispatch, the job
  whose conclusion is the verdict and the step of that job that runs the tests. No such rules — skip
  this item. For each PR that needs the check (the rules say which), run the scope command on a
  fresh checkout of the main branch — never the PR's branch, so that a PR cannot change its own
  verdict — with the main branch and the PR's head: `git fetch -q origin <main branch> <branch>`,
  then `<scope command> origin/<main branch> "$sha"; echo "EXIT=$?"`.
  - `EXIT=0` — the run answers. Every dispatch is a paid run, and a session break, an earlier wave
    or a lookup that gave up may have left one on this head: look before dispatching.
    1. The mark `check/<name>` on `$sha`, read as the block below reads marks (commit statuses —
       `gh api "repos/{owner}/{repo}/commits/$sha/status" --jq '[.statuses[] | select(.context == "check/<name>") | .state]'`;
       the marks file — that of the PR's ticket).
    2. The runs on this head: `gh run list --workflow <workflow> --branch <branch> --event workflow_dispatch --limit 20 --json databaseId,url,headSha,createdAt,status,conclusion --jq "[.[] | select(.headSha == \"$sha\")]"`.
       `gh run list` shows no jobs, so read each candidate, newest first:
       `gh run view <id> --json jobs --jq '[.jobs[] | select(.name == "<job>") | .conclusion]'` —
       `["skipped"]` is a run of another mode on the same commit (it may end `success` all the
       same) and is not this check. `[]` on a run whose `status` (from the list) is not `completed`
       is a run just created, its jobs not listed yet: the check's run. `[]` on a `completed` run
       (a `startup_failure`) is not. Anything else, an empty conclusion of a running job included,
       is the check's run.
    The check's run exists — no dispatch: wait for that run and read it (below). No such run, but a
    `pending` mark — no dispatch either: an earlier dispatch is not listed; the check is not
    verified, the PR waits, and the report says so. Neither — dispatch once (the dispatch command
    with `$ref` = the PR's branch), mark `pending`, and write the dispatch time to the decision log.
    The dispatch command itself exits non-zero (a 422 for an input the branch's workflow does not
    have, a workflow the branch lacks) — no mark, no retry: the report names the reason, and the PR
    waits. After the dispatch, find its run the same way (2), created after the dispatch time. Not
    listed yet — look again a minute later, up to six times, and never dispatch again because the
    run is not listed; still none — the check is not verified, the PR waits, and the report says so.
    Wait for the run as for the batch CI run: its block of `step-4-push-run-and-batch-ci.md`
    (`gh run watch`) in the background. At its notification read the job:
    `gh run view "$id" --json jobs --jq '.jobs[] | select(.name == "<job>") | {conclusion, startedAt, completedAt, failed: [.steps[] | select(.conclusion == "failure") | .name]}'`.
  - The job `success` — mark `success --sha "$sha"`.
  - The job `failure` with the test step among `failed` — mark `failure`: a rework round with the
    failing tests (`gh run view "$id" --log-failed`).
  - The run hit the limit — the job `timed_out`, or `cancelled` after about as long as its
    `timeout-minutes` (from `startedAt` to `completedAt`): no mark and no new dispatch. The limit is
    wrong, not the code: the report names the run, its minutes and the limit, so that the limit is
    raised. The PR waits.
  - Any other end — another step failed (checkout, install, a refused input), a cancel by hand, no
    job of that name: no mark, no new dispatch; the report names the run and the step.
  - A new head needs a new dispatch; a mark on the old head does not move.
  - A `pending` mark that no run will settle — the check's run ended with no mark (another step
    failed, a cancel, the limit), or the scope command now gives another answer for a head marked
    `pending` the other way — does not clear by itself: every wave would find the same run and
    wait. It clears by a new push to the PR (a new head, a new check), or by the orchestrator's
    `gh run rerun <id>` of that run once the cause is fixed; either way the report tells the owner
    which run and why.
  - `EXIT=1` (the files that keep the check off the runner follow) — the check is answered the
    other way the rules name, as in the item above.
  - Any other exit code — no verdict: the PR waits; never read it as `EXIT=0`.
- A mark is bound to its commit: after a push or a rebase the new head has no marks, and the PR waits again.
  So a PR merged the old way (a rebase and its own gate full) is rebased before its check is asked for,
  and the block below runs again right before its `gh pr merge`.

The block reads the marks on the head of each ready PR where `ticket mark` writes them — the marks
file of its ticket in Silent mode, and in Full mode with `local-green` in a repository without
`origin`; otherwise the commit statuses of the head — and prints one line per PR: `ready` (every Check
`success` or `skipped`; with no Check in the Pipeline every PR is ready, and the project's rules
pick the platform PRs — "Gate before merge" below), `ready, PLATFORM` (ready,
and at least one Check `success`, not `skipped`), `waits` (a Check with no mark on the head, or
`pending`) or `failed` (a Check `failure`):

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
E=<epic>
CANDIDATES=(<PR>:<NN> pairs in merge order)   # VERIFIED, CI green on the head (batch: mergeable MERGEABLE); <NN> — the PR's ticket
PL=$(F _resolved.pipeline); NAME=$(F _resolved.name); rc=0
# Where the marks are: the rule of bin/ticket mark (marksStore) — the marks file in Silent mode, and in Full
# mode with local-green in a repository without origin; otherwise commit statuses.
STORE=status
if [ "$(F _resolved.mode)" = silent ] || { [ "$(F workflow.finish)" = local-green ] && ! git -C <repo> remote get-url origin >/dev/null 2>&1; }; then STORE=file; fi
for c in "${CANDIDATES[@]}"; do
  n=${c%%:*}; nn=${c#*:}; st='[]'
  head=$(cd <repo> && gh pr view "$n" --json headRefOid --jq .headRefOid) || { echo "PR $n: no head from gh — waits"; rc=1; continue; }
  if [ "$STORE" = status ]; then
    st=$(cd <repo> && gh api "repos/{owner}/{repo}/commits/$head/status" --jq '[.statuses[] | {context, state, description}]') \
      || { echo "PR $n: no commit statuses from gh — waits"; rc=1; continue; }
  fi
  node - "$PL" "$STORE" "$NAME" "$E" "$nn" "$n" "$head" "$st" <<'NODE' || rc=1
const fs = require("fs"), os = require("os"), path = require("path")
const [pl, store, project, epic, nn, n, head, st] = process.argv.slice(2)
const checks = JSON.parse(pl).filter((s) => s.kind === "check").map((s) => "check/" + s.name)
const marks = new Map()
if (store === "file") {   // the marks file of bin/ticket mark; the last mark of a kind on this head wins
  const file = path.join(process.env.HARNESS_HOME || path.join(os.homedir(), ".claude", "worfy-harness"), "runs", project, "marks", `${epic}-${nn}.json`)
  for (const m of fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).marks : []) if (m.sha === head) marks.set(m.kind, m.verdict)
} else for (const s of JSON.parse(st)) marks.set(s.context, s.state === "success" && s.description === "skipped" ? "skipped" : s.state)
const got = checks.map((c) => [c, marks.get(c) || "none"]), is = (...v) => ([, x]) => v.includes(x)
const verdict = !checks.length ? "ready (PLATFORM if the project's rules make it a platform PR)" : got.some(is("failure", "error")) ? "failed" : !got.every(is("success", "skipped")) ? "waits" : got.some(is("success")) ? "ready, PLATFORM" : "ready"
console.log(`PR ${n} ${head.slice(0, 7)} ${got.map(([c, v]) => c + "=" + v).join(" ") || "no Check in the Pipeline"} — ${verdict}`)
NODE
done; echo "EXIT=$rc"
```

`EXIT=1` — `gh` gave no head or no statuses for a PR (its line says which), and that PR waits. Only
the PRs whose line says `ready` — `ready` or `ready, PLATFORM` — go into `PRS=(…)` of a set (below),
and the `ready, PLATFORM` ones go into its `PLATFORM=(…)` too; with `"each"` or no
`F workflow.merge_gate` the same lines decide which PR may merge. A `waits` PR waits for its mark
and the next set; a `failed` PR goes to rework.

**Gate before merge** (`pr-green-ci`). What the project requires before a PR with code is merged
is `F workflow.merge_gate`:

- absent or `null` — the Harness requires no gate full before the merge (the project's `rules.md` may).
  With `F workflow.ci` `pr` the merge condition of a PR with code is CI on its head: the project's final
  CI check (`F workflow.ci_check`; with none, the one its `rules.md` names, for example `ci-ok`) completed with `success` and no run of the CI
  workflow still queued or running on that head, plus the `review` mark `success` on the same head and
  the Check marks of "Checks before merge". The orchestrator merges these PRs only through `bin/land`
  ("Merge with land" below);
- `"each"` — every PR on its own: rebase onto the fresh main branch, `GATE_SCOPE=all` gate full on
  its branch (exit code 0 and the line `[gate] green (…)`), CI again on the new head (with
  `F workflow.ci` `batch` — no CI: `mergeable` is `MERGEABLE`), the merge; then the next PR;
- `"wave"` — one gate full for the set of the wave's ready PRs, with `bin/wave-gate` ("The set is the
  wave's PRs …" after "Merge with land").
