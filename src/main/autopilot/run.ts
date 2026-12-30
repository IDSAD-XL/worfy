// An Autopilot run over one Epic of a Project (worfy-daily ticket 04, ADR-0024): Waves one after
// another, without a person, until no Wave is ready or something stops the run.
//
// - The Project's Orchestrator runs as an unattended Session for the time of the run (ADR-0022):
//   it is started again with the unattended launch, continuing its SDK session, and given back
//   attended when the run ends, continuing the SDK session of the run's last Wave. The Orchestrator
//   runs on the Project's defaultVendor (worfy-multi-vendor ticket 37): the run drives it only
//   through its Session (RunSession), the same for every Vendor, and run-started names the Vendor
//   the Orchestrator's view gives. A start is refused while that Vendor lacks the `harness`
//   capability (Orchestrators.unattendedRefusal): the workflow's guarantees are not proven there.
//   On Codex it is also refused while the Harness's hooks are not approved in /hooks, or Codex does
//   not say (the driver's check, worfy-multi-vendor ticket 39), with the driver's reason; the check
//   runs again before every later Wave, and a refusal there stops the run before a Session starts.
// - Every Wave after the run's first starts a new SDK session of the Orchestrator (worfy-throughput
//   ticket 52; Orchestrators.newUnattendedSession), so its context does not grow from Wave to Wave:
//   its first prompt asks for `wave-brief <epic>`, then has the Wave's text (launch.ts,
//   waveBriefText). Only with a Harness that has `wave-brief` (the plugin, also carried inline when
//   none is installed; not the old Harness, `legacy`), only while the Orchestrator is free — idle,
//   no live background task, nothing in its queue — and not after a Wave the wait for its tasks'
//   last turn ended (`tasks-timeout`: that turn may still come in the old session); otherwise the
//   Wave goes to the current Session as before. Within a Wave the session stays: the continuation
//   after a Limits wait, a Stop and the turns of background tasks go to it.
// - Waves go out as "Run wave" does (src/main/actions/launch.ts, the Project's template); when one
//   is finished and what comes next is the cycle's call (src/shared/autopilot/cycle.ts), over the
//   events of the Orchestrator's Session and fresh reads of the workflow model.
// - A Wave may wait in the Session's queue behind a person's message. Only a turn that started with
//   the Wave's prompt, or a later one, can end the Wave: the `result` of an earlier turn is not the
//   Wave's (an Interrupt of it still stops the run, as it holds the queue — also when the turn then
//   finishes normally and the Wave is left in the held queue). A Wave still in the
//   queue when the run stops is taken out of it, so no one's turn runs it untracked.
// - The run waits for the background tasks of its Orchestrator Session (worfy-daily ticket 29,
//   ADR-0029): a turn that ends while they live does not end the Wave; their task-notifications
//   start turns of the Wave. Every change of the set goes to the journal. Without any task event
//   for the limit, and with no live task's output file changed in it (task-output.ts, worfy-polish
//   ticket 61), the run stops with `background-stalled`; the computer's sleep is no part of the
//   limit (worfy-polish ticket 425). A run stopped by the cycle while tasks
//   live, or while a turn runs (it may start some), leaves the Orchestrator unattended, and keeps
//   keep-awake, until the turn and the tasks have ended (orchestrator.ts);
//   then the journal says `orchestrator-returned`, or, if the app quits first, `tasks-killed`.
// - A quiet turn (worfy-stuck-agents ticket 09): while the Wave's turn runs, the run follows the
//   Session's quietSince (src/shared/agent/quiet.ts) and, once the turn has been quiet for
//   QUIET_HUNG_MS, stops with `turn-hung`. Nothing is interrupted: the Session goes back to a person
//   as it runs, as after any stop of the run's own (ADR-0050).
// - Stop by the user is graceful (`user-stop`, worfy-week ticket 18, ADR-0051): no new Ticket, the
//   ones in work finish. During the Wave's turn or its tasks the run goes `stopping`: it journals
//   `run-stopping` and sends the Orchestrator STOP_TEXT through its Session (queued behind a running
//   turn; while the run waits for the Limits, together with the continuation after the reset). It
//   is not a protocol (ADR-0002): the run ends by the Session's events, with the first turn end that
//   leaves the Session idle and no task alive. A Wave still in the Session's queue leaves it, and the
//   run stops at once. The click is noted on the run at once (`stopRequested`): no Wave goes after
//   it, also from a step already under way. stop() answers as soon as the run is stopping or stopped.
//   A quit before the run's end writes its `run-stopped` instead of `run-suspended`, also for a Force
//   stop (endAsked); after a crash the next start does (endStopped): a run a person stopped never
//   goes on after a restart (worfy-polish ticket 315). So with Cancel of a wait (cancelContinue). A stop
//   between Waves journals `run-stopping` too, before the last reads of the end (noteStopping). A Stop, a
//   Force stop or a Cancel while a continuation is being refused ends that run with its `run-stopped` at
//   once, instead of leaving it cut off (endRefused, worfy-polish ticket 323).
// - Force stop (`user-force-stop`, worfy-week ticket 17, ADR-0050) does not wait: it halts the
//   Orchestrator's Session (interrupts its turn, HALT_TURN_MS at most, and holds its queue) and
//   gives the Orchestrator back at once; closing the old process kills its background tasks. The
//   give-back answers once the old process has exited (SIGKILL past its limit) and the attended one
//   has started (worfy-week ticket 20, ADR-0064). The journal says `run-stopped` with the Tickets of
//   the interrupted Wave, `tasks-killed` when tasks lived, and `orchestrator-returned`; forceStop()
//   answers after that. The next run of the Epic
//   takes those Tickets, if still in work, into its first Wave (`resumable`); after a graceful Stop
//   it takes none, unless the Run went on after a restart and had sent no Wave since: then, whatever ended it, the
//   Tickets of its cut-off Wave (cutOffWave, worfy-polish ticket 323), or a claimed Ticket was to be continued and the
//   continuation had not gone (worfy-polish tickets 444, 484, 493) or still waited in the Session's queue (503). The start reads them from the journals of the Project's runs (deps.pastRuns,
//   src/shared/autopilot/checkpoint.ts, worfy-continuity ticket 02), so a restart of the app keeps
//   them; a run cut off by the restart leaves none until it is continued or discarded, and one cut off before its first
//   Wave still takes, once continued, those it was given (worfy-polish ticket 333). A Session in
//   error during a Wave (`session-error`, worfy-retry ticket 14) leaves them `resumable` too, unless a graceful Stop came first: its implementers died with the
//   Orchestrator, and a Ticket one of them claimed would otherwise wait for a person (ADR-0050,
//   Amendments).
// - Unknown side effects (worfy-continuity ticket 07): a Ticket of a cut-off Wave whose implementer has an external
//   call without a result (deps.heldTickets) is not continued — nor made resumable by Discard. The Run marks it: an
//   `unknown-side-effects` line with worfy's summary of those calls, and AutopilotState.unknownSideEffects, whose
//   Ticket gets the mark and the toast in the renderer. The mark lives in the journal, so it outlives a restart and
//   goes on to the next Run of the Epic (checkpoint.ts). "Checked, include" (includeChecked) writes
//   `side-effects-checked` to the Run that holds the mark: a Run that goes on takes the Ticket in its next Wave (the
//   cycle's `include`), a stopped one leaves it resumable for the next Run.
// - A run started while the Orchestrator is busy is accepted and waits for it (worfy-autopilot-queue
//   ticket 07, ADR-0099): a turn runs, messages wait in its queue or its background tasks live
//   (Orchestrators.busy, the conditions that refuse setUnattended). The checks that need no
//   Orchestrator, and a run elsewhere, refuse the start as before. The run exists from the click: its
//   journal opens with run-started and `orchestrator-busy`, its state is `waiting` with `waitingFor:
//   'orchestrator'`, and a second start is refused as for any run. Every change of what keeps the
//   Orchestrator busy is a new `orchestrator-busy` line; the wait ends, with `orchestrator-free`, once
//   nothing does — after the last task, once the grace time for its task-notification turn has passed
//   or that turn has ended. Then the checks run again and the run takes the Orchestrator as a start
//   does; a refusal there ends it with `start-refused` and the refusal in words (also told to the
//   start's own listener: the chat that asked). The Start window, the budget, the Limits and
//   keep-awake count from then, not from the click; while it waits the run holds nothing and sends
//   nothing. Cancel (and Stop, and Force stop) during the wait ends it with `start-cancelled` and
//   leaves the Orchestrator as it is. Start now takes it at once: Orchestrators.takeNow halts its
//   Session and starts it again unattended, the tasks that die with the old process go to
//   `tasks-killed` (`start-now`), and its queued messages wait for the person's Session after the run.
// - keep-awake (power.ts) is held from the start to the end of the run.
// - A turn of the Wave refused by the Limits does not end it (worfy-daily ticket 05): the run goes
//   `waiting` until the Limits reset, then sends the Orchestrator on (limits-wait.ts). Past the
//   wait's limit it stops with `limits-timeout`. On a Vendor other than Claude (Codex,
//   worfy-multi-vendor ticket 38) a refusal without a window that resets (`limit_reached` with
//   `reason: 'quota'`) stops the run at once with `vendor-quota` and the turn's error text; after a
//   wait for a window the run reads the Vendor's windows again and waits once more while one is
//   still used up. A turn the API refused with a passing 429 (worfy-polish ticket 419) waits the same
//   way, 30 minutes at a time and with no window read: no `limits-hit`, and the state and the
//   `waiting-until` line say it is not the Limits.
// - Every step goes to the run journal (src/main/autopilot/journal.ts): Waves with the text sent and
//   the Tickets left out for not being open, errors, refused dialogs of the unattended Session, the
//   reason the run stopped with the Orchestrator's last answer in the Wave (ADR-0033), and every
//   action a person takes on the run's Session through the UI as `human-input` with source "worfy".
// - A run does not start with a "Run wave" template that does not name the Wave's Tickets.
// - One run per Project at most. On a development build (not packaged), a run over worfy's own
//   repository is refused: its agents would rebuild the app the run lives in.
// - One run per Epic and origin across this Machine and its Linked machines (worfy-link ticket 15,
//   ADR-0053, Q13). A run is keyed by its Epic and the normalized address of remote `origin` of the
//   Project's root (origin.ts): one repository on two Machines is two Projects (Q9). After its own
//   checks, and before the Orchestrator goes unattended, a start looks at the other runs of this
//   Machine and asks every Linked machine for its runs (src/main/link/autopilot-runs.ts, at most
//   3 s); a run of the same key, or a start of it still under way, refuses it with
//   RunningElsewhere, which names the Machine. The start is counted among this Machine's runs from
//   before the question, so two starts of one key on two Machines at once may both be refused, but
//   never both go. The only way past is explicit: `override` (the button's "Start anyway"). It asks
//   again too: run-started records `override` only when the start did go past another run; once
//   that run has ended the start is a plain one. A Linked machine that is not connected or does not answer in time does not
//   block; the run's state and run-started name it (`unasked`). A Project without origin asks no one.
//   A Run a restart cut off asks again before it goes on (continueRun), and stays cut off when refused.
// - Whether the Harness in worfy's main is newer than this build's (worfy-harness ticket 21,
//   harness-drift.ts) is part of the Project's state, with or without a run (`harnessBehind`). A
//   run journals `harness-behind` right after `run-started` when it is, and again before a
//   `wave-started` when the count of commits has changed: a lesson merged during the run. The run
//   itself goes on as it is; the Stable copy is rebuilt between runs (ADR-0047).
// - The narrow fix round of a Ticket of the run's Waves (worfy-harness ticket 20, ADR-0046) goes to
//   the journal as `narrow-round`, read from the comments of the Ticket's PR that the /epic-wave
//   skill writes its verdicts with (`NARROW: …`): the run knows no protocol of the skill (ADR-0024),
//   it reads what the PR badges read, through the same PrTracker (gh at most once a minute). It
//   reads at each `wave-started`, then every minute while it runs, and once more before
//   `run-stopped`: that last read waits END_READ_MS at most, and not at all once a Force stop or the
//   app's quit has come (they do not wait for gh). Each state of a Ticket is one line, once per run;
//   a comment made before the run started is not journaled; a failed read writes nothing, and the
//   run goes on.
// - `wave-started` and `wave-finished` carry the share of the Limits windows (`limits`,
//   worfy-throughput ticket 40), for the estimate of what a Wave takes (limits-estimate.ts). Before
//   "Run wave" goes and before `wave-finished` is written, the run asks the usage once when the
//   number is older than FRESH_USAGE_MS (deps.usage, the app's LimitsRefresher: no model tokens).
//   `wave-started` has the number from before "Run wave" went; `wave-finished` the one at its
//   writing. A failed ask is logged, and the line goes with the number there is.
// - The budget of the Limits (worfy-throughput ticket 41, src/shared/autopilot/budget.ts, Settings →
//   Autopilot): before "Run wave" goes — never inside a Wave — the run weighs what is left of today's
//   share of the week against the estimate of the Wave (limits-estimate.ts), by the journals of the
//   Project's recent runs (deps.budget). When it does not fit, or the 5-hour window is full, the Wave
//   does not go: `budget-stop` and `waiting-until` go to the journal, the run is `waiting` with the
//   reason in words, and at the time the cycle decides on that Wave again by a fresh read (`resumed`
//   first; `wait-over`, worfy-polish ticket 444), with the check again. A Stop during that wait ends the
//   run at once with `user-stop` (no Wave is in work); Force stop and the quit end it with their own
//   reasons. None of them names a Ticket, but one the last Wave left claimed whose continuation waits
//   here (waitingContinuation). Every end cancels the wait's timer.
// - The Run mode (worfy-resource-planner ticket 05, ADR-0093, src/shared/autopilot/run-mode.ts): a
//   start names it (`mode`), else the default of Settings → Autopilot at the start; run-started
//   carries it. It acts only before "Run wave", where the budget did, never inside a Wave:
//   `fastest` weighs neither the budget nor the window; `budget-aware` weighs the budget with its
//   reserve, whether the budget's switch in Settings is on or not; `start-window` asks the Start
//   window first (windowDecision, by the p90 of the Waves' duration in the same journals,
//   wave-duration.ts), then the budget when its switch is on. The window and the budget are read
//   anew before each Wave; the mode stays the run's. Outside the window, or with a Wave whose p90
//   would end after it, the Wave does not go: `start-window` and `waiting-until` go to the journal,
//   the run is `waiting` with the reason in words, and at the window's next start the step that
//   sends the Wave runs again (`resumed` first), the window and then the budget checked again. The
//   window's wait and the budget's are one wait before the Wave: one at a time, ended alike by a
//   Stop, a Force stop and the quit. A Wave that goes without enough samples of duration says so in
//   `message` while it runs. A Wave that started inside the window runs to its end after it.
//
// - A run may be over named Tickets (`tickets`, worfy-flight-recorder ticket 21, ADR-0091): each Wave
//   takes only the ready Tickets of the list (launch.ts, autopilotWave), and the run ends with
//   `tickets-done` once all of them are done (cycle.ts). A start names Tickets of the Epic only. Who
//   started the run (`by`: the button, a command typed in a chat, the Orchestrator's tool) is kept
//   on the run, and run-started carries it with the named list (worfy-flight-recorder ticket 11).
// - The history of a run (worfy-flight-recorder ticket 11, ADR-0092): on each change of the
//   workflow the watch reports, the run journals `ticket-status` for every Ticket of its Epic whose
//   `Status:` differs from the last read (statusChanges), and does so once more from a last read
//   right before `run-stopped` (endRead, not on a Force stop), and at a quit from one after the halt, before
//   `run-suspended` (readAtQuit); so does each read an end of a turn is decided by, for the claims alone. The read at the start is the first,
//   so a status from before the run writes nothing but the claims no journal knows (firstClaims). `wave-started` names the SDK session the Wave went
//   to, and the end of the gate queue's turn is `gate-queue-finished`, before `run-stopped`.
// - The Epic forecast and the actual share (worfy-resource-planner ticket 07, ADR-0093): right after
//   `run-started` and `harness-behind` the run journals `forecast`, reckoned from the start's read
//   of the workflow, the journals of the Project's recent runs (deps.budget.runs; journals that
//   cannot be read give no samples, and the run goes on), the Limits and Settings. Each Wave's
//   `wave-started` and `wave-finished` are kept as written; `run-stopped` carries `actual`, the
//   growth of the 7-day share over the run's Waves by the rule of the samples (waveGrowth), once any
//   Wave has finished, on a Force stop and a quit too.
// - The Limits of the run's Vendor (worfy-multi-vendor ticket 38, src/shared/autopilot/budget-window.ts):
//   on Claude, as above; on another Vendor the Wave lines carry that Vendor's windows ({windows}, read
//   anew before a line when older than FRESH_USAGE_MS, deps.usage.refresh with the Vendor), and the budget, the
//   estimate, the forecast and `actual` read its longest window and the journals' numbers of runs on
//   the same Vendor.
// - The gate queue's turn is asked of the Vendor first, as every Wave after the first is (waveRefused):
//   refused, the run stops with `session-error` and the reason, and no gate-queue goes.
// - A run over a queue of Epics (worfy-autopilot-queue ticket 14, ADR-0100): a start may name `epics`
//   (1 to MAX_QUEUE_EPICS, the first is `epic`, an Epic named twice runs once); named Tickets only with
//   one Epic. The run goes through the queue in order, one Epic's cycle at a time (initialCycle anew for
//   each), and `epic` of the run, of its state and of each journal line is the Epic it is on. When an
//   Epic's cycle stops, the rule of the queue (epic-queue.ts, epicOutcome) on a fresh read decides: `next`
//   — the Epic's last statuses and narrow rounds, `epic-finished` with `done`, `waits-owner` or `no-tickets`, then the
//   next Epic with `epic-started` (`index` from 1, `of`); `stop` — the whole run stops as before. With
//   no Epic left, or after a Stop, a Force stop or the quit, the run stops with the reason of the Epic it
//   was on (the gate queue's turn first, as for one Epic) — but for a last Epic that waits only for the
//   owner: it gets `epic-finished` `waits-owner` too, and the run stops with `waits-owner` (ticket 21; a
//   run of one Epic stops with `blocked-tickets` then, as before), or that has no Ticket any more: `epic-finished`
//   `no-tickets`, then its cycle's reason (worfy-polish ticket 317). Every Epic of the queue is asked at the start
//   whether it runs elsewhere (one refusal, past which only "Start anyway" goes), and each later one again
//   when it is reached: running elsewhere then, it ends with `epic-finished` `elsewhere`, unless the start
//   went with "Start anyway", and the run goes on. A run of one Epic writes neither line, and run-started
//   names `epics` only for more than one: its journal is as before the ticket. Between Waves the queue
//   may be edited (editQueue): an Epic of the Project added at its end, one not started removed; never
//   reordered. An edit during a Wave waits for its end (`wave-finished`) and is applied there; while the
//   run waits for its Orchestrator, for the budget or for the Start window it is applied at once. During the gate
//   queue's turn, the last of the run, it is refused (worfy-polish ticket 419). An applied edit writes `queue-changed`, and each Epic removed
//   `epic-finished` `removed`. An edit not applied when the run stops is dropped.
//
// worfy still writes no Ticket status (ADR-0002): the agents do, through `ticket`.
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { AutopilotWaveResult } from '../actions/launch'
import { ticketNumber } from '../../shared/actions/render-template'
import { messageText, type Attachment } from '../../shared/agent/attachments'
import { isTaskEvent, type BackgroundTask } from '../../shared/agent/background-tasks'
import { MAX_RETRIES } from '../../shared/agent/continue-plan'
import type { AgentEvent, QueueSnapshot, SessionState } from '../../shared/agent/events'
import { turnFailureKind, type TurnFailure } from '../../shared/agent/turn-failure'
import { Claims, statusKey, type TicketStatusRead } from '../../shared/autopilot/claims'
import { leavesCutOffWave, leavesQueuedWave, leftBy, leftOvers, runCheckpoint, type KnownClaim, type LeftOver, type RunCheckpoint, type UnheldTicket } from '../../shared/autopilot/checkpoint'
import { budgetWindows, listsWindows, STORED_LIMITS_VENDOR, type VendorLimits } from '../../shared/autopilot/budget-window'
import { autoApprovalChatLine, type Judged } from '../../shared/autopilot/auto-approval-summary'
import { guardDenyFields, type GuardRefusal } from '../../shared/autopilot/guard-deny'
import {
  clipLastText,
  clipRetryMessage,
  journalCommand,
  journalLimits,
  journalReason,
  journalTarget,
  journalVendorLimits,
  type ContinuedAfter,
  type JournalEventFields,
  type JournalLimits,
  type RunStartedBy,
  type RunWaitKind,
  type SuspendCause,
  type TicketStatusState,
} from '../../shared/autopilot/journal'
import { BUDGET_FRESH_MS, budgetDecision, budgetStopText, type AutopilotBudget, type BudgetCause, type BudgetDecision } from '../../shared/autopilot/budget'
import { epicOutcome, MAX_QUEUE_EPICS, nextEpic, type EpicFinish } from '../../shared/autopilot/epic-queue'
import { epicForecast, remainingWaves, type RemainingWaves } from '../../shared/autopilot/forecast'
import { fitBeforeReset } from '../../shared/autopilot/forecast-lines'
import type { JournalEvent } from '../../shared/autopilot/journal'
import { waveEstimate, waveGrowth, waveSamples, type WaveLine } from '../../shared/autopilot/limits-estimate'
import { toMs, type LimitsHit } from '../../shared/autopilot/resume-at'
import { DEFAULT_START_WINDOW, unknownDurationText, windowDecision, windowNeverFitsText, windowWaitText, type RunMode, type WindowWait, type WindowWaitReason } from '../../shared/autopilot/run-mode'
import { waveDurationP90 } from '../../shared/autopilot/wave-duration'
import {
  BACKGROUND_STALL_MS,
  initialCycle,
  QUIET_HUNG_MS,
  restartDecision,
  SETTLE_MS,
  step,
  TASKS_GRACE_MS,
  type AutopilotStopReason,
  type ContinuationCause,
  type CycleEffect,
  type CycleEvent,
  type CycleState,
} from '../../shared/autopilot/cycle'
import { continuationLine, MAX_CONTINUATIONS, setAsideText, type ProjectMode } from '../../shared/autopilot/continuation'
import { CUT_OFF_PAUSED, heldText, type AutopilotQueueEdit, type AutopilotState, type HarnessBehind, type QueueEpicStatus } from '../../shared/ipc/autopilot'
import type { HarnessKind } from '../../shared/projects/action-templates'
import type { PullRequest } from '../../shared/ipc/checks'
import type { OrchestratorView } from '../../shared/ipc/orchestrator'
import type { OrchestratorBusy } from '../agent/orchestrator'
import type { ContinueWait } from '../agent/orchestrator-continue'
import type { AutopilotRunSettings, AutoApprovalMode } from '../../shared/settings/app-settings'
import { sessionAccountFields, type SessionAccount } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'
import { PARK_STOPPED_HINT } from '../agent/auto-approve/park'
import { HINTS, type Decision } from '../agent/auto-approve/policy'
import type { LaunchApproval, RunApproval } from '../agent/auto-approve/run-approval'
import { GuardLogTail } from '../agent/guard-log'
import { QUIET_LOOK_MS, SLEEP_GAP_MS, sleptBetween, type QuietWatch } from '../agent/session/quiet-signs'
import { bindingWorkflowOf } from '../../shared/binding/resolve'
import { parseTicketBranch } from '../../shared/workflow/ticket-ref'
import { isDone, readyWave } from '../../shared/workflow/waves'
import type { WorkflowModel } from '../../shared/workflow/types'
import { BASE_INTERVAL_MS } from '../github/prs'
import type { RunStart } from './journal'
import { LimitsWait, wallTimer, type LimitsWaitDeps } from './limits-wait'
import { outputChanged, outputMarks, rememberTaskOutputs, type OutputMarks } from './task-output'
import type { CutOffWave, HeldTicket } from './held-tickets'
import { TurnRetry, type RetryAction, type TurnRetryDeps } from './turn-retry'

/** The run's Orchestrator Session, as far as the run needs it. */
export interface RunSession {
  readonly id: string
  /**
   * The SDK session it runs or resumes, once known (Session.sdkId): a resumed Session has an id of
   * worfy's own until Claude Code's init, and this names its transcript meanwhile. Absent or null:
   * the id is the SDK session's.
   */
  readonly sdkId?: string | null
  readonly state: SessionState
  /**
   * The Session runs unattended (Session.unattended): false once a stopped run gave it back to a person as it runs
   * (worfy-autopilot-queue ticket 08). Absent: read as still unattended.
   */
  readonly unattended?: boolean
  /**
   * The file of the guard's refusals of the Session (Session.guardLog, worfy-harness-guarantees ticket 10): the run
   * carries its lines into the Journal as `guard-deny`. Absent or null: the Session has none.
   */
  readonly guardLog?: string | null
  /** The Vendor account the Session runs under (Session.account, worfy-accounts ticket 06): each wave-started names it. Absent or null: none. */
  readonly account?: SessionAccount | null
  queued(): QueueSnapshot
  removeQueued(id: string): boolean
  /** The Session's live background tasks, ambient ones left out (ADR-0029). */
  backgroundTasks(): BackgroundTask[]
  /** Whether a turn may start with the end of a background task (Session.reportTurn); absent: it may. False: nothing waits for one. */
  readonly reportTurn?: boolean
  /** Force stop: holds the queue, interrupts a running turn and waits for it, `timeoutMs` at most (Session.halt). */
  halt(timeoutMs?: number): Promise<unknown>
  /**
   * A message to the Orchestrator: starts a turn when idle, else waits in the queue (Session.send); throws when the
   * Session is gone. Marked `own`, one whose turn never began does not go back to the queue; `run`: the run it is of,
   * by which the run finds it in queued() (worfy-polish ticket 298).
   */
  send(text: string, attached?: readonly Attachment[], options?: { own?: boolean; run?: string; onText?: (text: string) => void }): unknown
  /**
   * The text as send() gives it to the agent, masked (Session.agentText, worfy-prompt-privacy ticket 03): what the
   * journal keeps and the `prompt` event shows. Absent: the text as it is.
   */
  agentText?(text: string): string
  /** Ends the requests parked for the owner (worfy-auto-approve ticket 07, Session.releaseParked). */
  releaseParked?(): void
  /** How many requests wait parked for the owner (Session.parkedRequests); a task with one is waiting, not stalled. */
  parkedRequests?(): number
  /** A notice of worfy's own in the Session's view (Session.notice): the Auto-approval line at the end of a run. */
  notice?(text: string): void
  /**
   * What the input field shows of the Session (Session.controls): `quietSince`, when the quiet of its running turn
   * began once it was marked (worfy-stuck-agents ticket 03), null otherwise. Absent: the turn is never read as quiet.
   */
  controls?(): { quietSince: number | null }
}

/**
 * What the Orchestrator gets on a graceful Stop (worfy-week ticket 18, ADR-0051). Not a protocol
 * (ADR-0002): the run does not check that the Orchestrator obeyed.
 */
export const STOP_TEXT =
  'A person stopped Autopilot. Do not take new Tickets and do not start new Waves. Do not start the Tickets of the current Wave that have not started yet. Finish the Tickets already in work as usual, to merge or blocked, then end the turn.'

/** What a run says that ended because a person took its message out of the Orchestrator's queue (Autopilot.messageRemoved). */
const REMOVED_MESSAGE = "Autopilot's message was removed from the Orchestrator's queue, so the run stopped"

/** What a run says that ended because the Orchestrator's queue was held, with no Interrupt, with its Wave in it (Autopilot.waveNotSent). */
const WAVE_HELD_MESSAGE = 'The Orchestrator held its queue, so "Run wave" did not go. Its chat says why'

/** Marks what the run sends as worfy's own message, not a person's (SendOptions.own), and as this run's (SendOptions.run). */
const ownOf = (run: Run): { own: true; run?: string } => ({ own: true, ...(run.journal === null ? {} : { run: run.journal.run }) })

