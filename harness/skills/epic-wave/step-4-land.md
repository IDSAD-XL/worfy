# epic-wave, section 4: merge with land

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Merge with land** (`pr-green-ci`, `F workflow.ci` `pr`, no `F workflow.merge_gate`). The orchestrator
merges PRs only with `bin/land`, run in the background: no `gh pr merge` by hand and no merge script of
its own. The blocks of this section — status and merge, the CI wait, the main-branch lock — describe what
`land` does on this path; they stay the orchestrator's own steps with `"each"`, `"wave"`, `batch` and
`local-green`. The marks of "Checks before merge" stay the orchestrator's: it sets them, and it tells
`land` which of them each PR needs. A PR with the label `F cross_machine_gate.label` and a PR held by
People in the Pipeline (`awaiting-merge`, `human-review` without `APPROVED`) never go into a state file
of `land`. For each PR, in the order of the state file, `land`:

- waits while a run of the CI workflow is queued or in progress on the head, even when an older final
  check is green; then the latest final check on the head must be `completed` `success` — `failure`
  or `cancelled` is red, and the PR is not merged;
- needs the head the review verified (`<head>` of the state file), or a head whose PR diff outside the
  tickets root, its `index` lines dropped, is byte-identical to it (a rebase with nothing new). A PR
  that changed on a new head waits: verify the new head and write a new state file;
- needs the `review` mark `success` on the head. A head with no `review` status at all gets the verified
  head's `success` carried over; the new status says `carried from <old sha>`. A `failure`, `error` or
  `pending` review on the head is a reviewer's verdict and is never overwritten. A PR that changes nothing
  outside the tickets root has no diff to compare, so its new head needs a review of its own;
- needs each Check mark the state file lists for the PR (`check/<name>`) `success` or `skipped` on the
  head. These marks are never carried: a new head needs its own;
- with `F code_stories.pr` `on`, needs the Code story of a ticket's PR, `<tickets root>/<epic>/stories/<NN>-<slug>.md`,
  in the head (in Silent mode, in the Workflow folder) and `story-check` green on it against the head. No story or
  a red one — the PR waits red, the reason naming the path or the first problem: the implementer adds or fixes the
  story on the branch (skill `/worfy:ship-ticket`, step 8). A PR without a ticket is not checked, and one that only
  adds or changes plain files in the folders of `F code_stories.exempt_paths` needs no story;
- never merges a draft: it waits with the reason `draft`;
- merges only into the main branch: a PR whose base is another branch (a stacked PR) waits with `its base is <branch>`,
  until that branch is merged and `gh pr edit <N> --base <main branch>` points it at the main branch; one already merged
  into another branch waits for the open PR of that branch, by its number, and counts once that PR is merged into the main
  branch; with no such PR it is `LAND=red`, and its ticket stays open;
- needs the main branch not red: the latest push run of the CI workflow on it with a verdict is not red
  ("A red push run on the main branch" below). A run still queued or in progress is passed over for the
  verdict, and so is the run of a commit with documents only (it may check far less than a run of code); the
  newest run being rerun holds code PRs until its verdict. With `F workflow.main_stage_jobs` (the jobs of
  the stage, e.g. lint, typecheck and the unit and contract tests on Linux) a PR with code also waits while
  a job of that stage is queued, running or cancelled in the newest push run of code in progress: the reason
  `<branch> push run <URL> of #<PR> has not passed <jobs> yet`; once they are green it merges without waiting
  for the rest of the run (a stage skipped as a whole holds the PR until the run's verdict, then gives none and
  covers no older run; a run cancelled before its stage passed holds it as unverified, `rerun it`), a red one
  makes the branch red as a red run does, and a stage not finished 30 min after its run started is `stage did
  not finish in 30 min` (unverified). A commit of code on the main branch with no push run yet — the merge
  `land` made a moment ago — holds the next PR with code the same way (`<branch> push run of #<PR> (<sha>)
  has not started yet`). Without the field no merge waits for a run in progress. While
  the branch is red a PR with code waits, the reason naming the run, the commit and the culprit PR; a PR
  with documents only (`docs_only` of the state file says so) and a PR marked `main-fix` still merge. gh
  unable to read the push runs — the PR waits, never merges;
