---
name: epic-wave
# shortcut: accepts the old Russian token, remove after the next release
description: Use on "tickets NN, NN of epic X", "Ticket-ы NN, NN эпика X", "волна N эпика X", "run wave N of epic X", "прогони волну N эпика X", or to resume a wave after a session break. Runs that wave of tickets.
---

# Run a wave of an epic

`/worfy:ship-ticket` carries one ticket; this skill does the dispatch, the gate and the merge. A
wave is the tickets of one epic that do not block each other; implementer agents write the code.

Everything project-specific comes from the project profile (contract:
`${CLAUDE_PLUGIN_ROOT}/profiles/README.md`). Below, `<repo>` is the project root; `F <field>` is
short for `"${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field <field>`.

**Harness paths in profile values.** A profile value that starts with `~/.claude/bin/` is read as `${CLAUDE_PLUGIN_ROOT}/bin/` followed by the rest of the value.
Schema-1 profiles may still carry such values; they point into the frozen pre-plugin Harness, so run
the plugin's copy instead. The Harness's own scripts — `ticket`, `epic-status`, `preflight` — are
not profile facts: they are always called from `${CLAUDE_PLUGIN_ROOT}/bin/`. A bare skill name in `workflow.ticket_skill` (`ship-ticket`) means
`/worfy:ship-ticket`. Placeholders inside profile values (`<epic>` — the epic, `<NN>` — the ticket
number, `<slug>`, `<branch>` — the branch, `<ticket-name>` — `<NN>-<slug>`, `<review-target>` — what
is reviewed, `<file>` — a test file) are part of the profile contract: substitute them as written.