/** The timers of the wait for background tasks; a test passes a clock it moves by hand. */
export interface TasksClock {
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realClock: TasksClock = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** A limit under way (Autopilot.awakeLimit): `cancel` ends it with nothing done. */
interface AwakeLimit {
  cancel: () => void
}

/** A run as Linked machines are told about it: its Epic and the key of its origin (origin.ts). */
export interface RunKey {
  epic: string
  origin: string
}

/** What one Linked machine answered (src/main/link/autopilot-runs.ts): its runs, or null when it could not be asked. */
export interface LinkedRuns {
  /** The Machine's name, as this Machine knows it. */
  machine: string
  runs: readonly RunKey[] | null
}

/** One open journal (journal.ts, RunJournal). */
export interface RunJournalLike {
  readonly run: string
  /** `epic`: the Epic the line is about (worfy-autopilot-queue ticket 14); absent, the run's first. */
  append(fields: JournalEventFields, epic?: string): Promise<void>
  /** Marks that the run is alive now (journal.ts, RunJournal.alive); absent: no mark is kept. */
  alive?(): Promise<void>
  /** Each line is on the disk as append() returns, from now on (journal.ts, RunJournal.writeAtOnce); absent: it never is. */
  writeAtOnce?(): void
}

/**
 * How often a run marks that it is alive (worfy-polish ticket 444): rare for the disk, and far under the hour after
 * which a cut-off Run waits for a person (RESTART_HOUR_MS).
 */
const ALIVE_EVERY_MS = 5 * 60_000

export interface AutopilotDeps {
  /** The Project's repository root; throws for a Project that is not in the list. */
  projectRoot(projectId: string): string
  /** Why a run over this root is refused in this build (selfProjectRefusal), or null. */
  selfRefusal(root: string): Promise<string | null>
  /** A fresh read of the Project's workflow model. */
  workflow(root: string): Promise<WorkflowModel>
  /** Calls `onChange` on every `workflow.changed` of the root; answers the unsubscribe. */
  watchWorkflow(root: string, onChange: () => void): Promise<() => Promise<void> | void>
  orchestrators: {
    /**
     * `approval`: the policy the unattended Session is launched with (worfy-auto-approve ticket 04). Going attended
     * while a turn runs or tasks live gives the Session back as it runs; `waitForWork` (a graceful Stop), or a
     * failed change, waits for their end instead (Orchestrators.setUnattended, worfy-autopilot-queue ticket 08).
     */
    setUnattended(projectId: string, unattended: boolean, approval?: LaunchApproval, options?: { waitForWork?: boolean }): Promise<OrchestratorView | null>
    /**
     * Stop by the user: the Orchestrator attended again at once, its old process closed; answers once
     * that process has exited and the new one started (Orchestrators.giveBackNow, ADR-0064).
     */
    giveBackNow(projectId: string): Promise<OrchestratorView | null>
    /**
     * Before a Wave that is not the run's first (worfy-throughput ticket 52): a new SDK session of the
     * unattended Orchestrator, answered once its process has started; null when the Orchestrator is
     * not free for it, and nothing changed (Orchestrators.newUnattendedSession).
     */
    newUnattendedSession(projectId: string): Promise<OrchestratorView | null>
    /**
     * Why the run may not take the Project's Orchestrator, or null: the Vendor it runs on lacks the
     * Harness's guarantees, or (Codex) the Harness's hooks are not approved there now
     * (Orchestrators.unattendedRefusal, worfy-multi-vendor tickets 37 and 39). Absent: nothing is
     * refused for it.
     */
    unattendedRefusal?(projectId: string): Promise<string | null>
    /**
     * What keeps the Orchestrator busy, or null when nothing does (Orchestrators.busy, worfy-autopilot-queue
     * ticket 07): a run started meanwhile waits. Absent: a start never waits, and a busy Orchestrator refuses it.
     */
    busy?(projectId: string): OrchestratorBusy | null
    /**
     * Whether a turn has run in the Orchestrator's Session since its background tasks last went to none
     * (Orchestrators.turnSinceLastTask, worfy-polish ticket 65). Absent: the run waits the grace time after the last task.
     */
    turnSinceLastTask?(projectId: string): boolean
    /**
     * Start now: the Orchestrator unattended at once, its turn interrupted and its old process closed
     * with its background tasks; answers the view and the tasks that died (Orchestrators.takeNow). Null, with
     * nothing touched, when `goOn`, asked right before the interrupt, says no.
     */
    takeNow?(projectId: string, approval?: LaunchApproval, haltMs?: number, goOn?: () => boolean): Promise<{ view: OrchestratorView; killed: BackgroundTask[] } | null>
    /** The Vendor the Orchestrator runs on (Orchestrators.runsOn): run-started of a run that waits names it. */
    runsOn?(projectId: string): VendorId
    /** The account the Orchestrator runs under (Orchestrators.runsUnder, worfy-accounts ticket 06): run-started of a run that waits names it. */
    runsUnder?(projectId: string): SessionAccount | null
  }
  registry: {
    get(sessionId: string): RunSession
    observe(sink: (sessionId: string, event: AgentEvent) => void): () => void
    observeInput(listener: (session: RunSession, what: string) => void): () => void
  }
  /**
   * Sends "Run wave" to the Orchestrator (ActionLauncher.autopilotWave), with the Tickets of an
   * interrupted Wave to take along when still in work (`resume`) and worfy's line over a Wave that continues
   * stuck Tickets (`continuation`, worfy-stuck-agents ticket 05), marked as `run`'s (SendOptions.run); `autopilotRefusal` says why the
   * Project's template cannot drive a run, before it starts (ADR-0033), or null.
   * `autopilotGateQueue` (ActionLauncher.autopilotGateQueue) gives the text of "Process gate queue"
   * on the machine with the role `serve` of the cross-machine gate, else null: the run sends it once
   * before it stops for want of a Wave (worfy-windows ticket 17).
   */
  waves: {
    autopilotWave(projectId: string, epic: string, resume: readonly number[], brief: boolean, named?: readonly number[], continuation?: string, run?: string): Promise<AutopilotWaveResult>
    autopilotRefusal(projectId: string): string | null
    autopilotGateQueue?(projectId: string): Promise<string | null>
  }
  /**
   * Opens the run's journal; writes its `run-started` line, with the run's origin key, `override`
   * when the start went past a run of another Machine, the Linked machines it could not ask, who
   * started the run and its named Tickets (worfy-flight-recorder ticket 11).
   */
  journal(start: RunStart): Promise<RunJournalLike>
  /**
   * The Harness on the machine (src/main/harness/locate.ts, currentHarness), read before each Wave
   * after the first: only one with `wave-brief` (not `legacy`) gets a new SDK session per Wave
   * (worfy-throughput ticket 52).
   */
  harness(): HarnessKind
  /** A new keep-awake for one run (power.ts, KeepAwake). */
  keepAwake(): { start(): void; stop(): void }
  /** Told every new state of any Project's run. */
  onChange?(state: AutopilotState): void
  /** How long a run settles before `wave-unfinished` (default SETTLE_MS). */
  settleMs?: number
  /**
   * How many continuations a stuck Ticket gets in a run before the Orchestrator is asked to set it aside
   * (worfy-stuck-agents ticket 05; default MAX_CONTINUATIONS). 0: none, a stuck Ticket stops the run as before.
   */
  maxContinuations?: number
  /**
   * The main-red marker `land` keeps for the Project's repository (src/main/gate/state.ts, GateReader.mainRed),
   * or null when main is not red; read when the cycle asks a continuation or a set-aside. Without it main is
   * never read as red. A read that throws counts as not red.
   */
  mainRed?(root: string): Promise<unknown>
  /** The path of the Harness's `ticket` for the set-aside message (src/main/harness/locate.ts, binDir); `ticket` without it. */
  ticketTool?(): string
  /**
   * The Project's mode (src/main/workflow/folder.ts, ProjectLayout.mode), for where the set-aside message says to
   * run `ticket block` (worfy-polish 138). Without it, or when the read throws, the Project counts as Full.
   */
  projectMode?(root: string): Promise<ProjectMode>
  /**
   * The Limits and the wait for them (limits-wait.ts); without it a refused turn ends the run as
   * `turn-error`, and no Wave's line has `limits`.
   */
  limits?: LimitsWaitDeps
  /**
   * Auto-continue (worfy-retry ticket 04, turn-retry.ts): with it on for the Project, a turn that
   * ended with a temporary API error waits and then gets a continuation instead of ending the run.
   * Without it a failed turn ends the run as `turn-error`, as it did before.
   */
  retry?: TurnRetryDeps
  /**
   * Asks the usage once when a Limits window is older than `olderThanMs` (LimitsRefresher.refreshIfOlder),
   * resolving once the answer is in `limits`; without it the Wave's lines carry what `limits` has.
   * `vendor`, a Vendor other than Claude (worfy-multi-vendor ticket 38): polls that Vendor's windows
   * instead, whatever is known when `olderThanMs` is 0. `projectId`: the run's Project, whose account is asked
   * (worfy-accounts ticket 07).
   */
  usage?: { refresh(olderThanMs: number, vendor?: string, projectId?: string): Promise<void> }
  /**
   * The budget of the Limits (worfy-throughput ticket 41): the settings in force, read before each
   * Wave, and the events of the Project's recent runs, the current one included (readRecentRuns).
   * Without it, or without `limits`, no budget stops a Wave. The wait goes by `limits.now` and
   * `limits.schedule`, as the wait for the Limits does.
   */
  budget?: {
    settings(): AutopilotBudget
    runs(projectId: string): Promise<readonly (readonly JournalEvent[])[]>
  }
  /**
   * The events of the Project's runs, newest first (readPastRuns): a start reads what they left
   * resumable from them (checkpoint.ts, worfy-continuity ticket 02), so it outlives a restart of the app. Without it,
   * or when they cannot be read, the start takes it from the last stopped state in memory, as before the ticket.
   */
  pastRuns?(projectId: string): Promise<readonly (readonly JournalEvent[])[]>
  /**
   * Opens the journal of an earlier run to append to it, under its id (journal.ts, reopenRun; worfy-continuity ticket
   * 06): a Run a restart cut off goes on there. Without it no cut-off Run is continued (continueCutOff does nothing).
   */
  reopenJournal?(run: string): Promise<RunJournalLike>
  /** When worfy last marked the run alive (journal.ts, readAlive), read for the Project's last Run; absent: only its lines say it. */
  aliveAt?(run: string): Promise<string | null>
  /** How often a run marks that it is alive (default ALIVE_EVERY_MS). */
  aliveEveryMs?: number
  /** The system worfy runs on (default that of this process): at a shutdown of Windows the last lines are written at once (recordQuit). */
  platform?: NodeJS.Platform
  /** Whether the Project is paused now (ProjectStore.paused, worfy-polish ticket 183): a Run a restart cut off is not continued by itself then. */
  paused?(projectId: string): boolean
  /**
   * The Tickets of a cut-off Wave whose implementer has an external call without a result (held-tickets.ts, over
   * unknownSideEffects of worfy-continuity ticket 16), read before the Run goes on: they are not continued and wait
   * for a person, each with its calls (worfy-continuity ticket 07). Without it, or when it throws, none is held.
   */
  heldTickets?(cut: CutOffWave): Promise<HeldTicket[]>
  /**
   * The Run settings in force (worfy-resource-planner ticket 05, Settings → Autopilot): the default
   * Run mode, read at a start that names none, and the Start window, read before each Wave of a run
   * in `start-window`. Without it a start that names no mode goes Budget-aware while the budget is
   * on and Fastest while it is off (as autopilotRunOf), and the window is DEFAULT_START_WINDOW.
   */
  runSettings?(): AutopilotRunSettings
  /** How long a run waits for its background tasks without an event of theirs (default BACKGROUND_STALL_MS). */
  backgroundStallMs?: number
  /** How long a run waits for the task-notification turn after the last task ended (default TASKS_GRACE_MS). */
  tasksGraceMs?: number
  /**
   * How long the Orchestrator's turn may stay quiet before the run stops with `turn-hung` (default QUIET_HUNG_MS;
   * worfy-stuck-agents ticket 09). Counted from the Session's quietSince by the clock of the waits before a Wave
   * (`limits.now`, else the wall clock), its timer on `tasksClock`.
   */
  quietHungMs?: number
  /** The clock of those three waits (default: the real timers). */
  tasksClock?: TasksClock
  /** The clock of the wait for a Ticket still in work after the turn (`settleMs`; default: the real timers). */
  settleClock?: TasksClock
  /** How often the run looks whether the computer slept during those waits, and after how long without a look it did (default QUIET_LOOK_MS and SLEEP_GAP_MS, as a Session). */
  sleepWatch?: Pick<QuietWatch, 'lookMs' | 'sleepMs'>
  /** How long Stop waits for the interrupted turn before the Orchestrator's process is closed (default HALT_TURN_MS of session.ts). */
  haltTurnMs?: number
  /**
   * Whether the Harness in the Project's main is newer than this build's (harnessDriftWatch of
   * harness-drift.ts), or null; never throws. Without it no Project has the mark.
   */
  harnessDrift?(projectId: string, root: string): Promise<HarnessBehind | null>
  /**
   * The PRs of the Project's Ticket branches: the app's PrTracker, the one of the PR badges
   * (src/main/ipc/checks.ts), so the run adds no gh call of its own. Read for the narrow fix round
   * (worfy-harness ticket 20); without it the run journals no `narrow-round`.
   */
  prs?: { read(root: string, branches: readonly string[]): Promise<{ pulls: readonly PullRequest[] }> }
  /** How often the run reads the PRs while it runs (default BASE_INTERVAL_MS, the tracker's own interval). */
  prsEveryMs?: number
  /** The clock of that read and of the last read's limit (default: the real timers). */
  prsClock?: TasksClock
  /** How long the last read of the PRs before `run-stopped` may take, and that of the statuses in the quit (default END_READ_MS and QUIT_READ_MS). */
  endReadMs?: number
  /** The key of the origin of the Project's root (origin.ts, readOriginKey), null without one. Without it no start asks. */
  origin?(root: string): Promise<string | null>
  /** Asks every Linked machine but a phone for its runs (src/main/link/autopilot-runs.ts); without it none is asked. */
  linkedRuns?(): Promise<readonly LinkedRuns[]>
  /** This Machine as the link knows it, for the state of its runs; null while it has no Linked machines or the link does not run. */
  machine?(): { id: string; name: string } | null
  /**
   * Auto-approval (worfy-auto-approve ticket 04): the Project's mode, read at each permission request
   * of the run's Session and at the start for run-started; and the policy's side of one run
   * (openRunApproval), opened before the Orchestrator goes unattended — one that throws leaves the run
   * without a policy. Without it the Session is launched with no policy: every request is refused.
   */
  approval?: {
    mode(projectId: string): AutoApprovalMode
    open(projectId: string, root: string, epic: string): Promise<RunApproval>
  }
}


/** A Limits number older than this is asked anew before a Wave's line (worfy-throughput ticket 40). */
export const FRESH_USAGE_MS = 5 * 60 * 1000

/**
 * How long the last read of the PRs before `run-stopped` may take; its answer after that is not
 * journaled. Well under the 3 s the app's quit waits for the runs' end (src/main/ipc/autopilot.ts).
 */
export const END_READ_MS = 1000
/** How long the read of the statuses in the quit may take (Autopilot.readAtQuit): a big Project's takes over a second, and the quit waits for nothing else then. */
export const QUIT_READ_MS = 5000

/**
 * How long the Runs the start of the app continues by itself wait, once for all of them, until every Linked machine is
 * connected (Autopilot.followLink, worfy-polish ticket 287): asked before that, a Machine that runs the same Epic
 * counts as not asked. Long enough for a first dial and one more after its pause (src/main/link/connections.ts).
 */
export const LINK_WAIT_MS = 5000

/** A task as the journal writes it. */
const journalTasks = (tasks: readonly BackgroundTask[]) => tasks.map((task) => ({ id: task.taskId, type: task.taskType, description: task.description }))

/** The `orchestrator-busy` line of what keeps the Orchestrator busy (worfy-autopilot-queue ticket 07). */
const busyLine = (busy: OrchestratorBusy): JournalEventFields => ({ kind: 'orchestrator-busy', turn: busy.turn, queued: busy.queued, tasks: journalTasks(busy.tasks) })

/** Whether two reads of a busy Orchestrator say the same: the turn, the count of queued messages and the tasks by id. */
function sameBusy(a: OrchestratorBusy, b: OrchestratorBusy): boolean {
  return a.turn === b.turn && a.queued === b.queued && a.tasks.map((task) => task.taskId).join('\n') === b.tasks.map((task) => task.taskId).join('\n')
}

/** What run-started says of a start besides the run's own fields: whether it went past a run elsewhere, and the Auto-approval mode. */
interface RunFacts {
  override: boolean
  autoApproval: { autoApproval?: AutoApprovalMode }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** A share of the week rounded to millionths: the journal keeps 0.1, not the 0.09999999999999998 of a sum. */
const millionths = (share: number): number => Math.round(share * 1_000_000) / 1_000_000

/**
 * The journal line of a dialog the run's Session refused: which request, the Subagent that asked
 * and Claude Code's reason (journalReason: clipped, the home folder as `~`). The command it was
 * asked for is not written, and is not in the event either.
 */
function refusedDialogLine(event: Extract<AgentEvent, { type: 'refused_dialog' }>, session: string | null): JournalEventFields {
  return {
    kind: 'refused-dialog',
    session,
    what: `${event.dialog} ${event.subject}`,
    ...(event.agent === undefined ? {} : { agent: event.agent }),
    ...(event.reason === undefined ? {} : { reason: journalReason(event.reason, homedir()) }),
  }
}

/**
 * The journal line of a decision of the approval policy (worfy-auto-approve ticket 04): the command and
 * the targets cleaned (journalCommand, journalTarget: secrets as `***`, the home folder as `~`, clipped).
 */
function autoApprovalLine(event: Extract<AgentEvent, { type: 'auto_approval' }>, session: string | null, vendor: string): JournalEventFields {
  const home = homedir()
  return {
    kind: 'auto-approval',
    session,
    ...(event.agent === undefined ? {} : { agent: event.agent }),
    vendor: vendor as VendorId,
    mode: event.mode,
    outcome: event.outcome,
    rule: event.rule,
    tool: event.tool,
    targets: event.targets.map((target) => journalTarget(target, home)).filter((target) => target !== ''),
    ...(event.command === null ? {} : { command: journalCommand(event.command, home) }),
  }
}

/** The run follows the guard file of its Session now (RunSession.guardLog), once per file: a Session it took over again keeps its place in it. */
function followGuardLog(run: Run): void {
  const session = run.session
  const file = session?.guardLog
  if (session === null || file === undefined || file === null || run.guardTails.has(file)) return
  run.guardTails.set(file, { tail: new GuardLogTail(file, run.guardSince), session: session.id })
}

/** What the run's Session gets when no run of the Project holds a policy now: nothing is approved. */
const NO_RUN_DECISION: Decision = { outcome: 'deny', rule: 'no-run', hint: HINTS.notJudged, targets: [] }

/** Whether a Session state is a running turn: the Orchestrator is not given back during one (orchestrator.ts). */
const inTurn = (state: SessionState): boolean => state === 'busy' || state === 'needs_permission'

/** Who started a run: the Autopilot button, a command typed in a chat, or the Orchestrator's tool `autopilot_start`. */
export type AutopilotStartedBy = RunStartedBy

/** What `Autopilot.start` takes besides the Project and the Epic. */
export interface AutopilotStartOptions {
  /** "Start anyway": past a run of the same Epic and origin elsewhere. */
  override?: boolean
  /** A run over these Tickets of the Epic only (worfy-flight-recorder ticket 21); absent: the whole Epic. */
  tickets?: readonly number[]
  /**
   * A run over a queue of Epics, in this order (worfy-autopilot-queue ticket 14): 1 to MAX_QUEUE_EPICS, the
   * first being the Epic started; an Epic named twice runs once. Not with `tickets` when more than one.
   * Absent: the Epic alone.
   */
  epics?: readonly string[]
  /** Who started the run; the button when absent. */
  by?: AutopilotStartedBy
  /** The Run mode of this run (worfy-resource-planner ticket 05); absent: the default mode at the start. */
  mode?: RunMode
  /**
   * Told the refusal when a run that waited for its Orchestrator is refused once it is free
   * (`start-refused`, worfy-autopilot-queue ticket 07): the start has answered by then. A start from a
   * chat shows it on the Session that asked (chat-start.ts).
   */
  onLateRefusal?: (message: string) => void
}

/**
 * What a wait before a Wave is for: the budget's causes, or the Start window; `limits` and `retry` only for the wait a
 * continued Run goes on with (worfy-continuity ticket 06): the Limits' or a retry's, cut off by the restart.
 */
type BoundaryCause = BudgetCause | 'start-window' | 'limits' | 'retry'

/** A wait before a Wave as `run-suspended` names it (RunWaitKind). */
const boundaryKind = (cause: BoundaryCause): RunWaitKind => (cause === 'start-window' || cause === 'limits' || cause === 'retry' ? cause : 'budget')

/** A wait cut off by a restart as a wait before a Wave names it: the budget's by its daily share, whose cause the journal does not keep. */
const restoredCause = (kind: RunWaitKind): BoundaryCause => (kind === 'budget' ? 'daily-share' : kind)

/** What the boundary of a Wave says (Autopilot.boundaryCheck): the Wave goes, or the budget or the window holds it back. */
type Boundary =
  | { kind: 'go'; unknownDuration: boolean }
  | { kind: 'budget'; decision: Extract<BudgetDecision, { kind: 'stop' }> }
  | { kind: 'window'; reason: WindowWaitReason; until: number; window: AutopilotRunSettings['window']; p90: number | null }
  | { kind: 'never'; window: AutopilotRunSettings['window']; p90: number }

/**
 * Why a start of `epic` (over `tickets`, when named) is refused by the workflow model: the Project
 * has no such Epic, no Ticket is named in an empty list, or a named Ticket is not one of the Epic's.
 * Null when it may start. Used again by chat-start.ts before it answers the chat.
 */
export function startRefusal(model: Pick<WorkflowModel, 'epics' | 'tickets'>, epic: string, tickets?: readonly number[]): string | null {
  if (!model.epics.some((each) => each.epic === epic) && !model.tickets.some((each) => each.epic === epic)) return `The Project has no Epic ${epic}`
  if (tickets === undefined) return null
  if (tickets.length === 0) return `Name at least one Ticket of Epic ${epic}`
  const missing = [...new Set(tickets)].filter((num) => !model.tickets.some((each) => each.epic === epic && each.num === num)).sort((a, b) => a - b)
  if (missing.length === 0) return null
  return `Epic ${epic} has no ${missing.length === 1 ? 'Ticket' : 'Tickets'} ${missing.map(ticketNumber).join(', ')}`
}

/** What a start over a queue of more than one Epic that names Tickets is refused with (ticket 14). */
export const QUEUE_TICKETS_MESSAGE = 'Tickets are named only in a run of one Epic, not in a queue of Epics'

/** What a start whose queue is empty, or longer than MAX_QUEUE_EPICS, is refused with. */
export const QUEUE_SIZE_MESSAGE = `A queue holds 1 to ${MAX_QUEUE_EPICS} Epics`

/** What a start whose queue does not begin with the Epic started is refused with. */
export const queueFirstMessage = (epic: string, first: string): string => `The queue begins with Epic ${first}, not with Epic ${epic}`

/**
 * The queue of a start of `epic` (worfy-autopilot-queue ticket 14): `epics` in order without repeats, or
 * the Epic alone when absent. Throws the refusal: an empty queue or one of more than MAX_QUEUE_EPICS
 * Epics, a queue that does not begin with `epic`, and named Tickets with more than one Epic.
 */
export function startQueue(epic: string, epics: readonly string[] | undefined, tickets: readonly number[] | undefined): string[] {
  const queue = epics === undefined ? [epic] : [...new Set(epics)]
  if (queue.length === 0 || queue.length > MAX_QUEUE_EPICS) throw new Error(QUEUE_SIZE_MESSAGE)
  if (queue[0] !== epic) throw new Error(queueFirstMessage(epic, queue[0]!))
  if (tickets !== undefined && queue.length > 1) throw new Error(QUEUE_TICKETS_MESSAGE)
  return queue
}

/** What editQueue is refused with when the Project has no run that goes on. */
export const NO_RUN_MESSAGE = 'Autopilot is not running in this Project: there is no queue to change'

/** What editQueue is refused with once a Stop of the run was asked: no Epic of its queue begins any more. */
export const STOPPING_MESSAGE = 'Autopilot is stopping: its queue no longer changes'

/** What editQueue is refused with during the gate queue's turn: the run ends with it and begins no other Epic. */
export const ENDING_MESSAGE = 'Autopilot has no Wave left to run and is finishing: its queue no longer changes. Start Autopilot again once it has stopped'

/** What editQueue is refused with when it names no Epic. */
export const NO_EDIT_MESSAGE = 'Name an Epic to add to the queue or to remove from it'

/** What adding an Epic to the queue of a run over named Tickets is refused with. */
export const NAMED_QUEUE_MESSAGE = 'A run over named Tickets runs one Epic: no Epic can be added to it'

/** The refusals of editQueue for one Epic. */
export const queueRefusals = {
  queued: (epic: string): string => `Epic ${epic} is in the queue already`,
  full: (): string => `The queue holds ${MAX_QUEUE_EPICS} Epics at most`,
  absent: (epic: string): string => `Epic ${epic} is not in the queue`,
  running: (epic: string): string => `Epic ${epic} is running: it cannot be removed from the queue`,
  finished: (epic: string): string => `Epic ${epic} has finished: it cannot be removed from the queue`,
}

/** What the state says of each Epic of the queue (AutopilotState.queue): its outcome, else running or next. */
const QUEUE_STATUS: Record<Exclude<EpicFinish, 'removed'>, QueueEpicStatus> = { done: 'done', 'waits-owner': 'waits-owner', elsewhere: 'elsewhere', 'no-tickets': 'no-tickets' }

/** What the start of a run is refused with while another run of the Project goes on. */
export const alreadyRunning = (epic: string): string => `Autopilot is already running in this Project (Epic ${epic}): stop it first`

/** What a start is refused with while a run of the same Epic and origin goes on elsewhere. */
export const runningElsewhere = (epic: string, machine: string): string => `Autopilot is already running Epic ${epic} of this repository on ${machine}`

/**
 * The refusal of a start because a run of the same Epic and origin goes on, or starts, on another
 * Machine (or in another Project of this one): `machine` names where. The IPC handler answers it as
 * its own field (src/shared/ipc/autopilot.ts), so the button offers "Start anyway".
 */
export class RunningElsewhere extends Error {
  constructor(
    readonly epic: string,
    readonly machine: string,
  ) {
    super(runningElsewhere(epic, machine))
    this.name = 'RunningElsewhere'
  }
}

/** What a start is refused with once the app quits while the start asked the Linked machines. */
export const QUITTING_MESSAGE = 'worfy is quitting: Autopilot does not start'

/** What a run says when its `run-stopped` or `run-suspended` could not be written, after `message`, its own words, if any. */
function stopUnwrittenText(message: string | null): string {
  const text = 'The stop of the Run could not be written to its journal: the next start of worfy may continue the Run'
  return message === null ? text : `${message.replace(/\.$/u, '')}. ${text}`
}

/** Why "Checked, include" of a Ticket failed, in words. */
interface IncludeRefusal {
  epic: string
  ticket: number
  text: string
}

const includeRefusal = (epic: string, ticket: number, why: string): IncludeRefusal => ({ epic, ticket, text: `Could not include Ticket ${ticketNumber(ticket)}: ${why}` })

/** What the state of `run` says: `refusal` over the run's own message. */
const shownMessage = (run: Run, refusal: IncludeRefusal | null): string | null => {
  const message = refusal?.text ?? run.message
  return run.stopUnwritten ? stopUnwrittenText(message) : message
}

/** What a run over worfy's own repository is refused with on a development build. */
export const SELF_PROJECT_MESSAGE =
  'Autopilot does not run on worfy itself from a development build: its agents would rebuild the app the run lives in. Run it from the stable copy (pnpm install:stable).'

async function canonical(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Why Autopilot may not run on `projectRoot` in this build: on a development build (not packaged),
 * a Project whose root is the running app's repository — its folder (`app.getAppPath()`), or any
 * checkout of the same repository, the main one included — is refused. Null when the run may go.
 * `gitCommonDir` answers the repository's common git folder of a folder, null outside git.
 */
export async function selfProjectRefusal(input: {
  packaged: boolean
  appPath: string
  projectRoot: string
  gitCommonDir(dir: string): Promise<string | null>
}): Promise<string | null> {
  if (input.packaged) return null
  const [app, project] = await Promise.all([canonical(input.appPath), canonical(input.projectRoot)])
  if (app === project) return SELF_PROJECT_MESSAGE
  const [appGit, projectGit] = await Promise.all([input.gitCommonDir(app), input.gitCommonDir(project)])
  if (appGit !== null && projectGit !== null && (await canonical(appGit)) === (await canonical(projectGit))) return SELF_PROJECT_MESSAGE
  return null
}

/** The journal's state of a Ticket's `Status:`; null for one it cannot read. */
const STATUS_STATES: Record<WorkflowModel['tickets'][number]['state'], TicketStatusState | null> = { work: 'claimed', blocked: 'blocked', done: 'done', open: 'open', none: null }

/**
 * `unheld` of a checkpoint goes to the run (Run.checkedIn), once the statuses are read: not a Ticket whose status is another
 * one than as a person gave it back, for it was claimed anew while no run watched. Nor one whose status then the journal does
 * not have: nothing says that the claim is the one the person saw (worfy-polish ticket 509).
 */
function checkIn(run: Run, unheld: readonly UnheldTicket[]): void {
  for (const { ticket, status } of unheld) {
    const num = Number(ticket)
    if (status !== null && run.statuses.get(num) === statusKey(status)) run.checkedIn.add(num)
  }
}

/** What a `ticket-status` line says of `ticket`; `state` null when its Status cannot be read. */
const statusOf = (ticket: WorkflowModel['tickets'][number]): TicketStatusRead => ({
  state: STATUS_STATES[ticket.state],
  ...(ticket.statusAt ? { statusAt: ticket.statusAt } : {}),
  ...(ticket.blockedReason ? { reason: ticket.blockedReason } : {}),
  ...(ticket.waits ? { waits: ticket.waits } : {}),
  ...(ticket.state === 'done' && !isDone(ticket) ? { inBranch: true } : {}),
})

/** The status of Ticket `num` of `epic` in `tickets`, and whether its worktree branch could not be read; null without such a Ticket. */
function statusIn(tickets: WorkflowModel['tickets'], epic: string, num: number): { read: TicketStatusRead; unread: boolean } | null {
  const ticket = tickets.find((each) => each.epic === epic && each.num === num)
  return ticket === undefined ? null : { read: statusOf(ticket), unread: ticket.unreadBranch !== undefined }
}

/** The line of `status`, read of Ticket `num`; none when it could not be read. A claim is marked `unread` when its worktree branch could not be read, and may hold a newer one. */
const statusLine = (num: number, { state, statusAt, reason, waits, inBranch }: TicketStatusRead, unread: boolean): JournalEventFields[] =>
  state === null
    ? []
    : [{ kind: 'ticket-status', ticket: ticketNumber(num), state, ...(statusAt ? { statusAt } : {}), ...(reason ? { reason } : {}), ...(waits ? { waits } : {}), ...(unread && state === 'claimed' ? { unread } : {}), ...(inBranch ? { inBranch } : {}) }]

/**
 * The `ticket-status` lines for the Tickets of the run's Epic whose status differs from the last
 * read (Run.statuses), in the model's order; the read becomes the last one. A status is the state
 * with the header facts beside it (time, blocked reason, who it waits for), so a claim again with
 * a new time is a change too. The mark of Unknown side effects of a Ticket that is closed (closedIn) goes, as checkpoint.ts reads that
 * line; where there is none, or it is dropped, closeMarks writes it. A Ticket whose Status cannot be read (`none`) writes no line. A
 * Ticket whose file appeared during the run writes the status it is first seen with, `open` too
 * (ADR-0092); the start's read, whose lines are dropped, is what keeps those before the run out.
 */
function statusChanges(run: Run, tickets: WorkflowModel['tickets']): JournalEventFields[] {
  const lines: JournalEventFields[] = []
  run.read = tickets
  for (const ticket of tickets) {
    if (ticket.epic !== run.epic) continue
    const status = statusOf(ticket)
    const key = statusKey(status)
    const before = run.statuses.get(ticket.num)
    run.statuses.set(ticket.num, key)
    if (before !== key) lines.push(...statusLine(ticket.num, status, ticket.unreadBranch !== undefined))
    if (before !== key && closedIn(tickets, run.epic, ticket.num)) run.marks = run.marks.filter((mark) => mark.epic !== run.epic || mark.ticket !== ticket.num)
    run.claims.read(ticket.num, status, ticket.unreadBranch !== undefined)
    const unread = ticket.state === 'open' && ticket.unreadBranch !== undefined
    if (unread) run.unread.add(ticket.num)
    else run.unread.delete(ticket.num)
    // Somebody took it up or closed it, or it is open again: no task holds it. A blocked one is held still once its claim is back.
    const free = status.state === 'open' && !unread
    if (run.claims.gone(ticket.num) || free) unhold(run, ticket.num)
    // And no word of a person is about its claim.
    if (!run.claims.ours(ticket.num) || free) run.checkedIn.delete(ticket.num)
  }
  return lines
}

/**
 * The lines of the claims read of `nums`, Tickets the run was given and whose claim no journal knows (claims.ts): the first one read
 * is the run's, and the journal is to say which, or after a restart another one would be. None that `lines` has already.
 */
function firstClaims(run: Run, nums: readonly number[], lines: readonly JournalEventFields[] = []): JournalEventFields[] {
  const told = new Set(lines.flatMap((line) => (line.kind === 'ticket-status' ? [Number(line.ticket)] : [])))
  return [...new Set(nums)].flatMap((num) => {
    const status = statusIn(run.read, run.epic, num)
    return status?.read.state !== 'claimed' || told.has(num) ? [] : statusLine(num, status.read, status.unread)
  })
}

/**
 * The lines of those of `nums`, Tickets of a Wave that is over, whose worktree branch the last read could not read while it shows the
 * claim read before: the Wave may have claimed them anew there, and no change of the status says so. None that `lines` has already.
 */
const unreadClaims = (run: Run, nums: readonly number[], lines: readonly JournalEventFields[]): JournalEventFields[] =>
  firstClaims(run, nums, lines).filter((line) => line.kind === 'ticket-status' && line.unread === true)

/** Those of `nums` whose claim `claims`, from the journals, does not name. */
const claimUnknown = (nums: readonly number[], claims: readonly KnownClaim[] = []): number[] => nums.filter((num) => !claims.some((each) => Number(each.ticket) === num))

/**
 * What is left on an Epic the run is not on (`left`), by a read of the statuses at its start (worfy-polish ticket 535). A Ticket whose
 * claim no journal knows, left by a Force stop in the middle of a Wave say, is told by the claim it has now: one that a person makes
 * while this run is on its own Epic is then theirs, and the next run of that Epic does not take the Ticket. `lines` tell it to
 * the journal (checkpoint.ts, RunCheckpoint.others). One done, blocked or open again is not left any more, and one whose
 * worktree branch could not be read stays as it was.
 */
function readLeft(left: LeftOver, tickets: WorkflowModel['tickets']): { left: LeftOver; lines: JournalEventFields[] } {
  const lines: JournalEventFields[] = []
  const claims = [...(left.claims ?? [])]
  const gone = new Set<string>()
  for (const num of new Set(claimUnknown([...left.resumable, ...(left.marks ?? []).map((mark) => mark.ticket)].map(Number), left.claims))) {
    const status = statusIn(tickets, left.epic, num)
    if (status === null || status.unread || status.read.state === null) continue
    lines.push(...statusLine(num, status.read, false))
    if (status.read.state === 'claimed') claims.push({ ticket: ticketNumber(num), claim: statusKey(status.read) })
    else gone.add(ticketNumber(num))
  }
  return { left: { ...left, resumable: left.resumable.filter((ticket) => !gone.has(ticket)), ...(claims.length === 0 ? {} : { claims }) }, lines }
}

/** The marks of `left`, as the state names them. */
const marksLeft = (left: LeftOver): SideEffectsMark[] => (left.marks ?? []).map((mark) => ({ epic: left.epic, ticket: Number(mark.ticket), actions: [...mark.actions] }))

/**
 * Ticket `num` of `epic` whose Status is `done`, not only in a branch that is not merged (waves.ts, isDone): that branch may be left.
 * Of two files with one number the done one closes the Ticket, as its `done` line does in the journal (checkpoint.ts).
 */
const closedTicket = (tickets: WorkflowModel['tickets'], epic: string, num: number): WorkflowModel['tickets'][number] | undefined =>
  tickets.find((ticket) => ticket.epic === epic && ticket.num === num && ticket.state === 'done' && isDone(ticket))
const closedIn = (tickets: WorkflowModel['tickets'], epic: string, num: number): boolean => closedTicket(tickets, epic, num) !== undefined

/** Those of `marks` whose Ticket is closed in `tickets`: what its calls did is no question any more (worfy-polish ticket 567). */
const closedMarks = (marks: readonly SideEffectsMark[], tickets: WorkflowModel['tickets']): SideEffectsMark[] =>
  marks.filter((mark) => closedIn(tickets, mark.epic, mark.ticket))

/** The `done` line of a Ticket whose mark goes: checkpoint.ts drops the mark by it. */
const closedLines = (mark: SideEffectsMark, tickets: WorkflowModel['tickets']): JournalEventFields[] => {
  const ticket = closedTicket(tickets, mark.epic, mark.ticket)
  return ticket === undefined ? [] : statusLine(mark.ticket, statusOf(ticket), false)
}

/** `left` without the marks of Tickets that are done by a read of the statuses at a start, and the lines that say so. */
function withoutClosed(left: LeftOver, tickets: WorkflowModel['tickets']): { left: LeftOver; lines: { fields: JournalEventFields; epic: string }[] } {
  const closed = closedMarks(marksLeft(left), tickets)
  if (closed.length === 0) return { left, lines: [] }
  const marks = (left.marks ?? []).filter((mark) => !closed.some((each) => each.ticket === Number(mark.ticket)))
  return { left: { ...left, marks }, lines: closed.flatMap((mark) => closedLines(mark, tickets).map((fields) => ({ fields, epic: left.epic }))) }
}

/**
 * `left` with Ticket `num` of `epic` in it, which a person gave back by Checked, include: the next run has it by `claim`, or by the
 * first claim it reads when that is not known (claims.ts).
 */
function leftWith(left: readonly LeftOver[], epic: string, num: number, claim: string | undefined): LeftOver[] {
  const ticket = ticketNumber(num)
  const there = left.find((each) => each.epic === epic) ?? { epic, resumable: [] }
  const claims = [...(there.claims ?? []).filter((each) => each.ticket !== ticket), ...(claim === undefined ? [] : [{ ticket, claim }])]
  return [...left.filter((each) => each.epic !== epic), { ...there, resumable: [...new Set([...there.resumable, ticket])].sort((a, b) => Number(a) - Number(b)), claims }]
}

/** The claim that one read of a Ticket's status shows (statusIn); undefined without one, and when its worktree branch could not be read. */
const claimIn = (status: { read: TicketStatusRead; unread: boolean } | null): string | undefined =>
  status === null || status.unread || status.read.state !== 'claimed' ? undefined : statusKey(status.read)

/**
 * The run begins the Epic it is on: it takes along what the runs before left there (`left`), those of its Tickets that are still
 * theirs (claims.ts), and reads the statuses for the first time: a status from before the run is not a change of it. Answers the
 * lines of the claims it reads first (firstClaims).
 */
function takeAlong(run: Run, left: LeftOver | undefined, tickets: WorkflowModel['tickets']): JournalEventFields[] {
  run.resume = (left?.resumable ?? []).map(Number)
  run.given = run.resume
  // Another claim than the one the runs before knew is somebody's.
  for (const { ticket, claim } of left?.claims ?? []) run.claims.know(Number(ticket), claim)
  statusChanges(run, tickets)
  const marked = run.marks.filter((mark) => mark.epic === run.epic).map((mark) => mark.ticket)
  const lines = firstClaims(run, claimUnknown([...run.resume, ...marked], left?.claims))
  checkIn(run, left?.unheld ?? [])
  return lines
}

/** Ticket `num` is not held any more (Run.held): a Wave took it, or it is somebody's, closed or open again. */
function unhold(run: Run, num: number): void {
  if (run.held.delete(num)) setIncluded(run, (run.cycle.included ?? []).filter((each) => each !== num))
}

/** The Tickets the next Wave of the cycle takes along (CycleState.included). */
function setIncluded(run: Run, nums: number[]): void {
  const cycle = { ...run.cycle }
  if (nums.length === 0) delete cycle.included
  else cycle.included = nums
  run.cycle = cycle
}

/** The state of Ticket `num` at the last read of the statuses; null when none was read. */
const stateOf = (run: Run, num: number): TicketStatusState | null => (JSON.parse(run.statuses.get(num) ?? '[null]') as [TicketStatusState | null])[0]

/** Those of `nums` in work at the last read of the statuses: claimed, or with a worktree branch that could not be read and may hold a claim (Run.unread). */
const claimedOf = (run: Run, nums: readonly number[]): number[] => nums.filter((num) => stateOf(run, num) === 'claimed' || run.unread.has(num))

/** Those of `nums` that are the run's still, by the one rule of shared/autopilot/claims.ts: none that is closed by now, or claimed by somebody else. */
const oursOf = (run: Run, nums: readonly number[]): number[] => nums.filter((num) => run.claims.ours(num))

/**
 * Those of `nums`, on which nobody works, that a stop leaves to the next run: the run's own (oursOf), without one opened again, which any run takes.
 * One that looks open for its worktree branch cannot be read (Run.unread) may hold a claim there, and is among them.
 */
const stillLeft = (run: Run, nums: readonly number[]): readonly number[] => oursOf(run, nums).filter((num) => stateOf(run, num) !== 'open' || run.unread.has(num))

/**
 * Of the Tickets the run's Waves took, how many are `done` and how many `blocked` by the last read of
 * their statuses (Run.statuses): the count of the toast when the run stops (AutopilotState.ended,
 * worfy-flight-recorder ticket 20).
 */
function waveTicketCounts(run: Run): { done: number; blocked: number } {
  // The Epics of the queue the run has left are counted as they were left (Autopilot.beginEpic).
  const counts = { ...run.earlierCounts }
  for (const num of run.waveTickets) {
    const key = run.statuses.get(num)
    if (key === undefined) continue
    const [state] = JSON.parse(key) as [TicketStatusState | null]
    if (state === 'done') counts.done += 1
    else if (state === 'blocked') counts.blocked += 1
  }
  return counts
}

/**
 * The Tickets the last Wave left claimed whose continuation is asked and has not gone: it waits for the Start window or
 * the budget, or main is red (worfy-polish ticket 484). Their turn is over, so nobody works on them (worfy-polish ticket 444). None for a continuation after
 * `no-progress`: those are open, and any run takes them.
 */
function waitingContinuation(run: Run): readonly number[] {
  const asked = run.cycle.asked
  return asked?.kind === 'continue' && asked.continuation.cause === 'wave-unfinished' ? (run.continuation?.tickets ?? []) : []
}

/**
 * The Tickets nobody works on that a Run which ends with `reason` leaves, so that the next Run takes them, also after a
 * graceful Stop: those of the cut-off Wave of a continued Run that has sent no Wave since the restart (worfy-polish
 * ticket 323), those whose continuation has not gone (waitingContinuation), and those of a Wave a stop finds still in the
 * Session's queue (Run.queued, leavesQueuedWave; worfy-polish tickets 503, 535). Its run-stopped names them, and
 * checkpoint.ts gives them back by the same rule (leavesCutOffWave). None for a Run cut off before its first Wave: what
 * it was given stays resumable as in a run no restart overtook (resumableOf, ticket 333). Never one that is done by now, or
 * that somebody has claimed anew (stillLeft, worfy-polish tickets 509, 511).
 */
function cutOffWave(run: Run, reason: AutopilotStopReason | null): readonly number[] {
  if (reason === null || !leavesCutOffWave(reason)) return []
  return stillLeft(run, nobodysTickets(run) ?? (leavesQueuedWave(reason) ? run.queued : []))
}

/** Those of the cut-off Wave of a continued Run that has sent no Wave since, or those whose continuation has not gone; null when the run has neither. */
function nobodysTickets(run: Run): readonly number[] | null {
  if (run.firstWave > 0 && run.cycle.wave === run.firstWave) return run.given
  const waiting = waitingContinuation(run)
  return waiting.length === 0 ? null : waiting
}

/** `tickets` of the run's `run-stopped`: those its stop names, else those of the cut-off Wave (cutOffWave); absent without any. */
function stoppedTickets(run: Run, reason: AutopilotStopReason, named: readonly number[] | undefined): { tickets?: string[] } {
  const left = cutOffWave(run, reason)
  const tickets = named ?? (left.length === 0 ? undefined : left)
  return tickets === undefined ? {} : { tickets: tickets.map(ticketNumber) }
}

/** The held Tickets (Run.held) that are the run's now: without one that is blocked, which is held still once its claim is back. */
const heldNow = (run: Run): number[] => oursOf(run, [...run.held])

/** `held` of a wave-started, of the run-stopping and of the run-stopped: the Tickets no Wave took for a live background task (Run.held), a blocked one too, as checkpoint.ts reads them; absent without any. */
const heldField = (run: Run): { held?: string[] } => (run.held.size === 0 ? {} : { held: [...run.held].map(ticketNumber) })

/**
 * What a stopped run leaves resumable (AutopilotState.resumable): after a Force stop or a Session in
 * error the Tickets of the Wave it interrupted, in a run over named Tickets those of the last Force stop it did not take,
 * those still held for a background task (Run.held), and in a run that sent no Wave the Tickets it was given; in number order.
 */
function resumableOf(run: Run): number[] {
  // A run that sent no Wave took none of the Tickets it was given: they stay resumable, whatever
  // ended it (a Stop during the wait for the Start window, worfy-resource-planner ticket 05). A continued Run counts
  // its Waves on from the cut-off one's (worfy-continuity ticket 06), when there was one, and leaves what its run-stopped names.
  const given = run.cycle.wave === 0 ? run.given : cutOffWave(run, run.cycle.reason)
  // A Ticket given back by Checked, include that no Wave carried is resumable; a marked one never (worfy-continuity ticket 07).
  const marked = new Set(run.marks.filter((mark) => mark.epic === run.epic).map((mark) => mark.ticket))
  const left = new Set([...given, ...run.interrupted, ...run.carried, ...(run.cycle.included ?? []), ...run.held, ...run.givenBack])
  return oursOf(run, [...left]).filter((num) => !marked.has(num)).sort((a, b) => a - b)
}

/** `actual` of the run's `run-stopped`: what its finished Waves took of the week; none without one. */
const actualField = (run: Run): Pick<Extract<JournalEvent, { kind: 'run-stopped' }>, 'actual'> => (run.actual.waves === 0 ? {} : { actual: { ...run.actual, share: millionths(run.actual.share) } })

/** A mark of Unknown side effects (worfy-continuity ticket 07): AutopilotState.unknownSideEffects. */
type SideEffectsMark = NonNullable<AutopilotState['unknownSideEffects']>[number]

/** The marks still open in a checkpoint, as the state names them. */
const marksOf = (checkpoint: RunCheckpoint): SideEffectsMark[] =>
  checkpoint.unknownSideEffects.map((mark) => ({ epic: mark.epic, ticket: Number(mark.ticket), actions: [...mark.actions] }))

/** The state's field of the marks: absent without one. */
const marksField = (marks: readonly SideEffectsMark[]): Pick<AutopilotState, 'unknownSideEffects'> =>
  marks.length === 0 ? {} : { unknownSideEffects: marks.map((mark) => ({ ...mark, actions: [...mark.actions] })) }

/**
 * The Waves left in every Epic of the run's queue (worfy-autopilot-queue ticket 14), for the forecast at its start:
 * each Epic's remainingWaves one after another. Named Tickets come only with a queue of one Epic.
 */
function queueWaves(run: Run, tickets: WorkflowModel['tickets']): RemainingWaves {
  const parts = run.queue.map((epic) => remainingWaves(tickets, epic, run.cycle.named))
  return { waves: parts.flatMap((part) => part.waves), uncounted: parts.flatMap((part) => part.uncounted) }
}

/** A Run a restart of the app cut off (worfy-continuity ticket 06): its checkpoint and its journal's events. */
interface CutOffRun {
  checkpoint: RunCheckpoint
  events: readonly JournalEvent[]
  /** Why its continuation did not go (a refusal of the checks, a journal that cannot be opened), in words; null otherwise. */
  message: string | null
  /** The pause of its Project held it (worfy-polish ticket 183): the lift of the pause continues it. */
  paused?: boolean
  /** A Discard of it is under way: no Resume and no second Discard until it ends. */
  discarding?: boolean
  /**
   * The hour rule lets it go on without a person: `may` once its journal is read, `goes` once the start of the app has
   * taken it up (AutopilotState.cutOff.goesOn). Absent: a person decides, or decided.
   */
  byItself?: 'may' | 'goes'
}

/** Why a Discard is refused while the cut-off Run goes through the checks of its continuation. */
const beingResumed = (epic: string): string => `The Run of Epic ${epic} is being resumed: it cannot be discarded now`

/** Why a Resume, or another Discard, is refused while the cut-off Run is being discarded. */
const beingDiscarded = (epic: string): string => `The Run of Epic ${epic} is being discarded already`

/** Why a start is refused while a Run a restart cut off waits for Resume or Discard (worfy-continuity ticket 06). */
export const cutOffWaits = (epic: string): string => `A Run of Epic ${epic} cut off by the restart of worfy waits: Resume or Discard it first`

/** What a continued Run says of the Epics `epics` a person added before the restart that it cannot take, with why (`reasons`). */
const leftOutText = (epics: readonly string[], reasons: readonly string[]): string =>
  `Epic ${epics.join(', ')}, added to the queue before the restart, was left out: ${reasons.join('; ')}`

/** Whether a Wave of the run is in work: its turn, its background tasks, or the settling after them. */
const inWave = (cycle: CycleState): boolean => cycle.phase === 'turn' || cycle.phase === 'tasks' || cycle.phase === 'settling'

/** Whether the run has stopped, or the quit has suspended it: asked after an await, for which TypeScript keeps an older phase. */
const endedMeanwhile = (run: Run): boolean => run.cycle.phase === 'stopped' || run.cycle.suspended === true

/** The words of the wait a continued Run goes on with (Autopilot.waitRestored). */
function restoredWaitText(until: number): string {
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(until)
  return `The wait the restart cut off goes on: Autopilot continues at ${time}`
}

/**
 * The first read of the statuses of a continued Run (worfy-continuity ticket 06): the last `ticket-status` of each
 * Ticket in its journal stands as the last read, the other Tickets are read as they are now (as at a start), and the
 * lines for what changed since the journal's — while the app was away — are answered, to be written. The mark of a closed
 * Ticket goes with such a line alone: one whose status the journal does not have is left to closeMarks, which writes it.
 */
function continuedStatuses(run: Run, events: readonly JournalEvent[], tickets: WorkflowModel['tickets']): JournalEventFields[] {
  const { marks } = run
  statusChanges(run, tickets)
  run.marks = marks
  for (const event of events) {
    if (event.kind !== 'ticket-status' || event.epic !== run.epic) continue
    run.statuses.set(Number(event.ticket), statusKey(event))
  }
  return statusChanges(run, tickets)
}

/** One run of one Project. */
class Run {
  cycle: CycleState
  session: RunSession | null = null
  journal: RunJournalLike | null = null
  awake: { start(): void; stop(): void } | null = null
  /** keep-awake released for a far Limits wait (holdAwake, worfy-retry ticket 05). */
  asleep = false
  /** The run's wait for the Limits; null when the app gave no Limits (AutopilotDeps.limits). */
  limits: LimitsWait | null = null
  /**
   * The wait the run was in when the app's quit suspended it (Autopilot.suspendAll, worfy-continuity ticket 04),
   * for its `run-suspended`: read before the wait's timer was cancelled. Null: none, or not suspended.
   */
  suspendedWait: { kind: RunWaitKind; until: string | null } | null = null
  /** Set with the last line of the quit (`run-suspended`, or `run-stopped` of a Stop): no line of the run follows it in this app (Autopilot.write). */
  sealed = false
  /** The one `run-stopped` of the run, from the moment it is on its way to the journal (Autopilot.write); null before. */
  stopLine: Promise<void> | null = null
  /** A refused continuation on its way back to `cutOff` (Autopilot.cutOffAgain); null otherwise. */
  refused: Promise<void> | null = null
  /** Its cycle when that refusal began: what a Stop, a Force stop or a Cancel during it ends the run from (endAsked); null otherwise. */
  beforeRefusal: CycleState | null = null
  /** Set once `run-stopped`, `run-suspended` or `continue-refused` could not be written twice: the state's message says so (stopUnwrittenText). */
  stopUnwritten = false
  /** The run's retries after a temporary API error; null when the app gave no Auto-continue (AutopilotDeps.retry). */
  retry: TurnRetry | null = null
  /** The id of the retry wait last begun (TurnRetry.wait): Retry now sends its continuation (worfy-retry ticket 07). */
  retryId = 0
  /** The Vendor of the run's Orchestrator, as run-started names it (worfy-multi-vendor ticket 37); Claude without one. */
  vendor: string = STORED_LIMITS_VENDOR
  /** The policy's side of the run (worfy-auto-approve ticket 04); null without Auto-approval, or when it could not open. */
  approval: RunApproval | null = null
  /** The policy's decisions so far (`auto_approval` events): the line in the Orchestrator's chat at the end (worfy-auto-approve ticket 08). */
  readonly decisions: Judged[] = []
  /**
   * A failed Checked, include: its words stand over `message` (shownMessage) until that Ticket is included or the run has something else to
   * say (worfy-polish ticket 517). What it stands over, the words of a wait say, goes on by itself below it.
   */
  refusal: IncludeRefusal | null = null
  private said: string | null = null
  get message(): string | null {
    return this.said
  }
  set message(text: string | null) {
    this.said = text
    if (text !== null) this.refusal = null
  }
  /**
   * The guard files of the Sessions the run has followed (RunSession.guardLog, worfy-harness-guarantees ticket 10), by
   * path, with the id of the Session each belongs to: read at the end of a turn, a change of the background tasks and
   * the run's end, one read after another (guardRead). `guardSince`: refusals before the run took its Session are not its own.
   */
  readonly guardTails = new Map<string, { tail: GuardLogTail; session: string }>()
  guardSince = 0
  guardRead: Promise<void> = Promise.resolve()
  private chain: Promise<void> = Promise.resolve()
  readonly cleanups: (() => Promise<void> | void)[] = []
  /**
   * Drops the run's own observer of its Session's events (also one of `cleanups`): a stop that lingers drops it before
   * the linger observer comes, so no event reaches both (worfy-auto-approve ticket 08).
   */
  unobserveSession: () => void = () => undefined
  /** The wait for the Tickets still in work after the turn (phase `settling`). */
  settleTimer: AwakeLimit | null = null
  /** The wait for background tasks (phase `tasks`): their limit, or the grace time after the last one. */
  tasksTimer: AwakeLimit | null = null
  /** The limit of a quiet turn (phase `turn`, worfy-stuck-agents ticket 09): set while the Session's turn is quiet. */
  hungTimer: unknown = null
  /** Marks the run alive every ALIVE_EVERY_MS from its first line on (Autopilot.markAlive). */
  aliveTimer: ReturnType<typeof setInterval> | null = null
  /** The output files of the Session's tasks, by task id, as the tool results that started them name them (task-output.ts). */
  readonly taskOutputs = new Map<string, string>()
  /** Turns of the Orchestrator's Session the run has seen start: one per `prompt` event. */
  turns = 0
  /**
   * The Wave was judged after the wait for its tasks' last turn ran out (`tasks-timeout`), not by a
   * turn's end: that turn may still come in the Session, so the next Wave keeps it (ticket 52).
   */
  turnMayCome = false
  /** True while "Run wave" is on its way to the Session (autopilotWave has not answered yet). */
  sending = false
  /** The prompts of the turns that started while "Run wave" was on its way, by turn number. */
  readonly promptsWhileSending = new Map<number, string>()
  /** The current Wave's prompt as the Session reports it; null before the first Wave. */
  wavePrompt: string | null = null
  /** The turn the current Wave's prompt started; null while the Wave waits in the Session's queue. */
  waveTurn: number | null = null
  /**
   * While the current Wave waits in the Session's queue: the claimed Tickets it takes along, of a continuation or left by
   * the run before. Nobody works on them before its turn; empty from that on.
   */
  queued: readonly number[] = []
  /** The run's own messages in the Session's queue at its last `queue` event (Autopilot.queueChanged). */
  waiting: readonly { id: string; text: string }[] = []
  /** What the current Wave's "Run wave" sent: its text and the skipped Tickets go to `wave-started`. */
  sent: AutopilotWaveResult | null = null
  /** The Limits right before that "Run wave" went: `limits` of its `wave-started`. */
  sentLimits: JournalLimits | undefined = undefined
  /** The Orchestrator's last answer in the turns of the current Wave, clipped; null before any. */
  lastText: string | null = null
  /** The Tickets of an interrupted Wave the next "Run wave" takes along; emptied once it is sent. */
  resume: readonly number[] = []
  /**
   * The continuation of stuck Tickets the cycle asked (worfy-stuck-agents ticket 05): from `continue-tickets`
   * until the Wave that carries it is sent, then while that Wave runs (the status line says `continuing 05 (1
   * of 2)`); null once a Wave without one is sent. `attempt`: of the Ticket nearest the ceiling `of`.
   */
  continuation: { tickets: number[]; attempt: number; of: number; cause: ContinuationCause } | null = null
  /** The Tickets the run was given at its start to take along (`resume` before any Wave): resumable again if no Wave goes. */
  given: readonly number[] = []
  /** Whose each Ticket of the Epic is: fed with each read of the statuses, the Waves and the ends of their work (worfy-polish ticket 511). */
  claims = new Claims()
  /** The lines of the claims the start read of Tickets the run before left, by no journal known: this run's begins with them (firstClaims, readLeft). */
  firstClaims: { fields: JournalEventFields; epic: string }[] = []
  /** What the runs before left on the other Epics, by the start's read (readLeft): the next run of each takes it (worfy-polish ticket 535). */
  left: LeftOver[] = []
  /** The marks a person gave back while this run started, before it had read them (Autopilot.includeInNext): `epic/number`. */
  readonly checkedAtStart = new Set<string>()
  /** The Tickets as last read, by statusChanges or for a decision of the cycle, which writes no statuses (Autopilot.readAndFeed). */
  read: WorkflowModel['tickets'] = []
  /**
   * The claimed Tickets of `resume` no Wave takes along while a background task of the Session is alive: the task may work on
   * one of them, whether it lived when the run took the Session over (worfy-polish ticket 503) or a person started it while
   * the run waited (worfy-polish ticket 508). So is an open one in work by its unread branch (`unread`). Once none is, the
   * next Wave of this run takes them (weighHeld), else the next run: each wave-started, the run-stopping and the run-stopped
   * name them (`held`). One that is somebody's by then, closed or open again leaves (unhold).
   */
  held = new Set<number>()
  /**
   * The Tickets a person gave back by Checked, include, in this run, before the restart it went on after or before this run:
   * no background task holds them (holdForTasks). Until a Wave takes them, or they are the run's no more (claims).
   */
  checkedIn = new Set<number>()
  /** The open Tickets whose worktree branch the last read could not read: it may hold a claim (inWork, shared/workflow/waves.ts). */
  unread = new Set<number>()
  /** Set at the click on Stop (Autopilot.stop, through requestStop), before its step runs: no new Wave goes from then on. */
  stopRequested = false
  /** Set at the click on Force stop (Autopilot.forceStop), before its step runs: a quit meanwhile ends the run with it (endAsked). */
  forceRequested = false
  /**
   * Set at the click on Cancel of a wait (Autopilot.cancelContinue), before its step runs: the reason the run then stops
   * with. A quit meanwhile ends the run with it (endAsked). Null when nothing was cancelled.
   */
  cancelRequested: 'limits-timeout' | 'turn-error' | null = null
  /** Its `run-stopping` is in the journal, or on its way there: one per Stop (Autopilot.noteStopping). */
  stoppingNoted = false
  /** Settles when `stopRequested` is set. */
  readonly stopAsked: Promise<void>
  private stopAskedDone!: () => void
  /** Whether STOP_TEXT has gone to the Orchestrator: once per run. */
  stopSent = false
  /** After a Force stop or a Session in error: the Tickets of the Wave it interrupted (AutopilotState.resumable). */
  interrupted: number[] = []
  /** The marks of Unknown side effects still open (worfy-continuity ticket 07): AutopilotState.unknownSideEffects. */
  marks: SideEffectsMark[] = []
  /** The Tickets given back by Checked, include once the run had stopped: resumable for the next Run. */
  givenBack: number[] = []
  /** The status of each Ticket of the Epic at the last read of the watch (statusChanges); the start's read is the first. */
  statuses = new Map<number, string>()
  /**
   * A run over named Tickets: the Tickets of the last Force stop's Wave that are not on its list. It
   * does not take them, so they stay resumable after it, for a later run of the whole Epic (ADR-0091).
   */
  carried: number[] = []
  /**
   * The gate queue's turn before the run stops for want of a Wave (worfy-windows ticket 17): the stop
   * it was sent instead of, while its turn goes on; null otherwise. Once per run: whatever ends the
   * turn ends the run (endGateQueue).
   */
  gateQueue: { reason: AutopilotStopReason; tickets: number[] | undefined; lastText: string | null } | null = null
  /** The key of the Project's origin (origin.ts); null without one: Linked machines are not told about the run. */
  origin: string | null = null
  /** The Linked machines the start could not ask (AutopilotState.unasked). */
  unasked: string[] = []
  /** The `commits` of the last `harness-behind` line of the run; null before any, or once not behind. */
  harnessCommits: number | null = null
  /** Every Ticket of the run's Waves so far: the PRs of their branches are read for the narrow round. */
  readonly waveTickets = new Set<number>()
  /** The `<ticket>:<outcome>` pairs journaled as `narrow-round`: each once per run. */
  readonly narrowJournaled = new Set<string>()
  /** The next read of the PRs; null before the first Wave and once the run stops. */
  prsTimer: unknown = null
  /**
   * When the run started (ms), the click: narrow-round comments made before it are not this run's. A continued Run
   * keeps the time of its run-started (worfy-continuity ticket 06).
   */
  startedAt = Date.now()
  /** The count of Waves the run began its Epic with: 0, or the cut-off Wave's in the Epic a continued Run went on in (worfy-continuity ticket 06). */
  firstWave = 0
  /**
   * A Run a restart cut off that goes on in its journal (worfy-continuity ticket 06): what it goes on after, the
   * events of its journal before the continuation (its ticket-status lines are the last read of the statuses), and
   * the wait it was in, which goes on to its until; null for a run the click started.
   */
  continuedFrom: { after: ContinuedAfter; events: readonly JournalEvent[]; cut: CutOffRun } | null = null
  /** The wait of a continued Run still to set up when it takes its Orchestrator (Autopilot.go); null otherwise. */
  restoredWait: RunCheckpoint['waiting'] = null
  /**
   * The wait for the Orchestrator before the run takes it (worfy-autopilot-queue ticket 07): what keeps
   * it busy as last journaled, since when (ms), the unsubscribe of the Sessions' events, and the grace
   * timer after its last background task; null once the run has taken the Orchestrator, or never waited.
   */
  wait: { busy: OrchestratorBusy; since: number; unobserve: () => void; grace: AwakeLimit | null } | null = null
  /** The start went with "Start anyway": the checks made again when the Orchestrator is free go past a run elsewhere too. */
  override = false
  /** Told the refusal of the checks made again once the Orchestrator was free (AutopilotStartOptions.onLateRefusal). */
  onLateRefusal: ((message: string) => void) | null = null
  /** The Orchestrator went unattended for the run: its end gives it back. False while the run waits for it, and after a run that never took it. */
  taken = false
  /** When the run stopped (ms), for AutopilotState.ended; null while it goes on. */
  stoppedAt: number | null = null
  /**
   * The background tasks that still run in the Session a stopped run gave back to a person as it runs (worfy-autopilot-queue
   * ticket 08): the status line names them until they end. 0 otherwise.
   */
  returnedTasks = 0
  /**
   * The wait before the next Wave, of the budget (worfy-throughput ticket 41) or of the Start window
   * (worfy-resource-planner ticket 05), one at a time: its id, when the step that sends the Wave runs
   * again, why (`reason`: the window's), the reason in words and the cancel of its timer; null
   * otherwise.
   */
  boundary: { id: number; until: number; cause: BoundaryCause; reason?: WindowWaitReason; text: string; cancel: () => void; restored?: true; before?: string } | null = null
  /** The id of the last wait before a Wave: a timer of an earlier one sends no Wave. */
  boundaryIds = 0
  /** The Run mode (worfy-resource-planner ticket 05): set at the start, the same for every Wave. */
  mode: RunMode = 'fastest'
  /** The words of `message` while a Wave goes without the check of its duration; null otherwise. */
  durationNote: string | null = null
  /** The `wave-started` of the Wave in work as the run wrote it, its `at` by the run's clock; null otherwise. */
  waveStart: WaveLine | null = null
  /**
   * What the run's finished Waves took of the week (worfy-resource-planner ticket 07): the sum of
   * their growths that count by the rule of the samples, the Waves finished, and how many counted;
   * `run-stopped.actual` once `waves` is above 0.
   */
  readonly actual = { share: 0, waves: 0, counted: 0 }
  /** Set once a Force stop or the app's quit has come: the end does not wait for gh any more. */
  rushed = false
  /** Settles when `rushed` is set. */
  readonly rushing: Promise<void>
  private rushDone!: () => void
  /** Settles once the run has stopped and cleaned up. */
  readonly ended: Promise<void>
  finish!: () => void

  /** The Epic the run is on: the queue's at `index` (worfy-autopilot-queue ticket 14). */
  epic: string
  /** The Epics of the run, in order; edited between Waves (Autopilot.editQueue): added at the end, removed if not started. */
  queue: string[]
  /** Where in `queue` the run is: the Epic it is on. */
  index = 0
  /** How each Epic of the queue the run has left ended (epic-finished); an Epic removed leaves the queue instead. */
  readonly outcomes = new Map<string, Exclude<EpicFinish, 'removed'>>()
  /** The journal's last `queue-edited` still names an edit (Autopilot.journalEdits, applyEdits). */
  editsJournaled = false
  /** Edits of the queue made during a Wave, applied at its end (applyEdits). */
  edits: { add: string[]; remove: string[] } = { add: [], remove: [] }
  /** Waves sent over the whole run, all its Epics: every Wave after the first goes to a new SDK session. */
  wavesSent = 0
  /** Of the Tickets of the Waves of the Epics the run has left, how many were done and blocked when it left them. */
  earlierCounts = { done: 0, blocked: 0 }

  constructor(
    readonly projectId: string,
    epic: string,
    readonly root: string,
    /** The Tickets of a run over named Tickets; absent for the whole Epic. */
    named?: readonly number[],
    /** Who started the run (worfy-flight-recorder ticket 21); the journal gets it with ticket 11. */
    readonly by: AutopilotStartedBy = 'button',
    /** The queue of Epics, `epic` first (startQueue); the Epic alone when absent. */
    queue: readonly string[] = [epic],
  ) {
    this.epic = epic
    this.queue = [...queue]
    this.cycle = initialCycle(epic, named)
    this.rushing = new Promise((done) => {
      this.rushDone = done
    })
    this.stopAsked = new Promise((done) => {
      this.stopAskedDone = done
    })
    this.ended = new Promise((done) => {
      this.finish = done
    })
  }

  /** Set once the run has stopped and cleaned up: its end is journaled, keep-awake released. */
  done = false

  /**
   * A run is running until it is done, also while it ends: the cycle has stopped, but its last
   * line and the release of keep-awake and of the Orchestrator are still on their way.
   */
  get running(): boolean {
    return !this.done
  }

  /** Stop was clicked: no new Wave goes, and a usage ask before "Run wave" is not waited for. */
  requestStop(): void {
    this.stopRequested = true
    this.stopAskedDone()
  }

  /** A Force stop or the app's quit has come: an end waiting for gh goes on without it. */
  rush(): void {
    this.rushed = true
    this.rushDone()
  }

  /** Whether the turn `turn` can end the current Wave: the Wave's own turn, or a later one. */
  endsWave(turn: number): boolean {
    return this.waveTurn !== null && turn >= this.waveTurn
  }

  /** Runs tasks one after another, in the order they were queued; a failing task does not stop the next. */
  enqueue(task: () => Promise<void> | void): Promise<void> {
    const next = this.chain.then(task).catch((error: unknown) => console.error(`[autopilot] ${this.projectId}: a step failed`, error))
    this.chain = next
    return next
  }
}

/** The Autopilot runs of the app, one per Project at most. */
export class Autopilot {
  private readonly runs = new Map<string, Run>()
  /**
   * Projects whose run is between the click and its first state, with the Epic and, once read, the origin key; and the run
   * a start has made, which `runs` holds only once the Orchestrator is its own.
   */
  private readonly starting = new Map<string, { epic: string; origin: string | null; run?: Run }>()
  /** Set by stopAll(): a start still asking the Linked machines does not go. */
  private quitting = false
  /** Windows shuts down: no line of a journal waits for a later turn of the event loop (recordQuit). */
  private atOnce = false
  /** Stopped runs whose Orchestrator still waits for its background tasks; each one's app-quit. */
  private readonly lingering = new Set<() => Promise<void>>()
  /** The same stopped runs by Project: ends one's wait without a journal line, when a new run takes its Orchestrator over. */
  private readonly takeOvers = new Map<string, () => void>()
  /** The last stopped state of each Project, also after its run is gone. */
  private readonly last = new Map<string, AutopilotState>()
  /** What is left on each Epic but that of the last stopped state (AutopilotState.left): of the last run, or read from the journals at the start of the app. */
  private readonly left = new Map<string, readonly LeftOver[]>()
  /** The failed Checked, include a last state shows: its Ticket, the message it is part of, and the message without it. */
  private readonly lastRefusal = new Map<string, Pick<IncludeRefusal, 'epic' | 'ticket'> & { shown: string | null; before: string | null }>()
  /** The last answer of deps.harnessDrift for each Project (AutopilotState.harnessBehind). */
  private readonly harness = new Map<string, HarnessBehind | null>()
  /** The Runs a restart of the app cut off that wait for Resume or Discard, by Project (worfy-continuity ticket 06). */
  private readonly cutOffs = new Map<string, CutOffRun>()
  /** The read of each Project's journals for a Run a restart cut off (look), once per launch of the app; `looked`: it has settled. */
  private readonly looks = new Map<string, Promise<void>>()
  private readonly looked = new Set<string>()
  /** The Projects continueCutOff was called for: it acts once per launch of the app. */
  private readonly tookUp = new Set<string>()
  /** The Projects the start of the app comes to (readCutOffs); null until it says so. A cut-off Run of any other waits for a person. */
  private atStart: ReadonlySet<string> | null = null
  /** The Projects continueCutOff is done with: whether a restart cut off a Run of them is known (claim). */
  private readonly known = new Set<string>()
  /** The wait for the Linked machines (followLink), and its one use at the start of the app; null without them. */
  private linkedMet: ((limitMs: number) => Promise<void>) | null = null
  private linkWait: Promise<void> | null = null
  private revision = 0

  /** The policy each Project's unattended Session is launched with: one per Project, it asks the Project's run of the moment. */
  private readonly launchApprovals = new Map<string, LaunchApproval>()
  /** The open policy of each Project's run, until the run lets its Session go (closeApproval). */
  private readonly activeApprovals = new Map<string, RunApproval>()
  /** The policies their runs have let go (closeApproval): none of them judges again. */
  private readonly letGo = new WeakSet<RunApproval>()

  constructor(private readonly deps: AutopilotDeps) {}

  /** The Project's run as it is now. */
  state(projectId: string): AutopilotState {
    const run = this.runs.get(projectId)
    if (run === undefined) {
      const cut = this.cutOffs.get(projectId)
      if (cut !== undefined) return this.cutOffState(projectId, cut)
      const last = this.last.get(projectId)
      return this.withLeft(last === undefined ? this.atRest(projectId, null) : { ...last, harnessBehind: this.harness.get(projectId) ?? null })
    }
    return this.snapshot(run)
  }

  /** The state of a Project without a run in this app: nothing goes on, and `own` says the rest. `checkpoint`: its last Run; null before any. */
  private atRest(projectId: string, checkpoint: RunCheckpoint | null, own: Partial<AutopilotState> = {}): AutopilotState {
    return {
      projectId,
      epic: checkpoint?.epic ?? null,
      status: 'stopped',
      wave: checkpoint?.wave ?? 0,
      backgroundTasks: 0,
      resumesAt: null,
      reason: null,
      message: null,
      resumable: [],
      stopping: false,
      ticketsInWork: 0,
      harnessBehind: this.harness.get(projectId) ?? null,
      ...(checkpoint === null ? {} : { run: checkpoint.run }),
      revision: this.revision,
      ...own,
    }
  }

  /** `state` of a stopped run with what is left on the Epics it is not of (AutopilotState.left); absent without any. */
  private withLeft(state: AutopilotState): AutopilotState {
    const out = { ...state }
    delete out.left
    const left = (this.left.get(state.projectId) ?? []).flatMap((each) => (each.epic === state.epic || each.resumable.length === 0 ? [] : [{ epic: each.epic, tickets: each.resumable.map(Number) }]))
    if (left.length > 0) out.left = left
    return out
  }

  /**
   * Asks again whether the Harness in the Project's main is newer than this build's; a changed
   * answer goes out as a new state. The answer is kept apart from any run, so it shows before the
   * first run and after the last one too.
   */
  async refreshHarness(projectId: string): Promise<void> {
    let root: string
    try {
      root = this.deps.projectRoot(projectId)
    } catch {
      return
    }
    if (await this.checkHarness(projectId, root)) this.publish(projectId)
  }

  /** deps.harnessDrift for the Project, kept; true when the answer differs from the one before. */
  private async checkHarness(projectId: string, root: string): Promise<boolean> {
    if (this.deps.harnessDrift === undefined) return false
    let behind: HarnessBehind | null
    try {
      behind = await this.deps.harnessDrift(projectId, root)
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not compare the Harness with main`, error)
      behind = null
    }
    const before = this.harness.get(projectId) ?? null
    this.harness.set(projectId, behind)
    return JSON.stringify(before) !== JSON.stringify(behind)
  }

  /**
   * The run's `harness-behind` line: written when the Harness is behind and the count differs from
   * the run's last such line — right after `run-started`, then before a `wave-started`.
   */
  private async journalHarness(run: Run): Promise<void> {
    await this.checkHarness(run.projectId, run.root)
    const behind = this.harness.get(run.projectId) ?? null
    if (behind === null) {
      // Not behind any more (main was reset): a later lag is a change again.
      run.harnessCommits = null
      return
    }
    if (behind.commits === run.harnessCommits) return
    run.harnessCommits = behind.commits
    await this.write(run, { kind: 'harness-behind', harness: behind.harness, main: behind.main, commits: behind.commits })
  }

  /**
   * What the Project's runs left for the next run of each Epic (worfy-polish ticket 535). Read from the journals
   * (deps.pastRuns, leftOvers of checkpoint.ts: a cut-off run leaves none); from the last stopped state and what is left
   * beside it in memory without them, or when they cannot be read.
   */
  private async leftOver(projectId: string): Promise<LeftOver[]> {
    if (this.deps.pastRuns === undefined) return this.remembered(projectId)
    try {
      // Newest first as read; leftOvers wants them in the order they ran.
      return leftOvers([...(await this.deps.pastRuns(projectId))].reverse())
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read the journals for the resumable Tickets`, error)
      return this.remembered(projectId)
    }
  }

  /** What the memory of this launch says is left on each Epic: the last stopped state, and what is left on the others. */
  private remembered(projectId: string): LeftOver[] {
    const last = this.last.get(projectId)
    const marks = last?.unknownSideEffects ?? []
    const marksOn = (epic: string): Pick<LeftOver, 'marks'> => {
      const own = marks.filter((mark) => mark.epic === epic)
      return own.length === 0 ? {} : { marks: own.map((mark) => ({ ticket: ticketNumber(mark.ticket), actions: mark.actions })) }
    }
    const others = (this.left.get(projectId) ?? []).filter((each) => each.epic !== last?.epic)
    const epics = [...new Set([...others.map((each) => each.epic), ...marks.map((mark) => mark.epic)])].filter((epic) => epic !== last?.epic)
    return [
      ...(last === undefined || last.epic === null ? [] : [{ epic: last.epic, resumable: last.resumable.map(ticketNumber), ...marksOn(last.epic) }]),
      ...epics.map((epic) => {
        // The marks of the state are the ones a person has not checked yet.
        const left = { ...(others.find((each) => each.epic === epic) ?? { epic, resumable: [] }) }
        delete left.marks
        return { ...left, ...marksOn(epic) }
      }),
    ]
  }

  /** Whether a run of the Project goes on (or is starting). */
  running(projectId: string): boolean {
    return this.starting.has(projectId) || this.runs.get(projectId)?.running === true
  }

  /** The Epic of the Project's run that goes on or is starting; null when none does. */
  runningEpic(projectId: string): string | null {
    const starting = this.starting.get(projectId)
    if (starting !== undefined) return starting.epic
    const run = this.runs.get(projectId)
    return run?.running === true ? run.epic : null
  }

  /**
   * Starts a run of `epic`, or of its Tickets `options.tickets` only. Refused while the Project has a
   * run (one that waits for its Orchestrator included), on worfy's own repository in a development
   * build, when the workflow cannot be read, has no such Epic or no such Ticket in it (startRefusal),
   * and by a run of the same Epic and origin elsewhere. While the Orchestrator is busy the run is
   * accepted and waits for it (worfy-autopilot-queue ticket 07). Answers the run's first state:
   * running, or waiting for the Orchestrator.
   */
  async start(projectId: string, epic: string, options: AutopilotStartOptions = {}): Promise<AutopilotState> {
    // Before the start of the app has come to this Project a Run may be cut off that no one knows of yet (worfy-polish ticket 287).
    // A read that fails holds no start: continueCutOff tells of it.
    if (this.deps.reopenJournal !== undefined && !this.looked.has(projectId)) await this.look(projectId).catch(() => undefined)
    // Taken before the next await: two starts that arrive together do not both pass.
    const running = this.runningEpic(projectId)
    if (running !== null) throw new Error(alreadyRunning(running))
    // A Run a restart cut off goes on in its own journal, or ends with Discard, before a new one begins (I6).
    const cut = this.cutOffs.get(projectId)
    if (cut !== undefined) throw new Error(cutOffWaits(cut.checkpoint.epic))
    const queue = startQueue(epic, options.epics, options.tickets)
    const starting: { epic: string; origin: string | null; run?: Run } = { epic, origin: null }
    this.starting.set(projectId, starting)
    try {
      const { root, model } = await this.ownChecks(projectId, queue, options.tickets)
      // Counted among this Machine's runs before anyone is asked: a Linked machine starting the same
      // key meanwhile hears of this start (runKeys), as this one hears of its. Every Epic of the queue
      // is asked about at once (worfy-autopilot-queue ticket 14).
      starting.origin = await this.originOf(projectId, root)
      const check = starting.origin === null ? { elsewhere: null, unasked: [] } : await this.checkElsewhere(projectId, queue, starting.origin)
      if (check.elsewhere !== null && options.override !== true) throw check.elsewhere
      // Asked again on "Start anyway" too: once the other run has ended, the start is a plain one.
      const override = check.elsewhere !== null
      if (this.quitting) throw new Error(QUITTING_MESSAGE)

      const run = new Run(projectId, epic, root, options.tickets, options.by, queue)
      run.cycle = initialCycle(epic, options.tickets, { maxContinuations: this.ceiling() })
      run.mode = options.mode ?? this.defaultMode()
      run.origin = starting.origin
      run.unasked = check.unasked
      run.override = options.override === true
      run.onLateRefusal = options.onLateRefusal ?? null
      // Before the marks are read: a Checked, include from now on reaches this run too (includeInNext).
      starting.run = run
      // The Wave the last Force stop of this Epic interrupted goes along with the first Wave (worfy-week tickets 17, 18).
      // A run over named Tickets takes only those of its list, and keeps the rest resumable (ADR-0091).
      const read = (await this.leftOver(projectId)).map((left) => withoutClosed(left, model.tickets))
      const lefts = read.map((each) => each.left)
      if (this.quitting) throw new Error(QUITTING_MESSAGE)
      // The marks the Runs before left open stay, those of other Epics too, until Checked, include (worfy-continuity ticket 07).
      // One given back while they were read is not among them (includeInNext).
      run.marks = lefts.flatMap(marksLeft).filter((mark) => !run.checkedAtStart.has(`${mark.epic}/${mark.ticket}`))
      const others = lefts.filter((left) => left.epic !== epic).map((left) => readLeft(left, model.tickets))
      run.left = others.map((each) => each.left)
      for (const each of run.checkedAtStart) {
        const at = each.lastIndexOf('/')
        if (each.slice(0, at) !== epic) run.left = leftWith(run.left, each.slice(0, at), Number(each.slice(at + 1)), undefined)
      }
      run.firstClaims = [
        ...read.flatMap((each) => each.lines),
        ...takeAlong(run, lefts.find((left) => left.epic === epic), model.tickets).map((fields) => ({ fields, epic })),
        ...others.flatMap(({ left, lines }) => lines.map((fields) => ({ fields, epic: left.epic }))),
      ]
      const named = options.tickets
      if (named !== undefined) run.carried = run.resume.filter((num) => !named.includes(num))
      run.limits = this.limitsWaitOf(run)
      if (this.deps.retry !== undefined) run.retry = new TurnRetry(this.deps.retry, projectId)
      // Opened before the Orchestrator goes unattended: its Session starts with the run's TMPDIR and git environment.
      const autoApproval = await this.openApproval(run)
      const facts: RunFacts = { override, autoApproval }

      // The Orchestrator is busy: the run is accepted and waits for it (worfy-autopilot-queue ticket 07).
      const busy = this.deps.orchestrators.busy?.(projectId) ?? null
      if (busy !== null) {
        await this.waitForOrchestrator(run, busy, facts)
        return this.snapshot(run)
      }

      const deactivate = this.activateApproval(run)
      let view: OrchestratorView | null
      try {
        view = await this.deps.orchestrators.setUnattended(projectId, true, this.runLaunchApproval(projectId))
      } catch (error) {
        // A message of the person landed between the read above and the Orchestrator's answer: the run
        // waits for it, as when the read saw it.
        const late = this.deps.orchestrators.busy?.(projectId) ?? null
        if (late !== null && !this.quitting) {
          deactivate()
          await this.waitForOrchestrator(run, late, facts)
          return this.snapshot(run)
        }
        await this.closeApproval(run)
        throw error
      }
      run.taken = true
      try {
        if (!(await this.take(run, model, view, facts))) {
          // The Session failed or closed while the watch opened: the run has ended (or is ending).
          await run.ended
          return this.snapshot(run)
        }
      } catch (error) {
        // In the run's order: an end of its Session that came meanwhile is journaled first.
        await run.enqueue(() => this.startFailed(run, error))
        throw run.stopUnwritten ? new Error(stopUnwrittenText(messageOf(error)), { cause: error }) : error
      }
      this.runs.set(projectId, run)
      this.starting.delete(projectId)
      this.publish(projectId)
      void run.enqueue(() => this.go(run, model.tickets))
      return this.snapshot(run)
    } finally {
      this.starting.delete(projectId)
    }
  }

  /**
   * A start failed after the run took the Orchestrator (take): `run-stopped` with `start-refused` and why, since a
   * journal without it reads as cut off and the next start of the app would continue a run that never began
   * (checkpoint.ts); then all the run holds is let go. Nothing when its Session failed or closed meanwhile: that end
   * wrote its own `run-stopped` and let everything go. The start itself throws the error, so no stopped state is kept.
   * (A continued Run has begun long ago: it stays cut off instead, cutOffAgain.)
   */
  private async startFailed(run: Run, error: unknown): Promise<void> {
    if (run.cycle.phase === 'stopped') return
    // An event of its Session that still waits in the run's order writes no second end.
    run.cycle = step(run.cycle, { type: 'stop', reason: 'start-refused' }).state
    await this.write(run, { kind: 'run-stopped', reason: 'start-refused', message: clipLastText(messageOf(error)) })
    await this.release(run, true)
  }

  /** The policy the run's unattended Session is launched with; none without Auto-approval in the app. */
  private runLaunchApproval(projectId: string): LaunchApproval | undefined {
    return this.deps.approval === undefined ? undefined : this.launchApproval(projectId)
  }

  /**
   * The run has the Orchestrator (`view`, unattended now) and begins: its journal (run-started, unless
   * the run opened it while it waited), harness-behind and forecast, keep-awake, the Session's events
   * and the workflow's watch; a stopped run that still waited for this Session's tasks hands them
   * over. Throws what fails, with the Orchestrator already the run's. Answers false when the Session
   * failed or closed while the watch opened: the run has ended then, or ends in its order.
   */
  private async take(run: Run, model: WorkflowModel, view: OrchestratorView | null, facts: RunFacts | null): Promise<boolean> {
    if (view === null || view.sessionId === null) throw new Error('The Orchestrator has no Session')
    run.session = this.deps.registry.get(view.sessionId)
    run.guardSince = Date.now()
    followGuardLog(run)
    run.vendor = view.vendor ?? STORED_LIMITS_VENDOR
    if (run.journal === null && facts !== null) run.journal = await this.openJournal(run, facts, view.vendor, run.session.account ?? null)
    await this.journalHarness(run)
    // The forecast is the start's: a continued Run has its own in its journal (worfy-continuity ticket 06).
    if (run.continuedFrom === null) await this.journalForecast(run, model.tickets)
    // A Stop of a continued Run while those lines were written: its end lets go of what it held, so nothing more is taken.
    if (endedMeanwhile(run)) return false
    run.awake = this.deps.keepAwake()
    run.awake.start()
    this.subscribe(run)
    const unwatch = await this.deps.watchWorkflow(run.root, () => void run.enqueue(() => this.readAndFeed(run, 'ignore', (tickets) => ({ type: 'workflow', tickets }))))
    if (run.cycle.phase === 'stopped') {
      // The run released what it held without this watch, so it is closed here.
      await this.unwatch(run, unwatch)
      return false
    }
    run.cleanups.push(unwatch)
    // A stopped run of the Project may still have waited for this Session's tasks: they are
    // this run's now, which journals them and holds keep-awake (worfy-polish ticket 50). Only
    // here, past the last step that can fail: a start that fails leaves them to that run.
    this.takeOvers.get(run.projectId)?.()
    return true
  }

  /**
   * Opens the run's journal with its run-started line: the origin key, `override` when the start went
   * past a run of another Machine, the Linked machines it could not ask, who started it and its named
   * Tickets (worfy-flight-recorder ticket 11), the Run mode, the Vendor and the Auto-approval mode. Then the claims the
   * run has the Tickets of the run before by, where no journal knows them (Run.firstClaims).
   */
  private async openJournal(run: Run, facts: RunFacts, vendor: VendorId | undefined, account: SessionAccount | null): Promise<RunJournalLike> {
    const journal = await this.deps.journal({
      // The run's folder for temporary files is named by the run id: the journal takes the same one.
      ...(run.approval === null ? {} : { run: run.approval.run }),
      project: run.projectId,
      epic: run.epic,
      // A queue of more than one Epic names them all (worfy-autopilot-queue ticket 14); one Epic, as before.
      ...(run.queue.length > 1 ? { epics: [...run.queue] } : {}),
      ...(run.origin === null ? {} : { origin: run.origin }),
      ...(facts.override ? { override: true as const } : {}),
      ...(run.unasked.length > 0 ? { unasked: run.unasked } : {}),
      by: run.by,
      ...(run.cycle.named === undefined ? {} : { tickets: run.cycle.named.map(ticketNumber) }),
      mode: run.mode,
      // Whose agent runs the Waves, as the Orchestrator's view names it (worfy-multi-vendor ticket 37).
      ...(vendor === undefined ? {} : { vendor }),
      // And under which Vendor account (worfy-accounts ticket 06): the Orchestrator's Session's.
      ...(account === null ? {} : { account }),
      ...facts.autoApproval,
    })
    for (const { fields, epic } of run.firstClaims) await this.append(run, journal, fields, epic)
    return journal
  }

  /**
   * The run waits for its busy Orchestrator (worfy-autopilot-queue ticket 07): its journal opens with
   * run-started (the Vendor the Orchestrator runs on) and `orchestrator-busy`, it counts as the
   * Project's run, and every state, queue or task change of any Session reads the Orchestrator again
   * (recheck). Throws when the journal cannot open; nothing is held then.
   */
  private async waitForOrchestrator(run: Run, busy: OrchestratorBusy, facts: RunFacts): Promise<void> {
    try {
      // A continued Run (worfy-continuity ticket 06) has its journal open already.
      run.journal ??= await this.openJournal(run, facts, this.deps.orchestrators.runsOn?.(run.projectId), this.deps.orchestrators.runsUnder?.(run.projectId) ?? null)
    } catch (error) {
      await this.closeApproval(run)
      throw error
    }
    const unobserve = this.deps.registry.observe((_sessionId, event) => {
      if (event.type === 'state' || event.type === 'queue' || event.type === 'background_tasks') void run.enqueue(() => this.recheck(run))
    })
    run.wait = { busy, since: Date.now(), unobserve, grace: null }
    this.runs.set(run.projectId, run)
    this.starting.delete(run.projectId)
    await this.write(run, busyLine(busy))
    this.publish(run.projectId)
    // What changed between the read and the subscription.
    void run.enqueue(() => this.recheck(run))
  }

  /**
   * Reads the Orchestrator again for a run that waits: a change of what keeps it busy is a new
   * `orchestrator-busy` line; once nothing does, `orchestrator-free` and the run takes it (begin).
   * After the last background task the run waits the grace time for the turn its task-notification
   * starts (TASKS_GRACE_MS, as the run's own wait for its tasks): taking the Orchestrator then would
   * close that turn's process. No grace time when that turn has already run and ended before this
   * read (worfy-polish ticket 65).
   */
  private async recheck(run: Run): Promise<void> {
    const wait = run.wait
    if (wait === null || run.done || run.cycle.phase === 'stopped') return
    const busy = this.deps.orchestrators.busy?.(run.projectId) ?? null
    if (busy !== null) {
      wait.grace?.cancel()
      wait.grace = null
      if (sameBusy(busy, wait.busy)) return
      wait.busy = busy
      await this.write(run, busyLine(busy))
      this.publish(run.projectId)
      return
    }
    if (wait.grace !== null) return
    if (wait.busy.tasks.length > 0) {
      // The tasks are over; the state says so, the journal waits for what comes next.
      wait.busy = { turn: false, queued: 0, tasks: [] }
      // This read comes after the events that led to it, so the turn of the last task's task-notification may have
      // started and ended before it (worfy-polish ticket 65): the Orchestrator is free then, with no grace time to wait.
      if (this.deps.orchestrators.turnSinceLastTask?.(run.projectId) !== true) {
        const grace = this.awakeLimit(this.deps.tasksGraceMs ?? TASKS_GRACE_MS, () => {
          void run.enqueue(async () => {
            if (run.wait !== wait || wait.grace !== grace) return
            wait.grace = null
            await this.recheck(run)
          })
        })
        wait.grace = grace
        this.publish(run.projectId)
        return
      }
    }
    await this.write(run, { kind: 'orchestrator-free' })
    await this.begin(run, false)
  }

  /**
   * A run that waited takes the Orchestrator: when it is free (`now` false), or at Start now. The
   * checks of the start run again first (startChecks); a refusal ends the run with `start-refused`, or leaves a
   * continued one cut off (refuse).
   * Start now halts the Orchestrator's Session and starts it again unattended at once (takeNow): the
   * tasks that died with its process go to `tasks-killed` (`start-now`), then `orchestrator-free`.
   * When the Orchestrator was free but is busy again by the time it is asked (a person wrote
   * meanwhile), the run goes on waiting.
   */
  private async begin(run: Run, now: boolean): Promise<void> {
    const checked = await this.startChecks(run).then(
      (model) => ({ model }),
      (error: unknown) => ({ error }),
    )
    // The quit ends the run in its order (stopAll), behind this step.
    if (this.quitting) return
    // Cancel, or a Force stop, while the checks ran: the Orchestrator is left alone, whatever they say (worfy-polish ticket 535).
    if (run.stopRequested || run.forceRequested) {
      await this.feed(run, { type: 'stop', reason: 'start-cancelled' })
      return
    }
    if ('error' in checked) {
      await this.refuse(run, checked.error)
      return
    }
    const { model } = checked
    const approval = this.runLaunchApproval(run.projectId)
    let view: OrchestratorView | null
    if (now) {
      const cancelled = (): boolean => run.stopRequested || run.forceRequested || this.quitting
      let halts = false as boolean
      let taken: { view: OrchestratorView; killed: BackgroundTask[] } | null | undefined = null
      try {
        taken = await this.deps.orchestrators.takeNow?.(run.projectId, approval, this.deps.haltTurnMs, () => {
          // The Vendor was asked once more meanwhile (worfy-polish ticket 567).
          if (cancelled()) return false
          halts = true
          this.activateApproval(run)
          // A stopped run that still waited for this Session's tasks: its wait ends here, with no line of
          // its own, before the Session's process closes.
          this.takeOvers.get(run.projectId)?.()
          return true
        })
        if (taken === undefined) throw new Error('Start now is not available in this build')
      } catch (error) {
        // Refused after a Cancel, the Orchestrator untouched: cancelled. Once it was halted, the person is to know why.
        if (halts || !cancelled()) {
          await this.refuse(run, error)
          return
        }
      }
      if (!taken) {
        // The quit ends the run in its order (stopAll), behind this step.
        if (!this.quitting) await this.feed(run, { type: 'stop', reason: 'start-cancelled' })
        return
      }
      if (taken.killed.length > 0) await this.write(run, { kind: 'tasks-killed', reason: 'start-now', tasks: journalTasks(taken.killed) })
      view = taken.view
      await this.write(run, { kind: 'orchestrator-free' })
    } else {
      const deactivate = this.activateApproval(run)
      try {
        view = await this.deps.orchestrators.setUnattended(run.projectId, true, approval)
      } catch (error) {
        const busy = this.deps.orchestrators.busy?.(run.projectId) ?? null
        const wait = run.wait
        if (busy === null || wait === null) {
          await this.refuse(run, error)
          return
        }
        // Waiting again, the run's policy judges nothing until it takes the Orchestrator.
        deactivate()
        wait.busy = busy
        await this.write(run, busyLine(busy))
        this.publish(run.projectId)
        return
      }
    }
    run.taken = true
    this.leaveWait(run)
    // The statuses read now are the run's first: a change during the wait is not the run's. A continued Run's last
    // read is its journal's, so a change during the wait is its own (worfy-continuity ticket 06).
    if (run.continuedFrom === null) await this.closeMarks(run, model.tickets)
    const changes = statusChanges(run, model.tickets)
    if (run.continuedFrom !== null) for (const fields of changes) await this.write(run, fields)
    try {
      if (!(await this.take(run, model, view, null))) return
    } catch (error) {
      await this.refuse(run, error)
      return
    }
    this.publish(run.projectId)
    void run.enqueue(() => this.go(run, model.tickets))
  }

  /**
   * The checks of a start, made again when a run that waited takes its Orchestrator: those that need
   * no Orchestrator (ownChecks), then a run of the same Epic and origin elsewhere, past which only
   * "Start anyway" goes. Throws the refusal; answers a fresh read of the workflow.
   */
  private async startChecks(run: Run): Promise<WorkflowModel> {
    const { model } = await this.ownChecks(run.projectId, run.queue, run.cycle.named)
    if (run.origin === null) return model
    const check = await this.checkElsewhere(run.projectId, run.queue, run.origin)
    if (check.elsewhere !== null && !run.override) throw check.elsewhere
    return model
  }

  /**
   * A run that waited is refused when it takes its Orchestrator: `start-refused`, its words in the state, the journal
   * and to the start's listener. A continued Run is not ended by it: it is cut off again (cutOffAgain).
   */
  private async refuse(run: Run, error: unknown): Promise<void> {
    const message = messageOf(error)
    if (run.continuedFrom !== null) return this.cutOffAgain(run, run.continuedFrom.cut, message)
    run.message = message
    console.warn(`[autopilot] ${run.projectId}: the run that waited for the Orchestrator did not start: ${message}`)
    try {
      run.onLateRefusal?.(message)
    } catch (failed) {
      console.warn(`[autopilot] ${run.projectId}: could not tell the start's listener that it was refused`, failed)
    }
    await this.feed(run, { type: 'stop', reason: 'start-refused' })
  }

  /** The run no longer waits for its Orchestrator: the Sessions' events and the grace timer go. */
  private leaveWait(run: Run): void {
    const wait = run.wait
    if (wait === null) return
    run.wait = null
    wait.unobserve()
    wait.grace?.cancel()
  }

  /**
   * Start now (worfy-autopilot-queue ticket 07): a run that waits for its Orchestrator takes it at once
   * (begin). Answers the state once the run has taken it, or has stopped with `start-refused`; a run
   * that does not wait (any more) is left as it is.
   */
  async startNow(projectId: string): Promise<AutopilotState> {
    const run = this.runs.get(projectId)
    if (run === undefined) return this.state(projectId)
    await run.enqueue(async () => {
      if (run.wait === null || run.cycle.phase === 'stopped') return
      await this.begin(run, true)
    })
    return this.state(projectId)
  }

  /**
   * Changes the queue of the Project's run (worfy-autopilot-queue ticket 14): `add` an Epic of the Project at its
   * end, one not in it (or one whose removal still waits: it keeps its place); `remove` an Epic not started yet (or one whose adding still waits). Never reorders.
   * While the run waits between Waves — for its Orchestrator, for the budget or for the Start window — the change
   * applies at once; otherwise it waits for the end of the Wave (applyEdits). Throws the refusal: no run, a Stop
   * asked, the gate queue's turn under way, nothing named, the Epic in the queue already or not in it, the queue full, an Epic the Project has not,
   * the Epic running or finished, an Epic added to a run over named Tickets. Answers the state.
   */
  async editQueue(projectId: string, edit: AutopilotQueueEdit): Promise<AutopilotState> {
    const run = this.runs.get(projectId)
    if (run === undefined) throw new Error(NO_RUN_MESSAGE)
    let refusal: string | null = NO_RUN_MESSAGE
    await run.enqueue(async () => {
      refusal = await this.edit(run, edit)
    })
    if (refusal !== null) throw new Error(refusal)
    return this.state(projectId)
  }

  /** editQueue in the run's order: the refusal, or null once the change is made (or waits for the Wave's end). */
  private async edit(run: Run, edit: AutopilotQueueEdit): Promise<string | null> {
    if (run.cycle.phase === 'stopped') return NO_RUN_MESSAGE
    // After a Stop no Epic of the queue begins: a change would never be made.
    if (run.stopRequested) return STOPPING_MESSAGE
    // Nor after the gate queue's turn, which goes once no Wave is left to run (worfy-polish ticket 419).
    if (run.gateQueue !== null) return ENDING_MESSAGE
    const { add, remove } = edit
    if (add === undefined && remove === undefined) return NO_EDIT_MESSAGE
    // An Epic whose removal waits for the end of the Wave is still in the queue: it keeps its place (worfy-polish ticket 570).
    const kept = add !== undefined && run.edits.remove.includes(add)
    if (add !== undefined && !kept) {
      if (run.cycle.named !== undefined) return NAMED_QUEUE_MESSAGE
      if (run.queue.includes(add) || run.edits.add.includes(add)) return queueRefusals.queued(add)
      if (run.queue.length + run.edits.add.length >= MAX_QUEUE_EPICS) return queueRefusals.full()
      const model = await this.freshModel(run)
      if (typeof model === 'string') return model
      const unknown = startRefusal(model, add)
      if (unknown !== null) return unknown
    }
    // An Epic whose adding waits for the end of the Wave is taken back; any other must be in the queue, not started.
    const takenBack = remove !== undefined && run.edits.add.includes(remove)
    if (remove !== undefined && !takenBack) {
      const at = run.queue.indexOf(remove)
      if (at === -1) return queueRefusals.absent(remove)
      if (at === run.index) return queueRefusals.running(remove)
      if (at < run.index) return queueRefusals.finished(remove)
      // Asked again while the first one waits: nothing changes.
      if (add === undefined && run.edits.remove.includes(remove)) return null
    }
    if (takenBack) run.edits.add = run.edits.add.filter((epic) => epic !== remove)
    else if (remove !== undefined && !run.edits.remove.includes(remove)) run.edits.remove.push(remove)
    if (kept) run.edits.remove = run.edits.remove.filter((epic) => epic !== add)
    else if (add !== undefined) run.edits.add.push(add)
    // Between Waves — waiting for the Orchestrator, the budget or the Start window, or a continued run for the Limits
    // before its first Wave — the change is made now. During a Wave the journal keeps what waits, over a restart too.
    if (run.wait !== null || run.boundary !== null || run.cycle.phase === 'starting') await this.applyEdits(run)
    else await this.journalEdits(run)
    return null
  }

  /** `queue-edited`: every edit that waits now, none once the last is gone. */
  private async journalEdits(run: Run): Promise<void> {
    const { add, remove } = run.edits
    run.editsJournaled = add.length + remove.length > 0
    await this.write(run, { kind: 'queue-edited', add: [...add], remove: [...remove] })
  }

  /** A fresh read of the workflow model, or the refusal in words when it cannot be read. */
  private async freshModel(run: Run): Promise<WorkflowModel | string> {
    let model: WorkflowModel
    try {
      model = await this.deps.workflow(run.root)
    } catch (error) {
      return `Cannot read the workflow: ${messageOf(error)}`
    }
    return model.error === null ? model : `Cannot read the workflow: ${model.error.message}`
  }

  /**
   * The edits of the queue that wait (Run.edits) are made: the Epics removed leave it, those added join its end;
   * `queue-changed` names both, and each Epic removed gets `epic-finished` `removed`, on a line of its own Epic.
   */
  private async applyEdits(run: Run): Promise<void> {
    const { add, remove } = run.edits
    if (add.length === 0 && remove.length === 0) {
      // The last one was taken back, or left out: the journal is not to give it to the next continuation.
      if (run.editsJournaled) await this.journalEdits(run)
      return
    }
    run.editsJournaled = false
    run.edits = { add: [], remove: [] }
    run.queue = [...run.queue.filter((epic) => !remove.includes(epic)), ...add]
    await this.write(run, { kind: 'queue-changed', ...(add.length === 0 ? {} : { added: add }), ...(remove.length === 0 ? {} : { removed: remove }) })
    for (const epic of remove) await this.write(run, { kind: 'epic-finished', outcome: 'removed' }, epic)
    this.publish(run.projectId)
  }

  /**
   * The cycle of the Epic the run is on has stopped with `effect` (worfy-autopilot-queue ticket 14). Unless a Stop,
   * a Force stop or the quit has come, in a run over a queue the rule of the queue judges the stop on a fresh read
   * (epicOutcome). `next`: the Epic's last narrow rounds and statuses, `epic-finished` with its outcome, and the
   * next Epic begins (beginEpic). Answers true when the run goes on, else the stop it ends with: `effect` as for one
   * Epic — the rule says stop, the workflow cannot be read, the last Epic is done — or `waits-owner` with the
   * owner's Tickets when the Epic it stays on waits only for the owner (ticket 21): the last of the queue, or one
   * after which no Epic begins. A last Epic without Tickets (`no-tickets`) gets its `epic-finished` too, and the run
   * stops with `effect`. A run of one Epic asks no rule: its Epic waiting for the owner is `blocked-tickets`. A Stop or
   * a Force stop clicked during the fresh read, with more Epics to come, is the stop the run ends with.
   */
  private async moveOn(run: Run, effect: { reason: AutopilotStopReason; tickets?: number[] }): Promise<true | { reason: AutopilotStopReason; tickets?: number[] }> {
    if (run.stopRequested || run.rushed || this.quitting) return effect
    const last = nextEpic(run.queue, run.index, run.outcomes) === null
    if (last && run.queue.length < 2) return effect
    const model = await this.freshModel(run)
    if (typeof model === 'string') {
      console.warn(`[autopilot] ${run.projectId}: the queue stops: ${model}`)
      return effect
    }
    const outcome = epicOutcome(effect.reason, model, run.epic)
    if (outcome.kind === 'stop') return effect
    // The last Epic done: the run stops with its cycle's reason, as before ticket 21.
    if (last && outcome.outcome === 'done') return effect
    // A click during that read keeps the rest of the queue from going: the run ends with the click's reason.
    if (!last && (run.stopRequested || run.forceRequested)) return { reason: run.stopRequested ? 'user-stop' : 'user-force-stop' }
    await this.journalNarrow(run, await this.lastPrs(run))
    for (const fields of statusChanges(run, model.tickets)) await this.write(run, fields)
    run.outcomes.set(run.epic, outcome.outcome)
    await this.write(run, { kind: 'epic-finished', outcome: outcome.outcome, ...(outcome.outcome === 'waits-owner' ? { tickets: outcome.tickets.map(ticketNumber) } : {}) })
    if (!last && (await this.beginEpic(run, model))) return true
    // No Epic begun after it: a Stop came meanwhile, or every Epic left runs elsewhere.
    if (outcome.outcome !== 'waits-owner' || run.stopRequested || run.rushed || this.quitting) return effect
    return { reason: 'waits-owner', tickets: outcome.tickets }
  }

  /**
   * The run begins the next Epic of its queue: one that runs elsewhere now (a run of the same Epic and origin on
   * another Machine or in another Project) gets `epic-finished` `elsewhere` and is passed, unless the start went
   * with "Start anyway". The Epic begun: what was the last Epic's (its Wave Tickets, statuses, narrow rounds, the
   * Tickets to take along) is left behind with its counts kept, a new cycle, `epic-started` with its place in the
   * queue, the first read of its statuses, and the cycle's start. False when no Epic is left, or a stop has come.
   */
  private async beginEpic(run: Run, model: WorkflowModel): Promise<boolean> {
    for (;;) {
      const next = nextEpic(run.queue, run.index, run.outcomes)
      if (next === null) return false
      const elsewhere = run.origin === null || run.override ? null : (await this.checkElsewhere(run.projectId, [next.epic], run.origin)).elsewhere
      // A Stop, a Force stop or the quit meanwhile: the run stops on the Epic it was on.
      if (run.stopRequested || run.rushed || this.quitting) return false
      if (elsewhere !== null) {
        console.warn(`[autopilot] ${run.projectId}: ${elsewhere.message}; the queue goes on without it`)
        run.outcomes.set(next.epic, 'elsewhere')
        await this.write(run, { kind: 'epic-finished', outcome: 'elsewhere' }, next.epic)
        continue
      }
      run.earlierCounts = waveTicketCounts(run)
      run.waveTickets.clear()
      run.narrowJournaled.clear()
      // What a person gave back on it, and its marks, are for the next run of it (worfy-polish ticket 535).
      for (const num of run.cycle.included ?? []) run.left = leftWith(run.left, run.epic, num, run.claims.claimOf(num))
      // One merged with its done mark still to come was claimed to the end, and the next Epic has a Ticket of its number too.
      run.held.clear()
      run.checkedIn.clear()
      run.unread.clear()
      run.claims = new Claims()
      // Its Waves are counted from 1 again: none of them is the one a restart cut off (cutOffWave).
      run.firstWave = 0
      run.epic = next.epic
      run.index = next.index
      run.cycle = initialCycle(next.epic, undefined, { maxContinuations: this.ceiling() })
      run.continuation = null
      await this.write(run, { kind: 'epic-started', index: next.index + 1, of: run.queue.length })
      // What earlier runs left on this Epic goes along as at the start of a run of it (worfy-polish ticket 535).
      await this.closeMarks(run, model.tickets)
      const left = run.left.find((each) => each.epic === next.epic)
      run.left = run.left.filter((each) => each !== left)
      for (const fields of takeAlong(run, left, model.tickets)) await this.write(run, fields)
      await this.feed(run, { type: 'start', tickets: model.tickets, resume: oursOf(run, run.resume) })
      return true
    }
  }

  /**
   * The checks of a start that need no Orchestrator and no Linked machine: worfy's own repository in
   * a development build, the "Run wave" template, the Vendor of the Orchestrator (its `harness`
   * capability), the workflow, each Epic of the queue and the named Tickets (of a queue of one).
   * Throws the refusal; answers the root and the model read.
   */
  private async ownChecks(projectId: string, queue: readonly string[], tickets: readonly number[] | undefined): Promise<{ root: string; model: WorkflowModel }> {
    const root = this.deps.projectRoot(projectId)
    const refusal = (await this.deps.selfRefusal(root)) ?? this.deps.waves.autopilotRefusal(projectId) ?? (await this.deps.orchestrators.unattendedRefusal?.(projectId)) ?? null
    if (refusal !== null) throw new Error(refusal)
    const model = await this.deps.workflow(root)
    if (model.error !== null) throw new Error(`Cannot read the workflow: ${model.error.message}`)
    for (const epic of queue) {
      const unknown = startRefusal(model, epic, tickets)
      if (unknown !== null) throw new Error(unknown)
    }
    return { root, model }
  }

  /**
   * Why a start of `epic` would be refused now, without starting anything: a run of the Project,
   * the checks of start() that need no Orchestrator (ownChecks), and — without `override` — a run
   * of the same Epic and origin elsewhere. Null when start() would go past them. The Orchestrator's
   * own state is not asked here: a busy one refuses no start (worfy-autopilot-queue ticket 07). No
   * start of the app asks it since that ticket; test/contract/codex-orchestrator.test.ts (worfy-multi-vendor
   * ticket 39) does, to show a Run on Codex would start once its hooks are approved, without starting one.
   */
  async startCheck(projectId: string, epic: string, options: AutopilotStartOptions = {}): Promise<string | null> {
    const running = this.runningEpic(projectId)
    if (running !== null) return alreadyRunning(running)
    const cut = this.cutOffs.get(projectId)
    if (cut !== undefined) return cutOffWaits(cut.checkpoint.epic)
    try {
      const queue = startQueue(epic, options.epics, options.tickets)
      const { root } = await this.ownChecks(projectId, queue, options.tickets)
      if (options.override === true) return null
      const origin = await this.originOf(projectId, root)
      if (origin === null) return null
      return (await this.checkElsewhere(projectId, queue, origin)).elsewhere?.message ?? null
    } catch (error) {
      return messageOf(error)
    }
  }

  /** The key of the Project's origin; a read that throws counts as none. */
  private async originOf(projectId: string, root: string): Promise<string | null> {
    if (this.deps.origin === undefined) return null
    try {
      return await this.deps.origin(root)
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read the origin of the repository`, error)
      return null
    }
  }

  /**
   * Where else an Epic of `epics` of the same origin runs or starts: another Project of this Machine,
   * or a Linked machine (`elsewhere`, for the first such Epic in the order of `epics`, null when
   * nowhere); and the Linked machines that could not be asked. The Linked machines are asked once.
   */
  private async checkElsewhere(projectId: string, epics: readonly string[], origin: string): Promise<{ elsewhere: RunningElsewhere | null; unasked: string[] }> {
    const keys = this.keys()
    for (const epic of epics) {
      for (const [other, key] of keys) {
        if (other === projectId || key.epic !== epic || key.origin !== origin) continue
        const here = this.deps.machine?.()?.name
        return { elsewhere: new RunningElsewhere(epic, here === undefined ? `this Machine (Project ${other})` : `${here} (this Machine, Project ${other})`), unasked: [] }
      }
    }
    if (this.deps.linkedRuns === undefined) return { elsewhere: null, unasked: [] }
    let answers: readonly LinkedRuns[]
    try {
      answers = await this.deps.linkedRuns()
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not ask the Linked machines for their runs`, error)
      return { elsewhere: null, unasked: [] }
    }
    const unasked = answers.filter((answer) => answer.runs === null).map((answer) => answer.machine)
    for (const epic of epics) {
      const hit = answers.find((answer) => answer.runs?.some((key) => key.epic === epic && key.origin === origin) === true)
      if (hit !== undefined) return { elsewhere: new RunningElsewhere(epic, hit.machine), unasked }
    }
    return { elsewhere: null, unasked }
  }

