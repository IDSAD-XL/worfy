# Gate and GitHub

Six Features. **Gate** is the check of whether the changes in a worktree are ready. **Gate full** is the complete
form of that check and the situations that call for it. **Failure records** are what a red Gate run leaves about each
failed test or step, and the command that reads them. **PR and CI badges** are the chips on a Ticket and a Session that show
what the Gate and GitHub say. **PR inbox notifications** are GitHub's notifications used to read a moved PR of the PR inbox at
once. **GitHub access** is the row of Health check that says whose token gh takes for a Project and whether it reaches the
Project's repositories. Terms are explained in [Concepts](concepts.md).

## Gate

### Behaviour

The Gate is one program that belongs to the Harness: `node gate.mjs [<profile>]` in a worktree. It runs the checks of the
Project on what changed in that worktree and gives one verdict. worfy never starts it and never writes its verdict:
agents and hooks run it, and worfy reads the result.

**Who runs it.** The hooks `TaskCompleted` and `TeammateIdle` of the Harness plugin run profile `fast`, with a limit of
900 seconds. Codex has neither event: in a Codex Session the hooks `Stop` and `SubagentStop` run profile `fast` in a
registered Project, with the same limit. The one exception is a `Stop` in the Project's main checkout, not in a linked
worktree: the main Session works there (the Orchestrator, for one), not an implementer, so its `Stop` runs no Gate and
its turn ends with its answer instead of waiting up to 900 seconds. A `SubagentStop` there still runs it. The skills and the implementer agent run it by hand with stdin closed. Without a profile the argument is
`fast`. A profile is `fast`, `full` or any other key that an entry of the registry has under `root` or `workspace`. The
scripts behind each profile are set per Project (see Gate full). `--help` and `-h` print the usage and exit with 0.

**The outcomes.** The verdict line and the exit code say the outcome together, because code 0 alone does not mean green:

| Verdict line | Exit code | Outcome | What it means |
|---|---|---|---|
| `[gate] green (<profile>): …` | 0 | `green` | Scripts ran and passed, or the cache answered for them (the line then says `(cache)`). This is the only sign of green. |
| `[gate] red (<profile>): …` | 2 | `red` | A script failed. Only this code blocks the hooks `TaskCompleted` and `TeammateIdle`. |
| `[gate] not verified — environment unavailable:` | 0 | `unverified` | A script failed for a reason in the environment and not in the code. |
| `[gate] not verified: …` | 3 | `unverified` | The project is not registered, the registry cannot be read, the list of workspaces holds an entry the Gate cannot read or the `package.json` of the root or of a workspace cannot be read (the line names it), a resolver crashed, or the Gate itself failed (the last case leaves no verdict for worfy to read). |
| `[gate] nothing ran (<profile>): … This is not green.` | 0 | `none` | No changes, no checked package touched, or no scripts of this profile. |

Other endings:

- A run that was stopped (SIGHUP, SIGINT, SIGTERM, or Ctrl+Break on Windows) exits with 129, 130, 143 or 149, and the work
  is not verified. It writes no marker, cache entry or verdict, and it removes the verdict of the run before. Its start
  marker stays, so `bin/verify` answers `interrupted`. A signal in
  the first tens of milliseconds of the process or during the wait for stdin ends the process with the same code, but
  an earlier verdict may stay in place.
- An unknown profile, an option such as `--verbose` among them, prints the usage and exits with 2. It writes nothing.
- A folder outside git exits with 0 and says nothing.
- `node gate.mjs` where node is not on the PATH fails with 127 before the Gate starts. The launcher `gate.sh`, which the
  hooks use, looks further for a node of version 18 or newer. With no node at all it answers `[gate] not verified: node not found`.
  When every node it found is older or did not start, it answers
  `[gate] not verified: no node 18 or newer: <path> is older or did not start`. Both exit with code 3.

**Red or not verified.** A script that exits with a code other than 0 is red unless its output shows a missing
environment: `command not found`, `Cache entry required but missing`, `ENOENT` for a path in `node_modules`, a Docker daemon
or container runtime that is not there, a refused connection to port 5432 or `could not connect to server`. A line that
shows a live test run outranks these signs: `Tests 3 failed`, a line that starts with `FAIL`, `AssertionError`, `✗` or
`Expected … to` keep such a script red. A script that a signal ended counts as a failed script, and its report names the
signal. One red script makes the whole run red, whatever the others say. A failed script does not stop the scripts after it.