## 0. Profile

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --name; echo "EXIT=$?"
```

- `0` — work by the profile.
- `3` — the project is not registered or has no profile. **Stop**: tell the user "project <repo>
  is not registered — there is no profile, nothing to run the wave by" and offer to create a
  profile (`${CLAUDE_PLUGIN_ROOT}/profiles/README.md`, the section on a new project). Do not guess
  commands.
- `1`, `2` — the registry or the profile is broken, or the path is wrong: stop, pass the stderr
  message to the user.

A step that depends on a field runs only if the field exists. Exit code 4 or a printed `null` —
the step is skipped, and that is said in words ("production check skipped: the profile has no
`deploy`"), not silently.

**Language.** The report to the user and the briefs to agents are in `F language.reports`.
Everything the team sees — commit messages (WIP and `gate:` ones too), the PR title and
description, PR comments (the verdicts `VERIFIED` / `REJECTED` with their list), code comments — is
in `F language.team`. Project documents (ticket files and the ticket's result section, the epic
spec, ADRs, the state file, lessons) are in `F language.docs` (`en` when the profile does not set it).

Two fields set the shape of the wave:

- `F parallel` — `worktrees`: implementers run in parallel, each in its own worktree; `single`:
  the wave's tickets go **one at a time** in the main checkout `<repo>` — the next implementer
  starts when the previous ticket has passed the gate (section 3) and has been merged — with
  `pr-green-ci` its PR (section 4, items 1–2), with `local-green` locally (section 4, "Local merge",
  `MERGED=0`). The merge happens inside the per-ticket loop, while the production check and the
  documents happen once at the end. No worktrees are created.
- `F workflow.finish` — `pr-green-ci`: PR, CI, merge, production; `local-green`: there is no PR and
  no production check; a ticket finishes when the local `gate full` is green and its branch is merged
  locally into the main branch of its repository (section 4, "Local merge"). With `single` each next
  ticket's branch is created from the main branch after the previous ticket's local merge.
- `F workflow.ci` (with `pr-green-ci`) — `pr`, also when the field is absent: CI on every PR head
  is a merge condition, as everywhere below; `batch`: CI does not run on PRs and is
  not a merge condition — a PR merges on its gate when `mergeable` is `MERGEABLE`, and CI runs once
  on the main branch after the wave is merged (section 4, "Batch CI on the main branch"). Every place
  below that waits for CI on a PR says what changes with `batch`.

**The Pipeline** — `F _resolved.pipeline`: the Stages a ticket goes through, in order.
Without `workflow.pipeline` in the profile it is the default — `queued`, `implementing`, `ci`,
`agent-review`, `gate-merge`, `closing`, `done` — and the wave goes as written below. Read it with
the profile; the block prints one Stage per line, a Check with its name (`check windows`):

```bash
set -o pipefail; "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field _resolved.pipeline | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { for (const t of JSON.parse(s)) console.log(t.kind + (t.name ? " " + t.name : "")) })'; echo "EXIT=$?"
```

`queued`, `implementing`, `ci`, `closing` and `done` change nothing below: CI stays as
`F workflow.ci` says. The other Stages:

- `agent-review` — the review by agents (section 3) runs where the Pipeline puts it. After `ci` (the
  default, worfy): on the PR, as section 3 says. Before `ci` (a project whose PR hands the work to
  people, such as a Silent mode project reviewed by its team): on the ticket's branch, before any PR —
  the brief tells the implementer to stop after its checks (`/worfy:ship-ticket`, step 6) and open no
  PR; the review mark goes on the branch's head (in Full mode the branch is pushed first, without a
  PR: the mark is a commit status); after `review success` the orchestrator asks the implementer
  through `SendMessage` to open the PR from that same head (step 8). No `agent-review` in the Pipeline
  — no review by agents: section 3 is skipped, and the report says so ("no review by agents: the
  Pipeline has no agent-review"); the merge waits for the other Stages only.
- `check` — Check «<name>»: a PR merges only while its head carries the mark `check/<name>` `success`
  or `skipped`, for every Check of the Pipeline (section 4, "Checks before merge"). Which PRs need
  the check is the project's rule (`rules.md`); the wave waits for the mark, not for the rule. With
  no `check` Stage in the Pipeline the platform PRs still wait: those the project's rules send to
  another platform's verdict go into `PLATFORM=(…)` and merge the old way after that verdict
  (section 4, "Gate before merge").
- `human-review`, `awaiting-merge` — people. With `human-review` the wave does not merge a PR before
  its review decision is `APPROVED` (`gh pr view <N> --json reviewDecision`); with `awaiting-merge`
  it never merges: people do. Such a ticket stays `claimed` with its PR open, the wave goes on without
  it, and its report row says whom it waits for (section 5): it is not `blocked`.
- `release` — a ticket over several repositories waits until each of its `Release:` lines is out: the
  team makes the release, the orchestrator only notices it (`/worfy:ship-ticket`, step 9).
- `gate-merge` — the merge by the orchestrator, section 4 (`F workflow.merge`, `F workflow.merge_gate`).
- `deploy` — after the merge the ticket is not closed (`ticket done`) until its merge commit is
  deployed (section 4, "Deploy before close").

**Silent mode** — `F _resolved.mode` prints `silent`. The rules are in skill `/worfy:ship-ticket`,
section 0: the workflow files live in the Workflow folder `F _resolved.workflow_folder`, and branches,
commits, PRs and code comments carry no trace of the workflow. For the wave that means: the statuses go
straight into the Workflow folder (`ticket` from any directory), a ticket's branch is the `Branch:` line
of its file, there is no documents PR or documents commit in the repository (section 4, item 4), and in
a project of several repositories each ticket works in the repository of its `Repo:` line (paths —
`F _resolved.repos`; a ticket with several `Repo:` lines — the next paragraph). Every brief, verdict
and PR comment that reaches the repository or GitHub follows the same rule; the briefs to agents are
not published and may name the ticket.

**A ticket of several repositories** — more than one `Repo:` line; the order of the lines is the
order of merge, the library first and its consumers after it. Such a project runs `parallel: single`
and its people merge (`F workflow.merge` `null`): there is no `parallel: worktrees` and no `land`
across several repositories.
- The brief: `Repository:` is the common directory above the repositories; the worktree line says
  "main checkouts <path>, <path>, no worktree, branch <branch> in each". The ticket holds every one
  of those checkouts: the next ticket starts after it, as with `single` always. The implementer's
  rules are in skill `/worfy:ship-ticket`, file `implementer-silent-mode.md`, "A ticket of several
  repositories".
- The gate fast runs in each checkout: each repository has its own gate entry.
- One review verdict for the ticket (section 3), on the set of heads of all its branches. The
  verifier gets the diff of every repository (`git -C <checkout> diff <base>...<branch>`) and checks
  each and the seam between them: the calls match the library's API, and the library change is
  backward compatible, so each PR is safe on its own after its merge and release. The `review` mark
  goes on the head of each branch (`ticket mark … --sha <head>` once per repository). A new head of
  any branch takes the verdict off the whole ticket; the new review looks at the delta and the seam.
- After `review success` the orchestrator asks the implementer for the PRs: opened together, in the
  order of the `Repo:` lines, each recorded with `ticket pr <epic> <NN> <repo>#<N>`. The consumer's PR
  is a draft while its `Release:` line waits. No PR names or links another one: the PRs are tied
  together only by the ticket file in the Workflow folder.
- CI, the release, the merge by people and a ticket merged in some of its repositories — skill
  `/worfy:ship-ticket`, step 9, "A ticket of several repositories". Its report row names its PRs with
  their repositories, how many are merged (`1/2 merged`) and, while a `Release:` line waits,
  `waits for release <version>`.

Project pitfalls and what each `BLOCKED` reason of the preflight means are in the profile's
`rules.md` (`"${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --rules`); read it once, before the plan.

