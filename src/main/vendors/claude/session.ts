// The session part of the Claude driver (ADR-0094 item 2, worfy-multi-vendor ticket 14): Claude Code
// through the Agent SDK, or the fake agent under WORFY_AGENT=fake, behind worfy's SessionHandle.
//
// One handle is one query() of Claude Code — one process. Its prompt is an async queue the handle
// pushes the user's messages into; the query is not recreated between turns. The handle turns every
// SDK message into worfy's events (src/shared/vendors/claude/events.ts) and adds three of its own:
// `account` once accountInfo() answers (the Session is `starting` until then), `context` after each
// `result` and each compaction (getContextUsage), `mcp` after each system/init and each `result`
// (mcpServerStatus, worfy-mcp-live ticket 02), `cache` whenever the cache hooks of its query tell what Claude Code
// knows of the prompt cache (options.ts, cacheHooks; worfy-limits-ledger ticket 11), the notice "Harness did not load" after the first system/init
// whose plugins lack the Harness the query carries or list an error of it (harness-hooks.ts,
// worfy-harness-guarantees ticket 07), and the end of its events when Claude Code is gone.
// A read of the MCP servers a person asks for (readMcp with pickUp, ticket 03) takes in a server added
// to the user's config first, between turns of an attended Session (src/main/vendors/claude/mcp.ts); every ask
// of the handle is numbered, and an answer to any but the latest is dropped.
// A Session whose query started with a Profile list (QueryRequest.mcpListed, ticket 05) runs the MCP
// inventory (mcp-inventory.ts) when it starts and when a person opens the list of its servers: the rows of
// the servers the list keeps out are added as `not-allowed`, offering Allow, those it names that Claude Code
// did not start as `not-started`, and an `mcp` event goes out once the inventory has answered. Its start takes the
// addresses of the inventory's last answer (QueryRequest.mcpAddresses, ticket 12): an allowed remote server goes into
// the list by its address, and one found after the start says that the next start has it.
// It keeps the catalog of slash commands from system/init and system/commands_changed, which the
// next handle of the same Session takes over (SessionStart.previous).
//
// Claude Code's canUseTool becomes worfy's neutral permission request (claudeCanUseTool): the options
// are Allow / Always allow / Deny, and the Session's gate (src/main/agent/permissions.ts) waits for the
// user's pick. An unattended Session (Autopilot) answers by the Auto-approval mode instead
// (unattendedCanUseTool, worfy-auto-approve ticket 04): at Off it refuses every call at once, and each
// refusal reaches its subscribers as a `refused_dialog` event; at Shadow and On it asks the approval
// policy, whose every decision is an `auto_approval` event; a request it parks in On waits for the owner
// on the Session's gate (worfy-auto-approve ticket 07, src/main/agent/auto-approve/park.ts). Which of the two
// answers is chosen at each call (SessionStart.unattended): a stopped run gives its Session back to a person
// without a new process (worfy-autopilot-queue ticket 08), and from then on the person is asked.
// Before either, Auto-approval All (worfy-polish ticket 497) lets the call through on the Session's gate
// (PermissionAsker.approveAll); a question and a plan (isChoice) are no permission and go on as in the other modes.
//
// `null` — "Default" in the pickers — is the user's own model and effort from ~/.claude/settings.json
// (worfy-daily ticket 23; user-model.ts): setModel(null) on a live query calls setModel with that
// model (sonnet for a haiku, Claude Code's own default with none), setEffort(null) applyFlagSettings
// with that effort, and a new query with no model or effort named is asked for the user's. A Session
// runs on sonnet or a larger model (worfy-daily ticket 07): with no model named and a haiku as the
// user's, the query is started on sonnet.
//
// The app's part makes its query factory (query.ts) at its first start. Nothing in this driver imports
// the Session registry (src/main/agent/app-registry.ts), which is made over it: the registry wires
// what the fake agent needs from it itself (test/contract/vendor-imports.test.ts).
import { approvalMode, reportedOutcome } from '../../agent/auto-approve/mode'
import { createParker, PARK_EXPIRED_HINT, PARK_STOPPED_HINT, type Parker } from '../../agent/auto-approve/park'
import { HINTS } from '../../agent/auto-approve/policy'
import { CommandCatalog } from '../../agent/commands'
import type { ProductWriteAsker } from '../../agent/product-guard'
import { profileChangeAsker } from '../../agent/profile-change'
import { fileToolField, shellToolFields } from '../../agent/tool-targets'
import { userContent } from '../../agent/attachments'
import { readUserEffort, readUserModel, type UserEffortReader, type UserModelReader } from '../../claude-home/user-model'
import { InputQueue } from '../../agent/session/input-queue'
import { modelOptions, USER_MODEL_FALLBACK } from '../../agent/session/models'
import type {
  CanUseToolHandler,
  ClaudeUserMessage,
  PermissionAnswer,
  PermissionRequestOptions,
  QueryFactory,
  QueryHandle,
  QueryRequest,
  ToolUseFacts,
} from '../../agent/session/types'
import type { SlashCommand } from '../../../shared/agent/commands'
import type { McpServerRow } from '../../../shared/agent/mcp-status'
import type { SideReply } from '../../../shared/agent/side-question'
import type { AgentEvent, PermissionOption } from '../../../shared/agent/events'
import { ASK_USER_QUESTION, parseQuestions } from '../../../shared/agent/questions'
import { isSelectableModel, PERMISSION_MODES, type EffortChoice, type ModelOption, type PermissionModeChoice, type SessionSettings } from '../../../shared/agent/settings'
import { CANVAS_SERVER_NAME } from '../../../shared/canvas/tools'
import { askReasonWords } from './ask-reason'
import { contextUsageOf, initMcpServers, isCompactBoundary, sdkMessageToEvents } from '../../../shared/vendors/claude/events'
import { NOT_STARTED, NOT_STARTED_MESSAGE, type ApprovalWhere, type AskServer, type PermissionAsk, type PermissionAsker, type RefusalDetails, type SessionApproval, type SessionHandle, type SessionMessage, type SessionPart, type SessionStart } from '../session'
import { claudeSignedIn } from './account'
import { mcpToolName } from './connector-check'
import { harnessLoadProblems, harnessNotice } from './harness-hooks'
import { claudeMcpStatus, integrationServersOf, type ClaudeMcpLive } from './mcp'
import type { McpAddresses } from './mcp-addresses'
import { McpInventory, notAllowedRows, notStartedRows } from './mcp-inventory'
import { claudeSettings, type ToolUseGuard } from './options'
import { scheduledPushGuard } from './push-guard'
import { inventoryStarterFromEnv, queryFactoryFromEnv } from './query'
import { askSideQuestion } from './side-question'

