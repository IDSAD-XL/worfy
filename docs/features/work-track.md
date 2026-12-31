# Work track

Work track shows all the work of a Project on this Machine over a Day, a Week or a Month on one time axis: Autopilot
runs and their Waves, Waves sent by hand, the turns of every Session and their Subagents, gate runs and merged PRs,
and above them how many hours went to each Epic. It is the second half of the **Runs** view, beside Run history, which
shows one Autopilot run in detail ([Flight Recorder](flight-recorder.md)). Like Run history, it is computed from the
sources each time it is read and stores nothing of its own. New to the terms: start with [Concepts](concepts.md).

## Work track

### Behaviour

#### Opening the view

The **Runs** View button (in the footer by default, [App shell](app-shell.md)) opens the Runs view. Over it is the switch `Run history | Work track`. A
Project shows Run history until Work track is chosen for it; then the view shows Work track for that Project while the
app runs. The choice is kept per Project and only in the memory of the window. The Command palette's **Open Run
history** always shows Run history, and makes it the Project's choice again. An entry that names a run or an Epic shows
Run history whatever was chosen: the stop toast, **History** by the Autopilot status line, **Run history** in the "⋯"
menu of an Epic, and **Open Run** of the Span panel below.

**Esc** goes back to where the Runs view was opened, as it does from Run history, unless the Span panel, another dialog, a menu or a text
field takes it. Choosing another Project in the sidebar goes back to the Canvas too.

The view reads the Work track each time it opens and each time the period changes. A Day or a Week that holds now is
live while the view is on screen: main follows it and sends each change, so the lanes grow up to the "now" line and a
new Session or Subagent gets its lane by itself. An update keeps the unfolded Sessions, the density, the open Span
panel and the scroll of the lanes. Between updates "now" moves on every 15 seconds and the work that goes on grows to
it. The whole period always fits the width of the lanes, so the "now" line stays in view. A Month and a past period are
read once; the switch, the View button or another period reads them anew. Leaving the view stops the following.
A view left open on today's Day, Week or Month moves on with the calendar: within 15 seconds after the period on screen
becomes another one — midnight passed, the Machine slept over it, the time zone changed — the view reads the new period,
so the words of the period, the lanes and the summary are always of one period. A day chosen with `‹` or by a click stays.

#### The controls

One row, left to right:

- the switch `Run history | Work track`;
- **Period**: `Day`, `Week` or `Month`, Week by default. A Week is the 7 days that end on the chosen day, today at
  first. A Month is the calendar month, from the 1st;
- `‹` and `›` with the words of the period (`Thu 5 Nov 2026`, `30 Oct – 5 Nov 2026`, `November 2026`): a Day, a Week or
  a Month earlier or later. `›` is off while no later period has begun (the Day is today, the Week ends today, the
  Month is the current one), with the tooltip "Nothing later: the period ends today";
- **Lanes**: `by Session` (the default) or `by Epic`;
- **Density**: `compact` (the default) or `comfortable`. Comfortable has taller bars, writes the name in every bar wide
  enough for it except a run's, and writes the hours in the cells of a Month. Compact writes only the names of Waves.

Main answers at once with what the quick sources gave; until then the outlines of the summary and of the lanes stand
in their places. While the transcripts and GitHub are still read, a line in
the row says `Reading transcripts, GitHub…`, and the view fills in when they come. If the whole read fails, a notice
says "The Work track could not be read: <reason>" with **Retry**. If a followed Day or Week cannot be read again for
its slow sources, the line goes and each of them is a gap "Work track could not read again: <reason>".

#### The summary

One row over the lanes:

- **Hours by Epic**: a bar and the hours of each Epic, longest first, up to six in three columns. The rest is `+N`,
  with their hours in the tooltip. Work with no Epic is `—`, last. A period without work says "No work in this period".
- **of work in total**: the hours of work in the period, each moment once. Work done in parallel counts once, so two
  Subagents in the same hour make one hour. The hours of an Epic count the same way inside that Epic, so an hour two
  Epics share is in both and the Epics may add up to more than the total.
