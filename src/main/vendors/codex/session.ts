// The session part of the Codex driver (ADR-0094 item 2, worfy-multi-vendor ticket 20): one
// `codex app-server` process per Session handle (app-server.ts, ticket 19), or the fake app-server under
// WORFY_CODEX=fake, behind worfy's SessionHandle.
//
// - start: `thread/start {cwd, approvalPolicy, sandbox, model}`; resume: `thread/resume {threadId, …}`.
//   A Session in a Project adds worfy's MCP servers to both (`config`, `developerInstructions`; mcp.ts).
//   Every thread gets the Harness's compaction rules as `compact_prompt` in `config` (CODEX_COMPACT_PROMPT,
//   worfy-continuity ticket 12).
//   The start check of a Codex Session is that thread answering: the handle then gives `account`, and the
//   Session takes messages. Whether the user is signed in to Codex is the account part's question
//   (ticket 21); a turn of a signed-out Codex fails with Codex's own error.
// - send: `turn/start` when no turn runs, `turn/steer {expectedTurnId}` into the one that does. The
//   Session's queue stays worfy's own (src/main/agent/queue.ts), not `thread/queue/*`, which is
//   experimental. Sends go one after the other, so a message sent while a turn is being started steers it.
// - the owner's Habits (worfy-habits ticket 03; SessionStart.habits): Codex has no field for context of one turn
//   (`turn/start` takes only `input`), and its hooks run only once the owner trusts them in /hooks, so the Habits go
//   beside the owner's text, never in it: in `developerInstructions` of the thread's start or resume, and, when the
//   list changed since the thread was last told, one `thread/inject_items` with a developer message of the new list
//   right before the next `turn/start` (codexHabitsText). A message steered into a running turn tells nothing; after a
//   compaction, which drops the injected messages, the list counts as the start's again.
// - setModel, setEffort, setPermissionPreset: what the next `turn/start` takes — only what changed
//   since the thread was last told (the stable surface: a change does not reach a running turn). null
//   — "Default" — is the model `model/list` marks as default, and the effort the thread's start or resume
//   named (`model_reasoning_effort` of the user's config.toml, or perhaps the last turn's after a resume)
//   when the model has it, else that model's default effort (codexDefaultLevel).
// - a message that starts with a command of the slash menu (commands.ts, ticket 22): `/compact` →
//   `thread/compact/start`, `/review` → `review/start` inline, a skill → its `$name` and a `skill` item
//   in the input of the turn. The skills are those of `skills/list`, asked once per process and again
//   after `skills/changed`.
// - interrupt: every open approval is answered `cancel`, then `turn/interrupt`; after a `/compact` whose turn Codex
//   has not named yet, once it is named.
// - close: open approvals are answered `cancel`, then the process ends (CodexAppServer.close).
// - presets → approval policy and sandbox (capabilities.ts, codexPresetFor); notifications → events
//   (items.ts); approvals → permission requests (approvals.ts). An unattended Session (Autopilot) never
//   waits for a person: at Auto-approval Off it declines every approval at once and reports it through
//   `refused`; at Shadow and On the run's approval policy judges it (worfy-auto-approve ticket 05), and the
//   app-server process gets the run's variables (SessionStart.environment).
// - Limits (ticket 26): `account/rateLimits/updated`, merged into the windows last read → a `limits` event,
//   whose windows also go to the app's LimitsTracker for the Limits panel; a turn refused by the Limits (`usageLimitExceeded`) →
//   `limit_reached` (limits.ts, decision 09) before the error that ends the turn.
// - MCP servers (worfy-mcp-live ticket 06, mcp.ts): `mcpServer/startupStatus/updated` of the thread → an
//   `mcp` event with the changed row; once no server is starting, `mcpServerStatus/list {threadId}` → the
//   rows with tools and sign-in state. Reconnect → `config/mcpServer/reload`; Sign in →
//   `mcpServer/oauth/login`, its page opened (CodexServerOptions.openUrl), over by
//   `mcpServer/oauthLogin/completed`. No row and no answer goes to a log: they name the user's servers.
//
// The process is reported to the Session (SessionStart.spawned) the moment it is spawned, before its
// handshake: a Session closed while the start runs waits for that process too, every failure of the
// start closes it (CodexAppServer.start and open() below), and the Session closes a handle that comes
// after it closed. So the start needs no way of its own to be stopped, and leaves no process behind.
//
// GH_TOKEN (worfy-multi-vendor ticket 36): a Codex hook cannot set the environment of a Session (its
// SessionStart output has additionalContext only), so the token a Claude Session gets from the Harness
// hook (gh-token-env.mjs, `gh auth token -u <github.account of the Profile>`) goes into the environment
// of the app-server process instead, and from there into every shell of the Session. Without an
// account, or without a gh login for it, the process gets worfy's own environment as before, its own
// GH_TOKEN included when it has one. The token is never logged; the reason it is missing names only
// the account (accountAuth).
//
// Texts out of the process: its stderr goes, as it comes, to SessionStart.stderr, which the Session
// keeps a bounded tail of and adds to the error of a process that died (as for Claude Code); the error
// the events end with names only the exit code. An error text of the app-server that goes into an
// event is bounded (items.ts, boundedText).
//
// app-server.ts is loaded at the first start, not with this file: its JSON-RPC client checks every
// message against the JSON Schema bundle of the pinned Codex (rpc.ts), and the driver is loaded at
// every start of worfy, also for users who never start Codex.
import { spawn } from 'node:child_process'
import { messageText } from '../../../shared/agent/attachments'
import type { SlashCommand } from '../../../shared/agent/commands'
import type { AgentEvent } from '../../../shared/agent/events'
import type { LimitWindow } from '../../../shared/agent/limits'
import { sameMcpRows, type McpServerRow } from '../../../shared/agent/mcp-status'
import { codexQuestionNotice, mcpInputNotice, quotingNotice } from '../../../shared/agent/quoting-notices'
import type { ModelOption } from '../../../shared/agent/settings'
import { GUARD_LOG_VARIABLE } from '../../../shared/autopilot/guard-deny'
import { redactSecrets } from '../../../shared/terminal-ai/redact'
import { InputQueue } from '../../agent/session/input-queue'
import { hasExited, within } from '../../agent/session/process'
import type { AutoApprovalMode } from '../../../shared/settings/app-settings'
import { approvalMode, reportedOutcome } from '../../agent/auto-approve/mode'
import { createParker, type ParkEnd } from '../../agent/auto-approve/park'
import type { Decision } from '../../agent/auto-approve/policy'
import { profileChangeAsker } from '../../agent/profile-change'
import { EPIC_VARIABLE, guardVariables, NOT_STARTED_MESSAGE, type ApprovalDecided, type PermissionAsk, type SessionApproval, type SessionHandle, type SessionMessage, type SessionPart, type SessionStart } from '../session'
import type { CodexAppServer } from './app-server'
import {
  approvalAsk,
  codexPinConfig,
  codexPinned,
  decisionOf,
  isApprovalRequest,
  isMcpToolApproval,
  MCP_INPUT_DECLINED,
  mcpPolicyRequest,
  mcpToolAsk,
  mcpToolResponse,
  parkedCard,
  permissionsAsk,
  permissionsGranted,
  policyRequestOf,
  SCHEDULED_INTEGRATION_REFUSED,
  UNATTENDED_DECLINED_MESSAGE,
  withGrantRoot,
  type CodexApprovalRequest,
  type CodexDecision,
  type McpElicitation,
} from './approvals'
import type { CodexRuntime } from './binary'
import compactionRules from '../../../../harness/hooks/rules/compaction.md?raw'
import { codexDefaultLevel, codexModelOptions, codexPermissionPreset, codexPresetFor, codexSandboxPolicy, codexSettings, type CodexModelSource } from './capabilities'
import { codexCommandOf, codexSlashCommands, CODEX_BUILT_IN_COMMANDS, slashName, type CodexCommand, type CodexSkillSource } from './commands'
import { boundedText, CodexItems, type CodexUsageRecord } from './items'
import { CODEX_VENDOR, codexLimitReachedEvent, codexLimitsEvent } from './limits'
import type { SpawnProcess } from './launch'
import { appCodexMcp, codexMcpListParams, codexMcpLoginParams, codexMcpRow, codexStartupRow, worfyServerNames, type CodexMcpLive, type CodexMcpResolver } from './mcp'
import type { RequestId } from './protocol/ts/RequestId'
import type { AccountRateLimitsUpdatedNotification } from './protocol/ts/v2/AccountRateLimitsUpdatedNotification'
import type { ListMcpServerStatusResponse } from './protocol/ts/v2/ListMcpServerStatusResponse'
import type { McpServerOauthLoginCompletedNotification } from './protocol/ts/v2/McpServerOauthLoginCompletedNotification'
import type { McpServerOauthLoginResponse } from './protocol/ts/v2/McpServerOauthLoginResponse'
import type { McpServerRefreshResponse } from './protocol/ts/v2/McpServerRefreshResponse'
import type { McpServerStatusUpdatedNotification } from './protocol/ts/v2/McpServerStatusUpdatedNotification'
import type { ServerNotification } from './protocol/ts/ServerNotification'
import type { ServerRequest } from './protocol/ts/ServerRequest'
import type { Model } from './protocol/ts/v2/Model'
import type { ModelListResponse } from './protocol/ts/v2/ModelListResponse'
import type { ReviewStartResponse } from './protocol/ts/v2/ReviewStartResponse'
import type { SkillMetadata } from './protocol/ts/v2/SkillMetadata'
import type { SkillsListResponse } from './protocol/ts/v2/SkillsListResponse'
import type { ThreadStartResponse } from './protocol/ts/v2/ThreadStartResponse'
import type { TurnStartParams } from './protocol/ts/v2/TurnStartParams'
import type { TurnStartResponse } from './protocol/ts/v2/TurnStartResponse'
import type { UserInput } from './protocol/ts/v2/UserInput'
import type { ClientMethod, CodexRpcEvent, ParamsOf } from './rpc'

