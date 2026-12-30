// The session part of a Vendor driver (ADR-0094 item 2): how worfy starts and drives the Vendor's
// agent for a Session. The Session (src/main/agent/session.ts) talks to its agent only through these
// types: a SessionHandle per process of the agent, worfy's AgentEvents out of it, worfy's message
// and permission types into it. The Vendor's own messages never leave its driver.
import type { Attachment } from '../../shared/agent/attachments'
import type { SlashCommand } from '../../shared/agent/commands'
import type { AgentEvent } from '../../shared/agent/events'
import type { SideReply } from '../../shared/agent/side-question'
import type { Question } from '../../shared/agent/questions'
import type { ModelOption, SessionSettings } from '../../shared/agent/settings'
import type { SessionKind } from '../../shared/ipc/sessions'
import type { SessionAccount } from '../../shared/vendors/account'
import type { AutoApprovalMode } from '../../shared/settings/app-settings'
import type { ApprovalRequest, Decision } from '../agent/auto-approve/policy'
import { dataRoot } from '../storage/paths'

/** The variable that names the Epic of a Session that runs a Wave (SessionStart.epic; read by harness/hooks/after-compact.mjs). */
export const EPIC_VARIABLE = 'WORFY_EPIC'

/**
 * The variables the guard hook of the Harness reads (harness/hooks/guard.mjs, section 5; worfy-harness-guarantees
 * ticket 06): `1` in a Session no person is at, which gets a refusal where a manual one is asked; and worfy's data
 * folder when WORFY_DATA_DIR moved it off the platform's default, which the guard protects (the defaults it knows).
 */
export const UNATTENDED_VARIABLE = 'WORFY_UNATTENDED'
export const GUARD_DATA_VARIABLE = 'WORFY_GUARD_DATA_DIR'

/**
 * `1` in the Session of a scheduled run (worfy-schedules ticket 06; ADR-0118, how Q1 of the spec holds): its own mark,
 * apart from WORFY_UNATTENDED, which an Autopilot run's Session has too. The run sets it among the variables of its
 * launch (src/main/schedules/run.ts, scheduleLaunch), so the agent's process gets it in every Auto-approval mode; the
 * guard hook of the Harness reads it on Codex (worfy-schedules ticket 15).
 */
export const SCHEDULED_RUN_VARIABLE = 'WORFY_SCHEDULED_RUN'

/**
 * The id of the scheduled run, beside its mark (worfy-polish ticket 372): in a run bin/pr-review-draft writes only the
 * review drafts that name this one (`agent.run`).
 */
export const SCHEDULED_RUN_ID_VARIABLE = 'WORFY_SCHEDULED_RUN_ID'

/**
 * Starts the review draft of a pull request (`<owner>/<name>#<N>`) for a scheduled run: answers what the agent does next,
 * rejects with the reason it may not (src/main/schedules/reviews.ts).
 */
export type ReviewStarter = (pull: string) => Promise<string>

/** The guard's variables of a Session: none for a manual Session of worfy at its default data folder. */
export function guardVariables(unattended: boolean, env: Readonly<Record<string, string | undefined>> = process.env): Record<string, string> {
  return {
    ...(unattended ? { [UNATTENDED_VARIABLE]: '1' } : {}),
    ...(env.WORFY_DATA_DIR ? { [GUARD_DATA_VARIABLE]: dataRoot(env) } : {}),
  }
}

/** A message of the user, in worfy's types rather than the Vendor's. */
export interface SessionMessage {
  text: string
  attachments: readonly Attachment[]
}

/**
 * A process the Vendor's agent runs in, as far as a Session waits for its exit (Node's ChildProcess
 * has all of it). A process without a pid never started (spawn failed) and is not waited for.
 */
export interface AgentProcess {
  readonly pid?: number | undefined
  readonly exitCode: number | null
  readonly signalCode: NodeJS.Signals | null
  kill(signal: NodeJS.Signals): boolean
  once(event: 'exit', listener: () => void): unknown
}

type PermissionRequestEvent = Extract<AgentEvent, { type: 'permission_request' }>

/**
 * A request for the user's permission as the Vendor's driver puts it: the `permission_request`
 * event without its id, which the Session gives it, and the signal with which the Vendor withdraws it.
 * `remember`: what an `allow_always` answer remembers, when it is narrower than `subject` (Claude: the
 * tool and its command, file or host, worfy-polish ticket 253); absent — the subject; null — nothing, and
 * no answer remembered before answers the request either (ticket 256). It never goes out with the event.
 * `server`: for a tool of an MCP server, the one its name leads to in the process that asks (AskServer); an answer
 * remembered for another one under the same name does not answer the request. It never goes out with the event either.
 * `agent`: the Subagent that asks, by the Vendor's id (Claude: agentID, the id of its task; Codex: its thread); absent or
 * null — the main thread, whose request ends with its turn; UNKNOWN_AGENT (permissions.ts) — not known. It does not go out with the event.
 * `choice`: the request asks the person to decide something, not to permit a call — a plan, a change of the Profile —, so
 * Auto-approval All leaves it to them (worfy-polish ticket 497). It does not go out with the event.
 */
