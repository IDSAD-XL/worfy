// Codex's approvals as worfy's permission requests (worfy-multi-vendor ticket 20; spec of the epic,
// the neutral events). The app-server asks before a command (`item/commandExecution/requestApproval`) and before a
// file change (`item/fileChange/requestApproval`) with a server→client request; the Codex SessionHandle
// (session.ts) opens it on the Session's gate (src/main/agent/permissions.ts) as a `permission_request`
// with Codex's own four answers and sends the picked one back as the request's `decision`.
//
// The option ids are Codex's decisions themselves and the same on every request: the gate answers a
// later request of the same `remember` key with a remembered `allow_always` id without looking at the options
// the request offers (permissions.ts, ask()), so an id must mean the same thing on every request.
//
// An unattended Session at Auto-approval Shadow or On asks the approval policy instead (worfy-auto-approve
// ticket 05): policyRequestOf turns an approval into the policy's request. Codex's answer carries no text
// (`{decision}` only: protocol/ts/v2/CommandExecutionRequestApprovalResponse.ts,
// FileChangeRequestApprovalResponse.ts), so the hint of a refusal reaches the Journal only, never the model.
//
// The approval of one call of an MCP tool (worfy-polish ticket 414) comes another way: Codex sends it as an elicitation,
// `mcpServer/elicitation/request` with `_meta.codex_approval_kind` `mcp_tool_call` (live: test/fixtures/codex-messages/
// mcp.jsonl), and reads an answer of its own form (mcpToolResponse). Any other elicitation is the MCP server asking the
// person for input, which worfy does not show: it is declined (MCP_INPUT_DECLINED).
import { isDeepStrictEqual } from 'node:util'
import { isMcpCallTitle, mcpCallTitle } from '../../../shared/agent/codex-request'
import type { PermissionOption } from '../../../shared/agent/events'
import { visible } from '../../../shared/visible'
import type { ApprovalRequest, Decision } from '../../agent/auto-approve/policy'
import { NOT_STARTED, type PermissionAsk, type PermissionPick } from '../session'
import type { ServerRequest } from './protocol/ts/ServerRequest'
import type { McpServerElicitationRequestResponse } from './protocol/ts/v2/McpServerElicitationRequestResponse'
import type { PermissionsRequestApprovalResponse } from './protocol/ts/v2/PermissionsRequestApprovalResponse'
import type { ThreadItem } from './protocol/ts/v2/ThreadItem'

/** The decisions worfy sends back; both kinds of approval take each of them. */
export const CODEX_DECISIONS = ['accept', 'acceptForSession', 'decline', 'cancel'] as const
export type CodexDecision = (typeof CODEX_DECISIONS)[number]

/**
 * The answers Codex offers, in the order the card shows them: this once; this and the same again until
 * the Session ends; no, and the turn goes on; no, and the turn stops.
 */
export const CODEX_APPROVAL_OPTIONS: readonly PermissionOption[] = [
  { id: 'accept', label: 'Accept', kind: 'allow' },
  { id: 'acceptForSession', label: 'Accept for this Session', kind: 'allow_always' },
  { id: 'decline', label: 'Decline', kind: 'deny' },
  { id: 'cancel', label: 'Decline and stop the turn', kind: 'deny' },
]

/**
 * The answers of an approval worfy cannot name: without "Accept for this Session". The gate remembers an
 * `allow_always` answer by its key (permissions.ts, answer()), and the key of such an approval would say
 * nothing about what it allows: remembered, it would let through whatever later request comes without a
 * name.
 */
export const CODEX_UNNAMED_APPROVAL_OPTIONS: readonly PermissionOption[] = CODEX_APPROVAL_OPTIONS.filter((option) => option.kind !== 'allow_always')

/** What Codex reads, in the item's status, when an unattended Session declined its request. */
export const UNATTENDED_DECLINED_MESSAGE =
  'This Session runs unattended (worfy Autopilot): no one is there to answer an approval request, so Codex\'s request is declined.'

