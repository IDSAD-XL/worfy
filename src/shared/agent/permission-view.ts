// What a permission request shows of its input, in words: the command whole, the files, and what else a person allows with it.
// The card of the window (src/renderer/session/PermissionCard.tsx) and the page of the phone (mobile/src/screens/needs/cards)
// both take it from here (worfy-mobile ticket 06), so nobody allows on one of them what the other would have shown.
// What each part is there for stands in PermissionCard.tsx. Pure: no React, no DOM, no Node.
import type { CanvasToolName } from '../canvas/tools'
import { visible, visibleLines } from '../visible'
import { isStdin, networkOf, networkWords, STDIN_WORDS } from './codex-request'
import type { OpenRequestEvent } from './events'

type PermissionRequest = Extract<OpenRequestEvent, { type: 'permission_request' }>

/** The tool and the subject of a proposal's request: PROFILE_CHANGE_TOOL and PROFILE_CHANGE_SUBJECT of src/main/agent/profile-change.ts. */
const PROFILE_PROPOSE: CanvasToolName = 'profile_propose'
const PROFILE_CHANGE_SUBJECT = 'worfy:profile-change'

/** A proposed change of one Profile field, as the card shows it. */
export interface ProfileProposal {
  field: string
  current: unknown
  proposed: string | null
  reason: string
}

const fields = (input: unknown): Record<string, unknown> | null => (typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : null)

/** Claude Code's tools that run a shell command: SHELL_TOOLS of src/main/agent/tool-targets.ts. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell', 'Monitor'])

/**
 * The command a request would run, and the folder it runs in: a shell tool's command (no folder), or Codex's, whose
 * input names its folder (`cwd`, a string or null); null for any other request. By the tool, not by the shape alone: a
 * tool of an MCP server may take the same fields and others beside them, and its whole input is shown.
 */
export function commandOf(toolName: string, input: unknown): { command: string; cwd: string | null } | null {
  const record = fields(input)
  if (record === null || typeof record.command !== 'string') return null
  if (SHELL_TOOLS.has(toolName)) return { command: record.command, cwd: null }
  if (toolName !== 'commandExecution' || !('cwd' in record) || (record.cwd !== null && typeof record.cwd !== 'string')) return null
  return { command: record.command, cwd: typeof record.cwd === 'string' && record.cwd !== '' ? record.cwd : null }
}

const PROPOSAL_KEYS = ['current', 'field', 'proposed', 'reason']

/**
 * The proposal a request carries: profile_propose's request whose input has exactly the four keys, each of its
 * type; null for any other request, which the card draws as JSON.
 */
export function proposalOf(request: PermissionRequest): ProfileProposal | null {
  if (request.toolName !== PROFILE_PROPOSE || request.subject !== PROFILE_CHANGE_SUBJECT) return null
  const record = fields(request.input)
  if (record === null || Object.keys(record).sort().join() !== PROPOSAL_KEYS.join()) return null
  const { field, current, proposed, reason } = record
  if (typeof field !== 'string' || typeof reason !== 'string' || (proposed !== null && typeof proposed !== 'string')) return null
  return { field, current, proposed, reason }
}

/** A Profile value as the card shows it: JSON, so "" and null differ, with every hidden character spelled out. */
export const jsonValue = (value: unknown): string => visible(JSON.stringify(value) ?? String(value))

/**
 * The files a Codex file change would change, in its order, each with the place the change moves it to (`kind.move_path`):
 * an input whose `changes` each name a `path`; null for any other request. A path is one line, whatever characters it holds.
 */
export function filesOf(toolName: string, input: unknown): string[] | null {
  if (toolName !== 'fileChange') return null
  const changes = fields(input)?.changes
  if (!Array.isArray(changes) || changes.length === 0) return null
  const files = changes.map((change) => {
    const path = fields(change)?.path
    const movePath = fields(fields(change)?.kind)?.move_path
    if (typeof path !== 'string') return null
    return typeof movePath === 'string' ? `${visible(path)} → ${visible(movePath)}` : visible(path)
  })
  return files.every((file) => file !== null) ? files : null
}

/** What a request's input shows: the command whole, the files one per line, else the input as JSON. */
export function permissionInputText(toolName: string, input: unknown): string {
  const command = commandOf(toolName, input)
  if (command !== null) return visibleLines(command.command)
  const files = filesOf(toolName, input)
  if (files !== null) return files.join('\n')
  return visibleLines(JSON.stringify(input, null, 2) ?? String(input))
}