- **PRs merged**: the PRs whose merge falls in the period.
- **Autopilot Runs**: the runs that overlap the period.
- **no-data gaps**: the parts of the period where a source holds nothing, one per source where they overlap or touch.
  The tooltip names each source and why.

Work is the turns of Sessions, the Subagents and the Waves. Gate runs, CI runs and PRs are not hours of work.

Beside the hours, **Limits by Epic · estimate from tokens**: the share of the 7-day Limits window each Epic of the
Project took in the period, as `≈18%`, heaviest first, up to four in two columns, the rest as `+N`. Work with no Epic
is `—`, last. The share is an estimate from the tokens of this Machine's transcripts, at this window's rate: the week's
share now divided by the weight of every response of this Machine since the window began. A past period is counted at
the same rate. The total next to it reads `≈32% of the week · cache losses ≈3.0%`: this Project's share and the share
the prompt cache losses cost. The other Projects of this Machine are not in it; its tooltip names their share. While
there is no estimate (the week is used less than 5%, or its share is unknown) the bars carry tokens, the total says
`not enough data yet`, and its tooltip says why. Codex work has tokens but no weight: only Claude responses are
weighed, so an Epic worked only by Codex shows its tokens, never `≈0%`.

The total is framed as a button and ends with a disclosure sign `▸`, unlike the hour figures beside it: a click on
it opens **Where the Limits went · <period> · estimate from tokens at this window's rate (week at
N%)** under the summary, the sign turns to `▾` while it is open, and a second click closes it. Its tooltip names the
breakdown. The panel has the tabs **Tickets**, **Roles**, **Rounds**, **Models**, **Vendors** and **Cache
losses**. A row has its bar, its share, its tokens and how much of its context was read from the prompt cache; its API
dollars are only in its tooltip, as `API-equivalent`. A row of Codex work (the Codex Vendor, a Codex model, a
Ticket worked only by Codex) has its tokens and `—` for its share, with no dollars. The other Projects of this Machine are one row, **Other Projects
on this Machine**, with no names. **Roles** ends with a hint about Eco mode and a **Modes** link that opens the
Orchestrator's Modes menu. **Cache losses** lists each cause that lost anything — compaction, model switch, after a
Limits wait, pause > cache life, tools changed, unknown — with the losses, the tokens written again and their share.
**Esc**, `✕` and a second click on the total close it, and the keyboard focus goes back to the total. Work outside this Machine (a Linked machine, claude.ai) is not counted. How the estimate is
counted and what it leaves out: [Limits ledger](limits-ledger.md).

#### The lanes

Over the lanes is the time axis, in local time: every two hours on a Day, a button per day on a Week, which opens that
Day. A diamond on the axis marks each PR merged in the period, at the time of its merge. On a Day with room for them, the
diamonds carry the PR number. A line marks now.

Under the axis of a Day or a Week, two narrow rows hold marks:

- **CI runs · GitHub**: a mark per CI run of the period, as long as the run (at least a few pixels), coloured by its
  outcome: green `ok`, the problem colour `failed`, grey `stopped`, blue while it runs.
- **Ticket status · git log**: a dot per change of a Ticket's `Status:`, at the time of the change; a change to
  `blocked` is orange.

A mark's tooltip is that of a bar; a click on it opens the Span panel. The two rows are the same `by Session` and
`by Epic`. Marks that would lie on one another at the current scale are drawn as one mark with their count, in the
colour of the worst of them, so a red CI run among green ones shows red and a change to `blocked` shows orange. A CI
run is at least 4 pixels wide, a status change is a dot 8 pixels wide centred on its time, and the mark with a count
is 14 pixels wide (18 for two digits, 24 for three), starting at its first run or centred on its first change; a mark
that starts left of the right edge of the group before it joins that group, so nothing covers a count. Its tooltip
starts with the count (`17 CI runs`, `17 Ticket status changes`) and has a line per mark; a click opens the mark whose
colour it shows, the latest of those.