/** The two approval requests worfy answers. */
export type CodexApprovalRequest = Extract<ServerRequest, { method: 'item/commandExecution/requestApproval' | 'item/fileChange/requestApproval' }>

export function isApprovalRequest(request: ServerRequest): request is CodexApprovalRequest {
  return request.method === 'item/commandExecution/requestApproval' || request.method === 'item/fileChange/requestApproval'
}

/** Codex's request for more permissions of its sandbox (network, folders) for the turn. */
export type CodexPermissionsRequest = Extract<ServerRequest, { method: 'item/permissions/requestApproval' }>

/**
 * That request as a permission request, for Auto-approval All alone (worfy-polish ticket 497): worfy has no card for it, so
 * in every other mode it is answered with an error, as before. `thread`: the Session's own.
 */
export function permissionsAsk({ params }: CodexPermissionsRequest, thread: string): PermissionAsk {
  return {
    subject: 'more permissions',
    remember: null,
    toolName: 'requestPermissions',
    toolUseId: params.itemId,
    input: { ...params.permissions, cwd: params.cwd },
    title: null,
    description: text(params.reason),
    blockedPath: null,
    suggestions: [],
    options: CODEX_UNNAMED_APPROVAL_OPTIONS.map((option) => ({ ...option })),
    agent: thread !== '' && params.threadId !== thread ? params.threadId : null,
    signal: new AbortController().signal,
  }
}

/** The "yes" to it: what was asked for, until the turn ends and no longer. */
export function permissionsGranted({ params }: CodexPermissionsRequest): PermissionsRequestApprovalResponse {
  const { network, fileSystem } = params.permissions
  return { permissions: { ...(network === null ? {} : { network }), ...(fileSystem === null ? {} : { fileSystem }) }, scope: 'turn' }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)

/**
 * What "Accept for this Session" of an approval remembers (PermissionAsk.remember): `parts`, which tell the
 * approval from another one. JSON keeps the parts apart, whatever text they hold, and writes an absent one as null.
 */
const rememberKey = (...parts: readonly unknown[]): string => JSON.stringify(parts)

/**
 * The permission request of an approval, without its signal. `item`: the item the request is about, as
 * `item/started` gave it — a file change request names no file itself, its item does.
 * - a command: the subject is the command; the input its command and folder, for input to a command that runs
 *   `stdin: true`, and for a request for network access its host and protocol (`network`); what these two ask for is
 *   worded in src/shared/agent/codex-request.ts. An answer for the Session remembers the kind (`command`, also
 *   when an older Codex names none, or `writeStdin`: input to a command that runs), the command, its folder and
 *   environment, and the host and protocol of a request for network access that names its command (one of Codex 0.166.0
 *   names none);
 * - a file change: the subject is the files, in the order the item lists them, one that moves as `<from> → <to>`; the
 *   input the changes. An answer for the Session remembers the files, where each one moves to (move_path) and the folder
 *   it asks writes under (grantRoot).
 * A request for input, for network access, or one of several inside one command (`approvalId`) comes from a command that
 * runs already: `begun` (worfy-polish ticket 504).
 * One whose command or files neither the request nor its item names (an item worfy never saw) is named by
 * its item's id, so no key the gate remembered answers it, and is offered no answer for the Session.
 */