/** How a Codex app-server is started for a Session; the app's own unless a test gives one. */
export interface CodexServerOptions {
  runtime: CodexRuntime
  /** app.getAppPath(): where the fake and its scripts are under WORFY_CODEX=fake. */
  appPath: string
  /** worfy's version, as clientInfo.version. */
  clientVersion: string
  /** The environment of the process; process.env by default. */
  env?: NodeJS.ProcessEnv
  /** child_process.spawn by default. */
  spawnProcess?: SpawnProcess
  /** How long a request waits for its answer; rpc.ts's REQUEST_TIMEOUT_MS by default. */
  timeoutMs?: number
  log?: (line: string) => void
  /** Where the windows of each `limits` event of the Session go: the app's LimitsTracker; nowhere by default. */
  limits?: (windows: readonly LimitWindow[]) => void
  /**
   * The windows last read, whoever read them (the poll, this or another Session): what a sparse update is merged into;
   * null when there are none, before the first read or once a sign-out forgot them. Without it the Session's own last
   * windows are.
   */
  knownLimits?: () => readonly LimitWindow[] | null
  /**
   * Where each model response of the Session and its Subagents goes, with the Session's folder (worfy-limits-ledger
   * ticket 07): the Limits ledger's live records (src/main/usage/service.ts); nowhere by default.
   */
  usage?: (record: CodexUsageRecord, cwd: string) => void
  /** worfy's MCP servers of a Session (mcp.ts, ticket 33); without it a Session gets none. */
  mcp?: CodexMcpResolver
  /** Opens the sign-in page of an MCP server (worfy-mcp-live ticket 06): Electron's shell.openExternal by default; tests replace it. */
  openUrl?: (url: string) => Promise<void>
  /** How long the sign-in to an MCP server may wait for its completion; MCP_LOGIN_TIMEOUT_MS by default. */
  mcpLoginTimeoutMs?: number
  /**
   * GH_TOKEN of the GitHub account of the Profile at `cwd`, or null when there is none; may reject with
   * a reason that holds no token. Without it the process gets the environment as it is.
   */
  ghToken?: (cwd: string) => Promise<string | null>
  /**
   * Told when `ghToken` rejected: the GitHub access row of the Project at `cwd` fails in Health check
   * (worfy-auth-check ticket 08). `reason` holds no token; `error` is what `ghToken` rejected with, to tell what
   * helps, and its text may hold one. Without it nothing is told.
   */
  githubFailure?: (cwd: string, reason: string, error?: unknown) => void
}

/** The notice of a Codex Session that starts without GH_TOKEN: the reason, and what it means for the Session. */
export const noGhTokenNotice = (reason: string): string => `GitHub is not available to this Session: ${reason}. gh and git push in it run without the Project's GitHub account.`

/** `env` with GH_TOKEN set to `token`, in the one spelling (Windows reads names in any case); `env` itself without one. */
export function withGhToken(env: NodeJS.ProcessEnv, token: string | null): NodeJS.ProcessEnv {
  if (token === null) return env
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) if (key.toUpperCase() !== 'GH_TOKEN') out[key] = value
  out.GH_TOKEN = token
  return out
}

/**
 * The prompt Codex writes a thread's summary with when it compacts (`compact_prompt` of the thread's config,
 * worfy-continuity ticket 12): the Harness's compaction rules (harness/hooks/rules/compaction.md, ticket 10),
 * the text the build's own Harness copy carries. Codex reads no stdout of a PreCompact hook, so this is the
 * one way the rules reach its summary; and it replaces Codex's own prompt whole (the spike of ticket 01,
 * question 5), so it starts with the task itself. It also overrides a `compact_prompt` of the user's
 * config.toml for the threads worfy starts.
 */
export const CODEX_COMPACT_PROMPT = `Compact the conversation so far: write the summary that replaces it, by the rules below.\n\n${compactionRules.trim()}\n`

/**
 * The developer text of the owner's Habits for a Codex thread (worfy-habits ticket 03): a head, then one Habit per
 * line, as Claude's UserPromptSubmit hook gives them. The head says a later list replaces this one, so the list told
 * when it changed (`thread/inject_items`) wins over the one of the start that stays in the thread's history; an empty
 * list says that none apply any more.
 */
export function codexHabitsText(habits: readonly string[]): string {
  if (habits.length === 0) return "The owner's Habits: none apply now; an earlier list of them no longer does."
  return [`The owner's Habits, standing instructions of the owner for this Session, one per line; a later list replaces this one:`, ...habits].join('\n')
}

/** A developer message of `text`, as a raw Responses API item of `thread/inject_items`. */
const developerItem = (text: string) => ({ type: 'message', role: 'developer', content: [{ type: 'input_text', text }] })

/** The JSON-RPC error a server→client request worfy does not answer gets (rpc.ts's METHOD_NOT_FOUND). */
const METHOD_NOT_FOUND = -32601

/** How many pages of `model/list` a Session reads at most. */
const MODEL_PAGES = 10

/** How many pages of `mcpServerStatus/list` a Session reads at most. */
const MCP_PAGES = 10

/** How long the sign-in to an MCP server may take in the browser, as the sign-in to Codex itself (account.ts). */
const MCP_LOGIN_TIMEOUT_MS = 10 * 60 * 1000

/** A sign-in to an MCP server that waits for its `mcpServer/oauthLogin/completed`. */
interface McpLogin {
  readonly name: string
  /** The id Codex gave the sign-in; undefined until it answered, null when it gave none (an older Codex). */
  loginId: string | null | undefined
  /** The completions of sign-ins to this server since it began: one may come before the answer is read. */
  readonly completions: McpServerOauthLoginCompletedNotification[]
  /** Looks for its completion again. */
  wake(): void
  fail(error: Error): void
}

const openWithShell = async (url: string): Promise<void> => {
  const { shell } = await import('electron')
  await shell.openExternal(url)
}

/** `url` when it is a web page (http or https); a sign-in page of another scheme is refused before anything opens it. */
function webPage(url: string): string {
  let protocol: string
  try {
    protocol = new URL(url).protocol
  } catch {
    protocol = ''
  }
  if (protocol !== 'https:' && protocol !== 'http:') throw new Error('Codex gave a sign-in page that is not a web page')
  return url
}

/** How often a Session looks at the Subagents that work on after its turn, and after how many looks without a sign it gives them up. */
export const SUBAGENT_LOOK_MS = 60_000
/** Longer than Autopilot waits for a quiet background task (BACKGROUND_STALL_MS): its own rule, which tells the person, comes first. */
export const SUBAGENT_LOOKS = 90