**by Session**, top to bottom:

1. **Autopilot Runs**: each run as a framed bar, with its Waves as framed bars on it. A Wave sent by hand, outside
   any run, is here too. A run continued after a restart is one bar, and its `restart` wait is a hatched bar on it,
   named by its cause, `restart (update)`, with its time in the tooltip: the same wait Run history shows. A wait is
   not work: it counts in no hours and is on no Epic lane.
2. A lane per Session, in the order of its first work in the period: its turns. A Session with Subagents has `▸` and
   the number of its Subagents, and draws them as a thin strip under its turns. `▸` unfolds them: a lane per Subagent
   name, and a Subagent that started Subagents has their lanes under its own. The time the Session waited for your
   answer, to a permission request or a question, is hatched over its turns; an error is a thin line in the problem
   colour: the agent's process stopped with one, or a part of a turn ended with one (not one you interrupted). Both come
   from worfy's journal of the Session's states, carry no text on the lane and name themselves in the tooltip with fixed
   words, `Waits for you · permission` or `Turn ended with an error`, and their times. A wait not answered yet grows
   up to now, past the end of the turn too when a Subagent in the background asked. A wait whose end the journal lost ends
   where the Session worked on with no open request, or stopped. They are not work: no hours and no Epic lane. A Session
   of the Canvas with no transcript yet, such as one waiting on its first call, gets its lane by its Node's title when it has a wait or an error in the period.
3. **Gate runs**: each gate run of the Project's worktrees.

**by Epic**: a lane per Epic with its hours, longest first, `—` last, holding the Waves, turns and Subagents of that
Epic; then **Gate runs**. Run bars are not on the Epic lanes. Switching the lanes does not read again.

A lane's name carries its marks. `hidden` is a Session whose Node is hidden or archived on the Canvas. `archived` is a
Session with no Node on the Canvas: its Node was removed, or it never had one. A Session on Codex has the chip `Codex`.

Bars of one lane that overlap go side by side, up to four lines; more share the last one. The colours tell Session
turns, implementers, verifiers, other Subagents, runs and Waves, and gate runs apart; a bar whose outcome is `failed`
or `rejected` is underlined in the problem colour. The legend at the bottom names them, with `waits for you` and `error`, and says "All Sessions of this
Machine, hidden and archived too · titles only · times are local". A bar's tooltip has its name, its start and end as
the source has them (not cut to the period), its duration, its outcome when it is not `ok`, `going on` for work with no
end yet, its Epic and Ticket, and its PR.

Work with no end in its source is drawn up to now. A turn or a Subagent with no end whose transcript was written in the
last 15 minutes goes on; an older one ends at its last record, as `cut-off`.

#### The Month

A Month is cells, not bars. The axis has a button per day with its date, the letter of its weekday and the number of
PRs merged that day. Each lane has a cell per day, shaded by its hours of work that day: the busiest cell of the Month
is the full shade, counted between 4 and 14 hours. The Gate runs lane counts its runs instead, full at 20, and the
tooltip says how many failed. Comfortable writes the number in each cell. A click on a day, on the axis or in a cell,
opens that Day. A Month has no rows of CI runs and status changes: they are on its Days and Weeks.

#### No data

Where a source holds nothing, the lanes it fills are hatched grey, with the source and the reason in the tooltip. A
hatched stretch wider than 110 pixels also carries the label `no data · <source>`:

