import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { AgentEvent, PermissionOptionKind } from '../../shared/agent/events'
import { isMcpCallTitle } from '../../shared/agent/codex-request'
import { accessNotes, commandOf, jsonValue, permissionInputText, type ProfileProposal, proposalOf, reasonLine } from '../../shared/agent/permission-view'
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
//
// What is read out of the input stands in src/shared/agent/permission-view.ts: the page of the phone shows the same.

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