/** What a turn runs with: the model and effort (null: Codex's default) and the id of a Codex preset. */
interface TurnSettings {
  model: string | null
  effort: string | null
  preset: string
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** An approval Codex waits for: how worfy withdraws the Session's request, and the form of its answer. */
interface OpenApproval {
  controller: AbortController
  response: (decision: CodexDecision) => unknown
}

/** The form of the answer to an approval of Codex: an MCP tool call has one of its own. */
const responseOf = (request: CodexApprovalRequest | McpElicitation): OpenApproval['response'] =>
  request.method === 'mcpServer/elicitation/request' ? mcpToolResponse : (decision) => ({ decision })

interface ProcessExit {
  code: number | null
  signal: NodeJS.Signals | null
}

/** The exit of the app-server an error tells of (CodexAppServerExit), or null for any other error. */
function exitOf(error: unknown): ProcessExit | null {
  if (!(error instanceof Error) || error.name !== 'CodexAppServerExit') return null
  const { code, signal } = error as Error & Partial<ProcessExit>
  return { code: code ?? null, signal: signal ?? null }
}

/** How the process ended, without its stderr: the Session has that from SessionStart.stderr. */
export function exitText({ code, signal }: ProcessExit): string {
  return `Codex app-server ${signal !== null ? `was stopped by ${signal}` : `exited with code ${code ?? 'unknown'}`}`
}

/** The error a start rejects with: how the process ended, or the error bounded. */
function startError(error: unknown): Error {
  const exit = exitOf(error)
  return new Error(exit !== null ? `${exitText(exit)} before the Session started` : boundedText(`Codex did not start the Session: ${messageOf(error)}`), { cause: error })
}

/**
 * The user's message as Codex's input: each image as a data URL, then the text with the attached files'
 * paths. A message that calls a skill has its `$name` in place of `/name`, and the `skill` item after the text.
 */
export function userInput(message: SessionMessage, skill?: Extract<CodexCommand, { kind: 'skill' }>): UserInput[] {
  const images: UserInput[] = message.attachments.flatMap((each) => (each.kind === 'image' ? [{ type: 'image' as const, url: `data:${each.mediaType};base64,${each.data}` }] : []))
  if (skill !== undefined) return [...images, { type: 'text', text: messageText(skill.text, message.attachments), text_elements: [] }, { type: 'skill', name: skill.name, path: skill.path }]
  const text = messageText(message.text, message.attachments)
  return text === '' && images.length > 0 ? images : [...images, { type: 'text', text, text_elements: [] }]
}

/** One `codex app-server` process of a Session, behind worfy's SessionHandle. */
class CodexSession implements SessionHandle, CodexModelSource, CodexSkillSource, CodexMcpLive {
  private server: CodexAppServer | null = null
  /** The whole environment of the app-server process, which the shells of the Session inherit; null: not known. */
  private processEnv: Readonly<Record<string, string | undefined>> | null = null
  private threadId = ''
  private readonly out = new InputQueue<AgentEvent>()
  /** Set once the events ended or the handle was closed: nothing more goes out. */
  private done = false
  /** The turn that runs, once Codex named it; null between turns. */
  private activeTurn: string | null = null
  /** Whether a `turn/start` waits for its answer: a turn that starts meanwhile is that one. */
  private startingTurn = false
  /** `/compact` was taken and Codex has not named its turn: no answer names it, only `turn/started` (worfy-polish ticket 601). */
  private compactStarting = false
  /** An Interrupt that came meanwhile: sent once the turn is named. */
  private interruptCompact = false
  /** Looks at the Subagents that work on after the turn (watchSubagents), and the looks since one gave a sign. */
  private subagentWatch: ReturnType<typeof setInterval> | null = null
  private quietLooks = 0
  /** The turn that ended last: its `turn/start` answer, if late, does not make it run again. */
  private lastEnded: string | null = null
  /** The sends so far, one after the other; never rejects. */
  private sending: Promise<void> = Promise.resolve()
  /** Open approvals, by the id of their request. */
  private readonly approvals = new Map<RequestId, OpenApproval>()
  /**
   * The thread and turn each open approval of a Subagent's thread was asked in: it ends with them, not with the Session's
   * turn. A turn Codex could not name (null) is any of the thread.
   */
  private readonly subagentApprovals = new Map<RequestId, { threadId: string; turnId: string | null }>()
  private modelList: Promise<Model[]> | null = null
  /** The skills of `skills/list` for the Session's folder; null until asked, and again after `skills/changed`. */
  private skillList: Promise<SkillMetadata[]> | null = null
  /**
   * The effort the thread runs at while none is picked, as its start named it; null: Codex named none (the model's
   * default), or the level may be a pick of an earlier process (attach).
   */
  private threadEffort: string | null = null
  /** The model the thread runs on, as Codex last named it. */
  private model = ''
  /** The version of Codex that runs the thread, as the thread names it. */
  private version: string | null = null
  /** What the next turn is to run with. */
  private readonly wanted: TurnSettings
  /** What the thread was last told: by its start, then by each `turn/start` that named a change. */
  private told: TurnSettings
  private readonly items: CodexItems
  /** The windows of the Session's last `limits` event: what a refusal is decided by when reading them again fails. */
  private limitWindows: readonly LimitWindow[] = []
  /** A refusal by the Limits being decided: the messages that came after it wait for it (receive()). */
  private deciding: Promise<void> | null = null
  /** The names of worfy's own MCP servers of this process (mcp.ts, worfyServerNames). */
  private mcpWorfy: readonly string[] = []
  /** The names of the Integrations' servers among them. */
  private mcpIntegrations: ReadonlySet<string> = new Set()
  /** The rows of the thread's MCP servers last sent as `mcp`; null before Codex said anything of them. */
  private mcpRows: McpServerRow[] | null = null
  /** Startup notifications that came before the thread answered: taken once it did (attach). */
  private readonly mcpEarly: McpServerStatusUpdatedNotification[] = []
  /** Asks of the list; an answer to any but the latest, or one a startup notification came after, is dropped. */
  private mcpAsks = 0
  /** Sign-ins to MCP servers that wait for their completion. */
  private readonly mcpLogins = new Set<McpLogin>()
  /** The Habits text (codexHabitsText) the thread was last told; null: not known, the next turn tells it. */
  private habitsTold: string | null = null
  /**
   * What the thread's start or resume told it of the Habits (habitsAtStart): after a compaction the thread keeps its
   * `developerInstructions` and loses the messages inject_items added, so it counts as told this again.
   */
  private habitsAtThread: string | null = null

  constructor(
    private readonly opts: SessionStart,
    preset: string,
    /** Where the windows of each `limits` event go (CodexServerOptions.limits). */
    private readonly recordLimits: (windows: readonly LimitWindow[]) => void = () => undefined,
    /** Opens the sign-in page of an MCP server (CodexServerOptions.openUrl). */
    private readonly openUrl: (url: string) => Promise<void> = openWithShell,
    /** How long a sign-in to an MCP server waits for its completion (CodexServerOptions.mcpLoginTimeoutMs). */
    private readonly mcpLoginTimeoutMs: number = MCP_LOGIN_TIMEOUT_MS,
    /** Where each model response goes (CodexServerOptions.usage); none — no record is made. */
    recordUsage?: (record: CodexUsageRecord, cwd: string) => void,
    /** The windows last read (CodexServerOptions.knownLimits). */
    private readonly knownLimits?: () => readonly LimitWindow[] | null,
  ) {
    // Effort is not part of thread/start: the thread starts on Codex's own, and the first turn names the Session's.
    this.told = { model: opts.settings.model, effort: null, preset }
    this.wanted = { model: opts.settings.model, effort: opts.settings.effort, preset }
    this.items = new CodexItems({
      threadId: () => this.threadId,
      cwd: () => opts.cwd,
      version: () => this.version,
      model: () => this.model,
      preset: () => this.told.preset,
      ...(recordUsage === undefined ? {} : { onUsage: (record: CodexUsageRecord) => recordUsage(record, opts.cwd) }),
    })
  }

  /** A notice of worfy's own in the transcript, with the link `action` names (worfy-auth-check ticket 08). */
  notice(text: string, action: 'open-health-check'): void {
    this.out.push({ type: 'notice', kind: 'notification', text, action })
  }

  /**
   * The process, once its handshake is done, and the whole environment it started with: what it sends from now on
   * reaches this handle.
   */
  started(server: CodexAppServer, env: Readonly<Record<string, string | undefined>> | null, worfyServers: readonly string[], integrations: ReadonlySet<string>): void {
    this.server = server
    this.processEnv = env
    this.mcpWorfy = worfyServers
    this.mcpIntegrations = integrations
  }

  /**
   * The thread answered: the Session takes messages, and the end of the process ends the events. A resumed thread may
   * name the effort of its last turn: with a level picked, that is no word on what "Default" runs at.
   */
  attach(response: ThreadStartResponse, outputAfterExitMs: number, resumed: boolean): void {
    const server = this.server as CodexAppServer
    this.threadId = response.thread.id
    this.model = response.model
    this.threadEffort = resumed && this.opts.settings.effort !== null ? null : (response.reasoningEffort ?? null)
    this.version = typeof response.thread.cliVersion === 'string' ? response.thread.cliVersion : null
    const child = server.process
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
    const ended = (code: number | null, signal: NodeJS.Signals | null): void => {
      void within(closed, outputAfterExitMs).then(() => this.finish(new Error(exitText({ code, signal }))))
    }
    if (hasExited(child)) ended(child.exitCode, child.signalCode)
    else child.once('exit', ended)
    this.out.push({ type: 'account', loggedIn: true, subscriptionType: null, apiProvider: null, tokenSource: null })
    for (const update of this.mcpEarly.splice(0)) this.mcpStartup(update)
  }

