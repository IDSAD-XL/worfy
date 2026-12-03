# epic-wave, section 4: red push run, batch CI

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**A red push run on the main branch** (`F workflow.ci` `pr`). CI on a PR may run only the tests its
diff touches, as the project's `rules.md` says; every push to the main branch runs the whole suite,
so a red push run names the merge that broke the main branch. While the final CI check of the latest
push run on the main branch is red, no PR with code is merged; a PR with documents only may be.
`bin/land` holds this pause itself ("Merge with land" above): it reads the push runs, takes no verdict
from one still queued or in progress, and while the latest one with a verdict is red a PR with code waits with the
reason `main red since <sha> (#<PR>, <time>), run <URL> — code PRs wait; fix forward until <time + 1 h>,
then revert #<PR>`, and its output carries the same line without the URL. With no green push run among
the newest 50 the reason says the culprit is older than they are: find it by hand. The culprit is the PR whose
squash commit got the first red push run after the last green one: a push run runs on every commit of
the main branch, so the first red one names it. With `F workflow.main_stage_jobs` the next PR with code
does not merge on top of a push run that has not passed its stage yet (the reason `<branch> push run <URL>
of #<PR> has not passed <jobs> yet`; `land --watch` asks again every 5 min), so a red stage is seen before
the next merge, not after it: a job of the stage red in a run still in progress makes the branch red at
once, the hour counted from the time the first red job of the stage finished, also once the run is over. A PR marked `main-fix` and a PR with documents only
do not wait for the stage. A red run is first repeated once: `gh run rerun <run>
--failed`, one rerun per head, by the orchestrator (`land` reruns nothing). Green after the rerun —
a flaky test, not the PR's fault: the main branch is green, the failing tests go into the wave report
as a flaky test and into the quarantine the project's rules name for a flaky test. Red again — the culprit stands. The fix goes forward first, for at most one hour from
the red run: a PR with the fix, marked `main-fix` in the state file of `land` and merged with its own
green CI. No fix merged within the hour — revert the culprit PR (`git revert <sha>` of its squash commit
on a branch, a PR with its own green CI, marked `main-fix` too; `land` reverts nothing), and the ticket of
the reverted PR gets a rework round. There is no bisection. The wave report names the CI run's URL, the
culprit PR, the rerun, and the fix or the revert.

