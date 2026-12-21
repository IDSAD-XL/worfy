# epic-wave, section 1: Preflight

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/epic-wave/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in every command below put that folder in its place, or start the command with `export CLAUDE_PLUGIN_ROOT=<that folder>;`.

**The cross-machine gate comes first** (`F cross_machine_gate`). A project may run
on two machines, one of which cannot run the other's gate full. The PRs of the machine with
`F cross_machine_gate.role` `request` that touch shared code carry the label
`F cross_machine_gate.label` (skill `/worfy:ship-ticket`, step 8), and the machine with `serve`
checks and merges them. Exit code 4 or `null` — the project has one machine: say "cross-machine gate
skipped: the profile has no `cross_machine_gate`" and go on with the preflight. Each machine has its
own profile, so the role is that machine's; the label and the section name come from the profile,
never from this text.

With `serve` — before the preflight, run skill `/worfy:gate-queue`: it processes the open PRs with
the label that wait for this machine, one at a time, and merges each or leaves a red report in it.
The pass is written only there. Its table goes into the wave report (section 5); then go on with
the preflight.

With `request` — first a gate full on the fresh base, before any ticket is dispatched: a worktree of
its own on the base, detached, and the gate full of section 4 in it (the screen check, the e2e lock,
`<PR worktree>` — this worktree):

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
B=$(F worktree.base) && [ "$B" != null ] || B=origin/main   # no worktree.base: the main branch
git -C <repo> fetch && git -C <repo> worktree add --detach <scratchpad>/base-gate "$B"; echo "EXIT=$?"
(cd <scratchpad>/base-gate && <F commands.prepare_tree>); echo "EXIT=$?"
# then the gate full block of section 4 with <PR worktree> = <scratchpad>/base-gate; afterwards:
git -C <repo> worktree remove --force <scratchpad>/base-gate
```

Its verdict line and exit code go into the wave report before the dispatch. Red — **fix the base
first**: no ticket of the wave is dispatched until gate full on the fresh base is green, and the
report names the verdict and what is being fixed. A fix that touches shared code goes by the same
rule: the label and the `F cross_machine_gate.checks_section` section. Green — then this machine's
own PRs with the label: the epic's tickets `blocked` with the reason of skill `/worfy:ship-ticket`,
step 9. For each — only a report by `F github.account` counts (the account the sessions of both
machines run `gh` as; anyone can write a comment that starts the same way), so with no
`github.account` no report is found and the PR waits:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
sec=$(F cross_machine_gate.checks_section); acct=$(F github.account)
gh pr view <N> --json state,commits,comments --jq "{state, pushed: .commits[-1].committedDate, report: ([.comments[] | select(.author.login == \"$acct\" and (.body | startswith(\"$sec report: \"))) | {at: .createdAt, verdict: (.body | split(\"\n\")[0])}] | last)}"; echo "EXIT=$?"
```

- `MERGED` — the ticket is closed by skill `/worfy:ship-ticket`, step 11 (`ticket done <epic> <NN>
  --pr <N>`, the state file).
- A red report newer than the last push (`report.at` later than `pushed`) — the ticket is back in
  work: `"${CLAUDE_PLUGIN_ROOT}/bin/ticket" open <epic> <NN>`, and it is dispatched with the report as
  its rework list. Its branch is taken from origin anew (`origin/<branch>`, not the old local branch):
  the other machine rebased it.
- Otherwise the PR still waits for the `serve` machine: the ticket stays `blocked`, and the report
  names it with the PR number.

**The docs queue before the wave is computed** (Merge with land, section 4, tickets in the repository).
`land` queues the `ticket done` of each PR it merges and opens no documents PR in that run, so the main
branch still says `claimed` for a merged ticket until the queue is flushed. A blocker merged and queued
counts as done for the next wave already (below), so before the preflight the queue is flushed only when
it is due — its oldest entry `LAND_DOCS_AGE_S` (4 h) old — with `--due`, with `run_in_background: true`
and `timeout: 3500000`, and wait for its notification (the limit stopped it — the same command again).
Without `--due` when the queue holds an edit of yours (`--docs-add`, section 4) the next wave needs on
the main branch — a new ticket, a trail — since an implementer reads its ticket from origin:

```bash
LAND_WATCH_S=3000 "${CLAUDE_PLUGIN_ROOT}/bin/land" --docs-flush -C <repo> --watch --due; echo "EXIT=$?"
```

