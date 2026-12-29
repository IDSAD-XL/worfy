// The types at the boundary of Claude Code under the Claude driver's SessionHandle
// (src/main/vendors/claude/session.ts): what it reads of the SDK's query and how a query is started.
// Structural, without the SDK's import (ADR-0094 item 4). The Session's own types (EventSink,
// SessionInfo, SessionControls) live here too, as importers read them from src/main/agent/session.ts.
import type { BackgroundTask } from '../../../shared/agent/background-tasks'
import type { AgentEvent, QueueSnapshot, SessionCacheFacts, SessionState } from '../../../shared/agent/events'
import type { EffortChoice, PermissionModeChoice, SessionSettings } from '../../../shared/agent/settings'
import type { SessionKind } from '../../../shared/ipc/sessions'
import type { ToolUseGuard } from '../../vendors/claude/options'
import type { AgentProcess, ReviewStarter } from '../../vendors/session'
import type { UserContent } from '../attachments'
import type { CommandInfoLike } from '../commands'
import type { ProfileChangeAsker } from '../../mcp/canvas-server'
import type { ProductWriteAsker } from '../product-guard'
import type { Session } from '../session'

/** What accountInfo() returns, as far as worfy reads it (ADR-0009). */
export interface AccountInfoLike {
  email?: string | undefined
  subscriptionType?: string | undefined
  tokenSource?: string | undefined
  apiProvider?: string | undefined
}

/** A row of supportedModels(), as far as worfy reads it (ticket 06, question 6). */
export interface ModelInfoLike {
  value: string
  displayName?: string | undefined
  supportsEffort?: boolean | undefined
  supportedEffortLevels?: readonly string[] | undefined
}

/** A Claude Code process as far as a Session watches it (AgentProcess). */
export type ClaudeCodeProcess = AgentProcess

/**
 * A user message as worfy gives it to Claude Code: the part of the SDK's SDKUserMessage it fills.
 * `content` is the text alone, or image blocks and then the text (attachments.ts, userContent).
 */
export interface ClaudeUserMessage {
  type: 'user'
  message: { role: 'user'; content: UserContent }
  parent_tool_use_id: null
  origin: { kind: 'human' }
}

/** The options of canUseTool that worfy reads (SDK 0.3.289, test/fixtures/sdk-messages/can-use-tool.json). */
export interface PermissionRequestOptions {
  signal: AbortSignal
  suggestions?: readonly unknown[] | undefined
  toolUseID?: string | undefined
  title?: string | undefined
  description?: string | undefined
  blockedPath?: string | undefined
  /** Claude Code says the request must not offer a lasting "don't ask again". */
  suppressAlwaysAllowRule?: boolean | undefined
  /** Why Claude Code asks: which of its checks fired. */
  decisionReason?: string | undefined
  /** The Subagent that asks; absent for the Session's own turn. */
  agentID?: string | undefined
  /** The tool's card is where the user answers (AskUserQuestion); worfy reads the tool's name instead. */
  requiresUserInteraction?: boolean | undefined
}

/** The answer canUseTool gives Claude Code; a subset of the SDK's PermissionResult. */
export type PermissionAnswer = { behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string; interrupt?: boolean }

/** canUseTool as the Claude driver hands it to the query (options.ts passes it to the SDK). */
export type CanUseToolHandler = (toolName: string, input: Record<string, unknown>, options: PermissionRequestOptions) => Promise<PermissionAnswer>

