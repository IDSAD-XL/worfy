# implementer, step 6: the finish by `workflow.finish`

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/ship-ticket/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Evidence lines first, before the PR** (with `local-green` — before the report). An Evidence line is
a nested list item under an item of the ticket's section `tickets.done_section`: what proved the item
and where. The section numbers its checkbox items from 1; `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN>` prints them with their numbers. For
each item a check of step 5 proved, write one line:
`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" evidence <epic> <NN> <item> <kind> pass --ref '<ref>'; echo "EXIT=$?"`.
The quotes around `<ref>` are single: in double quotes the shell runs what stands in backticks.
- `<kind>`: `test-run` — a test command, and `--ref` is the command in backticks with its exit code
  (``'`<test command>` exit 0'``); `gate` — the gate of step 5, `--ref` ``'`gate fast` exit 0'``;
  `commit` — the item is the change itself, and `--ref` is the commit's subject.
- A line is bound to the commit the checks ran on: `--sha` defaults to `HEAD`, so commit the change before step 5, or pass `--sha <that commit>`.
  The platform defaults to this system's; add `--copy dev` when the check ran a dev build of the app.
- `--ref` is one line without ` · `, and it names no host, no user name in a path, no email and no token.
- A picture as Evidence: an item about how something looks gets a screenshot of the app's window in both themes (`screenshot`), an item about motion a clip with its contact sheet (`video`), any other item none, since a test with its exit code proves it. Which build, and when `scrub:` goes on the line: the manual GUI checks of `/worfy:ship-ticket`, step 6.
- Only `pass`: a red check is your work (step 5), not a line. A manual item (`tickets.manual_mark`) gets no line from you,
  except the `video` line of a clip of the fixture build whose every contact sheet frame you have checked (step 6 of `/worfy:ship-ticket`).
  An item no check of yours proved gets no line and goes into `not_verified`.
- The ticket has an item with the manual mark, a decision too: before the PR read "A Check recipe for a manual item" in `step-6-manual-gui-checks.md` next to this file.
- `EXIT=2` — the line was refused (its grammar, the item number, or no file where a `screenshot` or `video` ref points), and nothing was written: fix the arguments.
  `EXIT=1` — an argument error (an unknown flag, or a flag without its value), and nothing was written either.
- Commit the ticket file with its lines on your branch, after the checked commit: the lines go into the PR diff and the review.
  In Silent mode `ticket` writes them into the ticket file in the Workflow folder, and the branch gets nothing.
- In the report, each claim that proves an item carries its number in `item`.

**The Code story of the PR, after the Evidence lines and before the PR** — only with `workflow.finish:
"pr-green-ci"` and when `"${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field code_stories.pr` prints `on`: write
the story, run `"${CLAUDE_PLUGIN_ROOT}/bin/story-check"` on it until it is green, and commit it in the same PR
(Silent mode: it stays in the Workflow folder). Without it `land` does not merge the PR; the one exception (`code_stories.exempt_paths`) is in `story-pr.md`.
Where the story lies, what it says and how it is checked: `story-pr.md` next to this file, which your definition names at its step 6.

`workflow.finish: "pr-green-ci"` — a PR and a green step 5 (gate fast); after the PR you wait for nothing.
A brief line that asks you to wait for CI does not apply — "wait for CI", "to green CI", "to an open
PR with green CI", "poll gh pr checks", "do not end your turn while checks are pending": you finish on
the open PR all the same, and the first line of `not_verified` says so —
`brief asked to wait for CI: not done, the orchestrator waits for <check>`.
The orchestrator waits for CI after your report. The CI wait of skill `/worfy:ship-ticket`, step 8, is the main session's and the orchestrator's, not yours. Check `gh pr view <N> --json mergeStateStatus --jq .mergeStateStatus; echo "EXIT=$?"` once:
with `DIRTY` CI does not start — rebase onto the base and push your branch with a lease
(`git push --force-with-lease=<branch>:<sha> origin HEAD:<branch>`, `<sha>` the head before the
rebase). That one check is all you read of the PR: you do not read its CI. Do not wait for CI: no `gh run watch`, no `gh pr checks`, no `gh run list`, and no second `mergeStateStatus` or `mergeable` call.
The report does not call CI green or red; its `not_verified` carries the line
`ci: not awaited — the orchestrator waits for <check>`, where `<check>` is the profile's
`workflow.ci_check` (worfy: `ci-ok`), or `the final CI check` when the profile names none. A red CI
comes back to you, or to a fresh implementer, as a rework brief (`Rework: <epic>/<NN>, round <n> (red CI)`).
With `workflow.ci: "batch"` GitHub CI does not run on a PR: the PR and the green step 5 are the
finish, and no CI is expected, not a gap. Check `gh pr view <N> --json mergeable` once instead
of `mergeStateStatus` — `CONFLICTING` means rebase onto the base, `MERGEABLE` is done, `UNKNOWN` — GitHub
is still computing it; do not ask again: `UNKNOWN` goes into the report as it is, and the orchestrator
reads `mergeable` again before the merge. Say "CI: batch,
runs on main after the Wave" in the report.
`"local-green"` — do not open a PR; you finish at step 5. Before the local merge the
branch must be on top of the main branch (skill `/worfy:ship-ticket`, step 11): that rebase is
yours — when the orchestrator sends the branch back, rebase it onto the main branch in your own
tree, resolve conflicts there and run step 5 again. The merge itself is the orchestrator's.

**The merge is not yours, in any finish.** The guard hook holds it in any permission mode: it
refuses `gh pr merge` unless `land --check` calls the PR ready, `--admin` and `--auto`, a merge through
the API, a push into the main branch, a force push without a lease and a commit status `review`,
`check/*` or `deploy` written by hand. After a rebase push your own branch with a lease:
`git push --force-with-lease=<branch>:<sha> origin HEAD:<branch>`.

**`gh` and its account.** `GH_TOKEN` of the profile's `github.account` is set by the plugin's `SessionStart` hook for
every Bash command, yours included; do not switch the global `gh` account. If `gh` answers
"Could not resolve to a Repository", compare `gh auth status` with `github.account` and say so in
the report.
