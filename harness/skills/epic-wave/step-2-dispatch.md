# epic-wave, section 2: Dispatch

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**Questions for the owner do not stop the wave.** A fork the owner decides, in the middle of a
wave: pick the recommended option and record it in the ticket's result section and in the state
file's list of what waits for the owner as "decided without the owner,
confirm" (in the docs' language). `AskUserQuestion` —
only when the wave cannot continue without an answer; in a Session without a human (worfy
Autopilot) it is declined automatically.

**A ticket stopped for the owner's answer is `blocked` at once.** The wave stops a ticket for the
owner when no option is the orchestrator's to pick (money, deleted data, an irreversible step, a
direction nobody recorded) or when only the owner can clear what holds it, such as an open issue.
The orchestrator then runs, right away — once the ticket's implementer has ended its turn (its
report came, or it was stopped), so nothing else writes in its worktree —
`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" block <epic> <NN> "<reason>" --waits owner` and either
`--question "<the question, whole>?" --option "<option> (recommended)" --option "<option>"` or
`--action "<what to do, and where>"`; `<reason>` names what holds the ticket (the issue, the
decision). Without `--question` or `--action` the block is refused. A ticket that waits for a
release, a date or the owner's later word and asks nothing now is blocked without `--waits`;
worfy Autopilot ends its epic on it as on `Waits: owner`, and a run over a queue goes on.
It does not stay `claimed`: worfy Autopilot counts a `claimed` ticket as stuck and spends its
continuations on it, while a `blocked` ticket with `Waits: owner` shows as waiting for the owner.
The rest is that of any other block: a line in the state file's list of what waits for the owner,
a `blocked` row in the wave report (section 5), and the same `ticket block` in the documents PR
(section 4, item 4). Once the owner answers, the ticket is claimed again and goes on in the wave.
A ticket whose PR waits for People in the Pipeline (`human-review`, `awaiting-merge`, section 0)
stays `claimed`: this rule does not cover it.

