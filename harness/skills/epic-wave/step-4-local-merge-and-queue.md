# epic-wave, section 4: max review, local merge, merges in turn

**Max review of a risky ticket.** A ticket whose header has the line `Risk: high` gets
`/worfy:max-review` on its branch before its merge: after its `VERIFIED` of section 3, before items
1–2 or the local merge. It reviews the whole branch with two lenses, each on two models; its rules
are in that skill. Its verdict is `MAX-REVIEW: VERIFIED` or `MAX-REVIEW: REJECTED: <Act on>`, written
where section 3 writes the gate's verdicts, with the prefix: with a PR — a comment in the PR; with
`local-green` — an empty commit `gate: MAX-REVIEW: …` on the ticket's branch; in Silent mode — a line
`gate: MAX-REVIEW: …` at the end of the ticket file. The counts of rework rounds in section 3 do not
see these verdicts, and they do not see the rounds. `MAX-REVIEW: VERIFIED` — the merge goes on as
usual. `MAX-REVIEW: REJECTED` → `ticket block`, without a rework round (with `--waits owner` and
the question of skill `/worfy:max-review`, section 8): the ticket has had its rounds
in section 3. It is not merged, it leaves the wave as a `blocked` row with the reason "max-review
REJECTED" and the PR number, and its Act on group goes into the report and the ticket's result
section; whether to rework or merge it is the owner's decision. Without a human — the same, without a
question and without waiting, plus a line in the state file's list of what waits for the owner:
"max-review REJECTED — the owner's decision". A ticket without the line gets no max review unless the
owner asks for it.

**Local merge** (`local-green`). Every `VERIFIED` ticket is merged into the main branch of its
repository on this machine, one at a time, under the lock below. The steps, their doers and the block
are in skill `/worfy:ship-ticket`, step 11: the implementer puts its branch on top of the main branch
(the rebase is always the implementer's, in its own worktree — the orchestrator sends the branch back
through `SendMessage`, like a `DIRTY` PR); the orchestrator runs `gate full` there — exit code 0 and
the line `[gate] green (…)`; only then, under the lock, the ticket's documents are committed on the
ticket branch (Full mode) and the main branch is fast-forwarded to it in the same block, `MERGED=0` is
the proof. A red gate leaves no documents commit. Nothing is pushed.

Each step is status and merge as two commands; "no checks reported" is what `gh pr checks` prints
on a conflict, not a value of `mergeStateStatus`:

```bash
gh pr view <N> --json mergeStateStatus   # CLEAN, BEHIND — merge; DIRTY — conflict, rebase; BLOCKED, UNSTABLE — wait
gh pr merge <N> --squash
```

**Merge in turn across machines**. Another machine may merge into the same
main branch, and nothing here waits for it. Before each merge run `git -C <repo> fetch`. A base that
moved is no reason to rebase: a PR whose own head has its merge condition (CI green on that head, the
`review` mark, the Check marks) merges in state `BEHIND`, or when its base moved after its checks ran,
as it is — no rebase, no push, no new CI run for a fresh base. The CI run on the push to the main branch
checks the merged PRs together. A rebase is needed only on a conflict: `mergeable` `CONFLICTING` or
`mergeStateStatus` `DIRTY`. Then the implementer rebases the branch onto the fresh base in the ticket's
worktree and pushes it with a lease on the head the PR had before the rebase — `git push
--force-with-lease=<branch>:<headRefOid> origin HEAD:<branch>`, `<headRefOid>` from `gh pr view <N>
--json headRefOid` — so a push from elsewhere is not overwritten; then wait for CI again with the CI wait
block below (with `F workflow.ci` `batch`: `mergeable` again). One exception: when the base branch's
protection requires an up-to-date branch (`gh api repos/<owner>/<repo>/branches/<branch>/protection --jq
.required_status_checks.strict` is `true`), GitHub reports `BEHIND` and refuses the merge itself — rebase
then as on a conflict. PRs of a `wave-gate` set are not rebased (below): `wave-gate merge` checks that
each merge gives the tree it checked.