/** What the model reads when the user pressed "Deny". */
export const DENIED_MESSAGE = 'The user denied this tool call in worfy.'
/**
 * What the model reads when the request was dropped: the turn was interrupted, the conversation cleared or the Session
 * closed. No one reads it after the other ends of a request: its turn or its Subagent is over by then (worfy-polish ticket 408).
 */
export const CANCELLED_MESSAGE = 'The permission request was cancelled: the user interrupted the turn, cleared the conversation or closed the Session.'
/** What the model reads when the user pressed "Decline" on a question. */
export const QUESTION_DECLINED_MESSAGE = 'The user declined to answer the questions in worfy.'
/** What the model reads when an unattended Session was asked for a permission. */
export const UNATTENDED_DENIED_MESSAGE =
  'This Session runs unattended (worfy Autopilot): no one is there to answer a permission request, so the tool call is refused.'

/** What the model reads when an unattended Session refused a request Claude Code gave a reason for. */
export const unattendedDeniedMessage = (reason: string): string =>
  `${UNATTENDED_DENIED_MESSAGE}\nrefused because: ${reason}; follow the reason above: give a literal, resolvable target`

/**
 * The answers Claude offers to a permission request (ticket 21): this call; this call and every later
 * call of the same operation until the Session ends (claudeAlwaysScope: the command, the file, the
 * host or the tool, worfy-polish ticket 253); no. Their ids are those `agent.permission` took before
 * worfy-multi-vendor ticket 14. The label of `always_allow` here is the generic one; a request carries
 * the label of its own scope.
 */
export const CLAUDE_PERMISSION_OPTIONS: readonly PermissionOption[] = [
  { id: 'allow', label: 'Allow', kind: 'allow' },
  { id: 'always_allow', label: 'Always allow', kind: 'allow_always' },
  { id: 'deny', label: 'Deny', kind: 'deny' },
]

/** The input fields of a Monitor that watches a WebSocket instead of a command, and those of its `ws`. */
const MONITOR_WS_FIELDS: ReadonlySet<string> = new Set(['ws', 'description', 'timeout_ms'])
const WS_FIELDS: ReadonlySet<string> = new Set(['url', 'protocols'])
/**
 * Claude Code's tools "Always allow" remembers by name, next to the MCP tools (`mcp__…`): their input names no one
 * stable target, and they run no code of their own. The tools a Subagent on this machine calls are asked about
 * themselves; a remote one's are not (claudeAlwaysScope). A tool that claudeAlwaysScope does not know is asked about
 * each time, and so are those that run or schedule code (REPL, Workflow, CronCreate, RemoteTrigger…) and
 * ExitPlanMode: a plan approved says nothing of the next one.
 */
const NAMED_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'NotebookRead',
  'Glob',
  'Grep',
  'LS',
  'WebSearch',
  'ToolSearch',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
  'ReadMcpResourceDirTool',
  'RefreshMcpTools',
  'ReadNotifications',
  'ReportFindings',
  'CronList',
  'Agent',
  'Task',
  'TodoWrite',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskUpdate',
  'TaskOutput',
  'TaskStop',
  'BashOutput',
  'KillShell',
  'AskUserQuestion',
  'EnterPlanMode',
])

/** What an "Always allow" of one call remembers, and what its button says. */
export interface AlwaysScope {
  /** The gate's key (PermissionAsk.remember): the tool and the kind of target, then the target after a NUL, which no tool name holds. */
  key: string
  label: string
}

/** `kind`: the tool's name, then words of worfy's own after a space, which no tool name holds. */
const scopeKey = (kind: string, target: string): string => `${kind}\u0000${target}`

/** The longest target (a host, a URL, a skill, an agent) a button's label shows, in characters. */
const LABEL_TARGET_MAX = 32

/** `target` cut to what a button shows; a character that is not drawn, or reorders the text after it, becomes U+FFFD. */
function labelTarget(target: string, keep: 'start' | 'end'): string {
  const shown = [...target.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '\ufffd')]
  if (shown.length <= LABEL_TARGET_MAX) return shown.join('')
  return keep === 'start' ? `${shown.slice(0, LABEL_TARGET_MAX - 1).join('')}…` : `…${shown.slice(1 - LABEL_TARGET_MAX).join('')}`
}

/** A URL by its host, which the label names: the text of a URL may read as another host. A URL with none, or an invalid one, by itself. */
function urlScope(kind: string, url: unknown): AlwaysScope | null {
  if (typeof url !== 'string' || url === '') return null
  const host = URL.canParse(url) ? new URL(url).host : ''
  // The end of a long host says whose it is.
  if (host !== '') return { key: scopeKey(kind, host), label: `Always allow host ${labelTarget(host, 'end')}` }
  return { key: scopeKey(`${kind} url`, url), label: `Always allow URL ${labelTarget(url, 'start')}` }
}

/** The input has no field but those of `known`. */
const onlyFields = (input: object, known: ReadonlySet<string>): boolean => Object.entries(input).every(([field, value]) => value === undefined || known.has(field))

/** A shell command by its exact text, whether it runs without the sandbox, and the hosts it asks the sandbox to open. */
function commandScope(toolName: string, input: Record<string, unknown>): AlwaysScope | null {
  const { command, dangerouslyDisableSandbox: unsandboxed = false, allowed_domains: hosts = [] } = input
  if (typeof command !== 'string' || command === '' || typeof unsandboxed !== 'boolean') return null
  if (!Array.isArray(hosts) || !hosts.every((host) => typeof host === 'string')) return null
  const kind = `${toolName}${unsandboxed ? ' without sandbox' : ''}${hosts.length === 0 ? '' : ` hosts ${JSON.stringify(hosts)}`}`
  return { key: scopeKey(kind, command), label: unsandboxed ? 'Always allow this command without sandbox' : 'Always allow this command' }
}

