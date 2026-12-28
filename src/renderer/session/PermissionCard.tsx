import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AgentEvent, PermissionOptionKind } from '../../shared/agent/events'
import { isMcpCallTitle, isStdin, networkOf, networkWords, STDIN_WORDS } from '../../shared/agent/codex-request'
import type { CanvasToolName } from '../../shared/canvas/tools'
import { answerProblem } from '../../shared/ipc/linked'
import { visible, visibleLines } from '../../shared/visible'
import { invoke } from '../ipc'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'
import { Button } from '../theme/Button'
import { useSessionLog } from './store'

// A permission request in the transcript (ticket 21, BRIEF.md Screen 2): what is asked about, its
// input — a Bash command monospaced and whole — and a button per option the Vendor offers, in its
// order (worfy-multi-vendor ticket 14; Claude: Allow / Always allow / Deny; Codex: Accept, Accept for
// this Session, Decline, Decline and stop the turn). The input is read by the tool it is of: a shell tool of
// Claude Code and Codex's `commandExecution` show the command whole, the folder of the latter under it; Codex's
// `fileChange` shows the files, one per line, a file the change moves as `<from> → <to>` (worfy-polish ticket 266); any
// other tool, one of an MCP server with the same field names too, shows its whole input as JSON. Under the input stands
// what else the person allows with it (accessNotes): a shell call that asks to run outside the sandbox or in the
// background, the domains it asks the sandbox to open (worfy-polish ticket 282), that a Codex request is for input to a
// command that runs already (ticket 295), the host and protocol of one for network access, the files a change deletes
// (ticket 284), each field worfy does not know; then why the Vendor asks, when it says (ticket 507). Whatever names what is allowed shows its hidden characters as \uXXXX (src/shared/visible.ts), so no name draws a line or an order of its own.
// The answer — the option's id — goes to main with `agent.permission`; once the request is resolved (answered here, or
// refused by Interrupt or by closing the Session) the card says how; its buttons, and why a click failed, are gone. An option of kind
// `allow_always` covers what its label names (Claude: this command, file, host or tool; Codex: the subject) until the end
// of this Session only (src/main/agent/permissions.ts) — except on a Product Session's write outside its folder
// (`productWrite`, worfy-polish ticket 82), where it is «Always allow in <folder>»: the folder goes to
// the Project's list in Project settings, and the card says so.
//
// An agent's proposed change of a Profile field (profile_propose, worfy-profile-proposal ticket 05) is the same
// request with its own face: «Profile change proposed», the rows Field, Now, Proposed and Reason, Accept and
// Decline, then «Accepted» or «Declined». Now is what main read from the Profile, not the agent's word; Now and
// Proposed show as JSON, so "" and null differ, with control, format (bidi) and line-separator characters spelled
// out as \uXXXX, so the owner sees what Accept writes. The reason is the agent's: plain text, folded with «Show all».
// Only the exact shape main's asker puts (src/main/agent/profile-change.ts) gets this face; any other input of
// that tool is drawn as any request, as JSON, so a forged shape hides nothing. What the write gave shows in the
// tool call's own row, which stands above the card (fold.ts groups the call when it starts), not here.

export type PermissionRequestEvent = Extract<AgentEvent, { type: 'permission_request' }>
/** The id of the option picked, or `cancelled`. */
type Resolution = Extract<AgentEvent, { type: 'permission_resolved' }>['decision']

export interface PermissionCardProps {
  request: PermissionRequestEvent
  /** The live Session the request belongs to. */
  sessionId: string | null
}

/** What the card says once an option of each kind was picked. */
const RESOLVED: Record<PermissionOptionKind, string> = {
  allow: 'Allowed',
  allow_always: 'Always allowed in this Session',
  deny: 'Denied',
}

/** What a proposal's card says once Accept or Decline was picked. */
const PROPOSAL_RESOLVED: Record<PermissionOptionKind, string> = {
  allow: 'Accepted',
  allow_always: 'Accepted',
  deny: 'Declined',
}

/** The tool and the subject of a proposal's request: PROFILE_CHANGE_TOOL and PROFILE_CHANGE_SUBJECT of src/main/agent/profile-change.ts. */
const PROFILE_PROPOSE: CanvasToolName = 'profile_propose'
const PROFILE_CHANGE_SUBJECT = 'worfy:profile-change'

/** A proposed change of one Profile field, as the card shows it. */
interface ProfileProposal {
  field: string
  current: unknown
  proposed: string | null
  reason: string
}

/** The Button variant of each kind (Deny the quiet danger beside Allow), and its test id. */
const BUTTON: Record<PermissionOptionKind, { variant: 'primary' | 'secondary' | 'danger'; testId: string }> = {
  allow: { variant: 'primary', testId: 'permission-allow' },
  allow_always: { variant: 'secondary', testId: 'permission-always-allow' },
  deny: { variant: 'danger', testId: 'permission-deny' },
}

/**
 * What the card says of a resolution: by the kind of the option picked, its label for an option it does
 * not know; the folder of a Product Session's write outside its folder for its `allow_always`.
 */