  /** Every run of this Machine with an origin, starting ones included, by Project. */
  private keys(): [string, RunKey][] {
    const keys: [string, RunKey][] = []
    for (const [projectId, { epic, origin }] of this.starting) if (origin !== null) keys.push([projectId, { epic, origin }])
    for (const run of this.runs.values()) if (run.running && run.origin !== null) keys.push([run.projectId, { epic: run.epic, origin: run.origin }])
    return keys
  }

  /**
   * What this Machine answers a Linked machine that asks for its runs (src/main/link/autopilot-runs.ts):
   * the Epic and origin key of every run that goes on — waiting for the Limits and stopping included
   * — and of every start under way whose origin is read. Runs without origin are left out.
   */
  runKeys(): RunKey[] {
    return this.keys().map(([, key]) => key)
  }

  /**
   * The graceful Stop (worfy-week ticket 18): answers the run's state as soon as it is stopping or
   * stopped. A second Stop while stopping sends nothing and answers the state; during a wait to retry
   * after an API error it ends the run (worfy-retry ticket 04).
   *
   * The Stop is noted on the run at once, before its step waits in the run's order: a step ahead of
   * it (the end of a turn, a workflow change, reading the workflow for hundreds of milliseconds)
   * must not send a new Wave after the click (sendWave checks it).
   */
  async stop(projectId: string): Promise<AutopilotState> {
    const run = this.runs.get(projectId)
    if (run === undefined) return this.state(projectId)
    run.requestStop()
    this.endRefused(run)
    await run.enqueue(async () => {
      if (run.cycle.phase === 'stopped') return
      // Waiting for its Orchestrator, the run has nothing to finish: Stop cancels it (worfy-autopilot-queue ticket 07).
      if (run.wait !== null) {
        await this.feed(run, { type: 'stop', reason: 'start-cancelled' })
        return
      }
      // Waiting to retry after an API error with no turn under way: nothing goes on that a graceful
      // Stop would wait for, also when an earlier Stop made the run stopping (worfy-retry ticket 04).
      if (run.retry?.until != null && !this.turnUnderWay(run)) {
        await this.feed(run, { type: 'stop', reason: 'user-stop' })
        return
      }
      // Likewise a Limits wait past 24 h that only Auto-continue keeps (worfy-retry ticket 05): the run
      // would otherwise stay unattended for days.
      if (run.limits?.until != null && run.limits.far && !this.turnUnderWay(run)) {
        await this.feed(run, { type: 'stop', reason: 'user-stop' })
        return
      }
      if (run.cycle.stopping) return
      // Waiting for the budget or the Start window before a Wave: no Wave is in work, the run ends
      // now (worfy-throughput ticket 41, worfy-resource-planner ticket 05).
      if (run.boundary !== null) {
        await this.feed(run, { type: 'stop', reason: 'user-stop' })
        return
      }
      // Before a Wave, or after its turn, the run ends now, whatever its Tickets say: no read holds `run-stopping` up.
      const underWay = run.cycle.phase !== 'starting' && run.cycle.phase !== 'settling'
      await this.feed(run, { type: 'graceful-stop', tickets: underWay ? await this.freshTickets(run) : [] })
    })
    if (run.cycle.phase === 'stopped') await run.ended
    return this.state(projectId)
  }