- with `red_elsewhere` in the state file, needs the main branch not red on another machine for this PR
  (the check that answers on the main branch after the merge, "Checks before merge"): while an issue
  with its `label` is open, a PR its command `needs` names (exit 1 on the PR's fork point and head, run
  in the checkout of the main branch) waits, the reason naming the issue — number, title and URL. A PR
  with documents only and a PR marked `main-fix` still merge, the log saying why. gh unable to read the
  issues, or the command exiting neither 0 nor 1 — the PR waits, never merges;
- under the main-branch lock (the one above): asks `mergeable` again while it is `UNKNOWN`, up to 6
  times 10 s apart; `CONFLICTING` or `DIRTY` — the PR waits with `conflict: rebase`, `land` does not
  rebase it (the implementer does, after the status block above); `BEHIND` without a conflict is no reason
  to wait — the PR merges as it is; reads the final check and the marks again (the lock may have taken
  long), and the main branch; then `gh pr merge <N> --squash --match-head-commit <head>`. A PR GitHub does not
  show as merged after that (a merge queue) waits as for CI, its ticket still open: `--watch` passes again,
  and a later run records the merge. When the base branch's protection
  requires an up-to-date branch, GitHub refuses a `BEHIND` merge, and the PR waits with `BEHIND: the base
  branch requires an up-to-date branch, rebase`;
- goes on to the next PR when one waits: each PR merges on its own head's condition, not only a green
  prefix of the list;