export function approvalAsk(request: CodexApprovalRequest, item: ThreadItem | undefined): Omit<PermissionAsk, 'signal'> {
  const common = {
    toolUseId: request.params.itemId,
    // As Codex gave it: Masking reads it before a Linked machine does, and the card spells out its hidden characters.
    description: text(request.params.reason),
    suggestions: [],
  }
  const options = (named: boolean) => (named ? CODEX_APPROVAL_OPTIONS : CODEX_UNNAMED_APPROVAL_OPTIONS).map((option) => ({ ...option }))
  if (request.method === 'item/commandExecution/requestApproval') {
    const command = text(request.params.command) ?? (item?.type === 'commandExecution' ? text(item.command) : null)
    const cwd = text(request.params.cwd) ?? (item?.type === 'commandExecution' ? text(item.cwd) : null)
    const { kind, environmentId, approvalId, networkApprovalContext: network } = request.params
    const stdin = kind === 'writeStdin'
    // An older Codex names no kind of a command; a kind worfy does not know is read the safe way.
    const begun = ((kind as string | undefined) ?? 'command') !== 'command' || (network ?? null) !== null || (approvalId ?? null) !== null
    return {
      ...common,
      ...(begun ? { begun } : {}),
      subject: command ?? `a command (item ${request.params.itemId})`,
      ...(command === null ? {} : { remember: rememberKey(kind ?? 'command', command, cwd, environmentId, network?.host, network?.protocol) }),
      options: options(command !== null),
      toolName: 'commandExecution',
      input: { command, cwd, ...(stdin ? { stdin } : {}), ...(network ? { network: { host: network.host, protocol: network.protocol } } : {}) },
      title: stdin ? 'Codex wants to send input to a running command' : 'Codex wants to run a command',
      blockedPath: null,
    }
  }
  const changes = item?.type === 'fileChange' && Array.isArray(item.changes) ? item.changes : []
  // Where each file is written: its path and, for an update that renames it, the new one.
  const places = changes.map(({ path, kind }) => [path, kind.type === 'update' ? kind.move_path : null] as const)
  const files = places.map(([path, movePath]) => (typeof movePath === 'string' ? `${path} → ${movePath}` : path))
  const grantRoot = text(request.params.grantRoot)
  return {
    ...common,
    subject: files.length > 0 ? files.join(', ') : `file changes (item ${request.params.itemId})`,
    ...(files.length > 0 ? { remember: rememberKey('fileChange', places, grantRoot) } : {}),
    options: options(files.length > 0),
    toolName: 'fileChange',
    input: { changes },
    title: 'Codex wants to change files',
    blockedPath: grantRoot,
  }
}

/**
 * The login shell Codex wraps a command in, as it names it: `<shell> -lc ` (or `-c`), the shell zsh, bash or sh by
 * name or in a folder of the system the agent cannot write; the script follows (quotedWordEnd). Codex runs the shell
 * with the script as one argument and shows the command joined with quotes (test/fixtures/codex-messages/turn.jsonl:
 * `/bin/zsh -lc 'cat README.md'`).
 */
const CODEX_SHELL = /^(?:(?:\/usr\/local|\/opt\/homebrew|\/usr)?\/bin\/)?(zsh|bash|sh) -l?c /

/**
 * The length of the one quoted word `text` starts with: single quotes up to the next single quote; double quotes up to
 * the next double quote no backslash escapes. -1 when `text` starts with no quote, when the quote does not close, or
 * when a double-quoted word holds a `$` or a backquote no backslash escapes (the shell would expand it in the outer
 * word, before the script runs).
 */
function quotedWordEnd(text: string): number {
  if (!text.startsWith('"') && !text.startsWith("'")) return -1
  if (text.startsWith("'")) {
    const close = text.indexOf("'", 1)
    return close === -1 ? -1 : close + 1
  }
  for (let at = 1; at < text.length; at++) {
    const char = text[at]
    if (char === '\\') at++
    else if (char === '$' || char === '`') return -1
    else if (char === '"') return at + 1
  }
  return -1
}

/**
 * The command the policy judges for Codex's `command`: its login-shell wrapper as `<shell> -c <script>`, so the
 * script is read by the shell grammar's own `-c` rules (shell.ts: one unglobbed script word, a refusal when ZDOTDIR,
 * BASH_ENV or ENV is set). `-l` makes the shell read the owner's login profile first; the agent cannot write it (it is
 * outside every root), so `-lc` is judged as `-c`. The script must be exactly one quoted word that closes at the end
 * of the command — single-quoted, or double-quoted with every `$` and backquote escaped. Anything else stays as it is,
 * and the policy does not approve it: another shell or folder, other options, an unquoted script, a script of several
 * quoted parts (`'a'\''b'`), anything after the word (an operator, a redirection, a comment), an unclosed quote.
 */