| Source | Hatched on | Reason |
|---|---|---|
| Claude Code transcripts | Session lanes on Claude Code | The part of the period before Claude Code's `cleanupPeriodDays` limit and before the oldest transcript of the Project left: "Claude Code deletes transcripts after N days (cleanupPeriodDays): none is left from this time". |
| Codex history | Session lanes on Codex | "Codex history did not answer"; "Codex did not give this thread" for one thread, until a later read gets it. Archived Codex threads are not read: a lane "Codex archived threads", hatched over the whole period, stands for them when the Project has any Codex thread. |
| gate logs (`timings.json`) | Gate runs | The part of the period before the later of 31 days ago and the Project's oldest gate record: "Gate logs are kept 31 days: the records of older gate runs are deleted". |
| Run journals, Wave markers | Autopilot Runs | The source could not be read. |
| GitHub | the row of CI runs | "GitHub did not answer: <reason>", from the part it did not read to the end of the period; over the whole period when gh never said which account it runs as and a PR or a CI run of a fork needs it. |
| git log of the Ticket files | the row of Ticket status changes | "git did not answer: <reason>". |
| journals of Session states | no lane: only the count of the summary | "The journals of Session states could not be read: <reason>". A Session with no journal has no waits and no errors, and no gap. |

A Session whose own transcript is gone still has its lane, hatched. Every gap counts in **no-data gaps** of the summary.
A Month has no rows of marks, so a GitHub or git gap shows there only in that count. A failed source never empties the
view: the others still come.

#### The Span panel

A click on a bar, on a PR's diamond or on a mark of CI runs or status changes opens a panel on the right:

- the Span's name, what it is (`Autopilot Run`, `Wave`, `Session turn`, `Subagent · implementer`, `Gate run`, `PR`,
  `CI run`, `Ticket status change`…) and whose Session;
- **When**, **Duration**, **Epic**, **Ticket**, **PR** and **Outcome**, with the times as the source has them, not cut
  to the period. A PR's outcome is `merged`. A status change is a moment: **When** is one time, **Duration** is `—`,
  and **Outcome** is the change, such as `claimed → done`;
- **Open Session**: the Session on its Node of the Canvas, live while worfy runs it; without a Node, its transcript
  read-only in the Session view. A Subagent opens its Session. Off for work of no Session;
- **Open in Sequence**, for a Session turn and a Subagent: the same Session in its Sequence view, on the turn the Span's
  start falls in, scrolled to the section that holds that start and lit; its **← Work track** comes back here. A Wave
  sent by hand has no Run history, so this is the way into the turns of its agents;
- **Open Run**: Run history at the run the Span is part of. Off for work outside a run, a Wave sent by hand included;
- **Open PR**: the PR's page in the system's browser, on the repository that remote `origin` of the Project names.
  Off, with the reason in its tooltip, when no PR is known or the remote is not a repository on a GitHub host;
- the Limits of the work: **Tokens**, **Read from cache** and **Share of the week**. The ledger counts by Run, Ticket
  and Session, so the line above them says whose: a Run and its Waves give the Run's, a Span with an Epic and a
  Ticket gives the Ticket's in the period, other work its Session's in the period. A gate run has none. Without an
  estimate the share says `not enough data yet`, with the reason in its tooltip. Codex work — a Codex run, or a
  Ticket or Session with tokens and no weight — says `no share: Codex responses are not weighed`;
- the line `Source: <source>. Only titles are shown here; the contents of turns never enter Work track.`

**Esc** and `✕` close the panel; that Esc does not leave for the Canvas. A panel left open while another view is on
screen, this one or «Where the Limits went», takes no Esc of that view and is still open on the way back. Another period or Project closes it too. The
chosen bar is not highlighted, and the panel opens only with the pointer.

#### What is not in it

- **Only names.** A Session's name, a Subagent's name and description, the Epic, the Ticket, the PR number and title,
  the name of a CI workflow and of a gate run. The text of prompts, answers and reports never reaches the view. A wait
  or an error of a Session is named by worfy's own words; the request, its tool and the error's text stay out.
- **Only this Machine.** The work of a Linked machine shows only as its PRs merged on GitHub.
- **Terminal and Terminal AI.** A shell keeps no transcript, and Terminal AI asks Claude Code to keep none.

#### On a Linked machine

A window on a Linked machine opens the Work track of a Project of that Machine while "Linked machines can work with my
Projects" is on. It is read on the Machine the Project is on, from that Machine's sources. Reading changes nothing, so
read-only access is enough. A Day or a Week that holds now is followed there too, and its changes come over the link;
access turned off lets the period go. The names of Sessions and Subagents and why a source has no data go there masked
([Masking](masking.md)). Open in Sequence of the Span panel shows no turn there: the turn of a Session is
not read over the link ([Transcripts and usage](transcripts-and-usage.md)).