/** The part of the SDK's Query a Session uses; fake-query.ts implements it too. */
export interface QueryHandle extends AsyncIterable<unknown> {
  interrupt(): Promise<unknown>
  /**
   * Ctrl+B of Claude Code's terminal (worfy-polish ticket 205): moves the foreground task the tool call `toolUseId`
   * started to the background, or all of them without an id. False: an id that matches none; rejects when background
   * tasks are turned off. Optional, as a query that lacks it moves nothing.
   */
  backgroundTasks?(toolUseId?: string): Promise<boolean>
  close(): void
  accountInfo(): Promise<AccountInfoLike>
  /** undefined: Claude Code's default model. */
  setModel(model?: string): Promise<void>
  /**
   * Since SDK 0.3.332 it answers with the mode now in effect (or nothing, depending on the host);
   * worfy does not read the answer.
   */
  setPermissionMode(mode: PermissionModeChoice): Promise<unknown>
  /** How the SDK changes effort mid-session (ticket 06); null goes back to the model's default. */
  applyFlagSettings(settings: { effortLevel?: EffortChoice | null }): Promise<void>
  supportedModels(): Promise<ModelInfoLike[]>
  /** The slash commands and skills (ticket 20); optional, as a query that lacks it lists those of system/init. */
  supportedCommands?(): Promise<CommandInfoLike[]>
  /**
   * How full the context window is (worfy-polish ticket 23), read leniently (contextUsageOf);
   * optional, as a query that lacks it reports no usage.
   */
  getContextUsage?(opts?: { detail?: 'summary' | 'full' }): Promise<unknown>
  /**
   * The MCP servers of the query and how each one is (worfy-mcp-live ticket 02), read leniently
   * (mcpServerRowsOf); optional, as a query that lacks it reports the servers of its last system/init.
   */
  mcpServerStatus?(): Promise<unknown>
  /**
   * Connects the MCP server `serverName` again (worfy-mcp-live ticket 02). Its neighbour
   * toggleMcpServer is left out on purpose: it writes the user's .claude.json, so worfy never calls it.
   */
  reconnectMcpServer?(serverName: string): Promise<void>
  /**
   * Reads the user's plugins and MCP config again (worfy-mcp-live ticket 03): a server the list allows,
   * added while the query runs, joins it (the spike of ticket 01). Its answer is read leniently, only
   * its `mcpServers`; optional, as a query that lacks it takes in nothing.
   */
  reloadPlugins?(): Promise<unknown>
}

/**
 * The owner's enabled Habits of the Project folder `cwd` is in, at most MAX_ENABLED, in their order (worfy-habits
 * ticket 03; src/main/agent/app-registry.ts sessionHabitsOf); empty when the folder is in no Project. May throw: the
 * prompt then goes without them.
 */
export type SessionHabits = (cwd: string) => readonly string[]

/**
 * Whether Auto-approval of the Project folder `cwd` is in is All now (worfy-polish ticket 497; src/main/agent/app-registry.ts
 * sessionApprovesAll); false when the folder is in no Project. May throw: the request is then answered as at Off.
 */
export type SessionApprovesAll = (cwd: string) => boolean

/**
 * What must be done before the agent gets the "yes" to an open permission request about the call `toolUseId`, null when the
 * request names none (worfy-polish ticket 504; LiveSessions.beforeYes, src/main/agent/live-sessions.ts): null when nothing
 * must, else a promise of how that ended: `go`, the call may start; `cancel`, worfy stops its agents to quit; `failed`,
 * the call must not start, and the turn goes on. `over` aborts when nobody waits for the answer any more.
 */
export type SessionBeforeYes = (toolUseId: string | null, over: AbortSignal) => Promise<YesEnd> | null
export type YesEnd = 'go' | 'cancel' | 'failed'