function resolutionText(request: PermissionRequestEvent, resolution: Resolution): string {
  if (resolution === 'cancelled') return 'Cancelled'
  const option = request.options.find((each) => each.id === resolution)
  if (option === undefined) return resolution
  if (proposalOf(request) !== null) return PROPOSAL_RESOLVED[option.kind]
  return option.kind === 'allow_always' && request.productWrite !== undefined ? `Always allowed in ${visible(request.productWrite.folder)}` : RESOLVED[option.kind]
}

/**
 * The tooltip of an `allow_always` button: until the Session ends, or for good in a Product Session's folder. What
 * it remembers is the button's own label (Claude: this command, this file, this host or this tool, worfy-polish
 * ticket 253), not the subject: the subject of a Claude request is the whole tool.
 */
function alwaysTooltip(request: PermissionRequestEvent): string {
  return request.productWrite === undefined
    ? 'Until this Session ends'
    : `Product Session may write in ${visible(request.productWrite.folder)} from now on; remove the folder in Project settings`
}

const fields = (input: unknown): Record<string, unknown> | null => (typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : null)

/** Claude Code's tools that run a shell command: SHELL_TOOLS of src/main/agent/tool-targets.ts. */
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell', 'Monitor'])

/**
 * The command a request would run, and the folder it runs in: a shell tool's command (no folder), or Codex's, whose
 * input names its folder (`cwd`, a string or null); null for any other request. By the tool, not by the shape alone: a
 * tool of an MCP server may take the same fields and others beside them, and its whole input is shown.
 */
function commandOf(toolName: string, input: unknown): { command: string; cwd: string | null } | null {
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
function proposalOf(request: PermissionRequestEvent): ProfileProposal | null {
  if (request.toolName !== PROFILE_PROPOSE || request.subject !== PROFILE_CHANGE_SUBJECT) return null
  const record = fields(request.input)
  if (record === null || Object.keys(record).sort().join() !== PROPOSAL_KEYS.join()) return null
  const { field, current, proposed, reason } = record
  if (typeof field !== 'string' || typeof reason !== 'string' || (proposed !== null && typeof proposed !== 'string')) return null
  return { field, current, proposed, reason }
}

/** A Profile value as the card shows it: JSON, so "" and null differ, with every hidden character spelled out. */
const jsonValue = (value: unknown): string => visible(JSON.stringify(value) ?? String(value))

// The styles of a proposal's rows and of its folded reason, inline: session.css has no rule for them.
const PROPOSAL_ROWS: CSSProperties = { display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '2px var(--space-2)', margin: 0, fontSize: 'var(--text-12)' }
const PROPOSAL_TERM: CSSProperties = { color: 'var(--text-secondary)' }
const PROPOSAL_VALUE: CSSProperties = { margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }
const PROPOSAL_ROW: CSSProperties = { display: 'contents' }
const REASON_FOLDED: CSSProperties = { display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }

/** The agent's reason: plain text, folded to four lines with «Show all» when they hide something. */
function ProposalReason({ reason }: { reason: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [clamped, setClamped] = useState(false)
  // Measured again whenever its size changes: a card drawn in a hidden view has no height until it shows.
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null || open) return
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [reason, open])
  return (
    <>
      <div ref={ref} style={open ? undefined : REASON_FOLDED}>
        {reason}
      </div>
      {clamped || open ? (
        <button type="button" className="w-link" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      ) : null}
    </>
  )
}