The days are those of the window. It sends its time zone with the period, and the Machine counts the end of the period
and its days there: a Day is the whole local day of the person who looks, also when the Machine is in another time zone
or its clocks change on another date. "Limits by Epic" and the chips of the Canvas take the same period. When either side
is a build from before that, or the Machine does not know the zone, the Machine counts in its own zone, as it did.

### How it works

**A view, not a store.** Work track is computed from the sources each time it is read. worfy writes no index of work
and copies nothing for later ([ADR-0002](../adr/0002-worfy-is-a-view-over-the-workflow.md),
[ADR-0005](../adr/0005-worfy-own-state-inventory.md), [ADR-0092](../adr/0092-run-history.md)). Only the readers' own
caches outlive a read: the parse of each transcript file, by its path, modification time and size; the answer of GitHub
for a minute. The Claude Code transcripts are read by the transcript index of the Limits ledger
([Limits ledger](limits-ledger.md)), in a worker thread of its own: it hears of changed files by a watch of the file
system, reads only those, and keeps its parses in `<WORFY_DATA_DIR>/usage-index/` across starts (the Amendments of
ADR-0005 and ADR-0092 of 2026-12-01). A transcript file that only grew is read on from where the last read stopped, and
its kept parse takes the new lines; one replaced, cut shorter or written anew in place is parsed again from its start.

**The sources.**

| Source | Gives | Kept |
|---|---|---|
| The Autopilot journals | Runs and their Waves; the `restart` wait of a run continued after a restart. | Never cleaned by worfy. |
| The Wave markers of the Harness | Waves sent by hand: the first row `wave-started` with the Ticket numbers, the last `wave-finished`. | worfy does not clean them. |
| Claude Code transcripts | The turns of every Session of the Project and their Subagents. | `cleanupPeriodDays` of Claude Code's settings, 30 days by default. The Month in progress reaches at most 31 days back, so 35 or more keeps it whole; an earlier Month reaches further back (October seen on 7 November starts 37 days before). |
| The Codex history | The turns of Sessions on Codex. | As long as Codex keeps the thread; archived threads are not listed. |
| GitHub | PRs merged and CI runs. | Not cleaned. |
| Gate logs | Each gate run: time, outcome, worktree. | The record of a run (`timings.json`) for 31 days. |
| The git log of the Ticket files | Each change of a Ticket's `Status:`. | Not cleaned. |
| worfy's journals of Session states (`<WORFY_DATA_DIR>/session-states/`) | The waits of a Session for a person's answer and its errors, for each Session the period's work names or the Canvas holds. | 35 days after the last write ([Storage and diagnostics](storage-and-diagnostics.md)). |

**Which work is the Project's.** A transcript is the Project's when the first folder its records name lies in the
Project's root, a worktree under it included; files last written before the period are not opened. A gate run is the
Project's when its worktree lies in the root. GitHub is the repository of remote `origin`; a Project without one reads
no GitHub. Wave markers are read from the folder of the Project's Profile name in the Harness home; a Project whose
Profile cannot be read has none.

**Which Session.** A Session's name is the title of its Node on the Canvas. Without a Node it is `Session` and the first
four characters of its id, with the last part of its folder. The title Claude Code writes into a transcript is the
model's text, so it is not used.

**A Wave of a run and its marker are one Wave** when they have the same Epic, overlap in time and share a Ticket, or
neither names one: the journal's stays, with its run. A marker with no `wave-finished` goes on for a day, then ends at its last row as
`stopped`. A run goes on while its journal has no stop, it is the Project's newest, and Autopilot works on its Epic, for
a run over a queue of Epics on any Epic of the queue.