  /**
   * What the Project's running run waits for to send its Orchestrator on (worfy-retry ticket 07): the
   * countdown in the Orchestrator's chat. Null when it waits for neither a retry after an API error nor
   * the Limits.
   */
  continueWait(projectId: string): ContinueWait | null {
    const run = this.runs.get(projectId)
    if (run === undefined || !run.running) return null
    const limits = run.limits
    if (limits !== null && limits.until !== null) return { kind: 'limits', window: limits.window, until: limits.until, ...(limits.rateLimited ? { rateLimited: true as const } : {}) }
    const failed = run.retry?.failed ?? null
    const retry = run.retry?.retry ?? null
    const until = run.retry?.until ?? null
    if (until !== null && failed !== null && retry !== null) return { kind: 'retry', attempt: retry.attempt, of: retry.of, error: failed.error, until }
    return null
  }

  /**
   * Retry now (worfy-retry ticket 07): the continuation the run waits to send after an API error goes at
   * once, in the run's order, as at its timer (retryResume) — the same attempt; the timer sends nothing
   * after it. Answers whether a retry waited.
   */
  async retryNow(projectId: string): Promise<boolean> {
    const run = this.runs.get(projectId)
    if (run === undefined) return false
    let waited = false
    await run.enqueue(async () => {
      const retry = run.retry
      if (retry === null || !retry.isCurrent(run.retryId)) return
      waited = true
      await this.retryResume(run, run.retryId)
    })
    return waited
  }

  /**
   * Cancel (worfy-retry ticket 07): the run's wait for its continuation ends with nothing sent, and the
   * run stops as it would have without Auto-continue — `turn-error` after an API error (the failed turn's
   * end goes to the cycle), `limits-timeout` after the Limits. Answers whether anything waited.
   */
  async cancelContinue(projectId: string): Promise<boolean> {
    const run = this.runs.get(projectId)
    if (run === undefined) return false
    let waited = false
    // Noted at once, as a Stop is: the quit may come before the step below.
    const asked = run.limits?.until != null ? 'limits-timeout' : run.retry?.until != null ? 'turn-error' : null
    if (asked !== null && run.running && !this.quitting) run.cancelRequested = asked
    await run.enqueue(async () => {
      if (run.cycle.phase === 'stopped') return
      const limits = run.limits
      if (limits !== null && limits.until !== null) {
        waited = true
        run.cancelRequested = 'limits-timeout'
        await this.noteStopping(run, 'limits-timeout')
        limits.cancel()
        run.message = limits.rateLimited ? 'The wait after the API limited requests was cancelled' : 'The wait for the Limits reset was cancelled'
        await this.feed(run, { type: 'stop', reason: 'limits-timeout' })
        return
      }
      const retry = run.retry
      if (retry === null || retry.until === null) {
        // The wait ended by itself before the step: nothing was cancelled.
        if (!this.quitting) run.cancelRequested = null
        return
      }
      waited = true
      run.cancelRequested = 'turn-error'
      await this.noteStopping(run, 'turn-error')
      await this.retryDropped(run, retry)
    })
    return waited
  }

  /** Force stop: stops the Project's run with `user-force-stop`; answers its state once it has stopped. */
  async forceStop(projectId: string): Promise<AutopilotState> {
    const run = this.runs.get(projectId)
    if (run === undefined) return this.state(projectId)
    // Before its step waits in the run's order: an end that waits for gh there goes on now.
    run.forceRequested = true
    this.endRefused(run)
    run.rush()
    // A run that waits for its Orchestrator has not taken it: nothing of the person's is interrupted (worfy-autopilot-queue ticket 07).
    await run.enqueue(() => this.feed(run, { type: 'stop', reason: run.wait !== null ? 'start-cancelled' : 'user-force-stop' }))
    await run.ended
    return this.state(projectId)
  }

  /**
   * At the start of the app (worfy-continuity ticket 06): the Project's last Run, when a restart cut it off, goes on —
   * the same id, the same journal, `run-continued` (continueRun) — or, cut off more than RESTART_HOUR_MS ago or after
   * MAX_RESTART_CONTINUATIONS continuations within that hour (restartDecision), waits for a person: the state says
   * `cutOff`, and Resume (resumeCutOff) or Discard (discardCutOff) decides; so does one whose continuation fails, with
   * the error in its message. It waits for the Linked machines first (followLink); a Resume or a Discard meanwhile
   * decides instead. Acts once per Project and launch; nothing without deps.pastRuns and deps.reopenJournal, with a
   * run going on, or once the app quits. Answers the state.
   */
  async continueCutOff(projectId: string): Promise<AutopilotState> {
    if (this.tookUp.has(projectId)) return this.state(projectId)
    this.tookUp.add(projectId)
    try {
      await this.look(projectId)
      const cut = this.cutOffs.get(projectId)
      if (cut?.byItself === undefined || this.quitting) return this.state(projectId)
      this.takeUp(projectId, cut)
      return await this.goOn(projectId, cut)
    } finally {
      // From here on claim() knows: the Run goes on, or stays cut off.
      this.known.add(projectId)
    }
  }

  /**
   * Reads the journals of `projectIds` before the first Run goes on: a Run cut off in any of them shows, and can be
   * resumed or discarded, while another one waits for the Linked machines (src/main/ipc/autopilot.ts, continueCutOffRuns).
   */
  async readCutOffs(projectIds: readonly string[]): Promise<void> {
    this.atStart = new Set(projectIds)
    for (const projectId of projectIds) {
      // One that fails stops neither the others nor continueCutOff, which throws it.
      await this.look(projectId).catch(() => undefined)
      const cut = this.cutOffs.get(projectId)
      if (cut !== undefined) this.takeUp(projectId, cut)
    }
  }

  /** The start of the app takes `cut` up: the state says that it goes on by itself, or that a pause holds it. */
  private takeUp(projectId: string, cut: CutOffRun): void {
    if (cut.byItself !== 'may' || this.heldByPause(projectId, cut)) return
    cut.byItself = 'goes'
    this.publish(projectId)
  }

  /** Whether the pause of its Project holds `cut`, which would go on by itself: the state says so then (worfy-polish ticket 183). */
  private heldByPause(projectId: string, cut: CutOffRun): boolean {
    if (this.deps.paused?.(projectId) !== true) return false
    cut.paused = true
    this.leaveCutOff(projectId, cut, CUT_OFF_PAUSED)
    // The machines' time runs from the start of the app: a lift later on waits for what is left of it.
    void this.waitForLinked()
    return true
  }

  /** `cut` goes on by itself once the Linked machines had their time, unless a Resume, a Discard, a pause or the quit came first. */
  private async goOn(projectId: string, cut: CutOffRun): Promise<AutopilotState> {
    if (cut.paused !== true) await this.waitForLinked()
    if (this.cutOffs.get(projectId) !== cut || cut.byItself === undefined || this.quitting) return this.state(projectId)
    if (this.heldByPause(projectId, cut)) return this.state(projectId)
    return this.continueByItself(projectId, cut)
  }

  /** continueRun without a person who would see its error: the Run stays cut off with it, for Resume or Discard (worfy-polish ticket 287). */
  private async continueByItself(projectId: string, cut: CutOffRun): Promise<AutopilotState> {
    try {
      return await this.continueRun(projectId, cut)
    } catch (error) {
      // Another start or a Discard came first: that one decides.
      if (this.running(projectId) || cut.discarding === true) return this.state(projectId)
      return this.leaveCutOff(projectId, cut, messageOf(error))
    }
  }

  /**
   * How the Runs continued at the start of the app wait for the Linked machines (src/main/link/first-connection.ts, set
   * by src/main/index.ts before continueCutOff): `met` settles once each is connected, after `limitMs` at most, and at
   * once when there is none. Never set: they wait for nothing.
   */
  followLink(met: (limitMs: number) => Promise<void>): void {
    this.linkedMet = met
  }

