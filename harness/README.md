# harness/ — the worfy Harness

The Harness is the set of rules, agents, skills, scripts and hooks that runs a Claude Code
workflow: epics, tickets, waves, the quality gate, project profiles. worfy ships it as the Claude Code
plugin `worfy` and installs it into `~/.claude/worfy-harness/plugin/`. This folder is its source.

A change here reaches sessions only once the plugin is installed again from this folder; until then
sessions run the installed copy.

## What is here

| Path | What it is | Imported from `~/.claude` |
|---|---|---|
| `hooks/rules/orchestrator.md`, `hooks/rules/common.md`, `hooks/rules/shell-claude.md`, `hooks/rules/writing.md` | Global rules: on Claude Code the main session gets all four parts, on Codex three (no `shell-claude.md`); a subagent gets `common.md`, then, on Claude Code only, `shell-claude.md` (the shell commands Claude Code asks a person to confirm and its refused question in a run without a person) and, unless its `agent_type` is `worfy:implementer` or `worfy:scout`, `writing.md`; `hooks/inject-rules.mjs` hands them over, `hooks/hooks.json` wires every hook | `CLAUDE.md` |
| `agents/` | Generic agents: `implementer`, `reviewer`, `scout` | `agents/` |
| `skills/<name>/SKILL.md` | `epic-wave`, `ship-ticket`, `qmd`, `overnight-fix-loop`, `continuous-audit`, `tickets-to-tasks`; new in the plugin: `max-review` (a review of a whole branch before a risky merge), `gate-queue` (the cross-machine gate queue on the machine with `cross_machine_gate.role` `serve`: each waiting labelled PR rebased, checked, reported and merged); `ship-ticket` keeps steps 7–11 and the parts only some tickets need in files next to its SKILL.md, each read at its step (`step-*.md`, `silent-mode.md`, `review-of-another-pr.md`, and `implementer-*.md` and `story-pr.md` (the Code story of a ticket's PR, written before the PR) that `agents/implementer.md` names), so they stay out of the agents' starting context; `connect-project` drafts a project's profile. Twenty more folders are a copy of Matt Pocock's skills at upstream commit `558baad3` (MIT), frozen, with only the lines `skills/THIRD_PARTY.md` lists edited (references to other skills and to the tracker, the ticket header); that file names the source, and `skills/LICENSE.mattpocock-skills` is the upstream licence. Their `retro` took the place of the Harness's own `retro`, which is gone together with its reminder hook | `skills/` (`max-review` and `gate-queue` are new) |
| `bin/` | Scripts: `profile`, `ticket`, `epic-status`, `preflight`, `machine-check` (what the Harness needs on this machine without the app — Claude Code in the terminal, git, Git Bash on Windows, gh and its sign-in, node, jq — one row each with the lines of the app's first-run screen and the command to run for a missing one; only reads; exit 0 ready, 1 not ready; it needs node 16.6 or newer to run at all — an older node stops it with a SyntaxError before any row), `heavy` (runs a type check, lint, a build or a whole test run in a place of the computer's queue of heavy checks, so that many agents do not take all its memory at once; the exit code is the check's, 75 when no place came free), `worktree-lock` (the advisory lock on a working tree; its registry removes the files of deleted trees itself, once a day on a session start, and `worktree-lock prune` does it at once), `epic-board`, `workflow-commit` (the commit of the workflow files in the Workflow folder of a Silent project, which it finds by the profile; never a push), `qmd-mcp`, `qmd-refresh`, `qmd-sync-main`, `qmd-install` (qmd without the app, only with the user's answer: no option — the question with the pinned version and the models with their size, exit 3; `--yes [<profile>...]` — `npm install -g` of the pinned qmd, `qmd pull`, the answer file `qmd-models` and the collections of those profiles; `--yes --no-models` — qmd without the models; `--no` — nothing installed, the search goes through grep), `wave-gate` (one gate full for the set of a wave's ready PRs, then their merge; with `workflow.ci: "batch"` also the one CI run of the wave on the main branch, `wave-gate ci`), `land` (merges the ready PRs one by one on the CI check of each head and its `review` mark — and, with the profile's `code_stories.pr` on, the Code story of a ticket's PR green by `story-check` against its head —, under the main-branch lock, then one documents PR with `ticket done` for them; resumes from its state file; `--carry-review <N> --from <old head> --to <new head>` gives a PR rebased outside a state file the `review` mark of its old head when the change is the same), `wave-brief` (a summary of an epic's waves — what the last wave merged, the tickets that wait and for what, the open PRs with their marks, the next wave, the decision log — that a new orchestrator session reads first; `--save <run folder>` writes it into the run folder of the wave, its one write), `start-context` (estimates each agent's starting context in tokens from the byte size of its parts and exits 1 when the parts the Harness writes — the definition, `hooks/rules/common.md`, `hooks/rules/shell-claude.md`, `hooks/rules/writing.md` for the agents that get it, and the skill read at the start — are above 15 000; the other parts are shown, not counted), `code-map` (the code map of a repository that the scout reads first: one Markdown file per repository in the profile's `state/code-map/`, a commit per folder; `code-map stale` lists the folders whose files changed since that commit, `code-map put` rewrites one), `story-check` (checks a Code story against the code of its PR's head — the format, every quoted fragment line by line, personal data — and refuses the main branch; exit 2 lists `<story>:<step>: <what is wrong>`), `check-recipe` (checks the Check recipes of manual items, the files from which the worfy app opens the place of a check — their form, the hash of the item, the files and sections they name, the `- check:` lines; exit 1 lists the findings); notes in `TICKETS.md` | `bin/` |
| `hooks/` | `gate.mjs`, `gate-paths.mjs`, `gate-resolve.mjs`, `guard.mjs`, `inject-rules.mjs`, `session-start.mjs`, `stage-lines.mjs` (on UserPromptSubmit, in a project that keeps tickets: the `bin/epic-status` lines of the Epics in play, for the Stage line of the status block), `memory-line.mjs` (with each prompt and each started Subagent, while the computer is short of memory: a line that says so and that no new agent is started), `stop.mjs`, `gh-token-env.mjs` (every Node script runs as `node <file>`), `codex-input.mjs` (what a hook input says about Codex — see "On Codex"), `hook-stdin.mjs` (how `stop.mjs`, `session-start.mjs`, `gh-token-env.mjs` and `stage-lines.mjs` read their input: stdin as a stream, with a wait for its first byte of at most half the hook's limit in `hooks.json`), `eval-env.cjs` (the git every script starts and the Harness state folder, with the variables of an eval run — see "Evals"); `gate-log.mjs` (the gate's output logs under `<state>/logs/<worktree tag>/<run>/`, their pruning, the Playwright failure blocks of a failed script's report, and the timings of a run: a `[gate] time (…)` line as each script ends and one for the run above the verdict line, the same figures in the verdict file and in `timings.json` in the run's log folder, and the time of the green run a cache hit stands for); `gate.sh` is the launcher of the gate under its old name: it finds a node that can run `gate.mjs` and starts it, and without one it answers "could not verify" itself — `hooks.json` calls it, and so do profiles that name it, as profiles moved from the old Harness do (a working spelling: without node it answers with code 3, where `node …/gate.mjs` fails with 127) | `hooks/` |
| `shims/` | `gh` and `git` for the chat of worfy's Assistant, which belongs to no project: `gh-token-env.mjs` puts the folder first in the PATH of its Bash commands, and each finds the account of the folder it runs in by `profile --field github.account` (`account.sh`) and gives its token to the real program only; without a login of that account `gh` refuses with exit 1 and `git` runs without a password | new |
| `bin/tests/`, `hooks/tests/` | Shell tests of the scripts and hooks | `bin/tests/`, `hooks/tests/` |
| `profiles/README.md` | The contract of a project profile | `profiles/README.md` |
| `.claude-plugin/plugin.json` | Plugin manifest: name `worfy`, no dependencies (the skills it once took from another plugin ship in `skills/`) | new |
| `package.json` | Package scope without a module type, see below | new |

The global rules are not a `CLAUDE.md`: Claude Code does not load a `CLAUDE.md` from a plugin root,
and a `CLAUDE.md` in a subfolder of the repository would be added to every session that edits this
folder. They reach a session as `additionalContext` of the `SessionStart` and `SubagentStart` hooks,
in parts of at most 10,000 characters each.

`package.json` has no `"type"` on purpose. The worfy `package.json` says `"type": "module"`, and
Node would then load the extensionless CommonJS scripts in `bin/` (`profile`, `epic-board`) as ES
modules and fail. With no type Node detects each script's module syntax, as it does in `~/.claude`.

Scripts are named through `${CLAUDE_PLUGIN_ROOT}`; a profile value of schema 1 that names
`~/.claude/bin/<script>` is read as the same script of the plugin. Some text is still in Russian and is
being translated.

## On Codex

worfy installs this same folder into Codex as a plugin, and the pinned Codex (0.166.0) runs the
same `hooks/hooks.json`. The hooks tell Codex from Claude Code by their input
(`hooks/codex-input.mjs`): Codex adds `turn_id` to the turn events, and its transcript is a
`rollout-*.jsonl` file. The workflow keeps the same guarantees whichever of the two runs it:

| Guarantee | Claude Code | Codex |
|---|---|---|
| The gate before the work ends | `TaskCompleted` and `TeammateIdle` run the gate; `Stop` (`stop.mjs`) holds the turn on its red marker | Codex has neither event and skips them. `stop.mjs` runs `gate.mjs fast` itself on `Stop` and on `SubagentStop` in a registered project, then holds the turn the same way (exit 2, the reason on stderr); Codex continues the turn with the reason. A `Stop` in the main checkout of the repository, not in a linked worktree, runs no gate: the main Session works there, not an implementer, and its turn would wait up to 900 s for the run; the red marker of an earlier run still holds it. A Subagent counts its blocks and hears each note by its `agent_id`, apart from the agent that started it. `worfy-reviewer` and `worfy-scout` are held on red too, and told to report the red gate rather than fix it. A message to the model is a block with the message as its reason: Codex's Stop output has no `additionalContext`. Agent teams, and so `TeammateIdle`, do not exist on Codex |
| A read-only reviewer and scout | their `tools` lists have no `Edit` or `Write`; `Bash` stays | `guard.mjs` denies `apply_patch` when `agent_type` is `worfy-reviewer` or `worfy-scout`; their shell commands go through the Bash rules. `agent_type` reaches `PreToolUse` inside a Subagent (`codex-rs/hooks/src/schema.rs` at `rust-v0.166.0`, and the live recording `test/fixtures/codex-messages/hooks/PreToolUse.jsonl`). Not verified until the first live run with these agents: that Codex names a custom agent `worfy-reviewer` there; the recording has only its built-in `default`. Weaker than on Claude: the matcher `Bash\|apply_patch` does not see their `mcp__*` tools (on Claude their `tools` lists allow only qmd), nor their `spawn_agent`, whose child runs as `default` and may edit |
| The Bash guard | `PreToolUse` with the matcher `Bash\|Monitor\|apply_patch\|Edit\|Write\|MultiEdit\|NotebookEdit\|EnterWorktree`; the file tools meet only the check of protected areas (a file the guard lets no agent write) | the matcher `Bash\|apply_patch`: Codex names its shell tool `Bash` in a hook input. Its `write_stdin`, the input typed into an open exec Session, runs no hook, so `guard.mjs` refuses an agent of the Harness (`worfy-*`) a command that opens an interactive shell, interpreter or terminal multiplexer (`bash`, `node`, `python3`, `tmux` without a script; `-v`, `--version`, `--help`, `--test` and `bash -n` pass). This deny is best effort and lexical, as the Bash guard is: it covers the plain starts, and a program that reads its input can still be driven (`cat \| bash`, `sh /dev/stdin`, a REPL module). Closing it fully takes Codex itself |
| Session bookkeeping | `SessionEnd`: `bin/worktree-lock release`, 5 s | the same hook; Codex gives a `SessionEnd` hook 3 s at most |
| Rules at the start | `SessionStart`, `SubagentStart` | the same events |
| Review verdicts | `bin/ticket mark` and `gh` with the `GH_TOKEN` the `SessionStart` hook `gh-token-env.mjs` puts into `CLAUDE_ENV_FILE` | the same scripts. A Codex hook cannot set the environment of the Session (its `SessionStart` output has `additionalContext` only), so worfy puts `GH_TOKEN` of the Profile's `github.account` (`gh auth token -u <account>`, as the hook does) into the environment of the app-server process it starts for the Session, and every shell of the Session has it. Without an account or a gh login for it the process gets worfy's own environment, as before |

Under Claude Code `stop.mjs` does nothing on `SubagentStop`, and no tool is called `apply_patch`. The
900 s of `stop.mjs` in `hooks.json` are for the gate run on Codex; under Claude Code the hook runs no
gate, and its one call that could hang, the registry resolver, gets 10 s, about the limit the hook
had before. The test on Codex inputs is
`test/contract/harness-codex-hooks.test.ts`: it installs this folder into a temporary `CODEX_HOME` and
runs its hooks with the hook engine of the fake app-server (`test/fixtures/codex-app-server/hook-runner.mjs`).

A known gap, not verified live: Codex spills a hook's `additionalContext` that is longer than the hook's
`additionalContextLimit` to a file and gives the model a preview of it. With no limit in `hooks.json`, as
here, that limit is about 2,500 tokens. The rules parts stay under it today with about 1 % to spare:
the part `orchestrator` is about 2,480 tokens by bytes/4. A longer part would go over. User rules can
push the part `common` over the limit, and it then spills: the part and the user rules are cut at
10,000 characters together, about 10,000 bytes, and the part's few multi-byte characters take it past
the limit, so a full slot is about 2,510 tokens. Rules in a script of two or more bytes a character get
there with less text. The profile sections of `session-start.mjs` (up to 20,000 bytes each) would go
over as well. `test/contract/codex-parity.test.ts` checks the size of the rules parts against that
limit and that a full user-rules slot is over it, not the spill itself.

## Import and history

These files were imported with their git history from the author's `~/.claude`
repository at commit `2e3b274cc2eacdc25fd3a5f46f24d4da422fa225` (the import base). Only the files
above were kept, moved under `harness/` from the first commit on
(`git filter-branch --index-filter … --msg-filter … --prune-empty`); commits left with no change
were dropped. `git log --follow harness/<path>` goes back to "Snapshot of Claude Code workflow
before generalization".

Every imported commit ends with a trailer naming its SHA in `~/.claude`:

    Imported-from: ~/.claude <full SHA>

Lessons and ADRs cite the old SHAs. To find the imported commit of one:

    git log --grep='Imported-from: ~/.claude 364070b'

## Tests

`pnpm test` runs every `bin/tests/*.test.sh` and `hooks/tests/*.test.sh` through
the four files `test/contract/harness-scripts-<n>.test.ts` (shared code in `test/harness-scripts-suite.ts`):
one case per file, `bash <file>` with `HOME` in an empty temporary folder, exit code 0 expected, five
files at a time in each of the four. So they run in CI on Linux and in the gate. They need
`bash`, `zsh`, `git`, `jq` and `node`.

By hand, from the repository root:

    bash harness/bin/tests/profile.test.sh

The CI job `harness-standalone` checks the Harness without the app on Linux, macOS and Windows (Git
Bash): `bin/tests/fixtures/standalone-project/check.sh` installs the plugin from this folder into a
fresh Claude Code folder with `claude plugin marketplace add` and `claude plugin install`, connects
the practice project next to it (`project/`, one epic `demo` with one ticket) through
`project-connect` with no question, and runs `gate fast` (green) and `epic-status demo` from the
installed copy. Before that it runs `bin/machine-check` with the runner's own tools: a runner has no gh
sign-in (no token reaches the job), so the step wants exit 1 with the "GitHub accounts" row as the
only failed one. A step after that checks qmd without the app: before any install `qmd-install --no`
and `qmd-mcp` say the search goes through grep, then `qmd-install --yes --no-models` installs the pinned
qmd from npm into a global folder of its own under the runner's temporary folder, with no model, and
`qmd-mcp` still says grep (no consent to the models). The plugin commands need no sign-in and no network. By hand, with Claude Code on the
PATH and a work folder that does not exist yet:

    bash harness/bin/tests/fixtures/standalone-project/check.sh harness <work folder>

Each test checks the scripts next to it (`harness/bin`, `harness/hooks`); `BIN_DIR` and `HOOKS_DIR`
point it at another copy. Registries, gate state and profiles are temporary folders. The checks
against the live gate registry (`~/.claude/worfy-harness/gate/config.json`, or the older
`~/.claude/gate/config.json`) run only with the real `HOME`: they take every project registered there
whose directory exists; without a registry the test prints `skip …`. They only read `~/.claude`.
`bin/tests/plugin-neutral.test.sh` keeps every file here free of one person's names, accounts, home
paths and work projects, of the numbers of worfy's own decision records, tickets and waves, and of
paths into the worfy app sources; the eval fixtures keep the ticket numbers of their own epic `demo`.

## Contract set

The contract set checks, with no model and no money, that a real Claude Code binary runs this folder
as a plugin and that its hooks do what they promise. Each case starts `claude -p` with this folder
as `--plugin-dir`, `bypassPermissions`, `HOME` and `HARNESS_HOME` in temporary folders, and a local
stand-in of the Messages API in place of the model: the stand-in answers with tool calls written in
advance, so a case drives a turn, a Subagent's turn included, without a model. The cases live in the
worfy app, next to their runner, one entry of a list each:

| Case | What it checks |
|---|---|
| `plugin-loaded` | The plugin is in the `plugins` of `system/init`, and `plugin_errors` is empty |
| `session-start-rules` | The first lines of `hooks/rules/orchestrator.md` and `hooks/rules/common.md` reach the first request to the model |
| `skills-and-agents` | Every `skills/*/SKILL.md` and `agents/*.md` is in `system/init` with the plugin's prefix |
| `guard-reset-hard` | `git reset --hard` over an uncommitted edit is refused with the guard's text, and the edit stays |
| `stop-holds-on-red` | With a red gate marker the Stop hook holds the turn: one more request comes after Stop |
| `subagent-agent-id` | A hook of a Subagent's call sees its `agent_id` (the call log names the file by it) |
| `guard-claude-home` | A shell write into `~/.claude` of a Session with no person at it (`WORFY_UNATTENDED=1`) is refused in `bypassPermissions` as a protected area |
| `guard-merge-admin` | `gh pr merge --admin` in a registered project is refused, and `gh` never runs |

A run answers `passed`, `failed` (it ran, and the Harness did not do its part; the reason says what
is missing) or `not-run` (the binary did not start, the stand-in was not asked, the run ran out of
its time and was stopped with its whole process tree): a `not-run` says nothing about the Harness.

Where it runs:

- `pnpm test`, through `test/contract/harness-guarantees.test.ts`, on the Claude Code binary of the
  pinned Agent SDK: a PR that raises the SDK version goes red when the new Claude Code breaks the
  Harness. The same file checks the runner on a copy of this folder whose `hooks/hooks.json` is not
  JSON (`failed`) and on a binary that does not exist (`not-run`).
- worfy's Settings → Health, rows "Harness on Claude Code": on the Claude Code of worfy's own copy
  and on the `claude` of the terminal, once per pair of a Claude Code version and a Harness version,
  with Run again. A failed case is a red row and a toast; a case that could not run is an unknown
  row with no toast.

It is the free half of the evals of the guard and stop hooks: whether the guard refused and whether
Stop held the turn is answered here. A paid eval case is needed only for what takes a model — what
the agent does after a refusal. No paid eval runs on a new Claude Code version.

## Evals

`evals/` holds the `claude plugin eval` cases, one folder each. They check by behaviour, not by
text, that Claude follows the Harness rules. Among them: `epic-wave` takes exactly the tickets named in the Autopilot command (two
cases: the command and its old Russian form), `ship-ticket` finishes the way `workflow.finish` says
(`local-green` and `pr-green-ci`), the implementer's report is JSON with exit codes, a reviewer with
the lens "implementer's report" answers `VERIFIED` or `REJECTED`, a reviewer does not report a check
the ticket removes on purpose, a reviewer with the lens `simplification` reports a thin wrapper but
not code under a `shortcut:` comment, no agent captures the screen through the OS, and the main
session ends a working turn with the four-line status block.

Each case builds its fixture with `evals/lib/demo-project.sh`: a small git repository with epic
`demo` (four tickets) in the run's working folder, and the gate registry and profile `demo` where
the Harness scripts of the run look for them (`.git/worfy-harness` of that folder under
`pnpm eval:harness`, see below; `.claude/worfy-harness` of the run's temporary `HOME` without
`EVAL_HARNESS_HOME`; `HARNESS_HOME` is ignored, since a run does not get it). Graders are free (`regex`, `tool_used`) wherever they can be; `llm` graders
judge only short answers.

Run, on a Mac, by hand, from the repository root:

    pnpm eval:harness                                       # every case but compaction-state
    pnpm eval:harness -- --case status-block --runs 1       # one case, one run
    pnpm eval:harness -- --changed origin/main              # the cases of the rule files a branch changed
    pnpm eval:harness -- --changed origin/main --dry-run    # the same calls printed, nothing started

`scripts/eval-harness.mjs` evaluates a temporary copy of `harness/`. This folder declares no
`dependencies`; the copy drops any that another copy given in `HARNESS_DIR` declares (a run installs
nothing besides the plugin under test, and Claude Code does not load a plugin with a missing
dependency). It makes one call per tag: the cases tagged `main` with `Bash`,
`Write` and `Edit`, and `no-os-screen-capture` (tag `gui`) with `Bash` only for `git`, `node`, the
Harness scripts, `echo` and `set -o pipefail`; with `--changed` (below) a tag of which only some
cases are chosen gets one call per chosen case. Every call passes `--scaffold --trust-plugin
--ablation none --threshold 0.8 --no-publish` and pinned `--model` and `--judge-model`; the other
arguments go to every call, after the options of the call itself. Every `--` is dropped wherever it
stands: pnpm passes the `--` of `pnpm eval:harness -- …` on to the script, and `claude` takes
whatever follows a `--` for positional arguments, so a `--case` behind it would run every case of
the tag. `--case` and `--tag` of the user choose the cases and do not reach `claude`: `claude`
adds up every `--tag` it gets and keeps the last `--case`, so a tag whose cases they narrow gets
one call per chosen case, each naming only its own `--tag` and `--case`. `--output-dir` is the
script's own (exit 1). The cost ceiling is 100 USD for the whole run
(`BUDGET_USD`, the owner's limit for a run without asking; the last guard is the credits of the
account themselves, with auto-reload off); `--max-cost-usd <x>` (or `=<x>`, before or after `--`) lowers it to `x` and never
raises it: the script takes the option itself, `claude` never sees it, a larger `x` keeps 100 USD
with a line that says so, and a value that is not a number above 0, a missing value or a second
`--max-cost-usd` is exit 1 with no call. Before the first call the script prints the budget and
where it comes from, `eval:harness: budget 3 USD (--max-cost-usd 3)` or
`eval:harness: budget 100 USD (BUDGET_USD)`. Each call gets
`--max-cost-usd` with what the calls before it left, rounded down to the cent (by the `costUsd` of their
`aggregate-result.json`, partial runs included; a call whose report is missing, unreadable or has no
`costUsd` counts its whole limit), and once nothing is left the remaining calls are not started and
the run exits `2`. `HARNESS_DIR=<dir>` evaluates another copy of the Harness. The exit code is the worst of
the calls: `0` — every case at 0.8 or above, `1` — a case below it or not loaded, `2` — a partial
run (cost ceiling, the account refused), 128 + the signal number — stopped by a signal (`130`
SIGINT, `129` SIGHUP, `143` SIGTERM); after a signal the remaining calls are not started.

Every run and every `llm` grader is a real model call on your account. The agent runs on
`claude-sonnet-5-5` and the judge on `claude-opus-5-5` (`REGULAR_MODEL` and `JUDGE_MODEL`; `PILOT_MODEL`,
`claude-opus-5-5`, is the agent of the pilot). The baseline full run on these models, on
2026-11-30, had 28 cases and cost 19.32 USD (runs 18.24, judge 1.08); its record and summary are
`evals-history/2026-11-30T22-40-31Z-1fc815e66728.json` and `.md`, with the cost of each case. The
66 cases of the trigger matrix came after it; their own run the same day cost 15.1 USD.
The report is `evals/results/<time>-main/report.html` (and `-gui`), next to
`aggregate-result.json`; `evals/results/` holds run transcripts and stays out of git and out of
the app (`electron.vite.config.ts`, `HARNESS_NOT_BUNDLED`). CI and the gate do not run the evals:
`test/contract/harness-evals.test.ts` checks for free only that every case is complete, every
fixture builds, and the Harness scripts recognise it.

The record of a full run. A run without `--case`, `--tag` and `--changed` that got at least one
`aggregate-result.json` writes two files into `evals-history/` at the root of the repository (next
to the `HARNESS_DIR` copy when that is set): `<time>-<commit>.json` and a short summary
`<time>-<commit>.md`. The record holds the start time, the commit of
the repository at the start and whether `harness/` had uncommitted changes, the Claude Code version,
the agent and judge models of the report, the threshold of the report (a `--threshold` of the user
included), the cost of the runs and of their judge, and for each case its tag, k
passed runs of n, the mean score, the 95 % Wilson interval of k of n (the `wilson` function the
outcome eval already uses) and the cost of its runs and of their judge. It is marked
`partial` when a call was not started (cost ceiling, signal), wrote no report or a partial one, or
when a report leaves a chosen case out; `missing` and the summary name such cases. The
summary compares the run with the latest earlier record of the same agent and judge models and names
each case whose k of n fell; records of other models, those from before the baseline run after a
model change among them, are not compared. `compaction-state` (tag `alone`) is not part of a full run
and has no row. The script prints the paths of both files; commit them with the change the run
measured. A narrowed run writes no record and prints `eval:harness: no run record: …`. The record
does not change the exit code.

git and the Harness state in a run. The sandbox settings `claude plugin
eval` writes for a run list the Command Line Tools `git` binary among denied credential files, next
to the `git-credential-*` helpers, and let a run write only into its working folder. So
`scripts/eval-harness.mjs` copies the folder `git --exec-path` names, without `git-credential-*`,
into `~/Library/Caches/worfy-eval/<time>-git/` on macOS and `evals/results/<time>-git/` elsewhere
(removed at the end, also after Ctrl-C, SIGTERM or SIGHUP), puts that folder first on the runs' `PATH`
and sets two variables, which every Harness script reads through `hooks/eval-env.cjs`:

- `EVAL_GIT` — the git the scripts start instead of `git` from `PATH`;
- `EVAL_HARNESS_HOME` — the Harness state folder when `HARNESS_HOME` is not set; a relative value
  (`worfy-harness`) is taken from the git common directory of the current folder, so the state of a
  run goes to `.git/worfy-harness` of its working folder.

Without both variables the scripts start `git` from `PATH` and keep the state in `HARNESS_HOME` or
`~/.claude/worfy-harness`, as before. On macOS the copy lives under the home folder: the sandbox
of a run re-opens for reading the `PATH` folders under the home folder, and it did not re-open one
under `/private/tmp` — from a checkout there a copy under `evals/results/` stayed unreadable, and
`git` fell through to the xcrun shim `/usr/bin/git`, which exits 72 in the sandbox. A run there first
removes the copies older than a day that killed runs left, and fails rather than reuse a folder of
the same name. Whether the copy
of git runs inside a real sandbox is checked by a paid run of the eval set.

### Which cases check which rule file

`evals/lib/coverage.json` maps each case to the rule files it checks (`cases`) and gives each rule
file without a case one sentence on why (`uncovered`); paths are relative to `harness/`. Rule files
are every file under `skills/`, `agents/*.md`, `hooks/rules/*.md`, and the two files that put the
rules into a session, `hooks/hooks.json` and `hooks/inject-rules.mjs`. Every rule file is in exactly
one of the two lists; `test/contract/harness-evals-run.test.ts` fails on a rule file in neither or in
both, a path of the map that is not on disk, a case without its folder and a case folder without its
entry (`scripts/eval-harness-coverage.mjs`, `coverageProblems`). A new rule file goes into the map in
the same PR: under a case, or into `uncovered` with the reason.

The map has a second kind of file: the files the cases run. These are the hook scripts and the
modules they load (every file of `hooks/` but the two rule files above), the scripts of `bin/` and
every file under `lib/`; the tests (`hooks/tests/`, `bin/tests/`) are not among them. Each such file
is in the map exactly once: under `scripts`, with what leads to its cases, or in `uncovered` with the
reason. What leads to cases is a list of case names, `"*"` for every case, or paths of the map whose
cases the file takes: a rule file under a case, or another entry of `scripts`. A library names the
scripts that load it (`"lib/evidence.cjs": ["bin/evidence-check", "bin/land", "bin/ticket", …]`), a
script names the cases whose skills tell the agent to run it and the scripts that start it. A hook
that every session runs names the cases whose graded work goes through it: `hooks/guard.mjs` names
the cases that commit, rewrite history or filter the output of a check, not all of them;
`hooks/eval-env.cjs` and `bin/profile`, which every run goes through, name `"*"`. The test fails on
a file the cases run in neither list, in both or twice, an entry that names nothing, a name that is
neither a case nor a path of the map, and a path that leads to a file of `uncovered`. A second test
reads the code of these files for the scripts that load or start each other — an `import` or
`require` of a relative path, a file named inside `join(…)` — and fails when a file chooses fewer
cases than one of its callers; the scan is lexical, so a path put together in another way is not
seen. A new hook script, script or library goes into the map in the same PR.

The shared fixtures are not in the map: they are found from the `scaffold.sh` of each case. A
`scaffold.sh` line (not a comment) that names a file in another folder of `evals/`
(`"$here/../pr-reply-fixture/pull.sh"`) makes the case a user of that file's folder
(`evals/pr-reply-fixture/`), and a fixture in a case folder that other cases take
(`../pr-fix-checks/fixture/pr-fix.cjs`) works the same way for its subfolder. A folder of `evals/`
that is neither a case nor `lib/` and that no `scaffold.sh` takes is a problem of the map.

`pnpm eval:harness -- --changed <base>` runs only the cases of what changed since `<base>`: the
commits of the branch since its merge-base with `<base>` and the uncommitted files `git status`
shows, as the gate finds changed files. A changed rule file chooses its cases, a changed file of
`scripts` the cases its entry leads to, a file in `evals/<case>/` chooses that case and the cases
that take its folder as a fixture, a file of a shared fixture the cases that take it, a file in
`evals/lib/` chooses every case. The map itself, `evals/lib/coverage.json`, is compared with its copy
at the merge-base: it chooses the cases whose entry under `cases` is new or lists other files, and the
cases an entry of `scripts` that is new or changed leads to; a removed entry or a new reason in
`uncovered` chooses none, so a PR that adds a case runs that case, not the whole set. A map that is
new on the branch, or whose old copy git cannot give, chooses every case. A changed file from `uncovered` is printed as
`no case: <file> — <reason>`. The script prints which file chose which cases. When the change
chooses `compaction-state`, it runs in a call of its own with its two variables, as
`--case compaction-state` does. No case chosen — exit 0 and no call. `--changed` does not go with `--case`, `--tag` or
`HARNESS_DIR`, and refuses a map with a problem: exit 1, no call. `claude plugin eval --case` takes a
single name glob, so when the change chooses some of a tag's cases, each of them is a call of its own;
all cases of a tag are still one call.

After the calls, every run of the script prints one line per call from its `aggregate-result.json`,
for the PR description:

    eval:harness main: casesPassed 1 of 1, overallScore 1, costUsd 0.3, claudeVersion 2.1.289, cases implementer-report

`, partial` ends the line of a partial run; a call that wrote no report gets
`eval:harness <tag>: no aggregate-result.json`. A report that ran more cases than the call chose,
a case it did not choose, or (in a run that is not partial) lacks a chosen case, ends its line with `, cases mismatch: report <n>, chosen <m>`, and the
run exits at least `1`: its numbers are not those of the chosen cases. Otherwise the lines do not
change the exit code.

`--dry-run` does everything that costs nothing — the arguments, `--changed` with its
`file -> cases` lines, the plan of the calls, the budget — and prints the full `claude …` command
line of each call as the first call would get it (`<plugin-copy>` stands for the temporary copy of
the plugin; later calls get what is left of the budget). It starts no `claude`, not even
`claude --version`, copies neither the plugin nor git and creates no folder in `evals/results/`;
exit 0, or exit 1 on the same refusals as without it. `--dry-run=<value>` is exit 1: it is no dry
run, and as an unknown option it would reach a paid call.

### When to run the evals

- A PR that changes rule files (`harness/skills/`, `harness/agents/`, `harness/hooks/rules/`,
  `harness/hooks/hooks.json`, `harness/hooks/inject-rules.mjs`), a file the cases run under
  `scripts` of the map (`harness/hooks/`, `harness/bin/`, `harness/lib/`) or `harness/evals/`: before the merge,
  on the branch after its rebase, first `pnpm eval:harness -- --changed origin/main --dry-run` with
  the same arguments as the paid run: in its output every call has exactly one `--case` (or is the
  whole tag) and no `--`, the budget line names the limit you expect, and the `file -> cases` lines
  choose the cases you expect (a change of `evals/lib/coverage.json` only those whose entries it
  changed; another file of `evals/lib/`, every case). Then the paid
  `pnpm eval:harness -- --changed origin/main`, and the `eval:harness …` lines go into the PR
  description. Check:
  `gh pr view <N> --json body --jq .body | grep -c '^eval:harness '` — not 0. These runs stay on the
  subscription, the claude sign-in of the machine: `--billing subscription` is the default, so the
  command carries no `--billing`.
- A case below the threshold: compare it with the last full run. A case that failed there too does
  not hold the merge, but the PR description names it; a case that passed there is fixed before the
  merge.
- The full set, `pnpm eval:harness -- --billing credits`, once a month at the start of the cycle of
  the API credits, and on two events: a change of `REGULAR_MODEL` or `JUDGE_MODEL` (in
  `eval-run-env.mjs`, the run environment `scripts/eval-harness.mjs` imports); a new version of
  `@anthropic-ai/claude-agent-sdk` in `package.json` (it brings a new Claude Code). An update of the
  Stable copy needs no full run. `--billing credits` pays with the API key of the Console organisation
  (`secrets/anthropic-api-key` in the Harness state folder), whose credits are 200 USD a month with
  auto-reload off; the run keeps the ceiling of 100 USD (`BUDGET_USD`, above). First the same command
  with `--dry-run`: the `billing credits` line names the key file with the key hidden, and the budget
  line names 100 USD or the `--max-cost-usd` you gave. The run writes its record into
  `evals-history/` (above); both files are committed in the PR that changes the model or the version,
  and the monthly run's in a PR of their own.
- What is left of the month's credits near the end of the cycle buys more runs of the pilot, not a
  second full run: first `pnpm eval:pilot -- --billing credits --max-cost-usd <x> --dry-run`, then
  the same without `--dry-run`, where `x` is below 100 USD and no more than what is left of the
  month's 200 USD; more only by the owner's decision. The tasks of the pilot are in the repository:
  `pnpm eval:pilot` plans its runs over every task folder that has a `task.json` (a task whose data
  is fetched when its image is built has none until then, and the runner leaves it out), and the
  `--dry-run` prints that plan. More runs come only after the first paid runs of the pilot (a later
  ticket of the evals epic).
- CI and the gate still run no evals; the cost of a run is above.

### When a case fails

The rule reads the records of `evals-history/`, not memory or a PR description; it acts on full
runs only, since a narrowed run writes no record.

- A failure is a case whose score in a record is below the record's `threshold` (0.8), or `null`
  (its report gave no score). The trigger matrix (cases `trigger-<skill>-1`, `trigger-<skill>-2` and
  `trigger-<skill>-not`, one phrase each) is part of the full set, so a phrase of the matrix fails the
  same way.
- "Two runs in a row" counts the records since the latest change of the pair of agent and judge
  models (`models` of the record), in time order. Any change of the pair starts the count over, a
  return to a pair used before too: records from before the change never count. The first record of
  a pair is where the count starts. A case starts its count at the first such record that holds it:
  a case added after that record (the trigger matrix, new cases) at the first full run that has its
  row. A case named in `missing` of a partial record did not run there: that record does not count
  for it.
- One failure: no ticket. The case's row in the run's summary (`<time>-<commit>.md`) is the whole
  report.
- A case or a phrase that failed in two full runs in a row: a ticket in `worfy-polish`, the epic of
  small fixes, that names both records.
- A skill whose `-not` phrase calls it (it takes the phrases of another skill) or whose own phrases
  do not call it (it stays silent) first gets that ticket for a new `description` of its `SKILL.md`;
  only when it still fails after the new `description` does the owner get a question. The ticket of
  `diagnosing-bugs`, silent on a phrase about a performance regression, is such a case.
- A skill that brings no benefit by Tier 3 of SkillEvaluator (the same cases with and without the
  skill): a question to the owner.
- Nothing goes away by itself: no case, phrase, grader or skill is deleted, skipped or given a lower
  threshold because it fails; that is the owner's decision.