const SKILL_FIELDS: ReadonlySet<string> = new Set(['skill', 'args'])

/** A skill by its name and, when it is given any, its exact arguments: a skill may run commands of its own. */
function skillScope(input: Record<string, unknown>): AlwaysScope | null {
  const { skill, args } = input
  if (typeof skill !== 'string' || skill === '' || (args !== undefined && typeof args !== 'string') || !onlyFields(input, SKILL_FIELDS)) return null
  return { key: scopeKey(args === undefined ? 'Skill' : `Skill args ${JSON.stringify(args)}`, skill), label: `Always allow skill ${labelTarget(skill, 'start')}` }
}

/** Messages to one agent, by its name. A message that is no text answers a request (a plan to approve, a shutdown) and is asked about. */
function messageScope({ to, message }: Record<string, unknown>): AlwaysScope | null {
  if (typeof to !== 'string' || to === '' || (message !== undefined && typeof message !== 'string')) return null
  return { key: scopeKey('SendMessage', to), label: `Always allow messages to ${labelTarget(to, 'start')}` }
}

/**
 * What "Always allow" of a call of `toolName` with `input` remembers (worfy-polish tickets 253 and 256): a shell
 * tool — its exact command, with or without the sandbox (commandScope); a Monitor of a WebSocket and WebFetch —
 * the URL's host (urlScope); a file tool — its file; Skill — the skill (skillScope); SendMessage — the agent it
 * goes to (messageScope); an MCP tool or one of NAMED_TOOLS — the tool. Null, and no "Always allow", for
 * everything else: another tool, a shell tool or a skill whose input has a field or a form worfy does not know, a
 * Subagent that runs elsewhere, a call with no target. A key without the target would cover calls nobody saw.
 *
 * The folder the shell stands in is not part of a command's key: the same text after a `cd` is the same operation.
 */
export function claudeAlwaysScope(toolName: string, input: Record<string, unknown>): AlwaysScope | null {
  if (toolName === 'Monitor' && input['command'] === undefined) {
    const ws = input['ws']
    if (typeof ws !== 'object' || ws === null || !onlyFields(input, MONITOR_WS_FIELDS) || !onlyFields(ws, WS_FIELDS)) return null
    return urlScope('Monitor ws', (ws as Record<string, unknown>)['url'])
  }
  const shellFields = shellToolFields(toolName)
  if (shellFields !== undefined) return onlyFields(input, shellFields) ? commandScope(toolName, input) : null
  const field = fileToolField(toolName)
  if (field !== undefined) {
    const path = input[field]
    return typeof path === 'string' && path !== '' ? { key: scopeKey(toolName, path), label: 'Always allow edits of this file' } : null
  }
  if (toolName === 'WebFetch') return urlScope('WebFetch', input['url'])
  if (toolName === 'Skill') return skillScope(input)
  if (toolName === 'SendMessage') return messageScope(input)
  // The tools a remote Subagent calls run without a question here.
  if ((toolName === 'Agent' || toolName === 'Task') && input['isolation'] !== undefined && input['isolation'] !== 'worktree') return null
  return NAMED_TOOLS.has(toolName) || toolName.startsWith('mcp__') ? { key: toolName, label: 'Always allow this tool' } : null
}

/** The Integrations' servers of one process, by server name (integrationServersOf, mcp.ts). */
type IntegrationServers = ReturnType<typeof integrationServersOf>

/**
 * The server the MCP tool `toolName` leads to in a process with the Integrations `integrations` (worfy-polish ticket
 * 334); undefined for a tool of no MCP server. An Integration's name has no `_`, so the tool's name tells it apart.
 */
function askServer(toolName: string, integrations: IntegrationServers): AskServer | undefined {
  if (!toolName.startsWith('mcp__')) return undefined
  const name = toolName.split('__', 2)[1] ?? ''
  const own = integrations.get(name)
  return own === undefined ? { name, integration: null, title: 'a server of Claude Code' } : { name, integration: own.id ?? own.label, title: `the Integration "${own.label}"` }
}

const CANCELLED: PermissionAnswer = { behavior: 'deny', message: CANCELLED_MESSAGE, interrupt: true }

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** What a suggestion is and where it would write; for display only. */
function suggestionSummaries(suggestions: readonly unknown[] | undefined): { type: string; destination: string | null }[] {
  return (suggestions ?? []).flatMap((each) => {
    if (typeof each !== 'object' || each === null) return []
    const { type, destination } = each as Record<string, unknown>
    return typeof type === 'string' ? [{ type, destination: typeof destination === 'string' ? destination : null }] : []
  })
}

/** The tool that asks the person to approve a plan. */
const EXIT_PLAN_MODE = 'ExitPlanMode'

/** Whether a call asks the person to decide, not to permit: a question, in a form worfy cannot read too, or a plan. */
const isChoice = (toolName: string): boolean => toolName === ASK_USER_QUESTION || toolName === EXIT_PLAN_MODE

/** A call of canUseTool as a permission request of the Session's gate, with Claude's options (claudeCanUseTool). */
function permissionAsk(toolName: string, input: Record<string, unknown>, options: PermissionRequestOptions, integrations: IntegrationServers): PermissionAsk {
  const scope = options.suppressAlwaysAllowRule === true ? null : claudeAlwaysScope(toolName, input)
  const offered = CLAUDE_PERMISSION_OPTIONS.flatMap((option) => (option.kind !== 'allow_always' ? [{ ...option }] : scope === null ? [] : [{ ...option, label: scope.label }]))
  const server = askServer(toolName, integrations)
  const reason = text(options.decisionReason)
  return {
    subject: toolName,
    remember: scope?.key ?? null,
    ...(server === undefined ? {} : { server }),
    toolName,
    toolUseId: text(options.toolUseID),
    input,
    title: text(options.title),
    description: text(options.description),
    blockedPath: text(options.blockedPath),
    suggestions: suggestionSummaries(options.suggestions),
    options: offered,
    ...(reason === null ? {} : { reason: askReasonWords(reason) }),
    agent: text(options.agentID),
    ...(isChoice(toolName) ? { choice: true } : {}),
    signal: options.signal,
  }
}