/** The domains a shell call asks the sandbox to open: each entry of its `allowed_domains`; one of a form worfy does not know, as JSON. */
function domainsOf(value: unknown): string[] {
  if (value === undefined || value === null) return []
  return (Array.isArray(value) ? value : [value]).map((domain) => (typeof domain === 'string' ? visible(domain) : jsonValue(domain)))
}

/**
 * The fields of a command's input the card shows by themselves, or leaves out because they widen nothing: the agent's
 * description of the call and its time limit. Any other field gets a line of its own (accessNotes).
 */
const SHELL_FIELDS: ReadonlySet<string> = new Set(['command', 'description', 'timeout', 'timeout_ms', 'dangerouslyDisableSandbox', 'allowed_domains', 'run_in_background'])

export interface AccessNote {
  testId: string
  text: string
}

/** The fields of `record` not in `known`, a line each: what worfy does not know may widen what is allowed. */
const unknownFields = (record: Record<string, unknown>, known: ReadonlySet<string>): AccessNote[] =>
  Object.entries(record).flatMap(([name, value]) => (known.has(name) || value === undefined ? [] : [{ testId: 'permission-field', text: `${visible(name)}: ${jsonValue(value)}` }]))

/**
 * What a request asks for besides what its input shows, a line each:
 * - a shell call of Claude Code: to run outside the sandbox and in the background (any value but false: a form worfy does
 *   not know is not hidden), and the domains it asks the sandbox to open;
 * - a Codex command (approvalAsk of src/main/vendors/codex/approvals.ts): that it is input to a command that runs
 *   already, also when Codex gives a reason and the title, which says it too, is not shown; its network access;
 * - a Codex file change: the files it deletes, which the list of files shows by their path only;
 * - of a command shown as one, each field worfy does not know. An input shown as JSON has them all.
 */
export function accessNotes(toolName: string, input: unknown): AccessNote[] {
  const record = fields(input)
  if (record === null) return []
  const asCommand = commandOf(toolName, input) !== null
  if (toolName === 'commandExecution') {
    const stdin = isStdin(toolName, input)
    const network = networkOf(toolName, input)
    const known = new Set(['command', 'cwd', ...(stdin ? ['stdin'] : []), ...(network === null ? [] : ['network'])])
    return [...(stdin ? [{ testId: 'permission-stdin', text: STDIN_WORDS }] : []), ...(network === null ? [] : [{ testId: 'permission-network', text: networkWords(network) }]), ...(asCommand ? unknownFields(record, known) : [])]
  }
  if (toolName === 'fileChange') {
    const deleted = (filesOf(toolName, input) ?? []).filter((_file, index) => fields(fields((record.changes as unknown[])[index])?.kind)?.type === 'delete')
    return deleted.length === 0 ? [] : [{ testId: 'permission-deletes', text: `Deletes: ${deleted.join(', ')}` }]
  }
  if (!SHELL_TOOLS.has(toolName)) return []
  const domains = domainsOf(record.allowed_domains)
  return [
    ...((record.dangerouslyDisableSandbox ?? false) === false ? [] : [{ testId: 'permission-unsandboxed', text: 'Asks to run outside the sandbox' }]),
    ...(domains.length === 0 ? [] : [{ testId: 'permission-domains', text: `Asks the sandbox to open: ${domains.join(', ')}` }]),
    ...((record.run_in_background ?? false) === false ? [] : [{ testId: 'permission-background', text: 'Runs in the background' }]),
    ...(asCommand ? unknownFields(record, SHELL_FIELDS) : []),
  ]
}

/** Longest reason the card shows, and the tooltip of one that is longer. */
const REASON_MAX = 300
const REASON_TOOLTIP_MAX = 2000

/** `line` as shown (visible()), cut to `max` shown characters with an ellipsis, never inside a `\uXXXX`. */
function shownTo(line: string, max: number): { text: string; cut: boolean } {
  let text = ''
  let length = 0
  for (const character of line) {
    const shown = visible(character)
    length += shown === character ? 1 : shown.length
    if (length > max) return { text: `${text}…`, cut: true }
    text += shown
  }
  return { text, cut: false }
}

/** Why the Vendor asks, on one line: `text` as the card shows it, `tooltip` for one that was cut there. */
export function reasonLine(reason: string): { text: string; tooltip: string | undefined } {
  const line = reason.replace(/[ \t\r\n]+/gu, ' ').trim()
  const { text, cut } = shownTo(line, REASON_MAX)
  return { text, tooltip: cut ? shownTo(line, REASON_TOOLTIP_MAX).text : undefined }
}
