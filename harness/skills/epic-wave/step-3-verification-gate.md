# epic-wave, section 3: the gate of a ticket

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Early review, before the implementation.** A report with `early_review: <branch> <sha>` (a ticket
with the plan line `early review: yes`, section 1) gets no verifier, no review mark and no round: the
orchestrator starts one agent `worfy:reviewer`, name `early-<NN>`, depth `low`, lens "tests and
interface", in its own tree at that head (`F worktree.reviewer`); the brief names the ticket file,
the branch and the sha, and carries the line `Test strategy: <kind>` with the report's field
`test_strategy` (`red-first` when the report has none). Is each item of `F tickets.done_section`
covered by a test of the kind the brief names (`/worfy:ship-ticket`, step 4): `red-first` — a test
that is red now for the right reason; `refactoring` — green tests that hold the old behaviour? Is
the interface the one the spec and the neighbouring code ask for? Its first line is the verdict,
`EARLY: OK` or `EARLY: REWORK: <items>`. The orchestrator sends that line
as it is to the same implementer through `SendMessage` when its report came less than 1 h before (the
rule of the rework round below); older — a new `worfy:implementer` whose brief starts with
`Early review: <verdict>` and names the branch, launched as the rework round below launches a new
agent: the old tree removed, the branch kept by the same block, the Agent parameter `isolation:
"worktree"`. The full review after the PR goes as below.

**First the CI of the head.** With `pr-green-ci` and `agent-review` after `ci` the orchestrator waits for CI on the PR head with the CI wait block of section 4 before `review pending` and the verifier: the
implementer does not wait for CI. The wait is one background command per PR — the CI wait block of
section 4, started with `run_in_background: true` — so its end arrives as a notification and the
orchestrator does not poll in between. A session that died meanwhile lost the wait: start it again. Not `land --watch`: `land` takes only a `VERIFIED` PR at its
verified head, and this wait comes before the verifier. Red CI goes to a rework round (below) or to the project's quarantine rule, without a verifier:
a failure of the infrastructure (a download, a GitHub error, no failing test) gets the one rerun
the project's rules allow; a flaky test goes by the quarantine rule the project names for it; any other red
goes to a rework round with the brief `Rework: <epic>/<NN>, round <n> (red CI)` — the failing
job, the names of the failing tests and at most 40 lines of its log. With `F workflow.ci` `batch` this step does not exist. A
`CI=pending` the verifier still sees is not a finding and not a reason for `REJECTED`: it goes on its "could not verify" line.