/**
 * canUseTool of an attended Session: each call becomes a neutral permission request of the Session's
 * gate `asker`, with the tool as its subject and Claude's options; "Always allow" remembers the call's
 * operation (claudeAlwaysScope) and is left out when Claude Code says it must not be offered or the
 * call has nothing to remember — such a call is not answered from memory either; AskUserQuestion with questions worfy can read becomes questions.
 * No answer passes `updatedPermissions`: the suggestions Claude Code offers write to settings files
 * or switch the mode, so worfy applies none of them and keeps its own list on the gate instead.
 * `integrations`: those of the process that asks, read at each call; none by default.
 */
export function claudeCanUseTool(asker: PermissionAsker, integrations: () => IntegrationServers = () => new Map()): CanUseToolHandler {
  return async (toolName, input, options) => {
    const questions = toolName === ASK_USER_QUESTION ? parseQuestions(input) : null
    if (questions !== null) {
      // The picks become the `answers` of the tool's input: the only way the model learns them.
      const reply = await asker.askQuestions({ toolUseId: text(options.toolUseID), questions, agent: text(options.agentID), signal: options.signal })
      if (reply.outcome === 'answered') return { behavior: 'allow', updatedInput: { ...input, answers: reply.answers } }
      return reply.outcome === 'declined' ? { behavior: 'deny', message: QUESTION_DECLINED_MESSAGE } : CANCELLED
    }
    const picked = await asker.ask(permissionAsk(toolName, input, options, integrations()))
    if (picked === null) return CANCELLED
    if (picked === NOT_STARTED) return { behavior: 'deny', message: NOT_STARTED_MESSAGE }
    const kind = CLAUDE_PERMISSION_OPTIONS.find((option) => option.id === picked)?.kind ?? 'deny'
    return kind === 'deny' ? { behavior: 'deny', message: DENIED_MESSAGE } : { behavior: 'allow', updatedInput: input }
  }
}

/** What the model reads when the approval policy refused a request (On): Claude Code's reason, then the rule's hint. */
export const approvalDeniedMessage = (reason: string | null, hint: string): string =>
  `${UNATTENDED_DENIED_MESSAGE}${reason === null ? '' : `\nrefused because: ${reason}`}\n${hint}`

/** How many tool calls the folders are kept for, waiting for canUseTool: most calls are never asked about. */
const TOOL_USES_KEPT = 256

/**
 * Where the shell stood for each tool call, as the PreToolUse hook of the query told it
 * (QueryRequest.toolUse), until canUseTool takes it; and the whole environment the process started
 * with, once the query told it (QueryRequest.processEnv).
 */
export class ToolUseFolders {
  private readonly folders = new Map<string, Omit<ApprovalWhere, 'env'>>()
  private env: Readonly<Record<string, string | undefined>> | null = null

  readonly started = (env: Readonly<Record<string, string | undefined>>): void => {
    this.env = env
  }

  readonly record = (use: ToolUseFacts): void => {
    this.folders.delete(use.toolUseId)
    this.folders.set(use.toolUseId, { cwd: use.cwd, scratchpad: use.scratchpad })
    // The oldest go first: a Map keeps the order things were set in.
    for (const key of this.folders.keys()) {
      if (this.folders.size <= TOOL_USES_KEPT) break
      this.folders.delete(key)
    }
  }

  /** Where the shell stood for the call `toolUseId`; nulls when the hook did not say. */
  take(toolUseId: string | null): ApprovalWhere {
    const where = (toolUseId === null ? undefined : this.folders.get(toolUseId)) ?? { cwd: null, scratchpad: null }
    if (toolUseId !== null) this.folders.delete(toolUseId)
    return this.env === null ? where : { ...where, env: this.env }
  }
}

/**
 * canUseTool of an unattended Session. Claude Code still asks in bypassPermissions for a few of its
 * own checks (`rm -rf` with a target it cannot resolve); its `decisionReason` goes to the model, so it
 * can rewrite the command, and to the subscribers with the Subagent that asked (`agentID`). Without a
 * reason the message is UNATTENDED_DENIED_MESSAGE alone.
 *
 * The Auto-approval mode of `approval` is read at each call (worfy-auto-approve ticket 04):
 * - Off, or no `approval`: refuses at once and tells `refused` the tool's name, the message and who
 *   asked and why — the policy is not asked;
 * - Shadow: asks the policy, reports what it would have done (`would-*`, a hard deny as `hard-deny`),
 *   and refuses with the same message as Off; `refused` is not told;
 * - On: allow answers the call with its input unchanged; deny and hard deny refuse with the rule's hint
 *   after Claude Code's reason; park waits for the owner through `park` (worfy-auto-approve ticket 07):
 *   the owner's Allow lets the call through, Deny refuses it, and no answer (the wait limit, a stop of
 *   the run) refuses it with PARK_EXPIRED_HINT, then the rule's own hint, if any; each end is told as
 *   `park-answered` (with the answer) or `park-expired`; an Allow whose call worfy could not let start (NOT_STARTED)
 *   as `park-answered` with that for its reason. Without `park` it refuses with HINTS.parkPending;
 * - All: liveCanUseTool let every permission through before; a question or a plan gets here and is answered as in On.
 * `folders` gives where the shell stood for the call (the PreToolUse hook, ToolUseFolders).
 */
