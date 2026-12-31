# Flight Recorder

Flight Recorder shows what happened during one Autopilot run on one time axis: its Waves, Tickets, Stages, agents, CI
runs, gate runs, retries, waits and blocks, and above them where most of the time went. The screen is **Run history**.
It reads the run's journal and the sources that already hold the details, and stores nothing of its own. The run
itself is described on the [Autopilot](autopilot.md) page. The same **Runs** view holds [Work track](work-track.md), all the
work of a Project over a Day, a Week or a Month. New to the terms: start with [Concepts](concepts.md).

## Run history

### Behaviour

#### Opening the screen

Run history takes the whole main area of the window, in place of the Canvas. It opens
from:

- The **Runs** View button, in the footer by default ([App shell](app-shell.md)): the screen at the newest run of the
  active Project, with the runs of all its Epics in the list. The button is the pressed one while the screen is open,
  and any other View button leaves it. A Project without runs has the button too, and the screen shows its empty state.
  Without a Project the button is inactive, with the tooltip "Open a Project to see its Runs".

- **The stop toast.** When a run stops, for any reason, a toast says `Run stopped: <reason> · N done, M blocked ·
  <duration>` with the button **Open history**, which opens the screen at that run. The toast does not go away by
  itself. A Project keeps the toast of its latest stopped run only: a new stop closes the toast of the run before it,
  and a run that ended before the one whose toast is shown gets none. A window shows the toast of a run once, and not
  at all for a run that stopped before the window opened. A run started with the button, by a command in a chat or by
  the agent's tool gets the same toast. The operating system gets no notification.
- **History** right of the Autopilot status line on the Epic frame, while that Epic's run is stopped: the screen at
  that run. It goes away when the next run starts.
- **Run history** in the "⋯" menu right of the Autopilot button: the screen with the list of runs kept to this Epic,
  at its newest run. The item is always there, also on a read-only screen. An Epic whose Tickets are all done draws no
  Autopilot button, but still has "⋯" with this item when it has past runs, and with **Code story** when it has one.
- **Open Run history** in the Command palette: the screen at the newest run of the active Project.
- **Run history of <epic>** on the Work tab of the Epic overview: the list of runs kept to that Epic.
- **Open Run** of the Work track panel: the screen at that run.

Over the screen is the switch `Run history | Work track` of the Runs view ([Work track](work-track.md)). A Project shows
Run history until Work track is chosen for it. While the app runs, the view then shows Work track for that Project.
**Open Run history** in the Command palette always shows Run history and makes it the Project's choice again. The stop
toast, **History**, **Run history** in "⋯" and **Open Run** of the Work track panel name a run or an Epic, so they
always show Run history too.

**Esc** goes back to where the screen was opened — the conversation of a Session (the same Session), the Canvas or
another view — unless a dialog, a menu or a text field takes it. Opened from the Command palette or the toast of a
stopped Run, Esc goes back to the Canvas. Opening another Run from the screen itself keeps where Esc goes. Choosing
another Project in the sidebar goes back to the Canvas too.

Coming back to the screen from a view opened over it — **← Run history** of a Sequence, Esc out of a Code story — takes
the run up again: what changed meanwhile is there, a live run goes on changing, and the chosen span, the open rows and
the time window stay. If the run cannot be read any more, the notice "The timeline stopped following the Run: <reason>"
stands over the timeline as it was.

#### The header

The header has a picker of the Project's runs, newest first, each as its local start time and Epic, with `live` for a
run that goes on. A run over a queue of Epics names them in order, `worfy-faults → worfy-retry → worfy-guide`, three at
most and `+N` for the rest. Opened from an Epic's menu, the list holds the runs whose queue holds that Epic, and a chip
says `Epic filter: <epic>`. Then the facts of the chosen run:

- the Epic (`Epics` and the queue for a run over several, all of them in the tooltip), the start and the end (`now`
  while it goes on) in local time, and the duration;
- how it stopped: `running`, `stopped: <reason>`, or `no stop in the Journal` when the journal just ends: the app went
  away (a quit, an Update, a shutdown, a crash) and the run was never continued. A run that was continued after such a
  restart is one run, in the same journal under the same id, with a `restart` wait inside it (the **Waits** lane,
  below), and it says how it stopped at its real end. A stop for a
  block or a failure is in the problem colour. A run that waited for its Orchestrator says it in words:
  `start-cancelled: cancelled while it waited for the Orchestrator`; so do a run refused then or at its start,
  `start-refused: the Run was refused: <why>`, with the reason from the journal, and a queue whose last Epic waits for the
  owner: `waits-owner: the last Epic of the queue waits for the owner`, a block;
- the number of Waves, and the Tickets `done`, `blocked` and `cut-off`. `blocked` and `cut-off` are counted only once
  the run has stopped: while it goes on, a Ticket that is not done, a blocked one included, counts as `not done yet`.
  After the stop, Tickets that are none of these three count as `stopped`. A Ticket opened again after it was done is not
  `done`: its row goes through each Wave that worked on it, and one left open at the end reads
  `opened again after it was done`, or its block;