**A place for each script.** Before each script the Gate takes a place in the
[queue of heavy checks](skills-agents-and-hooks.md#the-queue-of-heavy-checks) of the computer, and says on stdout what it
waits for. In a hook all scripts of a run wait 5 minutes together. Otherwise a script waits until 9 minutes after the run
began, since a call of an agent may take 10. The gate a Wave runs by itself and the gate `full` of one PR,
which the Orchestrator starts in the background, wait 25 minutes; a hook keeps its 5 whatever it is asked. Without a place by then the script does not run, and the run is `not verified`, never red.

**What gets checked.** A run that gets a plan prints a `[gate] scope` line with its choice and the reason. A narrowed run with no
changes answers "nothing ran" without that line. Normally the run is narrowed to the files that differ from the merge-base with `origin/HEAD` or `origin/main`, including uncommitted and untracked files.
Git names a new folder by its files here, not by the folder alone, so a package that is new counts as touched. The
warning about long source files looks at the 100 first of them by path and names the rest in one line, so a big
folder that nothing ignores does not hold the run up.
A renamed file counts under both paths. The run takes every package instead in any of these cases:

- `GATE_SCOPE=all` is set.
- The repository has no such base, or no merge-base with it.
- HEAD is detached, or the counts of commits ahead and behind cannot be read.
- The branch is more than 50 commits ahead (`GATE_MAX_AHEAD`) or more than 300 behind (`GATE_MAX_BEHIND`).

The packages come from the `packages` list of `pnpm-workspace.yaml`, else from `workspaces` of the root `package.json`. The list of
the YAML file may be indented or not, or stand in brackets on one line or several, with comments anywhere. An entry is a folder
(`shared`) or a star as the last folder (`apps/*`); `!` in front takes folders away, there with `**` too (`!**/test/**`),
wherever it stands in the list.
Any other entry, such as `packages/**` or `{apps,libs}/*`, or a layout the Gate cannot read is "not verified" with exit code 3 and
the entry named: a package left out in silence would stand under a green line with none of its scripts run. So does a
`package.json` that cannot be read, in a workspace that did not change too: what it depends on is not known. A workspace whose
`package.json` has no `name` is checked like the others: its scripts run in its folder, since a package manager cannot choose
it by a name, and the Gate's lines name the folder, as they do for every package.

A narrowed run takes the packages that hold a changed file and the packages that depend on them, transitively. A
dependency is told by its name (a package without one goes by the name of its folder, as in npm) or by the path in its version
(`file:`, `link:`, `portal:`, `workspace:../ui`). The root
scripts run only when `root_if` of the registry entry matches a changed path, or when the entry has no `root_if`. So with a
`root_if` that leaves documents out, a change of documents alone ends as "nothing ran".

**The cache.** A package whose scripts all passed is remembered by a fingerprint: HEAD, the paths of the package and its
workspace dependencies, the uncommitted diff of those paths and the content of its untracked files, and the same two of the files
outside every package, such as a root `tsconfig.base.json` or lock file, which its scripts may read. Documents (`*.md`) and
`.scratch/` outside the packages do not count, so an edit of a document or a Ticket keeps the cache. The same fingerprint
with the same scripts, on the same worktree and profile, is answered from the cache without running anything. Only green is
cached, so a red script always runs again. A run during which the worktree changed adds nothing to the cache (see `tree` below).

**The output.**

- As each script ends, the Gate prints `[gate] time (<profile>): <label> <s> s`. Right above the verdict line it prints one
  line with the total time, each script and the cached ones. A cached script shows the time of the green run that wrote the
  entry.
- The report of a failed script holds its last 40 lines under `--- FAILED: <label>`. For output in the shape of Playwright's
  list reporter it adds the failure blocks above those lines: at most 60 lines a block, 200 in all, 500 characters a line. It
  ends with the path of the full log.
- The full output of every script, green ones too, goes to a log file. The newest 10 runs of a worktree are kept whole. An
  older run, and every run of another worktree untouched for more than 8 days, loses its script logs but keeps its
  `timings.json` for 31 days.
- A file that the diff takes from at most 1000 lines to more than 1000 prints
  `[gate] warning: file over 1000 lines: <path> (<before> → <now>)`. A file that was already longer, a file that only moved,
  a binary file, a lock file and a generated file get no warning. The warning changes nothing else, and a cache hit prints it
  again.

**Holding a turn.** Under Claude Code the hook `Stop` runs no checks; on Codex it runs profile `fast` first, as above
(except in the main checkout), and `SubagentStop` holds a Subagent the same way, with a count of its own. While the last run in the worktree is red, it holds
the end of the turn and tells the model to run the Gate (`full` when the red is of a `full` on this commit, else `fast`) and fix what it
points to. For a `full` it adds that the run is started the way the Project's rules say, with their lock and their check of the machine.
On Windows it gives the command for PowerShell and for Git Bash. A `worfy-reviewer` or `worfy-scout` on
Codex is told to report the red Gate instead, since it edits no file. It does this at most 2 times per session and worktree, and
a run that clears the red resets the count. After that it lets the turn end and says once that the Gate is still red. An unverified state
and a code 3 never hold a turn: the model hears about each once per session, the first per worktree, the second per
repository. On Codex the model hears such a note as a block whose reason is the note, since a Codex `Stop` hook cannot add
context: it costs the model one more turn, as the added context does under Claude Code. A failure inside the hook holds
nothing either.

#### Windows

The same file runs on Windows. The differences are in starting a package manager:

- The Gate finds the program on the Path the way cmd.exe does, without the current folder, and starts it through the cmd.exe of
  the system, in a hidden console of its own switched to UTF-8.
- A word that cmd.exe cannot be given safely (a quote, `%`, `!`, `^` or a trailing backslash) or a worktree in a network folder
  is not given to cmd.exe. An `.exe` or `.com` then starts directly, and a `.cmd` or `.bat` does not start, which gives "not
  verified — environment unavailable". A command line longer than 8000 characters does not start at all, with the same result.
- `is not recognized as an internal or external command` is one more sign of a missing environment.
- A signal to the Gate ends cmd.exe and everything under it with `taskkill /t /f`.
- A verdict file that another process holds open is retried for half a second. A file held longer can keep the outcome of the
  run before.

### How it works

**"Nothing ran" is not green.** A green badge must mean that something was really checked. So no check gives "nothing ran" and
never clears a red state. A worktree stops being red only through a run that checked something, a cache hit from a green
run included. Editing a document cannot wash red away, and neither can throwing the red changes away: the run then has nothing to
check. It prints a `[gate] warning:` line that names the way out, a run with `GATE_SCOPE=all`, and so does the Stop hook. A run
that took every package already does not name that scope: it says that no package has a script of the profile.

**The red of a `full` waits for a `full`.** `fast` does not run what `full` failed on, so a green `fast` on the same commit leaves
that red and says so in a `[gate] warning:` line above its green one. A green `full` clears it, and so does any green run on another
commit. The red marker names the profile and the commit of the run that left it; a red `fast` does not replace the red of a `full`.

**The Stop hook holds a turn only while it can count.** It holds a turn on red at most twice in a Session before a green run. When it cannot
write the count (a full disk, a state folder of another user), it does not hold the turn and tells the agent once that the
Gate is red.

**A project is found by its common git directory.** Every worktree of a repository has one registry key, wherever the worktree
lies. The entry with the longest `match` prefix wins. Each worktree has a tag, the first 8 hex digits of the SHA-1 of its root as
`git rev-parse --show-toplevel` prints it, so red in one worktree does not hold a turn in another.

**Two kinds of record.** Markers hold a state across runs: `red-<key>-<tag>` and `unverified-<key>-<tag>`, read by the hook `Stop`
and by worfy, and `nokey-<kind>-<tag>-<session>`, read by the hook. The verdict file `verdict-<tag>.json` is the outcome of the last
run, a machine contract for worfy whose fields do not depend on the wording of the verdict lines: outcome, profile, worktree, key,
head, exit code, time, reason (one line in English for `unverified` and `none`, and for any outcome when the worktree changed during the run), timings, the run id `run`, and `tree`. `tree` is
a fingerprint of what the worktree held as the run started: HEAD, uncommitted changes and untracked files git does not ignore.
It is `null` with no commit yet, or when an untracked entry cannot be read as a file (a nested git repository, a file without
read permission): such a verdict is never current. An untracked symbolic link counts by its target, as git records a link, and
is never followed, so a broken one does not keep the worktree from a current verdict.

**A worktree that changed during the run.** Right before it writes the outcome down, the Gate counts the fingerprint a second time and
compares three things of each tracked and untracked file: its size, the time of its last write (mtime) and the time of its last change
(ctime). A fingerprint that differs, or a file written or changed meanwhile, means that the scripts may have seen other content than `tree`
names. Then `tree` is `null`, the reason is `the worktree changed during the run` with the first
such file, and `bin/verify` answers `stale`. The times also catch a file edited and put back before the end, whose two fingerprints
are equal, and the ctime catches it when the mtime was put back too (`cp -p`, `mv` of a backup over the file). They cannot tell such a file
from one that a script wrote again with the same content or whose mode it set again, so a check script that does this to a tracked file on
each run never gets a current verdict. A file that was created and removed during the run leaves no trace and does not count.

A run that gets as far as knowing its worktree replaces the file whole or removes it. So a file from an older run
stays only when another process holds it open on Windows, when a run was killed with SIGKILL, or when a run ended before that
point. That same run first writes its start marker `started-<tag>.json`, `{run, at}`, over the one of the run before. It also
removes the marker and the verdict file of every other worktree that no longer exists; those of an existing one stay, whatever their
age. One more marker is about the main branch of a repository, not a worktree: `main-red-<key>.json`. The gate does not write it. The Harness script `land` writes it
each time it reads the CI push runs of the main branch and finds the branch red: the commit, the PR that broke it (or `null`), since
when, the run's URL, the line it prints for the Orchestrator, and when the file was written. worfy can read it by the Project's root (`readMainRed` in `src/main/gate/state.ts`), under
the same key as the gate's own markers. No screen shows it; the Autopilot reads it before it continues or sets aside a stuck
Ticket and stops the run with `main-red` while it is there ([Autopilot faults](autopilot-faults.md)).
`land` removes it the next time it finds the branch not red. While the red run is rerun, or when `gh` cannot read the runs, the
file stays as it is: until a verdict the branch counts as red. Only `land` removes it, so it can be older than the branch's state.

**One answer about the worktree now.** `bin/verify [--json] [-C <path>] [--profile <profile>]` reads the verdict file and the
start marker of the worktree and counts its fingerprint again. It starts no gate and writes nothing. Its outcome is the
verdict's `green`, `red`, `unverified` or `none` only when that verdict is about the worktree as it is now. Otherwise it is one of these:

- `interrupted`: a run began after the verdict and wrote none. Its start marker has another `run` and is not older than the verdict, or there is a marker and no verdict file.
- `stale`: the verdict's `tree` is not the worktree's now, the verdict has no `tree`, it names another worktree, or it is of another profile than `--profile`.
- `missing`: there is no verdict file and no start marker, or the folder is not in a git worktree.

A red that a `full` left on this commit holds here too, as for the Stop hook and the badge of worfy: after a green `fast` over it the
outcome is `red`, and `reason` says which run failed and what clears it.

So an older green after a stopped or killed run, or after an edit, is never green. `--json` prints
`{outcome, current, run, at, head, steps, cached, reason, profile, worktree}`. `current` is true only when the worktree, the `tree` and the
start marker's `run` all match. The exit code is 0 for a current green, 2 for red and 3 for anything else.
`worktree` is the root of the worktree the answer is about, as `git rev-parse --show-toplevel` prints it: the one that holds `<path>`, or the
current folder without `-C`. It is `null` outside git. The Harness rules pass `-C <worktree>` and compare this field with the path
`git worktree list` gives the worktree they check: an answer about another one is not green, like `stale`. What is green is defined once, in
`harness/hooks/rules/common.md`; the agents and skills name that section. A folder without `.git` inside the main checkout is on no line of
that list, although `git rev-parse --show-toplevel` answers there with the main checkout.

**The launcher.** A hook command that named `node` would fail with 127 where node is not on the PATH, and the verdict of an earlier
run would stay. So the hooks call `gate.sh`, which looks on the PATH, then in `/opt/homebrew/bin` and `/usr/local/bin`, then in
the versions of nvm, newest first: the places a hook with a bare PATH misses.

**A stopped run writes nothing but its start marker.** The Gate looks for a signal to itself after each child process and before it writes down an
outcome. An empty answer from a killed `git diff` is not a clean tree, and a script killed along with the Gate does not make the
run red. A git or resolver that a signal ended alone, or whose output passed the limit, ends the run as not verified.

### Implementation

| What | Where |
|---|---|
| The Gate: scope, cache, scripts, outcomes, markers, verdict file | `harness/hooks/gate.mjs` |
| The launcher that finds node | `harness/hooks/gate.sh` |
| Registry reader: which project, which packages and scripts | `harness/hooks/gate-resolve.mjs` |
| Folders of the state and the registry, the worktree tag, the worktree fingerprint | `harness/hooks/gate-paths.mjs` |
| One answer about the check of the worktree now | `harness/bin/verify` |
| Logs, timings, Playwright failure blocks | `harness/hooks/gate-log.mjs` |
| The hook that holds a turn | `harness/hooks/stop.mjs` |
| Which hook runs what | `harness/hooks/hooks.json` |

**Files.** The registry is `<Harness home>/gate/config.json`, where the Harness home is `HARNESS_HOME` or
`~/.claude/worfy-harness`. With no registry there and one in the old place, `~/.claude/gate/config.json`, the old one is read.
The state folder is `<Harness home>/gate/state`, with the markers and verdict files and the folders `cache`, `stop-blocks` and
`logs/<tag>/<run>`. `CLAUDE_GATE_CONFIG`, `CLAUDE_GATE_STATE` and `CLAUDE_GATE_RESOLVE` point the Gate elsewhere in tests.

**Data flow.** The Gate finds the worktree and the common git directory and asks the resolver for the registry entry. It works out
the scope and the changed paths and asks the resolver for a plan, one JSON line per package. For each package it looks in the cache
or runs the scripts one by one. Then it writes down the outcome in one go: cache entries, logs, markers, verdict file and the
verdict line.

**Main tests.** These shell tests run through `test/harness-scripts-suite.ts`.

- `harness/hooks/tests/gate-verdict.test.sh`, `harness/hooks/tests/gate-verdict-signals.test.sh`,
  `harness/hooks/tests/gate-verdict-inside.test.sh`: the verdict file, also when a signal comes.
- `harness/bin/tests/verify.test.sh`: `bin/verify` after green, red, stale, stopped and killed runs.
- `harness/hooks/tests/gate-notverified.test.sh`, `harness/hooks/tests/gate-unregistered.test.sh`: code 3 and the hook `Stop`.
- `harness/hooks/tests/gate-scope.test.sh`, `harness/hooks/tests/gate-file-size.test.sh`: the scope, the layouts of
  `pnpm-workspace.yaml`, the files outside every package in the cache, and the size warning.
- `harness/hooks/tests/gate-log.test.sh`, `harness/hooks/tests/gate-timings.test.sh`, `harness/hooks/tests/gate-shim.test.sh`,
  `harness/hooks/tests/gate-args.test.sh`: logs, timings, the launcher and the profile argument.

## Gate full

### Behaviour

Gate full is the same program with the profile `full`: `node gate.mjs full`. It has the same outcomes, scope rules and cache
as any other profile, so a run on a branch still narrows by the diff unless `GATE_SCOPE=all` is set.

**What it runs is set per Project.** A registry entry lists scripts of `package.json` under `root` and `workspace`, by profile.
Only scripts that exist in the package run. "Add project" shows the `root` lists as the fields "Gate fast" and "Gate full".

| Project | `fast` | `full` |
|---|---|---|
| worfy's own repository | `lint`, `typecheck`, `test` | those, plus `test:e2e` and `test:package` (the packaged app) |
| The Demo project | `test:fast` | `test` |

**When it is required.** The Profile says it, not the Gate:

| Profile | Gate full before the merge |
|---|---|
| `workflow.finish` `local-green` | Yes. On the Ticket branch, by the Orchestrator, before the local merge. A red run stops the finish. |
| `workflow.finish` `pr-green-ci`, `workflow.merge_gate` null or absent | No. With `workflow.ci` `pr` the merge condition is the final CI check on the PR's head and the `review` mark on the same head. |
| `workflow.merge_gate` `each` | Yes. Each PR is rebased and gets its own run with `GATE_SCOPE=all`. |
| `workflow.merge_gate` `wave` | Yes. One run for the set of a Wave's ready PRs, squash-merged in a temporary worktree (`wave-gate`). A red run is repeated once on the same tree; red again, it bisects the set by prefixes, at most 2 + ceil(log2 N) finished runs. |

worfy's own repository is on the second row, with `ci-ok` as the final check. There Gate full stays a tool for the implementer
and for analysing a failure.

**A red main branch holds the merge.** The Harness script `land`, which merges the Orchestrator's ready PRs one by one,
reads the CI push runs of the main branch before it merges a PR. While the newest run with a verdict is red, a PR with code
waits, with a reason that names the red commit, the PR that broke the branch, when the run finished and the deadline of a
fix forward: one hour, then revert that PR (when none of the newest 50 push runs is green, the reason names
no PR and no deadline: the culprit is older, found by hand). A run still queued or in progress, a cancelled run and the run of a commit that
changed documents only are passed over; a red run whose failed jobs were rerun and passed counts as green, and while the
newest run is being rerun code PRs wait for its verdict. Two kinds of PR merge while the branch is red: the fix or the
revert, marked `main_fix`, and a PR with documents only. When `gh` cannot read the runs, the PR waits as not verified.
`land` reruns and reverts nothing: the pause ends at the first pass that finds the newest verdict green, and the next PR
merges then. Each reading keeps the `main-red-<key>.json` marker above. A run of code between the last green run and the
red one that finished cancelled tested less than the others: in worfy's repository a push cancels the waiting macOS jobs
of an older push (see How it works). So when the red job is not one of the stage below, the reason also names the PRs of
those runs: `main red since <sha> (#44, <time>; or #42 and #43 before it, whose push runs were cancelled)`, and it ends
`then revert the culprit among #42, #43 and #44`. The marker's `pr` holds the PR of the red run only; the list of candidates
is only in its `line`. A cancelled run newer than the first red one names no one: with runs red, cancelled and red again,
the culprit is the older red run alone.

**The next code PR waits for the stage of the push run before it.** When the Profile names `workflow.main_stage_jobs`
(worfy: `lint-typecheck` and `linux-tests`, the lint, the typecheck and the unit and contract tests on Linux), `land` also
reads the jobs of the newest push run of code still in progress. While a job of that stage is queued or running, a PR with
code waits with the reason `main push run <URL> of #<PR> has not passed lint-typecheck and linux-tests yet`, and
`land --watch` asks again every 5 minutes. A job counts by its name or by its name with a matrix suffix (`linux-tests (2/3)`).
A job not listed yet, queued, running or cancelled keeps the stage open. Once every job of the stage is finished green,
skipped or neutral, with at least one green job for each entry, the PR merges; the macOS and Windows jobs of that run are
not waited for. A run whose stage finished with no green job for an entry (`linux-tests` skipped as a whole, for a commit
the CI scope gives no tests or after a failed `changes` job) says nothing of the stage: it neither lets the PR through nor
covers an older run. A red job of the stage makes the branch red at once, as a red run does: the same reason, the same PR to
blame, and the hour of the fix forward counted from the time the first red job of the stage finished, also after the run
ends. A newer run past its stage covers an older run still in it. A commit of code on the main branch that has no push run
yet, such as the merge `land` made a moment before in the same pass, holds the next PR with code with `main push run of #<PR>
(<sha>) has not started yet`. A PR marked `main_fix`, a PR with documents only and the push run of a commit with documents
only never wait for the stage. A stage not finished 30 minutes after its run started, or a push run not started 30 minutes
after its commit, makes the PR wait as not verified (`stage did not finish in 30 min`, `has not started in 30 min`), and
`--watch` stops asking. So does a list of jobs `gh` cannot read; a PR with documents only still merges then. A field that
is not a list of job names makes the Profile broken (`bin/profile` exits 1), so `land` holds every PR, documents ones too.
A finished green run counts as green only when its stage passed: a run whose stage was skipped as a whole, or lists no job
of it, gives no verdict. Such a run still in progress holds the next PR with code until it ends. Finished, it is passed
over, and so is its commit when `land` looks for a commit of code with no run. A run cancelled before its stage passed
holds a PR with code as not verified (`was cancelled before <jobs> passed — unverified, rerun it`). Without the field a run
in progress is passed over, as before. `land --check` reads the push runs by the same rule, but it does not know the
project's documents rule (`docs_only`): it counts a commit such as one changing only `HANDOFF.md` as code. A run of such a
commit that skipped its stage is passed over by both. A green run of it that passed its stage is a verdict for `land --check`
and none for `land`, so the two can answer differently in two cases. Over a red run below it, `land --check` answers
ready and `land` holds the PR. Over a commit of code with no run below it (a push of several commits, or a squash with
`[skip ci]` and a documents push after it), `land` holds a PR with code (it waits for CI, then holds it as unverified
after 1800 s), while `land --check` answers ready: that green run compared from the commit before the push, so it
tested a tree that holds the commit of code.

**Drafts.** `land` never merges a draft PR: it waits with the reason `draft`. Which files a PR changes does not hold it:
a change of a CI workflow, a test setting or a Harness hook merges by the same conditions as any other change (the owner's
decision of 2026-12-07, [ADR-0115](../adr/0115-harness-guarantees-in-hook-and-land.md)). The final
CI check is the Profile's `workflow.ci_check`, and a state file that names another check is refused. When the Profile
names none, the state file's check stands, and `land` prints a line that says so. `land --check <N>` answers for one
PR without a state file, by the Profile: exit 0 when it is ready, 1 when it waits (the reason on one line), 2 when `land`
cannot tell. Without `workflow.ci_check` in the Profile it always answers 2.

**Only a PR into the main branch.** GitHub merges a PR into its own base, which for a stacked PR is another PR's branch.
Such a PR waits with the reason `its base is <branch>, not <main branch>`, `land --check` answers 1 for it, and its
Ticket stays open. `land` reads the base again under the main-branch lock, right before the merge and after it. The
documents PR keeps the same rule.

A PR already merged into the branch of another PR closes its Ticket once that other PR is merged into the main branch
with it, in a stack of any depth: `land` squashes, so it looks for the commit in the head of the merged PR, by the change
itself when the branch was rebased. A change that was reverted there before that merge, or whose files the other PR did
not bring, does not count; a revert of the revert brings it back. A file renamed on the way is the same file. Another file that took its old name, after
it was renamed or removed, is not; a file that keeps at least half of what the first one held at any time, however much it has besides, is. A revert is known by a line
that starts with the words of `git revert`, `This reverts commit <SHA>`, or of GitHub's Revert button, `Reverts <repository>#<N>`; the
same words inside a line are a quotation. When the commit it names cannot be read, its own change backwards tells what it took
back. When that does not tell either and the revert changes the same files, the PR waits unverified, and the reason says to look at the
main branch and close the Ticket by hand. A file renamed and mostly rewritten in one commit may be any file that commit added, so a
revert of one of those counts too. A PR merged with a merge commit into a branch rebased
afterwards is not found: close its Ticket by hand. While the other PR is open the first one waits and names it. Merged into a branch
that no PR brings to the main branch, it is `LAND=red`. When the main branch or the commit of the merged PR cannot
be fetched, or `gh` does not list the PRs, it is unverified, never red.

`wave-gate check` takes a PR with another base out of the set, and `wave-gate merge` reads each base again before its
merge. While nothing of the set is merged, another base or no answer of `gh` ends the merge with code 3 and the same set can be
merged later.

The main branch is `worktree.base` without its remote: `release/2.0` of `origin/release/2.0`, and for `origin/HEAD` the
branch it points to. `land --main-branch` prints it, and the skills open a PR with that name as `--base`.

**Merged means merged on GitHub.** `gh pr merge` also exits 0 when it only puts the PR into a merge queue. `land` reads the PR
up to four times, 10 s apart, until GitHub shows it merged. Until then the Ticket stays open and the PR waits as for CI
(`gh pr merge exited 0, but the PR is not merged yet`), so `--watch` passes again and a later run records the merge. The
documents PR waits the same way.

**The `review` mark on a new head.** When a PR's head moved after the review, `land` carries the `review` mark over only when the
PR's diff outside the tickets root is the same on both heads. The comparison does not follow the person's git settings: an external
diff program, a text conversion, colours and `diff.ignoreSubmodules` are switched off for it. It is made byte by byte, spaces and
line ends at the very end included. A PR that changes nothing outside
the tickets root has no such diff, so no mark is carried: its new head needs a review of its own.
`land --carry-review <N> --from <old head> --to <new head>` does the same by the same rule for one PR without a state file. It
answers in one line and an exit code: 0, the mark is on the new head; 1, it is not carried, with the reason; 2, it cannot tell
(GitHub refused the mark, or git could not fetch a head): run it again.
The pass over [the cross-machine gate queue](#the-cross-machine-gate-queue) uses it.

**Merge only through `land`.** The rules above hold only when the merge goes through `land`, so the guard hook of the
Harness refuses every other way an agent merges, in any permission mode and for every Session, the main one included
([ADR-0115](../adr/0115-harness-guarantees-in-hook-and-land.md)). An agent's `gh pr merge <N>` goes on only when
`land --check <N>` answers ready; a PR that waits is refused with `land`'s line, and a `land` that does not answer in
time is refused too: for a merge the guard fails closed. `gh pr merge --admin` and `--auto`, a merge through the REST
API or GraphQL, a push into the main branch or its removal and a force push without a lease are always refused, and so
is an agent's own write of the commit statuses `review`, `check/*` and `deploy`: `ticket mark` of the main
Session writes them. `land` runs its own `gh pr merge`
from node, which no hook sees. The branch protection on GitHub does not change: only `ci-ok` is required, and an
administrator of the repository can still push past it in an emergency. A script that runs `gh` itself passes the guard, which reads a
command by its words. The full list and its rule ids are on [Hooks](skills-agents-and-hooks.md#hooks).

**Done marks in a batch.** `land` no longer opens a documents PR (the PR that writes `Status: done`, the Evidence lines
and the review step of the Code story into the Ticket files) for each merge. After a merge it puts what that PR needs
into the docs queue of the machine, `docs-queue-<key>.json` next to `main-red-<key>.json`, under the main-branch lock, and
prints `docs queued: #N (<epic> NN); pending N, oldest M min`. The queue keeps the text of the review verdict and the
bytes of the Epic story, so the files the Orchestrator wrote may be gone by the flush. `land --docs-flush -C <repo>`
opens one documents PR for every entry and merges it on the final CI check; an entry leaves the queue only once that PR
is merged, and a documents PR closed without a merge puts its entries back for the next flush. An entry whose own
documents fail, such as an Epic story that differs from the one on the main branch or a privacy finding of
`evidence-check` in one of its files, is held back with its reason
(`docs of #N (<epic> NN) held: …`) and the others are flushed without it; every flush tries it again, a run of `land` on
its state file rebuilds it once the state file is put right, and `land --docs-drop <N> -C <repo>` takes it out of the
queue, leaving its Ticket to be closed by hand. `land --watch` flushes by itself once the oldest entry is four hours old
(`LAND_DOCS_AGE_S`; on the merges of one week a one-hour flush would still have made 35 % of the merged PRs documents
PRs, four hours 20–24 %). At the end of a Wave and before it computes the next one the Orchestrator runs
`land --docs-flush -C <repo> --watch --due`, which opens a documents PR only when the queue is that old and otherwise
prints `docs queue: not due — …`; the last Wave of an Epic flushes without `--due`. The Orchestrator's own edits of the
tickets root (a result section, a block) go into the same queue with
`land --docs-add <path>… --reason <text> -C <repo>`: the file's bytes are queued, the checkout's copy goes back to
`HEAD`, and the next flush writes the edit, merged with any later change on the main branch, into the same documents PR.
The file is read and reset under the main-branch lock, so what is saved while `land` waits for the lock is queued too. A file
saved again between the two is not reset: the command exits with 1, queues nothing and touches no file. The same when git cannot
reset the files, because another git holds the index for example; when some are reset already, the edit stays queued and the
message names it.
A file outside the tickets root is refused, and so is a second edit of a file a queued edit holds. A new file (a new
Ticket) goes only with `--docs now`: queued, its number would look free to the next Ticket. An edit that does not merge is held (`docs edit a<k> … held: …`) until
`land --docs-drop a<k>` takes it out, and an edit the next merge needs takes `--docs now`, which flushes the queue in
the same run. A single Ticket merged outside a Wave gets `land --docs-flush -C <repo> --watch` right after its `land`. A `land --watch`
runs as a background command: in the foreground of the main Session the guard refuses it, since it would hold the turn
([Hooks](skills-agents-and-hooks.md#hooks)). `land --docs now` keeps the old way for one run, for a main fix or an urgent
Ticket; a checkout the gate registry has no key for keeps it too, and Silent mode has no documents PR at all. Between
the merge and the flush the main branch still says `claimed`: `epic-status` reads the queue and shows such a Ticket as
`merged (done pending #N)`, `donePending` in `--json`, and names no wait for it on the line of a ticket it blocks. The
Autopilot does not count it as stuck and counts it as done for its dependants; the Stable update "at a Wave boundary"
does not wait for it.

**The e2e lock.** With `workflow.e2e_lock` in the Profile, `wave-gate`, the skills and the Project's rules take that folder as a
lock for each local e2e run and Gate full. The Gate itself does not take it, so a bare `node gate.mjs full` holds nothing, and
CI jobs do not use it. A lock older than 30 minutes counts as abandoned, and its holder touches it every 5 minutes. `wave-gate`,
the Gate full of one PR and an implementer's e2e files take it with `harness/lib/e2e-lock.cjs`, which also takes over at once
the lock of a killed run, unless the command that run started still runs. A file inside the lock names the PRs of a Gate full.
While the lock is taken and a Ticket stands on the Stage "Gate & merge", its Stage says `gate running`, `waiting for gate` or
`gate busy` ([Workflow](workflow.md)).

**A locked screen on a Mac.** A locked screen shows no Electron window, so every e2e test fails on its first window.
`wave-gate check` asks the system before each run and, while the screen is locked, prints `screen locked: gate full waits` and
polls every 30 seconds, without holding the e2e lock. A red run in which `test:e2e` or `test:package` failed while the screen was
locked counts as not verified and runs again after the unlock, at most 3 runs. Then the check ends unverified. `wave-gate check`
and `wave-gate merge` also keep the display awake while they run.

#### The cross-machine gate queue

For a Project on two Machines, one of which cannot run the other's Gate full. The Profile of each Machine has
`cross_machine_gate` with its role, `serve` or `request`, a GitHub label and the name of a section of the PR description. Without
that field the Project has no queue. worfy's own repository does not use it.

**Which PR waits.** A PR waits for the Machine with `serve` when it is open, carries the label, is not from a fork and has no red
report newer than its last commit. A report is a comment by the Project's GitHub account whose first line starts with
`<section> report: red`. A green report ends no wait, because a PR still open after one had its merge fail. The wait counts from
the later of the PR's creation and its last commit.

**What the user sees.**

- On the Machine with `serve`, "Process gate queue" is in the Project menu and in the Command palette. The palette row shows `1 PR
  waiting, oldest 2 h`, `queue empty` or `gh failed: <reason>`.
- The action sends the Project's template to its Orchestrator. With the Harness plugin the template is `/worfy:gate-queue` by
  default. The action is refused with the reason when Autopilot runs in the Project, when the role of this Machine is not `serve`,
  when the template is empty, or while the one the last click sent is on its way, waits in the Orchestrator's queue, runs or
  has background tasks at work that it began in its own turn, not those of a Wave beside it: a second click, also from a Linked machine that lost the answer of the first or after a restart of worfy while it waits, does not send it twice.
- A PR that has waited over an hour gets one notification per PR and last commit, on either Machine. While a worfy window has
  focus, it waits for the next read of the queue. A click raises the window and opens nothing.
- Autopilot on the Machine with `serve` sends the same text once before it stops for want of a Wave.

The queue is read at most once per 5 minutes per Project, and on a failure of gh the interval doubles up to 30 minutes. A Profile
whose `github.account` could not be read counts as such a failure: without the account no red report would count. At most
100 labelled PRs are read. The skill does the work in a Session: worfy never comments, merges or edits a label.

**The mark of a rebased PR.** The pass rebases each PR onto the main branch before the checks, and the guard lets the merge
through only with the `review` mark on the head it merges. With `workflow.ci` `pr` the pass therefore runs `land --carry-review`
right after the push: the same change keeps its review. A change that differs, or a head that had no successful review, gets a new
review before the merge. Check marks are never carried.

#### On a Linked machine

`gateQueue.get` is open to a Linked machine with read-only access, and `actions.gateQueue` only with full access. The queue is
read and the Session runs on the Machine of the Project.

#### Windows

Each Machine has its own registry and Profile. For worfy's own repository, the `windows` jobs of `ci-ok` give the Windows verdict of
a PR. After the merge of a PR for which `scripts/windows-verdict-scope.mjs` prints `pc`, the owner's Windows PC runs Gate full on `main`
([ADR-0086](../adr/0086-pc-gate-full-once-per-wave.md)).

### How it works

CI on GitHub runs the same kinds of checks on Linux, macOS and Windows, so in worfy's own repository Gate full does not hold up a merge:
[ADR-0083](../adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md). The queue serves a Project in which one Machine must check
the PRs of the other: [ADR-0069](../adr/0069-cross-machine-gate-label-and-roles.md).

The e2e tests of worfy's own repository run in two CI jobs, and `scripts/ci-scope.mjs` picks the spec files of each. On Windows
(`windows-e2e`) a PR that changes the app runs the spec files its diff asks for, every one when a path is not narrowed. On macOS
(`macos-e2e`) it runs a smoke list: the first window, the application menu, the Dock, the notifications, the packaged build and the
terminal. The list is `smoke` in `scripts/e2e-specs.table.json`. Beside it run the changed spec files, the chosen spec files whose
every test skips on Windows, the chosen spec files of the table's `layout` list, which measure text, and the spec files that the same
table gives the macOS paths of the diff. That is one shard for most PRs, 2 when its tests take over 7 minutes, and up to 3 with a
macOS path. A macOS path the table does not narrow, such as a dependency, runs every spec file. When every
chosen spec file skips on Windows, `windows-e2e` does not start, unless the PR changes one of them: the change may have removed
its skip. A push to `main` runs every spec file on both: 3 macOS shards and
8 Windows shards. `scripts/e2e-shard.mjs` splits both jobs by measured
seconds per spec file, each by its own system's column of `test/e2e/timings.json`. So the longest Windows shard, with the setup
of its job, stays within 10 minutes. A regression that only macOS shows outside the smoke list turns the push run of `main` red,
not the PR.

The free plan runs 5 macOS jobs at a time, and a push to `main` asks for 8: 3 `macos-tests`, 3 `macos-e2e`, `macos-package`
and the macOS part of `harness-standalone`. With one set per merge they queued for hours, and PRs waited behind them. So each of
these jobs, shard by shard, has a concurrency group shared by every push to `main`: one job runs to its verdict, the job of the
newest push waits, and GitHub cancels an older waiting one when a newer push comes. The newest commit's verdict covers the
commits it skipped, since its code holds theirs. `ci-ok` of a push run with such a cancel is green when `main` has moved past
its commit (`scripts/ci-ok.mjs` reads the tip of `main`) and every part of the cancelled job either succeeded or never
started: `ci-ok` reads the jobs of its own run through the GitHub API (`actions: read`, its job only), and a part counts as
never started when no runner took it and it has no step. Superseded is only such a cancel, in a part that has the group
across pushes. A job cancelled after it started, which is how a job that hits its `timeout-minutes` ends, stays red; so does a
failed or cancelled Linux or Windows part of `harness-standalone`, whose three parts share one result; and so does every
cancel when the jobs of the run cannot be read. The run then ends cancelled, which `land` reads as no verdict. The cost: a
commit's macOS verdict comes with the next set that runs, up to about two sets of macOS jobs after its merge. Lint, the Linux
and Windows jobs run on every push. A pull request, a run by hand and a rerun of a failed job have groups of their own and
wait for nothing.

### Implementation

| What | Where |
|---|---|
| The run itself | `harness/hooks/gate.mjs` |
| One Gate full for a set of PRs, the screen check | `harness/bin/wave-gate` |
| Gate before merge, the e2e lock | `harness/skills/epic-wave/step-4-checks-before-merge.md`, `harness/skills/epic-wave/step-4-land-run-and-set.md` |
| Local finish | `harness/skills/ship-ticket/step-11-close.md` |
| The pass over the queue | `harness/skills/gate-queue/SKILL.md` |
| The queue as worfy reads it: role, rule of waiting, intervals | `src/main/github/gate-queue.ts` |
| Its IPC and the app's one reader | `src/shared/ipc/gate-queue.ts`, `src/main/ipc/gate-queue.ts` |
| "Process gate queue": refusals and the text | `src/main/actions/launch.ts` |
| Autopilot's turn for the queue | `src/main/autopilot/run.ts` |
| Notifications of a waiting PR | `src/main/notify.ts` |
| The menu, the palette and the read on opening | `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/renderer/palette/commands.ts`, `src/renderer/projects/useGateQueue.ts` |
| The fields "Gate fast" and "Gate full" | `src/renderer/projects/ConnectProject.tsx` |
| The e2e lock as the Stage reads it | `src/main/workflow/stages.ts`, `src/shared/workflow/pipeline.ts` |
| The registry entry of the Demo project | `src/main/getting-started/demo-template.ts` |
| The merge of ready PRs: drafts, a red main branch and the stage of its push run, `land --check` | `harness/bin/land` |
| The macOS jobs of a push for the newest commit only, and `ci-ok` over their cancel | `.github/workflows/ci.yml`, `scripts/ci-ok.mjs` |
| The Ticket a branch names and where the Tickets are, as `land` reads them | `harness/lib/tickets-place.cjs` |
| Merge only through `land`: the guard's merge section | `harness/hooks/guard.mjs` |

**Main tests.**

- `harness/bin/tests/wave-gate.test.sh`, `harness/bin/tests/wave-gate-screen.test.sh`, `harness/bin/tests/wave-gate-lock.test.sh`:
  the run over a set, the locked screen and the lock.
- `test/contract/gate-queue.test.ts`: which PR waits, and the read of the queue.
- `harness/bin/tests/land-carry-review.test.sh`: when the `review` mark goes over to a rebased head.
- `harness/bin/tests/land.test.sh`: a red main branch.
- `harness/bin/tests/land-base.test.sh`: a PR whose base is another branch, or changes while `land` runs, a stack merged from its top, and `land --main-branch`.
- `harness/bin/tests/land-moved.test.sh`: a file saved while `land --docs-add` runs, a merge queue, the `review` mark under git
  settings that hide a diff.
- `harness/bin/tests/land-stage.test.sh`: the stage of a push run in progress (`workflow.main_stage_jobs`) and a main
  branch red on another machine (`red_elsewhere`).
- `harness/bin/tests/land-check.test.sh`: drafts, the profile's CI check, `land --check <N>`, a PR with documents only,
  and the base branch and the tickets root as `land` reads them (`harness/lib/tickets-place.cjs`); `test/unit/tickets-place.test.ts`:
  the Ticket a branch names.
- `harness/hooks/tests/guard-merge.test.sh`: the guard's merge rules.

## Failure records

### Behaviour

A red Gate run leaves a record of what failed, so that a red run can be read later: a flaky test told apart from a test
that stays red, over many runs and more than one computer. The records change nothing in the Gate: the verdict file, the
markers, the cache, the `[gate] …` lines and the exit codes are the same with them or without them.

**What a red run leaves.** One entry per failed test: the runner, the file, the line of the test, its name (the describe
blocks and the test joined by ` > `), the Gate step, how long it took, the first line of its error (at most 200
characters), the attempt and the command that runs this test alone. The vitest reporter also writes an entry without a test name for a
test file that failed outside its tests, such as one that did not load, and one entry with neither a file nor a command
for the unhandled errors of the vitest run. Both count among the `<n> tests` of the line below, while `list`,
`rerun` and `report` treat them as steps without tests. The run adds the SHA, the profile, the time, the
computer and `dirty`: true when `git status --porcelain` printed anything, or failed, before the first script. The red report ends with
`--- failure records: <file> (<n> tests, <m> steps without tests)`, or with `--- failure records: not saved, <why>`
when the file could not be written. A green run, a run where nothing ran, a stopped run and a script whose environment
is missing leave no record.

**Steps without tests.** The Gate does not know the tests inside a script: the Project's test reporters tell it. A failed
script that left no usable entry, such as lint, typecheck, a build or any script of a Project without reporters, gets
one entry of the step. Its error is the first line of the script's output that holds `error`, `Error` or `FAIL`, else
its last line that holds anything. worfy's own repository has a reporter for vitest and one for Playwright. In
Playwright a test that passed on a retry, and a skipped test, give no entry.

**CI writes no records.** The reporters write only into the file the Gate gives them, and CI jobs do not run the Gate.
A `pnpm test` by hand writes none either.

**The command.** `gate-failures` is a command of the Harness, `<Harness>/bin/gate-failures <subcommand>`. `--help` lists
the subcommands, and each subcommand takes `--help` too. A missing or unknown subcommand prints the usage and exits
with 2, and so does a wrong argument of any subcommand.

| Subcommand | What it does | Other exit codes |
|---|---|---|
| `list [--json] [--days N]` | The runs that left records, own and imported, newest first: run id, time, computer, SHA, profile, number of entries, and the marks `dirty`, `imported` and the number of reruns. | 0 |
| `rerun [--run <id> \| --last] [--file <path>] [--limit N] [--dry-run]` | Runs each failed test of a red run again, alone, on the same SHA, and writes a rerun file. | 0: every test green alone. 2: at least one red alone. 3: refused, nothing to rerun, or a test without a rerun command and none red. 128 + the signal number: stopped |
| `report [--days N] [--computer <name>] [--json]` | The classes below over the runs of the last 14 days by default, and the candidates. | 0 |
| `export [--run <id> ...] [--since <days>] [--out <file>]` | The own runs of this computer, each with its rerun files, as text for another computer. | 0, also with nothing to export. 2: an unknown `--run`, personal data found, a run too long for a part |
| `import <file> \| - \| --gh <owner/repo> (--issue N \| --pr N)` | The records another computer exported, kept apart as imported. | 0. 2: a file or an export refused. 1: the source could not be read |
| `machine [--json] [--name <name>]` | The computer the records name, or a new name for it. | 0. 2: the name refused |

`list` and `report` only read. A file that is broken or of another version is skipped. Without `--json` its reason goes
to stderr. With `--json` the file and its reason are in the `skipped` field of the JSON object, and nothing goes to
stderr.

**`rerun`.** By default (`--last`) it takes the newest red run of this worktree. It refuses with code 3 and the reason
on one line when the run was imported or names another computer, since the commands of its entries are never run here,
when HEAD is not the SHA of the run, or when `git status --porcelain` is not empty. Before the first test it prints the
list and an estimate of the time from the recorded durations, and `--dry-run` stops there. `--file` keeps the tests of
one file, `--limit N` the first N. Without `--file`, a failed step without tests is named with
`step without tests, not rerun: <step>` and not run. A test whose entry has no rerun command is not run either: the
rerun file keeps it as `cannot rerun`. Playwright tests run last. When the Profile sets `workflow.e2e_lock`, they run
under that lock after the screen check, as `wave-gate` does, and the other tests take no lock. A signal ends the
running test, releases the lock and writes the rerun file with the tests that finished.

**The classes.** `report` gives each failure of a test in a run one class, from the reruns of that run on its SHA and its
computer:

| Class | Its group in the report | When |
|---|---|---|
| Flaky | `flaky` | Red in the run, green alone in a rerun. |
| Stable red | `stable red` | Red in the run, and red alone in the reruns that ran it, never green. |
| Without rerun | `without rerun` | No rerun ran it on that SHA, or its entry has no rerun command. |

A run marked `dirty` counts in no class: one line gives the number of such runs. A run in which more than half of the
failed tests were green alone is shown as `under load: <run> … <n> failed, <k> green alone`. Steps without tests are a
list of their own, by step.

**Candidates**, from the failures of the last 14 days, or fewer when `--days` is smaller:

- quarantine: flaky in at least 2 different runs, that is on another SHA or on another computer;
- Windows exception: stable red on `win32`, and on those SHAs the test did not fail on another platform other than as
  flaky. A test that is both is a Windows exception candidate only.

`node scripts/quarantine-suggest.mjs [<report.json>]` turns the candidates of `report --json` into entries of
`test/quarantine/`. Without a file it runs `report --json` of this repository's copy of the Harness. It prints the file
name and the JSON of each entry and writes nothing. A quarantine entry gets the owner `<ticket>` for a person to fill in
and lasts 14 days. A Windows exception gets the owner `worfy-windows 117` and lasts 45 days. A test that already has an
entry, or is not a test of this repository's runners, is skipped with a line on stderr. A warning says when the entries
would take the quarantine past 15 entries or the Windows exceptions past 30. Exit codes: 0, also with no candidate; 1
when there is no report to read or it is not a report; 2 for a wrong argument.

**Moving records between computers.** `export` prints parts of at most 60000 characters, so that each fits one GitHub
comment, and keeps a run with its reruns in one part. A run longer than a part has the errors of its entries cut to 80
characters. `--out <file>` writes part k to `<file>.k`. `import` reads every block that starts with
`gate-failures export v1 part <k>/<n>`, wherever it is in the text, and puts the parts of one export together. An
export with a part missing is refused whole. With `--gh` it reads the body and the comments of the issue or PR through
`gh api`, and only those by the Profile's `github.account` count. A record of this computer is not imported, one that is
already there is skipped, and the rerun commands of an imported record are never run.

**The computer.** A record names its computer by an id of 8 random hex digits, made once, and a name: `mac`, `windows`
or `linux` by the platform, until `gate-failures machine --name <name>` gives another one. A name that is the host name,
the user name or other personal data is refused. The host name counts as the privacy rules of the Harness see it (`hostNeedles`
in `harness/lib/privacy.cjs`): a common word in it is no secret, so on a host named `mac-02` the name `mac` is accepted.
This is not the Machine of worfy Link, which keeps a file of its own.

**Retention.** Records live 60 days, counted by the time inside the file. Each time a red run writes its file, the Gate
removes the older records, own and imported. A broken file, or one of another version, stays.

#### Windows

- The Gate starts a script through cmd.exe, or directly as an `.exe` or `.com` when cmd.exe cannot be given its command
  line (see Windows under Gate). `GATE_FAILURES_FILE` is in the environment of the script on both paths.
- File paths in the records are from the root of the repository, with `/`. Scrubbing knows a Windows home folder written
  with `\`, a doubled `\` or `/`, as Git Bash (`/c/…`) and WSL (`/mnt/c/…`) write it, in any letter case, and the 8.3
  form such as `RUNNER~1`.
- `gate-failures` is a Node file without an extension: `node <Harness>/bin/gate-failures <subcommand>` starts it in any
  shell, and a shell that reads its `#!/usr/bin/env node` line, such as Git Bash, starts it by its path.
- `rerun` takes the e2e lock whenever the Profile sets `workflow.e2e_lock`, on any computer. The screen check asks the
  macOS `ioreg`, so on Windows it never waits.

### How it works

**The contract with a Project.** Each script of a Gate run gets the variable `GATE_FAILURES_FILE`: the path of a file of
its own in the Gate's state folder, which no other script sees. The Project's reporters append one JSON line per failed
test, with the fields of an entry except the step. worfy's reporters write nothing without the variable. The Gate reads and
removes the file as soon as the script ends, keeps only those fields, adds the step, and writes the run file only for a
red run. A line that is not a valid entry is skipped, and its step then also gets an entry of its own that counts the
skipped lines.

**A test id without a line.** Runs are compared by `<runner> <file> > <name>`. The line moves from commit to commit, so
it is not part of the id. A renamed test, or a moved file, starts a new history.

**Scrubbing.** An export may be published in a public repository, so every text of an entry is scrubbed before it is
written, whatever the reporter did. The root of the worktree becomes `<repo>` and the home folder `~`, and the rest of
such a path is written with `/`. The user name in any home folder path becomes `<user>`. The host name becomes `<host>`
as a whole word in any case: its full name when it has more than one label, then its first label, unless that label is a
common word (`mac`, `linux`, `dev`, `server` and the like, judged without a model suffix such as `-MacBook-Pro` and without
a machine number of one or two digits), all digits, or too short (under three characters, under two before a model suffix).
A common word is no secret, and replacing it would turn ordinary text such as the platform `mac` into `<host>`. The user
name becomes `<user>` when it has at least 3 characters and is not a stand-in such as `test` or `runner`. The privacy rules of the Harness then mask what they find by shape (UUIDs, email addresses, tokens, Tailscale
addresses, host names of known shapes) and the words of the personal list `<Harness home>/user/privacy.json`.
`export` checks every field and the whole text once more, against those rules and the host name, the user name, the
home folder and the worktree root of this computer. On a finding it names the record, the field and the rule, never the
value, prints nothing else and exits with 2. While the personal list is there and cannot be read, both refuse and name it,
and a red gate says that it did not save its records. `import` checks each file against the same rules and the host name, the user name and the home folder of this
computer, and refuses one that fails.

**What scrubbing does not catch.** A word that a test prints in its own message, not inside a path: the name of a
branch, of a project or of a person, when it is not the user name, not the host name, not on the personal list and not
of a shape the rules know. Both layers miss it. Such a word belongs on the personal list.

**A computer without a host name.** The id is random and the default name is the platform, so a record says which
computer it came from without naming the host.

**The rerun is a command, not part of the Gate.** The Gate does not retry within a run, and its verdict stays as it is.
`rerun` runs the failed tests afterwards, alone, without `GATE_FAILURES_FILE`, on the same SHA and in a clean worktree.
How a red Gate full on `main` on the Windows PC is checked with `rerun`, `export`, `import` and `report`:
[ADR-0096](../adr/0096-failure-records-and-solo-rerun.md), which changes points 2–4 of
[ADR-0086](../adr/0086-pc-gate-full-once-per-wave.md).

### Implementation

| What | Where |
|---|---|
| The format of a record, scrubbing, the computer, the files, retention | `harness/hooks/gate-failures.mjs`, types in `harness/hooks/gate-failures.d.mts` |
| `GATE_FAILURES_FILE`, the run file of a red run, the line of the red report | `harness/hooks/gate.mjs` |
| The command: one module per subcommand | `harness/bin/gate-failures`, `harness/lib/gate-failures/` |
| The text of an export and its check for personal data | `harness/lib/gate-failures/transfer-common.mjs` |
| The privacy rules and the personal list | `harness/lib/privacy.cjs` |
| The e2e lock and the screen check of a rerun | `harness/lib/e2e-lock.cjs` |
| worfy's reporters | `test/failure-records.ts`, `test/failures-reporter.ts` (in `vitest.config.ts`), `test/e2e/failures-reporter.ts` (in `playwright.config.ts`) |
| Quarantine entries from the candidates | `scripts/quarantine-suggest.mjs`, with the rules of `test/quarantine.ts` |
| The order of the commands after a red Gate full on `main` | `harness/skills/epic-wave/step-4-checks-before-merge.md` |

**Files.** All of them are outside every repository. In the Gate's state folder: the run file
`failures/<tag>--<run>.json`, where `<tag>/<run>` is the name of the run's log folder and the run id, the rerun file
`failures/<tag>--<run>.rerun-<time>.json`, and the files of another computer under `failures/imported/<computer id>/`.
The computer is `<Harness home>/gate/machine.json`.

**Main tests.**

- `harness/hooks/tests/gate-failures.test.sh`: `GATE_FAILURES_FILE` per script, the run file, the report line, the runs
  that write nothing, retention.
- `test/unit/gate-failures-format.test.ts`: the format, the test id, scrubbing.
- `test/unit/failures-reporter.test.ts`, `test/contract/failures-reporter-rerun.test.ts`: the reporters, and that the
  rerun command of an entry runs exactly its test.
- `test/contract/gate-failures-cli.test.ts`, `test/contract/gate-failures-rerun.test.ts`,
  `test/contract/gate-failures-report.test.ts`, `test/contract/gate-failures-transfer.test.ts`: the subcommands.
- `test/unit/quarantine-suggest.test.ts`: entries from candidates.

## PR and CI badges

### Behaviour

Chips on the workflow Nodes. A Ticket shows them as the details of its Stage. A Session shows only the Gate of its worktree. An
Epic frame shows none. Chips wrap onto a second line and are not cut. The colours are the status colours, always with a label.

| Chip | Shown on | Meaning |
|---|---|---|
| `gate green` | Ticket, Session | The Gate's outcome is green. |
| `gate red` | Ticket, Session | The Gate's outcome is red. |
| `gate unverified` | Ticket, Session | The Gate could not verify. |
| `gate: no data` | Ticket, Session | No marker, verdict or Gate line is known, or the last run said "nothing ran". This is never green. |
| `PR #31`, `PR #31 merged`, `PR #31 closed` | Ticket | The PR of its branch. The tooltip has the address. |
| `CI passing`, `CI failing`, `CI running` | Ticket | The checks of the PR. No chip when the PR has none. |
| `VERIFIED`, `REJECTED` | Ticket | The reviewer's verdict on the head commit. No chip when there is none. |
| `gh unavailable` | Ticket | gh did not answer. The tooltip has the reason. |
| `GitHub sign-in` | Ticket | GitHub refused gh's sign-in. Its card has the reason in one line and **Open Health check**, or the Linked machine to check it on. |
| `in %TEMP%` | Ticket, Session | The worktree lies in the Windows temporary folder. The tooltip has the warning and the path. |
| `3 open threads`, `1 open thread` | Ticket | Review threads on the Ticket's PRs that wait for the user's answer, from the [PR inbox](pr-inbox.md). |
| `changes requested` | Ticket | A PR of the Ticket has the review decision `CHANGES_REQUESTED`, from the PR inbox. |
| `1/2 approvals`, `1/? approvals` | Ticket | A PR of the Ticket is open and short of the approvals its base branch asks for, from the PR inbox. Gone once GitHub approves. |

The tooltip of a Gate chip adds the worktree's path, and the tooltip of a Ticket's row sums up all its chips. A Ticket with a PR also has the
action **Open PR**, which opens the address in the browser. When the Ticket has a PR in more than one repository, **Open PR** is a menu
with an item per PR. An address that is not a page on `https://github.com/` leaves the button
inactive, and its tooltip says why.

**The Gate chip.** What it shows, in this order of priority:

1. The red marker of the worktree.
2. The unverified marker.
3. The verdict file. It is not taken when it is about another worktree or another commit than the worktree's HEAD now, so a new
   commit sets an older verdict aside. A green one shows only while `bin/verify` would answer `green` with `current: true`: its `run` is
   the one of the start marker, and its `tree` is the fingerprint of the worktree now. After an edit without a commit, during a new run,
   or for a file of an older Gate without these fields, the chip is `gate: no data`. Red and `unverified` show without that check.
4. The last Gate line in the transcripts of the Sessions started in that worktree. It counts only from a Bash call that ran the Gate
   about that worktree, or from hook output. A line quoted in a prompt or printed by another command does not count. A green line
   counts only when the Gate left neither a verdict file nor a start marker for the worktree, as a Gate older than these files does.

A marker goes first because a run that checked nothing does not clear it: after a red run, "nothing ran" leaves the worktree red.

**Which worktree.**

- A Ticket takes the worktree whose branch names it: its `Branch:` line or `<epic>/<NN>`. Otherwise it takes one whose folder carries
  its number while its branch names no Ticket. That is not taken when another Epic of the Project has a Ticket with the same number,
  because a folder names no Epic. With no worktree, a Ticket has no Gate chip.
- A Session takes the deepest worktree that holds its folder. The main checkout counts as a worktree.

**Which PR.** An open PR of the Ticket's branch first, then a merged one, then a closed one, the higher number first within each.

**The CI chip.** The checks of the PR's head are reduced to one word:

- `failing` when any check failed: `FAILURE`, `TIMED_OUT`, `CANCELLED`, `ACTION_REQUIRED`, `STARTUP_FAILURE` or `ERROR`;
- otherwise `running` when any check has not finished;
- otherwise `passing`.

One commit may have two runs of a GitHub Actions workflow, for example when a draft PR is marked ready and the second run cancels
the first; GitHub lists the checks of both. The checks of a cancelled run do not count once a newer run of the same workflow has
started on the commit, no earlier than the last `CANCELLED` check of the first run ended: the whole run goes, with the name of a
matrix that never unfolded and with the job that sums up the others (`ci-ok`). A newer run that began before that went beside the
first one and hides nothing: GitHub also reports a job stopped by its `timeout-minutes` as `CANCELLED`, so a test that hung in the
`pull_request` run stays `failing` beside a passed `push` run. A run counts as cancelled when at least one of its checks is `CANCELLED` and none failed by itself. One failure is
allowed, when it is the only one and its job started after every other job of the run had ended, which is how a job that sums up
the others looks; any other failure keeps the whole run. A run that failed is never hidden by another run, because GitHub's list
does not say of which event a run is: with `on: [push, pull_request]` a failed `pull_request` run stays `failing` beside a passed
`push` run. The checks of one run are never merged with each other. A cancelled run that nothing replaced stays `failing`. With
`concurrency` set on a job, not on the workflow, the newer run starts before the cancelled job ends, so the PR stays `failing` until the
next push. A check
without a start time or a run id (a check of another App) hides none and is not hidden, and a run with a `CANCELLED` check that has
no end time is not hidden either.

It counts every other check on the head. The merge condition of a Project may read one check (`ci-ok` in worfy's own repository), so the
chip and that condition can differ. The commit statuses `review`, `check/<name>` and `deploy` are marks of agents and not CI, so a
failed review does not turn CI red.

**The verdict chip.** It comes from the `review` mark on the PR's head commit: `success` is VERIFIED, `failure` or `error` is REJECTED.
`pending`, no mark, or a mark on an older commit gives no chip. The text of the PR's comments does not count, even when it disagrees.

**`gh unavailable`.** gh is not installed, gave no answer in time or has no network. It shows on a Ticket that has a worktree, is in work or
was claimed in a branch, and a Ticket with none of these shows nothing. While it lasts, no Ticket has PR chips. The first success brings
them back.

**`GitHub sign-in`.** In place of `gh unavailable` when GitHub refused gh's sign-in: no gh login for `github.account`, a token that
does not work (HTTP 401), gh without any token, or an organization's SAML enforcement. The pointer resting on the chip, or the
keyboard focus, opens a card with one line — the reason of the Project's [GitHub access](#github-access) row — and
**Open Health check**, which opens Settings → Health. The failure goes to Health check too. In a window on a Linked machine
the refusal is of that Machine's gh, and Settings → Health is of this Machine: in place of the button the card says "Check the gh
sign-in on <name>, in its Health check" (`src/renderer/settings/OpenHealthCheck.tsx`, for the [PR inbox](pr-inbox.md) and its search too).

**How fresh.** The renderer subscribes while the window has focus and the Project has a badge, with the Ticket branches in work; main sends
the checks at once, and then only when they changed. Main reads them again when a file of the Gate's state changes (within 1 second), when
a transcript changes (at most once per 10 seconds: an agent may have committed or run the Gate), when the window gets focus or the branches
change, and every 30 seconds in any case, which also finds a worktree or a branch changed by hand. A window without focus asks nothing, but
for one answer when its first badge appears or the branches change. A Linked machine with a worfy that does not push is asked every 10
seconds while the window has focus. Each read reads the Gate's files and `git worktree list` again, and for each worktree whose green
verdict names its HEAD and the last run it starts `git diff` and `git ls-files` for the fingerprint, without waiting for them in the main
thread. Main lists the PRs with gh at most once per 60 seconds per folder asked, whatever the rate of reading: a change on GitHub shows
within 90 seconds. After a failure the interval doubles, up to 32 minutes, and the first success brings it back to 60 seconds.

**Old and many PRs.** One read lists the 100 latest PRs in any state. A branch of a Ticket that is in work or was claimed in a branch, and a
worktree's branch that names a Ticket, are looked up on their own when not in that list: at most 10 such lookups per read, and at most
once per 5 minutes per branch. Any other Ticket has PR chips only while its PR is among those 100. A lookup that fails does not make
gh unavailable: the PRs of the list keep their chips, the branch keeps the PR of its last answer and waits 10 minutes, twice as long after each
further failure in a row, up to 32 minutes, and the Stage names that branch. No other lookup runs in that read. When the failure is GitHub's rate limit, the 60-second
interval also doubles from that moment, and neither the list nor a lookup runs until it ends.

**A Project over several repositories, and Silent mode.** Each repository is asked on its own
([ADR-0045](../adr/0045-one-ticket-one-repository.md)), and a Ticket gets its chips from the
repository its `Repo:` line names. A Ticket with several `Repo:` lines has a row of chips per repository, led by the repository's
name. A Ticket that names none of them has no Gate, PR or CI chip. The Gate chip of a Session is read from
the Project root in every case. In Silent mode a Ticket's `Branch:` line ties it to its branch.

**The GitHub account.** When the Profile names `github.account`, every gh call of a read runs as that account, and the global gh account
is never switched. Without an account, or with a value that is not a GitHub login, gh runs with the account of the login shell. An account
that gh has no sign-in for gives the `GitHub sign-in` chip, whose card names it, and never falls back to another
account. An edited Profile counts from the next read that runs gh. A Profile that could not be read (`bin/profile` gave no answer
within 15 s, or failed) is a failed read, as of a gh that failed, with that reason in the card: gh does not run, and the next good read brings the PRs back.

**Review threads.** The chips `N open threads` and `changes requested` come from the Project's PR inbox snapshot, not
from `checks.get`, and the badge runs no gh of its own. A thread counts by the rule of the group Needs my answer: it is
unresolved, its last comment is not by the user the inbox reads as, and on someone else's PR the user wrote in it. Before
the first search, with no user known, no thread counts. A PR belongs to the Ticket by the Ticket's `PR:` lines (repository and number), else by its
branch (`Branch:` line or `<epic>/<NN>`), the same rule that gives a row of the Pull requests view its Ticket chip. A Ticket
over several repositories sums the threads of all its PRs ([ADR-0104](../adr/0104-one-ticket-several-repositories.md),
item 3), and the tooltip lists each PR that waits. A Ticket whose PR the snapshot does not hold, or a Project with the PR
inbox off, has no chip. Each chip takes a line of its own under the checks chips, and the card is one line taller per
chip, so its height changes when the snapshot does. A click opens the Pull requests view on the first PR that waits, its
row expanded.

**Waits: N answers on the Pipeline board.** A card on Human review whose PRs hold such threads has the line
`Waits: 2 answers` (`Waits: 1 answer`) under `Waits: team`, summed over the PRs of a Ticket over several repositories. On
any other Stage, and with no waiting thread, the card has no such line.

**Approvals.** While a PR of the Ticket is open and short of approvals (GitHub has not approved it), the Ticket card
has the approvals chip of the [PR inbox](pr-inbox.md), `1/2 approvals`, on a line of its own below the review chips:
beside «changes requested» the pair would be wider than the card. A Ticket over several repositories shows its first PR short of
approvals, and the tooltip names it. On the Pipeline board a card on Human review says `Waits: team · 1/2 approvals`.

**Nothing is written.** The badges read. worfy runs no gh command for them but `gh pr list`, `gh auth token -u <account>` and, when a
PR of a fork is met, `gh api user`, and changes nothing on GitHub, in the Project or in the Gate's state.

#### On a Linked machine

`checks.get` and `checks.repos` are open to a Linked machine with read-only access, and its Canvas shows the same chips. Everything runs on
the Machine of the Project: its Gate files, its git, its gh and its account. A root outside the Projects of that Machine is refused.

#### Windows

`in %TEMP%` appears only on Windows, whether or not Storage Sense is on, because Storage Sense may delete files from that folder when
the disk runs low.

### How it works

- **A view over what others write.** The chips come from the Gate's files, transcripts, git and gh. worfy stores nothing of its own about
  them ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md), [ADR-0005](../adr/0005-worfy-own-state-inventory.md)).
- **The rate of asking and the rate of gh are separate.** The renderer may ask often because the tracker decides when gh runs. The
  renderer keeps one copy per Project and folder asked, shared by all badges. main has one tracker, shared with Autopilot's reads of the narrow
  fix rounds and with the Stage, so `gh pr list` of the whole list runs at most once per interval for all of them.
- **A verdict is bound to a commit.** A mark is a commit status on a SHA, and the rollup that gh gives is of the head commit only, so a push
  makes the old verdict disappear by itself ([ADR-0067](../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)). A comment's first line
  `NARROW:` is still read, for Autopilot's journal and not for a chip ([ADR-0046](../adr/0046-autopilot-narrow-round-without-owner.md)).
- **Lookups match exactly.** `--head <branch>` matches the name exactly, where `--search head:<branch>` would find `demo/18` for `demo/1`.
- **The PR of somebody else's fork is a Ticket's only by its `PR:` line.** gh finds a PR by the name of its branch, and a stranger may
  name a branch of their fork the same. A PR is the Project's own when it does not come from a fork, or when the fork belongs to the
  account the Project runs gh as (`gh api user`): you may work from your own fork. Any other PR of a fork is the Ticket's when a `PR:`
  line of the Ticket names it, by the same rules as in the [PR inbox](pr-inbox.md): so a team that works from forks sees its PRs on the cards. What gh
  does not say of a PR decides nothing, and the PR is taken by its branch; a deleted fork is nobody's.
- **Which account gh runs as is kept.** It is asked only when a PR of a fork is met, again after 5 minutes, and once for a read of many
  branches. When gh refuses, the login known before stays. When none was ever known, worfy does not guess: the Pipeline board says
  "gh could not look up the PR of branch …" with gh's reason, [Run history](flight-recorder.md), [Work track](work-track.md) and the
  Stable copy line of [Acceptance](acceptance.md) say that GitHub did not answer, and the next read asks again. On the
  board, in Run history and in the Stable copy line only a branch with no own PR beside the fork's says so, and the others keep their PRs. The merged lines of Insights are not
  counted meanwhile when a merged PR of a fork is among those read, so that none is passed by for good. An account that may never ask, as
  the token of a GitHub App ("Resource not accessible by integration") or gh with no login on github.com, holds nothing back: the lines of the other PRs are counted, those of forks are not, and the log says
  so once for each Project. Any other refusal may pass, as a 401 or a 403 of an organization's sign-in, and holds the count back. All of them follow the one rule of `src/main/github/own-pull.ts`; the runs of [Schedules](schedules.md) have no `PR:` line and go by the fork alone. On a
  GitHub Enterprise Server your own fork is not recognized: name its PR by a `PR:` line.
- **What main accepts.** `checks.get` takes a Project root or one of its repositories, and branches that are `<epic>/<NN>` or named by the
  workflow model for that repository's Tickets. Any other refuses the whole call, so the renderer sends only branches that pass. At most 500
  branches of at most 200 characters each go in one call.
- **The token.** `GH_TOKEN` comes from `gh auth token -u <account>`, once per read. It lives only in the environment of that read's gh
  processes and is not kept, logged or put into an answer ([ADR-0020](../adr/0020-profile-shared-and-personal-parts.md)).

#### Windows

Paths are compared with either separator and without regard to letter case, and the worktree tag is taken from git's spelling
(`C:/Users/someone/worfy`). To place a Gate call in a transcript, a quoted `cd` to `C:\…`, a `cd` to `C:/…`, a UNC path in quotes or Git Bash's `/c/…` is understood.

### Implementation

| What | Where |
|---|---|
| The IPC contract, and which worktree or PR a Ticket gets | `src/shared/ipc/checks.ts` |
| Handlers, what `checks.get` accepts, the app's tracker | `src/main/ipc/checks.ts` |
| Reading the Gate: registry key, markers, verdict file, transcripts, worktrees | `src/main/gate/state.ts` |
| The fingerprint of a worktree, counted without blocking main | `src/main/gate/fingerprint.ts` |
| Where the Gate's folder is | `src/main/harness/locate.ts` |
| Reading gh: runner, account, tracker, CI and verdict | `src/main/github/prs.ts` |
| Whose PR it is: a fork of the account, or of somebody else | `src/main/github/own-pull.ts` |
| Which repository a `Repo:` or `PR:` line names | `src/main/github/in-project.ts`, `src/shared/pr-inbox/rows.ts` |
| The Project's GitHub account from its Profile | `src/main/workflow/profile.ts` |
| The chips | `src/renderer/canvas/badges/ChecksBadges.tsx`, `src/renderer/canvas/badges/checks-badges.css` |
| Review threads, and the room on the card | `src/renderer/canvas/badges/ReviewThreads.tsx`, `src/renderer/canvas/badges/review-threads.css`, `src/renderer/canvas/ticket-card.ts` |
| `Waits: N answers` on the Pipeline board | `src/renderer/pipeline/board.ts`, `src/renderer/pipeline/PipelineBoard.tsx` |
| The renderer's copy, the subscription, branches in work | `src/renderer/canvas/badges/use-checks.ts`, `src/renderer/push.ts` |
| When the checks are read again and sent | `src/main/push/scheduler.ts`, `src/main/push/transcripts.ts`, `src/main/gate/state-watch.ts` |
| Open PR | `src/renderer/canvas/actions/OpenPr.tsx` |
| The Windows temporary folder | `src/main/projects/temp-folder.ts`, `src/shared/temp-folder.ts` |

Choosing an account when a Project is connected is in `src/main/github/accounts.ts` ([Projects](projects.md)). Deployments for the Stage
"Deploy" are in `src/main/github/deployments.ts` ([Workflow](workflow.md)).

**Data flow.** `useChecks` calls `checks.watch` with the folder, the Project and the Ticket branches in work (`checks.get` without focus, and to an
older Linked machine). The handler checks them and calls
`readChecks`: `git worktree list`, then `GateReader.read` for each worktree and `PrTracker.read` for the branches, plus the Ticket branches of
the worktrees. The answer is parsed against its schema, so the extra fields of a tracked PR that the Stage needs do not reach the renderer.
`ChecksBadges` picks the Ticket's worktree and PR from the snapshot and draws the chips. The slot system picks up this file by itself, through
`src/renderer/canvas/badges/index.ts`.

**Main tests.**

- `test/e2e/checks-badges.spec.ts`: the whole Feature in the app over a gh stub, with nothing written, and gh missing.
- `test/unit/checks-badges.test.tsx`: what each subject shows, the subscription and the focus, several repositories, the same folder asked by two Projects.
- `test/unit/review-threads-badge.test.tsx`: which threads count, several repositories, the click, the room on the card.
- `test/unit/pipeline-board.test.tsx`: `Waits: N answers` on Human review only.
- `test/unit/gate-state.test.ts`, `test/unit/gate-key-spelling.test.ts`, `test/contract/gate-key-agreement.test.ts`: reading the Gate,
  and the registry key agreeing with the Gate's resolver.
- `test/contract/gate-verify-agreement.test.ts`: over one worktree, the app shows green exactly when `bin/verify` answers green and current.
- `test/contract/github-prs.test.ts`: CI, the verdict, the tracker's intervals and lookups, the account and the token, what `checks.get` refuses.
- `test/contract/link-access.test.ts`: `checks.get` from a Linked machine.
- `test/unit/read-checks.test.ts`: the `in %TEMP%` mark.

## PR inbox notifications

### Behaviour

The PR inbox reads the open PRs of the user in a Project's repositories with one search every 5 minutes. GitHub's own
notifications of the user make it faster: when a notification names a PR of the Project, that PR's details are read at
once instead of at the next search. The inbox works without them.

- **What is read.** `GET /notifications?participating=true` through `gh api -i`, with the Project's GitHub account, once per
  account. With a focused worfy window the pace is GitHub's `X-Poll-Interval` (60 s when it gives none); without, every 5
  minutes. Less than 10 % of the REST rate limit left: no call until the limit resets.
- **304 means "nothing changed".** Each call after the first sends `If-Modified-Since` with the last `Last-Modified`. gh exits
  with code 1 and prints `gh: HTTP 304` on such an answer; worfy reads that as an answer, not a failure: no error in the
  inbox snapshot, no details read, the pace unchanged, and a doubled interval after a failure is back to normal. GitHub does not count a 304 against the rate limit.
- **200.** Only threads of type `PullRequest` in the Project's repositories, updated after the previous `Last-Modified`,
  count. Each such PR is read again once. Issues, releases and other repositories are ignored.
- **403 and 404.** A fine-grained token, a GitHub App or a token without the `notifications` or `repo` scope may not
  read notifications. The trigger stops for that account until worfy restarts, and the `notice` field of the inbox
  snapshot (`prInbox.get`) carries "GitHub notifications unavailable for this token — checking every 5 minutes"; every
  Project of the account gets `prInbox.changed` at once. The search goes on as before.
- **Rate limits.** A 403 or a 429 with `Retry-After` pauses the trigger for that many seconds. A 403 with less than
  10 % of the rate limit left pauses it until `X-Ratelimit-Reset`. A 403 whose message names a rate limit (GitHub's
  secondary rate limit, "You have exceeded a secondary rate limit"), and any 429, without those headers pause it for
  a minute. None of them turns the trigger off or doubles its interval.
- **Any other failure** — another status, a 200 whose body is not JSON, gh that does not start — doubles the
  trigger's interval, up to 30 minutes. The search is not touched.
- **Never "read".** worfy only reads. It never marks a notification as read: that is the user's own inbox on github.com.

### How it works

- **gh's exit code is not the answer.** gh exits with code 1 on every status above 299, a 304 included. The trigger runs gh
  in the runner's output mode `all`, so a non-zero exit still brings what `-i` printed: the status line and the headers.
  The status, `Last-Modified`, `X-Poll-Interval` and the rate limit headers are read from there.
- **The cursor.** The last `Last-Modified` is kept per account in `pr-inbox.json` of every Project of that account, so a
  restart goes on from it. Without a cursor no notification counts: the first search reads every PR anyway. A cursor
  that cannot be saved is logged and kept in memory; the PRs of that answer are read all the same.
- **Read-only.** The call has no `--method` and no fields. After every test the gh stub's log is checked for another
  method in any spelling, a field or input, `PATCH`, or a call on a thread, and the stub itself refuses them ([ADR-0105](../adr/0105-pr-reply-only-on-the-users-click.md)).

### Implementation

| What | Where |
|---|---|
| The trigger: the call, the answer, the pace, which PRs are read again | `src/main/github/inbox-notifications.ts` |
| The reader it calls (`refresh`), the snapshot's `notice` | `src/main/github/inbox.ts` |
| The cursor per account | `src/main/projects/pr-inbox-state.ts` |
| The focus of the window | `src/main/ipc/pr-inbox.ts` |

**Main tests.** `test/contract/pr-inbox-notifications.test.ts`: 304, 200, `If-Modified-Since` and the pace, 403, 404, 429,
`Retry-After`, the secondary rate limit, 500, a body that is not JSON, a Project switched off, the cursor, and the stub's
log, against `test/fixtures/gh/gh-stub.mjs`.

## GitHub access

### Behaviour

**Whose token gh takes.** gh uses one token per call, and worfy's calls do not all pick it the same way:

1. A call that goes as the Project's account — the PR inbox, PR badges, the gate queue, the review offer, the token of a Codex
   Session — gets `GH_TOKEN` from `gh auth token -u <github.account>`, the token gh keeps for that login. It wins over any
   variable of the environment.
2. Without an account, gh takes `GH_TOKEN`, then `GITHUB_TOKEN`, from its environment when one is set and not empty, and
   only then the active account it stores.
3. The Health check rows `gh` and `GitHub accounts` and the gh calls of Add project that are not about one account never pass
   the Project's account, so a variable of the environment wins there even when `github.account` is set.

A Profile that could not be read is not the second case: it may name an account, so a feature that goes as the Project's
account does not run gh as another one. The PR inbox, the PR badges, Run history and the path of a Ticket show a read that
failed, with that reason; the probe of the review offer does not run; a Codex Session starts without the token and says so
([Vendors](vendors.md)). A Harness with no registry yet has no Profile, and gh goes as in the second case.

The environment is the login shell's on macOS and the one built from the registry on Windows. On macOS a variable set with
`launchctl setenv` reaches gh only when a shell startup file exports it; on Windows a `setx GH_TOKEN …` reaches it after the
next "Check again" or a restart of worfy. One exception: the `codex app-server` process of a Codex Session starts with worfy's own
environment, so with no gh login for the Project's account a variable of launchd reaches it too. A notice for that is a later
Ticket (worfy-auth-check 08).

**git that worfy runs itself goes as the Project's account too.** The fetch and the checkout of a [scheduled
run](schedules.md#scheduled-run), the fetch of the main branch and the look for a release tag ([Workflow](workflow.md)) take
the same token when the Profile names an account and the repository's address is https, on the usual port and without a password
in it, on github.com or on a GitHub Enterprise Server gh has a login of that account for. Any other address, ssh among them, and a
Project without an account go by your own git settings, as before.

- The token stands in the environment of that one git command and of what it starts, never in its arguments, a log, an error or a
  settings file. git gives it to that host alone: not after a redirect to another host, nor to a submodule or a second remote
  elsewhere, nor through `url.<base>.insteadOf`. Your credential helpers are not asked for that host then, so none of them
  stores it. git's trace variables of your shell, the hooks of the repository and git's background maintenance are off for that
  command, and as you set them for the second one below.
- Refused with that token, the same command runs once more by your own git settings, in what is left of its time limit: a
  repository or a submodule your own login opens still opens when the token of the account was revoked or does not see it. The
  checkout of a scheduled run starts with the login that opened its fetch. The second try opens no window of a credential
  helper. No other failure is tried again.
- When the server refuses that too, the reason names the repository (the submodule, when it was one), the account and the step:
  check the account in Edit profile, or run `gh auth login`. A refusal of another server is told by git's own words. With no login of the account in gh, or a Profile that could not be read, git goes by your own settings, which
  is enough for a public repository, and the reason comes only with a refusal.
- An entry for the same host in `~/.netrc`, or an `http.extraHeader` in your git settings, still goes before the account.
- Not under the account: an Update of worfy, which goes to its own repository. git in a Session is the Session's: a hook of the
  Harness gives it the `GH_TOKEN` of the account on github.com, also in a scheduled run, and `gh auth git-credential` hands
  that to git; on a GitHub Enterprise Server a Session goes as gh's active account
  ([Skills, agents and hooks](skills-agents-and-hooks.md)).

**GitHub accounts names the source.** The row reads every entry of `gh auth status` and its state, not only whether a login is
there. When gh takes a token from a variable it says so: `alice (keyring), GH_TOKEN from the environment (alice) overrides it`.
When that token does not work the row fails — gh itself exits 1 then — even though a stored account works, and gives the
command that removes the variable (`launchctl unsetenv GH_TOKEN` on macOS, `[Environment]::SetEnvironmentVariable('GH_TOKEN',
$null, 'User')` on Windows) to copy. worfy never changes an environment variable itself. A timeout of GitHub on the token gh
uses makes the row `unknown`, and so does a gh that gave no answer at all within 15 s: it says nothing about a sign-in, so
the row asks for none. A row that is not `ok` is checked again on the focus of a window, as GitHub access is.

**The GitHub access row.** Settings → Health has one `GitHub access` row per Project of this Machine with its `origin` on
github.com, in the group Projects. It is checked after the other rows, without holding up the start, on "Check again", and
again after a feature's failure (at most once a minute per Project) or on the focus of a window when it is not `ok` and older
than five minutes. It reads the Profile's `github.account`, takes that account's token as the PR inbox does and asks
`gh api -i repos/<owner>/<repo>` for each repository. Only the name of a variable or a login is ever shown, never a token.

| What it found | Row | Level | Button |
|---|---|---|---|
| The account reaches every repository | ok: the login, the source of its token, the repositories | critical | — |
| `github.account` is empty, gh works with its own token | warn: `github.account is not set` and the source | non-critical | `Use <login>` when exactly one login gh has on github.com may push to every repository |
| gh has no login for the account | fail: `no gh login for <login>` | critical | `Sign in…`; with `GH_TOKEN` set, a command that runs `gh auth login` without it, as gh refuses to sign in while the variable is set |
| The token does not work (HTTP 401) | fail: whose token it is | critical | With `GH_TOKEN` of the environment: the command that removes it, and `Use <login>` when it applies; the account's own token with `GH_TOKEN` set: a command that runs `gh auth login` without it |
| No access (HTTP 404, another 4xx but a 403 of the rate limit) | fail: `no access to <repo> as <login>` | critical | `Use <login>` when `github.account` is empty and exactly one login gh has may push |
| No network, a timeout, GitHub 5xx or its rate limit (429, or a 403 with `Retry-After`, under 10 % of the limit left, or a message that names a rate limit, as the PR inbox reads it) | unknown: `Couldn't check: <reason>` | non-critical | — |

**A feature's failure.** The PR inbox, the PR badges, the gate queue, Flight recorder, the Ticket path, the probe of the review offer,
Submit review and Send of the drafts of replies tell Health check when GitHub refuses their sign-in: no gh login for `github.account`, HTTP 401, gh
without any token, an organization's SAML enforcement. Send and Submit review also do when the Profile
names no `github.account`, or when it could not be read, each with its own reason. The Project's row turns `fail` at once, with
the feature's name and the first line of the reason, before any check runs, so the Health check icon turns red with no call to
GitHub. Then the row is checked again, and its reason is what the PR inbox and the PR badge
show. A feature tells the same failure once while the row is `fail`; when a check has taken the row out of `fail` meanwhile, the
next refusal of GitHub turns it `fail` again. The feature's first answer after a failure takes the row back to `ok`; a Run
without Tickets, for which gh does not run, is no answer. A row that says `warn` for want of a `github.account` stays so when
Send or Submit review is refused for the same reason. The PR badges read the repositories of a Project over several one by one: an
answer for one of them leaves the row as it is while GitHub refuses another. Send and Submit review do the same for the
repository of their PR; only a refusal of the account itself, as no gh login for it, ends with an answer for any repository.
A refusal in a folder that is none of these repositories, one taken out of the Project or the common folder of the Project,
and of a PR elsewhere on GitHub, ends with the next answer for any of them, once the Harness has named the repositories.
The badges show a failure until gh runs again, and each run of gh is told once, so an old failure turns no repaired row
`fail` again. No network, a timeout,
GitHub 5xx and its rate limit are not the sign-in's fault and change no row. There is no toast and no notification: only the
icon and the line at the place of the failure.

A Profile that could not be read makes the row `fail`, critical, without running gh: it gives that reason, as the features that then read nothing from GitHub do, and what to do about it: put node on the PATH of the login shell when there is none, check again when the script took too long or the system ended it, install the Harness plugin again when the script does not start or crashes, bring back a Project folder that is not there, else repair the Profile. A `github.account` that is no login leaves gh going as without an account here; when gh works so, the warn row says `github.account is not a GitHub login` with the value, tells you to set the login that pushes, and offers no `Use <login>`. A row of a Project never opens First
run at the start; the Health check icon tells about it.

**Use \<login\>.** A click writes the Project's `github.account` — one field, through the Harness's
`bin/profile-set --field github.account`, which commits the change in the Harness home — and checks the GitHub access rows again.
There is no dialog: the button names the login. It writes only while that login is still the one that may push; otherwise it
writes nothing and says to check again. worfy never switches to an account of the keyring by itself.
A login with an underscore — an Enterprise Managed User's `name_shortcode` — gets no button: worfy does not take such a
login in `github.account` yet, and a Profile that names one does not read. Such a user signs gh in with a login worfy takes,
or, when `GH_TOKEN` stands in the way, unsets it so gh uses the login of its keyring.

### How it works

- **Same gh as the PR inbox.** The row's gh is `WORFY_GH` with worfy's own environment when that is set (a stand-in in tests),
  else `gh` with the login shell's environment, and `readGithubAccount` → `accountAuth` as the PR inbox goes.
- **The answer.** `gh api -i` prints the status line, so 401 and 404 are read from it, not from gh's message. gh's own text
  "gh auth login" with exit code 4 means gh has no token at all. The body is never shown; a reason without a status is gh's last
  line, with anything shaped as a token taken out.
- **Use \<login\> asks the stored accounts.** The one login that may push is found as the account step of Add project finds it,
  with `GH_TOKEN` and `GITHUB_TOKEN` set empty for those calls (gh reads an empty one as unset), each account's push asked with its
  own token.
- **Read-only.** Nothing here signs in, switches or logs out a gh account, or writes to GitHub.

### Implementation

| What | Where |
|---|---|
| Whose token gh takes, the answer of `gh api -i`, the commands to copy | `src/main/github/auth-diagnosis.ts` |
| git of worfy under the Project's account | `src/main/github/account-git.ts`, `src/main/github/git-access.ts`, `src/main/github/account-git-app.ts` |
| The entries of `gh auth status` with their source | `src/main/github/auth-text.ts` |
| The rows `GitHub accounts` and `GitHub access`, the one login with push | `src/main/first-run/checks.ts` |
| `Use <login>` | `src/main/first-run/actions.ts`, `src/renderer/shell/FirstRunChecks.tsx` |
| The network rows and their re-check, the gh of the rows, `bin/profile-set` | `src/main/ipc/first-run.ts` |
| What the features tell Health check: a refused sign-in, the answer after it | `src/main/github/github-health.ts` |
| The IPC contract | `src/shared/ipc/first-run.ts` |

**Main tests.** `test/contract/health-github-access.test.ts`: the cases of the table on the gh stand-in, `Use <login>` through a
recording `bin/profile-set`, `GitHub accounts` with `GH_TOKEN`, and a known token looked for in every row, message and log line.
`test/contract/git-under-project-account.test.ts`: git against a server on this machine, and the token looked for in every
argument, log, error, trace, settings file and request to another host; `test/unit/account-git.test.ts`: which addresses count.
`test/unit/auth-diagnosis.test.ts` and `test/unit/gh-auth-text.test.ts`: the answers gh 2.97 printed, in `test/fixtures/gh-auth/`.
`test/unit/github-health.test.ts`: which reasons are a refused sign-in, and when a refusal is over;
`test/unit/github-health-app.test.ts`: the repositories by the layout. A feature's message: `test/contract/pr-inbox.test.ts`,
`test/contract/gate-queue.test.ts`, `test/contract/flight-recorder-github.test.ts`, `test/contract/pr-inbox-send.test.ts`,
`test/contract/review-offer.test.ts`, `test/unit/read-checks.test.ts`.