export function unattendedCanUseTool(
  refused: (toolName: string, message: string, details: RefusalDetails) => void,
  approval?: SessionApproval,
  folders?: ToolUseFolders,
  park?: Parker,
): CanUseToolHandler {
  return async (toolName, input, options: PermissionRequestOptions) => {
    const reason = text(options.decisionReason)
    const agent = text(options.agentID)
    const message = reason === null ? UNATTENDED_DENIED_MESSAGE : unattendedDeniedMessage(reason)
    const details: RefusalDetails = { ...(agent === null ? {} : { agent }), ...(reason === null ? {} : { reason }) }
    const mode = approvalMode(approval, 'agent')
    if (approval === undefined || mode === 'off') {
      refused(toolName, message, details)
      return { behavior: 'deny', message }
    }
    const where = folders?.take(text(options.toolUseID)) ?? { cwd: null, scratchpad: null }
    const decision = await approval.judge({ tool: toolName, input }, where)
    const command = typeof input['command'] === 'string' ? input['command'] : null
    const line = { mode, rule: decision.rule, tool: toolName, targets: [...decision.targets], command, ...details }
    approval.decided({ ...line, outcome: reportedOutcome(mode, decision.outcome) })
    if (mode === 'shadow') return { behavior: 'deny', message }
    if (decision.outcome === 'allow') return { behavior: 'allow', updatedInput: input }
    if (decision.outcome === 'park' && park !== undefined) {
      const end = await park({
        toolName,
        toolUseId: text(options.toolUseID),
        input,
        blockedPath: text(options.blockedPath),
        rule: decision.rule,
        targets: decision.targets,
        options: CLAUDE_PERMISSION_OPTIONS,
        agent,
        ...(isChoice(toolName) ? { choice: true } : {}),
        signal: options.signal,
        waits: () => approval.parks?.() ?? true,
      })
      if (end.outcome === 'answered') {
        const allowed = end.kind !== 'deny'
        approval.decided({ ...line, outcome: 'park-answered', answer: allowed ? 'allow' : 'deny' })
        return allowed ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: DENIED_MESSAGE }
      }
      if (end.outcome === 'not-started') {
        approval.decided({ ...line, outcome: 'park-answered', answer: 'allow', reason: NOT_STARTED_MESSAGE })
        return { behavior: 'deny', message: NOT_STARTED_MESSAGE }
      }
      approval.decided({ ...line, outcome: 'park-expired' })
      if (end.outcome === 'stopped') return { behavior: 'deny', message: approvalDeniedMessage(reason, PARK_STOPPED_HINT) }
      return { behavior: 'deny', message: approvalDeniedMessage(reason, decision.hint === null ? PARK_EXPIRED_HINT : `${PARK_EXPIRED_HINT}\n${decision.hint}`) }
    }
    const hint = decision.outcome === 'park' ? HINTS.parkPending : decision.hint
    return { behavior: 'deny', message: hint === null ? message : approvalDeniedMessage(reason, hint) }
  }
}

/**
 * The name Claude Code calls profile_propose by. The call itself writes nothing — the proposal's own card asks the
 * owner (worfy-profile-proposal ticket 03) —, so canUseTool lets it through without a card of its own.
 */
export const PROFILE_PROPOSE_CALL = mcpToolName(CANVAS_SERVER_NAME, 'profile_propose')

/**
 * canUseTool of one process: the unattended answer while `opts.unattended` holds, the person's once it no longer
 * does — read at each call, since a stopped run gives the Session back to a person as it runs (Session.becomeAttended,
 * worfy-autopilot-queue ticket 08). A call of profile_propose passes in both: one card per proposal, and an unattended
 * Session's agent reads the tool's own refusal, which tells it to put the change into its report. With Auto-approval All
 * an unattended Session's permission is given here, before its mode's own answer; an attended one's by the gate's ask().
 */
function liveCanUseTool(opts: SessionStart, folders: ToolUseFolders | undefined, integrations: () => IntegrationServers): CanUseToolHandler {
  const unattended = unattendedCanUseTool(opts.refused, opts.approval, folders, createParker(opts.permissions))
  const attended = claudeCanUseTool(opts.permissions, integrations)
  return (toolName, input, options) => {
    if (toolName === PROFILE_PROPOSE_CALL) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    if (!opts.unattended) return attended(toolName, input, options)
    const approved = opts.permissions.approveAll?.(permissionAsk(toolName, input, options, integrations())) ?? null
    if (approved !== null) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    return unattended(toolName, input, options)
  }
}

/**
 * The push guard of a scheduled run's Session (worfy-schedules ticket 06, push-guard.ts): with the run's judgePush, the
 * park on the Session's gate, and — read at each call — whether the Session is still unattended, so a Session the run
 * gave back to a person is never asked about. Nothing for a Session of no scheduled run.
 */
function pushGuardOf(opts: SessionStart, folders: ToolUseFolders | undefined): { pushGuard?: ToolUseGuard } {
  const approval = opts.approval
  const judgePush = approval?.judgePush
  if (approval === undefined || judgePush === undefined) return {}
  const guard = scheduledPushGuard({
    active: () => opts.unattended,
    judge: (request, where) => judgePush.call(approval, request, where),
    park: createParker(opts.permissions),
    where: (toolUseId, cwd) => {
      const where = folders?.take(toolUseId) ?? { cwd, scratchpad: null }
      return where.cwd === null ? { ...where, cwd } : where
    },
  })
  return { pushGuard: guard }
}

/** The ids of the answers to a Product Session's write outside its folder (claudeProductWriteAsker). */
export const PRODUCT_WRITE_OPTION_IDS = { once: 'allow', always: 'always_allow_folder', deny: 'deny' } as const

/**
 * The answers to a Product Session's write outside its folder (worfy-polish ticket 82): this write; this
 * one and every later one in `folder`, kept in the Project's settings; no. Without `always` (a Session in
 * no Project) the middle one is left out.
 */
export function productWriteOptions(folder: string, always: boolean): PermissionOption[] {
  return [
    { id: PRODUCT_WRITE_OPTION_IDS.once, label: 'Allow once', kind: 'allow' },
    ...(always ? [{ id: PRODUCT_WRITE_OPTION_IDS.always, label: `Always allow in ${folder}`, kind: 'allow_always' as const }] : []),
    { id: PRODUCT_WRITE_OPTION_IDS.deny, label: 'Deny', kind: 'deny' },
  ]
}

/**
 * Asks the person at a Product Session about a write outside its folder (worfy-polish ticket 82): the
 * question goes on the Session's gate as a permission request with `productWrite`, the way every other
 * request does, in every permission mode. While the Session is unattended — read at each write, like
 * canUseTool's answer — no one is asked and the answer is `unattended`.
 */
export function claudeProductWriteAsker(opts: Pick<SessionStart, 'permissions' | 'unattended'>): ProductWriteAsker {
  return async (question) => {
    if (opts.unattended) return 'unattended'
    const { path, folder } = question.target
    const picked = await opts.permissions.ask({
      subject: question.toolName,
      toolName: question.toolName,
      toolUseId: question.toolUseId,
      input: question.input,
      title: `Product Session wants to write ${path}`,
      description: null,
      blockedPath: path,
      suggestions: [],
      options: productWriteOptions(folder, question.alwaysOffered),
      productWrite: { path, folder },
      agent: question.agent ?? null,
      signal: question.signal,
    })
    if (picked === null) return 'cancelled'
    if (picked === NOT_STARTED) return 'not-started'
    return picked === PRODUCT_WRITE_OPTION_IDS.once ? 'once' : picked === PRODUCT_WRITE_OPTION_IDS.always && question.alwaysOffered ? 'always' : 'deny'
  }
}