**Where the owner-stop status is written.** worfy reads the main branch with the committed ticket
branch of each worktree laid over it, and a branch never undoes `blocked` or `done` of the main
branch. So:
- The block: in the ticket's own worktree, committed on the ticket's branch with only the ticket
  file, `git -C <worktree> commit -m "<message>" -- <ticket file>`, where the claim is ("How to
  resume a wave"); a push is not needed. A block left uncommitted, or written in the
  orchestrator's own tree, stays invisible until the documents PR merges, and Autopilot goes on
  sending continuations. A ticket with no worktree (not dispatched yet, or its worktree removed)
  gets the block on the main branch, the way the documents PR carries statuses.
- The owner's answer: `ticket claim <epic> <NN>` in the ticket's worktree, committed the same way.
  When the main branch already says `blocked` (the documents PR merged the block, or the ticket had
  no worktree), the main branch gets the answer too, by the same documents path: `ticket claim`
  when the ticket goes on in its worktree, `ticket open` when it has none, so that a later wave
  takes it (a wave takes only `open` tickets, section 1).
- An open PR: the status commit moves the PR's head at its next push, inside the tickets root
  only. `land` takes such a head and carries the `review` mark over from the verified head (section
  4, "Merge with land"); CI runs again on it, and `check/<name>` marks are never carried: the
  orchestrator sets them again on the new head (section 4, "Checks before merge").
- Silent mode (section 0): `ticket block` and `ticket claim` from any directory are enough; the
  status goes straight into the Workflow folder, with no commit.

**A manual item that waits only for the owner's look does not block the ticket.** A manual item
whose `needs:` line names a Stable copy (`mac stable`, `windows stable`) and whose step is only the
owner's look is no stop for the owner: once the ticket's PR is merged, the ticket gets `done`, like
any other, when each of its other open items is one of these:
- a step of the orchestrator's own that prepares the owner's look (open a screen, switch a theme);
- a failed item whose rework ticket exists: that ticket carries it;
- an item of the implementer's (a test, a screenshot, a line of a document) without an Evidence
  line on the merged PR: the ticket's result section gets one line for it, `Item <n> — pending
  evidence, PR #<N> merged`;
- an old line about the owner's look without the manual mark: it gets the mark and its `needs:`
  line first, so that `epic-status --manual-open` and the Acceptance view show it.

No item turns invisible. The item stays `[ ]` until an `owner-check` line ticks it, and the weekly
Card (section 5) brings it to the owner. Still `blocked`, whatever its `needs:` line says: a step
the owner performs (sign-in, real accounts or data, consent, other people's work such as
colleagues' PRs), a question only the owner decides (money, deleted data, an irreversible step),
and an item without which the next ticket cannot start.

Agent `worfy:implementer` (`subagent_type: "worfy:implementer"`), name `impl-<NN>`, in the
background: steps `F workflow.implementer_steps` of the skill `F workflow.ticket_skill` up to the
finish `F workflow.finish` (a PR and a green gate fast, or locally green checks); the merge stays with the
orchestrator. The implementer does not wait for CI: after its report the orchestrator waits for the
project's final CI check (for example `ci-ok`) on the PR head, the Pipeline stage `ci`. The order of work and the report format are set in the agent definition; the brief
does not repeat them.

**The brief does not ask for CI.** No brief line tells the implementer to wait for CI or to finish
"with green CI": no "wait for CI", no "to an open PR with green CI", no "poll gh pr checks", no "do
not end your turn while checks are pending" — the agent definition makes such a line void, and an
implementer that polls CI sits idle for hours past its prompt cache. The brief promises no e2e or
CI result either: the implementer sees the e2e and the CI of its PR only in a rework round (section
3), when the orchestrator sends it the failing job.

**The first round starts in its own tree, as a rework round does.** With `parallel: worktrees` the
orchestrator launches every implementer, the first round too, with the Agent parameter
`isolation: "worktree"`: Claude Code gives the agent a fresh tree of its own under
`.claude/worktrees/`, and the agent never calls `EnterWorktree` — Claude Code refuses that tool to a
subagent started at the repository root. The brief's first line names that tree and the branch:
`Worktree: your launch tree (isolation "worktree") — git checkout -b <branch> <base>`, where
`<branch>` is `F tickets.branch` with the ticket's values and `<base>` is `F worktree.base` as it
stands (`origin/main`: already a remote branch, never `origin/` before it). When only the
profile command `F worktree.implementer` names the branch, the brief takes the branch name from it,
never its path or its `git worktree add`.

**Model and effort.** Every agent this skill starts gets the Agent parameters `model` and `effort`
of its role, `F agents.<role>.model` and `F agents.<role>.effort`, where `<role>` is implementer,
scout, verifier (agent `worfy:reviewer` with the lens "implementer's report") or reviewer (the
other reviewers and the sceptics). The argument is `<NN> model <sonnet|opus>` or
`<NN> effort <low|medium|high>` after the list of tickets; it and the owner's word
(`Ticket <NN> — opus`) set every agent of that ticket. The order of the sources, the default, the
values that are not passed and the `Model:` report line are those of `/worfy:ship-ticket`, step 7,
paragraph "Model and effort".

A small ticket in `eco` (section 1) gets no implementer: the orchestrator does it itself, in a
worktree of its own by `F worktree.implementer`, by the steps `F workflow.implementer_steps`, and
gives the verifier the fields of an implementer's report (commands with exit codes, claims, what
was removed). Its row of the plan names `orchestrator` in the "Who" column. Right after
`git worktree add` the orchestrator enters that worktree with `EnterWorktree` (the `path` of the
worktree): the PreToolUse check on Edit and Write lets edits only into the session's worktree.
Before any push or PR — after its local checks and a local commit — the orchestrator checks the
diff of the small ticket against the cases where `full` is required (section 1). No match: it goes
on to the finish `F workflow.finish`, returns with `ExitWorktree` (`action: "keep"`) and starts the
verifier; the worktree stays for the gate and the merge. On a match nothing is pushed and no PR is
opened: the orchestrator returns with `ExitWorktree` (`action: "keep"`), and the ticket goes to an
implementer the way a rework round does (section 3): `git worktree remove <worktree>` only, the
local branch stays, the agent starts with `isolation: "worktree"`, and its brief is the rework
brief with `Findings: none — a small ticket handed over: <the case>`, the line
`PR: none — open it (ship-ticket, step 8)` (with `agent-review` before `ci` in the Pipeline,
section 0: `PR: none — stop after step 6 with the branch pushed, the review by agents comes first`;
with `local-green`: `PR: none`), the line
`Worktree: your launch tree (isolation "worktree") — git checkout <branch>` (the local branch, not
pushed) and the line `Start from the orchestrator's commit: review it, add the tests the change
needs, run the checks and carry the ticket as far as the PR: line says.`, never the
`Worktree:` line of the first brief (its `git checkout -b` makes a new branch). The report line of the ticket is
`Agents: full — <the case>`, for example `Agents: full — destructive action`.

- `parallel: worktrees` — one agent per ticket, all in one message, each with
  `isolation: "worktree"`. `F worktree.root` must lie under `.claude/worktrees/` of the repository:
  that is where Claude Code makes the isolation trees, and the guard lets an implementer subagent edit
  only in its own tree there. A root outside the repository
  (`<HARNESS_HOME>/worktrees/<project>/`) is not supported yet. The plugin registers no `WorktreeCreate` hook (`hooks/worktree-create.sh`
  is an unregistered draft, never probed through the plugin).
- `parallel: single` — one agent at a time; the next one after the gate (section 3) and the merge of
  the previous one: with `pr-green-ci` its PR (section 4, items 1–2), with `local-green` the local
  merge (section 4, "Local merge", `MERGED=0`).

```
Worktree: your launch tree (isolation "worktree") — git checkout -b <branch> <base>
        # <base> = <F worktree.base>; <branch> = <F tickets.branch>, its <epic>, <NN> from the ticket
        #   (worfy: <epic>/<NN>)
        # with single: "main checkout <repo>, no worktree, branch <F tickets.branch>
        #   from the base" (with local-green — from the main branch after the previous ticket's local merge)
        # Silent mode: <branch> is a branch named by the change (ship-ticket, step 2), recorded with
        #   ticket claim <epic> <NN> --branch <branch>; Repository: the repository of the ticket's Repo: line
        #   (several Repo: lines: "main checkouts <path>, <path>, no worktree, branch <branch> in each", section 0)
Goal: <one sentence from the ticket>
Repository: <repo>                           # the agent runs profile -C with this path
Ticket: <F tickets.path for NN>; spec: <F tickets.spec>
Base: <base line from the preflight>
Files: <exact list>
Numbers: ADR-<NNNN> — create <F numbering.adr.dir>/<NNNN>-<slug>.md, as a placeholder first;
        migration — <F numbering.migrations.generate> on top of the base      # or "no numbers"
Wave neighbours' files (do not touch): <NN>: <files>; <NN>: <files>
Scratchpad: only your own subdirectory <scratchpad>/impl-<NN>/; do not run other agents' scripts from the scratchpad
Write to ~/.claude: allowed | forbidden   # real Claude Code / Agent SDK writes transcripts to ~/.claude/projects
Temporary HOME: yes | no                    # yes — the checks and the gate run with HOME in a temporary folder, by the recipe below
GUI checks: yours | not yours                  # "yours" — to at most one agent of the wave at a time
Browser roles: <the ticket's Roles: line> | Default   # Browser profile names; Default without the field
```

The brief always fills the "Write to ~/.claude" line: running real Claude Code or the Agent SDK in a
test writes transcripts to `~/.claude/projects` even if the ticket's code writes nothing there, and
without an explicit answer the implementer either breaks the ban or silently skips the check. Test
runners run once only, never in watch mode (vitest — `vitest run`): a watch process never exits,
and the agent hangs. Manual GUI checks (rules — skill `/worfy:ship-ticket`, step 6) — at most one
agent at a time across the whole wave: the next agent gets "yours" in the "GUI checks" line only
after the previous one has reported.

**Browser checks** (worfy: a session with the `worfy-browser` MCP tools). The agent checks the
acceptance criteria a person would check in the project's web pages in a Browser, once under each
role (agent `worfy:implementer`, "Browser checks"); the result is the problems found and Playwright
tests for them, not a Browser run in CI. The "Browser roles" line copies the ticket's header field
`Roles:` (for example `Roles: admin, user`) as it is: a role is the name of a Browser profile. A
ticket without the field gets `Default` — one check under the profile named `Default`. Never infer
roles from the ticket's list of what "done" means. An agent in Autopilot sees only the profiles the
user marked "Available to Autopilot", and never signs in: a role it cannot check comes back in its
report's `sign_in_needed`. The agent opens each Browser for its ticket (`browser_open` with
`ticket: "<epic>/<NN>"`, required in Autopilot), so the Browser is in that ticket's Family. Browser
checks are not the manual GUI checks above: they need no person's
screen and no one-agent-at-a-time queue; worfy's limit of Live Browsers bounds them.

