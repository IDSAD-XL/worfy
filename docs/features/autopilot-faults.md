# Autopilot faults and recovery

How an [Autopilot](autopilot.md) run waits for the Limits and retries after an API error, how it stops, what happens
after a stop, and the Fault scenarios that test the recovery. New to the terms: start with [Concepts](concepts.md).

## Waits, stops and recovery

### Behaviour

#### Waiting for the Limits

When the Limits refuse a turn of the Wave, the Wave does not end. The run waits until the refused window resets, plus
2 minutes: the window the refusal names, or else the latest refused window known to worfy. Nothing depends on the 5-hour
window: on a plan without it the run waits for the 7-day window. If no reset time is known, or the one named has passed and no window is known to be used up, it tries again every 30
minutes. It does so too when the reset named has passed and that window is known to have room: it does not wait for another refused
window then. When only the error text told of such a refusal and the try is refused by its text too, the run waits for the window
that refuses now. When none is known to refuse, it waits for the next reset among the windows for which worfy knows a share but no
status: that share may be older than the refusal, and a status line may draw it anew at any time. If that reset is past the 24 hours, the tries go on every 30 minutes until then. A window that Claude Code has reported to have room is
never waited for, nor is one whose share is below 100 % by an answer or the usage request that came after the refusal: with no other one the
tries go on every 30 minutes, and such news ends a wait for that window. If the wait would pass 24 hours from the first refusal, the run stops with `limits-timeout`.

The 7-day window of one model (`seven_day_opus`, `seven_day_sonnet`) counts only for a Session on that model: a run whose
Orchestrator is on Sonnet never waits for the week of Opus, and a refused week of Opus does not hold a wait that is over. The model is the one the
Session's last turn ran on. When worfy does not know it, every window counts.

When Claude's Limits are reset early or the plan is raised, the wait ends within a minute of the moment worfy learns of it: from an
answer in any Session, or from its own usage request, which goes every 30 minutes while a window is refused. While another
window still refuses, the run waits on. The wait goes by the account the refused Orchestrator runs under; the Project's account
cannot be changed while the run goes on, a waiting one too. A wait on Codex goes to its reset time.

With Auto-continue on for the Project, a known reset more than 24 hours away does not stop the run: it waits until that
reset, for example 3 days for the 7-day window. While the continuation is more than 24 hours away, no turn runs and no
background task lives, the run releases keep-awake ([ADR-0097](../adr/0097-far-limits-wait-releases-keep-awake.md)): the
display may go dark and macOS may lock the screen, and the Mac may sleep. keep-awake comes back 24 hours before the
continuation, and as soon as a turn or a background task starts. A Mac asleep at the reset continues when it next wakes.
A locked screen stays locked: after the continuation, agents that need a window (e2e, `gate full`) wait for a person.
Auto-continue switched off during such a wait stops the run at once with `limits-timeout`, and Stop during it with no turn
running, or a Stop that came before the refusal, stops the run at once with `user-stop`. After the continuation, the 24 hours of 30-minute tries without a reset
time count from the next refusal. Those tries keep their 24-hour limit whatever the switch. After them, with the switch on, the run waits for the next reset
of a window that may still refuse (a share of before the refusal or from a status line, no status), if there is one, and stops only when there is none.

On a Codex Orchestrator the refusal is Codex's `usageLimitExceeded`. When a Codex window is used up and has a reset time,
the run waits for that reset, as above. When the time comes, worfy reads the Codex windows again: while one is still used
up, the run waits once more. When no window is used up, Codex has nothing to reset: the plan does not include Codex, or a
quota ran out. The run then stops at once with `vendor-quota`, and the tooltip shows Codex's error text. When worfy
knows no Codex window at the refusal and cannot read them either, it does not take that for a quota: the run waits as
for a window without a reset time and tries again every 30 minutes. The windows of Claude never count for it, even when they are used up.

When the time comes, the Orchestrator gets one message: continue from where it stopped, and first add an entry about the
pause to HANDOFF. worfy does not write that entry itself.

**A passing 429.** The API may limit requests for a moment by itself: "API Error: Server is temporarily limiting requests
(not your usage limit)". That is no refusal by the Limits. The run tries again every 30 minutes, for 24 hours at most, and
reads no window: one used up earlier, for another model say, neither prolongs the wait nor stops the run. The status line
says `API error (rate limited) · next try 14:20`, the journal has a `waiting-until` with `cause: "rate-limited"` and no
`limits-hit`, and the message to the Orchestrator says that the pause was not for the Limits. Past the 24 hours the run
stops with `limits-timeout`, and the tooltip says since when the API limited requests; when the Limits refused in the same
wait too, it names both. Auto-continue does not change this
wait, and the 1 to 60 minute retries below do not take it.

#### Retry after an API error

With Auto-continue on for the Project (the Modes menu of the Orchestrator, see [Orchestrator modes](orchestrator-modes.md)), a turn that ends
with a temporary API error does not end the run. Temporary are a 500, 502, 503 or 504, a 529 (overloaded), a connection that dropped or
could not be made, a timeout and a broken response stream; a refusal by the Limits is not one, it waits as above. The run
waits 1, 5, 15, 30, then 60 minutes, each spread by up to 20 % either way, by the wall clock. Then the Orchestrator gets one
message: the previous turn ended with a temporary API error, continue from where you stopped, with the actions of that turn
that reached outside the Session (a commit, a push, a PR, an Agent) named. The message never says that nothing reached
outside: a script (`node <file>`, every Harness script) reads as local to worfy and may still push, merge or mark a Ticket
done, so it always asks the model to check what every command of that turn did before it repeats one. The Wave's command
and the original message never go again. A turn that ends without an error resets the count.

On a Codex Orchestrator the kind comes from Codex's own error kind: `serverOverloaded` waits as a 529 does; Codex's
`responseTooManyFailedAttempts` with HTTP status 429 is not temporary (Codex already spent its retries on a rate limit).
An error Codex retries by itself is left to Codex: no `turn-retry`, nothing sent. A Codex Subagent call
(`collabAgentToolCall`) without its result refuses the retry with `in-flight`, as an `Agent` call does.

The run does not retry, and stops with `turn-error` as before, after an error that is not temporary (`not-transient`),
when an action of the turn that reaches outside has no result (`in-flight`: a push or a merge may or may not have run),
and after the fifth retry in a row (`cap`; the message says "gave up after 5 retries"). The journal has `retry-refused`
with the reason first.

A turn that ends while the run waits between two Waves, for the Start window or the budget, is a person's: an API error in it
gives no retry and no `turn-retry`, and the run's own wait goes on to its time, also over a quit of worfy.

During the wait for a retry a turn of a background task or of a person holds the retry: the wait ends there (`resumed`), the status
line shows the run running, and that turn's end decides. Without an error the count starts over and no continuation goes;
with a temporary error again the next retry waits. A refusal by the Limits during the wait ends it too: the run waits for
the Limits alone. **Stop autopilot** during the wait, with no turn under way, ends the run at once with `user-stop`, also
when an earlier Stop already made the run stopping; Force stop, the end of the Session and the app's quit cancel the wait; the quit keeps it in `run-suspended`. Auto-continue switched off during the
wait is read when the time comes: the wait is dropped and the run stops with `turn-error`. With Auto-continue off a turn
with an API error stops the run with `turn-error`, as before.