- after the merges, puts the documents of every merged PR into the docs queue of the machine
  (`<gate state>/docs-queue-<key>.json`, under the same lock) instead of opening a documents PR: the
  line `docs queued: #N (<epic> NN); pending <entries>, oldest <minutes> min`. The documents PR comes
  with the flush — one for every entry of the queue, the same way as before: `ticket evidence` and
  `ticket done <epic> <NN> --pr <N>` in a worktree of its own, the step `What review found and what
  remains` appended to the Code story of each PR with `verdict` in the state file ("The review step of
  the Code story" below), `F docs.handoff.check` there, `evidence-check`, `story-check` on each story
  with a new step, a commit, a push and `gh pr create`; that PR merges on the final check alone, under
  the same lock. The entries leave the queue only once it is merged; a documents PR closed without a
  merge puts them back, and the next flush opens a new one. `--watch` flushes by itself once the oldest
  entry is `LAND_DOCS_AGE_S` (4 h) old; **the orchestrator's flush at the end of the wave** (section 5)
  **and before it computes the next wave** (section 1) is `--due`: it opens a documents PR only for such an
  entry (or drives on one the queue holds open), and otherwise prints `docs queue: not due — …` — in the
  background, `run_in_background: true` with `timeout: 3500000`: `LAND_WATCH_S=3000 "${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-flush -C <repo> --watch --due`.
  The last wave of an epic flushes without `--due`, so the epic closes on the main branch.
  `land <state file> --watch --docs now`, in the background too, keeps the old way for one run — its documents PR opens and
  merges in that run: a main fix, or a ticket another one waits for right now.
- **Your own edits of the tickets root go into the same queue** — a result section, a `ticket block` or a
  trail written in your checkout, rather than a documents PR of their own:
  `"${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-add <path>… --reason "<what and why, in the team language>" -C <repo>`
  (paths relative to `<repo>`). It prints `docs queued: a<k> <paths> (<reason>); the checkout's copies are
  back to HEAD; pending …`: the bytes are in the queue, and the checkout's files go back to HEAD (a new
  one is removed) so the fast-forward after the flush is not refused. The flush writes them before the
  done marks, merged with what the main branch has there by then, in the same documents PR. A file
  outside the tickets root (an ADR, `docs/`, the state file) is refused with exit 1 — it goes by a PR of
  its own. A file saved again while the command queues it is refused with exit 1 too, nothing queued and no
  file touched: run the command again. A message that says the edit is queued all the same names what is
  left to do. **An edit the next merge or dispatch needs on the main branch** — the trail of a ticket before
  its claim, a `ticket block` that `epic-status` must show — takes `--docs now` (with `--watch`, in the
  background as above): queued and flushed in the same run, with whatever else the queue holds. **A new
  file** (a new ticket or spec, a picture) takes `--docs now` too, and without it is refused with exit 1:
  queued, it would be in neither the checkout nor the main branch, and whatever picks the next free
  number from the files there (a new ticket, `/worfy:owner-check`'s rework ticket) would take its number
  again. **One queued edit per file**: a path a queued edit already holds is refused with exit 1 and that
  edit's id — flush the queue first (`land --docs-flush`), or take the edit out and add both changes again. An edit that does not merge with a later change of the main branch is
  held, `docs edit a<k> (<reason>) held: …` and `LAND=red`: take it out with
  `"${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-drop a<k> -C <repo>` (its files stay in
  `<queue>.dropped/a<k>/`), edit the file again on the fresh main branch and add it again.
- An entry whose own
  documents fail (its `ticket` call, its Code story, its extra files, an `evidence-check` finding in one of
  its files) is held back: the flush prints
  `docs of #N (<epic> NN) held: <reason>`, makes the documents PR of the other entries, and ends
  `LAND=red` or `LAND=unverified` by that reason. Every flush tries a held entry again, and
  `land <its state file>` builds it again from that file once the file is put right (`docs of #N built
  again from the state file`). An entry nothing can put right leaves the queue with
  `"${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-drop <N> -C <repo>`: its ticket is then not marked done —
  close it with a documents PR of its own.

The state file — one per set of PRs; a new set gets a new file. `<CI check>` is `F workflow.ci_check`, the
final check: `land` refuses a state file that names another one. With no `workflow.ci_check` in the profile the block
(the field missing: `profile --field` exits 4 with empty stdout; or `null`: it prints `null` with exit 0)
puts the placeholder there: write the final check the project's rules name, and `land` prints the line `the CI check
<name> is the state file's: the profile names no workflow.ci_check` (carry it into the Wave report). `<CI workflow>` is
the workflow file the project's rules name. Each PR is
`<N>:<epic>:<NN>:<head>:<checks>[:main-fix]`: `<head>` — the head SHA the review verified; `main-fix` —
the PR fixes the red main branch or reverts its culprit and merges while the branch is red; `<checks>` — the
names of the Pipeline's `check` Stages (`F _resolved.pipeline`, `kind` `check`) this PR needs by the
project's rules, comma-separated, empty for none. For example, rules that give a Check a scope command
("Checks before merge"): the Check's name when `<scope command> origin/<main branch> <head>`, run in a
checkout of the main branch, exits 1; nothing when it exits 0; another exit code — the PR stays out of
the file and waits. `<documents-only command>` — the command the project's rules name for a change of
documents only: it reads the paths a PR changes on stdin, one per line, and exits 0 for documents only;
empty when the rules name none, and then only a change inside the tickets root counts as documents. The
same command tells which push runs on the main branch are of documents only. `"--red-elsewhere=<label>|<command>"`
— one argument, before the PRs: the label of the record of a main branch red on another machine and, after the
first `|`, the scope command of the Check that answers there, with `<base>` and `<head>` left in it for `land`
to fill (worfy: `"--red-elsewhere=pc-main-red|<the scope command its rules name>"`). Left
out when the rules name no such check: then `red_elsewhere` is `null`. One without both parts, or any other
argument that is not a PR (`<N>:…`), stops the block with exit 1 and no state file. The tickets
root comes from `F tickets.root`; the block makes an absolute one relative to the repository, and one
outside the repository, or Silent mode, means no documents PR:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
S=<state file>                                 # e.g. <orchestrator scratchpad>/land-<epic>-1.json
node - "$S" <repo> <main branch> "$(F workflow.ci)" "$(c="$(F workflow.ci_check)"; [ "${c:-null}" = null ] && c='<CI check>'; printf '%s' "$c")" <CI workflow> "$(F docs.handoff.check)" "$(F tickets.root)" "$(F _resolved.mode)" "<documents-only command>" ["--red-elsewhere=<label>|<command>"] <N>:<epic>:<NN>:<head>:<checks>[:main-fix]… <<'NODE'
const fs = require("fs"), path = require("path"), os = require("os")
const [file, repo, branch, ci, check, workflow, docs, root, mode, docsOnly, ...args] = process.argv.slice(2)
const named = args.filter((a) => a.startsWith("--red-elsewhere=")), prs = args.filter((a) => !a.startsWith("--red-elsewhere="))
const pair = named.length ? named[named.length - 1].slice("--red-elsewhere=".length) : null, cut = pair === null ? -1 : pair.indexOf("|")
const stop = (m) => { console.error(m); process.exit(1) }
if (pair !== null && (cut < 1 || cut === pair.length - 1)) stop(`--red-elsewhere=<label>|<command> needs both parts, got ${JSON.stringify(pair)}`)
for (const p of prs) if (!/^\d+:/.test(p)) stop(`not a PR (<N>:<epic>:<NN>:<head>:<checks>): ${JSON.stringify(p)}`)
const red_elsewhere = pair === null ? null : { label: pair.slice(0, cut), needs: pair.slice(cut + 1) }
const val = (v) => (v === "" || v === "null" ? null : v)
const abs = val(root) && (root.startsWith("~/") ? path.join(os.homedir(), root.slice(2)) : root)
const rel = !abs ? ".scratch" : path.isAbsolute(abs) ? path.relative(repo, abs).split(path.sep).join("/") : abs
const dir = path.normalize(rel || ".").replace(/[\\/]+$/, "")   // "." or "" — the repository itself, not a tickets folder
const tickets_root = mode === "silent" || dir === "." || dir === "" || rel.startsWith("..") || path.isAbsolute(rel) ? null : rel.replace(/[\\/]+$/, "")
const list = prs.map((p) => { const [number, epic, ticket, head, checks, fix] = p.split(":"); return { number: +number, epic, ticket, head, checks: checks ? checks.split(",") : [], ...(fix === "main-fix" ? { main_fix: true } : {}) } })
if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ repo, branch, ci: ci || "pr", ci_check: check, ci_workflow: workflow,
  docs_check: val(docs), docs_only: val(docsOnly), red_elsewhere, tickets_root, prs: list }, null, 2) + "\n")