/** A proposal's rows: the field, its value now and the one proposed, each a definition named by its term. */
function ProposalRows({ proposal }: { proposal: ProfileProposal }) {
  const id = useId()
  const rows: { term: string; value: ReactNode; mono: boolean }[] = [
    { term: 'Field', value: visible(proposal.field), mono: true },
    { term: 'Now', value: jsonValue(proposal.current), mono: true },
    { term: 'Proposed', value: jsonValue(proposal.proposed), mono: true },
    { term: 'Reason', value: <ProposalReason reason={proposal.reason} />, mono: false },
  ]
  return (
    <dl style={PROPOSAL_ROWS} data-testid="permission-proposal">
      {rows.map((row) => (
        <div key={row.term} style={PROPOSAL_ROW}>
          <dt id={`${id}-${row.term}`} style={PROPOSAL_TERM}>
            {row.term}
          </dt>
          <dd aria-labelledby={`${id}-${row.term}`} className={row.mono ? 'w-mono' : undefined} style={PROPOSAL_VALUE}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The files a Codex file change would change, in its order, each with the place the change moves it to (`kind.move_path`):
 * an input whose `changes` each name a `path`; null for any other request. A path is one line, whatever characters it holds.
 */
function filesOf(toolName: string, input: unknown): string[] | null {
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
function permissionInputText(toolName: string, input: unknown): string {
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

interface AccessNote {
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
function accessNotes(toolName: string, input: unknown): AccessNote[] {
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
function reasonLine(reason: string): { text: string; tooltip: string | undefined } {
  const line = reason.replace(/[ \t\r\n]+/gu, ' ').trim()
  const { text, cut } = shownTo(line, REASON_MAX)
  return { text, tooltip: cut ? shownTo(line, REASON_TOOLTIP_MAX).text : undefined }
}

/** How a request was resolved, from the Session's events; null while it is open. */
function useResolution(sessionId: string | null, requestId: string): Resolution | null {
  const { events } = useSessionLog(sessionId)
  return useMemo(() => {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type === 'permission_resolved' && event.requestId === requestId) return event.decision
    }
    return null
  }, [events, requestId])
}

export function PermissionCard({ request, sessionId }: PermissionCardProps) {
  const resolution = useResolution(sessionId, request.requestId)
  // On a read-only screen (worfy-link ticket 25) the request shows; answering it is inactive.
  const readOnly = useReadOnly()
  const answer = sessionId === null ? null : (decision: string) => invoke('agent.permission', { sessionId, requestId: request.requestId, decision })
  return (
    <div className="w-tr__row" data-testid="permission-card" data-request-id={request.requestId} data-resolution={resolution ?? 'open'}>
      <div className="w-tr__who w-mono w-tr__who--assistant">ask</div>
      <div className="w-tr__body">
        <PermissionBox request={request} resolution={resolution} readOnly={readOnly} channel="agent.permission" answer={answer} />
      </div>
    </div>
  )
}

export interface PermissionBoxProps {
  request: PermissionRequestEvent
  /** How it was resolved; null while it is open. */
  resolution: Resolution | null
  readOnly: ReturnType<typeof useReadOnly>
  /** The channel `answer` goes by: a person reads a refusal without its name. */
  channel: 'agent.permission' | 'assistant.answer'
  /** Sends the answer, the id of an option, to main; null: there is nobody to send it to. */
  answer: ((optionId: string) => Promise<{ ok: true; value: { answered: boolean } } | { ok: false; error: string }>) | null
}

/** The request itself, in a transcript (PermissionCard) and in the chat of the Assistant (src/renderer/assistant/ChatQuestion.tsx). */
export function PermissionBox({ request, resolution, readOnly, channel, answer: send }: PermissionBoxProps) {
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const description = request.description ?? request.title
  const command = commandOf(request.toolName, request.input)
  const proposal = proposalOf(request)
  const reason = request.reason === undefined ? null : reasonLine(request.reason)

  const answer = async (optionId: string): Promise<void> => {
    if (send === null) return
    setSending(true)
    setProblem(null)
    const result = await send(optionId)
    setSending(false)
    if (!result.ok) setProblem(answerProblem(channel, result.error))
    else if (!result.value.answered) setProblem('This request is no longer open')
  }

  const open = resolution === null && send !== null
  return (
    <div className="w-permission" data-open={open}>
      {proposal !== null ? (
        <>
          <div className="w-permission__head">
            <span className="w-permission__title">Profile change proposed</span>
          </div>
          <ProposalRows proposal={proposal} />
        </>
      ) : (
        <>
          <div className="w-permission__head">
            <span className="w-permission__title">Permission request</span>
            <span className="w-permission__tool w-mono" data-testid="permission-tool">
              {command === null ? visible(request.subject) : visibleLines(request.subject)}
            </span>
          </div>
          {description !== null ? <div className="w-permission__description">{isMcpCallTitle(request.title) ? visible(description) : visibleLines(description)}</div> : null}
          <pre className={`w-permission__input w-mono${command !== null ? ' w-permission__input--command' : ''}`} data-testid="permission-input">
            {permissionInputText(request.toolName, request.input)}
          </pre>
        </>
      )}
      {command?.cwd != null ? (
        <div className="w-permission__note w-mono" data-testid="permission-cwd" title="The folder the command runs in">
          in {visible(command.cwd)}
        </div>
      ) : null}
      {accessNotes(request.toolName, request.input).map((note) => (
        <div key={note.text} className="w-permission__note w-mono" data-testid={note.testId}>
          {note.text}
        </div>
      ))}
      {reason !== null ? (
        <div className="w-permission__note w-mono" data-testid="permission-reason" title={reason.tooltip}>
          Why it asks: {reason.text}
        </div>
      ) : null}
      {request.blockedPath !== null ? (
        <div className="w-permission__note w-mono" data-testid="permission-blocked-path">
          {visible(request.blockedPath)}
        </div>
      ) : null}
      {open ? (
        <div className="w-permission__actions">
          {request.options.map((option) => (
            <Button
              key={option.id}
              variant={BUTTON[option.kind].variant}
              quiet={BUTTON[option.kind].variant === 'danger'}
              className={option.kind === 'allow_always' && request.productWrite !== undefined ? 'w-permission__button--folder' : undefined}
              data-testid={BUTTON[option.kind].testId}
              data-option-id={option.id}
              disabled={sending}
              {...writeAction(readOnly, () => void answer(option.id), option.kind === 'allow_always' ? alwaysTooltip(request) : undefined)}
            >
              {visible(option.label)}
            </Button>
          ))}
        </div>
      ) : (
        <div className="w-permission__resolved w-mono" data-testid="permission-resolution">
          {resolution === null ? 'Not answered' : resolutionText(request, resolution)}
        </div>
      )}
      {open && problem !== null ? (
        <div className="w-permission__problem" role="alert">
          {problem}
        </div>
      ) : null}
    </div>
  )
}