- `Retries`: the attempts from `#2` on of agents, CI runs, gate runs and scripts. They count repeats of work, not moves
  of a Ticket back to an earlier Stage: those are the arcs of its row of Stages in the
  [detail panel](#the-detail-panel);
- the Run mode, `Mode Budget-aware`, and the Epic forecast beside the share of the week the run took:
  `Forecast 18–31% · actual 24%`. [Run planning](run-planning.md) says what each part reads when it is not known. The
  mode shows whenever the journal names it; the forecast and the actual only with a `forecast` line in the journal;
- `Started by`: `the Autopilot button`, `a command in a chat`, or `a Session (autopilot_start)`. The last one
  stands for any run the tool `autopilot_start` started, whichever Session's agent called it. A journal written before
  this was recorded has no such line.

#### The summary

Under the header, three groups say where the time went:

- **Longest Stages by self time**: three cards. Self time is the duration minus the time of the spans inside it. A click
  on a card selects that Stage on the timeline and opens the rows above it.
- **Work inside Stages (summed; parallel)**: the time of implementers, verifiers, other agents, CI runs, gate runs and
  scripts, each summed over its spans, with their number. Parallel work is added up, so the sum can pass the run's
  length.
- **Waits by cause**: the total of each cause and its share of the run. The cause `background tasks` counts only the
  time when no work of the run goes on, and says `without work`: its total is shorter than its bars on the Wait lane.

#### Where the Limits went

Under the summary, the block **Where the Limits went** says what share of the 7-day Limits window the run took and on
what. Every number is an estimate from the tokens of this Machine's transcripts and carries `≈`. The heading names the
share of the week the estimate is counted from: `estimate from tokens at this window’s rate (week at 58%)`.

- **The total**: `≈22% of the week by tokens · actual 24% (journal)`. The actual is the run journal's own share, as in
  the header: `actual: unknown` when no Wave gave a sample, and a tooltip with how many Waves it counts when some
  finished Wave is not in it. A run still going has its estimate and no actual yet.
- **Not counted (journal − estimate)**: the actual less the estimate, which can be negative. Its tooltip names what the
  transcripts of this Machine do not show: other Machines, claude.ai, Live summary, Terminal AI. It shows only when the
  actual counted every Wave of the run.
- **Without an estimate** (the week is used less than 5 %, its share or reset is unknown, or nothing weighs anything) the
  total shows the tokens and `not enough data yet` with the reason, for example `the week is at 2%`, and no row shows a
  share. A run on Codex shows its tokens and no share of the week: never `Not counted`, no API dollars, and no words
  about the window's share or `not enough data yet`, since a Codex response weighs nothing against Claude's window.
- **The tabs** Tickets, Roles, Rounds, Models and Cache losses: one row per Ticket (the Orchestrator is a row of its
  Epic), role, round (first pass or rework by its cause), model and cause of a prompt cache loss, each with its share,
  its tokens and the part of its context read from the cache. On a Claude run a row's API dollars are only in its
  tooltip, as `API-equivalent`. Under Roles a hint says what Eco mode changes, with a link that opens the Orchestrator's Modes
  menu. Under Rounds each Ticket with rework lists its attempts `#2`, `#3`; a click selects that attempt on the timeline.
  Below that, each Ticket that went back to an earlier Stage has its row of Stages with arcs, as in the
  [detail panel](#the-detail-panel).

The block is read when the run opens and again when the run stops on screen, not on every change of a live run. When
the ledger cannot be read, the block says so with the reason. How the estimate is counted and what it leaves out: [Limits
ledger](limits-ledger.md).

#### The timeline

Over the tree are the controls: **Fit** (the whole run, which follows the end of a live run), **Zoom out** (twice the
stretch on screen), **Expand all**, **Collapse** (only the run and its Waves stay open), the filter field and
**Problems only**.

Below them is the time axis with a mini-map of the whole run. To zoom, drag along the axis or along the mini-map, or
use Ctrl or Cmd with the wheel around the pointer. Shift with the wheel moves the stretch. A plain wheel scrolls the
rows. The narrowest stretch is one minute. Times on the axis are local.

The rows, top to bottom:

1. The **Waits** lane: the waits of the run, one bar each, named by cause: `Limits`, `Limits budget`, `Start window`,
   `Background tasks`, `Gate queue`, `Other Machine`, `Retry after an API error` (from `turn-retry` to `resumed`, or
   to the `limits-hit` that takes it over; the wait after a passing 429 of the API too, with the reason `rate limited`) or `Orchestrator busy` (a run accepted while the Orchestrator was busy, from
   `orchestrator-busy` to `orchestrator-free`, or to the stop of a run cancelled while it waited; its reason is
   `turn`, `N queued` and the Orchestrator's tasks by name) or `restart (<cause>)`: worfy went away under a run that
   was then continued, from `run-suspended` (after a crash, which writes none, from the journal's last line before)
   to `run-continued`, the cause what `run-continued` went on after: `quit`, `update`, `shutdown` or `crash`; its
   label reads `restart (update) · 3m 00s`. A continuation that was refused (`continue-refused`) starts another such wait, up
   to the next `run-continued`. The Wave in work is cut off where the restart began; the waits for
   background tasks, a busy Orchestrator and the gate queue end there too, while a Limits, Start window, budget or
   retry wait goes on across it. In Waits by cause it is `restart`. A journal of before the restart was continued
   (a quit wrote `run-stopped` `app-quit`) reads as a stopped run with no `restart` wait. The tooltip of a `Start window` bar gives its reason:
   `outside, until <time>`, or `wave-too-long, until <time>` when the next Wave would not end inside the window. The
   time of a wait's `until` is local, as the other times on the screen, in the tooltip and in the detail panel.
2. The **Orchestrator** lane: the Orchestrator's turns. A turn links to the Tickets it touched and is not nested in
   them. An `i` mark stands for each refused dialog and each time a person stepped in, `Start now` of a waiting run
   included. A request Auto-approval answered in Shadow, On or All is an `auto-approval` line, not a refused dialog,
   and has no mark.
3. The tree: Run → Wave → Ticket → Stage → work. Work is an agent (implementer, verifier or other), a CI run, a gate run
   or a script. A Ticket that went through several Waves is one row, under the Wave it started in, with one part per
   Wave and the gap between them. In a run over a queue of Epics each Epic counts its Waves from 1, so a Wave is named
   with its Epic, `Wave 1 · worfy-retry`; two Epics may share a Ticket number, so a Ticket is named with its Epic too,
   `Ticket worfy-retry/01`. An `i` mark on the run's row stands for the start of each next Epic (`Epic 2/3:
   worfy-retry`) and for an Epic the run passed over (`Epic worfy-retry skipped: waits for the owner`, `runs
   elsewhere`, or `no Tickets found: was the Epic renamed or removed?`).

At first the run, its Waves and Tickets and the Waits lane are open. A row has `▸` or `▾`, a dot in the colour of its
kind, its name, and its outcome in words when it is not `ok`. A collapsed row draws its children as thin bars under its
own. A bar's label stands whole inside the bar or right of its end, never across another bar of the row. With room for
neither it is not drawn, and the bar's tooltip has it.

What the bars show:

| On screen | Meaning |
|---|---|
| `#2` on a bar and in its row | A retry: an implementer sent back after a REJECTED verifier, a narrow fix round, an agent started again after a Session error, a CI run again. Selecting it outlines the span that caused it with a dashed line. |
| Red `!` on a Ticket's row | A block, with its `Blocked reason:` and `Waits:`. The row is hatched grey from there until the block is cleared or the run ends. |
| A jagged, fading end | Cut off: the span has no end in any source, so it ends at the last event about it. |
| Grey hatching and a label | The source of the details is gone: `transcript deleted`, `gate logs deleted (kept 31 days)`, `GitHub did not answer` or `branch deleted`. |
| One Stage bar with several names | No source marks the boundaries between these Stages; the span notes `no boundary in sources`. |

A step that neither the journal nor any other source mentions did not happen, and has no bar.

Selecting a Wait or an Orchestrator turn highlights the rows of its Tickets.

#### Filter and Problems only

The filter field takes a Ticket (`07`, `Ticket 7`, or `worfy-pipeline/07`), an agent (its name, such as `verify-05`, or
the start of its id), a PR (`#460`, `PR 460`, `460`) or a word of a reason or of a wait's cause (`rejected`,
`background`). Digits alone match a Ticket or a PR number, never a part of a sha, an agent id or a reason. The name of
an Epic of the run (`worfy-pipeline`) keeps the spans of that Epic's Tickets, and not those of an Epic whose name begins
with it.

**Problems only** keeps the failures (`failed`, `rejected`, `blocked`, `stopped`, `cut-off`), the retries, the Tickets
with a block mark, and every wait. The run itself never counts. A Ticket the run left unfinished is `stopped` only once
the run has stopped: while it goes on, such a Ticket has no outcome and is not a problem.

The filter and Problems only work together. The rows above a kept span stay, as the way to it. Under a filter every
row is open, and a row closed there opens again with the next filter. Each run has its own filter.

#### The detail panel

A click on a bar or a row opens the panel at the bottom, with three tabs:

- **Overview**: the kind, start, end, duration, self time, outcome, attempt (with a link to the span a retry repeats),
  reason, the path in the tree, the span's note, and for a Ticket its blocks. Under them a Ticket has its row of
  Stages: the Stages it reached in this run, in a row, each with its time (`≈` when a bound is a commit's time from git
  or the span covers Stages no source separates) and its attempts `×N`. The Stages stand in the order the Ticket moved
  forward through them, the Pipeline's; a Stage it first reached by a move back stands before the Stage it moved back
  from, and before any Stage whose kind comes after its own in the list of Stage kinds (`STAGE_KINDS`; a check has no
  place there). The Stage it stood on last
  has the working colours and the word `now` (a live run) or `last`; a Ticket that reached Done has none. Each move
  back to an earlier Stage is counted on one arc per pair «from → to» under the row. An arc lands on the Stage the move
  went back to: a Gate verdict or a failed mark sends the Ticket back to Implementing, even when it left Implementing in
  the same second; such a Stage, reached for no time, has a box with no time. A line per arc under the arcs names the
  reasons: `Gate REJECTED`, `Gate NARROW` (also for a `review` status that agrees with the Gate), a mark's name such as
  `check/windows`, `new commit · reason unknown` when the head changed, and `reason unknown` when it did not. A Ticket
  that never went back has no arc and the line
  `No returns to an earlier Stage.` The row is built from the run's Stage spans already on screen: opening it reads
  nothing. The Stages and the reasons are text for a screen reader; the arcs are a picture.
- **Links**: the PR and the commit, the transcript, the Tickets, the verdict, the agent id and the Session id, those the
  span has. The PR and the commit open in the system's browser, on the page of the repository that remote `origin` of
  the Project names, on the host of that remote or the one its ssh alias stands for ([Projects](projects.md)).
  Without such a remote they are text, and their tooltip says why. The transcript
  opens where worfy shows it already, read-only from the file: an agent's in the Subagent's view, the Orchestrator's in
  the Session view. An Orchestrator turn and an agent also have **Open in Sequence**: the Orchestrator's Session in
  its Sequence view ([Transcripts and usage](transcripts-and-usage.md)), on the turn the span's start falls in, scrolled
  to the section that holds that start and lit; its **← Run history** goes back to this screen. A Ticket selects its
  row.
- **Source**: where the start and the end come from (the Autopilot journal, a transcript, GitHub, a gate log, the
  marks file of the Harness, git), and what limits the source, for example a gate run answered wholly from the green
  cache, which leaves no log.

#### The Auto-approval block

Under the detail panel, whatever is selected, a run with Auto-approval decisions shows the block **Auto-approval**. A
run without one (Off, or no request) has no block. The block has:

- the counters of each mode the run has decisions in: `On: allow · deny · park · hard-deny`, and for Shadow
  `would-allow · would-deny · would-park · hard-deny`. All shows `allow`, and `deny`, `park` and `hard-deny` only when
  there were any: a question or a plan goes to the policy at All too. A request whose park ended (`park-answered`, `park-expired`) is
  in the list but not counted again;
- with a Shadow decision in the run, `Shadow: N decisions so far`: the Shadow decisions of every run of the Project, so
  the owner can tell when the list of `would-allow` is long enough to switch to On;
- the list of the run's `auto-approval` lines in journal order, those after the stop too: the time, the outcome, the
  rule, the tool with the Subagent that asked, the targets and the command. The command and the targets are as the
  journal keeps them, shortened and with secrets as `***`; nothing is read again.

The block scrolls on its own when the list is long. A Linked machine sees the same block.

#### The Guard block

A run in which the Harness's guard hook refused a call shows `Guard · N refused` in the header, after the stop
reason, and the block **Guard** under the detail panel. A run without a refusal has neither. The block lists the
run's `guard-deny` lines of the journal in time order:

- **Time** — when the guard refused, in local time;
- **Who** — the Subagent that made the call, with its Ticket when the guard knew it, or `Orchestrator` for the main
  Session;
- **Rule** — the guard's rule in words, for example `merge outside land`; the rule's id is in the tooltip. A rule this
  build has no words for shows its id, as an old Journal shows the rules of the removed verification paths
  (`verification-path`);
- **Command** — the command as the journal keeps it, shortened and with secrets as `***`, or the tool for an edit.

worfy gives every Session it starts, on Claude Code and on Codex, the variable `WORFY_GUARD_LOG`: one file per Session
under the data folder (`guard-log/<id>.jsonl`), where the guard appends a line for each refusal. An Autopilot run reads
the file of its Session at each end of a turn and once when it lets the Session go, and writes the refusals made
since it took the Session into its journal. A Session worfy did not start has no such file, and its refusals are not
in Run history.

#### A live run

The screen can be open while the run goes on. The timeline follows it: it is computed again at most every 5 seconds
when the journal or a transcript has grown (a run on Codex: see [A run on Codex](#how-it-works)), and GitHub is asked
at most once a minute. A line marks now, a span still
going stretches to it with the word `running`, and an agent whose transcript is not there yet says
`transcript not found yet`. When the run stops on screen, the header and the list say so with the next change. A run
with no stop in its journal that is on screen when Autopilot continues it after a restart is followed again by itself.

If computing again fails, a notice says "The timeline stopped following the Run" with the reason. The timeline on
screen is the last one. Opening the run again tries anew.

#### GitHub

For a Project whose Tickets end with a PR, the PR, CI and merge facts come from GitHub with the account of the
Profile. When `gh` fails, the line "GitHub did not answer" stands over the summary, the PR and CI bars carry the same
label, and the timeline is built from the local sources. A PR from the fork of somebody else whose branch has the name of
a Ticket's is left out, with the CI of the commits that only it has, unless a `PR:` line of the Ticket names it. While gh has
never said which account it runs as, a PR of a fork cannot be told own from foreign. A Ticket whose branch has no other PR
then carries the label "GitHub did not answer" alone, with gh's reason in **Source note** of its CI bar, and the other Tickets
keep their facts; opening the Run again asks anew ([Gate and GitHub](gate-and-github.md)). **Retry** asks GitHub at once. A
Project in Silent mode or with `local-green` does not ask GitHub: its verdicts and merges come from the marks file and git.

When the Profile could not be read, its account is not known, and `gh` does not run as another one: the same line stands
there with that reason. **Retry** reads the Profile again; an open live run reads it again by itself, once a minute at most.

#### What is kept and for how long

Run history keeps no copy. A run lasts as long as its sources:

| Source | Kept |
|---|---|
| The Autopilot journal | Never cleaned by worfy, so the frame of every run stays: its Waves, waits, Tickets' statuses and stop. |
| The guard's files (`guard-log/<id>.jsonl` in the data folder) | Never cleaned by worfy. The Guard block reads the journal, not these files: a refusal is in it once the run copied it. |
| Transcripts | As long as Claude Code keeps them: `cleanupPeriodDays` of its settings, 30 days by default. The Month in progress of [Work track](work-track.md) reaches at most 31 days back, so 35 or more keeps it whole; an earlier Month needs more. |
| Gate logs | The record of each gate run (`timings.json`) for 31 days. A run folder that lost its record is labelled too. |
| GitHub | Not cleaned. |

A detail whose source is gone shows as grey hatching with the label of that source. Lines of the journal that are not
JSON or of an unknown kind are left out, and a footnote counts them.

#### On a Linked machine

A window on a Linked machine opens the Run history of a Project of that Machine while "Linked machines can work with my
Projects" is on. The runs are read on the Machine where they ran. Opening and Retry only read, so read-only access is
enough. Open in Sequence shows no turn there: the turn of a Session is not read over the link
([Transcripts and usage](transcripts-and-usage.md)). The words of an agent, a tool or a person in a run show placeholders
there in place of the values Masking hides ([Masking](masking.md)). A placeholder means one value in the whole open run: when two Sessions
of it call two values alike, the one that came later has another number there than in its chat. A placeholder an agent itself wrote,
in a text whose Session is not known, stays as it is and may be the name of a value of another Session.

### How it works

**A view, not a store.** The timeline is computed from the sources each time a run is opened. worfy writes no index of
spans and copies nothing for later ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md),
[ADR-0005](../adr/0005-worfy-own-state-inventory.md)). The run id of the journal ties the sources together. PRs and
commits are found by the branch of a Ticket and by sha; nothing is stamped into them.

**What each source gives.**

| Source | Gives |
|---|---|
| The Autopilot journal | The run and its Waves, the waits for the Limits, the budget, background tasks, the gate queue, a retry after an API error, a busy Orchestrator and a restart (`run-suspended`, `run-continued`), the Epics of a queue and their starts, the Tickets' statuses (`ticket-status`), the narrow fix round, Session errors, refused dialogs, a person's actions, the stop. |
| The Orchestrator's transcript | Its turns, the `Agent` calls and the `SendMessage` calls that resume an agent, the task-notifications. On Codex: the spawns, `send_message` and `followup_task`, and the Subagents' ends. |
| The Subagents' transcripts | The start, the end and the outcome of each agent. |
| GitHub | The PR opened and its new heads, CI runs and their retries, verdict comments, marks of agents on the head, the merge, and the label of the cross-machine gate (the wait `Other Machine`). |
| Gate logs | Each gate run: its time, outcome, head, worktree and steps. |
| The marks file and git | For Tickets without a PR: the marks, the `gate:` commits of `local-green`, the new heads and the local merge into the main branch: the local one `worktree.base` of the Profile names, without its remote (`origin/main`, `upstream/main`) unless a local branch has the whole name; when it names none, `main`, else the branch the remote's HEAD points to, else `master`. |

The journal is the frame. Two of its lines exist for Run history: `ticket-status`, because a Ticket's file holds only
its present status, and `gate-queue-finished`, the end of the "Process gate queue" turn. Three optional fields help it
too: `wave-started.session` names the Orchestrator's transcript a Wave went to, and `run-started.by` and
`run-started.tickets` say who started the run and over which Tickets. The [Autopilot](autopilot.md#the-journal-file)
page lists the lines. The Harness writes nothing into the journal, and the gate is not changed for it
([ADR-0092](../adr/0092-run-history.md)).

**Which transcript is a Wave's.** `wave-started.session` names it. A journal without that field has the Wave's text, and
the Session whose prompt with that text lies nearest the Wave's start is taken. The prompt is searched for near the
Wave's start only: the records of a transcript come in the order of their times, so the place is found by halving the
file, and the records from an hour before the start to an hour after it are read, not the whole transcript. A prompt
whose record lies more than an hour out of that order may not be found. A journal with neither, or a file that
is gone, gives the label `transcript deleted`. A transcript belongs to the Project when the folder its records name
lies in the Project's root, not by the name of its folder.

**A run on Codex.** When `run-started.vendor` is `codex`, the transcripts are read through the history of the Codex
driver, not from the Claude home: `wave-started.session` names the Orchestrator's Codex thread, and each Subagent's
own thread is read too. An agent's span starts when it is spawned (`spawn_agent`) and ends when its thread reports it
done. A `send_message` or `followup_task` to an agent that has finished starts its next span (`#2`). A Codex agent may
be named `impl_NN`; that names its Ticket the same way `impl-NN` does. A Wave whose thread Codex cannot read gives
`transcript deleted`. A journal without `vendor` is a Claude run. Each read of a thread may start a Codex process, one
thread at a time. The threads of a run on Codex are read whole at each recompute, because the Codex history is not yet
read on from where the last read stopped. A thread that grows does not make a live run on Codex compute again; its
journal growing and a new answer of GitHub do, as for any run.

**Which Ticket a piece of work is.** An agent's Ticket comes from its name (`impl-NN`, `verify-NN`), else from its
description, branch or Ticket path in its prompt. In a run over a queue of Epics the Epic in the branch or the path
picks the Ticket, and a number alone that two Epics share names neither. An agent with no Ticket named, in the
worktree of an agent of a Ticket, gets that Ticket; any other belongs to the run. A gate run belongs to a Ticket by the head of its PR, and
without a PR by its worktree.

**Spans.** A span has a kind, a start, an end or none, an outcome, a reason, an attempt, links and the sources of its
start and end. The kinds are fixed: run, wave, ticket, stage, agent, ci, gate, script, wait and orchestrator turn. A
wait, a retry and every outcome other than `ok` carry a reason. An agent's span is one stretch of active work, from
the `Agent` call or a resuming `SendMessage` to its report, and not the life of its Session.

**Stages are computed.** A Stage is not stored ([ADR-0067](../adr/0067-pipeline-in-profile-and-sha-bound-agent-marks.md)). At each
event of a source, the Stage of the Ticket is computed over the facts known up to it, by the same rules as the board of
the [Workflow](workflow.md) page. An event is a boundary: the claim, a PR opened, CI started and ended, a verdict or a
mark, the merge, `done`. Without one there is no boundary. The same function of Stage spans (`stagesOf`) makes the path
of any Ticket outside a run, whole, on the card's `↺N` ([Workflow](workflow.md#pipeline)); a Ticket's row of Stages here
comes from the spans of the run already computed, so it ends with the run and reads nothing new.

**A block is a mark, a retry is a span.** A block is not a span: it is a mark on the Ticket's row that lasts until it
is cleared or the run ends. A retry is a new span of the same kind with the next attempt number, linked to the span that
caused it.

**Self time** is the duration minus the union of the intervals of the spans inside, not their sum, because children run
in parallel. What happened after the run ended, such as a merge by hand the next day, is not part of the run.

**The live timeline.** While a window holds a live run open, main looks every 5 seconds whether the journal or a
transcript of the run has grown, and computes again only then, and once a minute for GitHub, which keeps its answer that
long, as the PR badges do. With nothing new no file is read and nothing is sent to the window. An open run that does not
go on and has no `run-stopped` is looked at by the same timer: it is computed again once its journal grows, or once
Autopilot works on its Epic and it is the Project's newest run.

- The transcripts are tailed in the worker thread of the transcript index
  ([Limits ledger](limits-ledger.md)), by one tail that the Limits ledger shares: each file is read on from where the
  last read stopped, and its parse takes only the new lines. A file is opened again only when the file system told of a
  change; an event that was lost is caught within a minute. A run with a Wave that names no Session is tailed too. The
  journal is parsed on from its last line, the record of a gate run is read once, and the journals of other runs are not
  read again.
- The same worker makes the timeline and the summary, from the facts of all sources, and answers what changed of the
  timeline: the spans that are new or changed (a span still going stretches to now, so it is one). The whole timeline is
  computed again from the facts kept; only the reading is limited to the new lines. The window gets what
  changed (`runs.patched`) and the number of the view it changes; a window that has another view opens the run again.
  The window of an older worfy gets the whole view (`runs.changed`), and so does every window after the worker was started again.
- A worker that stopped is asked once more; when that fails too, the next step, 5 seconds later, asks again. So it does
  when a worker that works on did not answer within 5 minutes. When the worker cannot start at all, the index runs in the main process, and the timeline is made there.
- The threads of a run on Codex are read whole in the main process: see "A run on Codex" above.
- A run that is over is read whole, once per computation, and kept nowhere. Of each transcript only what the timeline
  needs is held while it is read, never the whole file. What was kept of a live run goes when it
  stops and when no window holds it open.

### Implementation

#### Modules

| Path | What it holds |
|---|---|
| `src/shared/flight-recorder/facts.ts` | The contract between the readers and the model: the facts of a run, the kinds of span, outcomes, wait causes, sources and the labels of a lost source, and which reader fills each field. |
| `src/shared/flight-recorder/spans.ts` | `buildTimeline`: the spans, the tree, the Stages, the block marks, retries, cut-off spans. Pure. |
| `src/shared/flight-recorder/summary.ts` | Self time and the summary: the longest Stages, work by subkind, waits by cause. Pure. |
| `src/shared/flight-recorder/from-journal.ts` | The facts of the Autopilot journal. |
| `src/shared/flight-recorder/from-transcript.ts` | The facts of the transcripts: agents, attempts, the Orchestrator's turns, read a part at a time for a live run. |
| `src/shared/flight-recorder/from-github.ts` | The facts of GitHub: PRs, CI runs, verdicts, marks, merges, the wait `other-machine`. |
| `src/shared/flight-recorder/from-gate.ts` | The facts of a gate log and of the `gate:` commits. |
| `src/shared/flight-recorder/journal-walk.mjs`, `src/shared/flight-recorder/pr-facts.mjs` | The journal and PR parse shared with `scripts/critical-path.mjs`, plain modules with declarations. |
| `src/main/flight-recorder/service.ts` | The service: the runs of a Project, one run's timeline from all readers, the live recompute and Retry. |
| `src/main/flight-recorder/journal-tail.ts` | The journal of an open run, parsed on from its last line. |
| `src/main/flight-recorder/run-timelines.ts` | The timeline and the summary of a run, made where its transcripts are read (the transcript index's worker), and what changed of a live run's. |
| `src/main/usage/run-reads.ts` | The transcripts of a run as the worker reads them: a live run's one tail, for the timeline and for the Limits ledger. |
| `src/main/flight-recorder/tail-lines.ts` | The lines of a live run's transcripts, read on from the last read. |
| `src/main/flight-recorder/wave-prompts.ts` | When the prompt of a Wave that names no Session was sent: the search near the Wave's start. |
| `src/main/flight-recorder/transcripts.ts` | Finds and reads the Orchestrator's and the Subagents' transcripts of a run; for a run on Codex, its threads through the history part of the Codex driver. |
| `src/main/vendors/codex/history.ts` | A Codex thread as transcript entries, with the Subagents' starts and ends as `subagent` events. |
| `src/main/flight-recorder/github.ts` | Asks `gh`, at most once a minute, and the repository's page from remote `origin`. |
| `src/main/flight-recorder/gate-logs.ts` | Reads the gate logs under the Harness home. |
| `src/main/flight-recorder/local-verdicts.ts` | The marks file and git, for Tickets without a PR. |
| `src/main/flight-recorder/worktree-path.ts` | The one form of a worktree path that every reader hands over. |
| `src/shared/flight-recorder/patch.ts` | What changed between two timelines, and the second made of the first. Pure. |
| `src/main/ipc/runs.ts`, `src/shared/ipc/runs.ts` | The `runs` IPC channels, the shape of a run's view and of a change of it. |
| `src/renderer/flight-recorder/RunsView.tsx` | The Runs view: the switch `Run history \| Work track`; Run history stays mounted, hidden, under Work track. |
| `src/renderer/flight-recorder/RunHistoryView.tsx` | The screen: header, notices, summary, timeline, panel; Esc. |
| `src/renderer/flight-recorder/Timeline.tsx` | The controls, the axis and mini-map, the zoom, the rows and bars. |
| `src/renderer/flight-recorder/label-layout.ts` | Where a bar's label goes. Pure. |
| `src/renderer/flight-recorder/filter.ts` | The filter, Problems only, what a selection highlights. Pure. |
| `src/renderer/flight-recorder/DetailPanel.tsx` | The detail panel, the GitHub notice and Retry, the Auto-approval block, the Guard block. |
| `src/renderer/flight-recorder/StageRow.tsx`, `src/renderer/flight-recorder/stage-row.css` | A Ticket's row of Stages with arcs, in the detail panel and under Rounds. |
| `src/shared/flight-recorder/ticket-path.ts` | The path of a Ticket; `stageRowOfTicket` makes the row of Stages with arcs of a Ticket of the run from its Stage spans. Pure. |
| `src/shared/autopilot/guard-deny.ts`, `src/main/agent/guard-log.ts` | A line of the guard's log as a `guard-deny` journal line, the words of its rules, the count `Guard · N refused`; the log file of a Session and the reader that follows it. |
| `src/shared/autopilot/auto-approval-summary.ts` | The counters of a run's Auto-approval decisions and the line in the Orchestrator's chat at the end of a run. Pure. |
| `src/renderer/flight-recorder/SummaryStrip.tsx` | The summary. |
| `src/renderer/flight-recorder/LimitsBlock.tsx` | The block Where the Limits went, over the run's ledger of `ledger.read` (`src/shared/ipc/ledger.ts`, `src/main/usage/service.ts`). |
| `src/renderer/flight-recorder/store.ts` | The state of the screen, the run's ledger, and the rows of the tree. |
| `src/renderer/flight-recorder/stop-toast.ts` | The stop toast. |
| `src/renderer/flight-recorder/open.ts` | `openRunHistory`, which every entry calls. |
| `src/renderer/canvas/actions/AutopilotAction.tsx` | "History" by the status line and "Run history" in "⋯". |
| `src/renderer/palette/commands.ts` | "Open Run history". |
| `src/renderer/shell/views.tsx` | The **Runs** View button; `src/renderer/shell/ViewZone.tsx` draws it in its zone. |
| `src/renderer/theme/tokens.css` | The `--span-*` colours of both themes. |

#### Data flow

1. An entry calls `openRunHistory`. The window shows the view `history`, asks `runs.list` for the Project's runs and
   `runs.open` for the chosen one.
2. The service reads the run's journal from the data folder, then the transcripts, GitHub (only for Projects whose
   Tickets end with a PR), the gate logs, and the marks file and git for Tickets without a PR. Each reader hands facts
   over; `buildTimeline` makes the spans and `summarize` the summary. The run's `auto-approval` lines go into the view
   as they are; with one in Shadow the service also reads every journal of the Project for `Shadow: N decisions so far`.
   Once the timeline is there, the window asks `ledger.read` for the run's ledger, and again when the run stops on
   screen.
3. While the run is live and the window holds it, the service computes again on growth of its files and sends what
   changed, `runs.patched`. `runs.close` lets the run go when the window shows another run or leaves the view; the window
   asks `runs.open` again when it comes back to the view with that run on it.
4. `runs.retry` asks GitHub at once and answers the new timeline.
5. The stop toast comes from `autopilot.changed`: a stopped state carries the run id and its counts.

#### Windows

The model has no branch by platform. The journal is in the data folder under `%APPDATA%`, transcripts under the Claude
home in the user's profile folder, and the gate logs under the Harness home. Worktree paths are compared after
`realpath`, with `/` for `\` and in lower case on Windows, so an agent and a gate run of one worktree meet. Times come
only from inside the files, never from when a file changed.

#### Tests

These tests call no model and no GitHub: the journal and transcripts are fixtures under `WORFY_DATA_DIR` and
`WORFY_CLAUDE_HOME`, `gh` is a stand-in named by `WORFY_GH`. The shared fixture is an anonymised night run in
`test/fixtures/flight-recorder/night-run/`.

| Test | Covers |
|---|---|
| `test/unit/flight-recorder-spans.test.ts` | The span model: the tree, Stages, blocks, retries, cut-off spans, lost sources. |
| `test/unit/flight-recorder-summary.test.ts`, `test/unit/flight-recorder-summary-waits.test.ts` | Self time and the summary; the background-tasks wait without work. |
| `test/unit/flight-recorder-journal.test.ts`, `test/unit/flight-recorder-transcript.test.ts`, `test/unit/flight-recorder-github.test.ts`, `test/unit/flight-recorder-gate.test.ts` | The facts of each source. |
| `test/unit/flight-recorder-sources.test.ts` | The parse shared with `scripts/critical-path.mjs`. |
| `test/unit/flight-recorder-view.test.tsx`, `test/unit/flight-recorder-detail.test.tsx` | The screen over the night run: header, summary, `#N`, blocks, the panel; the changes of a live run; the screen left and come back to; a Ticket's row of Stages with arcs in the panel and under Rounds, with no call to main. |
| `test/unit/ticket-path.test.ts` | The path of a Ticket, and the row of Stages a run's Stage spans give: the same Stages, attempts and arcs as the path of the same events; the Pipeline's order and the target of an arc when spans are clamped or dropped. |
| `test/unit/view-return.test.tsx` | Where Esc goes back from the screen, by where it was opened. |
| `test/unit/flight-recorder-reason-words.test.tsx` | The `until` of a wait's reason in local time, in a fixed time zone and on the day the clocks change. |
| `test/unit/flight-recorder-filter.test.ts`, `test/unit/flight-recorder-label-layout.test.ts` | The filter and Problems only; the place of labels. |
| `test/unit/flight-recorder-stop-toast.test.ts` | The stop toast: one per run, the latest per Project. |
| `test/unit/canvas-actions.test.tsx`, `test/unit/palette-commands.test.tsx` | "History", "Run history" in "⋯", "Open Run history". |
| `test/unit/toolbar-runs.test.tsx` | The **Runs** View button: its place after Canvas, Session and Pipeline in a layout of the six in the toolbar, the Project it passes, pressed on the screen, inactive without a Project, its tooltip. |
| `test/unit/work-track-view.test.tsx` | The switch `Run history \| Work track`, remembered per Project. |
| `test/contract/flight-recorder-service.test.ts` | The service over all readers, the live recompute, Retry, the Auto-approval decisions of a run and the Project's Shadow decisions so far. |
| `test/contract/flight-recorder-live-steps.test.ts` | The steps of a live run: after 100 appended lines and after random changes of its files, in the main process and through a real worker, the view is the one a whole read makes; a step with nothing new opens no file and sends nothing; the prompt of a Wave that names no Session, found with no transcript read whole; a worker that dies; a lost event; who keeps a run's tail; the journal parsed as it grows. |
| `test/unit/flight-recorder-patch.test.ts` | What changed between two lists, timelines and views gives the second of the first. |
| `test/contract/main-thread-budget.test.ts` | The Flight Recorder of the heavy user's live run within the main-thread budget ([ADR-0116](../adr/0116-main-thread-budget.md)). |
| `test/contract/flight-recorder-transcripts.test.ts`, `test/contract/flight-recorder-github.test.ts`, `test/contract/flight-recorder-gate-logs.test.ts` | The readers in main. The transcripts test also reads a run on Codex from the fake app-server (`test/fixtures/codex-scripts/flight-recorder-run.jsonl`). |
| `test/contract/local-merge-main-branch.test.ts` | The local merge of a Ticket without a PR into `master`, in a run and in the Ticket's path; a main branch of another remote, and a Profile that names none. |
| `test/unit/auto-approve-summary.test.ts` | The Auto-approval decisions of a journal, their counters, the view's schema that keeps them, and the chat line at the end of a run. |
| `test/unit/guard-deny.test.ts` | The guard's log over `test/fixtures/guard-log/refusals.jsonl` and over the real hook, the `guard-deny` line and its facts, the reader, a log file per Session. `test/unit/autopilot-run.test.ts` covers the run that writes them. |
| `test/contract/runs-ipc.test.ts` | The `runs` channels. |
| `test/contract/flight-recorder-night-returns.test.ts` | The night run over `test/e2e/night-returns.ts`, a variant of its `gh` answers where Ticket 07 went back twice: its row has the arcs of the Gate's REJECTED and of a new commit. |
| `test/e2e/flight-recorder.spec.ts`, `test/e2e/flight-recorder-detail.spec.ts` | The built app: the screen, labels that cross no bar, the panel, Retry, Problems only; a Ticket's row of Stages with and without returns, in the panel and under Rounds, with axe; Links → Open in Sequence on the section of an Orchestrator turn, and back. |
| `test/contract/agent-turn-run-history.test.ts` | The start of an Orchestrator turn or an agent of the night run falls in the section of the turn main reads that the Sequence view lights. |