  /** The wait of followLink, one for all Projects per launch of the app. A failure ends the wait. */
  private async waitForLinked(): Promise<void> {
    if (this.linkedMet === null) return
    this.linkWait ??= this.linkedMet(LINK_WAIT_MS).catch((error: unknown) => console.warn('[autopilot] could not wait for the Linked machines', error))
    await this.linkWait
  }

  /**
   * Whether a Run has a claim on the Project's Orchestrator (worfy-polish ticket 183): one goes on, starts or waits
   * (`owns`); a restart cut it off and a person decides (`cut-off`, also while a Resume may still be refused);
   * `unknown` until continueCutOff has read the journals and the Run it continues, if any, has gone on or not.
   */
  claim(projectId: string): 'none' | 'owns' | 'cut-off' | 'unknown' {
    const cut = this.cutOffs.get(projectId)
    // One that goes on by itself is still being read: nobody has to decide on it.
    if (cut !== undefined) return cut.byItself === undefined ? 'cut-off' : 'unknown'
    if (this.runs.get(projectId)?.running === true) return 'owns'
    if (!this.known.has(projectId)) return 'unknown'
    return this.running(projectId) ? 'owns' : 'none'
  }

  /** The Project's last Run as its journal says now; null without one, or when the journals cannot be read. */
  private async lastRun(projectId: string): Promise<{ checkpoint: RunCheckpoint; events: readonly JournalEvent[] } | null> {
    let runs: readonly (readonly JournalEvent[])[]
    try {
      runs = (await this.deps.pastRuns?.(projectId)) ?? []
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read the journals for a Run cut off by the restart`, error)
      return null
    }
    // Newest first as read: the newest is the Run that may be cut off, the older ones say what it was given.
    const [newest, ...older] = runs
    const aliveAt = newest?.[0] === undefined ? null : await this.aliveAt(projectId, newest[0].run)
    const checkpoint = newest === undefined ? null : runCheckpoint(newest, { before: leftOvers([...older].reverse()), aliveAt })
    return newest === undefined || checkpoint === null ? null : { checkpoint, events: newest }
  }

  /** When `run` was last marked alive; null when nothing says it. */
  private async aliveAt(projectId: string, run: string): Promise<string | null> {
    try {
      return (await this.deps.aliveAt?.(run)) ?? null
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read when the Run ${run} was last alive`, error)
      return null
    }
  }

  /** Reads the Project's journals for a Run a restart cut off, once per launch of the app: into `cutOffs`, or what the last Run left into the state. */
  private look(projectId: string): Promise<void> {
    let look = this.looks.get(projectId)
    if (look === undefined) {
      look = this.readCutOff(projectId).finally(() => this.looked.add(projectId))
      this.looks.set(projectId, look)
    }
    return look
  }

  private async readCutOff(projectId: string): Promise<void> {
    if (this.deps.pastRuns === undefined || this.deps.reopenJournal === undefined || this.quitting) return
    const last = await this.lastRun(projectId)
    if (last === null || this.quitting) return
    const { checkpoint, events } = last
    if (checkpoint.cutOff === null) {
      this.rememberLeft(projectId, leftBy(checkpoint))
      this.rememberMarks(projectId, checkpoint)
      if (this.state(projectId).left !== undefined) this.publish(projectId)
      return
    }
    this.rememberLeft(projectId, checkpoint.others)
    const cut: CutOffRun = { checkpoint, events, message: null }
    // A person stopped it before the restart: it ends here, whenever that was, and nobody has to decide on it.
    if (checkpoint.stopping !== null) return this.endStopped(projectId, cut, checkpoint.stopping)
    const continued = events.flatMap((event) => (event.kind === 'run-continued' ? [Date.parse(event.at)] : []))
    // A Project added after the start of the app: nothing takes its Run up.
    const comes = this.atStart === null || this.atStart.has(projectId) || this.tookUp.has(projectId)
    // The journal's times are the wall clock's, so the hour is too.
    if (comes && restartDecision({ cutAt: Date.parse(checkpoint.cutOff.at), continued, now: Date.now() }) === 'continue') cut.byItself = 'may'
    this.cutOffs.set(projectId, cut)
    if (cut.byItself === undefined) this.publish(projectId)
  }

  /**
   * A Run stopped by a person whose end the restart cut off (worfy-polish ticket 315): it gets its `run-stopped` with
   * `reason`, and the state says it as at any stop. What the Wave left in work is a person's, as after every graceful
   * Stop (ADR-0051), and no external call of it was looked for; but a Run that went on after an earlier restart and had
   * sent no Wave since leaves the Tickets of its cut-off Wave to the next Run (cutOffWave), its marks in the journal, and
   * the Tickets its `run-stopping` names go there too (`left`, worfy-polish ticket 499). A journal that cannot be written
   * leaves the Run cut off with the error: it does not go on by itself.
   */
  private async endStopped(projectId: string, cut: CutOffRun, reason: string): Promise<void> {
    try {
      const journal = await this.reopen(cut.checkpoint.run)
      // It was over with the app, maybe days ago: the Run history ends it at the last line before this one.
      const { epic, inWork, noWaveSince, stoppingLeft } = cut.checkpoint
      // A list that is empty by now leaves none: each of its Tickets is done, or somebody's (worfy-polish ticket 509).
      const left = stoppingLeft ?? (noWaveSince ? inWork : [])
      await journal.append({ kind: 'run-stopped', reason, ...(left.length > 0 ? { tickets: [...left] } : {}), cutAt: cut.events.at(-1)?.at }, epic)
    } catch (error) {
      this.leaveCutOff(projectId, cut, `Autopilot was stopped before the restart, but its stop could not be written: ${messageOf(error)}`)
      return
    }
    const resumable = (await this.lastRun(projectId))?.checkpoint.resumable ?? []
    this.stoppedState(projectId, cut.checkpoint, { reason: reason as AutopilotStopReason, resumable: resumable.map(Number), marks: marksOf(cut.checkpoint) })
  }

  /**
   * The pause of the Project may have been lifted (worfy-polish ticket 183): the Run it held at the start of the app goes
   * on by itself, as it would have there, the wait for the Linked machines included. Resume and Discard act on it during
   * the pause as on any cut-off Run; a Run that goes on already is not touched by a pause. Answers the state.
   */
  async pauseLifted(projectId: string): Promise<AutopilotState> {
    const cut = this.cutOffs.get(projectId)
    if (cut?.paused !== true || this.quitting || this.deps.paused?.(projectId) === true) return this.state(projectId)
    cut.paused = false
    cut.message = null
    cut.byItself = 'goes'
    this.publish(projectId)
    return this.goOn(projectId, cut)
  }

  /** Resume (worfy-continuity ticket 06): the Project's Run a restart cut off goes on (continueRun); answers the state. */
  async resumeCutOff(projectId: string): Promise<AutopilotState> {
    const cut = this.cutOffs.get(projectId)
    if (cut === undefined) return this.state(projectId)
    // A person decided on it: neither the lift of a pause nor the start of the app continues it. Its own continuation
    // under way goes on: continueRun refuses this one.
    cut.paused = false
    const wouldGo = cut.byItself !== undefined && !this.starting.has(projectId)
    if (wouldGo) delete cut.byItself
    try {
      return await this.continueRun(projectId, cut)
    } catch (error) {
      // It does not go on by itself any more, and no other state says so.
      if (wouldGo) this.publish(projectId)
      throw error
    }
  }

  /**
   * Discard (worfy-continuity ticket 06): the Project's Run a restart cut off ends — `run-stopped` with `discarded` and
   * the Tickets of its cut-off Wave in work, which the next Run of the Epic takes along as after a Force stop
   * (checkpoint.ts), with those the Run before left to it when it had sent no Wave. Nothing is sent; the Orchestrator is
   * left as it is. Answers the stopped state; a journal that cannot be written leaves the Run cut off, with the error in
   * `message`. Refused while the Run is being resumed or discarded already (from the screen of a Linked machine, say): one journal does not get both ends.
   */
  async discardCutOff(projectId: string): Promise<AutopilotState> {
    const cut = this.cutOffs.get(projectId)
    if (cut === undefined) return this.state(projectId)
    if (this.starting.has(projectId)) throw new Error(beingResumed(cut.checkpoint.epic))
    if (cut.discarding === true) throw new Error(beingDiscarded(cut.checkpoint.epic))
    cut.discarding = true
    try {
      return await this.discard(projectId, cut)
    } finally {
      cut.discarding = false
    }
  }