NODE
echo "EXIT=$?"
```

**The Evidence lines of the close** (skill `/worfy:ship-ticket`, step 9). Before `land` runs, give
each PR of the state file its `evidence`, the field `prs[].evidence`: an entry
`{"item": <n>, "kind": "review", "verdict": "pass", "ref": "PR #<N>"}` for each item whose claims the
verdict covered (`"fail"` for `REJECTED`), and an entry
`{"item": <n>, "kind": "ci-check", "verdict": "pass", "ref": "<URL of the final check's run on the head>"}`
for each item the final CI check proves. Their `sha` is the PR's `<head>`, and a `ci-check` line gets
the platform `ci`. `land` writes them with `ticket evidence` in its documents PR, before `ticket done`.
Add them to the state file, once per PR, before the first `land` run (each argument after `<N>` is one entry):

`node -e 'const fs = require("fs"), [file, n, ...add] = process.argv.slice(1); const st = JSON.parse(fs.readFileSync(file, "utf8")); const pr = st.prs.find((p) => p.number === Number(n)); if (!pr) { console.error("no PR #" + n + " in " + file); process.exit(1) } pr.evidence = [...(pr.evidence || []), ...add.map((a) => JSON.parse(a))]; fs.writeFileSync(file, JSON.stringify(st, null, 2) + "\n")' <state file> <N> '{"item": <n>, "kind": "review", "verdict": "pass", "ref": "PR #<N>"}' '{"item": <n>, "kind": "ci-check", "verdict": "pass", "ref": "<run URL>", "platform": "ci"}'; echo "EXIT=$?"`

`EXIT=1` with `no PR #<N>` — that PR is not in the state file. A second run adds the entries again.