export interface QueryRequest {
  /**
   * The user's messages: ClaudeUserMessage, as the Claude driver writes them.
   * shortcut: typed `any` — the Project profile draft (src/main/projects/connect.ts) still passes the
   * SDK's own SDKUserMessage here, and this file may not name the SDK (ADR-0094 item 4);
   * test/contract/sdk-compat.test.ts holds ClaudeUserMessage to SDKUserMessage. Redo when
   * worfy-multi-vendor ticket 16 moves the queries into the Claude driver.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the shortcut above
  prompt: AsyncIterable<any>
  cwd: string
  /**
   * The id of the Vendor account the Session runs under (SessionLaunch.account): the Limits its events tell of are that
   * account's, whatever its Project names by then (LimitsByAccount.observe). Absent: a Session that records none.
   */
  account?: string | undefined
  /** SDK session id to continue. */
  resume: string | undefined
  /**
   * The id a new SDK session is to have (SDK option `sessionId`): set when `resume` is not, so the
   * Session's id is known before system/init. Never set together with `resume`.
   */
  sessionId?: string | undefined
  /** Claude Code's stderr, kept to explain a crash. */
  stderr: (data: string) => void
  /**
   * The MCP servers turned off for this Session (Turn off, worfy-mcp-live ticket 03): Claude Code starts
   * without them (sessionOptions). Absent or empty: none.
   */
  mcpOff?: readonly string[] | undefined
  /**
   * Told the Profile's list of MCP servers the query starts with (ADR-0021), once the factory has read
   * it: null — no list, a Session outside every Project, which gets every server of the user. The Claude
   * driver tells a server outside the list as `not-allowed` by it (worfy-mcp-live ticket 05). Absent: not told.
   */
  mcpListed?: ((allowlist: readonly string[] | null) => void) | undefined
  /**
   * Told the Harness folder the query carries inline (sessionHarnessPlugin), once the factory has looked for
   * it: null — none, the old Harness is on the machine. The Claude driver checks the plugins of system/init
   * against it (worfy-harness-guarantees ticket 07). Absent: not told.
   */
  harnessGiven?: ((dir: string | null) => void) | undefined
  /**
   * The addresses of the user's remote MCP servers, by name, from the MCP inventory's last answer
   * (worfy-mcp-live ticket 12): an allowed one goes into the Profile's list by its address (sessionOptions).
   * Main only: never in a row, a log or the Journal. Absent: no answer yet.
   */
  mcpAddresses?: ReadonlyMap<string, string> | undefined
  /** The model, effort and permission mode the query starts with. */
  settings: SessionSettings
  /** Answers Claude Code's permission requests: the Claude driver's canUseTool over the Session's gate (permissions.ts). */
  canUseTool: CanUseToolHandler
  /** No person is at the Session (session-settings.ts): Claude Code must run in bypassPermissions. A Session always sets it. */
  unattended?: boolean | undefined
  /**
   * Whether a person is at the Session now (SessionStart.unattended, read at each call): a stopped run gives an unattended
   * Session back to a person in the same process (Session.becomeAttended). The memory guard of a query that starts
   * unattended reads it at each tool call (worfy-memory ticket 02, Q12). Absent: no one, as long as `unattended` holds.
   */
  attended?: (() => boolean) | undefined
  /**
   * Told of each Claude Code process the query starts (app-registry.ts, through the SDK's
   * spawnClaudeCodeProcess), so the Session can wait for its exit. A Session always sets it; a
   * factory with no process of its own (the fake agent) never calls it.
   */
  spawned?: ((process: ClaudeCodeProcess) => void) | undefined
  /**
   * The Session is a Project's Orchestrator, Autopilot's included (SessionLaunch.orchestrator): its
   * Claude Code gets the Orchestrator's autocompact window, any other Session the other one
   * (app-registry.ts). A Session always sets it.
   */
  orchestrator?: boolean | undefined
  /**
   * The SessionKind (SessionLaunch.kind, worfy-product-session ticket 01): a Product Session's Claude Code
   * gets its limits (ticket 02, src/main/agent/product-guard.ts). Absent: a plain Session.
   */
  kind?: SessionKind | undefined
  /**
   * The Epic whose Waves the Session runs (SessionStart.epic, worfy-continuity ticket 12): `WORFY_EPIC` in
   * Claude Code's environment and a line of the system prompt (options.ts, waveInstructions). Absent: neither.
   */
  epic?: string | undefined
  /** The file of the guard's refusals (SessionStart.guardLog): `WORFY_GUARD_LOG` in Claude Code's environment. Absent: none. */
  guardLog?: string | undefined
  /**
   * Variables Claude Code gets over the agent environment: the Run's TMPDIR and git environment
   * (worfy-auto-approve ticket 04). Absent: none.
   */
  environment?: Readonly<Record<string, string>> | undefined
  /**
   * Told, before Claude Code asks canUseTool about a tool call, where its shell stands for that call
   * (a PreToolUse hook of the query, options.ts): the approval policy judges a command in the folder
   * the agent's `cd`s left it in. Absent: no hook.
   */
  toolUse?: ((use: ToolUseFacts) => void) | undefined
  /**
   * Told what Claude Code knows of the prompt cache — the SessionStart hook of a resume and the PostModelSwitch hook
   * of the query (options.ts, cacheHooks; worfy-limits-ledger ticket 11): the Claude driver hands it on as a `cache`
   * event. Absent: neither hook.
   */
  cache?: ((facts: SessionCacheFacts) => void) | undefined
  /**
   * The owner's enabled Habits of the Session's Project, read at each prompt (SessionStart.habits; worfy-habits
   * ticket 03): a UserPromptSubmit hook of the query gives them to the model (options.ts, habitHooks). Absent: no hook.
   */
  habits?: (() => readonly string[]) | undefined
  /**
   * Told the whole environment Claude Code's process starts with, before it starts: the approval policy
   * judges each request of the process in it (worfy-auto-approve ticket 04). Absent: not told.
   */
  processEnv?: ((env: Readonly<Record<string, string | undefined>>) => void) | undefined
  /**
   * Asks the person at a Product Session whether it may write a file outside its folder (worfy-polish
   * ticket 82, src/main/agent/product-guard.ts): the Claude driver puts the question on the Session's
   * gate, and answers `unattended` while no one is at the Session. Absent: no one to ask, refused.
   */
  askProductWrite?: ProductWriteAsker | undefined
  /**
   * Asks the owner to accept a Profile change the agent proposes with the canvas tool profile_propose
   * (worfy-profile-proposal ticket 03, src/main/agent/profile-change.ts): the Claude driver builds it over the
   * Session's gate for every Session but a Product Session, and the query hands it to the canvas. Absent: the tool
   * refuses.
   */
  profileChange?: ProfileChangeAsker | undefined
  /**
   * The guard of a scheduled run's Session (worfy-schedules ticket 06, src/main/vendors/claude/push-guard.ts): its
   * PreToolUse hook puts a push and any other write to GitHub to the owner. Absent: any other Session.
   */
  pushGuard?: ToolUseGuard | undefined
  /** The folder of the Project's private skills of a scheduled run (worfy-polish ticket 369); read only with `pushGuard`. */
  privateSkills?: string | undefined
  /** How a scheduled run starts a review draft (worfy-polish ticket 372): its server `worfy-review`, only with `pushGuard`. */
  startReview?: ReviewStarter | undefined
}