/** The user's own model and effort (user-model.ts); tests give fixed answers. */
export interface UserDefaults {
  model: UserModelReader
  effort: UserEffortReader
}

const USER_DEFAULTS: UserDefaults = { model: () => readUserModel(), effort: () => readUserEffort() }

/**
 * What the SessionHandle of the Claude driver holds of Claude Code, for the other parts of this
 * driver (commands, capabilities): its live query and the catalog of its slash commands.
 */
export interface ClaudeLiveSession {
  /** The live query; null before it started and once Claude Code is gone. */
  readonly query: QueryHandle | null
  /** The commands of system/init and system/commands_changed (src/main/agent/commands.ts). */
  readonly catalog: CommandCatalog
}

/** What the Claude driver holds of the Session `session`; null for a handle that is not its own. */
export function claudeLive(session: SessionHandle): ClaudeLiveSession | null {
  const live = session as SessionHandle & Partial<ClaudeLiveSession>
  return live.catalog !== undefined && live.query !== undefined ? { query: live.query, catalog: live.catalog } : null
}

/** One query() of Claude Code behind worfy's SessionHandle. */
class ClaudeSession implements SessionHandle, ClaudeLiveSession, ClaudeMcpLive {
  private queryValue: QueryHandle | null = null
  /** The Integrations' servers the query started with: which server a tool's name leads to in this process (ticket 334 of worfy-polish). */
  integrations: IntegrationServers = new Map()
  private readonly input = new InputQueue<ClaudeUserMessage>()
  private readonly out = new InputQueue<AgentEvent>()
  /** Set once the events ended or the handle was closed: nothing more goes out. */
  private done = false
  private reading = false
  /** A message went to Claude Code, or a turn began: a failed start check no longer fails the start. */
  private underway = false
  /** Asks for the context usage so far; an answer to any but the latest is dropped. */
  private contextAsks = 0
  /** Asks for the MCP servers, the events' and readMcp()'s; an event answering any but the latest is dropped. */
  private mcpAsks = 0
  /** A turn runs: from a message sent or a system/init to the turn's `result`. Nothing is taken in meanwhile. */
  private turning = false
  /** The MCP servers of the last system/init: the status of a query without mcpServerStatus(). */
  private initServers: McpServerRow[] | null = null
  /** The Profile's list the query started with (QueryRequest.mcpListed); null: none, or not told. */
  private listed: readonly string[] | null = null
  /** The addresses of the remote servers the query started with (QueryRequest.mcpAddresses, ticket 12); null: none. */
  private startAddresses: McpAddresses | null = null
  /** The Harness folder the query carries inline (QueryRequest.harnessGiven); null: none; undefined: not told. */
  private harnessGiven: string | null | undefined = undefined
  /** The first system/init was checked for the Harness (worfy-harness-guarantees ticket 07): one notice per process. */
  private harnessChecked = false

  constructor(
    readonly catalog: CommandCatalog,
    private readonly user: UserDefaults,
    /** The SDK session id, for the log. */
    private readonly label: string,
    /** A person is at the Session (SessionStart.unattended, read each time): its rows offer Turn off, and new servers are taken in. */
    private readonly attended: () => boolean = () => true,
    /** The MCP inventory of the app (ticket 05) and the folder it runs in; null: no rows `not-allowed`. */
    private readonly inventory: { of: McpInventory; cwd: string } | null = null,
    /** The servers turned off for this Session (SessionStart.mcpOff): neither listed nor `not-allowed`. */
    private readonly off: readonly string[] = [],
  ) {}

  get query(): QueryHandle | null {
    return this.queryValue
  }

  /** The rows of the MCP servers asked now (ClaudeMcpLive.readMcp): with `pickUp`, a new server taken in first between turns of an attended Session. */
  async readMcp(pickUp: boolean): Promise<McpServerRow[] | null> {
    const query = this.queryValue
    if (query === null || this.done) return null
    ++this.mcpAsks
    const attended = this.attended()
    // The person looks at the list: the servers outside it are read again, and come as an `mcp` event.
    if (pickUp) this.takeInventory()
    return this.withNotAllowed(await claudeMcpStatus(query, this.initServers, this.label, { attended, pickUp: pickUp && attended && !this.turning }))
  }

  /** Starts the query; rejects when Claude Code cannot be started. Its first inventory runs once it has started. */
  async open(factory: QueryFactory, request: Omit<QueryRequest, 'prompt'>): Promise<void> {
    // The inventory's last answer: an allowed remote server, a claude.ai connector too, goes into the list by its address.
    const inventory = this.inventory
    this.startAddresses = inventory === null ? null : inventory.of.addresses(inventory.cwd)
    const addresses = this.startAddresses === null ? {} : { mcpAddresses: this.startAddresses }
    try {
      this.queryValue = await factory({
        ...request,
        ...addresses,
        prompt: this.input,
        mcpListed: (listed) => (this.listed = listed),
        harnessGiven: (dir) => (this.harnessGiven = dir),
        // What the cache hooks of the query tell (worfy-limits-ledger ticket 11): a `cache` event of the Session.
        cache: (facts) => {
          if (!this.done) this.out.push({ type: 'cache', ...facts })
        },
      })
    } catch (error) {
      this.input.end()
      throw error
    }
    this.integrations = integrationServersOf(this.queryValue)
    this.takeInventory()
  }

  /** Runs the inventory of a Session with a list, then sends the rows with those outside the list. */
  private takeInventory(): void {
    const inventory = this.inventory
    if (inventory === null || this.listed === null || this.done) return
    void inventory.of.refresh(inventory.cwd).then((rows) => {
      if (rows !== null && !this.done) this.askMcp()
    })
  }