Wait for CI with one command in the background, not frequent polling: the Bash call has
`run_in_background: true` and `timeout: 7200000`, the turn ends, and the end of the command arrives as
a notification. In the foreground it would hold the turn, and the person's message with it: the guard
refuses it there. The command reached its limit, or the session died while it waited — start it again:

```bash
sha=$(gh pr view <N> --json headRefOid --jq .headRefOid)
id=$(gh run list --branch <branch> --limit 10 --json databaseId,headSha \
       --jq "[.[] | select(.headSha==\"$sha\")][0].databaseId")
if [ -z "$id" ]; then echo "NO RUN"; else
  gh run watch "$id" --exit-status --compact --interval 60; echo "EXIT=$?"; fi
```

No `tail` after that wait: what it prints every minute shows an Autopilot run that it is alive (a
background command silent for an hour stops the run). Of its output read the last lines only.

`NO RUN` is not red CI: the run has not been created yet, or the PR is `DIRTY` and GitHub will not
create one. Look at `mergeStateStatus`; on `DIRTY` a rebase is needed (the paragraph on conflicts
at the end of this section).

With `F workflow.ci` `batch` neither block above applies: there is no CI run to wait for, and
`mergeStateStatus` can stay `UNSTABLE` from checks of an older head. The merge condition is the
gate below plus `mergeable`:

```bash
gh pr view <N> --json mergeable --jq .mergeable   # batch: MERGEABLE — merge; CONFLICTING — rebase; UNKNOWN — ask again
```

**Lock on the main branch.** When several waves or workflows of one project run in parallel, every
merge and every documents commit to the main branch goes one at a time, under a shared lock. Take
it, merge or commit, and release it (on exit and on error too) in one background Bash call,
`run_in_background: true` with `timeout: 3500000` (under an hour: a background command silent for an hour stops an Autopilot run):
the turn ends, and the end arrives as a notification.
The call reached its limit, or the session died — look whether the merge or the commit is there
(`gh pr view <N> --json state`), and run the block again when it is not; a lock left behind is stuck
after 90 min, and the block takes it over:

```bash
L="$(git -C <repo> rev-parse --path-format=absolute --git-common-dir)/main.lock"   # the repository's shared path (see below)
until mkdir "$L" 2>/dev/null; do
  if [ -n "$(find "$L" -maxdepth 0 -mmin +90 2>/dev/null)" ]; then rmdir "$L"; fi   # older than 90 min — stuck; BSD and GNU find alike
  sleep 30
done; echo LOCKED
# merge or commit → push; then:
rmdir "$L"
```

The path is the repository's shared git folder, the same in every worktree of the repository and
for every session: the waves of one session, a wave of another session, and the merges of skill
`/worfy:gate-queue` all see the same lock. A scratchpad would not do — each session has its own,
and locks there do not see each other. The lock is seen only on its own machine: a session on
another machine does not see it and merges on its own: GitHub serializes the merges across machines,
and a merge that conflicts with what the other machine merged shows up as `DIRTY` (above).

**PRs with the cross-machine label** (`F cross_machine_gate`; exit code 4 or `null` — the project has
one machine, skip this paragraph and say so). With `F cross_machine_gate.role` `request` a PR with the
label `F cross_machine_gate.label` is not merged on this machine, whatever its gate says: in the wave
report it is "waits for the machine with `serve`", with its number. With `serve` such PRs are merged
by skill `/worfy:gate-queue` (section 1), before the wave, not here.

**People in the Pipeline.** With `awaiting-merge` the wave merges no PR, and with `human-review` no PR
whose review decision is not `APPROVED` (section 0): the ticket waits for people, and the wave goes on
without it. A ticket of several repositories is merged by people only (section 0).