export type PermissionAsk = Omit<PermissionRequestEvent, 'type' | 'requestId' | 'at'> & { signal: AbortSignal; remember?: string | null; server?: AskServer; agent?: string | null; choice?: boolean }

/** The MCP server a tool's name leads to: the same name may lead to another one after a Restart (worfy-polish ticket 334). */
export interface AskServer {
  /** The server's name, as the names of its tools have it. */
  name: string
  /** The id of the Integration behind it; null: a server of the Vendor's own config. */
  integration: string | null
  /** What it is, in words for the person. */
  title: string
}

/** Questions with answer options to the user (Claude Code's AskUserQuestion), and the signal that withdraws them. */
export interface QuestionAsk {
  toolUseId: string | null
  questions: Question[]
  signal: AbortSignal
  /** The Subagent that asks, as PermissionAsk.agent. */
  agent?: string | null
}

/** What became of questions: answered (question text → the answer), declined by the user, or cancelled. */
export type QuestionReply = { outcome: 'answered'; answers: Record<string, string> } | { outcome: 'declined' } | { outcome: 'cancelled' }

/** Who asked and why, as an unattended refusal reports them; a field the Vendor did not give is absent. */
export interface RefusalDetails {
  agent?: string
  reason?: string
}

/**
 * The answer of PermissionAsker.ask when the user said yes and worfy could not let the call start (worfy-polish ticket
 * 504): no cancel, the turn goes on. The user was told by a notice.
 */
export const NOT_STARTED: unique symbol = Symbol('allowed, not started')

/** What the agent reads of such a call, where its Vendor takes words with a refusal. */
export const NOT_STARTED_MESSAGE =
  'The user allowed this call, but worfy could not save its record of the Session, so it did not start the call. Nothing was run. The user did not refuse it: it can be asked for again.'

/** The id of the option picked; null: cancelled. */
export type PermissionPick = string | null | typeof NOT_STARTED

/**
 * Where a driver takes the user's answers from: the Session's own gate (src/main/agent/permissions.ts),
 * which outlives the processes of the Session.
 */
export interface PermissionAsker {
  /**
   * Asks the user; answers the id of the option picked, or null when the request was cancelled
   * (Interrupt, /clear, the close, a crash, the end of the turn or the Subagent that asked, or the Vendor's own signal). An option of kind `allow_always`
   * picked once answers every later request of the same `remember` key (or subject) in this Session at once,
   * never one whose `remember` is null, nor one whose name leads to another `server` by then: that name's answers are
   * forgotten, and the user is told why it is asked again. NOT_STARTED: allowed, but the call must not start.
   */
  ask(request: PermissionAsk): Promise<PermissionPick>
  /**
   * The answer of Auto-approval All to `request` (worfy-polish ticket 497, ADR-0098, Amendment 2026-12-26): the id of its
   * option of kind `allow`, for this one request, told as an `auto_approval` event. Null when the mode of the Session's
   * Project, read now, is another one or cannot be read, and for a `choice`. ask() begins with it; a driver asks it by
   * itself before it answers a request of an unattended Session. Absent: an asker without the mode, never All.
   */
  approveAll?(request: PermissionAsk): string | null
  askQuestions(request: QuestionAsk): Promise<QuestionReply>
}

/** Where the agent's shell stands for one tool call, as the Vendor tells it; null: the Vendor did not tell. */
export interface ApprovalWhere {
  /** The shell's current folder at the call, after the folder changes of the calls before. */
  cwd: string | null
  /** A folder of the Session's own the Vendor names for the agent's scratch files, if it has one. */
  scratchpad: string | null
  /** The whole environment the agent's process started with, when the driver knows it. */
  env?: Readonly<Record<string, string | undefined>> | undefined
  /**
   * The variables of `env` whose value each command surely gets, when the Vendor may leave the others out of the
   * command's shell (Codex: none, worfy-auto-approve ticket 14); absent: all of `env`.
   */
  known?: readonly string[] | undefined
}

/** One decision of the approval policy as the driver reports it: the `auto_approval` event without its time. */
export type ApprovalDecided = Omit<Extract<AgentEvent, { type: 'auto_approval' }>, 'type' | 'at'>