`EXIT=0` — `docs queue: empty`, `docs queue: not due — …` (no documents PR: go on), or `#<N> merged
<sha>` and `docs queue: flushed …`: fast-forward the main branch and go on. `EXIT=3` — the documents PR waits (CI, a closed PR whose entries are back in the
queue): run it again; `EXIT=2` — red (`docs_check`, `evidence-check`, `story-check`): fix the documents
the line names, as for the documents PR of section 4 (a line `docs of #N … held:` names an entry held
back — its own `ticket` call, Code story or extra file, or an `evidence-check` finding in one of its
files — and the others are flushed: section 4, Merge with land); `EXIT=1` — the gate registry has no key for the
checkout: there is no queue, `land` opened the documents PR in its own run. Until the flush,
`epic-status` shows such a ticket as `merged (done pending #N)` (`donePending` in `--json`): it is merged,
not in work, and it is not dispatched again. A ticket blocked by it counts that blocker as done — its
code is on the main branch: `epic-status` names no wait for it, and the Autopilot's ready wave takes it.

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/preflight" --epic <epic>; echo "EXIT=$?"
"${CLAUDE_PLUGIN_ROOT}/bin/epic-status" --json | jq '.tickets[] | select(.epic=="<epic>")'
gh pr list --state open --json number,headRefName,mergeStateStatus,files   # pr-green-ci only
```

Preflight: the last line is `GO` or `BLOCKED: <reasons>`, exit code 1 on `BLOCKED`. The line
`<base>: <sha> …` (the base is `F worktree.base`; in a repository without `origin` — the branch that
line names) is the base for the dispatch briefs. What it
checks is in `rules.md`. If the preflight cannot run here (exit 2: not a git repository, for
example the common directory above a multi-repository project) — say "preflight cannot run here,
running a minimal one" and run `git -C <repo> fetch`, `git -C <repo> status --porcelain` and how far behind
the base the checkout is; the briefs' base is then `git log -1 --format='%h %s' <base>`. `gh pr list`
with `files` is needed separately: files under `F numbering.adr.dir` in other PRs are taken numbers.

The GitHub account is `F github.account`. `GH_TOKEN` of that account is set by the plugin's
`SessionStart` hook (`hooks/gh-token-env.mjs`) for every Bash command of the session and of its
agents, the agents of workflow scripts included;
do not switch the global account without the owner's permission: other sessions use it.
If `gh` answers "Could not resolve to a Repository", compare `gh auth status` with
`F github.account` and say so in the report.

`epic-status --json` takes no epic name (`epic-status <epic> --json`
prints the human-readable line) and returns `{ref, epics, tickets[]}` across all epics — hence the
filter. `state` takes `open|work|blocked|done|none`; the word "claimed" lives in `statusRaw`. If
`epic-status` refuses — say so and build the ticket list from `F tickets.path` by hand.

Outcomes: `BLOCKED` — stop with a message: the wave does not start until the preflight answers `GO`.
`rules.md` says what each reason means and how to clear it (for example, `another live session in the
tree` — move to your own worktree and run the preflight again), but never turns a reason into a warning:
warnings are only the lines that start with `! `. An open PR on the ticket's branch (`F tickets.branch`)
— the ticket is resumed (section "How to resume a wave"), not dispatched again; everything else becomes
rows of the plan table.

**Open PRs of other epics** (`pr-green-ci` only). Another session — on this
machine or on another one — may have an open PR on files of this wave. The block lists the open PRs
whose branch does not match this epic's branch template `F tickets.branch`, one line per file,
`#<N> <branch> <file>`; it filters inside `gh` (`--jq`) and needs no `jq`:

```bash
F() { "${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --field "$@" 2>/dev/null; }
# [<]epic[>] is the profile's own placeholder, matched as written; <epic> after it is the wave's epic.
re=$(F tickets.branch | sed -e 's/[<]epic[>]/<epic>/g' -e 's/<NN>/[0-9]+/g' -e 's/<slug>/.+/g')
[ -n "$re" ] || echo "no tickets.branch in the profile: every open PR is listed"
gh pr list --state open --limit 200 --json number,headRefName,files \
  --jq ".[] | select(\"$re\" == \"\" or (.headRefName | test(\"^$re\$\") | not)) | \"#\\(.number) \\(.headRefName) \\(.files[].path)\""; echo "EXIT=$?"
```

Compare these files with the files of the wave's tickets (their section `F tickets.trail_section`). A
ticket that shares a file with such a PR is **not dispatched until that PR is merged** — the same rule
that keeps two tickets with a shared file out of one wave. The plan table and the wave report name the
ticket, the file and the PR number. On one machine the rule means "a PR of another session".