  readonly events: AsyncIterable<AgentEvent> = { [Symbol.asyncIterator]: () => this.out[Symbol.asyncIterator]() }

  /**
   * The app-server's messages, in order. While a refusal by the Limits is decided (refusal()), what
   * comes after it waits: so `limit_reached` comes before the turn's `result`.
   */
  receive(event: CodexRpcEvent): void {
    if (this.done) return
    const wait = this.deciding === null ? this.take(event) : this.deciding.then(() => this.take(event) ?? undefined)
    if (wait === null) return
    this.deciding = wait
    void wait.then(() => {
      if (this.deciding === wait) this.deciding = null
    })
  }

  /** One message of the app-server: null once it is handled, or the decision of a refusal by the Limits to wait for. */
  private take(event: CodexRpcEvent): Promise<void> | null {
    if (this.done) return null
    switch (event.type) {
      case 'notification': {
        const { notification } = event
        if (notification.method === 'error' && notification.params.error.codexErrorInfo === 'usageLimitExceeded' && !notification.params.willRetry) return this.refusal(notification)
        if (notification.method === 'account/rateLimits/updated') this.limitsUpdated(notification.params)
        else this.notified(notification)
        break
      }
      case 'request':
        this.asked(event.request)
        break
      case 'unknown':
        this.out.push({ type: 'unknown', sdkType: event.method ?? 'message' })
        break
      case 'error':
        this.out.push({ type: 'unknown', sdkType: 'not-json' })
        break
    }
    return null
  }

  /** The windows last read. The app's answer holds, null too: after a sign-out those of this Session are the former account's. */
  private lastWindows(): readonly LimitWindow[] {
    return this.knownLimits === undefined ? this.limitWindows : (this.knownLimits() ?? [])
  }

  /**
   * Codex's windows changed (`account/rateLimits/updated`, during a turn): a `limits` event, and the
   * windows go to the Limits panel (CodexServerOptions.limits). The notification names no thread: the
   * windows are the account's. It is sparse, so it is merged into the windows last read; the quota of one
   * model changes none of them (codexLimitsEvent).
   */
  private limitsUpdated(params: AccountRateLimitsUpdatedNotification): void {
    const event = codexLimitsEvent(params, Date.now(), this.lastWindows())
    if (event === null) return
    this.limitWindows = event.windows
    this.out.push(event)
    try {
      this.recordLimits(event.windows)
    } catch (error) {
      console.warn('[codex] could not record the Limits of the Session', error)
    }
  }

  /**
   * A turn of this thread refused by the Limits (`usageLimitExceeded`): the windows are read again on
   * this app-server and `limit_reached` goes out (decision 09: a used-up window to wait for, or a quota),
   * then the error itself, which ends the turn. Another thread's refusal (a Subagent's) is only passed on.
   */
  private async refusal(notification: Extract<ServerNotification, { method: 'error' }>): Promise<void> {
    const { threadId } = notification.params
    const server = this.server
    if (server !== null && (this.threadId === '' || threadId === this.threadId)) {
      const decided = await codexLimitReachedEvent(server, notification.params, this.lastWindows())
      if (decided !== null && !this.done) this.out.push(decided.event)
    }
    if (!this.done) this.notified(notification)
  }

  send(message: SessionMessage): Promise<void> {
    this.sending = this.sending.then(() => this.deliver(message))
    return this.sending
  }

  readonly noReportTurn = true

  waitsForSubagents(): boolean {
    return this.items.waits(this.threadId)
  }

  async interrupt(): Promise<void> {
    this.cancelApprovals()
    await this.sending
    if (this.done) return
    if (this.activeTurn === null) this.interruptCompact = this.compactStarting
    else await this.stopTurn(this.activeTurn)
  }

  private async stopTurn(turn: string): Promise<void> {
    try {
      await this.request('turn/interrupt', { threadId: this.threadId, turnId: turn })
    } catch (error) {
      // The turn ended before the request reached it (a `cancel` stops it too), or the process is gone.
      if (this.done || this.activeTurn !== turn || exitOf(error) !== null) return
      throw new Error(boundedText(`Codex did not interrupt the turn: ${messageOf(error)}`), { cause: error })
    }
  }

  close(): void {
    this.cancelApprovals()
    this.failLogins(new Error('The Session was closed before the sign-in was over'))
    this.done = true
    this.unwatchSubagents()
    this.out.end()
    void this.server?.close()
  }

  async setModel(model: string | null): Promise<void> {
    this.live()
    this.wanted.model = model
  }

  async setEffort(effort: string | null): Promise<void> {
    this.live()
    this.wanted.effort = effort
  }

  async setPermissionPreset(id: string): Promise<void> {
    const preset = codexPresetFor(id)
    if (preset === undefined) throw new Error(`${id} is no permission preset of Codex`)
    this.live()
    this.wanted.preset = preset.id
  }

  async models(): Promise<ModelOption[]> {
    try {
      return codexModelOptions(await this.codexModels(), this.threadEffort)
    } catch (error) {
      console.warn(`[codex] model/list of thread ${this.threadId} failed`, error)
      return []
    }
  }

  /**
   * The slash menu (commands.ts): the built-in commands and the skills of `skills/list`; the built-in
   * ones alone when Codex cannot list its skills, none once the process is gone.
   */
  async commands(): Promise<SlashCommand[]> {
    if (this.server === null || this.done) return []
    try {
      return codexSlashCommands(await this.codexSkills())
    } catch (error) {
      console.warn(`[codex] skills/list of thread ${this.threadId} failed`, error)
      return [...CODEX_BUILT_IN_COMMANDS]
    }
  }

  /** The skills of `skills/list` for the Session's folder, asked once per process and again after `skills/changed`; a failed ask is asked again next time. */
  codexSkills(): Promise<SkillMetadata[]> {
    if (this.server === null || this.done) return Promise.reject(new Error('Codex is not running'))
    const list = (this.skillList ??= this.request<SkillsListResponse>('skills/list', { cwds: [this.opts.cwd] }).then((answer) => answer.data.flatMap((entry) => entry.skills)))
    list.catch(() => {
      if (this.skillList === list) this.skillList = null
    })
    return list
  }

  /** The models of `model/list`, asked once per process; a failed ask is asked again next time. */
  codexModels(): Promise<Model[]> {
    if (this.server === null || this.done) return Promise.reject(new Error('Codex is not running'))
    const list = (this.modelList ??= this.listModels())
    list.catch(() => {
      if (this.modelList === list) this.modelList = null
    })
    return list
  }

  private async listModels(): Promise<Model[]> {
    const models: Model[] = []
    let cursor: string | null = null
    for (let page = 0; page < MODEL_PAGES; page++) {
      // Hidden models too: the picker leaves them out (shownModels), a scheduled run may name one (worfy-polish 218).
      const answer: ModelListResponse = await this.request<ModelListResponse>('model/list', cursor === null ? { includeHidden: true } : { cursor, includeHidden: true })
      models.push(...answer.data)
      cursor = answer.nextCursor ?? null
      if (cursor === null) break
    }
    return models
  }

  private live(): void {
    if (this.server === null || this.done) throw new Error('Codex is not running')
  }

  private request<R = unknown, M extends ClientMethod = ClientMethod>(method: M, params: ParamsOf<M>): Promise<R> {
    const server = this.server
    return server === null ? Promise.reject(new Error('Codex is not running')) : server.request<R, M>(method, params)
  }

  /** One message: a command of the slash menu, into the turn that runs, or as a new turn. Never rejects. */
  private async deliver(message: SessionMessage): Promise<void> {
    if (this.done) return
    const command = await this.commandOf(message)
    if (this.done) return
    const turn = this.activeTurn
    try {
      if (command?.kind === 'compact' || command?.kind === 'review') return await this.runCommand(command, turn)
      const input = userInput(message, command ?? undefined)
      if (turn !== null && (await this.steer(turn, input))) return
      await this.startTurn(input)
    } catch (error) {
      // A process that is gone ends the events itself.
      if (this.done || exitOf(error) !== null) return
      const what = command === null || command.kind === 'skill' ? 'start the turn' : `run /${command.kind}`
      this.out.push({
        type: 'result',
        subtype: 'error',
        isError: true,
        error: boundedText(`Codex did not ${what}: ${messageOf(error)}`),
        text: null,
        costUsd: 0,
        durationMs: 0,
        numTurns: 0,
        usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
        terminalReason: 'error',
        interrupted: false,
      })
    }
  }

  /**
   * The command of the slash menu a message runs, or null. The skills are asked only for a `/name` that
   * is no built-in command; when Codex cannot list them, the message goes as it was typed.
   */
  private async commandOf(message: SessionMessage): Promise<CodexCommand | null> {
    const name = slashName(message.text)
    if (name === null) return null
    if (CODEX_BUILT_IN_COMMANDS.some((each) => each.name === name)) return codexCommandOf(message, [])
    try {
      return codexCommandOf(message, await this.codexSkills())
    } catch (error) {
      console.warn(`[codex] skills/list of thread ${this.threadId} failed; /${name} goes as text`, error)
      return null
    }
  }