/**
 * The approval policy of an unattended Session (worfy-auto-approve ticket 04): what the driver asks
 * instead of refusing every permission request. The mode is read at each request, so a switch
 * counts from the next one.
 */
export interface SessionApproval {
  /**
   * Off: refuse as before, and ask nothing else; Shadow: judge, record, refuse as before; On: answer by the decision; All:
   * as On, for what PermissionAsker.approveAll left.
   */
  mode(): AutoApprovalMode
  /** The policy's decision on a request; never rejects (a failure is a deny). */
  judge(request: ApprovalRequest, where: ApprovalWhere): Promise<Decision>
  /** Told each decision of Shadow and On, and what All left to the policy, as the agent got it. */
  decided(decision: ApprovalDecided): void
  /** Whether a parked request may wait for the owner now (worfy-auto-approve ticket 07); absent: it may. */
  parks?(): boolean
  /**
   * A scheduled run's answer about `git push` or `gh pr create` (worfy-schedules tickets 13 and 06; ADR-0118, how Q1 of
   * the spec holds), asked by the driver's hook before the owner is, in every mode: `refuse` — a hard deny, no question;
   * `ask` — the owner decides. Absent: no Session of a scheduled run, and the hook asks nothing. Never rejects.
   */
  judgePush?(request: ApprovalRequest, where: ApprovalWhere): Promise<PushVerdict>
}

/** What a scheduled run says about a push (SessionApproval.judgePush): refuse it, or ask the owner; with the policy's decision. */
export interface PushVerdict {
  answer: 'refuse' | 'ask'
  decision: Decision
}

/** What the agent of a Session is started with; the same for a start and a resume. */
export interface SessionStart {
  cwd: string
  /** The model, effort and permission preset the agent starts with; null model and effort: the Vendor's default. */
  settings: SessionSettings
  /**
   * No person is at the Session (Autopilot): nothing may wait for the UI, a permission request is refused at once.
   * Read again at each permission request: a stopped run gives its Session back to a person as it runs
   * (Session.becomeAttended, worfy-autopilot-queue ticket 08), and the next request goes to `permissions`.
   */
  unattended: boolean
  /** The Session is a Project's Orchestrator (SessionLaunch.orchestrator). */
  orchestrator: boolean
  /**
   * The SessionKind (SessionLaunch.kind, worfy-product-session ticket 01); absent: a plain Session. A
   * driver that runs the kind gives its agent the kind's limits (Claude: a Product Session, ticket 02).
   */
  kind?: SessionKind | undefined
  /** Answers the agent's permission requests and questions; not asked when `unattended`. */
  permissions: PermissionAsker
  /** Told of each request an unattended Session refused: what was asked about, the refusal given, who asked and why. */
  refused(subject: string, message: string, details: RefusalDetails): void
  /** The approval policy of an unattended Session (Autopilot); absent: every request is refused, as `refused` says. */
  approval?: SessionApproval | undefined
  /**
   * Variables the agent's process gets over its own environment (the Run's TMPDIR and git environment,
   * worfy-auto-approve ticket 04), read when the process starts; absent: none.
   */
  environment?: Readonly<Record<string, string>> | undefined
  /**
   * The Epic whose Waves the Session runs (SessionLaunch.epic, worfy-continuity ticket 12): the agent's
   * process gets `WORFY_EPIC` (Claude: also a line of the system prompt). Absent: a Session of no Wave.
   */
  epic?: string | undefined
  /**
   * The file of the guard's refusals (worfy-harness-guarantees ticket 10, src/main/agent/guard-log.ts): the agent's
   * process gets `WORFY_GUARD_LOG` (GUARD_LOG_VARIABLE), and the Harness's guard hook appends a line to it on each
   * refusal. Absent: the guard writes nothing, as in a terminal.
   */
  guardLog?: string | undefined
  /**
   * The MCP servers turned off for this Session (Turn off for this Session, worfy-mcp-live ticket 03):
   * a driver whose mcp part `restarts` starts its agent without them. Absent or empty: none.
   */
  mcpOff?: readonly string[] | undefined
  /** The folder of the Project's private skills of a scheduled run (SessionLaunch.privateSkills); only the Claude driver takes it. */
  privateSkills?: string | undefined
  /** The way of a scheduled run to start review drafts (SessionLaunch.startReview); only the Claude driver takes it. */
  startReview?: ReviewStarter | undefined
  /**
   * The Vendor account the Session runs under, from its record (SessionLaunch.account, worfy-accounts ticket 06): the
   * same for every process of the Session. The driver puts the account's folder into its agent's environment from
   * worfy-accounts ticket 08 on; absent: a Session that records no account.
   */
  account?: SessionAccount | undefined
  /**
   * The owner's enabled Habits of the Session's Project, read at each prompt (worfy-habits ticket 03): the
   * driver gives them to the model beside the user's text, never in it — Claude through a UserPromptSubmit hook of the
   * query, Codex in `developerInstructions` of the thread and a `thread/inject_items` when the list changed. Empty: the
   * Session is in no Project, or its Project has none on. Absent: the registry gives no Habits.
   */
  habits?: (() => readonly string[]) | undefined
  /** The agent's process' stderr, kept to explain a crash. */
  stderr(data: string): void
  /** Told of each process the agent starts, so the Session can wait for its exit. */
  spawned(process: AgentProcess): void
  /**
   * The handle of the process before this one in the same Session, if any: what the driver keeps of
   * a Session across its processes comes over from it (Claude: the catalog of slash commands).
   */
  previous?: SessionHandle | undefined
}