  /** Ends the cut-off Run `cut` as discardCutOff says. */
  private async discard(projectId: string, cut: CutOffRun): Promise<AutopilotState> {
    // A person decided on it, whether the journal can be written or not.
    cut.paused = false
    delete cut.byItself
    const checkpoint = cut.checkpoint
    // A Ticket of the cut-off Wave with an external call without a result is no more resumable after a Discard than
    // after a continuation (worfy-continuity ticket 07): it is marked first.
    let added: SideEffectsMark[] = []
    try {
      const root = this.deps.projectRoot(projectId)
      added = await this.freshMarks(projectId, root, cut, await this.deps.workflow(root))
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read the workflow for the external calls of the discarded Run; no Ticket is held`, error)
    }
    try {
      const journal = await this.reopen(checkpoint.run)
      for (const mark of added) await journal.append({ kind: 'unknown-side-effects', ticket: ticketNumber(mark.ticket), actions: [...mark.actions] }, mark.epic)
      await journal.append({ kind: 'run-stopped', reason: 'discarded', tickets: [...checkpoint.inWork] }, checkpoint.epic)
    } catch (error) {
      cut.message = `Could not discard the Run: ${messageOf(error)}`
      this.publish(projectId)
      return this.state(projectId)
    }
    this.cutOffs.delete(projectId)
    const included = checkpoint.included.filter((each) => each.epic === checkpoint.epic).map((each) => Number(each.ticket))
    this.stoppedState(projectId, checkpoint, { reason: 'discarded', resumable: [...[...checkpoint.given, ...checkpoint.held, ...checkpoint.carried, ...checkpoint.inWork].map(Number), ...included], marks: [...marksOf(checkpoint), ...added] })
    return this.state(projectId)
  }

  /** The state of a cut-off Run that has ended without going on: `run-stopped` with `reason` is in its journal. A marked Ticket is never resumable. */
  private stoppedState(projectId: string, checkpoint: RunCheckpoint, end: { reason: AutopilotStopReason; resumable: number[]; marks: SideEffectsMark[] }): void {
    const marked = new Set(end.marks.filter((mark) => mark.epic === checkpoint.epic).map((mark) => mark.ticket))
    this.revision += 1
    const resumable = [...new Set(end.resumable)].filter((num) => !marked.has(num)).sort((a, b) => a - b)
    this.last.set(projectId, this.atRest(projectId, checkpoint, { reason: end.reason, resumable, ...marksField(end.marks) }))
    this.publish(projectId)
  }

  /** The journal of an earlier Run, open to append (deps.reopenJournal): a cut-off one, or one that holds a mark. */
  private reopen(run: string): Promise<RunJournalLike> {
    const reopen = this.deps.reopenJournal
    if (reopen === undefined) return Promise.reject(new Error('This build cannot continue a Run'))
    return reopen(run)
  }

  /** The state of a Project whose last Run a restart cut off and that waits for Resume or Discard. */
  private cutOffState(projectId: string, cut: CutOffRun): AutopilotState {
    const checkpoint = cut.checkpoint
    const at = Date.parse(checkpoint.cutOff?.at ?? '')
    return this.atRest(projectId, checkpoint, {
      message: cut.message,
      cutOff: { at: Number.isFinite(at) ? at : 0, after: checkpoint.cutOff?.after ?? 'crash', ...(cut.byItself === 'goes' ? { goesOn: true as const } : {}) },
    })
  }

  /** A continuation that did not go: the Run stays cut off, with why in its state, for Resume or Discard. */
  private leaveCutOff(projectId: string, cut: CutOffRun, message: string): AutopilotState {
    console.warn(`[autopilot] ${projectId}: the Run ${cut.checkpoint.run} cut off by the restart was not continued: ${message}`)
    cut.message = message
    delete cut.byItself
    this.cutOffs.set(projectId, cut)
    this.publish(projectId)
    return this.state(projectId)
  }

  /**
   * A continued Run is refused before it sent anything: a run of its Epic elsewhere when its busy Orchestrator was free,
   * an Orchestrator that cannot be taken. Its journal gets `continue-refused` with the time and the cause of the cut, and
   * no end, so it reads as cut off since then, and Resume and Discard decide (worfy-polish ticket 287): a `run-stopped`
   * here would end for good what the refusal only puts off. `cut`: the Run as it was cut off; its journal has more lines
   * by now, so it is read again. Nothing when its Session or the quit has ended the run meanwhile; a quit from here on
   * waits for it (suspendEnd). A person who stopped the run before the refusal is over has decided on it: it ends with
   * the `run-stopped` of that click, and is not cut off (worfy-polish ticket 323).
   */
  private cutOffAgain(run: Run, cut: CutOffRun, message: string): Promise<void> {
    if (run.cycle.phase === 'stopped' || this.quitting) return Promise.resolve()
    run.refused = this.backToCutOff(run, cut, message)
    return run.refused
  }

  private async backToCutOff(run: Run, cut: CutOffRun, message: string): Promise<void> {
    const { projectId } = run
    run.beforeRefusal = run.cycle
    // Stopped while the checks that refuse it ran, the click's own step still behind them.
    this.endRefused(run)
    // An event of its Session that still waits in the run's order writes no end.
    run.cycle = step(run.cycle, { type: 'stop', reason: 'start-refused' }).state
    this.leaveWait(run)
    await this.release(run, run.taken)
    if (run.stopLine !== null) return this.refusedStopped(run)
    const cutAt = cut.checkpoint.cutOff ?? { after: 'crash' as const, at: new Date(run.startedAt).toISOString() }
    await this.write(run, { kind: 'continue-refused', after: cutAt.after, cutAt: cutAt.at, message: clipLastText(message) })
    const now = await this.lastRun(projectId)
    if (run.stopLine !== null) return this.refusedStopped(run)
    run.stoppedAt = Date.now()
    run.done = true
    if (this.runs.get(projectId) === run) this.runs.delete(projectId)
    const same = now !== null && now.checkpoint.run === cut.checkpoint.run && now.checkpoint.cutOff !== null
    // The time and the cause of the cut stay the restart's, also when the line could not be written.
    this.leaveCutOff(projectId, same ? { checkpoint: { ...now.checkpoint, cutOff: cut.checkpoint.cutOff }, events: now.events, message: null } : cut, run.stopUnwritten ? stopUnwrittenText(message) : message)
    run.finish()
  }

  /**
   * The `run-stopped` of a person's click on a run whose continuation is being refused, at once: a crash before the
   * refusal is over must not continue it. Once per run, the first click; nothing without a refusal or a click.
   */
  private endRefused(run: Run): void {
    if (run.beforeRefusal === null || run.stopLine !== null || !this.asksToStop(run)) return
    void this.endAsked(run)
  }

  /** The end of a run a person stopped during its refusal, once that line is written: over, as after any stop. */
  private async refusedStopped(run: Run): Promise<void> {
    await run.stopLine
    this.over(run)
  }

  /**
   * A Run a restart cut off goes on (worfy-continuity ticket 06), by itself at the start of the app or by Resume: the
   * same id and journal (deps.reopenJournal), `run-continued` with what it goes on after, the same Epic, queue, named
   * Tickets, Run mode and continuation ladder (checkpoint.ts). The checks of a start come first (ownChecks: on Codex
   * the refusal while the Harness's hooks are not approved; then checkElsewhere over the Epics the Run has not left,
   * past which a Run started with "Start anyway" goes), and the external calls of the cut-off Wave are read before
   * the Orchestrator is touched (deps.heldTickets): a Ticket whose implementer has one without a result stays in work and
   * is not continued. Then as a start: a busy Orchestrator is waited for (`orchestrator-busy`), and the run takes it.
   * The wait it was in (the Limits, the Start window, the budget, a retry) goes on to its until; otherwise the cycle
   * starts at once, and its next Wave goes to a new session of the Orchestrator with `wave-brief` (waveBriefText), the
   * Tickets of the cut-off Wave still in work in it as resumed, or, for a Run cut off before its first Wave, those a Force
   * stop of the Run before left to it (checkpoint.ts, `given`; worfy-polish ticket 333). The Waves are counted on from
   * the cut-off one's. A refusal leaves the Run cut off, its reason in the state, also one that comes after
   * `run-continued` (cutOffAgain).
   */
  private async continueRun(projectId: string, cut: CutOffRun): Promise<AutopilotState> {
    const live = this.runs.get(projectId)
    const checkpoint = cut.checkpoint
    if (this.starting.has(projectId) || live?.running === true) throw new Error(alreadyRunning(live?.epic ?? checkpoint.epic))
    if (cut.discarding === true) throw new Error(beingDiscarded(checkpoint.epic))
    const after = checkpoint.cutOff?.after ?? 'crash'
    const named = checkpoint.tickets === null ? undefined : checkpoint.tickets.map(Number)
    const queue = checkpoint.epics
    const index = Math.max(0, queue.indexOf(checkpoint.epic))
    // An Epic a person took out of the queue during the cut-off Wave leaves it below (applyEdits): it needs no check.
    const { edits } = checkpoint
    const ahead = queue.slice(index).filter((epic) => !edits.remove.includes(epic))
    const startedLine = cut.events.find((event): event is Extract<JournalEvent, { kind: 'run-started' }> => event.kind === 'run-started')
    // "Start anyway" holds for the whole run, its continuations included.
    const override = startedLine?.override === true
    const starting = { epic: checkpoint.epic, origin: null as string | null }
    this.starting.set(projectId, starting)
    try {
      let checked: { root: string; model: WorkflowModel }
      try {
        // The Epics the Run has not left yet must still be there.
        checked = await this.ownChecks(projectId, ahead, named)
      } catch (error) {
        return this.leaveCutOff(projectId, cut, messageOf(error))
      }
      // Counted among this Machine's runs before anyone is asked, as at a start (start).
      starting.origin = await this.originOf(projectId, checked.root)
      const check = starting.origin === null ? { elsewhere: null, unasked: [] } : await this.checkElsewhere(projectId, ahead, starting.origin)
      if (check.elsewhere !== null && !override) return this.leaveCutOff(projectId, cut, check.elsewhere.message)
      if (this.quitting) return this.leaveCutOff(projectId, cut, QUITTING_MESSAGE)
      const { root, model } = checked
      const inWork = checkpoint.inWork.map(Number)
      // The marks the journal holds stay; a Ticket the cut-off Wave holds now gets its own (worfy-continuity ticket 07).
      const added = await this.freshMarks(projectId, root, cut, model)
      const marks = [...marksOf(checkpoint), ...added]
      const marked = new Set(marks.filter((mark) => mark.epic === checkpoint.epic).map((mark) => mark.ticket))
      // A Ticket given back by Checked, include that no Wave carried yet goes along as the cut-off Wave's do.
      const included = checkpoint.included.filter((each) => each.epic === checkpoint.epic).map((each) => Number(each.ticket))
      const cutOffTickets = [...new Set([...inWork.filter((num) => !marked.has(num)), ...included])]
      // Cut off before its first Wave: what the Run before left to it still goes along with that Wave, as at its start (worfy-polish
      // ticket 333). A marked Ticket is not among it (checkpoint.ts, leftOvers).
      // So does one it held for a background task (worfy-polish ticket 503): the restart ended the task. Not when that task
      // was cut off in an external call: the Ticket is marked (worfy-polish ticket 508).
      const heldTickets = checkpoint.held.map(Number).filter((num) => !marked.has(num))
      const resume = [...new Set([...checkpoint.given.map(Number), ...heldTickets, ...cutOffTickets])]
      const run = new Run(projectId, checkpoint.epic, root, named, startedLine?.by ?? 'button', queue)
      run.index = index
      for (const each of checkpoint.finished) if (each.outcome !== 'removed') run.outcomes.set(each.epic, each.outcome)
      const ladder = checkpoint.ladder.filter((rung) => rung.epic === checkpoint.epic)
      run.cycle = initialCycle(checkpoint.epic, named, {
        maxContinuations: this.ceiling(),
        from: {
          wave: checkpoint.wave,
          tickets: cutOffTickets,
          continued: Object.fromEntries(ladder.filter((rung) => rung.continued > 0).map((rung) => [Number(rung.ticket), rung.continued])),
          setAside: ladder.filter((rung) => rung.setAside).map((rung) => Number(rung.ticket)),
        },
      })
      run.firstWave = checkpoint.wave
      run.mode = checkpoint.mode ?? this.defaultMode()
      run.origin = starting.origin
      run.unasked = check.unasked
      run.override = override
      const startedAt = Date.parse(startedLine?.at ?? '')
      if (Number.isFinite(startedAt)) run.startedAt = startedAt
      run.resume = resume
      run.given = resume
      run.carried = checkpoint.carried.map(Number)
      run.left = [...checkpoint.others]
      run.marks = marks
      run.continuedFrom = { after, events: cut.events, cut }
      run.restoredWait = checkpoint.waiting
      // An Epic a person added that the Project has no more holds nothing up: the Run goes on without it, and says so.
      const gone = edits.add.flatMap((epic) => startRefusal(model, epic) ?? [])
      run.edits = { add: edits.add.filter((epic) => startRefusal(model, epic) === null), remove: [...edits.remove] }
      run.editsJournaled = edits.add.length + edits.remove.length > 0
      if (gone.length > 0) run.message = leftOutText(edits.add.filter((epic) => !run.edits.add.includes(epic)), gone)
      // The Orchestrator's session of the cut-off Wave is gone with the app: the next Wave starts a new one, with
      // wave-brief, as every Wave after a run's first does (worfy-throughput ticket 52).
      run.wavesSent = 1
      run.limits = this.limitsWaitOf(run)
      if (this.deps.retry !== undefined) run.retry = new TurnRetry(this.deps.retry, projectId)
      // The policy opens anew: its folder for temporary files is named by a new id, the journal keeps the Run's.
      const autoApproval = await this.openApproval(run)
      try {
        run.journal = await this.reopen(checkpoint.run)
      } catch (error) {
        await this.closeApproval(run)
        return this.leaveCutOff(projectId, cut, `Cannot open the Run's journal: ${messageOf(error)}`)
      }
      // The quit came while the marks were read or the journal was opened: nothing of the Run has gone.
      if (this.quitting) {
        await this.closeApproval(run)
        return this.leaveCutOff(projectId, cut, QUITTING_MESSAGE)
      }
      this.cutOffs.delete(projectId)
      // Before its first line: a quit from now on suspends it (recordQuit).
      this.runs.set(projectId, run)
      try {
        await this.write(run, { kind: 'run-continued', after })
        // Its last read of the statuses is its journal's: what changed while the app was away is the Run's.
        for (const { ticket, claim } of checkpoint.claims) run.claims.know(Number(ticket), claim)
        const changed = continuedStatuses(run, cut.events, model.tickets)
        changed.push(...firstClaims(run, claimUnknown([...resume, ...run.carried, ...run.marks.filter((mark) => mark.epic === run.epic).map((mark) => mark.ticket)], checkpoint.claims), changed))
        checkIn(run, checkpoint.unheld)
        for (const fields of changed) await this.write(run, fields)
        await this.closeMarks(run, model.tickets)
        for (const mark of added) await this.write(run, { kind: 'unknown-side-effects', ticket: ticketNumber(mark.ticket), actions: [...mark.actions] }, mark.epic)
        // The cut-off Wave is over: the changes of the queue that waited for its end are made now (worfy-polish ticket 315).
        await this.applyEdits(run)
        return await this.takeOrWait(run, model, { override: false, autoApproval })
      } catch (error) {
        await this.refuse(run, error)
        return this.state(projectId)
      }
    } finally {
      this.starting.delete(projectId)
    }
  }

  /**
   * The Orchestrator for a continued Run, as start() takes it: waited for while busy, else made unattended at once and
   * the run begins (take, go). Answers the run's state; a failure leaves the Run cut off with its reason (refuse).
   */
  private async takeOrWait(run: Run, model: WorkflowModel, facts: RunFacts): Promise<AutopilotState> {
    const projectId = run.projectId
    // A quit or a Force stop while the Run's first lines were written: its own step ends the run.
    if (this.quitting || run.cycle.phase === 'stopped') return this.state(projectId)
    const busy = this.deps.orchestrators.busy?.(projectId) ?? null
    if (busy !== null) {
      await this.waitForOrchestrator(run, busy, facts)
      return this.snapshot(run)
    }
    const deactivate = this.activateApproval(run)
    let view: OrchestratorView | null
    try {
      view = await this.deps.orchestrators.setUnattended(projectId, true, this.runLaunchApproval(projectId))
    } catch (error) {
      const late = this.deps.orchestrators.busy?.(projectId) ?? null
      if (late !== null && !this.quitting && !endedMeanwhile(run)) {
        deactivate()
        await this.waitForOrchestrator(run, late, facts)
        return this.snapshot(run)
      }
      await this.refuse(run, error)
      return this.state(projectId)
    }
    // A Stop or the quit while the Orchestrator opened has ended the run, which had not taken it: a person gets it back.
    // The quit closes it with every Session.
    if (endedMeanwhile(run)) {
      if (!this.quitting) await this.giveBackUntaken(projectId)
      return this.state(projectId)
    }
    run.taken = true
    try {
      if (!(await this.take(run, model, view, null))) {
        await run.ended
        return this.state(projectId)
      }
    } catch (error) {
      await this.refuse(run, error)
      return this.state(projectId)
    }
    this.starting.delete(projectId)
    this.publish(projectId)
    void run.enqueue(() => this.go(run, model.tickets))
    return this.snapshot(run)
  }

  /** The Orchestrator a run asked for and never took (takeOrWait) goes back to a person. */
  private async giveBackUntaken(projectId: string): Promise<void> {
    try {
      await this.deps.orchestrators.setUnattended(projectId, false)
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not give the Orchestrator back`, error)
    }
  }

  /**
   * The marks a cut-off Run gets now (worfy-continuity ticket 07): the Tickets of its cut-off Wave, or left out of it for a background task, with such calls (heldOf) that
   * have no open mark yet and were not given back by Checked, include since — that is the person's word, and the
   * calls read are the same — and that are not done by now, each with its calls as the journal keeps a command (journalCommand: secrets hidden).
   */
  private async freshMarks(projectId: string, root: string, cut: CutOffRun, model: WorkflowModel): Promise<SideEffectsMark[]> {
    const checkpoint = cut.checkpoint
    const skip = new Set([
      ...checkpoint.unknownSideEffects.filter((mark) => mark.epic === checkpoint.epic).map((mark) => Number(mark.ticket)),
      ...checkpoint.included.filter((each) => each.epic === checkpoint.epic).map((each) => Number(each.ticket)),
    ])
    const home = homedir()
    return (await this.heldOf(projectId, root, cut, model))
      .filter((held) => !skip.has(held.ticket) && !closedIn(model.tickets, checkpoint.epic, held.ticket))
      .map((held) => ({ epic: checkpoint.epic, ticket: held.ticket, actions: held.actions.map((action) => journalCommand(action, home)) }))
  }

  /**
   * At the start of the app (worfy-polish ticket 535): what the Project's runs left on each Epic goes into its state (withLeft),
   * so the button of an Epic with nothing but such Tickets is active after a restart too. Not over a state of this launch.
   */
  private rememberLeft(projectId: string, left: LeftOver[]): void {
    if (!this.ranHere(projectId)) this.left.set(projectId, left)
  }

  /** Whether a run of the Project goes on or has stopped in this launch: its state says what is left, not the journals of before. */
  private ranHere(projectId: string): boolean {
    return this.runs.has(projectId) || (this.last.get(projectId)?.epic ?? null) !== null
  }

  /**
   * At the start of the app (worfy-continuity ticket 07): the marks of Unknown side effects the Project's last Run left
   * open, when it is not cut off, go into its stopped state, so the Tickets keep their mark and toast after a restart.
   * Nothing when there is none, or when the Project already has a state of this launch.
   */
  private rememberMarks(projectId: string, checkpoint: RunCheckpoint): AutopilotState {
    const marks = marksOf(checkpoint)
    if (marks.length === 0 || this.ranHere(projectId)) return this.state(projectId)
    this.revision += 1
    this.last.set(projectId, this.atRest(projectId, checkpoint, { resumable: checkpoint.resumable.map(Number), ...marksField(marks) }))
    this.publish(projectId)
    return this.state(projectId)
  }

  /**
   * Checked, include (worfy-continuity ticket 07): the person gives back a Ticket left to them for Unknown side
   * effects. `side-effects-checked` goes to the journal of the Run that holds the mark, and the mark goes. A Run that
   * goes on takes the Ticket in its next Wave (the cycle's `include`); a stopped one, or the last Run's state after a
   * restart, leaves it resumable for the next Run of the Epic. The Ticket is given back by the claim it has at the press: no
   * watch may have read it since the person claimed it, so the statuses are read first, and that of the Ticket goes to the
   * journal before the line (worfy-polish ticket 511). Nothing when no mark names the Ticket; a workflow that cannot be read, or
   * a journal that cannot be written, keeps the mark, with the error in `message`. Answers the state.
   */
  async includeChecked(projectId: string, epic: string, ticket: number): Promise<AutopilotState> {
    const named = (mark: Pick<SideEffectsMark, 'epic' | 'ticket'>): boolean => mark.epic === epic && mark.ticket === ticket
    const run = this.runs.get(projectId)
    if (run !== undefined) {
      if (!run.marks.some(named) || run.journal === null) return this.state(projectId)
      // In the run's order, as every read of the statuses: an older one never follows a newer one.
      if (run.running) await run.enqueue(() => this.includeInRun(run, epic, ticket))
      else await this.includeInRun(run, epic, ticket)
      // The run was over by then: its journal and its last state are those of a Run that has ended.
      if (run.done && run.marks.some(named) && this.runs.get(projectId) !== run) return this.includeChecked(projectId, epic, ticket)
      this.publish(projectId)
      return this.state(projectId)
    }
    const before = this.last.get(projectId)
    if (before?.run === undefined || !(before.unknownSideEffects ?? []).some(named)) return this.state(projectId)
    let status: { read: TicketStatusRead; unread: boolean } | null = null
    let refusal: string | null = null
    try {
      const model = await this.deps.workflow(this.deps.projectRoot(projectId))
      if (model.error !== null) throw new Error(`Cannot read the workflow: ${model.error.message}`)
      status = statusIn(model.tickets, epic, ticket)
      const journal = await this.reopen(before.run)
      for (const fields of status === null ? [] : statusLine(ticket, status.read, status.unread)) await journal.append(fields, epic)
      await journal.append({ kind: 'side-effects-checked', ticket: ticketNumber(ticket) }, epic)
    } catch (error) {
      refusal = messageOf(error)
    }
    const last = this.last.get(projectId) ?? before
    const refused = this.lastRefusal.get(projectId)
    const shows = refused !== undefined && refused.shown === last.message
    if (refusal !== null) {
      const { text } = includeRefusal(epic, ticket, refusal)
      this.lastRefusal.set(projectId, { epic, ticket, shown: text, before: shows ? refused.before : last.message })
      this.last.set(projectId, { ...last, message: text })
      this.publish(projectId)
      return this.state(projectId)
    }
    const marks = (last.unknownSideEffects ?? []).filter((mark) => !named(mark))
    const rest: AutopilotState = { ...last, resumable: epic === last.epic ? [...new Set([...last.resumable, ticket])].sort((a, b) => a - b) : last.resumable }
    delete rest.unknownSideEffects
    if (shows && named(refused)) rest.message = refused.before
    this.last.set(projectId, { ...rest, ...marksField(marks) })
    if (epic !== last.epic) this.left.set(projectId, leftWith(this.left.get(projectId) ?? [], epic, ticket, claimIn(status)))
    this.includeInNext(projectId, epic, ticket, status)
    this.publish(projectId)
    return this.state(projectId)
  }

  /** "Checked, include" in a run whose journal is open; the mark stays when the workflow cannot be read or the journal not written. */
  private async includeInRun(run: Run, epic: string, ticket: number): Promise<void> {
    const named = (mark: Pick<SideEffectsMark, 'epic' | 'ticket'>): boolean => mark.epic === epic && mark.ticket === ticket
    // Pressed twice, or the last line of the quit is written: nothing more goes to this journal here.
    if (!run.marks.some(named) || run.journal === null || run.sealed) return
    let claim: string | undefined
    try {
      const model = await this.freshModel(run)
      if (typeof model === 'string') throw new Error(model)
      const lines = epic === run.epic ? statusChanges(run, model.tickets) : []
      const status = statusIn(model.tickets, epic, ticket)
      claim = claimIn(status)
      // Also when the run knows it: the read of a start writes no line (statusChanges).
      if (!lines.some((line) => line.kind === 'ticket-status' && Number(line.ticket) === ticket)) lines.push(...(status === null ? [] : statusLine(ticket, status.read, status.unread)))
      for (const fields of lines) await run.journal.append(fields, epic)
      await run.journal.append({ kind: 'side-effects-checked', ticket: ticketNumber(ticket) }, epic)
    } catch (error) {
      run.refusal = includeRefusal(epic, ticket, messageOf(error))
      return
    }
    if (run.refusal !== null && named(run.refusal)) run.refusal = null
    run.marks = run.marks.filter((mark) => !named(mark))
    if (epic !== run.epic) {
      run.left = leftWith(run.left, epic, ticket, claim)
      return
    }
    run.checkedIn.add(ticket)
    run.claims.give(ticket)
    if (run.running) await this.feed(run, { type: 'include', ticket })
    else run.givenBack = [...new Set([...run.givenBack, ticket])]
  }

  /**
   * The same answer for the run that took the mark over from the last one meanwhile (worfy-polish ticket 495): one that
   * starts from another machine, whose Orchestrator is still opening, or that went on while the journal was written. Its
   * journal gets no line: it is read after that of the Run before, which has it. That holds until its first Wave. When the
   * line is written after that Wave and the run is stopped, by a Force stop say, before it takes the Ticket in a next one,
   * a start that reads the journals neither takes the Ticket along nor shows its mark.
   */
  private includeInNext(projectId: string, epic: string, ticket: number, status: { read: TicketStatusRead; unread: boolean } | null): void {
    const next = this.starting.get(projectId)?.run ?? this.runs.get(projectId)
    if (next === undefined) return
    next.marks = next.marks.filter((mark) => mark.epic !== epic || mark.ticket !== ticket)
    next.checkedAtStart.add(`${epic}/${ticket}`)
    if (next.epic !== epic) {
      next.left = leftWith(next.left, epic, ticket, claimIn(status))
      return
    }
    next.checkedIn.add(ticket)
    if (status !== null) next.claims.read(ticket, status.read, status.unread)
    next.claims.give(ticket)
    next.cycle = step(next.cycle, { type: 'include', ticket }).state
  }

  /** deps.heldTickets over the cut-off Wave of `cut` and the Tickets it left out; none without it, without a Ticket of either, or when it throws. */
  private async heldOf(projectId: string, root: string, cut: CutOffRun, model: WorkflowModel): Promise<HeldTicket[]> {
    const read = this.deps.heldTickets
    const checkpoint = cut.checkpoint
    if (read === undefined || checkpoint.inWork.length + checkpoint.held.length === 0) return []
    // The cut-off Wave's `wave-started` in the Epic the Run is on: the SDK session it went to, and when it began.
    const waveLine = cut.events.findLast(
      (event): event is Extract<JournalEvent, { kind: 'wave-started' }> => event.kind === 'wave-started' && event.epic === checkpoint.epic && event.wave === checkpoint.wave,
    )
    try {
      return await read({
        root,
        run: checkpoint.run,
        epic: checkpoint.epic,
        vendor: checkpoint.vendor,
        session: waveLine?.session ?? null,
        startedAt: waveLine === undefined ? null : Date.parse(waveLine.at),
        tickets: checkpoint.inWork.map(Number),
        leftOut: checkpoint.held.map(Number),
        workflow: bindingWorkflowOf(model),
      })
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read the external calls of the cut-off Wave; no Ticket is held`, error)
      return []
    }
  }

  /**
   * The run begins its cycle once it has its Orchestrator: a continued Run's wait cut off by the restart goes on to its
   * until first (worfy-continuity ticket 06) — a wait before the Wave, which a Stop ends at once; any other run, and one
   * whose wait is over or has no until, gets `start`. A Session taken over with the tasks a stopped run left alive in it:
   * one of them may work on a Ticket that run left, so none goes along until they have ended (Run.held).
   */
  private async go(run: Run, tickets: WorkflowModel['tickets']): Promise<void> {
    const wait = run.restoredWait
    run.restoredWait = null
    // A Stop or the quit came first: no wait begins.
    if (run.cycle.phase !== 'starting' || run.cycle.suspended === true) return
    this.holdForTasks(run)
    const until = wait === null || wait.until === null ? Number.NaN : Date.parse(wait.until)
    if (wait !== null && Number.isFinite(until) && until > this.now()) {
      if (wait.kind === 'limits' && run.limits !== null) return this.limitsRestored(run, run.limits, until, wait)
      this.waitRestored(run, restoredCause(wait.kind), until)
      return
    }
    await this.feed(run, { type: 'start', tickets, resume: oursOf(run, run.resume) })
  }

  /**
   * The wait for the Limits a continued Run goes on with (go, worfy-polish ticket 315): the run's own LimitsWait, as it
   * began — keep-awake let go while it is far, the countdown, Auto-continue turned off, also while the app was closed.
   * The cycle stays `starting`, and at `until` it starts (resume): the turn the Limits refused is gone with its Session.
   */
  private async limitsRestored(run: Run, wait: LimitsWait, until: number, was: NonNullable<RunCheckpoint['waiting']>): Promise<void> {
    // A journal of before the ticket has the window only as the refusal named it. A passing 429 has none.
    if (was.rateLimited === true) wait.restore(null, false, true)
    else {
      const hit = run.continuedFrom?.events.findLast((event) => event.kind === 'limits-hit')
      wait.restore(was.window ?? hit?.window ?? null, was.far === true, false, null, hit === undefined ? null : Date.parse(hit.at))
    }
    this.sleepUntil(run, wait, until)
    await this.farWaitDropped(run)
  }

  /** Any other wait a continued Run goes on with (go): the cycle stays `starting`, and at `until` it starts (boundaryResume). */
  private waitRestored(run: Run, cause: BoundaryCause, until: number): void {
    this.cancelBoundary(run)
    run.boundaryIds += 1
    const id = run.boundaryIds
    const limits = this.deps.limits
    const schedule = limits?.schedule ?? wallTimer(limits?.now ?? Date.now)
    const cancel = schedule(until, () => void run.enqueue(() => this.boundaryResume(run, id)))
    // What the continuation said of the queue (leftOutText) stays beside the wait, and after it.
    const before = run.message
    const text = before === null ? restoredWaitText(until) : `${before}. ${restoredWaitText(until)}`
    run.boundary = { id, until, cause, text, cancel, restored: true, ...(before === null ? {} : { before }) }
    run.message = text
    this.publish(run.projectId)
  }

  /**
   * Stops every run with `app-quit`; settles once they have all stopped. Stopped runs still waiting
   * for their Orchestrator's background tasks journal them as killed and release keep-awake. The app's quit no
   * longer stops runs (worfy-continuity ticket 04): it suspends them (suspendAll, recordQuit); tests end their
   * runs with this.
   */
  async stopAll(): Promise<void> {
    this.quitting = true
    await Promise.all([
      ...[...this.runs.values()].map(async (run) => {
        run.rush()
        await run.enqueue(() => this.feed(run, { type: 'stop', reason: 'app-quit' }))
        await run.ended
      }),
      ...[...this.lingering].map((quit) => quit()),
    ])
  }

  /**
   * Step 1 of the app's quit (src/main/quit-grace.ts, worfy-continuity ticket 04): every running run is
   * suspended where it is — its cycle gets `suspend`, so no Wave and no continuation goes from now on — and its
   * timers stop: the Limits, a retry, the wait before a Wave, the settle, the tasks' and the hung turn's limits.
   * The wait it was in is kept for its `run-suspended`. A start not yet under way is refused (QUITTING_MESSAGE).
   * The run's Session is not touched: the coordinator lets its external calls end, then halts every Session.
   */
  suspendAll(): void {
    this.quitting = true
    for (const run of this.runs.values()) if (run.running) this.suspend(run)
  }

  private suspend(run: Run): void {
    if (run.cycle.suspended === true || run.cycle.phase === 'stopped') return
    // The end of the run goes on without gh (lastPrs) from now on.
    run.rush()
    run.suspendedWait = this.waitNow(run)
    run.cycle = step(run.cycle, { type: 'suspend' }).state
    this.stopTimers(run)
  }

  /** The wait the run is in now, as `run-suspended` names it: the Limits, a retry, the budget or the Start window; null when none. */
  private waitNow(run: Run): { kind: RunWaitKind; until: string | null } | null {
    const iso = (at: number): string => new Date(at).toISOString()
    const limits = run.limits?.until ?? null
    if (limits !== null) return { kind: 'limits', until: iso(limits) }
    const retry = run.retry?.until ?? null
    if (retry !== null) return { kind: 'retry', until: iso(retry) }
    const boundary = run.boundary
    if (boundary !== null) return { kind: boundaryKind(boundary.cause), until: iso(boundary.until) }
    return null
  }

  /**
   * Step 3 of the app's quit, before the halt (src/main/quit-grace.ts): each stopped run still waiting for its
   * Orchestrator's background tasks journals the tasks alive now as killed (`tasks-killed`, ADR-0029) and lets
   * keep-awake go. It has to come first: the halt closes the Session, and a close the run sees on its own reads as
   * `orchestrator-returned`. Settles once every line is written.
   */
  async recordKilled(): Promise<void> {
    this.quitting = true
    await Promise.all([...this.lingering].map((quit) => quit()))
  }

  /**
   * Step 4 of the app's quit (src/main/quit-grace.ts): each run suspended by suspendAll writes `run-suspended` with
   * `cause` — the Wave in work and its Tickets still in work, the wait it was in — as the last line of its journal,
   * lets keep-awake and the run's policy go and is over in this app, the Orchestrator left as it is (closed with
   * every Session). A stopped run still waiting for its Orchestrator's background tasks — after a shutdown of the
   * system, which skips the halt and so recordKilled — journals them as killed (`tasks-killed`, ADR-0029). Settles
   * once every line is written.
   *
   * Windows may end worfy as soon as the listener of a window's `session-end` returns (worfy-polish ticket 611): after its
   * shutdown the lines are written synchronously, all of them before the first await. macOS and Linux wait for worfy.
   */
  async recordQuit(cause: SuspendCause): Promise<void> {
    this.quitting = true
    if (cause === 'shutdown' && (this.deps.platform ?? process.platform) === 'win32') {
      this.atOnce = true
      // Also what a run has on its way already, its `run-stopped` say.
      for (const run of this.runs.values()) run.journal?.writeAtOnce?.()
    }
    await Promise.all([...[...this.runs.values()].filter((run) => run.running).map((run) => this.suspendEnd(run, cause)), ...[...this.lingering].map((quit) => quit())])
  }

  private async suspendEnd(run: Run, cause: SuspendCause): Promise<void> {
    // Cut off again a moment ago: its journal says so, and it was never under way.
    if (run.refused !== null) return run.refused
    if (run.sealed) return
    this.suspend(run)
    const read = cause !== 'shutdown' && (await this.readAtQuit(run))
    // What has ended the run during that read has written its line.
    if (run.refused !== null) return run.refused
    if (run.sealed) return
    const { wave, tickets } = this.waveInWork(run)
    // A Run a person stopped ends here, whatever its Stop still waited for: it is not to go on after the start.
    const line = run.stopLine ?? (this.asksToStop(run) ? this.endAsked(run) : this.write(run, { kind: 'run-suspended', cause, wave, tickets, wait: run.suspendedWait, ...(read ? { read } : {}) }))
    run.sealed = true
    await line
    this.leaveWait(run)
    // No give-back: the Orchestrator closed with every Session, and a start after the quit continues the run.
    await this.release(run, false)
    this.noteDuration(run, null)
    this.over(run)
  }

  /**
   * The statuses once more, after the halt has stopped the Session of the Wave in work and before `run-suspended`: a claim
   * the Wave made in the grace of the quit, when the run reads nothing more, goes to the journal, and one made after it is
   * somebody's (`read` of that line; worfy-polish ticket 511). False when they could not be read, or not within QUIT_READ_MS,
   * or a Ticket of the Wave does not read: then the run takes its Tickets whoever claims them (claims.ts). Not read
   * where no Wave is in work: what nobody of the run works on it has by the claim read before.
   */
  private async readAtQuit(run: Run): Promise<boolean> {
    if (!inWave(run.cycle) || run.gateQueue !== null || run.stopLine !== null || this.asksToStop(run)) return false
    const model = await this.within(QUIT_READ_MS, () => this.freshModel(run), 'Cannot read the workflow in time')
    if (typeof model === 'string') {
      console.warn(`[autopilot] ${run.projectId}: the quit goes on without the statuses of its Wave: ${model}`)
      return false
    }
    const changed = statusChanges(run, model.tickets)
    for (const fields of [...changed, ...unreadClaims(run, run.cycle.tickets, changed)]) await this.write(run, fields)
    return run.cycle.tickets.every((num) => stateOf(run, num) !== null)
  }

  /** The run is over in this app: its last state is kept and published. */
  private over(run: Run): void {
    run.stoppedAt = Date.now()
    run.done = true
    if (this.runs.get(run.projectId) === run) this.runs.delete(run.projectId)
    this.left.set(run.projectId, run.left)
    if (run.refusal !== null) this.lastRefusal.set(run.projectId, { ...run.refusal, shown: shownMessage(run, run.refusal), before: shownMessage(run, null) })
    this.last.set(run.projectId, this.snapshot(run))
    this.publish(run.projectId)
    run.finish()
  }

  /** Whether a person asked the run to stop, by Stop, Force stop or Cancel, whether or not its step has run. */
  private asksToStop(run: Run): boolean {
    return run.stopRequested || run.forceRequested || run.cancelRequested !== null
  }

  /**
   * The `run-stopped` of a run a person stopped and the app's quit overtook (worfy-polish ticket 315), or the refusal of
   * its continuation did (ticket 323, endRefused): the reason its
   * Stop would have ended it with, and after a Force stop the Tickets of the Wave; or the reason its cycle has already
   * stopped with, when the last reads of the end were still under way.
   */
  private endAsked(run: Run): Promise<void> {
    const cycle = { ...(run.beforeRefusal ?? run.cycle) }
    delete cycle.suspended
    const { state, effects } = step(cycle, { type: 'stop', reason: run.wait !== null ? 'start-cancelled' : run.forceRequested ? 'user-force-stop' : (run.cancelRequested ?? 'user-stop') })
    run.cycle = state
    const tickets = effects.find((effect) => effect.kind === 'stopped')?.tickets
    if (state.reason === 'user-force-stop') run.interrupted = tickets ?? []
    const reason = state.reason ?? 'user-stop'
    return this.write(run, { kind: 'run-stopped', reason, ...stoppedTickets(run, reason, tickets), ...heldField(run), ...actualField(run) })
  }

  /**
   * The Wave in work in the run's Epic, for `run-suspended`: its number (0 before the first) and its Tickets not
   * `done` or `blocked` by the last read of their statuses; no Tickets between Waves, but those whose continuation has
   * not gone (waitingContinuation).
   */
  private waveInWork(run: Run): { wave: number; tickets: string[] } {
    const cycle = run.cycle
    if (cycle.wave === 0 || run.gateQueue !== null) return { wave: cycle.wave, tickets: [] }
    const held = !inWave(cycle) ? waitingContinuation(run) : cycle.phase === 'settling' ? (cycle.holding ?? cycle.tickets) : cycle.tickets
    const left = held.filter((num) => {
      const key = run.statuses.get(num)
      const state = key === undefined ? null : (JSON.parse(key) as [TicketStatusState | null])[0]
      return state !== 'done' && state !== 'blocked'
    })
    return { wave: cycle.wave, tickets: left.map(ticketNumber) }
  }

  private async unwatch(run: Run, unwatch: () => Promise<void> | void): Promise<void> {
    try {
      await unwatch()
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: a cleanup failed`, error)
    }
  }

  /**
   * Whether any run goes on, or a stopped one still waits for its Orchestrator's background tasks:
   * the app's quit journals those tasks as killed (recordKilled), so "Restart when idle" waits for them.
   */
  anyRunning(): boolean {
    return this.starting.size > 0 || this.lingering.size > 0 || [...this.runs.values()].some((run) => run.running)
  }

  private subscribe(run: Run): void {
    if (run.limits !== null) run.cleanups.push(run.limits.watch((sessionId) => run.session !== null && sessionId === run.session.id))
    const unobserve = this.deps.retry?.observe?.(() => void run.enqueue(async () => void (await this.farWaitDropped(run))))
    if (unobserve !== undefined) run.cleanups.push(unobserve)
    run.unobserveSession = this.deps.registry.observe((sessionId, event) => {
      if (run.session === null || sessionId !== run.session.id) return
      // The guard's refusals since the last read go into the Journal (worfy-harness-guarantees ticket 10).
      if (event.type === 'result' || event.type === 'background_tasks') void this.readGuardLogs(run)
      this.onEvent(run, event)
      // During a far Limits wait (worfy-retry ticket 05): a turn or a task that starts takes keep-awake
      // back, and the end of the last task lets it go. The end of a turn decides in the run's order:
      // passed() keeps it, a refusal waits again (waitForLimits).
      // A continued run that waits before its first Wave has no turn of its own: its wait outlives a person's turn,
      // and keep-awake goes again with that turn's end (limitsRestored).
      if (run.asleep || (run.limits?.until != null && (event.type === 'background_tasks' || run.cycle.phase === 'starting'))) this.holdAwake(run)
    })
    run.cleanups.push(
      () => run.unobserveSession(),
      // The refusals of the run's last moments, before it lets its Session go.
      () => this.readGuardLogs(run),
      this.deps.registry.observeInput((session, what) => {
        if (session !== run.session) return
        void run.enqueue(() => this.write(run, { kind: 'human-input', source: 'worfy', what }))
      }),
    )
  }

  private onEvent(run: Run, event: AgentEvent): void {
    switch (event.type) {
      case 'prompt':
        run.turns += 1
        run.limits?.turnStarted()
        run.retry?.turnStarted()
        if (run.sending) run.promptsWhileSending.set(run.turns, event.text)
        else if (run.waveTurn === null && run.wavePrompt !== null && event.text === run.wavePrompt) {
          run.waveTurn = run.turns
          run.claims.work(run.queued)
          run.queued = []
        }
        return
      case 'result': {
        // Which turn ended is known now, in the order of the Session's events; whether it is the
        // Wave's is decided in the run's order, once the Wave's own sending has been handled.
        const turn = run.turns
        const message = event.error ?? (event.isError ? event.text : null)
        // Whether the Limits refused the turn is known now, from the Limits status of this turn.
        const hit = run.limits?.hitOf({ isError: event.isError, interrupted: event.interrupted, message }) ?? null
        // And how the turn failed, with its external calls, for Auto-continue (worfy-retry ticket 04).
        const failure: TurnFailure = run.retry === null ? { kind: 'none' } : turnFailureKind({ vendor: run.vendor, isError: event.isError, interrupted: event.interrupted, error: message, terminalReason: event.terminalReason })
        const actions = failure.kind === 'transient' ? (run.retry?.actions() ?? []) : []
        // The background tasks the turn left alive, as of its end: a task that ends later starts a
        // turn of its own (its task-notification), and that turn's result judges the Wave.
        const tasks = this.liveTasks(run).length
        void run.enqueue(async () => {
          // Before its first Wave no turn is the run's: a person's, interrupted or not, does not end a wait it goes on with.
          if (run.cycle.phase === 'starting') return
          // A turn ahead of the Wave that finished normally after an Interrupt still leaves the
          // queue held: the Wave waits in it until a person resumes, so the run stops as interrupted.
          const held = run.endsWave(turn) ? null : this.waveHeld(run)
          const interrupted = event.interrupted || held === 'interrupted'
          if (held === 'held' && !interrupted) return this.waveNotSent(run)
          if (!run.endsWave(turn) && !interrupted) return
          // The answer of a turn of the Wave, for run-stopped (ADR-0033).
          if (run.endsWave(turn) && event.text !== null && event.text.trim() !== '') run.lastText = clipLastText(event.text)
          if (hit !== null && !interrupted) return this.limitsHit(run, hit, message)
          // A turn of the Wave that was not refused ends any wait (a person's turn during it, too).
          // A wait it ends gets its `resumed`, so the journal shows where the wait stopped and
          // the Wave's duration does not count the rest of the Wave as waiting (wave-duration.ts).
          const waiting = run.limits?.until != null
          run.limits?.passed()
          this.holdAwake(run)
          run.turnMayCome = false
          if (waiting) await this.write(run, { kind: 'resumed' })
          const retried = await this.retryTurn(run, { failure, actions, interrupted, message })
          if (retried.waits) return
          return this.readAndFeed(run, 'stop', (tickets) => ({
            type: 'turn-ended',
            isError: event.isError,
            interrupted,
            message: retried.message === '' ? null : retried.message,
            tickets,
            tasks,
            // The Session as it is now, after the fresh read: a turn may have started since.
            idle: run.session?.state === 'idle',
          }), 'claims')
        })
        return
      }
      case 'state':
        if (event.state === 'busy') void run.enqueue(() => this.feed(run, { type: 'busy' }))
        else if (event.state === 'error') void run.enqueue(() => this.feed(run, { type: 'session-error', message: event.error ?? 'The Session failed' }))
        else if (event.state === 'closed') void run.enqueue(() => this.feed(run, { type: 'session-closed' }))
        return
      case 'queue':
        this.queueChanged(run, event.items)
        return
      case 'refused_dialog':
        void run.enqueue(() => this.write(run, refusedDialogLine(event, run.session?.id ?? null)))
        return
      case 'quiet':
        // The Session marked its turn quiet, or a sign of life ended the quiet: the limit of a hung turn follows it.
        this.hungTimer(run)
        return
      case 'auto_approval':
        // A decision is a sign of life of whoever asked: the limit of the tasks starts over at once, so a park
        // that just ended is not overtaken by that limit (worfy-auto-approve ticket 07).
        this.tasksTimer(run, true)
        run.decisions.push({ mode: event.mode, outcome: event.outcome })
        void run.enqueue(() => this.write(run, autoApprovalLine(event, run.session?.id ?? null, run.vendor)))
        return
      case 'background_tasks': {
        const tasks = event.tasks.map((task) => ({ ...task }))
        void run.enqueue(async () => {
          if (run.cycle.phase === 'stopped') return
          await this.write(run, { kind: 'background-tasks', tasks: journalTasks(tasks) })
          this.tasksTimer(run, true)
          this.publish(run.projectId)
        })
        return
      }
      default:
        run.retry?.observe(event)
        // A background task's output file, for a sign of life of a task that sends no events (worfy-polish ticket 61).
        if (event.type === 'tool_result') rememberTaskOutputs(run.taskOutputs, event.content)
        // Any other event of a task is a sign of life: the limit starts over.
        if (isTaskEvent(event)) void run.enqueue(() => this.tasksTimer(run, true))
        return
    }
  }

  /**
   * Reads the workflow model fresh and feeds the cycle an event made of its Tickets. A read that
   * fails after a turn stops the run (`onError: 'stop'`): without it the end of the Wave cannot be
   * told. After a workflow change it is skipped: the next change reads again. After a wait before a Wave
   * (`after-wait`) it stops the run too, but a click made meanwhile decides first, whether the read failed or not.
   * `statuses`: the changes of the Tickets' statuses go to the journal first (ticket-status), and with them whose each Ticket
   * is. `claims`, at the end of a Wave, whose own claim is to be known before `wave-finished`: only those of a claimed Ticket;
   * the watch says the others. `make` answers null: no event.
   */
  private async readAndFeed(run: Run, onError: 'stop' | 'after-wait' | 'ignore', make: (tickets: WorkflowModel['tickets']) => CycleEvent | null, statuses: 'all' | 'claims' = 'all'): Promise<void> {
    // A suspended run reads nothing more: the quit halts its turn, and its cycle takes no event.
    if (run.cycle.phase === 'stopped' || run.cycle.suspended === true) return
    let model: WorkflowModel
    try {
      model = await this.deps.workflow(run.root)
    } catch (error) {
      model = { root: run.root, epics: [], tickets: [], error: { code: 'failed', message: messageOf(error) }, branchErrors: [] }
    }
    if (onError === 'after-wait' && (run.stopRequested || run.rushed)) {
      // A Stop ends the run here; a Force stop or the quit by its own step behind this one (sendWave).
      if (run.stopRequested) await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
    if (model.error !== null) {
      console.warn(`[autopilot] ${run.projectId}: cannot read the workflow: ${model.error.message}`)
      if (onError !== 'ignore') {
        run.message = `Cannot read the workflow: ${model.error.message}`
        await this.feed(run, { type: 'workflow-error', message: run.message })
      }
      return
    }
    const told = statuses === 'all' ? model.tickets : model.tickets.filter((ticket) => STATUS_STATES[ticket.state] === 'claimed')
    for (const fields of statusChanges(run, told)) await this.write(run, fields)
    // Those left are of Tickets of other Epics; `claims` reads no done one, the watch says it.
    if (statuses === 'all') await this.closeMarks(run, model.tickets)
    run.read = model.tickets
    const event = make(model.tickets)
    if (event !== null) await this.feed(run, event)
  }

  /**
   * The marks of Unknown side effects whose Ticket is done in `tickets` go, of any Epic, each with its `done` line in the journal,
   * so that the next start does not read the mark there again (worfy-polish ticket 567).
   */
  private async closeMarks(run: Run, tickets: WorkflowModel['tickets']): Promise<void> {
    const closed = closedMarks(run.marks, tickets)
    run.marks = run.marks.filter((mark) => !closed.includes(mark))
    for (const mark of closed) for (const fields of closedLines(mark, tickets)) await this.write(run, fields, mark.epic)
  }

  /** The Tickets of a fresh read of the workflow model; none when it cannot be read (a Stop still goes). */
  private async freshTickets(run: Run): Promise<WorkflowModel['tickets']> {
    try {
      const model = await this.deps.workflow(run.root)
      if (model.error === null) return model.tickets
      console.warn(`[autopilot] ${run.projectId}: cannot read the workflow: ${model.error.message}`)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: cannot read the workflow`, error)
    }
    return []
  }

  /**
   * The Tickets given back by Checked, include as the cycle is to see them now, without one that is over for the run
   * (Claims.gone; a blocked one stays, for no Wave takes it before its claim is back), and the held ones (Run.held): with no
   * background task of the Session alive the next Wave takes them along too; with one alive no Wave does.
   */
  private weighHeld(run: Run): void {
    const others = (run.cycle.included ?? []).filter((num) => !run.claims.gone(num) && !run.held.has(num))
    if (run.held.size === 0 && others.length === (run.cycle.included ?? []).length) return
    setIncluded(run, this.liveTasks(run).length > 0 ? others : [...others, ...run.held])
  }

  /** Whether no background task holds the held Tickets any more, and the Wave the cycle decided on leaves one out: weighHeld counted one alive. */
  private heldFree(run: Run): boolean {
    return this.liveTasks(run).length === 0 && [...run.held].some((num) => run.cycle.included?.includes(num) !== true)
  }

  /**
   * The claimed Tickets the next Wave would take along are held (Run.held) while a background task of the Session is alive;
   * not one a run over named Tickets leaves, nor one a person gave back by Checked, include (Run.checkedIn). Whether any was: the Wave is
   * then to be decided on again. So too when a task has started since weighHeld let the held ones go into the cycle's `included`.
   */
  private holdForTasks(run: Run): boolean {
    if (this.liveTasks(run).length === 0) return false
    const along = oursOf(run, [...run.resume, ...(run.cycle.included ?? [])]).filter((num) => run.cycle.named?.includes(num) !== false && !run.checkedIn.has(num))
    const holds = claimedOf(run, along)
    for (const num of holds) run.held.add(num)
    run.resume = run.resume.filter((num) => !run.held.has(num))
    return holds.length > 0
  }

  /**
   * The run ends for want of a Wave while Tickets are held (Run.held) for a task that still runs: `message` says which, and
   * for what task. A queue ends there too, for they are claimed (epicOutcome).
   */
  private sayHeld(run: Run): void {
    const live = this.liveTasks(run)
    const held = heldNow(run)
    if (held.length === 0 || live.length === 0) return
    const text = heldText(held, journalTasks(live))
    run.message = run.message === null ? text : `${run.message}. ${text}`
  }

  /** One cycle step and its effects, in order. */
  private async feed(run: Run, event: CycleEvent): Promise<void> {
    const before = run.cycle.phase
    this.weighHeld(run)
    const { state, effects } = step(run.cycle, event)
    run.cycle = state
    // No Ticket of the continuation that waited is left to send: the status line does not say `continuing` if the Wave waits again.
    if (event.type === 'wait-over' && state.asked === undefined) run.continuation = null
    // Now, not after the lines and the reads of the end: meanwhile a turn that ends would send the next one of the queue.
    if (state.phase === 'stopped' && before !== 'stopped') this.dropQueued(run)
    this.settleTimer(run, before)
    this.tasksTimer(run, false)
    this.hungTimer(run)
    for (const effect of effects) {
      switch (effect.kind) {
        case 'send-wave':
          // One closed during the wait is out of worfy's line about the continuation and of the status (worfy-polish ticket 484).
          if (effect.continued !== undefined && run.continuation !== null && state.asked?.kind === 'continue') {
            run.continuation = { ...run.continuation, tickets: effect.continued, attempt: state.asked.continuation.attempt }
          }
          // The gate queue's turn ended and the Tickets changed meanwhile: the run still stops as it was going to.
          if (run.gateQueue !== null) await this.endGateQueue(run, null)
          else await this.sendWave(run)
          break
        case 'continue-tickets':
          await this.continueTickets(run, effect)
          break
        case 'set-aside':
          await this.setAside(run, effect)
          break
        case 'wave-started': {
          const sent = run.sent
          await this.journalHarness(run)
          const tickets = effect.tickets.map(ticketNumber)
          for (const num of effect.tickets) unhold(run, num)
          // Nobody works on those of a Wave in the Session's queue before its turn (onEvent).
          run.claims.work(effect.tickets.filter((num) => !run.queued.includes(num)))
          // A Wave without a continuation ends the last one: the status line stops saying `continuing`.
          if (effect.continuation === undefined) run.continuation = null
          // Their worktrees are the policy's roots from now on (worfy-auto-approve ticket 04).
          run.approval?.setWave(tickets, run.epic)
          run.waveStart = this.waveLine(run, { kind: 'wave-started', wave: effect.wave, tickets, ...(run.sentLimits === undefined ? {} : { limits: run.sentLimits }) })
          await this.write(run, {
            kind: 'wave-started',
            wave: effect.wave,
            tickets,
            ...(sent === null ? {} : { text: sent.text, skipped: sent.skipped.map((each) => ({ num: ticketNumber(each.num), state: each.state })) }),
            ...(run.sentLimits === undefined ? {} : { limits: run.sentLimits }),
            ...(run.session === null ? {} : { session: run.session.sdkId ?? run.session.id }),
            // The account of the Session the Wave goes to (worfy-accounts ticket 06).
            ...sessionAccountFields(run.session?.account),
            ...(effect.continuation === undefined ? {} : { continuation: effect.continuation }),
            ...heldField(run),
          })
          for (const num of effect.tickets) run.waveTickets.add(num)
          this.pollPrs(run)
          break
        }
        case 'wave-finished': {
          // The end of the gate queue's turn is not a Wave's.
          if (run.gateQueue !== null) break
          // A continuation ends with its Wave: the status line stops saying `continuing`.
          run.continuation = null
          this.noteDuration(run, null)
          const limits = await this.freshLimits(run)
          const fields = { kind: effect.kind, wave: effect.wave, tickets: effect.tickets.map(ticketNumber), ...(limits === undefined ? {} : { limits }) }
          this.countActual(run, this.waveLine(run, fields))
          await this.write(run, fields)
          // The end of a Wave: the edits of the queue made during it apply now (worfy-autopilot-queue ticket 14).
          await this.applyEdits(run)
          break
        }
        case 'stopping':
          await this.beginStopping(run, effect)
          break
        case 'session-error':
          run.message = effect.message
          await this.write(run, { kind: 'session-error', session: run.session?.id ?? null, message: effect.message })
          break
        case 'stopped': {
          if (run.gateQueue !== null) {
            await this.endGateQueue(run, effect)
            break
          }
          const stop = await this.moveOn(run, effect)
          if (stop === true) break
          // The last Epic of the queue waits for the owner: the state says the run's reason, not its cycle's.
          if (stop.reason !== effect.reason) run.cycle = { ...run.cycle, reason: stop.reason }
          if (!(await this.gateQueueTurn(run, stop))) await this.end(run, stop.reason, stop.tickets)
          break
        }
      }
    }
    if (run.cycle.phase !== 'stopped') this.publish(run.projectId)
  }

  /**
   * The run has no Wave to send (`no-ready-wave`, `blocked-tickets`, and `waits-owner` of the queue's last Epic,
   * worfy-autopilot-queue ticket 21): on the machine with `serve`
   * the Orchestrator first gets "Process gate queue", once per run, and `gate-queue` goes to the
   * journal (worfy-windows ticket 17). Its turn is followed as a Wave's without Tickets: the end of
   * the turn, background tasks, a Limits wait, a graceful Stop. Not after a Stop or on quit. Answers
   * whether the turn went; when it did not, the run stops now.
   */
  private async gateQueueTurn(run: Run, effect: { reason: AutopilotStopReason; tickets?: number[] }): Promise<boolean> {
    const gateQueue = this.deps.waves.autopilotGateQueue
    if (effect.reason !== 'no-ready-wave' && effect.reason !== 'blocked-tickets' && effect.reason !== 'waits-owner') return false
    if (gateQueue === undefined) return false
    const text = await gateQueue.call(this.deps.waves, run.projectId)
    // A Stop, a Force stop or the quit before the step, or while the role and the template were read.
    if (text === null || run.stopRequested || run.rushed || this.quitting || run.session === null) return false
    // The turn goes to the Orchestrator unattended, as a Wave does: the Vendor is asked first
    // (worfy-multi-vendor ticket 39). Refused: `session-error` with the reason, and the run stops with it.
    const refusal = await this.vendorRefusal(run)
    if (refusal === 'rushed' || run.stopRequested) return false
    if (refusal !== null) {
      run.message = refusal
      await this.write(run, { kind: 'session-error', session: run.session?.id ?? null, message: refusal })
      run.cycle = { ...run.cycle, phase: 'stopped', reason: 'session-error' }
      await this.end(run, 'session-error')
      return true
    }
    const saved = { reason: effect.reason, tickets: effect.tickets, lastText: run.lastText }
    run.cycle = { ...run.cycle, phase: 'turn', tickets: [], reason: null, inWork: [] }
    run.gateQueue = saved
    run.lastText = null
    // The journal and the `prompt` event have the text as the agent gets it: masked (worfy-prompt-privacy ticket 03).
    const masked = run.session.agentText?.(text) ?? text
    run.wavePrompt = messageText(masked, [])
    run.waveTurn = null
    run.sending = true
    run.promptsWhileSending.clear()
    try {
      await this.write(run, { kind: 'gate-queue', text: masked })
      // As send() masked it: the turn is found by the `prompt` event, which has that text (worfy-polish ticket 427).
      run.session.send(text, [], { ...ownOf(run), onText: (given) => (run.wavePrompt = messageText(given, [])) })
    } catch (error) {
      // The Session is gone: the run stops as it was going to.
      console.warn(`[autopilot] ${run.projectId}: could not send the gate queue to the Orchestrator`, error)
      await this.endGateQueue(run, null)
      return true
    } finally {
      run.sending = false
    }
    for (const [turn, prompt] of run.promptsWhileSending) {
      if (prompt !== run.wavePrompt) continue
      run.waveTurn = turn
      break
    }
    run.promptsWhileSending.clear()
    return true
  }

  /**
   * The gate queue's turn is over: the run stops with the reason it had before it (`stopped` null,
   * or another stop for want of a Wave), with the Wave's last answer; any other stop — a Stop, a
   * Force stop, an error, the Limits — stops it with its own reason.
   */
  private async endGateQueue(run: Run, stopped: { reason: AutopilotStopReason; tickets?: number[] } | null): Promise<void> {
    const saved = run.gateQueue
    if (saved === null) return
    run.gateQueue = null
    await this.write(run, { kind: 'gate-queue-finished' })
    const own = stopped !== null && stopped.reason !== 'no-ready-wave' && stopped.reason !== 'blocked-tickets' && stopped.reason !== 'no-progress'
    const reason = own ? stopped.reason : saved.reason
    const tickets = own ? stopped.tickets : saved.tickets
    if (!own) run.lastText = saved.lastText
    run.cycle = { ...run.cycle, phase: 'stopped', reason }
    await this.end(run, reason, tickets)
  }

  /** How many continuations a stuck Ticket gets in a run (AutopilotDeps.maxContinuations, MAX_CONTINUATIONS by default). */
  private ceiling(): number {
    return this.deps.maxContinuations ?? MAX_CONTINUATIONS
  }

  /**
   * Whether main is red now: `land`'s marker for the Project's repository (AutopilotDeps.mainRed). A read that
   * fails counts as not red: no marker is the usual answer, and the stuck Ticket then goes up the ladder.
   */
  private async mainIsRed(run: Run): Promise<boolean> {
    const read = this.deps.mainRed
    if (read === undefined) return false
    try {
      return (await read.call(this.deps, run.root)) != null
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read whether main is red`, error)
      return false
    }
  }

  /** Main is red: the run stops with `main-red`, or as the person asked with a Stop or a Force stop clicked while main was read. */
  private async stoppedOnRedMain(run: Run): Promise<boolean> {
    if (!(await this.mainIsRed(run))) return false
    if (run.stopRequested) await this.feed(run, { type: 'stop', reason: 'user-stop' })
    // The step of a Force stop or of the app's quit waits behind this one and ends the run with its own reason.
    else if (!run.rushed) await this.feed(run, { type: 'main-red' })
    return true
  }

  /** The Project's mode for the set-aside message; Full without the dep or when its read throws. */
  private async projectMode(run: Run): Promise<ProjectMode> {
    const read = this.deps.projectMode
    if (read === undefined) return 'full'
    try {
      return await read.call(this.deps, run.root)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read the Project's mode`, error)
      return 'full'
    }
  }

  /**
   * The cycle continues stuck Tickets (worfy-stuck-agents ticket 05): on a red main the run stops with `main-red`
   * and continues nothing; those left claimed go to the next run. Otherwise each Ticket gets its `ticket-continued` line, and the next Wave goes as
   * "Run wave" does after a Force stop: the stuck Tickets still in work join it as resumable (runWaveState), and
   * worfy's continuation line goes with its text. Its `wave-started` carries `continuation` (the cycle's).
   */
  private async continueTickets(run: Run, effect: Extract<CycleEffect, { kind: 'continue-tickets' }>): Promise<void> {
    const nums = effect.tickets.map((each) => each.num)
    // Before main is read: a red one stops the run with these Tickets still claimed and nobody at work on them, and its
    // run-stopped names them for the next run (cutOffWave; worfy-polish ticket 484).
    run.continuation = { tickets: nums, attempt: Math.max(...effect.tickets.map((each) => each.attempt)), of: effect.of, cause: effect.cause }
    // The statuses it was decided by, which the watch may not have said yet: what differs from them later is somebody's.
    const changed = statusChanges(run, run.read)
    changed.push(...unreadClaims(run, nums, changed))
    run.claims.leave(nums)
    for (const fields of changed) await this.write(run, fields)
    if (await this.stoppedOnRedMain(run)) return
    for (const each of effect.tickets) await this.write(run, { kind: 'ticket-continued', ticket: ticketNumber(each.num), attempt: each.attempt, of: effect.of, cause: effect.cause })
    run.resume = [...new Set([...run.resume, ...nums])]
    await this.sendWave(run)
  }

  /**
   * The cycle asks to set stuck Tickets aside (worfy-stuck-agents ticket 05): on a red main the run stops with
   * `main-red`. Otherwise each Ticket gets its `ticket-set-aside` line and the Orchestrator the message that
   * names the `ticket block … --waits owner` to run (setAsideText); worfy writes no status itself (ADR-0002).
   * The turn it starts ends as any turn of the Wave, with a fresh read of the workflow. A send that fails ends
   * the run as the Session's failure does.
   */
  private async setAside(run: Run, effect: Extract<CycleEffect, { kind: 'set-aside' }>): Promise<void> {
    if (await this.stoppedOnRedMain(run)) return
    // The continuations are over: the status line does not say `continuing` during the turn that sets the Ticket aside.
    run.continuation = null
    for (const num of effect.tickets) await this.write(run, { kind: 'ticket-set-aside', ticket: ticketNumber(num), cause: effect.cause, attempts: effect.attempts })
    const tool = this.deps.ticketTool?.()
    // The worktree branch each Ticket's claim was read from, so the message names where the block goes (worfy-polish 138).
    const branches = Object.fromEntries(
      (await this.freshTickets(run)).flatMap((ticket) => (ticket.epic === run.epic && effect.tickets.includes(ticket.num) && ticket.fromBranch ? [[ticket.num, ticket.fromBranch]] : [])),
    )
    const mode = await this.projectMode(run)
    const text = setAsideText({ epic: run.epic, tickets: effect.tickets, attempts: effect.attempts, cause: effect.cause, branches, mode, ...(tool === undefined ? {} : { ticketTool: tool }) })
    const session = run.session
    if (session === null || session.state === 'closed') {
      await this.feed(run, { type: 'session-closed' })
      return
    }
    try {
      session.send(text, [], ownOf(run))
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not ask the Orchestrator to set Tickets aside`, error)
      run.message = `Could not ask the Orchestrator to set Tickets aside: ${messageOf(error)}`
      await this.feed(run, { type: 'session-error', message: run.message })
    }
  }

  private async sendWave(run: Run): Promise<void> {
    let sent: AutopilotWaveResult
    // First: a Stop clicked while the usage is asked ends that wait at once and is seen below, and
    // the Wave does not go. A Stop clicked before asks nothing: no Wave line needs the answer.
    if (!run.stopRequested) run.sentLimits = await this.freshLimits(run, run.stopAsked)
    // The Run mode at the boundary: the window, the budget on the number just asked (ticket 41); not
    // weighed once a stop has come.
    const boundary = run.stopRequested || run.rushed ? null : await this.boundaryCheck(run)
    // Stop was clicked while the step that decided on this Wave ran (worfy-week ticket 18): the
    // Wave has not gone, so no Ticket was taken, and the run ends here. Checked before a Force stop
    // or the app's quit: a Stop clicked first ends the run with its own reason, and the stop step
    // queued behind this one finds it stopped.
    if (run.stopRequested) {
      await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
    // A Force stop or the app's quit came meanwhile, without a Stop: its stop step waits behind this
    // one and stops the run with its own reason; the Wave does not go.
    if (run.rushed) return
    if (boundary?.kind === 'never') {
      // No night of this window fits the Wave: the run stops rather than waiting every night (ticket 05).
      run.message = windowNeverFitsText(boundary.window, run.cycle.wave + 1, boundary.p90)
      await this.feed(run, { type: 'stop', reason: 'window-too-short' })
      return
    }
    if (boundary?.kind === 'window') {
      await this.windowWait(run, boundary)
      return
    }
    if (boundary?.kind === 'budget') {
      await this.budgetWait(run, boundary.decision)
      return
    }
    // Before every Wave after the run's first the Vendor is asked again (worfy-multi-vendor ticket 39):
    // an update of the Harness since the start turns Codex's hooks off. Refused: no Session starts, and
    // the run stops with the reason (waveRefused). A Stop clicked meanwhile ends the run as above.
    if (run.wavesSent > 0 && (await this.waveRefused(run))) return
    if (run.stopRequested) {
      await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
    // The last background task has ended since the cycle decided: it decides again before a new Session starts for this Wave.
    if (this.heldFree(run)) {
      await this.decideAgain(run)
      return
    }
    // Every Wave after the run's first goes to a new SDK session (worfy-throughput ticket 52), the first
    // Wave of a later Epic of the queue too (worfy-autopilot-queue ticket 14).
    const fresh = run.wavesSent > 0 && !run.turnMayCome && this.deps.harness() !== 'legacy' ? await this.newSession(run) : 'same'
    if (fresh === 'gone') return
    // A Stop, a Force stop or the quit while the new session started: the Wave does not go, as above.
    if (run.stopRequested) {
      await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
    if (run.rushed) return
    // A background task a person started while the run waited may work on a Ticket this Wave takes along: the cycle decides
    // again without it, on a fresh read (worfy-polish ticket 508). So it does with the Tickets held once the last task has
    // ended since it decided; that read says first whether somebody has claimed one anew (worfy-polish ticket 509).
    if (this.holdForTasks(run) || this.heldFree(run)) {
      await this.decideAgain(run)
      return
    }
    // A Wave the window let go without a duration to check says so while it runs (ticket 05).
    this.noteDuration(run, boundary?.kind === 'go' && boundary.unknownDuration ? unknownDurationText(run.cycle.wave + 1) : null)
    run.sending = true
    run.promptsWhileSending.clear()
    // Only the run's first Wave takes the interrupted Tickets along, and a continuation its stuck Tickets; a Ticket given
    // back by Checked, include goes with the next Wave the cycle sends (worfy-continuity ticket 07).
    const resume = oursOf(run, [...new Set([...run.resume, ...(run.cycle.included ?? [])])])
    run.resume = []
    run.checkedIn.clear()
    // The continuation the cycle asked goes as this Wave, with worfy's line about it (worfy-stuck-agents ticket 05).
    const continuation = run.cycle.asked?.kind === 'continue' ? run.continuation : null
    const lead = continuation === null ? undefined : continuationLine({ ...continuation, settleMinutes: (this.deps.settleMs ?? SETTLE_MS) / 60_000 })
    try {
      sent = await this.deps.waves.autopilotWave(run.projectId, run.epic, resume, fresh === 'fresh', run.cycle.named, lead, run.journal?.run)
      run.wavesSent += 1
    } catch (error) {
      run.message = messageOf(error)
      await this.feed(run, { type: 'send-failed', message: run.message })
      return
    } finally {
      run.sending = false
    }
    run.sent = sent
    run.lastText = null
    // Sent at once, its turn has started by now; queued, it starts with a later `prompt`.
    run.wavePrompt = messageText(sent.text, [])
    run.waveTurn = null
    for (const [turn, text] of run.promptsWhileSending) {
      if (text !== run.wavePrompt) continue
      run.waveTurn = turn
      break
    }
    run.promptsWhileSending.clear()
    run.queued = run.waveTurn === null ? claimedOf(run, resume) : []
    // Stop was clicked while "Run wave" was on its way: the cycle notes it now (phase `sending`), so
    // the Wave goes out stopping, ahead of any step queued behind this one.
    if (run.stopRequested && !run.cycle.stopping) await this.feed(run, { type: 'graceful-stop', tickets: await this.freshTickets(run) })
    await this.feed(run, { type: 'wave-sent', tickets: sent.tickets })
  }

  /** The cycle decides on the Wave once more, on a fresh read of the statuses. */
  private decideAgain(run: Run): Promise<void> {
    return this.readAndFeed(run, 'after-wait', (tickets) => ({ type: 'wait-over', tickets, resume: oursOf(run, run.resume) }))
  }

  /**
   * Whether the Vendor of the Orchestrator refuses the next Wave now (Orchestrators.unattendedRefusal,
   * worfy-multi-vendor ticket 39): Codex while the Harness's hooks are not approved in /hooks, or Codex
   * does not say. Refused: the run stops with `session-error` and the reason, which the journal keeps,
   * before any Session starts; answers true. A check that throws refuses too. A Force stop or the quit
   * does not wait for the answer: true, and their stop step ends the run.
   */
  private async waveRefused(run: Run): Promise<boolean> {
    const refusal = await this.vendorRefusal(run)
    if (refusal === 'rushed') return true
    if (refusal === null) return false
    run.message = refusal
    await this.feed(run, { type: 'session-error', message: refusal })
    return true
  }

  /**
   * Why the Vendor of the Orchestrator refuses an unattended turn now (Orchestrators.unattendedRefusal),
   * or null; a check that throws refuses with its error. `rushed`: a Force stop or the quit came first,
   * and the answer is not waited for.
   */
  private async vendorRefusal(run: Run): Promise<string | null | 'rushed'> {
    const check = this.deps.orchestrators.unattendedRefusal
    if (check === undefined) return null
    const asked = check.call(this.deps.orchestrators, run.projectId).then(
      (refusal) => ({ refusal }),
      (error: unknown) => ({ refusal: `Cannot check the Orchestrator's Vendor: ${messageOf(error)}` }),
    )
    const answer = await Promise.race([asked, run.rushing.then(() => null)])
    return answer === null ? 'rushed' : answer.refusal
  }

  /**
   * A new SDK session of the Orchestrator for the next Wave (worfy-throughput ticket 52). The run
   * follows no Session while the old one closes, so its end does not stop the run, then follows the
   * new one. Answers `fresh` when the Wave goes to a new session; `same` when the Orchestrator was not
   * free for it and the Wave goes to the current one; `gone` when the run has no Session left to
   * send to, and the cycle has been told. A Force stop or the quit does not wait for the new process
   * (as freshLimits): `gone`, with no Session followed, and their stop step ends the run.
   */
  private async newSession(run: Run): Promise<'fresh' | 'same' | 'gone'> {
    const old = run.session
    run.session = null
    const asked = this.deps.orchestrators.newUnattendedSession(run.projectId).catch((error: unknown) => {
      console.warn(`[autopilot] ${run.projectId}: could not start a new session of the Orchestrator`, error)
      return null
    })
    const view = await Promise.race([asked, run.rushing.then(() => 'rushed' as const)])
    if (view === 'rushed') return 'gone'
    if (view === null || view.sessionId === null) {
      run.session = old
      if (old !== null && old.state !== 'closed') return 'same'
      await this.feed(run, { type: 'session-closed' })
      return 'gone'
    }
    run.session = this.deps.registry.get(view.sessionId)
    followGuardLog(run)
    // What the new Session did before the run followed it: a start that failed or closed.
    if (run.session.state === 'error') {
      await this.feed(run, { type: 'session-error', message: view.error ?? 'The Session failed' })
      return 'gone'
    }
    if (run.session.state === 'closed') {
      await this.feed(run, { type: 'session-closed' })
      return 'gone'
    }
    return 'fresh'
  }

  /**
   * The Limits for a Wave's line: asked anew first when older than FRESH_USAGE_MS (deps.usage).
   * A failed ask is logged and the line takes what there is; undefined without deps.limits. Not
   * waited for once a Force stop or the app's quit has come (Run.rush), as the last PR read, nor
   * once `cutShort` settles (before "Run wave": the click on Stop). The ask cut short goes on, and
   * its answer reaches the Limits when it comes.
   */
  private async freshLimits(run: Run, cutShort?: Promise<void>): Promise<JournalLimits | undefined> {
    if (this.deps.limits === undefined) return undefined
    if (listsWindows(run.vendor)) return this.freshVendorLimits(run, cutShort)
    if (this.deps.usage !== undefined && !run.rushed) {
      try {
        await Promise.race([this.deps.usage.refresh(FRESH_USAGE_MS, undefined, run.projectId), run.rushing, ...(cutShort === undefined ? [] : [cutShort])])
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: could not ask the usage before a Wave's line`, error)
      }
    }
    return journalLimits(this.deps.limits.state(run.projectId))
  }

  /**
   * freshLimits on a Vendor other than Claude (worfy-multi-vendor ticket 38): its windows are read
   * anew first (deps.usage.refresh with the Vendor: one poll when none is known or one is older than
   * FRESH_USAGE_MS), cut short as the usage's ask is; a failed read is logged and the line takes what
   * there is.
   */
  private async freshVendorLimits(run: Run, cutShort?: Promise<void>): Promise<JournalLimits | undefined> {
    const wait = run.limits
    if (wait === null) return undefined
    if (this.deps.usage !== undefined && !run.rushed) {
      try {
        await Promise.race([this.deps.usage.refresh(FRESH_USAGE_MS, run.vendor, run.projectId), run.rushing, ...(cutShort === undefined ? [] : [cutShort])])
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: could not read the Limits of ${run.vendor} before a Wave's line`, error)
      }
    }
    return journalVendorLimits(run.vendor, wait.windowsOf(run.vendor))
  }

  /** The windows of the run's Vendor when it is not Claude, for the budget and the forecast (budget-window.ts); undefined on Claude. */
  private vendorLimits(run: Run): VendorLimits | undefined {
    if (!listsWindows(run.vendor)) return undefined
    return { vendor: run.vendor, windows: run.limits?.windowsOf(run.vendor) ?? this.deps.limits?.windows?.(run.vendor, run.projectId) ?? [] }
  }

  /** The Run mode a start that names none goes in: the default of Settings → Autopilot (AutopilotDeps.runSettings). */
  private defaultMode(): RunMode {
    if (this.deps.runSettings !== undefined) return this.deps.runSettings().mode
    return this.deps.budget?.settings().enabled === true ? 'budget-aware' : 'fastest'
  }

  /** The clock of the waits before a Wave: the Limits' when given (the test's), else the real one. */
  private now(): number {
    return (this.deps.limits?.now ?? Date.now)()
  }

  /**
   * The boundary of the next Wave by the Run mode (worfy-resource-planner ticket 05): Fastest lets
   * it go; Budget-aware weighs the budget even with its switch off; Start window asks the window,
   * then the budget only with its switch on. The journals are read once, for the window's p90 and
   * the budget both; a failed read leaves the window no duration and lets the budget go.
   */
  private async boundaryCheck(run: Run): Promise<Boundary> {
    if (run.mode === 'fastest') return { kind: 'go', unknownDuration: false }
    const runs = await this.recentRuns(run)
    let unknownDuration = false
    if (run.mode === 'start-window') {
      const window = this.deps.runSettings?.().window ?? DEFAULT_START_WINDOW
      const { p90 } = waveDurationP90(runs ?? [])
      const decision = windowDecision({ window, now: this.now(), p90 })
      if (decision.kind === 'never') return { kind: 'never', window, p90: decision.p90 }
      if (decision.kind === 'wait') return { kind: 'window', reason: decision.reason, until: decision.until, window, p90 }
      unknownDuration = decision.unknownDuration
    }
    const budget = await this.budgetCheck(run, runs, run.mode === 'budget-aware')
    return budget.kind === 'stop' ? { kind: 'budget', decision: budget } : { kind: 'go', unknownDuration }
  }

  /** The events of the Project's recent runs (deps.budget.runs); null without the dep, or when they cannot be read. */
  private async recentRuns(run: Run): Promise<readonly (readonly JournalEvent[])[] | null> {
    const deps = this.deps.budget
    if (deps === undefined) return null
    try {
      return await deps.runs(run.projectId)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read the journals for the boundary of the Wave; it is not held back by them`, error)
      return null
    }
  }

  /**
   * Whether the budget lets the next Wave go (budget.ts); `go` without deps.budget or deps.limits,
   * with the budget off unless `always` (Budget-aware), and when the journals could not be read
   * (`runs` null). The Tickets of the Wave are counted from a fresh read only when there is an
   * estimate to multiply.
   */
  private async budgetCheck(run: Run, runs: readonly (readonly JournalEvent[])[] | null, always: boolean): Promise<BudgetDecision> {
    const deps = this.deps.budget
    const limits = this.deps.limits
    if (deps === undefined || limits === undefined || runs === null) return { kind: 'go' }
    const settings = deps.settings()
    const budget = always ? { ...settings, enabled: true } : settings
    if (!budget.enabled) return { kind: 'go' }
    const estimate = waveEstimate(runs, run.vendor)
    const tickets = estimate === null ? 0 : readyWave(await this.freshTickets(run), run.epic, run.cycle.named).ready.length
    const vendor = this.vendorLimits(run)
    return budgetDecision({ budget, now: this.now(), limits: limits.state(run.projectId), runs, estimate, tickets, ...(vendor === undefined ? {} : { vendor }) })
  }

  /** The budget stops the next Wave (ticket 41): `budget-stop` and `waiting-until` go to the journal, and the run waits (waitAtBoundary). */
  private async budgetWait(run: Run, decision: Extract<BudgetDecision, { kind: 'stop' }>): Promise<void> {
    const until = new Date(decision.until).toISOString()
    const text = budgetStopText(decision.cause, decision.until)
    await this.write(run, { kind: 'budget-stop', cause: decision.cause, share: decision.share, used: decision.used, need: decision.need, until, text })
    await this.write(run, { kind: 'waiting-until', until })
    this.waitAtBoundary(run, { until: decision.until, cause: decision.cause, text })
  }

  /**
   * The Start window holds the next Wave back (ticket 05): `start-window` and `waiting-until` go to
   * the journal, and the run waits until the window's next start (waitAtBoundary).
   */
  private async windowWait(run: Run, wait: Extract<Boundary, { kind: 'window' }>): Promise<void> {
    const until = new Date(wait.until).toISOString()
    const words: WindowWait =
      wait.reason === 'wave-too-long' && wait.p90 !== null
        ? { reason: 'wave-too-long', window: wait.window, until: wait.until, wave: run.cycle.wave + 1, p90: wait.p90 }
        : { reason: 'outside', window: wait.window, until: wait.until }
    const text = windowWaitText(words)
    await this.write(run, { kind: 'start-window', reason: wait.reason, until, text, ...(wait.p90 === null ? {} : { durationP90Ms: Math.round(wait.p90) }) })
    await this.write(run, { kind: 'waiting-until', until })
    this.waitAtBoundary(run, { until: wait.until, cause: 'start-window', reason: wait.reason, text })
  }

  /**
   * The run waits before the next Wave until `until`, and the cycle decides on that Wave again then (boundaryResume).
   * The cycle stays `sending`; the finished Wave's Tickets leave it, so a Force stop during the wait names none; those
   * whose continuation waits here the run-stopped names by itself (cutOffWave). A wait still set is replaced: one wait
   * at a time.
   */
  private waitAtBoundary(run: Run, wait: { until: number; cause: BoundaryCause; reason?: WindowWaitReason; text: string }): void {
    run.cycle = { ...run.cycle, tickets: [] }
    this.cancelBoundary(run)
    run.boundaryIds += 1
    const id = run.boundaryIds
    const limits = this.deps.limits
    const schedule = limits?.schedule ?? wallTimer(limits?.now ?? Date.now)
    const cancel = schedule(wait.until, () => void run.enqueue(() => this.boundaryResume(run, id)))
    run.boundary = { id, ...wait, cancel }
    run.message = wait.text
    this.publish(run.projectId)
  }

  /**
   * The wait `id` before a Wave is over: `resumed`, and the cycle decides on a fresh read what goes, as at the end of a
   * Wave: its Tickets may have been closed meanwhile (worfy-polish ticket 444). The edits of the queue that waited for
   * that end are made first: with nothing left to send the next Epic begins. A wait cancelled or replaced since resumes
   * nothing.
   */
  private async boundaryResume(run: Run, id: number): Promise<void> {
    // Every way out of phase `sending` is a stop, and every stop cancels the wait (stopTimers) in the
    // step that ends the run, ahead of this one: a wait still current is one in `sending`.
    if (run.boundary === null || run.boundary.id !== id) return
    const restored = run.boundary.restored === true
    this.cancelBoundary(run)
    await this.write(run, { kind: 'resumed' })
    this.publish(run.projectId)
    await this.applyEdits(run)
    // The wait a continued Run went on with ends as the start of a run (worfy-continuity ticket 06).
    // Its statuses too: somebody may have taken one of its Tickets, and the watch may not have said so yet (worfy-polish ticket 511).
    await this.readAndFeed(run, 'after-wait', (tickets) => ({ type: restored ? 'start' : 'wait-over', tickets, resume: oursOf(run, run.resume) }))
  }

  /** Cancels the timer of the wait before a Wave, and its words in `message`. */
  private cancelBoundary(run: Run): void {
    const boundary = run.boundary
    if (boundary === null) return
    run.boundary = null
    boundary.cancel()
    if (run.message === boundary.text) run.message = boundary.before ?? null
  }

  /** Sets the words of a Wave that goes without the check of its duration (`text`), or clears them (null). */
  private noteDuration(run: Run, text: string | null): void {
    if (run.durationNote !== null && run.message === run.durationNote) run.message = null
    run.durationNote = text
    if (text !== null) run.message = text
  }

  /**
   * The run's `forecast` line (worfy-resource-planner ticket 07), right after run-started and
   * harness-behind: the Epic forecast from the start's read of the workflow (`tickets`), the samples
   * and durations of the Project's recent runs, the Limits and Settings. Written only with
   * deps.budget, the source of those journals; journals that cannot be read give no samples. Never
   * throws: the run goes on without the line.
   */
  private async journalForecast(run: Run, tickets: WorkflowModel['tickets']): Promise<void> {
    const budget = this.deps.budget
    if (budget === undefined) return
    try {
      let runs: readonly (readonly JournalEvent[])[] = []
      try {
        runs = await budget.runs(run.projectId)
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: could not read the journals for the forecast; it goes without samples`, error)
      }
      const now = this.now()
      const limits = this.deps.limits?.state(run.projectId) ?? { windows: {} }
      const vendor = this.vendorLimits(run)
      const forecast = epicForecast({ samples: waveSamples(runs, run.vendor), waves: queueWaves(run, tickets) })
      const duration = waveDurationP90(runs)
      const settings = budget.settings()
      // The budget acts in Budget-aware whatever its switch says, in Start window only with it on
      // (boundaryCheck); only then has the Run a recommendation, and `fit` its K (the spec: null without one).
      const budgetActs = run.mode === 'budget-aware' || (run.mode === 'start-window' && settings.enabled)
      // The 7-day window on Claude; the longest window of another Vendor (budget-window.ts).
      const week = budgetWindows(limits, vendor).week
      const fresh = week !== null && week.utilization !== null && now - week.receivedAt <= BUDGET_FRESH_MS
      await this.write(run, {
        kind: 'forecast',
        mode: run.mode,
        waves: forecast.waves,
        tickets: forecast.tickets,
        uncounted: forecast.uncounted,
        samples: forecast.samples,
        low: forecast.range === null ? null : millionths(forecast.range.low),
        high: forecast.range === null ? null : millionths(forecast.range.high),
        fit: budgetActs ? fitBeforeReset({ forecast, limits, now, reserve: settings.reserve, ...(vendor === undefined ? {} : { vendor }) }) : null,
        week: fresh ? { utilization: week.utilization!, resetsAt: week.resetsAt === null ? null : new Date(toMs(week.resetsAt)).toISOString() } : null,
        durationP90Ms: duration.p90 === null ? null : Math.round(duration.p90),
        durationSamples: duration.samples,
        ...(run.mode === 'start-window' ? { window: { ...(this.deps.runSettings?.().window ?? DEFAULT_START_WINDOW) } } : {}),
      })
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not reckon the forecast; the run goes on without it`, error)
    }
  }

  /** A Wave's line as the journal gets it, with `at` by the run's clock (the Limits' in a test), for waveGrowth. */
  private waveLine(run: Run, fields: Omit<WaveLine, 'at' | 'run' | 'project' | 'epic'>): WaveLine {
    return { ...fields, at: new Date(this.now()).toISOString(), run: run.journal?.run ?? '', project: run.projectId, epic: run.epic } as WaveLine
  }

  /** A Wave has finished: it counts in `actual`, and its growth too when it gives one by the rule of the samples. */
  private countActual(run: Run, finished: WaveLine): void {
    const started = run.waveStart?.wave === finished.wave ? run.waveStart : null
    run.waveStart = null
    run.actual.waves += 1
    const growth = started === null ? null : waveGrowth(started, finished, run.vendor)
    if (growth === null) return
    run.actual.counted += 1
    run.actual.share += growth
  }

  /** Whether a turn of the run's Session is under way now. */
  private turnUnderWay(run: Run): boolean {
    return run.session !== null && inTurn(run.session.state)
  }

  /**
   * Auto-continue at the end of a turn (worfy-retry ticket 04): a temporary API error with the switch
   * on waits for a continuation (`turn-retry`, `waits`); any other failure with the switch on is
   * refused (`retry-refused`) and goes to the cycle as before, with the words of the give-up after
   * the last retry. A turn that ends any other way ends a wait and the count of retries.
   */
  private async retryTurn(run: Run, end: { failure: TurnFailure; actions: readonly RetryAction[]; interrupted: boolean; message: string | null }): Promise<{ waits: boolean; message: string | null }> {
    const retry = run.retry
    const { failure, message } = end
    // Between two Waves a turn is a person's, as for a refusal by the Limits (limitsHit): there is nothing of the run to try again,
    // and its wait for the Start window or the budget goes on (worfy-polish ticket 535).
    if (retry === null || run.cycle.phase === 'sending') return { waits: false, message }
    // A wait this turn ends gets its `resumed`, as a Limits wait does (wave-duration.ts).
    const waited = retry.until !== null
    if (end.interrupted || failure.kind === 'none' || run.cycle.phase === 'stopped' || !retry.enabled()) {
      retry.passed()
      if (waited) await this.write(run, { kind: 'resumed' })
      return { waits: false, message }
    }
    const decision = retry.decide(failure, end.actions)
    if (decision.kind === 'retry' && failure.kind === 'transient') {
      run.retryId = retry.wait(decision, { error: failure.error, actions: end.actions, message }, (id) => void run.enqueue(() => this.retryResume(run, id)))
      await this.write(run, { kind: 'turn-retry', attempt: decision.attempt, of: decision.of, error: failure.error, message: clipRetryMessage(message ?? ''), until: new Date(retry.until ?? this.now()).toISOString() })
      this.publish(run.projectId)
      return { waits: true, message }
    }
    retry.passed()
    const reason = decision.kind === 'refused' ? decision.reason : 'not-transient'
    const inFlight = decision.kind === 'refused' ? decision.inFlight : []
    const home = homedir()
    // The command as the model wrote it is masked, not worfy's summary: the summary drops the option
    // names (`--token x` becomes `x`) that the masking goes by.
    const lines = new Map(end.actions.map((action) => [action.toolUseId, action.command]))
    const commands = inFlight.map((action) => journalCommand(lines.get(action.toolUseId) ?? action.description, home))
    await this.write(run, { kind: 'retry-refused', reason, ...(commands.length === 0 ? {} : { actions: commands }) })
    if (reason !== 'cap') return { waits: false, message }
    const gaveUp = `gave up after ${MAX_RETRIES} retries`
    return { waits: false, message: message === null || message === '' ? gaveUp : `${message} — ${gaveUp}` }
  }

  /**
   * The retry wait `id` is over: the Orchestrator gets the continuation, once. A wait cancelled or
   * replaced since its timer fired sends nothing; so does a Stop on its way (its step ends the run).
   * A turn under way ends the wait with `resumed`, and that turn's end decides. Auto-continue
   * switched off meanwhile: the wait is dropped and the failed turn's end goes to the cycle.
   */
  private async retryResume(run: Run, id: number): Promise<void> {
    const retry = run.retry
    if (retry === null || !retry.isCurrent(id) || run.cycle.phase === 'stopped' || run.session === null || run.rushed || this.quitting) return
    if (run.stopRequested && !run.cycle.stopping) return
    if (this.turnUnderWay(run)) {
      // That turn's end decides; the wait is over, so the Canvas shows the run running, not a retry due.
      retry.cancel()
      await this.write(run, { kind: 'resumed' })
      this.publish(run.projectId)
      return
    }
    if (!retry.enabled()) return this.retryDropped(run, retry)
    const text = retry.resume()
    await this.write(run, { kind: 'resumed' })
    this.publish(run.projectId)
    try {
      retry.send(run.session.id, text, run.journal?.run)
    } catch (error) {
      run.message = messageOf(error)
      await this.feed(run, { type: 'session-error', message: run.message })
    }
  }

  /** The retry wait is dropped with nothing sent: the failed turn's end goes to the cycle, as without Auto-continue. */
  private async retryDropped(run: Run, retry: TurnRetry): Promise<void> {
    const message = retry.failed?.message ?? null
    retry.passed()
    this.publish(run.projectId)
    return this.readAndFeed(run, 'stop', (tickets) => ({
      type: 'turn-ended',
      isError: true,
      interrupted: false,
      message,
      tickets,
      tasks: this.liveTasks(run).length,
      idle: run.session?.state === 'idle',
    }), 'claims')
  }

  /**
   * The Limits refused a turn of the Wave: the run waits until they reset (resume-at.ts) and then
   * sends the Orchestrator on, or stops with `limits-timeout` when the wait would be too long. A
   * refusal by a quota (Codex, nothing resets) stops it at once with `vendor-quota` and the turn's
   * error text `message` (worfy-multi-vendor ticket 38). A passing 429 of the API is no hit of the
   * Limits: no `limits-hit`, its `waiting-until` names the cause (worfy-polish ticket 419).
   */
  private async limitsHit(run: Run, hit: LimitsHit, message: string | null): Promise<void> {
    const wait = run.limits
    if (wait === null || (run.cycle.phase !== 'turn' && run.cycle.phase !== 'settling')) return
    // The Limits wait takes over a wait to retry after an API error: one wait, one resumed (worfy-retry ticket 04).
    run.retry?.cancel()
    const said = message === null || message.trim() === '' ? null : clipLastText(message)
    if (hit.rateLimited !== true)
      await this.write(run, {
        kind: 'limits-hit',
        window: hit.window,
        resetsAt: hit.resetsAt === null ? null : new Date(toMs(hit.resetsAt)).toISOString(),
        ...(hit.quota === true ? { reason: 'quota' as const, ...(said === null ? {} : { message: said }) } : {}),
      })
    // Auto-continue on: a reset more than 24 h away is waited for (worfy-retry ticket 05).
    const plan = wait.plan(hit, run.retry?.enabled() === true)
    if (plan.kind === 'quota') {
      run.message = said ?? `${run.vendor} refused the turn by its Limits, and nothing resets`
      await this.feed(run, { type: 'stop', reason: 'vendor-quota' })
      return
    }
    if (plan.kind === 'give-up') {
      run.message = plan.reason
      await this.feed(run, { type: 'stop', reason: 'limits-timeout' })
      return
    }
    // A Stop came before a refusal whose wait passes 24 h (worfy-retry ticket 05): no wait of days for it.
    if (plan.kind === 'at' && plan.far === true && (run.cycle.stopping || run.stopRequested)) {
      await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
    await this.waitForLimits(run, wait, plan.at, message)
  }

  /** The Limits wait of `run`, a started or a continued one; the Vendor is known once the run has its Orchestrator (take). */
  private limitsWaitOf(run: Run): LimitsWait | null {
    return this.deps.limits === undefined ? null : new LimitsWait(this.deps.limits, run.projectId, () => run.vendor)
  }

  /** The run sleeps until `at` (`waiting-until`), then resumes (resume). `message`: the refused turn's error text, for a passing 429. */
  private async waitForLimits(run: Run, wait: LimitsWait, at: number, message: string | null = null): Promise<void> {
    await this.write(run, {
      kind: 'waiting-until',
      until: new Date(at).toISOString(),
      ...(wait.window === null ? {} : { window: wait.window }),
      ...(wait.far ? { far: true as const } : {}),
      ...(wait.rateLimited ? { cause: 'rate-limited' as const, message: clipRetryMessage(message ?? '') } : {}),
    })
    this.sleepUntil(run, wait, at)
  }

  /** The wait of waitForLimits, once it is journaled: its timers, keep-awake, the state. */
  private sleepUntil(run: Run, wait: LimitsWait, at: number): void {
    const id = wait.wait(
      at,
      () => void run.enqueue(() => this.resume(run, id)),
      () => void run.enqueue(() => this.wake(run, id)),
    )
    this.holdAwake(run)
    this.publish(run.projectId)
  }

  /**
   * keep-awake during a Limits wait (worfy-retry ticket 05, spec Q8 (c), ADR-0097): released while the
   * continuation is more than 24 h away (LimitsWait.keepAwake), no turn is under way and no background
   * task lives (ADR-0029); held again as soon as one of them is no longer so.
   */
  private holdAwake(run: Run): void {
    if (run.awake === null || run.cycle.phase === 'stopped') return
    const asleep = run.limits !== null && !run.limits.keepAwake && !this.turnUnderWay(run) && this.liveTasks(run).length === 0
    if (asleep === run.asleep) return
    run.asleep = asleep
    this.setAwake(run, !asleep)
  }

  /** Takes or releases the run's keep-awake; a failure is a line in the log. */
  private setAwake(run: Run, awake: boolean): void {
    try {
      if (awake) run.awake?.start()
      else run.awake?.stop()
    } catch (error) {
      console.error(`[autopilot] ${run.projectId}: could not ${awake ? 'take' : 'release'} keep-awake`, error)
    }
  }

  /** 24 h before the continuation of a far wait: keep-awake again, unless Auto-continue is off by now (farWaitDropped). */
  private async wake(run: Run, id: number): Promise<void> {
    const wait = run.limits
    if (wait === null || !wait.isCurrent(id) || run.cycle.phase === 'stopped') return
    if (await this.farWaitDropped(run)) return
    this.holdAwake(run)
  }

  /**
   * A Limits wait past 24 h exists only because Auto-continue is on (LimitsWait.far): with the switch
   * off by now, it is dropped and the run stops with `limits-timeout`, as it would have at the refusal
   * without the switch. Read when the switch changes (TurnRetryDeps.observe) and at the wait's timers.
   * Answers whether the run stopped.
   */
  private async farWaitDropped(run: Run): Promise<boolean> {
    const wait = run.limits
    if (wait === null || wait.until === null || !wait.far || run.cycle.phase === 'stopped' || run.retry?.enabled() === true) return false
    wait.cancel()
    run.message = 'Auto-continue was turned off while the run waited for a Limits reset more than 24 h away'
    await this.feed(run, { type: 'stop', reason: 'limits-timeout' })
    return true
  }

  /**
   * After a wait on a Vendor other than Claude: its windows read anew with deps.usage and judged
   * (LimitsWait.stillRefused, which Auto-continue of a manual turn shares). A Force stop or the quit does not wait for the read (Run.rush): the caller then sees `rushed` and
   * sends nothing, whatever this answers.
   */
  private stillRefused(run: Run, wait: LimitsWait): Promise<LimitsHit | null> {
    return wait.stillRefused(run.vendor, run.rushed ? undefined : this.deps.usage, run.rushing)
  }

  /**
   * The wait `id` is over: the Orchestrator gets the continuation, once; a Session that is gone stops
   * the run. A wait cancelled or replaced since its timer fired resumes nothing.
   */
  private async resume(run: Run, id: number): Promise<void> {
    const wait = run.limits
    if (wait === null || !wait.isCurrent(id) || run.cycle.phase === 'stopped' || run.session === null) return
    // A far wait whose switch was turned off meanwhile continues nothing (worfy-retry ticket 05).
    if (await this.farWaitDropped(run)) return
    // On another Vendor, the windows are read again first: still used up, the run waits once more.
    const again = await this.stillRefused(run, wait)
    // Read anew after the read: a stop may have come meanwhile. A Force stop or the quit waits behind this
    // step in the run's order: no continuation (a paid turn) goes out before it.
    const phase = run.cycle.phase as CycleState['phase']
    if (!wait.isCurrent(id) || phase === 'stopped' || run.session === null || run.rushed || this.quitting) return
    if (again !== null) {
      const plan = wait.plan(again, run.retry?.enabled() === true)
      if (plan.kind === 'give-up') {
        wait.cancel()
        run.message = plan.reason
        await this.feed(run, { type: 'stop', reason: 'limits-timeout' })
        return
      }
      if (plan.kind === 'at') {
        await this.waitForLimits(run, wait, plan.at)
        return
      }
    }
    // A graceful Stop during the wait goes with the continuation, in one message (worfy-week ticket 18).
    // Also when Stop was clicked but its step still waits behind this one: the Session would hold
    // STOP_TEXT behind the continuation's turn, which then runs without it.
    const continuation = wait.resume()
    this.holdAwake(run)
    if (run.cycle.phase === 'starting') {
      // A continued run waited before its first Wave: there is no turn to go on with, the cycle starts (limitsRestored).
      await this.write(run, { kind: 'resumed' })
      this.publish(run.projectId)
      return this.readAndFeed(run, 'stop', (tickets) => ({ type: 'start', tickets, resume: oursOf(run, run.resume) }))
    }
    const withStop = run.cycle.stopping || run.stopRequested
    const text = withStop ? `${continuation}\n\n${STOP_TEXT}` : continuation
    if (withStop) run.stopSent = true
    await this.write(run, { kind: 'resumed' })
    this.publish(run.projectId)
    try {
      wait.send(run.session.id, text, run.journal?.run)
    } catch (error) {
      run.message = messageOf(error)
      await this.feed(run, { type: 'session-error', message: run.message })
    }
  }

  /**
   * The graceful Stop came during the Wave's turn or its tasks (worfy-week ticket 18). A Wave that
   * still waits in the Session's queue has had no Ticket taken: the run stops at once with
   * `user-stop`, and end() takes the Wave out of the queue. Otherwise `run-stopping` goes to the
   * journal and STOP_TEXT to the Orchestrator: at once when it is idle (phase `tasks`), behind the
   * running turn otherwise. While the run waits for the Limits the Session would refuse the turn,
   * so the text goes with the continuation (resume).
   */
  private async beginStopping(run: Run, effect: { wave: number; tickets: number[]; inWork: number[] }): Promise<void> {
    // A request parked for the owner would hold the turn or the task the stop waits for (worfy-auto-approve ticket 07).
    run.session?.releaseParked?.()
    if (run.waveTurn === null) {
      await this.feed(run, { type: 'stop', reason: 'user-stop' })
      return
    }
    // In the gate queue's turn too, which has no Tickets: a crash before its end must not start that turn again.
    await this.noteStopping(run, 'user-stop', effect)
    // Gone already with the continuation after a Limits wait (resume), or to go with it.
    if (run.stopSent || run.limits?.until != null || run.session === null) return
    try {
      run.stopSent = true
      run.session.send(STOP_TEXT, [], ownOf(run))
    } catch (error) {
      // The Session is gone: its own events end the run.
      console.warn(`[autopilot] ${run.projectId}: could not tell the Orchestrator to stop`, error)
    }
  }

  /**
   * `run-stopping`, once per run: a person stopped it, and it is to end with `reason`. `wave`: the Wave the Stop came in;
   * without one the run stops between Waves, and the line has no Tickets but those the run leaves to the next one, as its
   * `run-stopped` is to name them (`left`, cutOffWave; `held`). A crash before its `run-stopped` then ends the run at the next
   * start (endStopped) instead of going on.
   */
  private async noteStopping(run: Run, reason: AutopilotStopReason, wave?: { wave: number; tickets: number[]; inWork: number[] }): Promise<void> {
    if (run.stoppingNoted) return
    run.stoppingNoted = true
    const left = cutOffWave(run, reason)
    await this.write(run, {
      kind: 'run-stopping',
      reason,
      wave: wave?.wave ?? run.cycle.wave,
      tickets: (wave?.tickets ?? []).map(ticketNumber),
      inWork: (wave?.inWork ?? []).map(ticketNumber),
      // An empty list says that each of them is somebody's by now: without it the next start would take those of the cut-off Wave.
      ...(left.length === 0 && nobodysTickets(run) === null ? {} : { left: left.map(ticketNumber) }),
      ...heldField(run),
    })
  }

  /** Whether the current Wave waits in the Session's queue while the queue is held: by an Interrupt, or for another reason (`held`). */
  private waveHeld(run: Run): 'interrupted' | 'held' | null {
    const prompt = run.wavePrompt
    if (prompt === null || run.waveTurn !== null || run.session === null) return null
    try {
      const queue = run.session.queued()
      if (!queue.paused || !queue.items.some((item) => item.text === prompt)) return null
      return queue.interrupted === true ? 'interrupted' : 'held'
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read the Session's queue`, error)
      return null
    }
  }

  /**
   * The Wave was next, and the Session held its queue instead, with no Interrupt: it cannot read the Masking settings, say
   * (Session.next), and its chat tells of it. The run ends as when "Run wave" could not be sent (worfy-polish ticket 535).
   */
  private async waveNotSent(run: Run): Promise<void> {
    if (run.cycle.phase === 'stopped' || run.cycle.suspended === true) return
    run.message = WAVE_HELD_MESSAGE
    await this.feed(run, { type: 'stop', reason: 'send-failed' })
  }

  /**
   * The Session's queue changed (`items`). A message of the run that has left it goes to the agent, and its `prompt` comes in
   * the same call (Session.next); without one a person took it out, by the «×» of the queue in the Orchestrator's chat
   * (messageRemoved, worfy-polish ticket 535).
   */
  private queueChanged(run: Run, items: QueueSnapshot['items']): void {
    const id = run.journal?.run
    const now = items.filter((item) => item.run !== undefined && item.run === id).map((item) => ({ id: item.id, text: item.text }))
    const left = run.waiting.filter((each) => !now.some((item) => item.id === each.id))
    run.waiting = now
    if (left.length === 0) return
    const session = run.session
    const turns = run.turns
    queueMicrotask(() => {
      if (run.turns === turns) void run.enqueue(() => this.messageRemoved(run, session, left.map((each) => each.text)))
    })
  }

  /**
   * A person took messages of the run (`texts`) out of the Session's queue before their turn. The run would wait for the turn of
   * its Wave for good, or go on without its continuation, so it ends as by a Stop and says why. The Tickets of a Wave that waited
   * there go to the next run (Run.queued), and so do those in work of a Wave whose continuation it was: its turn is over. Not with
   * a background task alive, which may work on them, nor after a graceful Stop (ADR-0051). STOP_TEXT alone changes nothing: the
   * run ends with the turn under way. The gate queue's turn ends as it would have. Nothing in a run that has stopped: it takes its
   * messages out itself (dropQueued).
   */
  private async messageRemoved(run: Run, session: RunSession | null, texts: readonly string[]): Promise<void> {
    if (run.cycle.phase === 'stopped' || run.cycle.suspended === true || session === null || run.session !== session) return
    // The end of the Session ends the run, by its own event.
    if (session.state === 'closed' || session.state === 'error') return
    if (texts.every((text) => text === STOP_TEXT)) return
    if (run.gateQueue !== null) return this.endGateQueue(run, null)
    if (run.waveTurn !== null && !run.cycle.stopping && this.liveTasks(run).length === 0) {
      // A claim the Wave made and no watch has seen yet is the run's (claims.ts).
      for (const fields of statusChanges(run, await this.freshTickets(run))) await this.write(run, fields)
      run.queued = claimedOf(run, run.cycle.tickets)
      run.claims.leave(run.queued)
    }
    run.message = REMOVED_MESSAGE
    // As a Stop from here on: a crash before the end does not start the run again.
    run.requestStop()
    await this.feed(run, { type: 'stop', reason: 'user-stop' })
  }

  /**
   * What the run still has in the Session's queue when it stops is taken out — its Wave, a continuation, a set-aside, the
   * gate queue, STOP_TEXT —: no one would follow its turn, and the person who gets the Orchestrator back should not find
   * what they did not write. The run knows its own by its id (SendOptions.run), not by the text: a person's message and
   * another part's of worfy stay, in their order (worfy-polish ticket 298). When the process dies before a turn, none
   * of the run's messages comes back to the queue (`own`), and a person's does (ticket 279).
   * Synchronous, so nothing of the queue goes between the look and the removal; called as the cycle stops, before
   * anything is awaited (feed), again as the run ends (end: a stop without a step of the cycle), and after a Force
   * stop's halt: a message sent while the Session was still starting its process has begun its turn (`prompt`) but
   * reached no process, and the halt put it back in the queue.
   */
  private dropQueued(run: Run): void {
    const session = run.session
    const id = run.journal?.run
    if (session === null || id === undefined) return
    try {
      for (const item of session.queued().items) {
        if (item.run !== id) continue
        // Not a person's act (queueChanged): the gate queue's turn may follow this stop of the cycle (worfy-polish ticket 567).
        run.waiting = run.waiting.filter((each) => each.id !== item.id)
        session.removeQueued(item.id)
      }
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not take the run's messages out of the queue`, error)
    }
  }

  /** Starts the settle time-out when the run begins settling, clears it when it stops; the computer's sleep is no part of it (awakeLimit). */
  private settleTimer(run: Run, before: CycleState['phase']): void {
    const now = run.cycle.phase
    if (now === 'settling' && before !== 'settling') {
      const due = (): void => {
        run.settleTimer = null
        void run.enqueue(() => this.feed(run, { type: 'settle-timeout' }))
      }
      run.settleTimer = this.awakeLimit(this.deps.settleMs ?? SETTLE_MS, due, this.deps.settleClock ?? realClock)
    } else if (now !== 'settling') {
      run.settleTimer?.cancel()
      run.settleTimer = null
    }
  }

  /**
   * In phase `tasks`, the wait for the background tasks: their limit while any lives, the grace
   * time for the task-notification turn once none does, none on a Vendor that starts no such turn. Set when the phase begins and, with
   * `restart`, set again on every task event; cleared in every other phase. When the limit runs
   * out, a live task whose output file changed since it was set starts it over.
   */
  private tasksTimer(run: Run, restart: boolean): void {
    // A suspended run waits for nothing more (suspendAll).
    const tasks = run.cycle.phase === 'tasks' && run.cycle.suspended !== true
    if (!tasks || restart) this.clearTasksTimer(run)
    if (!tasks || run.tasksTimer !== null) return
    const live = this.liveTasks(run)
    // A request parked for the owner starts the limit over (below), so it needs the time there too.
    const noWait = run.session?.reportTurn === false && (run.session.parkedRequests?.() ?? 0) === 0
    const grace = noWait ? 0 : (this.deps.tasksGraceMs ?? TASKS_GRACE_MS)
    const ms = live.length > 0 ? (this.deps.backgroundStallMs ?? BACKGROUND_STALL_MS) : grace
    // The output files of the live tasks as the limit starts; none in the grace time, when no task lives.
    const marks: OutputMarks | null = live.length > 0 ? outputMarks(run.taskOutputs, live) : null
    run.tasksTimer = this.awakeLimit(ms, () => {
      run.tasksTimer = null
      // A task whose request waits parked for the owner is waiting, not stalled: the limit starts over.
      if ((run.session?.parkedRequests?.() ?? 0) > 0) return this.tasksTimer(run, false)
      void run.enqueue(() => {
        // A task whose output file changed since the limit started is at work, though it sent no event (a gate full
        // in one silent Bash, worfy-polish ticket 61): the limit starts over.
        if (marks !== null && outputChanged(marks, outputMarks(run.taskOutputs, this.liveTasks(run)))) return this.tasksTimer(run, false)
        return this.readAndFeed(run, 'stop', (tickets) => {
          run.turnMayCome = run.session?.reportTurn !== false
          return { type: 'tasks-timeout', tasks: this.liveTasks(run).length, tickets }
        }, 'claims')
      })
    })
  }

  /**
   * Calls `due` once `ms` have passed on `clock`. The computer's sleep is no part of them (worfy-polish tickets 425 and
   * 484), by the rule of a quiet turn (sleptBetween): a limit that is due on waking starts again for the rest.
   */
  private awakeLimit(ms: number, due: () => void, clock: TasksClock = this.deps.tasksClock ?? realClock): AwakeLimit {
    const { lookMs, sleepMs } = this.deps.sleepWatch ?? { lookMs: QUIET_LOOK_MS, sleepMs: SLEEP_GAP_MS }
    let cancel = (): void => undefined
    const start = (rest: number): void => {
      const began = this.now()
      let awakeAt = began
      let slept = 0
      const look = (): void => {
        const now = this.now()
        slept += sleptBetween(awakeAt, now, sleepMs)
        awakeAt = now
      }
      const looks = setInterval(look, lookMs)
      looks.unref()
      const timer = clock.setTimeout(() => {
        clearInterval(looks)
        look()
        const left = rest - (awakeAt - began - slept)
        if (slept > 0 && left > 0) start(left)
        else due()
      }, rest)
      cancel = () => {
        clock.clearTimeout(timer)
        clearInterval(looks)
      }
    }
    start(ms)
    return { cancel: () => cancel() }
  }

  /** Ends the limit of tasksTimer. */
  private clearTasksTimer(run: Run): void {
    run.tasksTimer?.cancel()
    run.tasksTimer = null
  }

  /**
   * In phase `turn`, the limit of a quiet turn (worfy-stuck-agents ticket 09): while the Session says its turn is
   * quiet (quietSince), `turn-quiet` goes to the cycle once the quiet has lasted `quietHungMs`. Set again on every
   * `quiet` event of the Session and every cycle step; cleared when the turn is no longer quiet and in every other
   * phase. Only the Orchestrator's own turn counts: a quiet background task is `background-stalled` (tasksTimer).
   * The quiet is the Session's own judgement (src/shared/agent/quiet.ts): an open permission request the turn waits
   * for, a hook that runs, a growing output file of a live task or of the gate, and a held e2e lock are no quiet; a
   * request of a Subagent in the background, one parked for the owner too, does not put the limit off. The computer's
   * sleep is no quiet either (worfy-polish ticket 420): a timer that is due on waking finds quietSince moved on by it,
   * and waits for the rest.
   */
  private hungTimer(run: Run): void {
    const clock = this.deps.tasksClock ?? realClock
    if (run.hungTimer !== null) clock.clearTimeout(run.hungTimer)
    run.hungTimer = null
    const left = this.quietLeft(run)
    if (left === null) return
    if (left <= 0) {
      void run.enqueue(() => ((this.quietLeft(run) ?? 1) <= 0 ? this.feed(run, { type: 'turn-quiet' }) : Promise.resolve()))
      return
    }
    const timer = clock.setTimeout(() => {
      if (run.hungTimer === timer) this.hungTimer(run)
    }, left)
    run.hungTimer = timer
  }

  /** How long the Wave's turn may stay quiet yet before it counts as hung; null when no quiet turn runs. */
  private quietLeft(run: Run): number | null {
    const since = run.cycle.phase === 'turn' && run.cycle.suspended !== true ? this.quietSince(run) : null
    return since === null ? null : since + (this.deps.quietHungMs ?? QUIET_HUNG_MS) - this.now()
  }

  /** Since when the turn of the run's Session has been quiet (Session.controls); null when it is not, or cannot tell. */
  private quietSince(run: Run): number | null {
    try {
      return run.session?.controls?.().quietSince ?? null
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read whether the Session's turn is quiet`, error)
      return null
    }
  }

  /** The live background tasks of the run's Session; none when it cannot tell. */
  private liveTasks(run: Run): BackgroundTask[] {
    try {
      return run.session?.backgroundTasks() ?? []
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read the Session's background tasks`, error)
      return []
    }
  }

  /**
   * The run is over: its reason in the journal, keep-awake released, the Orchestrator given back.
   * A stop for want of a Wave, and `tickets-done`, carry the Orchestrator's last answer in the Wave (ADR-0033), and
   * `blocked-tickets` and `waits-owner` the Tickets it stopped on.
   */
  private async end(run: Run, reason: AutopilotStopReason, tickets?: number[]): Promise<void> {
    // The narrow round's last states before the end: a Ticket blocked on `NARROW: REJECTED` is
    // journaled ahead of the run-stopped that names it. So are the Tickets' last changes of status:
    // the read after the turn that stopped the run may have seen a `done` before the watch reported
    // it, and the watch's read after the stop writes nothing (worfy-flight-recorder ticket 11). A
    // Force stop and a quit wait for neither read, and nor does a run that never took the Orchestrator
    // (it waited for it, worfy-autopilot-queue ticket 07): it sent nothing and watched nothing.
    this.leaveWait(run)
    this.dropQueued(run)
    if (run.taken && reason !== 'user-force-stop' && reason !== 'app-quit') {
      // The reads below may take seconds, and a crash meanwhile must not start again a run a person stopped.
      if (run.stopRequested || run.cancelRequested !== null) await this.noteStopping(run, reason)
      const [pulls, tickets] = await Promise.all([this.lastPrs(run), this.endRead(run, () => this.freshTickets(run), [])])
      await this.journalNarrow(run, pulls)
      for (const fields of statusChanges(run, tickets)) await this.write(run, fields)
    }
    // After those reads: one may say that a Ticket held is done.
    if (reason === 'no-ready-wave' || reason === 'blocked-tickets') this.sayHeld(run)
    const live = this.liveTasks(run)
    const lastText = reason === 'no-progress' || reason === 'no-ready-wave' || reason === 'blocked-tickets' || reason === 'waits-owner' || reason === 'tickets-done' ? run.lastText : null
    await this.write(run, {
      kind: 'run-stopped',
      reason,
      ...(live.length > 0 ? { tasks: journalTasks(live) } : {}),
      ...stoppedTickets(run, reason, tickets),
      ...heldField(run),
      ...(lastText === null ? {} : { lastText }),
      ...actualField(run),
      ...(reason === 'start-refused' && run.message !== null ? { message: clipLastText(run.message) } : {}),
    })
    if (reason === 'user-force-stop' || reason === 'session-error') run.interrupted = tickets ?? []
    if (reason === 'user-force-stop') {
      this.noticeDecisions(run)
      await this.interruptAndGiveBack(run, live)
    } else {
      // Live tasks, and a turn still running, are not killed (ADR-0029): /epic-wave starts the implementers inside the
      // Wave's turn, so a stop during it may come before any task has started. The Session is read again here, after
      // the journal write: its turn may have ended meanwhile. A stop of the run's own (an error, a limit, the cycle's
      // end) gives the Session back to a person as it runs, the tasks living on in it (worfy-autopilot-queue ticket 08);
      // a graceful Stop, or a give-back that did not change the Session, keeps it unattended, and the Mac awake, until
      // they end.
      let linger = reason !== 'app-quit' && run.session !== null && (this.liveTasks(run).length > 0 || inTurn(run.session.state))
      const asked = linger && run.taken && reason !== 'user-stop'
      const returned = asked && (await this.giveBackAsItRuns(run))
      if (returned) linger = false
      if (linger) {
        // keep-awake released for a far Limits wait comes back for that turn or those tasks (worfy-retry ticket 05).
        if (run.asleep) this.setAwake(run, true)
        this.linger(run)
      } else if (!returned) {
        this.noticeDecisions(run)
      }
      // On quit the Orchestrator closes with every Session: starting it again would start Claude Code.
      // A run that never took it leaves it as it is, and one that asked for it as it runs already did. A
      // graceful Stop lets the turn and the tasks end unattended.
      await this.release(run, run.taken && reason !== 'app-quit' && !asked, !linger && !returned, { waitForWork: reason === 'user-stop' })
    }
    // A stopped run's state does not say a Wave goes unchecked.
    this.noteDuration(run, null)
    this.over(run)
  }

  /**
   * The one line of the policy's decisions in the Orchestrator's chat, once, when the run is over (worfy-auto-approve
   * ticket 08): at its stop when nothing lingers, else once its turn and tasks have ended, the app quits or the next
   * run takes the Session over (linger) — so the decisions of the tasks after run-stopped count too. None without a
   * decision.
   */
  private noticeDecisions(run: Run): void {
    const line = autoApprovalChatLine(run.decisions)
    if (line === null || run.session === null) return
    try {
      run.session.notice?.(line)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not show the Auto-approval line in the Orchestrator's chat`, error)
    }
  }

  /**
   * Force stop (worfy-week tickets 17, 18, ADR-0050): no wait for the turn or the tasks. The
   * run's timers go first, so nothing of the run fires during the halt; then the Session is halted
   * (its turn interrupted, HALT_TURN_MS at most) and the Orchestrator given back at once, which
   * closes the old process and every task in it. The tasks alive at the stop, and any the turn
   * started before the interrupt reached it, are journaled as killed. Should the give-back fail,
   * the Orchestrator goes back the usual way (setUnattended), once its turn and tasks have ended.
   */
  private async interruptAndGiveBack(run: Run, atStop: readonly BackgroundTask[]): Promise<void> {
    this.stopTimers(run)
    const session = run.session
    let returned = false
    if (session !== null) {
      try {
        await session.halt(this.deps.haltTurnMs)
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: could not halt the Orchestrator's Session`, error)
      }
      this.dropQueued(run)
      const killed = new Map(atStop.map((task) => [task.taskId, task]))
      for (const task of this.liveTasks(run)) killed.set(task.taskId, task)
      if (killed.size > 0) await this.write(run, { kind: 'tasks-killed', reason: 'user-force-stop', tasks: journalTasks([...killed.values()]) })
      try {
        returned = (await this.deps.orchestrators.giveBackNow(run.projectId)) !== null
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: could not give the Orchestrator back at once`, error)
      }
      if (returned) await this.write(run, { kind: 'orchestrator-returned' })
    }
    await this.release(run, !returned)
  }

  /**
   * After a stop with live background tasks, or during a turn: the run's Session stays unattended
   * until the turn and the tasks have ended (orchestrator.ts gives it back then). Meanwhile every
   * change of the set goes to the journal; once the Session is closed — given back —
   * `orchestrator-returned` is written and keep-awake released. The policy's decisions meanwhile are journaled
   * as during the run (worfy-auto-approve ticket 08). If the app quits first, the tasks
   * alive then are journaled as killed (none, when only the turn was running). A new run of the
   * Project may take the Session over meanwhile (worfy-polish ticket 50): the wait then ends with
   * no line of its own, and the tasks are the new run's.
   */
  private linger(run: Run): void {
    const session = run.session
    if (session === null) return
    let unsubscribe: () => void = () => undefined
    const end = (): boolean => {
      if (!this.lingering.delete(quit)) return false
      if (this.takeOvers.get(run.projectId) === takeOver) this.takeOvers.delete(run.projectId)
      unsubscribe()
      return true
    }
    const finish = async (last: JournalEventFields): Promise<void> => {
      if (!end()) return
      await this.write(run, last)
      this.setAwake(run, false)
      this.noticeDecisions(run)
      await this.closeApproval(run)
    }
    const quit = (): Promise<void> => finish({ kind: 'tasks-killed', reason: 'app-quit', tasks: journalTasks(this.liveTasks(run)) })
    // A new run took the Session as it runs: the tasks go on in that run, and nothing more of this
    // one's journal follows its run-stopped.
    const takeOver = (): void => {
      if (!end()) return
      this.setAwake(run, false)
      this.noticeDecisions(run)
      void this.closeApproval(run, false)
    }
    this.lingering.add(quit)
    this.takeOvers.set(run.projectId, takeOver)
    // The run's own observer goes first, at once rather than later in release(): an event that comes meanwhile would
    // reach both and be journaled twice.
    run.unobserveSession()
    unsubscribe = this.deps.registry.observe((sessionId, event) => {
      if (sessionId !== session.id) return
      if (event.type === 'background_tasks') void this.write(run, { kind: 'background-tasks', tasks: journalTasks(event.tasks) })
      else if (event.type === 'auto_approval') {
        // The Session is still under the run's policy (closeApproval waits for the end): its decisions are the run's.
        // The next run opens its own policy before it takes the Session over: a decision under that one is the next run's.
        if (this.activeApprovals.get(run.projectId) !== (run.approval ?? undefined)) return
        run.decisions.push({ mode: event.mode, outcome: event.outcome })
        void this.write(run, autoApprovalLine(event, session.id, run.vendor))
      } else if (event.type === 'state' && event.state === 'closed') void finish({ kind: 'orchestrator-returned' })
    })
    // Given back already, before the observer came (giveBackAsItRuns: its turn and tasks ended while the change was tried).
    if (session.state === 'closed') void finish({ kind: 'orchestrator-returned' })
  }

  /**
   * A stop of the run's own while its Session has a turn or background tasks (worfy-autopilot-queue ticket 08, ADR-0029
   * Amendments): the Session goes back to a person as it runs (Orchestrators.setUnattended, Session.becomeAttended), so
   * the tasks live on in the person's Session. Answers whether it did. Then the journal says `orchestrator-returned` with
   * the tasks still alive, the policy's line goes to the chat, the policy lets the Session go (its folder stays: the
   * process keeps it as TMPDIR, and the next start of the app removes it), and keep-awake stays until those tasks end
   * (watchReturned). False when the Session stayed unattended — the change failed and it waits for its turn and tasks,
   * or they ended meanwhile and it was started again — so the stop lingers as before; the give-back was asked for already.
   */
  private async giveBackAsItRuns(run: Run): Promise<boolean> {
    const session = run.session
    if (session === null) return false
    // Nothing of the run fires, and no event of the Session reaches the run's observer, during the change.
    this.stopTimers(run)
    run.unobserveSession()
    try {
      await this.deps.orchestrators.setUnattended(run.projectId, false)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not give the Orchestrator back`, error)
    }
    if (session.unattended !== false) return false
    const live = this.liveTasks(run)
    await this.write(run, { kind: 'orchestrator-returned', ...(live.length > 0 ? { tasks: journalTasks(live) } : {}) })
    this.noticeDecisions(run)
    await this.closeApproval(run, false)
    this.watchReturned(run, session, live.length)
    return true
  }

  /**
   * keep-awake and the status line of a run that gave its Session back as it runs (giveBackAsItRuns): the Mac stays awake
   * while the turn the run left, or the tasks alive at the give-back or started since, go on — so it does not sleep in the
   * middle of their work (ADR-0029) — and the stopped run's line counts the tasks. Both end once no turn runs and no task
   * lives, or the Session is closed. If the app quits first, the tasks alive then are journaled as killed (none, when only
   * a turn ran).
   */
  private watchReturned(run: Run, session: RunSession, tasks: number): void {
    const working = (): boolean => this.liveTasks(run).length > 0 || inTurn(session.state)
    run.returnedTasks = tasks
    if (!working()) {
      run.returnedTasks = 0
      this.setAwake(run, false)
      return
    }
    // keep-awake released for a far Limits wait comes back for that turn or those tasks (worfy-retry ticket 05).
    if (run.asleep) this.setAwake(run, true)
    let unsubscribe: () => void = () => undefined
    const end = (): boolean => {
      if (!this.lingering.delete(quit)) return false
      unsubscribe()
      this.setAwake(run, false)
      return true
    }
    const count = (n: number): void => {
      if (run.returnedTasks === n) return
      run.returnedTasks = n
      // Only while the stopped run's state is the one shown: a later run of the Project shows its own.
      const last = this.last.get(run.projectId)
      if (this.runs.has(run.projectId) || run.journal === null || last?.run !== run.journal.run) return
      // The count alone: a Ticket given back since the stop by Checked, include is not in `run` (worfy-polish ticket 517).
      this.last.set(run.projectId, { ...last, backgroundTasks: n })
      this.publish(run.projectId)
    }
    const quit = async (): Promise<void> => {
      const live = this.liveTasks(run)
      if (!end()) return
      await this.write(run, { kind: 'tasks-killed', reason: 'app-quit', tasks: journalTasks(live) })
    }
    this.lingering.add(quit)
    unsubscribe = this.deps.registry.observe((sessionId, event) => {
      if (sessionId !== session.id) return
      if (event.type === 'background_tasks') count(event.tasks.length)
      else if (event.type !== 'state') return
      if (session.state === 'closed') count(0)
      if (session.state === 'closed' || !working()) end()
    })
    // The turn and the tasks may have ended between the give-back and the observer.
    if (!working()) {
      count(0)
      end()
    }
  }

  /**
   * Undoes what a run holds: subscriptions, the settle, tasks and Limits timers, keep-awake (unless
   * `stopAwake` is false: a stop with live tasks keeps it), the unattended Orchestrator.
   */
  private async release(run: Run, giveBack: boolean, stopAwake = true, how: { waitForWork?: boolean } = {}): Promise<void> {
    this.stopTimers(run)
    for (const cleanup of run.cleanups.splice(0)) {
      try {
        await cleanup()
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: a cleanup failed`, error)
      }
    }
    if (stopAwake) this.setAwake(run, false)
    if (giveBack) {
      try {
        await this.deps.orchestrators.setUnattended(run.projectId, false, undefined, how.waitForWork === true ? { waitForWork: true } : {})
      } catch (error) {
        console.warn(`[autopilot] ${run.projectId}: could not give the Orchestrator back`, error)
      }
    }
    // A stop with live tasks keeps the policy and the run's folder until they end (linger).
    if (stopAwake) await this.closeApproval(run)
  }

  /**
   * The run's policy judges the Project's unattended Session from now on: right before the run takes
   * the Orchestrator. A run that waits for it opened its policy at the click, but the stopped run whose
   * Session may still linger keeps judging until then (worfy-autopilot-queue ticket 07). Answers the
   * undo, for a run that goes back to waiting: the policy active before judges again, unless it has
   * been let go meanwhile (closeApproval); else none does.
   */
  private activateApproval(run: Run): () => void {
    const approval = run.approval
    if (approval === null) return () => undefined
    const previous = this.activeApprovals.get(run.projectId)
    this.activeApprovals.set(run.projectId, approval)
    return () => {
      if (this.activeApprovals.get(run.projectId) !== approval) return
      if (previous === undefined || this.letGo.has(previous)) this.activeApprovals.delete(run.projectId)
      else this.activeApprovals.set(run.projectId, previous)
    }
  }

  /**
   * Opens the policy's side of the run (AutopilotDeps.approval, worfy-auto-approve ticket 04); answers
   * what run-started says of it: nothing at Off, the mode at Shadow, On and All, `off` at Shadow or On when it
   * could not open — the run then goes without a policy, as at Off; All asks none and stays.
   */
  private async openApproval(run: Run): Promise<{ autoApproval?: AutoApprovalMode }> {
    const approval = this.deps.approval
    if (approval === undefined) return {}
    const mode = this.approvalMode(run.projectId)
    try {
      run.approval = await approval.open(run.projectId, run.root, run.epic)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: Auto-approval is off for this run, its policy could not start: ${messageOf(error)}`)
    }
    if (mode === 'off') return {}
    return { autoApproval: run.approval === null && mode !== 'all' ? 'off' : mode }
  }

  /** The Project's Auto-approval mode now; Off when it cannot be read. */
  private approvalMode(projectId: string): AutoApprovalMode {
    try {
      return this.deps.approval?.mode(projectId) ?? 'off'
    } catch (error) {
      console.warn(`[autopilot] ${projectId}: could not read the Auto-approval mode, Off is in force`, error)
      return 'off'
    }
  }

  /**
   * The policy the Project's unattended Session is launched with: the same object for every run of the
   * Project, since a Session a new run takes over as it runs keeps its launch. It asks the run that
   * holds the policy now: with none, the mode is Off and nothing is approved.
   */
  private launchApproval(projectId: string): LaunchApproval {
    const known = this.launchApprovals.get(projectId)
    if (known !== undefined) return known
    const parks = (): boolean => {
      const run = this.runs.get(projectId)
      // A run that waits for its Orchestrator has not taken it: what is judged now is not its own.
      return run !== undefined && run.wait === null && !run.cycle.stopping && run.cycle.phase !== 'stopped'
    }
    const made: LaunchApproval = {
      mode: () => (this.activeApprovals.has(projectId) ? this.approvalMode(projectId) : 'off'),
      // In Off the process starts as before the ticket: no TMPDIR and no git environment of the run.
      environment: () => {
        const active = this.activeApprovals.get(projectId)
        return active === undefined || this.approvalMode(projectId) === 'off' ? {} : active.environment
      },
      judge: async (request, at) => {
        const decision = await (this.activeApprovals.get(projectId)?.judge(request, at) ?? NO_RUN_DECISION)
        // No park while the run stops, or after it stopped (worfy-auto-approve ticket 07): nothing would wait for the owner.
        return decision.outcome === 'park' && !parks() ? { ...decision, outcome: 'deny', hint: PARK_STOPPED_HINT } : decision
      },
      // Asked again once a parked request is open on the gate: a Stop after the decision takes it off at once.
      parks: () => parks(),
    }
    this.launchApprovals.set(projectId, made)
    return made
  }

  /**
   * The run lets its policy go; with `remove`, its folder for temporary files is removed too. A Session
   * a new run took over keeps running with that folder as TMPDIR, so then it stays.
   */
  private async closeApproval(run: Run, remove = true): Promise<void> {
    const approval = run.approval
    if (approval === null) return
    run.approval = null
    this.letGo.add(approval)
    if (this.activeApprovals.get(run.projectId) === approval) this.activeApprovals.delete(run.projectId)
    if (!remove) return
    try {
      await approval.close()
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not remove the run's folder ${approval.runTemp}`, error)
    }
  }

  /**
   * Reads the PRs of the Tickets of the run's Waves now, in the background, journals what is new
   * in the run's order, and reads again after prsEveryMs. The tracker runs gh at most once per its
   * own interval, however often it is asked.
   */
  private pollPrs(run: Run): void {
    if (this.deps.prs === undefined || run.done || run.cycle.phase === 'stopped' || run.cycle.suspended === true) return
    const clock = this.deps.prsClock ?? realClock
    if (run.prsTimer !== null) clock.clearTimeout(run.prsTimer)
    const timer = clock.setTimeout(() => {
      if (run.prsTimer !== timer) return
      run.prsTimer = null
      this.pollPrs(run)
    }, this.deps.prsEveryMs ?? BASE_INTERVAL_MS)
    run.prsTimer = timer
    void this.readPrs(run).then((pulls) => run.enqueue(() => this.journalNarrow(run, pulls)))
  }

  /** The PRs of the branches of the Tickets of the run's Waves; none when there is no reader or it fails. */
  private async readPrs(run: Run): Promise<readonly PullRequest[]> {
    const prs = this.deps.prs
    if (prs === undefined || run.waveTickets.size === 0) return []
    const branches = [...run.waveTickets].map((num) => `${run.epic}/${ticketNumber(num)}`)
    try {
      // By the branch alone: what somebody writes on the PR of their own fork is not this run's (worfy-polish ticket 593).
      return (await prs.read(run.root, branches)).pulls.filter((pull) => pull.foreignFork !== true)
    } catch (error) {
      console.warn(`[autopilot] ${run.projectId}: could not read the pull requests`, error)
      return []
    }
  }

  /** The read of the PRs before `run-stopped` (endRead). */
  private lastPrs(run: Run): Promise<readonly PullRequest[]> {
    return this.endRead(run, () => this.readPrs(run), [])
  }

  /**
   * A read before `run-stopped`: END_READ_MS at most, and over as soon as a Force stop or the app's
   * quit comes (Run.rush); `none` when one has come already or the time is up. An answer after that is dropped.
   */
  private endRead<T>(run: Run, read: () => Promise<T>, none: T): Promise<T> {
    return run.rushed ? Promise.resolve(none) : this.within(END_READ_MS, () => Promise.race([read(), run.rushing.then(() => none)]), none)
  }

  /** What `read` answers within `ms`; `none` after that. */
  private async within<T>(ms: number, read: () => Promise<T>, none: T): Promise<T> {
    const clock = this.deps.prsClock ?? realClock
    let timer: unknown = null
    const limit = new Promise<T>((done) => {
      timer = clock.setTimeout(() => done(none), this.deps.endReadMs ?? ms)
    })
    try {
      return await Promise.race([read(), limit])
    } finally {
      clock.clearTimeout(timer)
    }
  }

  /**
   * One `narrow-round` line for each narrow-round state on the PRs of the run's Wave Tickets not
   * journaled yet in this run, in comment order (worfy-harness ticket 20). A comment made before the
   * run started (gh's `createdAt`) belongs to an earlier run or a closed PR and is skipped; one whose
   * time gh did not give is taken. Nothing once the run is done: a read that answers after
   * run-stopped writes nothing.
   */
  private async journalNarrow(run: Run, pulls: readonly PullRequest[]): Promise<void> {
    if (run.done) return
    for (const pull of [...pulls].sort((a, b) => a.number - b.number)) {
      const ref = parseTicketBranch(pull.branch)
      if (ref === null || ref.epic !== run.epic || !run.waveTickets.has(ref.num)) continue
      for (const state of pull.narrow ?? []) {
        if (state.at !== null && Date.parse(state.at) < run.startedAt) continue
        const key = `${ref.num}:${state.outcome}`
        if (run.narrowJournaled.has(key)) continue
        run.narrowJournaled.add(key)
        await this.write(run, { kind: 'narrow-round', ticket: ticketNumber(ref.num), outcome: state.outcome, text: state.text })
      }
    }
  }

  /**
   * Marks the run alive every ALIVE_EVERY_MS while it goes on, also through a wait of hours that writes no line: after a
   * crash the mark says when the run was cut off (checkpoint.ts). A timer of real time, not the waits' own: while the
   * computer sleeps it does not fire, so the sleep is not marked.
   */
  private markAlive(run: Run): void {
    if (run.aliveTimer !== null || run.cycle.phase === 'stopped' || run.cycle.suspended === true) return
    run.aliveTimer = setInterval(() => {
      run.journal?.alive?.().catch((error: unknown) => console.warn(`[autopilot] ${run.projectId}: could not mark the run alive`, error))
    }, this.deps.aliveEveryMs ?? ALIVE_EVERY_MS)
    run.aliveTimer.unref()
  }

  /** Clears the settle, tasks, quiet-turn, PR and Limits timers of the run, and the one that marks it alive. */
  private stopTimers(run: Run): void {
    if (run.aliveTimer !== null) clearInterval(run.aliveTimer)
    run.aliveTimer = null
    if (run.prsTimer !== null) (this.deps.prsClock ?? realClock).clearTimeout(run.prsTimer)
    run.prsTimer = null
    run.settleTimer?.cancel()
    run.settleTimer = null
    this.clearTasksTimer(run)
    if (run.hungTimer !== null) (this.deps.tasksClock ?? realClock).clearTimeout(run.hungTimer)
    run.hungTimer = null
    run.limits?.cancel()
    run.retry?.cancel()
    this.cancelBoundary(run)
  }

  /**
   * Carries the refusals the guard appended to the files of the run's Sessions since the last read into the Journal as
   * `guard-deny` (worfy-harness-guarantees ticket 10), one read after another so a line is never carried twice. A file
   * that cannot be read is tried again the next time.
   */
  private readGuardLogs(run: Run): Promise<void> {
    run.guardRead = run.guardRead.then(async () => {
      for (const [file, { tail, session }] of run.guardTails) {
        let refusals: GuardRefusal[]
        try {
          refusals = await tail.read()
        } catch (error) {
          console.warn(`[autopilot] ${run.projectId}: could not read the guard's refusals in ${file}`, error)
          continue
        }
        for (const refusal of refusals) await this.write(run, guardDenyFields(refusal, session, homedir()))
      }
    })
    return run.guardRead
  }

  /**
   * One line of the run's journal; `epic`: the Epic it is about, the one the run is on when absent. A line that cannot
   * be written is lost, but `run-stopped`, `run-suspended` and `continue-refused` are tried once more: without them the
   * journal reads as cut off by a crash just now (checkpoint.ts). A second failure goes into the state's message (stopUnwritten).
   */
  private async write(run: Run, fields: JournalEventFields, epic = run.epic): Promise<void> {
    // After the last line of a quit nothing more: run-suspended is the run's last line until a start continues it.
    if (run.journal === null || run.sealed) return
    this.markAlive(run)
    if (fields.kind === 'run-stopped') return (run.stopLine ??= this.append(run, run.journal, fields, epic))
    return this.append(run, run.journal, fields, epic)
  }

  /** The line of write() in `journal`. */
  private async append(run: Run, journal: RunJournalLike, fields: JournalEventFields, epic: string): Promise<void> {
    // A stopped run that waits for its tasks is not among `runs`.
    if (this.atOnce) journal.writeAtOnce?.()
    try {
      await journal.append(fields, epic)
    } catch (error) {
      console.error(`[autopilot] ${run.projectId}: could not write ${fields.kind} to the journal`, error)
      if (fields.kind !== 'run-stopped' && fields.kind !== 'run-suspended' && fields.kind !== 'continue-refused') return
      try {
        await journal.append(fields, epic)
      } catch (again) {
        console.error(`[autopilot] ${run.projectId}: could not write ${fields.kind} to the journal the second time`, again)
        run.stopUnwritten = true
      }
    }
  }

  private snapshot(run: Run): AutopilotState {
    const limitsUntil = run.running ? (run.limits?.until ?? null) : null
    const retryUntil = run.running ? (run.retry?.until ?? null) : null
    const retry = retryUntil === null ? null : (run.retry?.retry ?? null)
    const boundary = run.running ? run.boundary : null
    const resumesAt = limitsUntil ?? retryUntil ?? boundary?.until ?? null
    const wait = run.running ? run.wait : null
    const waitingFor = wait !== null ? 'orchestrator' : limitsUntil !== null ? 'limits' : retryUntil !== null ? 'retry' : boundary?.cause
    const windowReason = waitingFor === 'start-window' ? boundary?.reason : undefined
    const held = heldNow(run)
    // From the click on: the run's step for it may still wait behind another one.
    const stopping = run.running && (run.cycle.stopping || run.stopRequested)
    const live = run.running ? this.liveTasks(run) : []
    return {
      projectId: run.projectId,
      epic: run.epic,
      queue: run.queue.map((epic, at) => {
        const outcome = run.outcomes.get(epic)
        return { epic, status: outcome !== undefined ? QUEUE_STATUS[outcome] : at === run.index ? 'running' : 'next' }
      }),
      index: run.index,
      status: !run.running ? 'stopped' : resumesAt !== null || wait !== null ? 'waiting' : 'running',
      wave: run.cycle.wave,
      backgroundTasks: run.running ? live.length : run.returnedTasks,
      resumesAt,
      ...(waitingFor === undefined ? {} : { waitingFor }),
      ...(wait === null ? {} : { busy: { turn: wait.busy.turn, queued: wait.busy.queued, tasks: journalTasks(wait.busy.tasks) }, waitingSince: wait.since }),
      ...(limitsUntil === null ? {} : { limitsWindow: run.limits?.window ?? null }),
      ...(limitsUntil !== null && run.limits?.rateLimited === true ? { rateLimited: true as const } : {}),
      ...(windowReason === undefined ? {} : { windowReason }),
      ...(retry === null ? {} : { retry }),
      reason: run.done ? run.cycle.reason : null,
      message: shownMessage(run, run.refusal),
      resumable: run.done ? resumableOf(run) : [],
      ...marksField(run.marks),
      ...(run.running && run.continuation !== null && run.cycle.asked === undefined
        ? { continuing: { tickets: [...run.continuation.tickets], attempt: run.continuation.attempt, of: run.continuation.of } }
        : {}),
      ...(held.length === 0 || live.length === 0 ? {} : { held: { tickets: held, tasks: journalTasks(live) } }),
      stopping,
      ticketsInWork: stopping ? run.cycle.inWork.length : 0,
      harnessBehind: this.harness.get(run.projectId) ?? null,
      ...(run.running ? { machine: this.deps.machine?.() ?? null, unasked: [...run.unasked] } : {}),
      ...(run.journal === null ? {} : { run: run.journal.run }),
      ...(run.done && run.stoppedAt !== null ? { ended: { at: run.stoppedAt, duration: Math.max(0, run.stoppedAt - run.startedAt), ...waveTicketCounts(run) } } : {}),
      revision: this.revision,
    }
  }

  private publish(projectId: string): void {
    this.revision += 1
    const state = { ...this.state(projectId), revision: this.revision }
    if (!this.runs.has(projectId)) this.last.set(projectId, state)
    try {
      this.deps.onChange?.(state)
    } catch (error) {
      console.warn('[autopilot] could not report a state', error)
    }
  }
}