  /**
   * `/compact` or `/review`. Each starts a turn of its own, which ends with its `result` as any turn does;
   * while another turn runs Codex would refuse it, so the Session is told to send it again after that one.
   */
  private async runCommand(command: Extract<CodexCommand, { kind: 'compact' | 'review' }>, turn: string | null): Promise<void> {
    if (turn !== null) {
      this.out.push({ type: 'notice', kind: 'notification', text: `Codex runs /${command.kind} only between turns: send it again once this turn ends.` })
      return
    }
    if (command.kind === 'compact') {
      this.interruptCompact = false
      this.compactStarting = true
      try {
        await this.request('thread/compact/start', { threadId: this.threadId })
      } catch (error) {
        this.compactStarting = false
        throw error
      }
      return
    }
    this.compactStarting = false
    const answer = await this.request<ReviewStartResponse>('review/start', { threadId: this.threadId, target: command.target, delivery: 'inline' })
    this.items.reviewStarted(answer.turn.id)
    this.activeTurn = answer.turn.id === this.lastEnded ? null : answer.turn.id
  }

  /**
   * Steers the turn `turn`. False when the turn ended before the message reached it: the message then
   * starts the next one. A refusal while it still runs leaves the turn as it is and says so in a notice.
   */
  private async steer(turn: string, input: UserInput[]): Promise<boolean> {
    try {
      await this.request('turn/steer', { threadId: this.threadId, input, expectedTurnId: turn })
      return true
    } catch (error) {
      if (this.done || exitOf(error) !== null) return true
      if (this.activeTurn !== turn) return false
      this.out.push({ type: 'notice', kind: 'notification', text: boundedText(`Codex did not take the message into the running turn: ${messageOf(error)}`) })
      return true
    }
  }

  /** The owner's Habits now (SessionStart.habits); null when the Session gives none or they cannot be read. */
  private habitsNow(): readonly string[] | null {
    const read = this.opts.habits
    if (read === undefined) return null
    try {
      return read()
    } catch (error) {
      console.warn(`[codex] the Habits of thread ${this.threadId || 'being started'} could not be read: ${messageOf(error)}`)
      return null
    }
  }

  /**
   * The Habits text for `developerInstructions` of the thread's start (`resumed`: its resume), or null for none. A new
   * thread without Habits is told nothing, and counts as told none; a new thread with Habits counts as told them. A
   * resumed one is told even an empty list, and counts as told nothing: its history may hold an injected list later
   * than its instructions, so its first turn tells the list again. Habits that cannot be read are told by the first turn
   * that reads them.
   */
  habitsAtStart(resumed: boolean): string | null {
    const habits = this.habitsNow()
    const text = habits === null ? null : codexHabitsText(habits)
    this.habitsAtThread = text ?? (resumed ? null : codexHabitsText([]))
    this.habitsTold = resumed ? null : this.habitsAtThread
    if (habits === null || (habits.length === 0 && !resumed)) return null
    return text
  }

  /**
   * Tells the thread the owner's Habits when they changed since it was last told: one `thread/inject_items` with a
   * developer message of the new list, never a change of the owner's text. A refusal leaves the turn to start without
   * it, and the next turn tries again.
   */
  private async tellHabits(): Promise<void> {
    const habits = this.habitsNow()
    if (habits === null) return
    const text = codexHabitsText(habits)
    if (text === this.habitsTold) return
    try {
      await this.request('thread/inject_items', { threadId: this.threadId, items: [developerItem(text)] })
      this.habitsTold = text
    } catch (error) {
      if (this.done || exitOf(error) !== null) throw error
      console.warn(`[codex] thread ${this.threadId} was not told its changed Habits: ${messageOf(error)}`)
    }
  }

  private async startTurn(input: UserInput[]): Promise<void> {
    // A turn worfy starts is no compaction: an Interrupt meant for one that never began does not stop it.
    this.compactStarting = false
    this.interruptCompact = false
    await this.tellHabits()
    const { params, told, model } = await this.overrides()
    // The turn's `init` may come before the answer to turn/start: it names what the turn runs with already.
    const before = { told: this.told, model: this.model }
    this.told = told
    this.model = model
    let answer: TurnStartResponse
    this.startingTurn = true
    try {
      answer = await this.request<TurnStartResponse>('turn/start', { threadId: this.threadId, input, ...params })
    } catch (error) {
      // Codex did not take the changes: the next turn names them again.
      this.told = before.told
      this.model = before.model
      throw error
    } finally {
      this.startingTurn = false
    }
    if (answer.turn.id !== this.lastEnded) this.activeTurn = answer.turn.id
  }

  /** What the next `turn/start` names besides its input: each setting that changed since the thread was told. */
  private async overrides(): Promise<{ params: Partial<TurnStartParams>; told: TurnSettings; model: string }> {
    const { wanted } = this
    const told = { ...this.told }
    const params: Partial<TurnStartParams> = {}
    let model = this.model
    if (wanted.model !== told.model) {
      const named = wanted.model ?? (await this.listed()).find((each) => each.isDefault)?.model
      if (named !== undefined) {
        params.model = named
        model = named
        told.model = wanted.model
      }
    }
    // A thread that did not name its model (thread/start answered an empty one) runs on Codex's default:
    // the turn's `init` names that model of `model/list`, so the header shows what the Session runs on.
    if (model === '') model = (await this.listed()).find((each) => each.isDefault)?.model ?? ''
    if (wanted.effort !== told.effort) {
      const row = wanted.effort === null ? (await this.listed()).find((each) => each.model === model) : undefined
      const effort = wanted.effort ?? (row === undefined ? null : codexDefaultLevel(row, this.threadEffort))
      if (effort !== null) {
        params.effort = effort
        told.effort = wanted.effort
      }
    }
    const preset = wanted.preset !== told.preset ? codexPermissionPreset(wanted.preset) : undefined
    if (preset !== undefined) {
      params.approvalPolicy = preset.approvalPolicy
      params.sandboxPolicy = codexSandboxPolicy(preset.sandbox)
      told.preset = preset.id
    }
    return { params, told, model }
  }

  /** The models of `model/list`; none when Codex cannot say, and the setting waits for a later turn. */
  private async listed(): Promise<Model[]> {
    try {
      return await this.codexModels()
    } catch (error) {
      console.warn(`[codex] model/list of thread ${this.threadId} failed`, error)
      return []
    }
  }

  private notified(notification: ServerNotification): void {
    // The skills on disk changed: the menu asks `skills/list` again next time.
    if (notification.method === 'skills/changed') {
      this.skillList = null
      return
    }
    if (notification.method === 'mcpServer/startupStatus/updated') return this.mcpStartup(notification.params)
    if (notification.method === 'mcpServer/oauthLogin/completed') return this.mcpLoginCompleted(notification.params)
    // Request ids are the process's, not a thread's: Codex withdraws an approval of any of its threads.
    if (notification.method === 'serverRequest/resolved') this.withdraw(notification.params.requestId)
    const { threadId } = (notification.params ?? {}) as { threadId?: unknown }
    // Another thread of the same process (a Subagent's) is not this Session's: only its steps go out, as the
    // Subagent's calls (items.ts, follow; worfy-agent-activity ticket 04), and its approvals are asked here,
    // which name their item only by id.
    if (typeof threadId === 'string' && this.threadId !== '' && threadId !== this.threadId) {
      this.quietLooks = 0
      for (const event of this.items.follow(notification)) this.out.push(event)
      this.watchSubagents()
      if (notification.method === 'turn/completed') this.subagentOver(threadId, notification.params.turn.id)
      if (notification.method === 'thread/closed') this.subagentOver(threadId, null)
      return
    }
    // The inner turn of a review that is over: no turn of the Session runs, unless worfy started one.
    if (notification.method === 'turn/started' && !this.startingTurn && notification.params.turn.id !== this.activeTurn && this.items.lateInner(notification.params.turn)) return
    // A compaction keeps the thread's developerInstructions and drops what inject_items added: the next turn tells
    // the Habits again when they differ from those of the start (worfy-habits ticket 03).
    if (notification.method === 'item/completed' && notification.params.item.type === 'contextCompaction') this.habitsTold = this.habitsAtThread
    for (const event of this.items.take(notification)) {
      // The turn a `result` ended, whichever notification gave it (turn/completed or error).
      if (event.type === 'result' && this.items.lastEnded !== null) this.turnEnded(this.items.lastEnded)
      this.out.push(event)
    }
    // The turn a review runs inside its own is the review's: Codex takes requests for that one, and completes it.
    if (notification.method === 'turn/started') {
      this.activeTurn = this.items.turnOf(notification.params.turn.id)
      if (this.compactStarting && this.interruptCompact) {
        this.stopTurn(this.activeTurn).catch((error: unknown) => this.out.push({ type: 'notice', kind: 'notification', text: messageOf(error) }))
      }
      this.compactStarting = false
      this.interruptCompact = false
    }
    this.watchSubagents()
  }