export function codexScript(command: string): string {
  const match = CODEX_SHELL.exec(command)
  if (match === null) return command
  const script = command.slice(match[0].length)
  if (quotedWordEnd(script) !== script.length) return command
  return `${match[1]} -c ${script}`
}

/**
 * The variables worfy pins in each command's shell of an unattended Codex at Shadow or On: the home folder and the
 * run's (TMPDIR and its git environment), with the values the app-server got (codexPinConfig). A pin is
 * `shell_environment_policy.set`, which Codex 0.166.0 applies after `inherit` and `exclude` but before `include_only`
 * (populate_env in https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/protocol/src/shell_environment.rs):
 * an include_only of the owner's (`~/.codex/config.toml`) without a pinned name drops it from the command's shell. So
 * no variable has a known value when a request is judged (ApprovalWhere.known is empty: worfy-auto-approve ticket 14):
 * a command that refers to one, TMPDIR and HOME included, is not approved, mktemp -d outside macOS is not judged, and
 * git is judged as without the run's git environment. `~` stays the home folder: bash and zsh take it from the user
 * database when HOME is dropped.
 */
export function codexPinned(env: Readonly<Record<string, string | undefined>>, run: Readonly<Record<string, string>>): Record<string, string> {
  const home = Object.fromEntries((['HOME', 'USERPROFILE'] as const).flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]]])))
  return { ...home, ...run }
}

/** The `config` keys of thread/start and thread/resume that set each pinned variable in every command's shell. */
export function codexPinConfig(pinned: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(pinned).map(([name, value]) => [`shell_environment_policy.set.${name}`, value]))
}

/** An approval in the terms of the approval policy (policyRequestOf). */
export interface CodexPolicyRequest {
  request: ApprovalRequest
  /** The folder the command runs in, as Codex names it; for a file change, null (the Session's folder is used). */
  cwd: string | null
  /** The folder the request asks writes under for the rest of the Session (FileChangeRequestApprovalParams.grantRoot). */
  grantRoot: string | null
}

/**
 * What the approval policy judges of an approval (worfy-auto-approve ticket 05), from its permission request `ask`:
 * - a command: `commandExecution` with its command (its login-shell wrapper as `-c`: codexScript) and folder. Input to a command that runs (`kind` writeStdin) and a
 *   request for network access (`networkApprovalContext`) are no command the policy can read: they go under their own
 *   tool names, which the policy parks as unknown;
 * - a file change: `fileChange` with a path for each change, each `move_path` (an update that renames writes there
 *   too) and the grantRoot, so every place the change may write is judged.
 */
export function policyRequestOf(request: CodexApprovalRequest, ask: Omit<PermissionAsk, 'signal'>): CodexPolicyRequest {
  const input = ask.input as Record<string, unknown>
  if (request.method === 'item/commandExecution/requestApproval') {
    const { kind, networkApprovalContext } = request.params as { kind?: unknown; networkApprovalContext?: unknown }
    const tool = kind !== undefined && kind !== 'command' ? 'writeStdin' : networkApprovalContext !== undefined && networkApprovalContext !== null ? 'networkAccess' : 'commandExecution'
    const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : null
    const command = input['command']
    return { request: { tool, input: { command: typeof command === 'string' ? codexScript(command) : command, cwd } }, cwd, grantRoot: null }
  }
  const grantRoot = text(request.params.grantRoot)
  const changes = Array.isArray(input['changes']) ? (input['changes'] as unknown[]) : []
  const paths = changes.flatMap((change) => {
    const { path, kind } = (typeof change === 'object' && change !== null ? change : {}) as { path?: unknown; kind?: { move_path?: unknown } }
    return [{ path }, ...(typeof kind?.move_path === 'string' ? [{ path: kind.move_path }] : [])]
  })
  return { request: { tool: 'fileChange', input: { changes: [...paths, ...(grantRoot === null ? [] : [{ path: grantRoot }])] } }, cwd: null, grantRoot }
}