## 1. Preflight

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-1-preflight.md` at this step and follow it: the step is all there.

## 2. Dispatch

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-2-dispatch.md` once the preflight answers `GO`, before any agent this skill starts (the scout of section 1 too; in a resumed wave an early reviewer, a verifier or a rework round), and follow it at this step: the step is all there, with "Model and effort" of every agent, the questions and stops for the owner, and the manual items that do not block a close.

## 3. Verification gate

Only with `agent-review` in the Pipeline (section 0); without it this section is skipped and the
report says so. With `agent-review` before `ci` there is no PR yet: the verifier works on the
ticket's branch, the checks of the PR below wait for step 8, and the review mark goes on the
branch's head. A ticket of several repositories gets one verdict on the heads of all its branches
(section 0, "A ticket of several repositories").

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-3-verification-gate.md` before the dispatch, for "Gate depth" (the `depth` argument, `F review.depth.wave`, the price to say), and follow it when an implementer reports or a small ticket in `eco` is ready, before the review mark and the verifier: the early review, the CI of the head, the review mark, the depth of the gate, what the verifier checks (a UI ticket's screenshots too) and where a verdict is recorded (the rounds of a resumed wave are counted there).

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-3-findings-and-rework.md` when the verifier answers, before its verdict is recorded, and before any agent is sent back to a ticket (an `EARLY:` verdict, a red CI before the verifier, a red check, a small ticket handed over in section 2, a red report of the other machine in section 1, a rework round of a resumed wave): the four groups of findings, the recorded verdict and its two report lines, the rework round and its brief, the second gate round and the narrow round, with a human and without.

## 4. Merge by policy

Items 1–3 — only with `pr-green-ci`; with `local-green` — the local merge below instead of them, then
item 4.

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-local-merge-and-queue.md` before the first wait for CI (section 3 waits before the verifier), before any merge, and once a ticket is `VERIFIED` in a wave that merges nothing: the max review of a risky ticket, the local merge (`local-green`), status and merge as two commands, merges in turn across machines, the CI wait block, the lock on the main branch (a documents commit takes it too), PRs with the cross-machine label, people in the Pipeline.

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-checks-before-merge.md` once the first PR is `VERIFIED` (no `agent-review` in the Pipeline: once its CI is green), whoever merges it (`land`, the orchestrator, the other machine, or people with `awaiting-merge`), and, with a `check` Stage, before any answer of a Check is read: "Checks before merge" (who sets the marks, another platform's check, a check a CI runner may answer, the block that names the `ready` PRs) and "Gate before merge" (`F workflow.merge_gate`).

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-land.md` before the first merge of a PR with `F workflow.ci` `pr` and no `F workflow.merge_gate`, and before that when a docs flush (sections 1 and 5) ends with another code than 0 or holds an entry: "Merge with land" (what `land` does, the docs queue, the state file and its block) and "The Evidence lines of the close".

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-code-story.md` once the state file of `land` is written, before its first run, in Silent mode too (there the orchestrator appends the step after the run, before `ticket done`): "The review step of the Code story" and "The epic story".

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-land-run-and-set.md` before each first run of `land` in a session (a resumed wave's run on an old state file too), in Silent mode before `ticket done`, whoever merged (its Evidence lines), and with `merge_gate` `"each"` or `"wave"` or any gate full of one PR (section 1 runs one with `request`, before the dispatch): `land`'s command, output and exit codes, the set of the wave's PRs, a locked screen, the gate full block of one PR, the state file of the set, `wave-gate check` and `wave-gate merge`.

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-push-run-and-batch-ci.md` before the first merge of a PR with code, and as soon as a push run on the main branch is red, after the last merge too: "A red push run on the main branch" (`F workflow.ci` `pr`), which holds the merges; with `batch`, "Batch CI on the main branch" after the wave's last code merge and "A run that goes with the batch CI run".

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-4-order-deploy-and-documents.md` before the first rework round or wait for CI (a conflict with the base, `mergeStateStatus`), before the first merge, and in a wave that merges nothing (`awaiting-merge`, every ticket rejected or stopped) before section 5, and follow it to the end of the step: items 1–4 (the order of merges, serial merges, the production check, the documents PR or commit with the ticket statuses and the state file), "Deploy before close", a conflict with the base and the cleanup after the merge.

## 5. Report

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-5-report.md` at this step, and before the wave stops for any other reason (the owner stops it, an error it cannot get past, an Update of worfy), and follow it: the step is all there, with the end marker of the log (`wave-finished`, `stopped: …`), the saved brief and the status block.

## How to resume a wave

Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/step-resume.md` first of all, before any other step file, when a new session starts for a wave or a wave is resumed after a session break, and follow it: the procedure is all there.