  /**
   * Ends the Subagents that work on after the turn once none gave a sign for SUBAGENT_LOOKS looks: an end Codex never sends
   * must not hold Autopilot, an Update or a Close for ever (worfy-polish ticket 601). Looks are counted, not time, so the
   * sleep of the computer is one of them; one that waits for the person's answer is not quiet.
   */
  private watchSubagents(): void {
    if (this.done || !this.items.subagents.outlive) {
      this.unwatchSubagents()
      return
    }
    if (this.subagentWatch !== null) return
    this.quietLooks = 0
    this.subagentWatch = setInterval(() => {
      this.quietLooks = this.subagentApprovals.size > 0 ? 0 : this.quietLooks + 1
      if (this.quietLooks < SUBAGENT_LOOKS) return
      for (const event of this.items.subagents.endAll()) this.out.push(event)
      this.unwatchSubagents()
    }, SUBAGENT_LOOK_MS)
    this.subagentWatch.unref()
  }

  private unwatchSubagents(): void {
    if (this.subagentWatch !== null) clearInterval(this.subagentWatch)
    this.subagentWatch = null
  }

  private turnEnded(turn: string): void {
    this.lastEnded = turn
    if (this.activeTurn === turn) this.activeTurn = null
  }

  private asked(request: ServerRequest): void {
    const server = this.server
    if (server === null) return
    const elicitation = request.method === 'mcpServer/elicitation/request'
    if (elicitation && !isMcpToolApproval(request)) {
      // The MCP server itself asks the person for input: worfy has no form for it, so it goes on without.
      server.respond(request.id, MCP_INPUT_DECLINED)
      this.out.push(quotingNotice(boundedText(mcpInputNotice(request.params.serverName))))
      return
    }
    if (request.method === 'item/permissions/requestApproval' && (this.opts.permissions.approveAll?.(permissionsAsk(request, this.threadId)) ?? null) !== null) {
      server.respond(request.id, permissionsGranted(request))
      return
    }
    if (!elicitation && !isApprovalRequest(request)) {
      server.respondError(request.id, METHOD_NOT_FOUND, `worfy does not answer ${request.method}`)
      this.out.push({ type: 'unknown', sdkType: request.method })
      // Codex 0.166.0 asks it of a client with its experimental API alone, which worfy is not: said, were it to come.
      if (request.method === 'item/tool/requestUserInput') this.out.push(quotingNotice(boundedText(codexQuestionNotice((request.params.questions ?? []).map(({ question }) => question)))))
      return
    }
    // An approval of another thread is a Subagent's, which works on after the Session's own turn (worfy-polish ticket 408).
    const { threadId, turnId } = request.params
    const agent = this.threadId !== '' && threadId !== this.threadId ? threadId : null
    const ask = { ...(elicitation ? mcpToolAsk(request, this.items.mcpCalls(threadId)) : approvalAsk(request, this.items.item(request.params.itemId))), agent }
    if (this.opts.unattended) {
      // Auto-approval All (worfy-polish ticket 497): "yes" to this one request, before the policy or a refusal.
      const approved = this.opts.permissions.approveAll?.({ ...ask, signal: new AbortController().signal }) ?? null
      if (approved !== null) {
        server.respond(request.id, responseOf(request)(decisionOf(approved)))
        return
      }
      const approval = this.opts.approval
      const mode = approvalMode(approval, 'codex')
      if (approval === undefined || mode === 'off') {
        server.respond(request.id, responseOf(request)('decline'))
        this.opts.refused(ask.subject, UNATTENDED_DECLINED_MESSAGE, ask.description === null ? {} : { reason: ask.description })
        return
      }
      if (agent !== null) this.subagentApprovals.set(request.id, { threadId, turnId })
      this.judged(request, ask, approval, mode)
      return
    }
    if (agent !== null) this.subagentApprovals.set(request.id, { threadId, turnId })
    const controller = new AbortController()
    this.approvals.set(request.id, { controller, response: responseOf(request) })
    this.opts.permissions.ask({ ...ask, signal: controller.signal }).then(
      (picked) => this.answer(request.id, decisionOf(picked)),
      () => this.answer(request.id, 'cancel'),
    )
  }

  /**
   * An approval of an unattended Session at Shadow or On (worfy-auto-approve ticket 05), answered by the approval
   * policy. The request stays open while it is judged: Interrupt and the close answer it `cancel`, and Codex may
   * withdraw it; either way no decision is reported (Claude Code's canUseTool cannot be withdrawn, and reports each).
   * The command is judged in the folder Codex names for it, a file change in the Session's folder, both in the
   * environment the app-server process started with, where no variable has a known value (codexPinned). Shadow
   * declines as Off does and reports what would have been done; On accepts what the policy allows, declines what it
   * denies, and parks the rest on the Session's gate (worfy-auto-approve ticket 07, park.ts; parkedCard): the owner's
   * pick is the answer, and a park that ends without one — the limit, a stop of the run, the gate's refusal, the request
   * withdrawn — is declined. A request withdrawn before the policy decided is not parked. A decision is for this request
   * only: never `acceptForSession`, which the park does not offer, and no Accept for a grantRoot. Codex is answered
   * before the decision is reported, so a report that fails leaves no request without its answer.
   * A call of an MCP tool is judged by the tool's name (mcpPolicyRequest), one of an Integration in a scheduled run (the
   * only Session with judgePush) is refused without the policy; the line of either names no argument.
   */
  private judged(request: CodexApprovalRequest | McpElicitation, ask: Omit<PermissionAsk, 'signal'>, approval: SessionApproval, mode: Exclude<AutoApprovalMode, 'off'>): void {
    const pending = new AbortController()
    this.approvals.set(request.id, { controller: pending, response: responseOf(request) })
    const mcp = request.method === 'mcpServer/elicitation/request'
    const { request: judged, cwd, grantRoot } = mcp ? mcpPolicyRequest(ask) : policyRequestOf(request, ask)
    const refused = mcp && approval.judgePush !== undefined && this.mcpIntegrations.has(request.params.serverName)
    // The whole environment, for what its presence changes (IFS, BASH_ENV…), and no variable with a known value: the
    // owner's shell_environment_policy.include_only may leave any out of the command's shell, a pinned one too (codexPinned).
    const where = { cwd: judged.tool === 'fileChange' ? this.opts.cwd : cwd, scratchpad: null, ...(this.processEnv === null ? {} : { env: this.processEnv }), known: [] }
    const failed: Decision = { outcome: 'deny', rule: 'policy-failed', hint: null, targets: [] }
    void (refused ? Promise.resolve(SCHEDULED_INTEGRATION_REFUSED) : approval.judge(judged, where))
      .catch(() => failed)
      .then(async (decision) => {
        const final = withGrantRoot(decision, grantRoot)
        // An object: a command's command and folder, a file change's changes, or the arguments of an MCP tool.
        const input = ask.input as Record<string, unknown>
        // A file change's input has no command: its line names none; an argument of an MCP tool is no command.
        const command = mcp ? null : input['command']
        const line = {
          mode,
          rule: final.rule,
          tool: judged.tool,
          targets: [...final.targets],
          command: typeof command === 'string' ? command : null,
          ...(ask.description === null ? {} : { reason: ask.description }),
        }
        const report = (decided: ApprovalDecided): void => {
          try {
            approval.decided(decided)
          } catch (error) {
            console.warn('[codex] could not report an Auto-approval decision', error)
          }
        }
        if (mode !== 'shadow' && final.outcome === 'park') {
          // Codex withdrew the request, or the turn was interrupted: nothing to park, nothing is reported.
          if (!this.approvals.has(request.id)) return
          report({ ...line, outcome: 'park' })
          const card = parkedCard(ask, grantRoot)
          const end = await createParker(this.opts.permissions)({
            toolName: ask.toolName,
            toolUseId: ask.toolUseId,
            input,
            blockedPath: ask.blockedPath,
            rule: final.rule,
            targets: final.targets,
            options: card.options,
            note: card.note,
            agent: ask.agent ?? null,
            ...(ask.begun === undefined ? {} : { begun: ask.begun }),
            signal: pending.signal,
            waits: () => approval.parks?.() ?? true,
          }).catch((): ParkEnd => ({ outcome: 'expired' }))
          if (end.outcome === 'answered') {
            this.answer(request.id, decisionOf(end.option))
            report({ ...line, outcome: 'park-answered', answer: end.kind === 'deny' ? 'deny' : 'allow' })
            return
          }
          this.answer(request.id, 'decline')
          report(end.outcome === 'not-started' ? { ...line, outcome: 'park-answered', answer: 'allow', reason: NOT_STARTED_MESSAGE } : { ...line, outcome: 'park-expired' })
          return
        }
        const answered = mode !== 'shadow' && final.outcome === 'allow' ? 'accept' : 'decline'
        // Codex withdrew the request, or the turn was interrupted: the agent got no decision, nothing is reported.
        if (!this.answer(request.id, answered)) return
        report({ ...line, outcome: reportedOutcome(mode, final.outcome) })
      })
  }