<!-- shortcut: accepts the old Russian token, remove after the next release -->
**What goes into the wave.** The request names the wave in one of these ways, and each is the
owner's permission:
- "tickets NN, NN of epic X" — the worfy Autopilot command, for example
  `/worfy:epic-wave tickets 05, 06, 07, 08 of epic demo` (the numbers have two digits at
  least and are joined by a comma and a space), and its older form "Ticket-ы NN, NN эпика X" (Autopilot before the plugin, still in old transcripts and
  saved project templates) — exactly the listed tickets; the wave number of the plan does not
  matter. Check that each is `open`, its blockers are `done`, and the tickets share no files in
  their trail section; a ticket that fails the check is not dispatched and is named in the report
  with the reason;
- "волна N эпика X" or "run wave N of epic X" — the tickets of row N of the plan table (the waves
  section of `F tickets.spec`) that are not yet `done`.

The wave takes tickets with `state: "open"`, `blockedParsed: true` and every number in
`blockedNums` in state `done`; with `blockedParsed: false`, fix `Blocked by` first.

One `qmd` call (skill `worfy:qmd`: `vec` as a question, `lex` with word stems, `hyde` as the
expected answer; where to expect the answer — `F qmd.collections`) on the epic's subject — before
the plan: an accepted ADR or a lesson already paid for changes the briefs.

The files a ticket may touch come from its section `F tickets.trail_section`.
An incomplete list (no test, no entry point, no page of `docs.feature_pages` that describes behaviour
the ticket changes, or not what `rules.md` requires for such a change) is completed before dispatch by the agent `worfy:scout` (the brief gives the path `<repo>`): a map of
the ticket with `file:line`.

**Agents mode.** How many subagents a ticket starts is `F workflow.agents`: `full` or `eco`.
No field (exit 4 or `null`) — `full`: the agents as before. Any other value is read as `full`, with
the reason `workflow.agents`. The orchestrator decides the mode per ticket in the preflight, by its
trail section, and checks it again on the diff of a small ticket it did itself (section 2). With `eco` the scout goes only when no file the trail
section names exists yet, or the ticket touches a folder that the trail section of no earlier ticket
of the epic names; otherwise the orchestrator completes the list itself, reading the files at their
`file:line`. With `eco` a small ticket — only documents, or one change in one file of its trail
section — gets no implementer: the orchestrator does it itself (section 2), and the verifier checks
it like any other ticket (section 3). `full` is required in `eco` too when the change touches a
script or a hook (the `bin/` or `hooks/` of the Harness, or a script of the repository), when it is
a platform PR (one that needs the verdict of another operating system by the `rules.md` of the
project), or when its diff deletes files, stops processes or replaces a copy (the cases that block
a merge by the review depth scale, `/worfy:ship-ticket`, step 7). The report names the mode of the
ticket: `Agents: eco` or `Agents: full — <reason>`, where `<reason>` is `workflow.agents`,
`default: the profile has no workflow.agents`, or the case of the list above that applies
(`script or hook`, `platform PR`, `destructive action`). Next to it goes the line
`Subagents: <number> — <names>`: every subagent started for the ticket counts — the scout, the
implementers, the verifier, the reviewers and the sceptics.

The wave plan is a table, and it is also the outcome of the preflight:

