# epic-wave, How to resume a wave

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**A new session starts with the brief.** A session that worfy Autopilot or the owner starts for a
wave (section 5, "Report, brief, stop") runs, as its first command, before any other reading:

```bash
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/wave-brief" <epic>); echo "EXIT=$?"
```

It prints, in a few thousand tokens: the Stage line; what the last wave merged and the last `LAND=`
line of each state file of `land` that the saved brief names; the tickets that are claimed or blocked
and what they wait for (`Waits:`, the reason, the PR), and the open ones in work on a branch or in
an open PR; the epic's open PRs with their head, labels, marks (`review`, `check/<name>`) and CI; the
next wave (the open tickets not in work whose every blocker is done); and the run folder with the decision log. Read it instead of the previous session's
transcript. A `land` whose PRs wait is run again on the same state file (section 4). The blocks
below answer what the brief does not: the status on a ticket's branch and its worktree, a rework
round, a narrow round.

In Silent mode the status is one, in the Workflow folder, and a ticket names its branch in the `Branch:`
line: the wave is read from those lines, not from the `<epic>/*` branches. `<repo>` is the main
checkout; a ticket with a `Repo:` line is looked up in that repository, and a ticket with several
`Repo:` lines in each of them — a row per repository, `in <its name>` after the branch's state:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@"; }
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/epic-status" --json) \
  | jq -r '.tickets[] | select(.epic=="<epic>" and .state!="open") | [.num, .state, (.branch // "-")] + ((.repos | length) as $k | (.repos // [.repo // "-"])[] | [., (if $k > 1 then " in " + . else "" end)]) | @tsv' \
  | tr -d '\r' | while IFS=$'\t' read -r n st b r at; do
      d=<repo>; [ "$r" = - ] || d=$(F _resolved.repos | jq -r --arg r "$r" '.[] | select(.name==$r) | .path' | tr -d '\r')
      if [ "$b" = - ]; then w="no Branch: line"
      elif git -C "$d" rev-parse --verify -q "refs/heads/$b" >/dev/null; then w="local branch"
      elif git -C "$d" rev-parse --verify -q "refs/remotes/origin/$b" >/dev/null; then w="on origin only"
      else w="no such branch"; fi
      printf '%s\t%s\t%s\t%s%s\n' "$n" "$st" "$b" "$w" "$at"
    done
```

With `pr-green-ci` the ticket's PR is `gh pr list --head <branch> --state all` (a ticket of several
repositories: run it in each checkout, `cd <checkout> && gh pr list …`; its `PR: <repo>#N` lines name
the PRs already opened); with `local-green` its
verdicts are the `gate:` lines of its file. The rest of this section reads the same, with "the ticket's
branch" meaning that branch. In Full mode:

`ticket claim` runs in the implementer's worktree, and the status lives on its branch:
`epic-status` on the local main branch does not see it. The state of the wave is read from
branches, PRs and worktrees (branches — the `F tickets.branch` template with everything after
`<epic>/` replaced by `*`; below — for `<epic>/<NN>-<slug>` and `<epic>/<NN>`):

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/preflight" --epic <epic>; echo "EXIT=$?"   # or the minimal preflight from section 1
for b in $(git for-each-ref --format='%(refname:short)' "refs/heads/<epic>/*" "refs/remotes/origin/<epic>/*"); do
  "${CLAUDE_PLUGIN_ROOT}/bin/epic-status" --json --ref "$b" | jq -c '.tickets[] | select(.epic=="<epic>" and .state!="open")'
done                                            # or "${CLAUDE_PLUGIN_ROOT}/bin/epic-board" — a snapshot across all branches
git worktree list | grep -F "[<epic>/"          # parallel: worktrees: a tree by its branch, not its folder
```

A ticket with `state: "work"` and no worktree (with `single` — no commits on its branch) — the
implementer never started: dispatch it again. A worktree without a PR — the implementer stopped
before step 8: handle it as a rework round of section 3 — `SendMessage` to the agent if it is live,
else a fresh agent with `isolation: "worktree"`; a new agent in its own tree cannot check out a
branch the old tree holds. A branch the early review pushed without a PR (a last report
`early_review: <branch> <sha>`, section 3) is no stop before step 8: with no `EARLY:` verdict yet,
start the early reviewer on that head; with one, send it to the implementer as section 3 says. An open PR — the ticket waits for
the gate (section 3); count rework rounds by the PR comments. A `NARROW:` comment means the narrow
round has been given; the last `NARROW: VERIFIED` or `NARROW: REJECTED` is the ticket's verdict,
and with no such verdict yet the narrow round's gate is ahead. A ticket marked `Risk: high` whose PR
has no `MAX-REVIEW:` comment gets `/worfy:max-review` before its merge (section 4); otherwise the last
`MAX-REVIEW: …` comment is its verdict. An open PR with `VERIFIED` waits for what the Pipeline puts
before the merge (section 0): its Checks — the block of "Checks before merge" says which mark is
missing — or people. A merged PR while `state` is not
`done` — the documents PR is still ahead (section 4, item 4); with `deploy` in the Pipeline, first the
block of "Deploy before close": `DEPLOYED=none` keeps the ticket open.

With `local-green` there is no PR, and the state is read from the `gate:` commits on the ticket's
branch: no last `gate: VERIFIED` — run the gate (section 3); if it is red, the implementer has not
finished — continue `/worfy:ship-ticket` on that branch up to a green step 6. `gate: VERIFIED`
exists but `state` is not `done` — the documents commit on the ticket branch and the local merge are
still ahead (section 4; `git merge-base --is-ancestor <branch> <main branch>` says whether the merge
happened). `state` is `done` on the branch, but `git merge-base --is-ancestor <branch> <main branch>`
gives 1 — the merge is still ahead and the ticket is not closed: the documents commit was made and the
fast-forward did not follow (a session break, a failed merge); run the merge block again (`/worfy:ship-ticket`,
step 11, step 3) — it does not commit the documents a second time. Rework rounds — the number
of `gate: REJECTED` commits. A `gate: NARROW:` commit means the narrow round has been given; the
last `gate: NARROW: VERIFIED` or `gate: NARROW: REJECTED` is the ticket's verdict.
A `gate: MAX-REVIEW: …` commit is not a gate verdict: it does not restart the gate, and "the last
`gate: VERIFIED`" above is read past it. A ticket marked `Risk: high` without such a commit gets
`/worfy:max-review` before its merge (section 4); otherwise the last `gate: MAX-REVIEW: …` commit is
its verdict. The block prints both — Full mode only, where the verdicts are commits (`git log` lists
the newest commit first):

```bash
log=$(git -C <repo> log --format=%s <base>..<branch>)
echo "GATE=$(grep '^gate: ' <<<"$log" | grep -v '^gate: MAX-REVIEW:' | head -n 1)"
echo "MAX-REVIEW=$(grep -m1 '^gate: MAX-REVIEW:' <<<"$log")"
```

In Silent mode the verdicts are the `gate:` lines at the end of the ticket file in the Workflow folder
(section 3), and the newest line is the last one, so the same rule reads the file from its end
(`<ticket file>` — the path found as in section 3, `f=$(ls …/<epic>/issues/<NN>-*.md)`):

```bash
f=<ticket file>
echo "GATE=$(grep '^gate: ' "$f" | grep -v '^gate: MAX-REVIEW:' | tail -n 1)"
echo "MAX-REVIEW=$(grep '^gate: MAX-REVIEW:' "$f" | tail -n 1)"
```

Then — from section 1: the preflight is idempotent.