  /** Answers an approval still open; one Codex withdrew or worfy already answered gets nothing more. Whether it answered. */
  private answer(id: RequestId, decision: CodexDecision): boolean {
    this.subagentApprovals.delete(id)
    const open = this.approvals.get(id)
    if (open === undefined) return false
    this.approvals.delete(id)
    this.server?.respond(id, open.response(decision))
    return true
  }

  /** Codex resolved a request itself: the Session's request is withdrawn, and worfy answers nothing. */
  private withdraw(id: RequestId): void {
    const open = this.approvals.get(id)
    this.subagentApprovals.delete(id)
    if (open === undefined) return
    this.approvals.delete(id)
    open.controller.abort()
  }

  /** The turn `turnId` of a Subagent's thread ended (null: the thread closed): nobody waits for the approvals it left open. */
  private subagentOver(threadId: string, turnId: string | null): void {
    for (const [id, asked] of [...this.subagentApprovals]) {
      if (asked.threadId === threadId && (turnId === null || asked.turnId === null || asked.turnId === turnId)) this.withdraw(id)
    }
  }

  /** Answers `cancel` to every open approval at once, then withdraws the Session's requests. */
  private cancelApprovals(): void {
    const open = [...this.approvals]
    this.approvals.clear()
    this.subagentApprovals.clear()
    for (const [id, { response }] of open) this.server?.respond(id, response('cancel'))
    for (const [, { controller }] of open) controller.abort()
  }

  /** The process is gone: the events end with how it ended. */
  private finish(error: Error): void {
    if (this.done) return
    this.done = true
    this.unwatchSubagents()
    for (const { controller } of this.approvals.values()) controller.abort()
    this.approvals.clear()
    this.subagentApprovals.clear()
    this.failLogins(error)
    this.out.fail(error)
  }

  // --- The MCP servers of the thread (worfy-mcp-live ticket 06; mcp.ts) ---------------------------------

  async codexMcpStatus(): Promise<McpServerRow[] | null> {
    if (this.server === null || this.done || this.threadId === '') return null
    const ask = ++this.mcpAsks
    let rows: McpServerRow[]
    try {
      rows = await this.listMcp()
    } catch (error) {
      // The answer may name the user's servers: only the kind of the failure is logged.
      console.warn(`[codex] could not read the MCP servers of a Codex Session: ${error instanceof Error ? error.name : 'an error'}`)
      return null
    }
    if (ask !== this.mcpAsks || this.done) return this.mcpRows
    this.takeMcp(rows)
    return rows
  }

  async codexMcpReload(): Promise<void> {
    this.live()
    await this.request<McpServerRefreshResponse, 'config/mcpServer/reload'>('config/mcpServer/reload', undefined)
  }

  async codexMcpSignIn(name: string): Promise<void> {
    this.live()
    let wake = (): void => undefined
    // Until the wait below begins, a failure of the process reaches the request itself.
    let fail: (error: Error) => void = () => undefined
    const login: McpLogin = { name, loginId: undefined, completions: [], wake: () => wake(), fail: (error) => fail(error) }
    // Kept from before the request: the completion can come in the same chunk as the answer, before it is read.
    this.mcpLogins.add(login)
    let timer: NodeJS.Timeout | undefined
    try {
      const answer = await this.request<McpServerOauthLoginResponse, 'mcpServer/oauth/login'>('mcpServer/oauth/login', codexMcpLoginParams(name, this.threadId))
      login.loginId = answer.loginId ?? null
      await this.openUrl(webPage(answer.authorizationUrl))
      if (this.done) throw new Error('The Session ended before the sign-in was over')
      const done = await new Promise<McpServerOauthLoginCompletedNotification>((resolve, reject) => {
        fail = reject
        wake = () => {
          const found = login.completions.find((completion) => login.loginId === null || completion.loginId === undefined || completion.loginId === null || completion.loginId === login.loginId)
          if (found !== undefined) resolve(found)
        }
        timer = setTimeout(() => reject(new Error(`The sign-in was not completed within ${Math.round(this.mcpLoginTimeoutMs / 1000)} s`)), this.mcpLoginTimeoutMs)
        timer.unref?.()
        wake()
      })
      if (!done.success) throw new Error(boundedText(`Codex could not sign in to the server: ${done.error ?? 'Codex gave no reason'}`))
    } finally {
      clearTimeout(timer)
      this.mcpLogins.delete(login)
    }
  }

  /** Every page of `mcpServerStatus/list` of the thread, as rows. */
  private async listMcp(): Promise<McpServerRow[]> {
    const rows: McpServerRow[] = []
    let cursor: string | null = null
    for (let page = 0; page < MCP_PAGES; page++) {
      const answer: ListMcpServerStatusResponse = await this.request<ListMcpServerStatusResponse, 'mcpServerStatus/list'>('mcpServerStatus/list', codexMcpListParams(this.threadId, cursor))
      rows.push(...answer.data.map((server) => codexMcpRow(server, this.mcpWorfy)))
      cursor = answer.nextCursor
      if (cursor === null) break
    }
    return rows
  }

  /**
   * A server of the thread starts, started or failed: its row changes at once. Once none is starting any
   * more, the list is asked for the tools and the sign-in state of all.
   */
  private mcpStartup(update: McpServerStatusUpdatedNotification): void {
    if (this.threadId === '') {
      this.mcpEarly.push(update)
      return
    }
    if (update.threadId !== null && update.threadId !== this.threadId) return
    // A list asked before this says less than it.
    this.mcpAsks++
    const rows = this.mcpRows ?? []
    const previous = rows.find((each) => each.name === update.name)
    const next = codexStartupRow(previous, update, this.mcpWorfy)
    const updated = previous === undefined ? [...rows, next] : rows.map((each) => (each === previous ? next : each))
    this.takeMcp(updated)
    if (previous?.status === 'pending' && next.status !== 'pending' && !updated.some((each) => each.status === 'pending')) void this.codexMcpStatus()
  }

  /** Keeps the rows and sends them as `mcp` when they changed. */
  private takeMcp(rows: McpServerRow[]): void {
    if (sameMcpRows(rows, this.mcpRows)) return
    this.mcpRows = rows
    this.out.push({ type: 'mcp', servers: rows })
  }

  private mcpLoginCompleted(completion: McpServerOauthLoginCompletedNotification): void {
    if (completion.threadId !== null && this.threadId !== '' && completion.threadId !== this.threadId) return
    for (const login of this.mcpLogins) {
      if (login.name !== completion.name) continue
      login.completions.push(completion)
      login.wake()
    }
  }