  /**
   * `rows` and, after them, the servers of the Session's list the inventory found but Claude Code did not
   * start here, then those the list keeps out (mcp-inventory.ts).
   */
  private withNotAllowed(rows: McpServerRow[] | null): McpServerRow[] | null {
    const inventory = this.inventory
    if (rows === null || inventory === null || this.listed === null) return rows
    const found = inventory.of.latest(inventory.cwd)
    const set = { listed: this.listed, rows, off: this.off, attended: this.attended(), addressesAtStart: this.startAddresses, addressesNow: inventory.of.addresses(inventory.cwd), unaddressedNow: inventory.of.unaddressed(inventory.cwd) }
    return [...rows, ...notStartedRows(found, set), ...notAllowedRows(found, set)]
  }

  /** Read once by the Session; reading starts the message loop and the start check. */
  readonly events: AsyncIterable<AgentEvent> = {
    [Symbol.asyncIterator]: () => {
      const query = this.queryValue
      if (!this.reading && query !== null && !this.done) {
        this.reading = true
        void this.checkAccount(query)
        void this.pump(query)
      }
      return this.out[Symbol.asyncIterator]()
    },
  }

  send(message: SessionMessage): Promise<void> {
    this.underway = true
    this.turning = true
    this.input.push({
      type: 'user',
      message: { role: 'user', content: userContent(message.text, message.attachments) },
      parent_tool_use_id: null,
      origin: { kind: 'human' },
    })
    return Promise.resolve()
  }

  async interrupt(): Promise<void> {
    await this.queryValue?.interrupt()
  }

  moveToBackground(toolUseId: string): Promise<boolean> | null {
    // No query yet, or no more: nothing runs. A query without the method: the agent cannot.
    if (this.queryValue === null) return Promise.resolve(false)
    return this.queryValue.backgroundTasks?.(toolUseId) ?? null
  }

  close(): void {
    const query = this.queryValue
    this.end()
    this.out.end()
    query?.close()
  }

  async setModel(model: string | null): Promise<void> {
    const query = this.live()
    if (model !== null) return query.setModel(model)
    // setModel with no model would put Claude Code on its own default model, not on the user's:
    // "Default" names the user's model (sonnet for a haiku), and only with none goes to Claude Code's.
    const userModel = this.readUser('model', this.user.model)
    return query.setModel(userModel === null ? undefined : isSelectableModel(userModel) ? userModel : USER_MODEL_FALLBACK)
  }

  async setEffort(effort: string | null): Promise<void> {
    const query = this.live()
    await query.applyFlagSettings({ effortLevel: effort === null ? this.readUser('effort', this.user.effort) : (effort as EffortChoice) })
  }

  async setPermissionPreset(id: string): Promise<void> {
    if (!(PERMISSION_MODES as readonly string[]).includes(id)) throw new Error(`${id} is no permission mode of Claude Code`)
    await this.live().setPermissionMode(id as PermissionModeChoice)
  }

  async models(): Promise<ModelOption[]> {
    const query = this.queryValue
    if (query === null) return []
    try {
      return modelOptions(await query.supportedModels())
    } catch (error) {
      console.warn(`[agent] supportedModels of ${this.label} failed`, error)
      return []
    }
  }

  commands(): Promise<SlashCommand[]> {
    return this.catalog.list(this.queryValue)
  }

  askAside(question: string): Promise<SideReply> | null {
    return this.queryValue === null ? null : askSideQuestion(this.queryValue, question)
  }

  /**
   * The settings a new Claude Code process is asked for. With no model named the SDK runs the
   * user's model from settings.json; when that is a haiku the process is asked for sonnet instead.
   * With no effort named the process is asked for the user's effortLevel, which Claude Code would
   * not apply to a newer model (user-model.ts). Only the request changes: the Session's settings
   * (and the Node's saved picks) keep `null`, and the user's settings.json is left as it is (ADR 0005).
   */
  startSettings(settings: SessionSettings): SessionSettings {
    const asked = settings.effort !== null ? settings : { ...settings, effort: this.readUser('effort', this.user.effort) }
    if (asked.model !== null) return asked
    const userModel = this.readUser('model', this.user.model)
    return userModel !== null && !isSelectableModel(userModel) ? { ...asked, model: USER_MODEL_FALLBACK } : asked
  }

  private live(): QueryHandle {
    if (this.queryValue === null || this.done) throw new Error('Claude Code is not running')
    return this.queryValue
  }

  /** One of the user's own settings; null when it cannot be read, so the start or the change goes on. */
  private readUser<T>(what: string, read: () => T | null): T | null {
    try {
      return read()
    } catch (error) {
      console.warn(`[agent] could not read the user's ${what} for ${this.label}`, error)
      return null
    }
  }

  private async pump(query: QueryHandle): Promise<void> {
    try {
      for await (const message of query) {
        if (this.done) return
        this.observe(message)
      }
      this.finish(new Error('Claude Code exited'))
    } catch (error) {
      this.finish(error)
    }
  }

  private observe(message: unknown): void {
    this.catalog.observe(message)
    // A compaction empties most of the window while the turn may go on for long.
    if (isCompactBoundary(message)) this.askContext()
    this.initServers = initMcpServers(message) ?? this.initServers
    for (const event of sdkMessageToEvents(message)) {
      if (event.type === 'init') {
        this.underway = true
        this.turning = true
      }
      if (event.type === 'result') this.turning = false
      this.out.push(event)
      if (event.type === 'init') {
        this.checkHarness(event)
        this.askMcp()
      }
      if (event.type === 'result') {
        this.askContext()
        this.askMcp()
      }
    }
  }

  /**
   * The notice "Harness did not load" under the first system/init of the process, when its plugins lack the
   * Harness worfy gave or carry an error of it (harness-hooks.ts, harnessLoadProblems).
   */
  private checkHarness(init: Extract<AgentEvent, { type: 'init' }>): void {
    if (this.harnessChecked) return
    this.harnessChecked = true
    const notice = harnessNotice(harnessLoadProblems(init, this.harnessGiven), { given: this.harnessGiven, init })
    if (notice === null) return
    console.warn(`[claude] the Harness did not load in ${this.label}: ${notice.text.split('\n')[0] ?? ''}`)
    this.out.push(notice)
  }