**Which Epic.** A run, a Wave and a PR or CI run on a branch `<epic>/<NN>` name their Epic. From the fork of
somebody else that branch names none ([Gate and GitHub](gate-and-github.md)): the PR and its CI are shown with the Ticket
whose `PR:` line names the PR, else without one. A run over a queue is named by its first Epic, and each of its Waves by the Epic its journal line names. A turn or a Subagent with no
Epic of its own takes the Epic of what it is nested in: a Subagent the Wave it worked in, a Subagent started by a
Subagent that one's. A turn or a Subagent of the Session a run's Wave went to, begun inside that Wave, is nested in it.
The Wave's prompt can reach the transcript just before the journal has the Wave's start, so a turn begun up to 5 seconds
before counts too, as in Run history; when two Waves fit, it is the later one's.
With no Epic anywhere up the chain, it is `—`, never a guess.

**Hours** are the union of the intervals of the work in the period, not their sum, as self time is in Run history. A
day of a Month counts the part of the work inside that day.

**Slow sources.** On a first read a Month takes about 12 seconds for the transcripts and about 50
seconds for GitHub. Main reads them in the background:
its first answer names them in `loading`, and the view asks again, waiting for them. GitHub is read a week at a time
(one search of the merged PRs) and a day at a time (the CI runs). The first call that fails stops the read: the rest
of the period is a gap, and what was read before it stays. Over 1000 PRs in a week or 1000 CI runs in a day, the rest
is not read.

**Codex threads** are read one after another, each by a `codex app-server` of its own, and kept while the thread does not
change. A failed read is not kept: a read of a period a minute later or more tries that thread again. It tries such
threads one by one, the one tried longest ago first. The first that fails again ends those tries for a minute, so while
Codex does not answer they cost one try a minute and not one for each thread.

**Following a period.** Main can follow a Day or a Week that holds now for a window, as Run history follows a live
run. `workTrack.watch` answers as `workTrack.read` does without waiting, and sends the slow sources as soon as they are
in. After that main computes the period again only when a source signals: the transcript index heard of a changed file,
worfy wrote a line to a run journal of the Project, worfy's journal of Session states wrote a wait begun or ended, a
change of state or a result of any Session (the signal comes once the line is in the file), or GitHub's minute passed. However many signals come, it computes at
most once in 5 seconds, and it sends the result as `workTrack.changed` only when the facts, the Sessions, the gaps or
the slow sources still being read differ from what it sent before. A gap that runs up to now, such as the Codex archived
threads or a source that failed, does not count as changed because its end moved with the clock. A change of a Ticket
file, as the workflow model's watch sees it, has the Ticket status read from git again at most once a minute; a
computation before that keeps the status as last read. A Month and a past period are answered and not followed; a Day
or a Week that ends while followed is let go at its next signal. A window follows one period of a Project:
watching another period, `workTrack.unwatch` or the window closing ends it, and the last window to leave stops the
signals and the timers. The view asks with `workTrack.watch` each time it reads, takes `workTrack.changed` for the
Project and the period on screen only, and asks `workTrack.unwatch` when it leaves the screen. While it is on screen it
also compares, every 15 seconds, the start of the period on screen with the one it last asked for, and asks again when
they differ; a read that failed is not repeated by this.

**Waits and errors of a Session.** Each computation reads the journal of states of every Session the period's work
names, the transcripts know or the Canvas holds, through the journal's own reader. A wait runs from its start to the end
of the same request, past the end of the turn too. One with no end line ends where the Session worked with no request
open: it left `needs_permission` for `busy`, or began a turn that did not go on to `needs_permission` at once. Else it
ends where the Session closed or failed, or at the last line before the Session started again. With none of these it goes on while the app runs the Session, and ends at the journal's last line when
it does not (worfy or the Machine went down during the wait). An error is the moment of a state `error` or of a result marked as an error and not interrupted.

**Ticket status changes.** Two `git log -p` reads over `.scratch/*/issues/*.md`: the main branch (the Profile's
`worktree.base`, else the HEAD of the remote, else `main` or `master`; without a remote, and with `local-green`, the local one) from the start of the
period, and the remote branches not in it with 14 days more before the start. A change is the `Status:` line in the
first 15 lines of a file going to another state. Its time comes from the value when it has one, else from the commit.