  private failLogins(error: Error): void {
    for (const login of this.mcpLogins) login.fail(error)
  }
}

/** Starts the app-server, then its thread; a failure on the way closes the process and rejects. */
async function open(options: CodexServerOptions, opts: SessionStart, resume: string | undefined): Promise<SessionHandle> {
  const preset = codexPresetFor(opts.settings.permissionMode)
  if (preset === undefined) throw new Error(`${opts.settings.permissionMode} is no permission preset of Codex`)
  const session = new CodexSession(opts, preset.id, options.limits, options.openUrl, options.mcpLoginTimeoutMs, options.usage, options.knownLimits)
  const { CodexAppServer, OUTPUT_AFTER_EXIT_MS } = await import('./app-server')
  const spawnProcess = options.spawnProcess ?? spawn
  // The servers' token goes to the process through its environment only (mcp.ts, MCP_TOKEN_ENV). profile_propose asks
  // on this Session's gate (worfy-profile-proposal ticket 04), as for Claude Code; a Product Session proposes nothing.
  const mcp =
    (await options.mcp?.({ cwd: opts.cwd, resume, unattended: opts.unattended, ...(opts.kind === 'product' ? {} : { profileChange: profileChangeAsker(opts) }) })) ?? null
  let token: string | null = null
  try {
    token = (await options.ghToken?.(opts.cwd)) ?? null
  } catch (error) {
    // The reason names the account (accountAuth); a token gh let slip into it is cut all the same. The
    // Session starts without one, and says so in its transcript with "Open Health check", where the
    // GitHub access row of its Project fails now (worfy-auth-check ticket 08).
    const reason = redactSecrets(messageOf(error))
    options.log?.(`[codex] no GH_TOKEN for the Session: ${reason}`)
    session.notice(noGhTokenNotice(reason), 'open-health-check')
    options.githubFailure?.(opts.cwd, reason, error)
  }
  const tokenEnv = withGhToken(options.env ?? process.env, token)
  // The variables of the start (SessionStart.environment): the run's TMPDIR and git environment of an unattended Session
  // at Shadow or On (worfy-auto-approve tickets 04, 05), and WORFY_STATUS_BY_APP of every Orchestrator's start, attended
  // or in Off too (worfy-adaptive-rules ticket 15). Only a Session with neither starts in the environment as before.
  const runEnv = opts.environment === undefined ? tokenEnv : { ...tokenEnv, ...opts.environment }
  // The variables of the Harness's guard (worfy-harness-guarantees ticket 06): an unattended Session, a moved data
  // folder; on Codex the guard refuses either way, as Codex takes no `ask` from a hook, and reads the data folder.
  const guarded = { ...runEnv, ...guardVariables(opts.unattended === true) }
  // The Epic of a Session that runs a Wave (worfy-continuity ticket 12): the Harness's after-compact hook reads it.
  const epicEnv = opts.epic === undefined || opts.epic === '' ? guarded : { ...guarded, [EPIC_VARIABLE]: opts.epic }
  // The file of the guard's refusals (worfy-harness-guarantees ticket 10): the Harness's guard hook appends a line to it.
  const env = opts.guardLog === undefined || opts.guardLog === '' ? epicEnv : { ...epicEnv, [GUARD_LOG_VARIABLE]: opts.guardLog }
  // The variables of the start, with HOME and USERPROFILE, pinned in every command's shell, where the owner's include_only
  // does not drop them (codexPinned). An Orchestrator's start always has some, so they are pinned for an attended Codex
  // Orchestrator and in Off as well: the same HOME the process inherits; only an owner's shell_environment_policy
  // (include_only, inherit, exclude) sees a difference. Nothing is pinned for a Session whose start has no variables.
  const pinned = opts.environment === undefined ? null : codexPinned(env, opts.environment)
  const config = { ...mcp?.config, ...(pinned === null ? {} : codexPinConfig(pinned)), compact_prompt: CODEX_COMPACT_PROMPT }
  /** What the process was spawned with: the approval policy judges each request in it. */
  let processEnv: NodeJS.ProcessEnv | null = null
  let server: CodexAppServer
  try {
    server = await CodexAppServer.start({
      runtime: options.runtime,
      appPath: options.appPath,
      cwd: opts.cwd,
      clientVersion: options.clientVersion,
      env: mcp === null ? env : mcp.env(env),
      timeoutMs: options.timeoutMs,
      log: options.log,
      onEvent: (event) => session.receive(event),
      spawnProcess: (file, args, spawnOptions) => {
        processEnv = spawnOptions.env ?? process.env
        const child = spawnProcess(file, args, spawnOptions)
        opts.spawned(child)
        child.stderr?.on('data', (chunk: unknown) => opts.stderr(String(chunk)))
        return child
      },
    })
  } catch (error) {
    mcp?.close()
    throw startError(error)
  }
  // The token lives as long as the process: it ends when the process exits, or when the handle closes.
  if (mcp !== null) server.process.once('exit', () => mcp.close())
  session.started(server, processEnv, mcp === null ? [] : worfyServerNames(mcp.config), mcp?.integrations ?? new Set())
  try {
    // The owner's Habits go next to the instructions of worfy's MCP servers (worfy-habits ticket 03).
    const habits = session.habitsAtStart(resume !== undefined)
    const instructions = [mcp?.developerInstructions ?? null, habits].filter((each): each is string => each !== null)
    const params = {
      cwd: opts.cwd,
      approvalPolicy: preset.approvalPolicy,
      sandbox: preset.sandbox,
      ...(opts.settings.model === null ? {} : { model: opts.settings.model }),
      config,
      ...(mcp === null && habits === null ? {} : { developerInstructions: instructions.length === 0 ? null : instructions.join('\n\n') }),
    }
    const response =
      resume === undefined
        ? await server.request<ThreadStartResponse, 'thread/start'>('thread/start', params)
        : await server.request<ThreadStartResponse, 'thread/resume'>('thread/resume', { threadId: resume, ...params })
    session.attach(response, OUTPUT_AFTER_EXIT_MS, resume !== undefined)
  } catch (error) {
    session.close()
    mcp?.close()
    await server.close()
    throw startError(error)
  }
  return mcp === null ? session : mcp.observe(session)
}

/** The session part of the Codex driver over the app-server `options` give: the app's (codexSession), or a test's. */
export function codexSessions(options: () => Promise<CodexServerOptions>): SessionPart {
  return {
    start: async (opts) => open(await options(), opts, undefined),
    resume: async (id, opts) => open(await options(), opts, id),
    settingsFor: codexSettings,
  }
}

/**
 * The app's app-server: the pinned Codex of this build, or the fake under WORFY_CODEX=fake; a Session's
 * windows go to the app's LimitsTracker and its model responses to the Limits ledger's live records, worfy's MCP
 * servers come from appCodexMcp.
 */
export async function appServerOptions(): Promise<CodexServerOptions> {
  const [{ app }, { appLimits }, { codexEnv }, { appLiveUsage }] = await Promise.all([import('electron'), import('../../agent/limits'), import('../../storage/vendor-homes'), import('../../usage/live')])
  return {
    runtime: { packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch },
    appPath: app.getAppPath(),
    clientVersion: app.getVersion(),
    env: await codexEnv(),
    // The first Codex account's, also for a Session recorded under another one: until worfy-accounts ticket 08 the driver
    // gives its app-server the first account's CODEX_HOME alone (codexEnv), so each Session runs there, and these are its windows.
    limits: (windows) => appLimits().setWindows(CODEX_VENDOR, windows),
    knownLimits: () => appLimits().windowsOf(CODEX_VENDOR),
    usage: (record, cwd) => appLiveUsage.note(record, cwd),
    mcp: appCodexMcp,
    ghToken: appGhToken,
    githubFailure: appGithubFailure,
  }
}

/**
 * The GitHub access row of the Project a Session at `cwd` works in fails in Health check, which then
 * checks that row again (src/main/ipc/first-run.ts, registerRecheck). A folder in no Project tells nothing, and so
 * does a reason that is neither a refused sign-in nor an unread Profile (gh not installed, no answer in time).
 */
function appGithubFailure(cwd: string, reason: string, error?: unknown): void {
  void Promise.all([import('../../first-run/health-reports'), import('../../projects/project-of-folder'), import('../../projects/store'), import('../../github/github-health'), import('../../workflow/profile'), import('../../first-run/checks')])
    .then(([{ healthReports }, { projectOfFolder }, { projectStore }, { isSignInFailure }, { AccountUnreadError }, { unreadStep }]) => {
      if (!(error instanceof AccountUnreadError) && !isSignInFailure(reason)) return
      const project = projectOfFolder(projectStore().list(), cwd)
      if (project === undefined) return
      const again = 'start the Codex Session again'
      const step = error instanceof AccountUnreadError ? unreadStep(error.unread, again) : `Sign gh in as the Project's GitHub account, then ${again}`
      healthReports().reportFailure('github-access', { id: project.id, name: project.name }, `A Codex Session started without GH_TOKEN: ${reason}`, step)
    })
    .catch((error: unknown) => console.warn('[codex] the GitHub access row could not be told:', error instanceof Error ? error.name : 'error'))
}

/**
 * GH_TOKEN of the Profile's GitHub account for a Session at `cwd`, as the PR tracker takes it
 * (src/main/ipc/checks.ts, appPrOptions): gh with the login shell's environment, or WORFY_GH with
 * worfy's own, and `bin/profile` with the Harness scripts' environment. A Profile that could not be read fails like a
 * login gh lacks: the Session starts without the token and says so.
 */
async function appGhToken(cwd: string): Promise<string | null> {
  const [{ agentEnv }, { accountAuth, ghRunner }, { accountForGh, readGithubAccount }, { harnessScriptEnv }, { claudeHome }] = await Promise.all([
    import('../../agent/env'),
    import('../../github/prs'),
    import('../../workflow/profile'),
    import('../../harness/script-env'),
    import('../../storage/paths'),
  ])
  const stub = process.env.WORFY_GH
  const run = ghRunner({ command: stub || undefined, env: stub ? () => Promise.resolve(process.env) : async () => (await agentEnv()).env })
  const account = async (root: string): Promise<string | null> => accountForGh(await readGithubAccount({ root, claudeHome: claudeHome(), env: await harnessScriptEnv(), log: () => undefined }))
  return (await accountAuth({ account, run })(cwd)).GH_TOKEN ?? null
}

export const codexSession: SessionPart = codexSessions(appServerOptions)