/** What a PreToolUse hook of Claude Code tells of one tool call. */
export interface ToolUseFacts {
  toolUseId: string
  /** The shell's current folder; null when Claude Code did not say. */
  cwd: string | null
  /** The Session's scratchpad folder (scratchpad_dir); null when it has none. */
  scratchpad: string | null
}

/** Starts Claude Code for a Session: the real SDK, or the fake agent in tests. */
export type QueryFactory = (request: QueryRequest) => Promise<QueryHandle>

/** Receives every event of every Session, with the Session's current id. */
export type EventSink = (sessionId: string, event: AgentEvent) => void

/** Told when a person acts on a Session through the UI: what they did, in a few words. */
export type InputListener = (session: Session, what: string) => void

export interface SessionInfo {
  sessionId: string
  /** The SDK session it runs or will resume, once known: a resumed Session has it before its id is reported. */
  sdkSessionId: string | null
  cwd: string
  state: SessionState
}

/** What a window shows of a Session besides its events: its settings, its queue, since when its turn has been quiet, and its live background tasks. */
export interface SessionControls {
  settings: SessionSettings
  queue: QueueSnapshot
  /** When the quiet of the running turn began, once it was marked (worfy-stuck-agents ticket 03); null otherwise. */
  quietSince: number | null
  /** What Interrupt would stop with the turn (worfy-polish ticket 561). */
  backgroundTasks: BackgroundTask[]
  /** Whether a turn runs that Interrupt would stop. */
  turn: boolean
  /** Whether a person may restart it: Session.restart() refuses an unattended and a halted one (worfy-polish ticket 582). */
  restarts: boolean
}