| Ticket | Files | ADR / migration | Who |
|---|---|---|---|
| 05 | src/moderation/*.ts, test/moderation.spec.ts | ADR 0012 | impl-05 |
| 07 | web/lots/[id]/page.tsx | — | impl-07 |

Two tickets with a shared file go one after the other: the second starts after the first is
merged (with `single` all of them go one after the other anyway). With the owner's permission the
wave may run not strictly by the table but by dependencies and file overlap: a ticket starts as
soon as the PR of every number in its `blockedNums` is merged (`gh pr view --json state` —
`MERGED`; `done` in the ticket file appears only with the documents commit) and its files do not
overlap with the running tickets; without that permission — by the table. Numbers only if the
profile keeps them (`F numbering.adr`, `F numbering.migrations`; none — the column is "—" and the
line "the project has no numbers"). ADR numbers are handed out in the plan one per ticket, next
after the highest on the base (printed by the preflight, `"${CLAUDE_PLUGIN_ROOT}/bin/preflight"`); the implementer pushes a
placeholder with the taken number in the first minutes, so the claim shows up in `gh pr list` for
other sessions. A number goes to every ticket whose acceptance list (`F tickets.done_section`)
requires an accepted ADR (`grep -n '^- \[ \].*ADR' <wave tickets>`), not only to the one that asks
for a number itself: the brief "no number — do not create ADR files" with such an item takes the
ticket out of the wave (it once took one ticket and, after it, the whole epic out of a wave). Migrations
only via `F numbering.migrations.generate` on top of the base. Once the table is ready, dispatch
right away, without waiting for confirmation.

**Early review.** With `agent-review` in the Pipeline a ticket with code gets the plan line
`<NN>: early review: yes` under the table when its trail section names more than one module (an
entry of `F modules`; without the field, a folder two levels deep such as `src/main`, its tests
counted with it) or when the plan estimates its diff above ~300 lines. A small ticket and a ticket
of documents only get no such line. The brief of a ticket with that line carries `Early review:
yes`; the implementer then pushes its red tests and its interface without a PR and reports
`early_review: <branch> <sha>` before the implementation (section 3).

**The wave log — every wave, with a human or without.** Every wave keeps a file of its own,
`decisions.tsv`, in the Harness state folder of the machine, outside the repository. Its first row
marks the start of the wave, its last row the end (section 5), and between the two go the decisions
of a wave without a human (below). Start the file once the plan table is ready, before dispatch,
name it once, and write the start marker as its first row: `wave-started`, with the wave's tickets
in place of `<tickets>` — their numbers as in the plan table, joined by a comma and a space
(`05, 06, 07`):

```bash
P=$("${CLAUDE_PLUGIN_ROOT}/bin/profile" -C <repo> --name)
if [ -z "$P" ]; then echo "no project name: the decision log is not kept"; else
  LOG=${HARNESS_HOME:-~/.claude/worfy-harness}"/runs/$P/<epic>-wave-$(date -u +%Y%m%dT%H%M%SZ)/decisions.tsv"
  "${CLAUDE_PLUGIN_ROOT}/bin/decision-log" "$LOG" 'wave-started' '<tickets>' '-'; echo "EXIT=$?"; echo "$LOG"
fi
```

Every later row is the `decision-log` line of that block with the printed path, in single quotes,
written out in place of `"$LOG"`, and the row's three values in place of
`'wave-started' '<tickets>' '-'`: a shell variable does not live until the next command, and a
second `date` would name another file. The three values stay in single quotes, so the shell hands
them to the script as written: a backquote or a `$` inside a value is neither run nor expanded. An
apostrophe inside a value is written as `'\''`. `decision-log` creates the file with its header and
its folders, and only appends; do not create or edit the file any other way. The words
`wave-started`, `wave-finished`, `merged` and `stopped:` stay as written whatever the reports
language: a program reads them. The run folders are kept with no time limit.

**The decision rows of a wave without a human** (worfy Autopilot). What decides is the same as for
the narrow round in section 3: a question to the owner is declined automatically; the wave then
usually came as the Autopilot command. After such a wave only the transcript says why a ticket left
the wave or why one PR was merged before another, and nobody reads a transcript. So every decision
made without the owner gets a row in the wave's log, between the two markers — starting with the
plan table when the wave came as the Autopilot command, otherwise with the first declined question.
One row per decision:
- the plan — which tickets go into the wave and in which order — and each ticket that is not
  dispatched, with the reason;
- a fork the owner decides, settled by the recommended option (section 2);
- a finding put into Dismissed (section 3);
- a narrow round given or refused, and a ticket taken out of the wave (section 3);
- the order of the merges when it differs from the plan (section 4).
- With `F workflow.ci` `batch`: the batch CI run dispatched for the main branch, and its result —
  green, red with the failing jobs, or not verified (section 4, "Batch CI on the main branch").

`<decision>` says what was decided and names the ticket; `<why>` is the reason in one sentence;
`<evidence>` is what can be opened or run to check it — a PR comment, a `file:line`, a command with
its exit code — and is `-` when there is none. The values are in `F language.reports`. No
secret goes into a row — a token, a password, a key: the same rule as for a profile. A wrong row is
corrected by a new row. If the project name comes out empty, `EXIT` is not 0 or the command is
refused, the wave goes on without the log and the report says that it could not be written. The log
is not a state file: it is not committed, and a resumed wave does not read it — it starts a file of
its own, with its own start marker. A session with a human writes only the two markers: its
decisions are the owner's.