/**
 * The decision on a request with a grantRoot: never allow. Codex would take the root for the rest of the Session (its
 * schema says it is unclear whether it does today), and the policy answers one request at a time; so an allowed one is
 * parked for the owner (rule `grant-root`), and a refused one stays refused.
 */
export function withGrantRoot(decision: Decision, grantRoot: string | null): Decision {
  return grantRoot !== null && decision.outcome === 'allow' ? { outcome: 'park', rule: 'grant-root', hint: null, targets: decision.targets } : decision
}

/**
 * What the card of a parked approval offers and says besides the rule and the paths (worfy-auto-approve ticket 05).
 * A file change with a grantRoot is offered no Accept: Codex's answer is the decision alone, and an accept would let it
 * write under the root until the Session ends, which a parked card never grants. The card also says Codex's reason;
 * the host of a request for network access it takes from the request's input (`network`, approvalAsk).
 */
export function parkedCard(ask: Omit<PermissionAsk, 'signal'>, grantRoot: string | null): { options: PermissionOption[]; note: string | null } {
  const options = grantRoot === null ? [...ask.options] : ask.options.filter((option) => option.kind === 'deny')
  const lines = [
    ...(grantRoot === null ? [] : [`Accept is not offered: it would let Codex write under ${grantRoot} until the Session ends. The agent can ask again for each file.`]),
    // The parked card keeps the line breaks of its lines: the question about an MCP tool is one of them.
    ...(ask.description === null ? [] : [`Codex says: ${isMcpCallTitle(ask.title) ? ask.description.replace(/\s*[\r\n]\s*/gu, ' ') : ask.description}`]),
  ]
  return { options, note: lines.length === 0 ? null : lines.join('\n') }
}

/** The decision for the option picked: null (the request was cancelled) is `cancel`; an id Codex does not offer, `decline`. */
export function decisionOf(picked: PermissionPick): CodexDecision {
  if (picked === null) return 'cancel'
  // Codex takes no words with a decision; the turn goes on, and the person has the notice of the gate.
  if (picked === NOT_STARTED) return 'decline'
  return (CODEX_DECISIONS as readonly string[]).includes(picked) ? (picked as CodexDecision) : 'decline'
}

/** An elicitation: Codex's own approval of an MCP tool call, or an MCP server that asks the person for input. */
export type McpElicitation = Extract<ServerRequest, { method: 'mcpServer/elicitation/request' }>

/** A call of an MCP tool that runs, as its item names it. */
export type McpCall = Extract<ThreadItem, { type: 'mcpToolCall' }>

/** What an MCP server that asked for input gets. */
export const MCP_INPUT_DECLINED: McpServerElicitationRequestResponse = { action: 'decline', content: null, _meta: null }

/** The line of the Session about it. */
export const mcpInputNotice = (server: string): string => `The MCP server ${visible(server)} asked for input, which worfy does not show here: the request was declined.`

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

/** Whether the form of an elicitation has no field to fill in. */
const asksNothing = (schema: { properties?: unknown }): boolean => typeof schema.properties === 'object' && schema.properties !== null && Object.keys(schema.properties).length === 0

/**
 * Whether an elicitation is Codex's approval of one call of an MCP tool (codex-rs, mcp_approval_meta.rs of 0.166.0): its
 * form has no fields. Codex passes on a form of an MCP server with the server's own `_meta`, so the mark alone does not
 * tell: one with fields asks the person for input.
 */
export const isMcpToolApproval = (request: McpElicitation): boolean =>
  request.params.mode === 'form' && record(request.params._meta)['codex_approval_kind'] === 'mcp_tool_call' && asksNothing(record(request.params.requestedSchema))

/** What "Accept for this Session" of an MCP tool call is called: it covers more than the call the card shows (worfy-polish ticket 253). */
const MCP_SESSION_LABEL = 'Accept this tool for this Session'