**Batch CI on the main branch** (`F workflow.ci` `batch`). With `pr` — skip this
paragraph: CI already ran on every head and every push. With `batch` the wave gets one CI run on the
main branch, after the last code merge of the wave — the set's `wave-gate merge`, the PRs out of the
set merged the old way, or the last `"each"` merge — and before the documents PR or commit (item 4;
it changes no code, and it goes on while the CI run does). Even when `wave-gate merge` stopped
(`EXIT=4`), what it merged gets the CI run. A wave that merged no code gets none. One CI file per
wave, named by the epic and the wave's number like the state file of the set; the block does not
overwrite an existing one, so after a session break the same block finds the dispatch recorded and
does not start a second CI run while the main branch is still at the recorded commit. When the main
branch has moved since (a file reused by a later wave, a merge after the dispatch), `wave-gate ci`
dispatches anew for the new tip and keeps the old run under `ci_run.superseded`. So once the
documents PR or commit of the wave is merged, do not run the block again: read the recorded run
(`jq -r '.ci_run.run_id' <CI file>`) for the wait below.

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
C=<CI file>                                    # e.g. <orchestrator scratchpad>/wave-ci-<epic>-<wave number>.json
node - "$C" <repo> <main branch> "$(F workflow.ci)" "$(F workflow.ci_batch_run)" <<'NODE'
const fs = require("fs")
const [file, repo, branch, ci, run] = process.argv.slice(2)
if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ repo, branch, ci: ci || "pr", ci_batch_run: run || null }, null, 2) + "\n")
NODE
"${CLAUDE_PLUGIN_ROOT}/bin/wave-gate" ci "$C"; echo "EXIT=$?"
```

- `EXIT=0` with `CI_RUN=<id> <url>` — dispatched once (`F workflow.ci_batch_run` with `$ref` = the
  main branch) and found; `ci_run` in the CI file has the id, the URL and the commit. Write a row to
  the decision log (section 1; `'batch CI run dispatched for <main branch> <commit>'`, evidence — the
  URL). `CI=skipped` — the profile says `pr`.
- `EXIT=3` (`CI_RUN=not-found`) — dispatched, but GitHub does not list the run yet: run the same
  block again in a minute; it does not dispatch a second time. `wave-gate ci` counts these calls:
  after six without a listed run it answers `CI_RUN=not-verified` (still `EXIT=3`), and so does
  every later call — the CI run of the wave is not verified, with the reason in `ci_run.reason`;
  handle it as a not verified run below.
- `EXIT=1` — an error or a failed dispatch (the message says which; nothing is recorded as
  dispatched): fix the cause and run the block again.

The orchestrator waits for the result before the report (section 5), so the next wave never starts
on a main branch whose CI run is unknown. One command in the background — `run_in_background: true`
with `timeout: 3600000` — and the turn ends: its end arrives as a notification. The session died while
it waited — start it again. An hour (the limit stopped it), and the CI run counts as not verified:

```bash
id=<run id from CI_RUN=>
gh run watch "$id" --exit-status --compact --interval 60; echo "EXIT=$?"   # no tail: the wait prints every minute
gh run view "$id" --json status,conclusion,url,jobs --jq '{status, conclusion, url, failed: [.jobs[] | select(.conclusion == "failure") | .name]}'
```

`conclusion` `success` — the wave is green on the main branch; the report says so with the URL.

`cancelled` is not red by itself. Runs of one job on the main branch go one at a time (`ci.yml`
does not cancel a running one), but GitHub cancels a waiting run when a newer dispatch arrives — a
parallel wave, or the owner's run by hand. So look for a newer run of the same workflow on the main
branch (`<workflow>` — the name after `gh workflow run` in `F workflow.ci_batch_run`):

```bash
gh run list --branch <main branch> --event workflow_dispatch --workflow <workflow> --limit 5 --json databaseId,url,createdAt,headSha,status,conclusion
```

A run created after the cancelled one exists — the cancelled run is superseded, not red: its commit
is in the newer run's commit. Write a decision-log row (`'batch CI run <id> superseded by <newer id>'`)
and wait for the newer run with the same block and the same rules. No newer run — the cancelled run
(cancelled by hand) is not verified.

Any other result of a `completed` run (`failure`, `timed_out`, `startup_failure`) is red; a run
still not `completed` after that hour, a cancelled run with no newer one, and `CI_RUN=not-verified`
are not verified. A not verified CI run stops the Autopilot run after the wave the same way as a red
one, with the reason instead of failing jobs. Neither is reverted — the fix goes forward:

- the failing jobs are in `failed`; the failing tests —
  `set -o pipefail; gh run view "$id" --log-failed | grep -E ' FAIL |✘|×' | head -n 20; echo "EXIT=$?"`
  (`EXIT=1` there — no line matched: name the failing step from the log instead);
- file the failure: a new open ticket in the epic (`Source:` — the CI run URL; the failing jobs and
  tests in its first section), or, when the cause is not known yet, a `blocked` line in the state
  file's list of what waits for the owner; and a decision-log row with the URL;
- no new merges in this wave, and the run stops after it: in a session without a human (worfy
  Autopilot) no next wave starts. The report's `— Waiting:` line names the CI run URL and the failing jobs
  and tests. A session with a human reports the same and asks.

**A run that goes with the batch CI run.** The project's rules may name a run on the main branch
that goes with each batch CI run (a name for it, a dispatch command with `$ref`, its workflow, the
job to read and its test step — the same rules as for a check a CI runner may answer, above). No
such rule — skip this paragraph. Right after `wave-gate ci` printed `CI_RUN=`, run the block below
with the same CI file. It dispatches once for the commit of the recorded batch CI run and records
the dispatch in the CI file under `extra_runs.<name>`; run again — after a session break too — it
finds the record for that commit and does not dispatch a second time. When the main branch moved
and `wave-gate ci` dispatched anew, the block dispatches anew too and keeps the old record in
`superseded`.

```bash
C=<CI file>; N=<name of the run, from the rules>; D='<its dispatch command, from the rules>'
node - "$C" "$N" "$D" <<'NODE'
const fs = require("fs"), { spawnSync } = require("child_process")
const [file, name, template] = process.argv.slice(2), st = JSON.parse(fs.readFileSync(file, "utf8"))
const commit = st.ci_run && st.ci_run.dispatched_at && st.ci_run.commit
if (!commit) { console.log("EXTRA_RUN=no-batch-run: run wave-gate ci first"); process.exit(1) }
const runs = st.extra_runs || (st.extra_runs = {}), prev = runs[name]
if (prev && prev.commit === commit) { console.log(`EXTRA_RUN=recorded ${commit} ${prev.run_id || "(id not recorded yet)"}`); process.exit(0) }
// The dispatch runs on the tip of the main branch, and the run is looked up by the batch CI commit: both must be one commit.
const remote = st.remote || "origin", git = (...a) => spawnSync("git", a, { cwd: st.repo, encoding: "utf8" })
const fetched = git("fetch", "-q", remote, `+refs/heads/${st.branch}:refs/remotes/${remote}/${st.branch}`)
const tip = fetched.status === 0 ? git("rev-parse", `refs/remotes/${remote}/${st.branch}^{commit}`).stdout.trim() : ""
if (tip !== commit) { console.log(`EXTRA_RUN=main-moved ${tip || "(git fetch failed)"}: run wave-gate ci again, then this block`); process.exit(1) }
const command = template.split("${ref}").join(st.branch).split("$ref").join(st.branch)
const r = spawnSync(command, { cwd: st.repo, shell: true, encoding: "utf8", windowsHide: true, timeout: 120000 })
if (r.error || r.status !== 0) { console.log(`EXTRA_RUN=dispatch-failed ${((r.stderr || "") + (r.error ? r.error.message : "")).trim().split("\n")[0]}`); process.exit(1) }
runs[name] = { command, commit, dispatched_at: new Date().toISOString(), superseded: prev ? [...(prev.superseded || []), { ...prev, superseded: undefined }] : [] }
fs.writeFileSync(file, JSON.stringify(st, null, 2) + "\n")
console.log(`EXTRA_RUN=dispatched ${commit}`)
NODE
echo "EXIT=$?"
```

- `EXTRA_RUN=dispatched` — write a decision-log row (`'<name> run dispatched for <main branch>
  <commit>'`). Find the run as for a check a CI runner may answer (the newest run of the workflow on
  the main branch whose `headSha` is the commit, created after `dispatched_at`, whose job — read per
  candidate with `gh run view <id> --json jobs` — is not `skipped`; list again a minute later, up to six times, never dispatch again), and record its id:
  `jq --arg n <name> --argjson id <run id> --arg url <url> '.extra_runs[$n] += {run_id: $id, url: $url}' "$C" > "$C.tmp" && mv "$C.tmp" "$C"`.
- `EXTRA_RUN=recorded` — no dispatch: with an id, wait for that run; without one, find it as above.
- `EXTRA_RUN=main-moved` — the main branch is no longer at the commit of the recorded batch CI run:
  nothing is dispatched. Run `wave-gate ci` again (it dispatches anew for the new tip), then this
  block.
- `EXTRA_RUN=no-batch-run` — nothing is recorded as dispatched: run `wave-gate ci`, then this block.
- `EXTRA_RUN=dispatch-failed` (the reason follows: a refused input, a workflow the branch does not
  have) — nothing is recorded as dispatched and nothing is retried: the run is not verified, and the
  report names the reason. The block runs again only once the cause is fixed.

Wait for it in the background with the batch CI block (`gh run watch`) and read the named job as above. The job
`success` — the report says so with the URL. The test step failed — red, handled like a red batch CI
run (the list above: a new ticket or a `blocked` line, the Autopilot run stops after the wave, the fix
goes forward, no revert). The run hit its limit (`timed_out`, or `cancelled` after about its
`timeout-minutes`) — not verified, with no new dispatch: the report names the run and its minutes so
that the limit is raised, and the Autopilot run stops after the wave as for a not verified CI run.
Any other end — not verified the same way. The report's line for the batch CI run names this run too.