### Implementation

#### Modules

| Path | What it holds |
|---|---|
| `src/shared/work-track/facts.ts` | The contract between the readers and the model: the kinds of fact, the sources and their names on screen, a Session, a gap, the period. |
| `src/shared/work-track/lanes.ts` | The spans of the period, the lanes `by Session` and `by Epic`, a Session's waits and errors, the work on no lane, the rows of CI runs and status changes with their gaps. Pure. |
| `src/shared/work-track/summary.ts` | The summary: hours, hours by Epic, PRs merged, runs, gaps, and each day's hours and merges. Pure. |
| `src/shared/work-track/status-value.ts` | The parse of a `Status:` value: the state and its time. Pure. |
| `src/main/work-track/service.ts` | The service: every source of a period, the slow ones in the background, the summary; the waits and errors from the journals of Session states; following a Day or a Week that holds now. Writes nothing. |
| `src/main/work-track/transcripts.ts` | The transcripts of every Session of the Project, cut to names as each line is read, and the Codex threads. |
| `src/main/work-track/github.ts` | The PRs merged and the CI runs of a period through `gh`. |
| `src/main/work-track/harness-state.ts` | The gate runs and the Wave markers in the Harness home. |
| `src/main/work-track/ticket-status.ts` | The Ticket status changes from git. |
| `src/main/ipc/work-track.ts`, `src/shared/ipc/work-track.ts` | The channels `workTrack.read`, `workTrack.watch`, `workTrack.unwatch` and the event `workTrack.changed`, the shape of their answers, and the app's signals of a followed period. |
| `src/renderer/flight-recorder/RunsView.tsx` | The Runs view: the switch `Run history \| Work track` and which half each Project shows. |
| `src/renderer/work-track/WorkTrackView.tsx` | The view: the controls, the summary, the lanes, the panel, the legend. |
| `src/renderer/work-track/Lanes.tsx` | The axis, the rows of CI runs and status changes, the names of the lanes and their bars, the gaps. |
| `src/renderer/work-track/MonthGrid.tsx` | The Month: the days and their cells. |
| `src/renderer/work-track/SummaryRow.tsx` | The summary row, with Limits by Epic and the period's total. |
| `src/renderer/work-track/LimitsPanel.tsx` | Where the Limits went in the period: the tabs, and how shares and tokens are written. |
| `src/renderer/work-track/SpanPanel.tsx` | The Span panel, its buttons and the Limits of its work. |
| `src/renderer/work-track/store.ts` | The state of the view, the periods and the reads, the following of a live period and its updates, the ledger of the period (`ledger.read`) too. |
| `src/renderer/work-track/work-track.css` | The styles, over the tokens of `src/renderer/theme/tokens.css`. |

#### Data flow

1. The view asks `workTrack.watch` with the Project and the period.
2. The service reads the journals, the Wave markers, the gate logs and git, starts the transcripts and GitHub in the
   background, and answers with the facts, the Sessions, the gaps, the summary, `loading` and whether it follows the
   period (`live`). With the transcripts in, it reads the journals of Session states of the period's Sessions.
3. A followed period gets the slow sources and every later change as `workTrack.changed`; if their read fails, the
   view without them, with a gap for each. Otherwise, with `loading`
   not empty, the view asks `workTrack.read` again with `wait` and shows the answer once every source is in.
4. The view builds the lanes itself from the answer with `lanesBySession` or `lanesByEpic`, and the rows of marks with
   `markRows`: which Sessions are unfolded is the view's state, so switching the lanes or unfolding a Session reads
   nothing.
5. At the same time as step 1 the view asks `ledger.read` for the ledger of the period, and the Span panel asks it for
   its Run, Ticket or Session (`src/main/usage/service.ts`). The share of a row is `k` of the answer's calibration
   times the row's weight, worked out in the view.