  private async checkAccount(query: QueryHandle): Promise<void> {
    try {
      const account = await query.accountInfo()
      if (this.done) return
      this.out.push({
        type: 'account',
        loggedIn: claudeSignedIn(account),
        subscriptionType: account.subscriptionType ?? null,
        apiProvider: account.apiProvider ?? null,
        tokenSource: account.tokenSource ?? null,
      })
    } catch (error) {
      // A dead process also ends the message loop, which reports it; this covers a start that
      // never answers the account request.
      if (!this.done && !this.underway) this.finish(error)
    }
  }

  /**
   * Asks the query how full the context window is. `summary` answers from the last response's usage,
   * without token-count requests. A failed ask is "no data" (`usage: null`), never a failed turn. An
   * answer is dropped when a newer ask was made or the handle is done.
   */
  private askContext(): void {
    const query = this.queryValue
    if (query?.getContextUsage === undefined) return
    const ask = ++this.contextAsks
    void (async () => {
      let usage = null
      try {
        usage = contextUsageOf(await query.getContextUsage?.({ detail: 'summary' }))
      } catch (error) {
        console.warn(`[agent] could not read the context usage of ${this.label}`, error)
      }
      if (ask !== this.contextAsks || this.done) return
      this.out.push({ type: 'context', usage })
    })()
  }

  /**
   * Asks the query for its MCP servers (claudeMcpStatus): an `mcp` event with their rows, or with
   * null — no data — when the ask failed, never a failed turn. An answer is dropped when a newer ask
   * was made or the handle is done.
   */
  private askMcp(): void {
    const query = this.queryValue
    if (query === null) return
    const ask = ++this.mcpAsks
    void claudeMcpStatus(query, this.initServers, this.label, { attended: this.attended(), pickUp: false }).then((servers) => {
      if (ask !== this.mcpAsks || this.done) return
      this.out.push({ type: 'mcp', servers: this.withNotAllowed(servers) })
    })
  }

  /** Claude Code is gone, or its start was never confirmed: the events end with `error`. */
  private finish(error: unknown): void {
    if (this.done) return
    this.end()
    this.out.fail(error instanceof Error ? error : new Error(messageOf(error)))
  }

  private end(): void {
    this.done = true
    this.queryValue = null
    this.input.end()
  }
}

/**
 * The session part of the Claude driver over `factory`: the app's (claudeSession, below), or the fake
 * agent's in tests. `given`: readers of the user's own model and effort in place of settings.json's.
 */
export function claudeSessions(factory: QueryFactory, given: Partial<UserDefaults> = {}, inventory: McpInventory | null = null): SessionPart {
  const user: UserDefaults = { ...USER_DEFAULTS, ...given }
  const open = async (opts: SessionStart, resume: string | undefined, sessionId: string | undefined): Promise<SessionHandle> => {
    const previous = opts.previous === undefined ? null : claudeLive(opts.previous)
    const handle = new ClaudeSession(
      previous?.catalog ?? new CommandCatalog(),
      user,
      resume ?? sessionId ?? 'a new Session',
      () => !opts.unattended,
      inventory === null ? null : { of: inventory, cwd: opts.cwd },
      opts.mcpOff ?? [],
    )
    // The shell's folder of each tool call, for the approval policy of an unattended Session (worfy-auto-approve ticket 04).
    const folders = opts.unattended && opts.approval !== undefined ? new ToolUseFolders() : undefined
    await handle.open(factory, {
      cwd: opts.cwd,
      ...(opts.account === undefined ? {} : { account: opts.account.account }),
      resume,
      sessionId: resume === undefined ? sessionId : undefined,
      stderr: opts.stderr,
      ...(opts.mcpOff === undefined || opts.mcpOff.length === 0 ? {} : { mcpOff: [...opts.mcpOff] }),
      settings: handle.startSettings(opts.settings),
      canUseTool: liveCanUseTool(opts, folders, () => handle.integrations),
      unattended: opts.unattended,
      // Read at each tool call by the memory guard (worfy-memory ticket 02): becomeAttended turns it true in this process.
      attended: () => !opts.unattended,
      spawned: opts.spawned,
      orchestrator: opts.orchestrator,
      ...(opts.kind === undefined ? {} : { kind: opts.kind }),
      ...(opts.kind === 'product' ? { askProductWrite: claudeProductWriteAsker(opts) } : {}),
      // profile_propose asks on this Session's gate (worfy-profile-proposal ticket 03); a Product Session proposes nothing.
      ...(opts.kind === 'product' ? {} : { profileChange: profileChangeAsker(opts) }),
      ...(opts.environment === undefined ? {} : { environment: opts.environment }),
      ...(opts.epic === undefined ? {} : { epic: opts.epic }),
      ...(opts.guardLog === undefined ? {} : { guardLog: opts.guardLog }),
      // The owner's Habits, read at each prompt by the query's UserPromptSubmit hook (worfy-habits ticket 03).
      ...(opts.habits === undefined ? {} : { habits: opts.habits }),
      ...(folders === undefined ? {} : { toolUse: folders.record, processEnv: folders.started }),
      ...pushGuardOf(opts, folders),
      ...(opts.privateSkills === undefined ? {} : { privateSkills: opts.privateSkills }),
      ...(opts.startReview === undefined ? {} : { startReview: opts.startReview }),
    })
    return handle
  }
  return {
    start: (opts) => open(opts, undefined, opts.sessionId),
    resume: (id, opts) => open(opts, id, undefined),
    settingsFor: claudeSettings,
  }
}

let appPart: SessionPart | null = null

/**
 * The app's Claude Sessions: queryFactoryFromEnv — the SDK, or the fake agent under WORFY_AGENT=fake —
 * with every Session's rate_limit_event feeding the Limits (ticket 22) of the Claude Code account the Session runs under,
 * its Project's where it records none (worfy-accounts ticket 07), made at the first start.
 */
async function app(): Promise<SessionPart> {
  if (appPart === null) {
    const [{ appAccountLimits }, { appClaudeAccountOfCwd }] = await Promise.all([import('../../agent/limits'), import('../../agent/project-limits')])
    appPart ??= claudeSessions(appAccountLimits().observe(queryFactoryFromEnv(), appClaudeAccountOfCwd), {}, new McpInventory(inventoryStarterFromEnv()))
  }
  return appPart
}

export const claudeSession: SessionPart = {
  start: async (opts) => (await app()).start(opts),
  resume: async (id, opts) => (await app()).resume(id, opts),
}