/** The question Codex words itself, which names the tool; one of a connector may have other words (mcp_tool_call.rs of 0.166.0). */
const MCP_QUESTION = / to run tool "(.+)"\?$/su

/**
 * The permission request of an MCP tool call, without its signal; the tool is named `mcp__<server>__<tool>`, as its call
 * in the transcript (items.ts, toolUse). `running`: the MCP calls that run now in the thread that asks. The request names
 * the server and the arguments; the tool only in its question, and the call not at all: the call is the one running call
 * it fits, none when two fit alike. One whose tool nothing names is `mcpToolCall`, with the server beside the arguments in
 * its input, which words it (codexRequestWords of src/shared/agent/codex-request.ts).
 *
 * "Accept for this Session" is offered when Codex offers it (`persist`) and worfy can name the tool. Codex keeps that
 * answer itself, for the tool with any arguments, until its process ends, so its label names the tool; the gate remembers nothing (`remember` null),
 * so after a Restart, when the server's name may lead elsewhere, Codex asks again. `always` is never offered: it writes
 * to the person's config. Nor is "Decline and stop the turn": Codex skips the call alone on either refusal.
 */
export function mcpToolAsk(request: McpElicitation, running: readonly McpCall[]): Omit<PermissionAsk, 'signal'> {
  const { serverName: server, message } = request.params
  const meta = record(request.params._meta)
  const params = meta['tool_params']
  const named = MCP_QUESTION.exec(message)?.[1]
  const calls = running.filter((call) => call.server === server && (named === undefined || call.tool === named) && (params === undefined || isDeepStrictEqual(call.arguments, params)))
  const call = calls.length === 1 ? calls[0] : undefined
  const tool = named ?? call?.tool
  const name = tool === undefined ? 'mcpToolCall' : `mcp__${server}__${tool}`
  const args = params ?? call?.arguments ?? {}
  const session = tool !== undefined && [meta['persist']].flat().includes('session')
  return {
    subject: tool === undefined ? `a tool of the MCP server ${server}` : name,
    remember: null,
    toolName: name,
    toolUseId: call?.id ?? null,
    input: tool === undefined ? { server, arguments: args } : args,
    // As Codex gave them, like the reason of a command: the card spells out their hidden characters.
    title: mcpCallTitle(server, tool),
    description: named === undefined ? text(message) : null,
    blockedPath: null,
    suggestions: [],
    options: CODEX_APPROVAL_OPTIONS.filter((option) => option.id !== 'cancel' && (session || option.kind !== 'allow_always')).map((option) => ({ ...option, ...(option.kind === 'allow_always' ? { label: MCP_SESSION_LABEL } : {}) })),
  }
}

/** The answer to the approval of an MCP tool call: the form Codex reads (parse_mcp_tool_approval_elicitation_response of 0.166.0). */
export function mcpToolResponse(decision: CodexDecision): McpServerElicitationRequestResponse {
  if (decision === 'decline' || decision === 'cancel') return { action: decision, content: null, _meta: null }
  return { action: 'accept', content: {}, _meta: decision === 'acceptForSession' ? { persist: 'session' } : null }
}

/**
 * What the approval policy judges of an MCP tool call: the tool by its name, as on Claude Code. The policy knows no MCP
 * tool, so it parks the call for the owner.
 */
export const mcpPolicyRequest = (ask: Omit<PermissionAsk, 'signal'>): CodexPolicyRequest => ({ request: { tool: ask.toolName, input: ask.input }, cwd: null, grantRoot: null })

/**
 * The decision on a call of an Integration's tool in a scheduled run: refused at once, never parked. A run on Codex does
 * not wait for the owner with what it writes outside (worfy-polish ticket 373), and Codex asks only about the calls the
 * service does not mark as reading.
 */
export const SCHEDULED_INTEGRATION_REFUSED: Decision = { outcome: 'deny', rule: 'scheduled-write', hint: null, targets: [] }