#### Windows

The model has no branch by platform. Worktree paths are compared in the one canonical form of
`src/main/flight-recorder/worktree-path.ts`, so a gate run of a worktree inside the Project is found on every system.
The times of the work come from inside the files and from git. A file's modification time only picks the files to open
and tells whether a turn with no end still goes on.

#### Tests

These tests call no model and no GitHub: transcripts and the Harness home are fixtures in a temporary folder, and `gh`
is a stand-in named by `WORFY_GH` (`test/fixtures/work-track/gh/gh-work-track.mjs`).

| Test | Covers |
|---|---|
| `test/unit/work-track-lanes.test.ts`, `test/unit/work-track-summary.test.ts` | The lanes, the Epic up the chain, the gaps, the rows of CI runs and status changes, a Session's waits and errors and the lanes as before without them; hours without double counting, merges, days. |
| `test/unit/work-track-wave-parents.test.ts` | The Wave a turn is nested in: its prompt just before the Wave's start, and the later of two Waves. |
| `test/unit/work-track-status-value.test.ts` | The forms of a `Status:` value. |
| `test/contract/work-track-transcripts.test.ts` | The transcripts of every Session, names only, the cleanup gap, Codex. |
| `test/contract/work-track-github.test.ts` | The weekly and daily reads, the answer kept for a minute, the stop on the first failure. |
| `test/contract/work-track-ticket-status.test.ts` | The status changes of a branch squashed into the main branch and of the main branch alone, their times. |
| `test/contract/main-branch.test.ts` | The main branch by the Profile, the remote's HEAD and the names `main` and `master`, with the remotes of the repository, and what Work track reads in each. |
| `test/contract/work-track-service.test.ts` | Every source together, a Wave sent by hand, the gate gap, GitHub not answering, and that nothing is written. Following a period with fake timers: at most once in 5 seconds, nothing sent without a change, GitHub once a minute, the Ticket status at most once a minute, no Month and no past period, the end of following, a write to a journal of Session states as a signal, slow sources that cannot be read again sent as gaps; the channels over the link. The waits and errors from the journals, with no text of the requests, a wait with no end ended by a new start of the Session or, for a Session the app runs no more, at the journal's last line, and a Session of the Canvas named by its Node. |
| `test/unit/work-track-time-zone.test.tsx` | The period of a window counted on a Machine of another time zone: the end and every day, the days the clocks change on either side, the 31 days of a Month; a period with no zone or an unknown one. |
| `test/unit/work-track-view.test.tsx` | The switch of the Runs view, the periods and `‹ ›`, the lanes, the marks of CI runs and status changes, the gaps, the Month, the slow sources, Retry. The live period: an update keeps the unfolded Sessions and the scroll, moves "now" and adds a new Session; no update of another period; a Day, a Week and a Month left open past their end, a sleep over midnight and another time zone read the new period once; the waits hatched and errors marked with no text; the following ended when the view goes; the open work growing between updates. |
| `test/unit/work-track-panel.test.tsx` | The summary and the Span panel with its buttons and Esc, for a CI run and a status change too; Limits by Epic, the total's disclosure sign and `aria-expanded`, the period's panel with its tabs, the Span's tokens and share, and both without an estimate. |
| `test/unit/palette-commands.test.tsx` | **Open Run history** shows Run history after Work track was chosen. |
| `test/e2e/work-track.spec.ts` | The built app: the Week, a Day, the Month, the summary, Open Run into Run history, a CI run's mark into its panel, the GitHub and git gaps, the palette's Open Run history after Work track, and Limits by Epic with its panel from fixture transcripts and `limits.json`. The live Day: a Session on the fake agent waiting for permission gets its lane with the wait hatched, and the hatch grows. |
| `test/e2e/frame-budget.spec.ts` (`pnpm test:frames`, the part `work-track`) | The frames of the live Day while a turn with five background Subagents streams on. The part is report-only (owner decision 2026-12-12): its numbers are printed, the 200 ms budget does not judge them. |