For every returned report — agent `worfy:reviewer` (name `verify-<NN>`, lens "implementer's
report", the brief gives the path to the worktree). By then the implementer's worktree is idle and
the verifier is alone in it — so it uses that worktree (with `single` — the main checkout); do not
start a second agent in that worktree, and run mutations only on copies in its own scratchpad
subdirectory (`<scratchpad>/verify-<NN>/`; on 16 September a second reviewer in a shared worktree
took a mutant for a flaky test). Do not run other agents' scripts from the scratchpad: a verifier
that ran someone else's `mut.sh` hung for three hours. The report is a claim, and the verifier
gathers the evidence itself:

```bash
cd <implementer worktree>                                     # the tree with <branch> checked out (git worktree list) or <repo>
git diff --name-only <base>...HEAD                            # compare with files_changed
node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"  # then:
"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <implementer worktree>; echo "EXIT=$?"  # the gate's answer: see below
gh pr view <N> --json mergeStateStatus,headRefOid             # pr-green-ci only
```

With "Temporary HOME: yes" in its brief the verifier runs the gate by the recipe of section 2. An
exit 3 of the gate under a temporary HOME without `HARNESS_HOME` is an error of the run's
environment, not of the code: run the gate again by the recipe, and do not take that exit 3 for the
gate's verdict.

CI of the PR (`pr-green-ci` only) is its checks without the agents' marks: `review`, `check/<name>`
and `deploy` are commit statuses too (`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" mark --contexts` prints
their names), and a `review` failure is a verdict, not red CI. Only commit statuses are left out
(an empty `workflow`): a GitHub Actions job named `deploy` is CI. `CI=pass` is green; `CI=fail`,
`CI=pending` and `CI=none` (no CI run yet) are not:

```bash
gh pr checks <N> --json name,bucket,workflow --jq '[.[] | select(.workflow == "" and (.name == "review" or .name == "deploy" or (.name | startswith("check/"))) | not)] | if length == 0 then "CI=none" elif any(.[]; .bucket == "fail" or .bucket == "cancel") then "CI=fail" elif any(.[]; .bucket == "pending") then "CI=pending" else "CI=pass" end'; echo "EXIT=$?"
```

A non-zero `EXIT` with "no checks reported" is `CI=none`: GitHub has created no CI run (a `DIRTY` PR
gets none; `mergeStateStatus` above says which).

With `F workflow.ci` `batch` the verifier skips this CI check: the PR has no CI run, so `CI=none`
is expected, and old red checks are not a finding either. It runs
`gh pr view <N> --json mergeable,headRefOid` instead; `CONFLICTING` goes back to the implementer
for a rebase, like `DIRTY`; `MERGEABLE` is no finding; `UNKNOWN` — GitHub is still computing it, ask
again in a minute. The review mark below is set as usual: it is a commit status, not CI.

**The review mark.** The verdict is bound to the commit it was given on: before the
verifier starts, the orchestrator marks the head commit `review pending`; the recorded verdict marks
the same commit — `review success` for `VERIFIED` and `NARROW: VERIFIED`, `review failure` for
`REJECTED`, `NARROW: <findings>` and `NARROW: REJECTED`. A push after the verdict leaves the mark on
the old commit: the new head has none, and the ticket is back on review. In Full mode the mark is a
commit status of the PR (`pr-green-ci`); with `local-green` in Full mode and an `origin` the commit
is not on GitHub, so there is no mark — the `gate:` commit below stays the record. In Silent mode, and
in Full mode with `local-green` in a repository without `origin`, the mark is a file in the Harness
home (`runs/<project>/marks/<epic>-<NN>.json`), never on GitHub: `ticket mark` picks the store
itself. The comment, the commit and the line below stay: the
rounds are counted by them, and people read them.

```bash
sha=$(git -C <implementer worktree> rev-parse HEAD)          # pr-green-ci: the headRefOid above, the same commit
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/ticket" mark <epic> <NN> review pending --sha "$sha"); echo "EXIT=$?"
# when the verdict is recorded, on the same $sha:
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/ticket" mark <epic> <NN> review success --sha "$sha"); echo "EXIT=$?"   # REJECTED: review failure
```

A mark that fails (`EXIT=1`: no network, `gh` refused) changes no verdict: say it in the wave report
and set it again later on the same SHA.

The gate's answer is the JSON of `bin/verify --json -C <implementer worktree>` after it. Its
`worktree` must be that worktree, as `git rev-parse --show-toplevel` prints it there: any other
value, `null` too, is not green, like `stale` — the answer is about another tree. The gate is
green only with `"outcome": "green"` and `"current": true` (exit `0`). `red` (exit `2`) — red.
A gate exit `3` or `127` (node is not on PATH; neither gate nor verify ran), whatever `bin/verify`
answers after it (a crashed gate shows as `interrupted`), is a broken environment, not broken code:
the verdict is `REJECTED: gate 3 — <the gate's reason line>`. It does not go back to the
implementer and does not use up a round: the ticket leaves the wave as a `blocked` row with that
reason, and a human fixes it.
Any other `interrupted`, `stale`, `unverified` or `missing` is not green: no verdict rests on it and
the ticket is not merged on it; its `outcome` and `reason` go into the verifier's answer. `none` —
the gate does not cover the project: `commands.verify` and its exit code decide.
Without `bin/verify` (an older copy of the plugin) the exit codes decide: green only with `EXIT=0`
**and** the line `[gate] green (fast): …` in the output (exit code 0 without it means `[gate]
nothing ran (…)` or an environment that is unavailable, and that is not a check), `2` red, `3` and
`127` `REJECTED: gate 3 — <line>`, `129`, `130`, `143`, `149` a stopped gate, no verdict.

Then the verifier checks the report by the lens "implementer's report" of agent `worfy:reviewer`
(section "Lens descriptions" of the agent). The line `e2e: deferred to gate full: <files>` in `not_verified` is not green: those e2e
files did not run on the implementer's side, and they count only when the PR's final CI check or `gate full` runs them;
the line itself is not a finding. Owner rules the verifier gets in its brief: an acceptance item that cannot be
automated (a system dialog, an OS notification, a live terminal) may stay `[ ]` with a line
"not verified: <why>" (in the docs' language) in the ticket's result
section — that is not a finding and not a reason for `REJECTED`; attached evidence (a screenshot,
command output) that does not show what is claimed is a high-severity finding.

**Gate depth.** The gate described here is `low` depth of the review depth scale (`low`, `medium`,
`high`, `max`; the scale and its costs — skill `/worfy:ship-ticket`, step 7). The depth of the
wave's gate is `F review.depth.wave`. An argument overrides it:
`/worfy:epic-wave tickets 05, 06 of epic X depth medium`; the owner's word in the message
(`wave depth medium`, in any language) is the same argument. No field (exit 4 or `null`) — `low` depth, the gate as described above, and the report says so:
"depth low: the profile has no review.depth.wave". The agents mode does not change the gate: in
`eco` the verifier stays, for a ticket the orchestrator did itself too, and the rework round and the
narrow round go as described here.

The minimum of every depth — its agents, lenses, mutation testing and sceptics — is the one table
of `/worfy:ship-ticket`, step 7 (`scale 2026-12`); the gate does not repeat it and names only what
the wave adds. At every depth that is the verifier: it checks the implementer's report and takes the
place of one agent of the minimum. Above `low` depth the gate of every ticket gets more agents next
to the verifier; they work like it, each in its own worktree (`F worktree.reviewer`), and answer the
orchestrator. The sceptics of the minimum run before the verdict; at `low` depth there are none in
the gate, sceptics only in the narrow round.

| Depth | Agents of the gate | Lenses | The verifier's mutation testing |
|---|---|---|---|
| `low` | the verifier `verify-<NN>` | the implementer's report, with the checks of the one agent of the minimum: the acceptance items and the main risks by `risk-classes.md` | its own choice, on copies; a mutation of the implementer's report whose condition is in a class of `risk-classes.md` (skill `/worfy:ship-ticket`) first |
| `medium` | the verifier and one reviewer | the implementer's report, with the checks of `low` depth; the reviewer — the items of the previous round and the tables already made (in a first round, the first of `F review.ticket_lenses`), and the specialisation of the minimum: the class of `risk-classes.md` the change is in | as at `low` depth, next to the mutation testing of the minimum |
| `high` | the verifier and two or three reviewers | the implementer's report, with the checks of `low` depth; the reviewers — the lenses of the minimum | as at `low` depth, next to the mutation testing of the minimum |
| `max` | the agents of `high` depth, then those of `/worfy:max-review` | the lenses of `high` depth, then those of max-review | as at `high` depth |

`max` depth is `high` depth, then `/worfy:max-review` on the ticket's branch before its merge
(section 4), for every ticket of the wave, not only for one marked `Risk: high`.
A wave depth above `low` is expensive: before the dispatch, say its price — the cost of one round
from the table of `/worfy:ship-ticket`, step 7, times the tickets of the wave (`high` depth is
5.3–6.4 million subagent tokens per ticket and round).

The findings of all the gate's agents go into one sort into the four groups (below). The verdict
is `REJECTED` while Act on is not empty after the exchange with the agents that raised its
findings, and `VERIFIED` only when none of them stands by a finding in Act on. The depth does not
change the count of rounds: one rework round, the second round's three grounds and the narrow round
stay as written below, at every depth. The limit of three review rounds of a PR another session
wrote (`/worfy:ship-ticket`) does not apply in a wave.

What blocks a merge, at every depth: a `high` or `med` finding in the code, or a gap in the tests
that guard a destructive action (a delete, stopping a process, replacing a copy). The other gaps go
as a list into a follow-up ticket. Such a test gap belongs to Act on whatever its level.

**UI ticket — screenshots in both themes.** A ticket whose diff changes what is visible on screen
(markup, styles, components, interface texts) is called a UI ticket in the verifier's brief, and
the brief gives the path to the project's design spec if there is one. The verifier builds the
worktree (`F commands.build`), captures every affected screen with Playwright `page.screenshot()`
in the light and the dark theme, puts the screenshots in `<scratchpad>/verify-<NN>/screens/`,
looks at each one itself and compares it with the spec; the answer gives the paths and what each
shows. Details — agent `worfy:reviewer`. The brief requires these screenshots, so a UI ticket
without them is `REJECTED: no evidence: screenshots — <why>`, not "not verified": a screenshot can
be automated, and the exception for manual GUI checks does not cover it.

The verifier's answer starts with its verdict, in the form that lens gives it. Save the answer to
`<scratchpad>/verify-<N>-answer.md` (`<N>` the PR number; each round overwrites it, and the review step
of the Code story reads its "could not verify" lines) and run
`"${CLAUDE_PLUGIN_ROOT}/bin/verdict" <scratchpad>/verify-<N>-answer.md`: it prints the answer
from its verdict line on, a sentence the model wrote above that line dropped. The verifier's verdict
is the one `bin/verdict` prints; what you record still follows the sort of the findings into groups
above. Exit code 1 — no line of the answer starts with `VERIFIED` or
`REJECTED`, so it has no verdict: record nothing and ask the verifier for its verdict, never guess
one. Every verdict is recorded so the round count survives a session break:

```bash
gh pr comment <N> --body "VERIFIED"            # or "REJECTED: <list>"
gh pr view <N> --json comments --jq '[.comments[].body | select(startswith("REJECTED"))] | length'
```

With `local-green` there is no PR: the verdict is written as an empty commit on the ticket's
branch — it survives a session break just as a PR comment does:

```bash
git -C <implementer worktree> commit --allow-empty -m "gate: VERIFIED"     # or "gate: REJECTED: <list>"
git -C <implementer worktree> log --format=%s <base>..HEAD | grep -c '^gate: REJECTED'
```

In Silent mode the branch gets no `gate:` commit (it would carry the review into the repository's
history): the verdict is a line at the end of the ticket file in the Workflow folder, under its result
section, in the same words:

```bash
f=$(ls "$(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/ticket" root)"/<epic>/issues/<NN>-*.md)
printf '\n%s\n' "gate: VERIFIED — $(date +%F)" >>"$f"      # or "gate: REJECTED: <list>"
grep -c '^gate: REJECTED' "$f"
```

These counts do not see the narrow round below: its verdicts start with `NARROW:` (with
`local-green` — commits `gate: NARROW: …`, in Silent mode — such lines in the ticket file). A `NARROW:` comment or commit means the ticket has had
its narrow round; the last `NARROW: VERIFIED` or `NARROW: REJECTED` is its verdict.

In Silent mode the ticket's verdict is the last line of the ticket file that starts with `gate:`,
except the `gate: MAX-REVIEW: …` line (section 4), not the last line of the file:
`gate: VERIFIED — <date>`, or after the narrow round `gate: NARROW: VERIFIED` or
`gate: NARROW: REJECTED: …`. The group lines (below) follow the verdict
line of their round with `VERIFIED` too, and the result section goes on below them. Read the verdict
with `grep '^gate:' <ticket file> | grep -v '^gate: MAX-REVIEW:' | tail -n 1`.