The Orchestrator's chat shows the wait as a line over its input field that counts down by the second
([Orchestrator modes](orchestrator-modes.md#the-countdown)): `API error 529 (overloaded) · retry 2 of 5 in 4:12` with **Retry now** and **Cancel**, and for a
Limits wait `Limits: 7-day window · resumes 14:20 (in 2:13:05)` or `Limits: no reset time reported · next try in 27:40`,
after a passing 429 `API error (rate limited) · next try in 27:40`, with **Cancel** only. Retry now sends the continuation of the same retry at once, in the run's order, as its timer would
(`resumed` in the journal); the timer and a second click send nothing more. Cancel ends the wait with nothing sent, and the
run stops as it would have without Auto-continue: with `turn-error` during a retry wait, with `limits-timeout` during a
Limits wait. A Cancel that comes after the continuation already went finds nothing to cancel, and the run goes on.

#### Stopping

**What stays in the queue.** However a run stops — by itself, by a Stop, a Force stop or an Interrupt, by an error or the
death of the agent's process — every message it put into the Orchestrator's queue and that has not gone leaves the queue
at that moment: the Wave command, a continuation after a wait, a set-aside, the gate queue, the stop message. A person's
messages stay, in their order, and so does what another part of worfy sent (the Assistant, an Update). The run knows
its own messages by its id, not by their text, so a person's message with the text of a Wave command stays too.

**A person takes the run's message out of the queue**, with the × of "N queued" in the Orchestrator's chat. No turn of it will
come, so the run ends as by a Stop, with `user-stop`, and the message "Autopilot's message was removed from the Orchestrator's
queue, so the run stopped". The turn under way is not interrupted. The next run takes along the claimed Tickets of a Wave that waited there,
and after a removed continuation (after a wait, a retry or for a set-aside) the Tickets still in work of the Wave it was for, unless a background task that may
work on them is alive. Two messages are not such an end: without the stop message the run ends with the turn under way all the same,
and without the "Process gate queue" one it ends with the reason it had.

**The queue is held with "Run wave" in it.** After an Interrupt the run stops with `interrupted`, since the Wave waits until a
person resumes the queue. When the Session holds its queue by itself, because the Masking settings cannot be read say, the run
stops with `send-failed` and "The Orchestrator held its queue, so "Run wave" did not go. Its chat says why". Both leave the
claimed Tickets of that Wave to the next run.

**Stop autopilot** is graceful: the run sends no new Wave. A click before "Run wave" is sent keeps that Wave from going. A click
while "Run wave" is on its way does not: the Wave goes out, and the stop message follows it, unless the Wave still waits in the
Session's queue (the first case below).

- With no Wave in work, the run ends at once with `user-stop`. This covers the time before the first Wave, a Wave still
  waiting in the Session's queue (it is taken out), a run waiting for the budget, and a run waiting for Tickets to leave work
  after the turn.
- During a turn of the Wave or its background tasks, the button says **Stopping…** and takes no click. The Orchestrator gets
  a message: take no new Tickets, finish the ones in work, then end the turn. The run ends with the first turn end that leaves
  the Session idle with no live task. It does not wait for the Ticket files and does not check that the Orchestrator obeyed,
  so a Ticket may still be `claimed` after it.
- During a wait for the Limits, the same message goes together with the continuation, at the reset. Until then the run stays
  `waiting`.
- During a wait to retry after an API error, with no turn under way, the run ends at once with `user-stop`, and the
  continuation does not go.

**Force stop** is in the "⋯" menu right of the button while this Epic's run goes on, also while a graceful Stop goes on. The
menu also has **Run history** and, when the Epic has one, **Code story**. Force stop does not wait. It
interrupts the turn (up to 15 seconds), closes the Claude Code process and with it every background task, cancels any wait,
and gives the Orchestrator back to the person. Worktrees and branches stay. A message a person queued stays, held, in the
new Session's queue. The run's own messages leave it, also one the halt put back.

**The agent's process dies before it begins a turn.** The run stops with `session-error`, and the message the process had
taken is not sent again by itself. A person's message goes back to the front of the queue, held, with what waited behind it,
and stands in the person's Session after the run until **Send queued**. What the run itself sent (the Wave command, the gate
queue, a set-aside, the stop message, a continuation after a wait) does not go back to that queue, so no Wave goes after
the run has ended: the next run sends its own.

The next run of the same Epic takes the Tickets interrupted by a Force stop into its first Wave, if they are still in work
(claimed, or open with a worktree branch whose read failed, which may hold the claim), even when nothing else is ready. So it does after a run that stopped with `session-error` during a Wave: the implementers
died with the Orchestrator's process, and a Ticket one of them claimed stays `claimed`. The first Wave command of the next run
names it along with the ready Tickets, and the Orchestrator resumes it as a resumed Wave (the `epic-wave` skill, "How to
resume a wave"): by its branch, PR and result it carries the work on or hands the Ticket out again. worfy writes no
`Status:` of its own. After a graceful Stop during a Wave it takes none, also when the Orchestrator's Session fails after that Stop. A run that stops before its first Wave, for example
during the wait for the Start window, took none of those Tickets, so the next run still gets them. When a restart cuts
such a run off before its first Wave, the run that goes on takes them into that Wave, also after a second restart; stopped
or discarded before it, it leaves them to the next run. A run that went on after a
restart and ends before it has sent a Wave leaves the Tickets of its cut-off Wave to the next run, whatever ended it, a graceful Stop
included: their implementers died with the restart. Its `run-stopped` names them in `tickets`; a Ticket with unknown side
effects stays out. The same holds for a Ticket a Wave left claimed whose continuation has not gone yet, because it waits
for the budget or the Start window: the turn that worked on it is over, so whatever ends the run then, a graceful Stop
included, `run-stopped` names the Ticket and the next run takes it. So it does when main was red as the continuation came
due, and the run stopped with `main-red`, or with `user-stop` because Stop was clicked while the run read the marker of a red
main. And so it does after a Stop while the Wave with such a Ticket still waits in the Session's queue, behind a turn a person
started say: the turn of that Wave never began.

**What a run leaves is kept per Epic.** A run of another Epic, also one cancelled before it began, neither takes the Tickets and the
marks of unknown side effects a run left on this one nor drops them: the next run of this Epic takes them, in the same launch
of worfy and after a restart. A run over a queue takes along what was left on an Epic when it reaches it. The Autopilot button of
the Epic is active while such a Ticket is in work, though nothing else is ready. All of it is read from the journals of
every run of the Project on this Machine, however many came after, so the button promises what the run takes. A run
writes at its start, for the Tickets left on other Epics whose claim no journal names, a `ticket-status` with the claim
they have then. So a Ticket a person claims, closes or opens again meanwhile is a person's, by the rule that follows.

**Whose a Ticket is** has one rule, for the next Wave of the run, for the list a Stop leaves, and for the next run, also after a
restart (`src/shared/autopilot/claims.ts`). A Ticket is the run's by the claim it had when the run's work on it ended. While a Wave
works on it, each new claim is the Wave's own, also one no read saw: a Wave that goes on with a Ticket claims it anew. When in doubt
the Ticket stays the run's: a Ticket of its own that no Wave takes any more is lost without a word, and that is worse than a Wave
that takes one somebody has claimed meanwhile.

| What a read finds | What becomes of the Ticket |
|---|---|
| The claim the run knows | It stays the run's |
| Another claim, after a claim the run had it by when its work ended, also one made while the worktree branch could not be read | It is somebody's from then on: no Wave takes it, and no run after this one |
| The first claim since the run's claim is not known (see below) | It is the run's, and the journal says so |
| `open`, after its claim was taken back | It is nobody's: a Wave takes it when it is ready, and a claim after that is somebody's |
| A worktree branch that cannot be read (the Ticket shows as `open`) | Nothing: the branch may hold the claim |
| `blocked` | It is left out while it is blocked, and is the run's again with its own claim, or with the first one when its own is not known; one held for a background task or given back by **Checked, include** is so again too |
| `done` | It is gone from the list |

The run's claim of a Ticket is not known where its Session may have claimed it with no read after:

| How the work on the Ticket ended | Whose a claim the next read finds is |
|---|---|
| The Wave ended: its turn and its background tasks are over, and the statuses were read | The claim of that read is the run's; another one is somebody's |
| The same, but the worktree branch could not be read then (`unread` of `ticket-status`, or an `open` there) | The run's |
| Quit or an Update in the middle of the Wave: the statuses are read once more after the Session has stopped (`read` of `run-suspended`) | The claim of that read is the run's, one made in the grace too; another one is somebody's |
| The same, and that read failed or took over 5 seconds | The run's |
| A shutdown of the system, or a crash of worfy or of the machine, asleep or not | The run's |
| A Force stop, or an error of the Session, in the middle of the Wave; Discard of a run cut off there | The run's, for the next run |
| A restart or a Stop with no Wave in work, during a wait for the Limits, the budget or the Start window say | As it was: the claim read before is the run's |

So a claim a person makes between a crash or a Force stop in the middle of a Wave and the next run is taken for the run's, and the
Ticket goes into its Wave.

The journal writes an unread branch and an open Ticket as the same `open`, so the start after a crash loses no Ticket by that word:
the first live read decides.

When the next run takes over the Session of a stopped run with a background task still alive, it holds those
Tickets: the task may work on one of them. The run looks at the tasks again right before each Wave goes: a person may start one
while the run waits, for the Start window say, and the claimed Tickets that Wave would take along are held then too. So is an open
Ticket whose worktree branch cannot be read, for that branch may hold a claim. A Ticket given back by **Checked, include** is not
held, also when the run was stopped or worfy restarted before a Wave took it: that is the person's word. Its status at that press is
read and written to the journal, so it is given back by the claim it has then, also one the person made; claimed again after that, it
is somebody's. While the run holds a Ticket and such a task is alive, the chip under the Autopilot button says so:
`Ticket 01 waits for "Run the e2e suite"`, or `Tickets 01, 04 wait for 2 background tasks`, with the whole sentence in its tooltip. A Wave takes the held Tickets once no such task is
left, also when the last task ends after the run has decided on the Wave and before it goes: this Wave, a later one of the same run or the first of the run after it; `held` of `wave-started`, `run-stopping` and `run-stopped` names them
until then. One whose status changes meanwhile is a person's. A run that finds nothing else to send stops, and its message names the
held Tickets and the task, if one still runs. The start reads this list from the
journals of the Project's runs, not from memory, so it survives a restart of the app (see [the journal as the run's
checkpoint](#the-journal-as-the-runs-checkpoint)).

**Quitting the app** does not stop a run: it suspends it. The same goes for Restart now of an Update and for a shutdown of
the system. The quit goes in four steps:

1. Every run is suspended: no Wave, continuation or retry goes any more, its timers stop, and no Session takes a new
   turn: a message sent from now on waits in the Session's queue. What the run itself still has there ends with the app
   and is not in the record of live Sessions: the run goes on by its journal and sends its own again. A person's messages
   in that queue wait for the end of the run after the restart, and then come back, held
   ([Sessions](sessions.md#session)).
2. The quit waits for the external calls that have no result yet: a top-level `git push`, `gh pr merge`, a call of an
   MCP server or a Subagent of a Session's turn (the same calls a retry counts as in flight, see `in-flight` above), and
   the same calls of the Sessions' Subagents. A Subagent's calls are read from its own transcript
   (`<session>/subagents/agent-<id>.jsonl`, and `<session>/subagents/workflows/<runId>/agent-<id>.jsonl` for an agent of
   a workflow script), once a second during the wait; a Subagent file not written since worfy started belongs to an
   earlier process and holds nothing, nor does an agent of a workflow script whose run's `journal.jsonl` says it ended. It
   waits 60 seconds at most. Meanwhile every window shows **Quitting worfy** with those calls and the time left, and
   **Quit now** ends the wait at once. Without such calls there is no wait and no window. A call whose permission request
   is open has not started and is not waited for; once a person answers it, it counts like the others.
3. The turns are halted: each Session gets an interrupt, then its process gets 7.5 seconds to exit, then SIGKILL and 2
   seconds more (ADR-0064, how a Session ends). The record of live Sessions stops first, so it keeps the Sessions the quit cut off.
   From here on an Allow starts nothing: the call would be cut off a moment later.
   Before any Session closes, a run that has already stopped but still waits for its Orchestrator's background tasks
   writes `tasks-killed` with the tasks alive then and lets keep-awake go: those tasks end with the halt.
4. A run with a Wave in work reads the statuses of its Tickets once more, for 5 seconds at most, and writes each change to its
   journal: the Wave may have claimed a Ticket during the wait, when the run reads nothing (see
   [whose a Ticket is](#stopping)). Then each suspended run writes `run-suspended` with the cause (`quit`, `update` or `shutdown`), its Wave, the Wave's
   Tickets still in work (a Ticket whose continuation waits among them) and its open wait with the end time. A run a
   person had stopped is not suspended: a **Stop autopilot** whose run still waited for the turn or the tasks, and a
   Force stop still under way, end here with their own `run-stopped` (`user-stop`; `user-force-stop` with the Tickets of
   the Wave), so does a run whose wait a person cancelled (`limits-timeout`, `turn-error`), and the run does not go on
   after the start. `run-stopped` with `app-quit` is no longer written; the reason stays for the journals of older
   builds.

A shutdown of the system skips the wait and the halt: the run is suspended and written at once, with the cause
`shutdown`, a stopped run still waiting for its background tasks writes their `tasks-killed`, and the Sessions end with the app. Windows may end worfy
as soon as it has heard of the shutdown, so there these lines are in the file before worfy answers the system; in every other
case the journal is written without holding up the app. A shutdown during the wait ends the wait the same way. The Orchestrator is
not started again in any of these cases.

#### The journal as the run's checkpoint

The run's journal is the only record of the run that outlives the app, so whatever a restart needs to know about the run is
read back from its lines (`src/shared/autopilot/checkpoint.ts`). One time comes from outside them. A run that waits writes
no line for hours, so every 5 minutes worfy writes the time into a small file beside the journal,
`<WORFY_DATA_DIR>/autopilot/<run>.alive`, and removes the file with the run's `run-stopped`. It is no line of the journal
and does not appear in the Run history. While the computer sleeps the file is not written. The reader gives:

- the queue of Epics and the Epic the run is on, the named Tickets, the Run mode, the Vendor and Auto-approval;
- the number of the Wave and its Tickets still in work;
- the changes of the queue that waited for the end of the Wave (`queue-edited`);
- the wait the run is in (the Limits, the Start window, the budget or a retry) with its end time, and whether a wait for the
  Limits is one past 24 hours, which only Auto-continue keeps;
- whether a person had asked the run to stop (`run-stopping`), and the Tickets that line leaves to the next run (`left`), without those whose status has changed since;
- the count of retries and of continuations of stuck Tickets;
- the Tickets the run before left to it, while it has sent no Wave;
- how the run ended, and the Tickets the next run of the Epic takes along (`resumable`);
- what is left on every other Epic, by the runs before it or by this one, for the next run of that Epic (`others`).

A run is **cut off** when its journal has no `run-stopped`: the last line is `run-suspended`, or the app was killed. The time
of the cut is that of `run-suspended`; after a crash it is the later of the last line and the time in the `.alive` file.
A cut-off run leaves nothing resumable until it is continued or discarded.

A start that fails after its `run-started` (the watch of the workflow cannot open, for example) writes `run-stopped` with
`start-refused` and the error in `message`, so the next start of the app does not continue a run that never began.

A journal line that cannot be written whole (a full disk) is lost alone: when half of it is in the file, the next line
ends it first and starts on a line of its own.

A `run-stopped`, `run-suspended` or `continue-refused` that cannot be written is tried once more. When the second write fails too, the run's
message says "The stop of the Run could not be written to its journal: the next start of worfy may continue the Run": in
the status line's tooltip, or in the error of the start that failed.

Two journal lines are for a run that the app's restart interrupts. `run-suspended` (`cause`: `quit`, `update` or `shutdown`)
names the Wave, its Tickets in work and the open wait with its end time; `read: true` says that the statuses were read after the
Session of the Wave had stopped. `run-continued` (`after`: one of those causes, or
`crash`) says that the same run went on in the same journal. The name differs from `resumed`, which ends a wait. The quit
writes `run-suspended` (see Quitting the app above), and the run that goes on writes `run-continued` (see [after a restart of
the app](#after-a-restart-of-the-app)). A build older than the one
that introduced these lines skips them and counts them as unreadable, as it does with any line of a kind it does not know.

`continue-refused` (`after`, `cutAt`, `message`) follows a `run-continued` that was refused before it sent anything (see
[a continuation that fails](#after-a-restart-of-the-app)). `cutAt` and `after` are the time and the cause of the restart
that cut the run off, and `message` says why the continuation was refused. The run reads as cut off since `cutAt`, not
since the refusal. When a person stopped the run before this line was written, `run-stopped` stands in its place. A build older than this line skips it and takes the run as cut off by a crash at the line before.

**Discard** writes `run-stopped` with the reason `discarded` into the cut-off run's journal, with the Tickets of its Wave in work.
Those Tickets, or before its first Wave those the run before left to it, become `resumable`, as after a Force stop, except a Ticket held for unknown side effects: Discard reads the
cut-off Wave's calls first, as a continuation does, and marks such a Ticket before `run-stopped`.

Two more lines carry the marks of unknown side effects. `unknown-side-effects` (`ticket`, `actions`) names a Ticket the
run left to a person and worfy's summary of each call without a result (`gh pr merge 41`, secrets hidden as in
`retry-refused`). `side-effects-checked` (`ticket`) is the person's **Checked, include**. A marked Ticket is never
`resumable` until its `side-effects-checked`, whatever `run-stopped` names. A mark still open when the run ends goes on to
the next run of the same Epic, also over runs of other Epics between them, and a `side-effects-checked` in any of them clears it.

#### After a restart of the app

**A run a person stopped does not go on.** When its journal has `run-stopping` and no end, as after a crash (or a quit of
a build that wrote `run-suspended` there), worfy writes `run-stopped` with the reason of that line at the start
(`user-stop`, or that of a cancelled wait), and the run shows as stopped. In Run history it ends at its last line before
the crash (`cutAt`), not at this start. A click is lost only when the crash comes before its line: a few seconds at most, while
a Wave is being sent, the Orchestrator's old process exits or an earlier step of the run is still under way.
The hour rule and the pause of the Project below do not matter for it, and nobody has to decide. As after any
graceful Stop, the Tickets left in work are a person's, and no Wave goes until a person starts a run. A claimed Ticket nobody
worked on at the Stop, such as one due for a continuation while main was red or one of a Wave still in the Session's queue, stands in `left` of `run-stopping`:
`run-stopped` names it then too, and the next run takes it along, unless a line since, before the Stop or after it, says that its status has changed: it is done, or somebody's. The run that stops does not count a worktree branch it cannot read as such a change. When the line cannot
be written, the run stays cut off with the error beside Resume and Discard, and the next start of the app tries again.

When worfy starts, any other newest cut-off run of a Project goes on by itself, under the same id and in the same journal:

1. The run writes `run-continued` with `after`: the cause of its `run-suspended`, or `crash` when the journal has
   neither `run-suspended` nor `run-stopped`. It keeps its Epic, queue, named Tickets, Run mode and the count of
   continuations of stuck Tickets. The changes of the queue that waited for the end of the cut-off Wave are made now
   (`queue-changed`). An Epic a person added that the Project no longer has is left out, and the run's message says so.
2. A wait that was open at the cut (the Limits, the Start window, the budget or a retry) goes on to its own end time. No
   Wave goes before that; then the run goes on with `resumed`, as after any wait. A wait for the Limits goes on in full:
   the countdown and its Cancel, keep-awake released while the reset is more than 24 hours away, and a stop with
   `limits-timeout` when Auto-continue is switched off, also while worfy was closed. **Stop autopilot** ends it at once.
3. Otherwise the next Wave goes at once, the way every Wave after a run's first goes: to a new session of the
   Orchestrator that first reads the Wave's brief (`wave-brief`), with a Harness that has it and an Orchestrator that is
   free; with the old Harness, to the Orchestrator's Session as it is. The command of the cut-off Wave is not sent again. Its Tickets
   still in work go in the new Wave as resumed Tickets, together with the ready ones. A run cut off before its first Wave
   takes the Tickets earlier runs left on its Epic (`resumable`) in the same way, and never those left on another Epic,
   those with unknown side effects, or, in a run over named Tickets, those it does not name. The new Wave's number follows the
   cut-off one (Wave 2 after Wave 1), so no number repeats in one journal.
4. Before that Wave, the run reads the transcript of the Orchestrator's session of the cut-off Wave for external calls
   without a result: a `git push`, a `gh pr merge`, a call of an MCP server or a Subagent that may or may not have
   run. A Ticket whose implementer has such a call is held: it is not in the Wave, the run does not continue it, and it
   stays `claimed` for a person, with the mark of [unknown side effects](#unknown-side-effects). A call of the
   Orchestrator itself, or of a Subagent bound to no Ticket, holds every Ticket of the Wave. Of the Subagents, only those
   that wrote to their transcript after the Wave began (`wave-started`) count: one cut off in the same session before the
   Wave holds nothing. The agents of a workflow script count as Subagents here: their transcripts lie in
   `<session>/subagents/workflows/<runId>/`. The Tickets that Wave left out for a live background task (`held`) are read with it:
   the restart cut that task off as well. A Subagent of such a Ticket counts also when it wrote nothing since the Wave began,
   for it was at work before and a long call writes nothing. When the time of the transcript or of the Wave cannot be read, the Subagent
   counts. Only Claude Code transcripts are read: on a Codex Orchestrator no Ticket is held.
5. The checks of a start come first. A busy Orchestrator is waited for (`orchestrator-busy`) as at any start. On Codex
   with the Harness's hooks not approved, the run is refused as a start is, and stays cut off with that reason. So it is
   while the same Epic of the same repository, or a later Epic of the run's queue, runs or is starting on a Linked
   machine or in another Project of this Machine: nothing is written to the journal, and Resume works once that run has
   ended. A run whose **Start anyway** did go past another run (`override` in `run-started`) goes on past it. When two
   Machines continue the same Epic at the same moment, both may be refused, and Resume on one of them goes on. A Linked
   machine that is not connected, or does not answer within 3 seconds, holds nothing, as at a start, so both runs can
   go on then. Right after the start of the app no Linked machine is connected yet, so the runs that go on by themselves
   first wait until each one is, for 5 seconds at most and once for all Projects. With no Linked machine they wait for
   nothing, and Resume never waits. The journals of all Projects are read before the wait. During it a run that will go on
   shows `cut off by restart · 14:05 · goes on`, with Resume and Discard beside it and no toast or Ask: either of the two
   decides at once, and the run does not go on by itself after that. A start of another run in its Project is refused, also
   when it comes before the journals are read: such a start reads its Project's journal first. In a Project added
   after the start of the app that start finds the cut-off run, and the run waits for Resume or Discard: it does not go on
   by itself.

**A continuation that fails** leaves the run cut off, with the error in its status line and Resume and Discard beside it.
This holds for an error before the first line, such as a journal that cannot be opened, and for a refusal after
`run-continued`: the same Epic began elsewhere while the run waited for a busy Orchestrator, or the Orchestrator could not
be taken. No `run-stopped` is written then but `continue-refused`, so a Resume goes on once the cause is gone. The time and
the cause of the cut stay those of the restart, also after further restarts: a run cut off five hours ago, resumed and
refused, waits for a person at the next start of the app. Each `run-continued` counts for the hour rule, a refused one too.
A **Stop autopilot**, a **Force stop** or a **Cancel** clicked while worfy still refuses ends the run instead: one
`run-stopped` with the reason of the click (`start-cancelled` when the run was still waiting for its Orchestrator) goes to
the journal at once. Nobody has to decide on that run any more, and no start of the app continues it, also after a crash
right behind the line. The Tickets of its cut-off Wave go to the next run a person starts, as after a Force stop.
An error toast says why the run did not go on, also when the refusal comes after the wait for the Orchestrator. A quit
while the refusal is written waits for that line. A quit during the checks, while the calls
of the cut-off Wave are read or while the journal is opened leaves the journal as it was, and the next start of the app
decides anew.

**The hour rule.** A run cut off more than an hour ago does not go on by itself. Neither does a run that already went on
by itself twice within the last hour (two `run-continued` lines), so a continuation that brings the app down does not
loop. Such a run stays cut off. Its status line says `cut off by restart · 14:05`, with the time of the cut, and
**Resume** and **Discard** stand beside it; a toast says the same once. Until a person decides, the Autopilot button of
the Epic is inactive and a start of any run in the Project is refused. **Resume** continues the run as above. **Discard**
ends it with `run-stopped` `discarded` (see below), and the next start begins a new run. One decision at a time: while a
Resume is under way, a Discard from another screen (a Linked machine's) is refused with an error, and so are a Resume and
a second Discard during a Discard.

**A paused Project.** A cut-off run of a [paused Project](projects.md#the-pause-of-a-project) does not go on by itself either: it stays cut off with
"The Project is paused: the Run goes on when the Project is resumed", and Resume and Discard work. When the pause is
lifted it goes on as above, after what is left of the wait for the Linked machines. A second restart during the pause decides by the hour rule anew. A run under way is not
touched by the pause: it sends its next Waves, and its own Stop ends it.

On a Linked machine, Resume and Discard need full access, as Start Autopilot does: `autopilot.resume` and
`autopilot.discard` are write calls. With read-only access the line shows and the buttons do not.

**Locks.** worfy releases no lock of the cut-off Wave. The lock on a worktree (`worktree-lock` of the Harness) is
advisory: it never blocks, it only tells a new session that another one marked itself in the tree within the last 60
minutes. Its registry lives under `~/.claude`, and worfy does not write it (ADR-0005). The e2e lock of an implementer cut
off in the middle of an e2e run is taken over by the next run that takes the lock: another implementer's e2e run, or a Gate full of
`wave-gate` where the Project has one (`workflow.merge_gate`). It is taken at once when the process its `holder.json` names no
longer runs, else once it is older than 30 minutes. The implementers of the continued Wave find their Tickets' worktrees as
the cut-off Wave left them.

#### Unknown side effects

A Ticket the run left to a person, because a call of its implementer that may act outside the machine has no result,
gets the mark **unknown side effects** on its card in the Epic frame, on a line under the title. Its tooltip names the
calls: "gh pr merge 41 may or may not have run". The frame shows a toast once per mark: "Unknown side effects: `gh pr
merge 41` may or may not have run (Ticket 01 of demo)", with **Checked, include**. A click on the mark shows the toast
again. The card draws the mark only while the Ticket is in work.

The person checks what the call did (whether the branch was pushed, whether the PR was merged) and chooses **Checked,
include**. The run reads the status of the Ticket, writes it as a `ticket-status` line and then `side-effects-checked`, and the mark
goes. When the workflow cannot be read, the mark stays, and the run's message says "Could not include Ticket 01" with the reason, until that Ticket is included or the run has
something else to say; then the words it stood over, those of a wait say, show again. A run that goes on takes the Ticket in its next Wave
as a resumed Ticket, even when no other Ticket is ready. A run that has stopped leaves the Ticket `resumable`, and the
next run of the Epic takes it along. When the next run is starting at that moment, from another machine say, it gets the
answer too: it has no mark and takes the Ticket in its next Wave. worfy does not check git or GitHub by itself to include a Ticket: it is always the
person's call (Q4 (a) of the continuity spec). The mark also goes when the Ticket is closed: the `ticket-status` line
with `done` ends it, whoever closed the Ticket. A Ticket done only in a branch that is not merged keeps its mark: its line
says `inBranch`, and one more `done` line follows the merge. A Ticket closed while no run goes on gets the line at the start
of the next run, or when a run that a restart cut off goes on; until then only the Ticket's `Status:` tells it is closed, and "Needs you" asks nothing about it. The marks are in the journal, so they outlive a restart of the app: after
the restart the last run's state carries them again. While a cut-off run waits for Resume or Discard it shows no mark.

On a Linked machine, Checked, include needs full access: `autopilot.include` is a write call.

#### After any other stop

The Orchestrator goes back to the person at once. When nothing runs, it is started again attended. If a turn or a
background task is still alive, it is not started again, which would kill them: the same process goes on as the
person's Session, in the permission mode the Node keeps (on Codex from its next turn). The turn and the tasks keep
working there, their task-notification turns run in the person's Session, and their permission requests go to the
person. The journal gets `orchestrator-returned` at once, with the tasks still alive. The status says, for example,
`stopped: turn error · 2 background tasks still run`, and the display stays on until the turn and the tasks end. A
message Start now kept aside comes back to the person's queue, held. A new run during that time waits for the
Orchestrator (`orchestrator-busy`) like any run that finds it busy; Start now stops the tasks.

After **Stop autopilot**, should a turn or a background task still be alive, and after any stop whose give-back could
not change the Session (the agent refused the change of permission mode), the old way holds: the status already says
`stopped`, but the Orchestrator stays unattended and the display stays on until they end. The tasks may keep working
during that time. After the last task the Orchestrator waits 30 seconds for the turn its task-notification starts, then
goes back; on Codex, which starts no such turn, it goes back at once.

A new run may start during that wait, from the Autopilot button or from `autopilot_start`, unless a turn is still running.
It takes the same unattended Orchestrator over as it is. The Orchestrator is not started again, so its background tasks
keep running. They become the new run's tasks, and the old run's journal gets no more lines.

#### A Ticket that stays in work

One stuck Ticket does not stop the whole run. Two stops are about one Ticket: a Ticket of the Wave still in work 10 minutes
after the turn (`wave-unfinished`), and the next ready Wave being the same set of Tickets as the one just finished
(`no-progress`). Before either stop the run climbs a ladder, with a limit per Ticket and per run:

1. **Continuation.** The run sends the next Wave with the Ticket in it, the same way as after a Force stop: Tickets still in
   work join the Wave as resumed ones. The Wave command gets one more line of worfy's own, after the command line, so the skill
   still expands: `Continuation 1 of 2 for ticket 05: still claimed 10 min after the turn ended.` For `no-progress` it says
   `… came back as the same wave.` The line carries only worfy's facts: Ticket numbers, the attempt, the cause and the minutes.
   The Orchestrator's last words never go back to it. A Ticket closed while the continuation waited for the budget or the Start
   window is not named in it. The Wave goes to a new SDK session, as every Wave after the first does.
   While it runs, the status line says `Wave 4 · continuing 05 (1 of 2)`. A Ticket gets at most 2 continuations in one run; a
   new run counts from 0.
2. **Set aside.** After its 2 continuations, the run asks the Orchestrator to set the Ticket aside:
   `Ticket 05 stayed claimed after 2 continuations. Run: ticket block epic-a 05 "stuck: claimed after 2 continuations" --waits owner --action "Read why the Ticket got stuck and tell the Orchestrator to reopen or rewrite it". Run it in the Ticket's own worktree (branch epic-a/05) and commit only the Ticket file on its branch: git -C <worktree> commit -m "<message>" -- <ticket file>. A Ticket with no worktree gets the block on the main branch the way the documents PR carries statuses, never by a direct commit to main. Then end the turn.`
   The command names the Harness's `ticket` by its path. The message also says where to run it, as the `epic-wave` skill
   does: worfy reads the main branch with each Ticket branch laid over it, so a block written in the Orchestrator's own tree
   stays hidden under the branch's claim. When worfy read the Ticket's claim from a worktree branch, the message names that
   branch; otherwise it gives the rule in words only. In Silent mode the Ticket files live in the Workflow folder, so the
   message says instead: `Run it from any directory, with no commit: in Silent mode the status goes straight into the
   Workflow folder.` worfy writes no `Status:` itself: only the Orchestrator runs the
   command. A Ticket with `Waits: owner` waits for the owner, so the other Tickets of the Epic go on in the next Waves, and once
   nothing is ready the Epic ends with `waits-owner` and a run over a queue goes on to the next Epic. A Ticket blocked with no
   `Waits:` line (it waits for a release, a date or the owner's later word) ends its Epic the same way.
3. **Stop.** If the Ticket is still in work after that turn, the run stops with the old reason, `wave-unfinished` or
   `no-progress`.

Before a continuation or a set-aside goes, the run reads whether main is red: the marker that `land` keeps in the gate's state
folder (`main-red-<key>.json`) while the main branch's CI is red. With the marker there, the whole run stops with `main-red`,
and nothing is continued or set aside: the stuck Ticket would only meet the same red main. The Tickets left claimed that were
due for a continuation are named in `run-stopped`, and the next run takes them along. A Stop or a Force stop pressed
while the run reads the marker ends it with its own reason, not with `main-red`; the next run takes the same Tickets
along. A marker that cannot be read counts as no marker.

`background-stalled` names no Ticket and stays a stop. So does `turn-hung`: the Orchestrator's turn went quiet, and a
person decides what to do with it.

The journal gets `ticket-continued` (Ticket, attempt, ceiling, cause) right before the `wave-started` of the continuation,
which carries `continuation`, and `ticket-set-aside` (Ticket, cause, continuations) before the message goes. Run history shows
the continuation as the next attempt of the Ticket's work, `#2`, its reason in words, the set-aside as a mark on the run's row,
and the blocked Ticket as a red `!` with its `Blocked reason` and `Waits`.

#### Why a run stops

| Reason | Meaning |
|---|---|
| `no-ready-wave` | Nothing is ready, and no `blocked` or status-less Ticket has all its blockers done. A run that finished the Epic ends this way. |
| `tickets-done` | A run over named Tickets ended: every one of them is done in the checkout. Such a run takes only the ready Tickets of its list into each Wave. The button always runs the whole Epic, so a run it starts never ends this way. |
| `blocked-tickets` | Nothing open is ready, and some `blocked` or status-less Tickets have all their blockers done. In a run over named Tickets, only Tickets of the list count. |
| `waits-owner` | A run over a queue of Epics reached its last Epic, and only Tickets for the owner are left in it (`blocked` with `Waits: owner`, `blocked` with no `Waits:` line — a Ticket that waits for a release, a date or the owner's later word — no status, or blocked only by such Tickets). The line says `stopped: waits for owner`; `tickets` names them. A run of one Epic stops with `blocked-tickets` then. |
| `no-progress` | The next ready Wave is the same set of Tickets as the one just finished, after its Tickets had 2 continuations each and the Orchestrator was asked to set them aside ([a Ticket that stays in work](#a-ticket-that-stays-in-work)). |
| `wave-unfinished` | A Ticket of the Wave stayed in work past the 10 minutes after the turn, after its 2 continuations and the set-aside turn. The time the computer slept is no part of the 10 minutes. |
| `main-red` | Main was red (the `land` marker) when a stuck Ticket was due for a continuation or a set-aside. The whole run stops, also in a queue of Epics. `tickets` names the claimed Tickets due for a continuation, which the next run takes along. |
| `background-stalled` | Background tasks gave no event for an hour, and none of their output files changed in it. The time the computer slept is no part of the hour. |
| `turn-hung` | The Orchestrator's own turn gave no sign of life for 30 minutes. A sign of life is any event of its agent, hidden ones such as a hook or thinking included. An open permission request the turn waits for, a hook still running, a change of the output file of a live background task or of the gate in the Session's worktree, and an e2e lock whose holder runs are no quiet either. A request of a Subagent in the background, one parked for the owner too, does not put the stop off. The 30 minutes leave out the time the computer slept, so a turn that goes on after the wake does not stop the run. Nothing is interrupted: the Session goes back to the person as after any other stop, with its turn and its background tasks still running. The quiet of a background task alone is `background-stalled`, not this. |
| `limits-timeout` | The wait for the Limits would pass 24 hours (with Auto-continue on, only when no reset time is known), the API limited requests for 24 hours, Auto-continue was switched off during a wait for a reset more than 24 hours away, or the wait was cancelled with Cancel in the Orchestrator's chat. |
| `vendor-quota` | Codex refused a turn by its Limits, and no window is used up, so nothing will reset. Codex's error text is the message of the run's state (the status line's tooltip) and `message` of the `limits-hit` line. |
| `window-too-short` | The Run mode is Start window, and the next Wave usually takes longer than the whole window. The tooltip names the Wave, its usual duration and the window. |
| `interrupted` | A turn of the Wave was interrupted, or a person's turn was, leaving the Wave held in the queue. |
| `turn-error` | A turn of the Wave ended with an error that is not a refusal by the Limits, and was not retried (Auto-continue off, a `retry-refused`, or the retry wait cancelled with Cancel in the Orchestrator's chat). |
| `session-error` | The Orchestrator's Session failed, or, before a later Wave or the gate queue's turn, Codex no longer runs the Harness's hooks. |
| `session-closed` | The Orchestrator's Session closed. |
| `send-failed` | "Run wave" could not be sent, or the Session held its queue by itself with "Run wave" in it. |
| `workflow-error` | The workflow could not be read when the run had to judge the Wave, including a `git worktree list` that failed twice in a row or ran out of time. |
| `user-stop` | Stop autopilot, or a person took the run's message out of the Orchestrator's queue ([Stopping](#stopping)); the message says which. |
| `user-force-stop` | Force stop. |
| `start-cancelled` | Cancel, Stop or Force stop while the run waited for the Orchestrator, or while its checks ran before it took it. |
| `start-refused` | A check refused when the Orchestrator became free, or the start failed after the run took the Orchestrator. The reason is in the journal's `message`. A run continued after a restart does not end so: it [stays cut off](#after-a-restart-of-the-app), unless a person stopped it meanwhile. |
| `app-quit` | The app quit, in a build before the quit suspended runs. A quit now writes `run-suspended` instead. |
| `discarded` | A person discarded a run that a restart of the app cut off. `tickets` names its Wave in work, which the next run takes along. |

The tooltip of the status line gives the error in words when there is one.

In a run over a queue of Epics, `no-ready-wave`, `blocked-tickets` and `tickets-done` may end only the Epic, and the run
goes on to the next one ([Autopilot, a run over a queue of Epics](autopilot.md#during-a-run)); the table names how
the run itself stopped.

After any stop, a toast says how the run ended, with **Open history**, and **History** stands right of the status line
until the next run starts. Both open the run in Run history, which the [Flight Recorder](flight-recorder.md) page describes.

On a Machine with the role `serve` of the cross-machine gate, before stopping with `no-ready-wave`, `blocked-tickets` or `waits-owner` the
run sends the Orchestrator the "Process gate queue" template, once per run. It follows that turn as a Wave's and then stops
with the reason it had, even if the turn made a Ticket ready. A Stop before it skips it.

### How it works

**Two stops.** The graceful Stop does not leave an implementer in the middle of a merge
([ADR-0051](../adr/0051-autopilot-graceful-stop-force-stop-in-menu.md)). Force stop is the last resort: closing the process is what
ends the background tasks ([ADR-0050](../adr/0050-autopilot-user-stop-interrupts-orchestrator.md)). A new process starts only after
the old one has exited, killed past a limit, so two processes never continue one SDK session
([ADR-0064](../adr/0064-orchestrator-relaunch-waits-for-old-process-exit.md)).

**The wait goes by the wall clock.** The timer of a wait checks the time at least once a minute instead of using one long timeout,
so a Machine that slept does not continue late by the time it slept. At each check it also asks whether the wait is over early:
the window was refused when the wait began, and by newer data no window refuses now ([What ends a
refusal](transcripts-and-usage.md#limits)); a plan that no longer has the window counts as such data, and
a window reported as refused still never ends the wait early. A wait that goes on after a
restart of worfy compares the data with the time of the refusal in the journal, so it ends at once when the refusal was lifted
meanwhile. A 30-minute try that is more than 30 minutes away, because the clock was
set back, goes at once.

**What counts as a refusal.** A turn that ended with an error is refused by the Limits when the Session reported `rejected` during
that turn, or when its error text is a refusal of the Limits. Claude Code reports the status only when it changes, so an old `rejected`
does not turn a later error of another kind into a refusal. Rate limiting in a text that begins with "API Error:" is a passing
429, not a refusal; a text that says "not your usage limit" is believed even over a `rejected` of the same turn. A turn that ended
well was not refused, whatever was reported: extra usage may have paid for it. Auto-continue, the waits of the Sessions on the
Canvas and [scheduled runs](schedules.md) use the same check.

### Implementation

#### Modules

| Path | What it holds |
|---|---|
| `src/main/autopilot/limits-wait.ts` | The wait for the Limits, its early end, the wall-clock timer, the continuation text. |
| `src/main/agent/limits-refusal.ts` | Whether the end of a turn is a refusal by the Limits. |
| `src/main/autopilot/turn-retry.ts` | The retry after a temporary API error: the count, the timer, the continuation. The pauses, the refusals and the text are `src/shared/agent/continue-plan.ts`, which error is temporary `src/shared/agent/turn-failure.ts`. |
| `src/shared/autopilot/resume-at.ts` | When a run continues after a refusal. Pure. |
| `src/shared/autopilot/continuation.ts` | The texts of the ladder: the continuation line, the set-aside message, the status line words; the ceiling `MAX_CONTINUATIONS`. Pure. |
| `src/shared/autopilot/cycle.ts` | When a stuck Ticket is continued, set aside or stops the run, and `main-red`. Pure; `src/main/autopilot/run.ts` carries the effects out. |
| `src/shared/autopilot/claims.ts` | Whose a Ticket is: the claim the run knows it by, and what each status read makes of it; one rule for the run and the checkpoint. Pure. |
| `src/shared/autopilot/checkpoint.ts` | The run's state read back from its journal: the queue, the Wave and its Tickets in work, the wait, the retries, the ladder, whether the run is cut off, and what a Project's journals leave on each Epic. Pure. |
| `src/main/autopilot/run.ts` | `continueCutOff` at the start of the app, `resumeCutOff` and `discardCutOff`: the continued run with its id, journal, wait and Wave numbering, and the run left cut off by the hour rule. The hour rule itself is `restartDecision` in `src/shared/autopilot/cycle.ts`. |
| `src/main/autopilot/held-tickets.ts` | The Tickets of the cut-off Wave held for a person: the external calls without a result in the transcript of the Orchestrator's session and of its Subagents, by `unknownSideEffects` of `src/shared/agent/unknown-side-effects.ts`. |
| `src/renderer/autopilot/unknown-side-effects.ts` | The marks of unknown side effects of the Autopilot state per Project, the texts of the mark's tooltip and of the toast, and Checked, include (`autopilot.include`). The mark is drawn by `src/renderer/canvas/nodes/TicketNode.tsx`; `src/renderer/canvas/ticket-card.ts` gives it its line. |
| `src/main/quit-grace.ts` | The quit's coordinator: suspends the runs, waits for the external calls without a result, also those of the Sessions' Subagents read from their transcripts, has stopped runs journal their background tasks as killed, halts the Sessions and has the runs write `run-suspended`; follows a shutdown of the system (`powerMonitor` on macOS and Linux, a window's `session-end` on Windows). It lets the quit go on the next turn of the event loop: Electron loses an `app.quit()` that comes while it still dispatches `before-quit`, and worfy would live on without a window. The window is `src/renderer/shell/QuittingDialog.tsx`. |

#### Tests

These tests call no model. The contract tests use the real Session registry, Orchestrators, launcher, journal and cycle over a fake
agent, which plays the scripts in `test/fixtures/agent-scripts/`.

| Test | Covers |
|---|---|
| `test/unit/autopilot-resume-at.test.ts` | When a run continues after a refusal, and after a passing 429 of the API. |
| `test/unit/turn-failure.test.ts` | Which failed turn is a temporary API error: the error texts of Claude Code, the Codex error kinds with and without the HTTP status (429 is not temporary), an interrupted turn. |
| `test/unit/continue-plan.test.ts` | The plan of a retry: the pauses and the cap, the order of the refusals (`not-transient`, then `in-flight`, then `cap`), which calls of a turn reach outside, and the continuation text, which never carries the original message or the model's own words. |
| `test/unit/limits-wait-still-refused.test.ts` | The windows read again before a continuation after the Limits on Codex: one still used up waits again, a read that fails leaves the known windows to decide, Force stop and the quit do not wait for the read. |
| `test/contract/autopilot-limits.test.ts` | The wait for the Limits and the budget, with a clock the test moves. |
| `test/contract/autopilot-limits-switch.test.ts` | The wait for the Limits with Auto-continue off and on: the 7-day window without the 5-hour one, a reset in 3 days with keep-awake released and taken again, no reset time, the switch turned off during the wait. A passing 429: the windows left unread, twice in a row, beside a `rejected` of the same turn, before and after a refusal by the Limits, past 24 hours, and Cancel. |
| `test/contract/autopilot-retry.test.ts` | The retry after an API error with Auto-continue off and on: a 500 and one continuation, 529 until `cap` with the pauses of the plan, a 400, a push without its result and the secrets of its command, the Limits (also during the wait), a background task's turn, Stop (also a second one while stopping), Force stop, the quit and the switch turned off during the wait; the countdown's Retry now (one continuation, also after a double click and the timer) and Cancel (`turn-error`, `limits-timeout`, nothing sent; a Cancel queued behind the continuation finds nothing and the run goes on). |
| `test/contract/codex-auto-continue.test.ts` | Auto-continue on a Codex Orchestrator on the fake app-server, in a run and in a manual turn: `serverOverloaded` and one continuation, an error Codex retries by itself, `vendor-quota`, a Subagent call without its result (`in-flight`), and the windows read again at the reset of a manual Limits wait. |
| `test/unit/autopilot-invariants.test.ts` | The recovery rules over the journals of `test/fixtures/autopilot-faults/`: a good run breaks none, and each rule catches a broken copy made for it. A run suspended in the middle of a Wave, in the wait for the Limits or for the Start window, a run killed without an end, a discarded run and a Force stop break none either. |
| `test/unit/autopilot-claims.test.ts` | Whose a Ticket is after each chain of statuses (unread, open, claimed by the run, claimed anew, blocked, done), live and from the journal. |
| `test/unit/autopilot-held-chip.test.tsx` | The chip of the held Tickets: its words, its tooltip, hidden characters spelled out, gone once nothing is held, not on another Epic's frame. |
| `test/unit/autopilot-checkpoint.test.ts` | The checkpoint over those fixtures, each with its state and whether it is cut off; a run over a queue with every line the checkpoint reads; what a Project's journals leave resumable, run after run and on each Epic; a line of a kind a later build writes is skipped and counted; a marked Ticket that is not resumable until `side-effects-checked`, the included Tickets until a Wave carries them, a mark that goes on to the next run of the Epic, and a refused continuation, which keeps the time and the cause of the cut. |
| `test/contract/autopilot-checkpoint.test.ts` | A Force stop in the middle of Wave 1, then a restart of the app (a new `Autopilot` over the same journals): the next run of the Epic takes the interrupted Tickets from the journal. A run cut off by a crash leaves none. |
| `test/contract/autopilot-epics-left.test.ts` | A run of another Epic between two runs of one, with a Wave or cancelled before it began, in one launch and over a restart: it takes none of the Tickets left on the first Epic, and the next run there takes them. A quit in the middle of the other run, journals of an older build, a Ticket a person claims or opens meanwhile, a queue that reaches the Epic, and the marks of unknown side effects with Checked, include during and after the other run. A mark of a Ticket closed meanwhile, and what is left behind 30 cancelled or refused starts. |
| `test/contract/autopilot-faults-api.test.ts` | Fault scenarios of the model API: an API 500, a 529 in the middle of a streamed answer (not taken for the Limits) and a dropped connection stop the run with `turn-error`, and a new start sends its Wave command once; Limits that refuse the turn of Wave 2 make the run wait and resume after the reset with one continuation, and Wave 1 does not go again. |
| `test/contract/autopilot-faults-retry.test.ts` | The same Fault scenarios of the model API with Auto-continue on: an API 500, a 529 in the middle of a streamed answer and a dropped connection give `turn-retry`, one continuation and `resumed`, and the run goes on; five 529 in a row end with `retry-refused` `cap`, and a `git push` without its result with `retry-refused` `in-flight`, both then `turn-error`; Limits that refuse the turn of Wave 2 by the 7-day window, with no 5-hour one, make the run wait for that reset. The rules I1–I10 below hold in each. |
| `test/contract/autopilot-faults-process.test.ts` | Fault scenarios of the processes: Claude Code of the Orchestrator dies while both implementers work (`session-error`, and a new start goes to a new Session, its first Wave naming the Ticket still `claimed` by the dead implementer along with the ready one); it dies before it begins a turn (the person's messages stay in the queue, held; the Wave command and the continuation after a retry do not, and no Wave goes after the run); a person takes the run's continuation out of the queue, or it goes to the agent; an implementer fails and its Ticket stays `claimed` (the run waits the settle time, then continues it in the next Wave) or goes back to `open` (the next Wave holds only that Ticket). |
| `test/contract/autopilot-faults-ladder.test.ts` | Fault scenarios of the continuation ladder: a Ticket left `claimed` is continued and brought to `done`; one still `claimed` after 2 continuations is set aside, the Orchestrator blocks it with `Waits: owner`, and the run goes on to the next Epic of its queue; a set-aside the Orchestrator does not carry out ends with `wave-unfinished`; a red main stops the run with `main-red` and no continuation; `no-progress` goes the same ladder. |
| `test/contract/autopilot-faults-github.test.ts` | Fault scenarios on the GitHub side: the gh stub's `hang` mode; gh hangs for the whole run (the Waves go on, and the stop waits no longer than the limit of the last read); gh answers 502 (the next read comes after the doubled interval); a merge conflict (the run stops with `blocked-tickets`, and a new run does not take the blocked Ticket). |
| `test/contract/autopilot-faults-codex.test.ts` | Fault scenarios on a Codex Orchestrator: a failed turn stops the run with `turn-error`; an app-server that exits in the middle of a Wave gives `session-error`, and a new run starts in a new Session; a Ticket still `claimed` after 2 continuations is set aside and the run goes on to the next Epic. |
| `test/unit/autopilot-continuation.test.ts` | The ladder's texts, word for word, and that the model's last words never reach them. |
| `test/unit/quit-grace.test.ts` | The quit's coordinator on a test clock: the order of its steps, no wait without external calls, the 60-second limit, Quit now, a second quit, a shutdown before and during the wait, which calls count as open, that one waiting for a permission does not until it is answered, and that a Session whose process is gone drops its calls; Sessions hold their queues from the first step on, also a Session started later, and the end of a turn after that sends nothing from the queue; the background tasks of a stopped run are journaled as killed before the halt; the halt waits for an interrupted turn up to its limit before it closes the Session, and sends SIGKILL to a process that ignores the interrupt only after 7.5 seconds, and nothing is written before that; the calls of the Subagents, read again every second until they have their result, and which Subagent files count; over a model of Electron's quit (`test/electron-quit.ts`), a quit, Restart now and a shutdown end worfy with a live Session and without one. |
| `test/unit/autopilot-unknown-side-effects.test.tsx` | The toast of unknown side effects: one per mark, with the calls and the Ticket; Checked, include asks main for the Ticket and the mark leaves the store, a refusal is an error toast; the store follows main's newest state. |
| `test/contract/autopilot-faults-quit.test.ts` | Fault scenarios of a quit: in the middle of a Wave (`run-suspended` with the Wave and its Tickets, no `run-stopped`); a `git push` without its result, waited for up to the last millisecond of the 60 seconds on the test clock; its result before the limit; Quit now; the wait for the Limits (`run-suspended` carries the wait and its end time, and nothing is continued after); a shutdown of the system, without the wait, whose lines are in the journal at once on Windows, and only there; a Subagent's `gh pr merge` without its result, read from its transcript and waited for up to the last millisecond of the 60 seconds. |
| `test/contract/autopilot-background.test.ts` | Among the background-task scenarios: the quit in its real order (suspend, halt, records) journals the tasks of a stopped run that still waits for them, and of a Session it gave back, as `tasks-killed`, never `orchestrator-returned`, and lets keep-awake go. |
| `test/unit/update-quit.test.ts` | Restart now of an Update quits through the coordinator with the cause `update`, not with Electron's own quit. |
| `test/e2e/autopilot-quit.spec.ts` | A quit in the built app while the Wave's `git push` has no result: the window Quitting worfy names the command with the time left, Quit now quits at once, and the journal ends with `run-suspended`. It saves the window in the light and the dark theme to `test-results/e2e/snapshots/04-quitting-worfy/`. |
| `test/contract/autopilot-faults-restart.test.ts` | A run continued after a restart of the app: a quit in the middle of a Wave and a crash (the same id and journal, `run-continued`, one new Wave with the cut-off Tickets resumed, the cut-off Wave not sent again); a quit during the wait for the Limits (the wait goes on to its end time, nothing goes before it); the third start within the hour (`cut off by restart`, the start refused, Resume); Discard (`run-stopped` `discarded`, and the next run takes the Tickets along); an implementer cut in `gh pr merge` (its Ticket is held out of the Wave); an implementer cut in `git push` (`unknown-side-effects` with the Ticket and the command, the mark in the state, a Force stop that leaves it out of `resumable` and Checked, include that puts it back); Checked, include while the continued run goes on (the next Wave takes the Ticket as resumed); the same Epic, or a later one of the queue, running on a Linked machine (the run stays cut off, its journal as it was, and a later Resume goes; a run started with Start anyway goes on); Discard during a Resume, and Resume during a Discard (refused); a continuation refused after its wait (`continue-refused`, the first time and cause of the cut after another restart, the hour rule over refused starts, a quit while it is written, a line that cannot be written); two Projects with a Linked machine that is off (one wait, both runs known during it, a start refused, Resume and Discard meanwhile). |
| `test/contract/autopilot-faults-restart-asked.test.ts` | What a person asked of a run outlives a restart: Stop and Force stop overtaken by a quit, an Update, a shutdown or a crash (one `run-stopped` with its reason, no new Wave, nothing sent to the Orchestrator), and a new run of the same Epic left alone; a Stop and a Force stop while a continuation is refused, with a crash and a quit behind the click, and a refusal without a click (Resume and Discard work); the next run, in the same app and after a restart, that takes the Tickets of the cut-off Wave of a run stopped before it sent one, but a marked one; a run cut off before its first Wave, which takes the Tickets a Force stop left to it once, or leaves them to the next run; Add to queue and Remove from queue during a Wave, one taken back, one whose Epic is gone; a far wait for the Limits, with keep-awake and Auto-continue switched off. A wait after a passing 429 stays one across a quit and a crash. |
| `test/contract/autopilot-two-machines.test.ts` | Two machines press at once: Checked, include while a start or a continued run waits for the Orchestrator reaches that run; a second start is refused with the Epic that starts. |
| `test/unit/link-first-connection.test.ts` | The wait of the runs that go on by themselves for the first connection: none without a Linked machine or when the link failed to start, until each Linked machine is connected, and the limit. |
| `test/unit/autopilot-restart.test.ts` | The hour rule and its cap, the first state of a continued run, the line `cut off by restart · 14:05` and its `· goes on`, and which Tickets a transcript holds, each with the calls that hold it. |
| `test/unit/autopilot-cut-off-line.test.tsx` | The line of a run cut off by the hour rule: Resume and Discard, the toast, the toast of a refusal that comes later, no toast for a run that goes on by itself, the inactive Autopilot button, and no buttons with read-only access on a Linked machine. |
| `test/e2e/autopilot-faults.spec.ts` | Fault scenarios in the built app: the app killed with SIGKILL in the middle of a Wave and started again (the same run goes on with `run-continued` after `crash` and one new Wave command, 01 resumed and 02); the same kill while the implementer of 01 runs `gh pr merge 41 --squash` without a result (the run goes on with 02 only, the journal has `unknown-side-effects`, 01 shows the mark with the call in its tooltip and the toast, and «Checked, include» writes `side-effects-checked` and takes the mark away); a run cut off for the third time within the hour (the line with Resume and Discard, nothing sent, Resume continues it; it saves the line in the light and the dark theme to `test-results/e2e/snapshots/autopilot-cut-off-by-restart/`); GitHub out of reach for the whole run (both Waves go through, and `gh` was only read). |

**Fault scenarios.** A fault scenario is a test that injects one fault into a run on the fake agent over a temporary Project — a
model API error, a dead process, a `gh` that hangs or fails, a merge conflict, an app killed in the middle of a Wave — and then checks the
recovery rules. `checkRecovery` in `test/autopilot-invariants.ts` takes what the run left behind: the journal files, the messages the
Orchestrator got, the `gh` calls, the `Status:` changes the test wrote for the Orchestrator, and the Project's files before and after. It
returns one line per violation, and every scenario expects none. The rules:

- **I1.** Each `wave-started` has exactly one `/epic-wave` command that names its Tickets, and there are as many Waves as the scenario
  expects.
- **I2.** Every `gh` call is a read: `pr list`, `auth status`, `auth token`, or `api` on a repository without an option that writes.
- **I3.** For each Ticket, the run's `ticket-status` lines are the changes of its `Status:` during the run, in order. A line that
  repeats a `claimed` says by which claim the run has the Ticket: right before the `side-effects-checked` of that Ticket, and
  otherwise right after `run-started` or `run-continued`, or with `unread`, once per Ticket until the next `run-continued` or
  `wave-started`. A `done` that takes the mark of unknown side effects off may be one line more: right after `run-started`, or
  after a `done` with `inBranch`. After a Force stop,
  a quit, a Discard, or in a run without `run-stopped` (as after a killed app) the latest changes may be missing, never earlier ones.
- **I4.** The scenario's run has one `run-stopped` with the expected reason, after the line that reason needs (for example `session-error`
  before `turn-error`). A killed app leaves no `run-stopped`. A run that outlived the fault has a `resumed` line. A quit suspends a run:
  no run has `run-stopped` with `app-quit`, and a run the scenario expects suspended ends with `run-suspended` of the expected cause.
  A run that went on after a restart has `run-continued` with the expected `after`, right after its `run-suspended` when a quit
  suspended it, and never after its `run-stopped`.
- **I5.** No person stepped in: no `human-input` and no `refused-dialog` line.
- **I6.** The new start after the stop is not refused and begins a journal of its own with `run-started`. A journal begins only after
  the one before it has `run-stopped`: after a restart the cut-off run goes on in its own journal, and a new one begins only after it
  stopped or was discarded.
- **I7.** worfy writes nothing into the Project: every file that differs afterwards is one the test wrote.
- **I8.** Every line of every journal reads. A killed app may leave one torn last line; when the run then went on, that line is the
  one right before its `run-continued`.
- **I9.** A Ticket has at most 2 `ticket-continued` lines in a run. After its `ticket-set-aside` it is `blocked`, or the run stopped
  with the cause of the set-aside.
- **I10.** A Ticket an `unknown-side-effects` line marked is in no later `wave-started` — of its run or of a later one — until a
  `side-effects-checked` of it.

The contract scenarios build their run with `faultRun()` of `test/contract/autopilot-faults-setup.ts`: the real Session registry,
Orchestrators, launcher, journal, `LimitsTracker`, `PrTracker` and `Autopilot`, a clock that moves only when the test moves it, and the gh
stub of `test/contract/gh-world.ts`. The e2e scenarios prepare their Project, data folder and gh stub with `test/e2e/autopilot-world.ts`.