/**
 * One live process of a Vendor's agent for a Session, in worfy's types only: the Vendor's own messages
 * never come out of it. A Session whose process died gets a new handle from `resume`.
 */
export interface SessionHandle {
  /** Sends a message: queued while a turn runs, or into the turn when the Vendor can steer. */
  send(message: SessionMessage): Promise<void>
  interrupt(): Promise<void>
  /**
   * Moves the running foreground call `toolUseId` — a command or a Subagent — to the background: the call answers at
   * once, the turn goes on, and the end of the task comes as that of any background task (worfy-polish ticket 205).
   * Always of one call: without an id the SDK answers true whatever it did. False: nothing was moved. Rejects with the agent's refusal. null: the running agent
   * cannot. Absent: a Vendor that cannot.
   */
  moveToBackground?(toolUseId: string): Promise<boolean> | null
  /**
   * Whether the main thread waits for its Subagents now, for a Vendor whose Subagents all work beside it (Codex:
   * a `wait` call that has not answered); worfy-polish ticket 413. Absent: a Vendor whose turn waits for each Subagent
   * that is not among its background tasks (Claude Code).
   */
  waitsForSubagents?(): boolean
  /**
   * The Vendor starts no turn with the end of a background task: its agent waits for the task itself (Codex), so nobody
   * waits for such a turn (worfy-polish ticket 601). Absent: a Vendor that starts one with the task's report (Claude Code).
   */
  readonly noReportTurn?: true
  /** Ends the process: its events end, and a permission request it still has open is withdrawn. */
  close(): void
  /** null: the Vendor's default model (for Claude, the user's own model from settings.json). */
  setModel(model: string | null): Promise<void>
  /** A level of the Vendor's `effortLevels`; null: the model's default (for Claude, the user's own). */
  setEffort(effort: string | null): Promise<void>
  /** The id of one of the Vendor's `permissionPresets`. */
  setPermissionPreset(id: string): Promise<void>
  /** The model picker's rows the running agent offers; empty when it cannot say. The default model is `value: null`. */
  models(): Promise<ModelOption[]>
  /** The slash menu's rows: those the running agent lists, else what it last said of them. */
  commands(): Promise<SlashCommand[]>
  /**
   * Asks a side question (`/btw`, worfy-polish ticket 181): answered from the conversation, also while a turn runs,
   * and kept out of it. Never rejects. null: the running agent takes none. Absent: a Vendor without side questions.
   */
  askAside?(question: string): Promise<SideReply> | null
  /**
   * What the agent does, as worfy's events. `account` comes once the agent answered its start check:
   * until then the Session is `starting`. `init` comes at the start of every turn and `result` at its
   * end; `context` after each `result` and each compaction (the Session passes on only a change).
   * Ends when the process is gone, with an error that says why; a start the agent never confirmed —
   * the start check failed before any message was sent and any turn began — ends it with that error.
   */
  events: AsyncIterable<AgentEvent>
}

export interface SessionPart {
  /**
   * Starts the agent of a new Session. `sessionId`: the id the Session gives it, where the Vendor
   * lets worfy name its session (Claude); the Vendor's own id comes with `init` in any case.
   */
  start(opts: SessionStart & { sessionId?: string | undefined }): Promise<SessionHandle>
  /** Starts the agent again on the Vendor's session `id`: a Session reopened, or one whose process died. */
  resume(id: string, opts: SessionStart): Promise<SessionHandle>
  /**
   * The settings `settings` in this Vendor's own terms, for a Session about to run on it: a permission
   * setting or an effort level the Vendor does not offer (the defaults name Claude Code's mode; a pick
   * saved before the pickers read the capabilities) becomes the Vendor's nearest one. Absent: the
   * settings as they are.
   */
  settingsFor?(settings: SessionSettings): SessionSettings
}