The verifier's brief (section 3) carries the same
"Scratchpad", "Write to ~/.claude" and "Temporary HOME" lines: the gate runs tests and `gh` too.

The brief always fills the "Temporary HOME" line too. `yes` when the tests or checks of the ticket
must not touch the real home folder: "Write to ~/.claude" is `forbidden` and the tests may still
write under HOME (a real Claude Code, the Agent SDK, an installer, a tool's cache or config), or the
run must not read the developer's own shell rc files. `no` — the agent runs with its own HOME. With
`yes` the agent runs its checks by this recipe (the agents `worfy:implementer` and
`worfy:reviewer` carry the same one): an implementer only the gate line, one gate fast (its
definition, step 5), and `<F commands.verify>` only for a project the gate does not cover:

```bash
H="$(node "${CLAUDE_PLUGIN_ROOT}/hooks/eval-env.cjs" harness-home)"   # the real Harness home, before HOME changes
T="$(mktemp -d)"; TW="$(cd "$T" && { pwd -W 2>/dev/null || pwd; })"   # TW: the folder as Windows names it (Git Bash)
: > "$T/.zshenv"; : > "$T/.zprofile"; : > "$T/.zshrc"   # without them zsh -ilc waits for the new-user prompt
( export HOME="$T" USERPROFILE="$TW"; <commands.verify> ); echo "EXIT=$?"
( export HOME="$T" USERPROFILE="$TW" HARNESS_HOME="$H"; node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null ); echo "EXIT=$?"
```

`H` is the Harness home as the Harness scripts resolve it — `HARNESS_HOME`, else `EVAL_HARNESS_HOME`
of an eval run, else `.claude/worfy-harness` in the home folder — read before HOME changes. Node
takes the home folder from HOME, and on Windows from USERPROFILE, so both point at the temporary
folder; under Git Bash USERPROFILE gets the Windows spelling of it (`pwd -W`). The three empty rc
files keep `zsh -ilc` (a login shell that code and tests start to read the user's environment) from
stopping at the setup prompt that zsh shows a new user when its build ships the new-user script:
without them such a test hangs until its timeout. `HARNESS_HOME` points the gate at the real
registry, `<HARNESS_HOME>/gate/config.json`; without it the gate under a temporary HOME finds no
registry, prints `[gate] not verified: …` (the registry cannot be read) and exits 3. A registry
still in its old place in the home folder is not found under a temporary HOME: give its path in
`CLAUDE_GATE_CONFIG` for that run. An exit 3 of the gate under a temporary HOME without
`HARNESS_HOME` is an error of the run's environment, not of the code: run the gate again by the
recipe, and do not take that exit 3 for the gate's verdict. With `HARNESS_HOME` on the real Harness
home the gate writes its verdict, markers and cache there (`<HARNESS_HOME>/gate/state`), as it does
without a temporary HOME. That write is allowed whatever the brief's line "Write to ~/.claude" says:
it is the Harness home, not the transcripts in `~/.claude/projects`.

A question instead of a report (a disputed spec, a conflict that cannot be resolved mechanically,
CI or a local check red after two attempts) is resolved by an answer through `SendMessage` to the
same agent.

**A verification path the trail does not name.** The guard hook refuses a subagent's edit of a
verification path (`profile --field verification.paths`) outside the trail of its ticket on the base
branch, and the implementer names the path in its report (`not_verified`). The orchestrator does
not make the edit for it and does not tell it to go around the refusal. If the ticket really needs
the path, it adds the path to the ticket's trail section — in Full mode in a documents PR to the base
branch, in Silent mode in the ticket file in the Workflow folder, where the guard and `land` read it — and,
after that, tells the same implementer through `SendMessage` to continue. In Full mode that documents PR
changes the verification paths: `land` merges it only with the owner's mark, the commit status `owner`
success on its head, which the owner writes with **Allow verification change** in the view of the PR in
worfy; until then it waits with `the owner's mark: …`, and the implementer waits with it: the guard and `land` read the trail at the
tip of the base branch (or in the Workflow folder), so the implementer's branch needs no rebase. A
reviewer refused in its review tree mutates a copy outside the repository instead. If it does not, the ticket goes
without that edit, and the report of the wave says so. A refused `ticket mark` from a subagent is
the orchestrator's own step (it marks the head itself); a refused `profile-set` of
`verification.*`, `workflow.ci_check`, `workflow.pipeline`, `workflow.merge`, `workflow.ci`,
`workflow.ci_batch_run`, `tickets.root` or `worktree.base` (the fields the merge condition depends on, which the guard
refuses to every agent Session) goes to the owner (the Edit profile form of worfy or a terminal).

With `agent-review` before `ci` in the Pipeline (section 0) the brief's `Goal:` line ends with "no
PR: stop after step 6 with the branch pushed; the review by agents comes first", and the PR is
asked for through `SendMessage` after `review success`.
