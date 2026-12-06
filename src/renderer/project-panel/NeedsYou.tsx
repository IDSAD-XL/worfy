// The section Needs you of the Project panel's tab Work (worfy-project-panel ticket 07; the spec's adviser decisions on
// the Asks; Q30, Q31, Q42, Q44, Q47): what waits for the owner in the Project now, as main's hub of Asks lists it
// (asks-store.ts), above In work. No Asks — no section. One Ask stands open, the others are one line each (Q30); a line
// opens its Ask in place of the one open.
//
// - Answer to a Session's question and Allow: the Session's own card (session/QuestionCard.tsx, PermissionCard.tsx) —
//   the question, its options and «Other», one question at a time; the command or action whole, Allow, Deny and the
//   other options — answering by the channels the card always used (`agent.answerQuestion`, `agent.permission`).
// - Answer to a Ticket of Waits for you: its `Blocked reason:`, a field and Open Ticket. The answer goes to the
//   Orchestrator as a message (`agent.send`, as from the conversation's field, so a Run journals it as `human-input`):
//   worfy's words, then the owner's unchanged (needs-you.ts, ticketAnswerMessage). Then the hub keeps «Sent»
//   (`asks.answerSent`), and after 24 hours without a change of the Ticket the Ask reads «Not recorded yet», Send again.
//   The window shows «Sent» at once, but only until the hub's next list, which says itself whether the answer is kept.
// - Review «N PRs need you» and Accept «N checks are ready» are one line each that opens its view.
// - An Ask of the Orchestrator itself is one line: its card is in the conversation beside the panel, and the line
//   scrolls the conversation to it. Its Ask without a request (its Session in `error`) opens the Orchestrator, which
//   main starts again if it is down.
// - The Resume Asks open in place with their own answers (ResumeAsk.tsx, worfy-project-panel ticket 08): Resume and
//   Discard of a Run a restart cut off, «Start again…» and Dismiss of a Run that failed, the message that continues a
//   Session in `error`, Continue of a Session a restart cut off, «Checked, include» of a Ticket left over unknown side
//   effects, Resume of a Schedule paused after three failed runs (in the Schedules view).
// - A Product Session that ended its turn and waits (Answer: its topic and the first lines of its last message) and a
//   Schedule that needs Accept (Review) are one line each that opens the Session or the Schedules view.
//
// An Ask goes by itself when it is answered anywhere: the hub's next list has it no more. The Assistant's Dismiss does
// not hide it (Q42): nothing here reads the Assistant. On a read-only screen of a Linked machine (worfy-link ticket 25)
// the Asks show and every answer is inactive, its tooltip saying why (projects/read-only.ts).
import { useEffect, useId, useMemo, useState } from 'react'
import { needYouCount, type Ask } from '../../shared/asks/asks'
import { useLayout } from '../canvas/useLayout'
import { invoke } from '../ipc'
import { writeAction } from '../projects/read-only'
import { useProjects, useReadOnly } from '../projects/useProjects'
import { PermissionCard } from '../session/PermissionCard'
import { QuestionCard } from '../session/QuestionCard'
import { ensureAgentEvents, loadOpenRequests, useSessionLog } from '../session/store'
import { useWorkflow } from '../workflow/useWorkflow'
import { useAsks } from './asks-store'
import { sessionNodeOf, useAutopilotEpic } from './in-work-sources'
import { isOrchestratorAsk, openAsk, opensInPlace, RESUME_KINDS, RUN_GOES_ON, ticketAnswerMessage } from './needs-you'
import { needsYouActions, type NeedsYouActions } from './needs-you-actions'
import { ResumeAsk } from './ResumeAsk'
import type { WorkSectionProps } from './work-sections'

/** Where a line that does not open in place leads. */
function lead(ask: Ask, actions: NeedsYouActions, orchestrator: ReadonlySet<string>): (() => void) | null {
  const { target } = ask
  if (target.kind === 'session') {
    const { sessionId, requestId } = target
    // The Orchestrator's own request: its card in the conversation. Its own Ask without a request (its Session in
    // `error`): the Orchestrator, which main starts again if it is down.
    if (isOrchestratorAsk(ask, orchestrator)) return requestId === undefined ? actions.openOrchestrator : () => actions.showOrchestratorCard(sessionId, requestId)
    return () => actions.openSession(sessionId)
  }
  if (target.kind === 'ticket') return () => actions.openTicket(target)
  if (target.kind === 'view') return target.view === 'pull-requests' ? actions.openPullRequests : target.view === 'acceptance' ? actions.openAcceptance : actions.openSchedules
  return null
}

/** The name of the work an Ask is of: the hub names a Session by its id, the window by its Node. */
function useNameOf(projectId: string, orchestrator: ReadonlySet<string>): (ask: Ask) => string {
  const nodes = useLayout(projectId).state?.layout.nodes
  return (ask) => {
    if (ask.target.kind !== 'session') return ask.title
    if (orchestrator.has(ask.target.sessionId)) return 'Orchestrator'
    const id = ask.target.sessionId
    const name = nodes?.find((node) => node.id === sessionNodeOf(nodes, id))?.data.name
    return typeof name === 'string' && name !== '' ? name : `Session ${id.slice(0, 8)}`
  }
}

/** A Session's open request as its card draws it; while this window has not seen it, main is asked for it once. */
function SessionRequest({ projectId, sessionId, requestId, text }: { projectId: string; sessionId: string; requestId: string; text: string }) {
  useEffect(ensureAgentEvents, [])
  const { events } = useSessionLog(sessionId)
  const request = useMemo(() => {
    for (const event of events) if ((event.type === 'question_request' || event.type === 'permission_request') && event.requestId === requestId) return event
    return null
  }, [events, requestId])
  const missing = request === null
  useEffect(() => {
    if (missing) void loadOpenRequests(sessionId)
  }, [missing, sessionId, requestId])
  if (request === null) return <p className="w-needs-you__text">{text}</p>
  return request.type === 'question_request' ? <QuestionCard request={request} sessionId={sessionId} projectId={projectId} /> : <PermissionCard request={request} sessionId={sessionId} />
}

export interface TicketAnswerProps {
  projectId: string
  ask: Ask
  /** The Orchestrator's live Session, the answer's addressee; null while none runs. */
  orchestrator: string | null
  actions: NeedsYouActions
  /** The revision of the hub's list the Ask came in: a «Sent» of this window holds only while it is the newest. */
  revision: number
}

/** The answer to a Ticket of Waits for you: its `Blocked reason:`, the field, «Sent» and «Not recorded yet». */
export function TicketAnswer({ projectId, ask, orchestrator, actions, revision }: TicketAnswerProps) {
  const target = ask.target.kind === 'ticket' ? ask.target : null
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const running = useAutopilotEpic(projectId) !== null
  const readOnly = useReadOnly()
  const [words, setWords] = useState('')
  const [again, setAgain] = useState(false)
  const [sending, setSending] = useState(false)
  // The revision of the list that stood when «Sent» was kept from here; null: none.
  const [sentIn, setSentIn] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const field = useId()
  if (target === null) return null
  // The Ticket as the workflow model reads it: the hub's text is cut to 300 characters, and is the title when no reason is given.
  const ticket = model?.tickets.find((each) => each.epic === target.epic && each.num === target.num)
  const blockedReason = ticket === undefined ? ask.text : (ticket.blockedReason ?? null)
  // Sent from here: «Sent» at once, but only until the hub's next list, which says itself whether the answer is kept: a
  // Ticket that waits for the owner again has the same Ask id, and must offer the field again.
  const sent = ask.sent?.state ?? (sentIn === revision ? 'sent' : null)

  const send = async (): Promise<void> => {
    if (sending || words.trim() === '') return
    if (orchestrator === null) {
      setProblem('The Orchestrator is not running: open it and send again')
      return
    }
    const shown = revision
    setSending(true)
    setProblem(null)
    const text = ticketAnswerMessage({ epic: target.epic, num: target.num, title: ticket?.title ?? ask.title, blockedReason }, words, running)
    const result = await invoke('agent.send', { sessionId: orchestrator, text, attachments: [] })
    if (!result.ok) {
      setSending(false)
      setProblem(`The answer did not go: ${result.error}`)
      return
    }
    const marked = await invoke('asks.answerSent', { projectId, epic: target.epic, num: target.num })
    setSending(false)
    setWords('')
    setAgain(false)
    if (marked.ok) setSentIn(shown)
    else setProblem(`The answer went to the Orchestrator, but «Sent» was not kept: ${marked.error}`)
  }

  return (
    <div className="w-needs-you__answer" data-testid="ticket-answer">
      <p className="w-needs-you__reason">
        <span className="w-needs-you__label w-mono">Blocked reason:</span> {blockedReason ?? 'none given'}
      </p>
      {sent !== null && !again ? (
        <div className="w-needs-you__sent" data-testid="ticket-answer-sent" data-state={sent}>
          {sent === 'sent' ? (
            <span>Sent. The Orchestrator records it in the Ticket.</span>
          ) : (
            <>
              <span>Not recorded yet: the Ticket did not change in 24 hours.</span>
              <button type="button" className="w-link w-needs-you__action" onClick={() => setAgain(true)}>
                Send again
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <label className="w-needs-you__label" htmlFor={field}>
            Your answer
          </label>
          <textarea
            id={field}
            className="w-needs-you__field"
            data-testid="ticket-answer-field"
            rows={3}
            value={words}
            readOnly={readOnly !== null}
            title={readOnly ?? undefined}
            disabled={sending}
            onChange={(event) => setWords(event.target.value)}
          />
          {running ? (
            <p className="w-needs-you__note" data-testid="ticket-answer-run">
              {RUN_GOES_ON}
            </p>
          ) : null}
          <div className="w-needs-you__actions">
            <button type="button" className="w-link w-needs-you__action w-needs-you__action--primary" data-testid="ticket-answer-send" disabled={readOnly === null && (sending || words.trim() === '')} {...writeAction(readOnly, () => void send())}>
              Send
            </button>
          </div>
        </>
      )}
      <div className="w-needs-you__actions">
        <button type="button" className="w-link w-needs-you__action" onClick={() => actions.openTicket(target)}>
          Open Ticket
        </button>
      </div>
      {problem !== null ? (
        <p className="w-needs-you__problem" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  )
}

/** The body of the Ask standing open. */
function AskBody({ projectId, ask, orchestrator, actions, go, revision }: { projectId: string; ask: Ask; orchestrator: string | null; actions: NeedsYouActions; go: (() => void) | null; revision: number }) {
  const { target } = ask
  if ((ask.kind === 'session-question' || ask.kind === 'permission') && target.kind === 'session' && target.requestId !== undefined) {
    return <SessionRequest projectId={projectId} sessionId={target.sessionId} requestId={target.requestId} text={ask.text} />
  }
  if (ask.kind === 'ticket') return <TicketAnswer projectId={projectId} ask={ask} orchestrator={orchestrator} actions={actions} revision={revision} />
  if (RESUME_KINDS.has(ask.kind)) return <ResumeAsk projectId={projectId} ask={ask} actions={actions} />
  return (
    <>
      <p className="w-needs-you__text">{ask.text}</p>
      {go !== null ? (
        <div className="w-needs-you__actions">
          <button type="button" className="w-link w-needs-you__action" onClick={go}>
            Open
          </button>
        </div>
      ) : null}
    </>
  )
}

export interface NeedsYouListProps {
  projectId: string
  asks: readonly Ask[]
  /** The revision of the hub's list. */
  revision: number
  /** The Orchestrator's live Session, which the answers to Tickets go to; null while none runs. */
  orchestrator: string | null
  /** Every id the Orchestrator goes by: its live one and the one Claude Code gave its files. */
  orchestratorIds: ReadonlySet<string>
  actions: NeedsYouActions
}

/** The section over a list of Asks; exported for tests, which pass their own actions. */
export function NeedsYouList({ projectId, asks, revision, orchestrator, orchestratorIds, actions }: NeedsYouListProps) {
  const [chosen, setChosen] = useState<string | null>(null)
  const nameOf = useNameOf(projectId, orchestratorIds)
  const id = useId()
  const open = openAsk(asks, orchestratorIds, chosen)
  const count = needYouCount(asks)
  return (
    <section className="w-needs-you" aria-labelledby={`${id}-heading`} data-testid="needs-you">
      <h2 id={`${id}-heading`} className="w-needs-you__heading">
        Needs you <span className="w-needs-you__count">{count}</span>
      </h2>
      <ul className="w-needs-you__asks">
        {asks.map((ask) => {
          const inPlace = opensInPlace(ask, orchestratorIds)
          const isOpen = ask.id === open
          const go = lead(ask, actions, orchestratorIds)
          const body = `${id}-${ask.id}`
          const sentWord = ask.sent === null ? null : ask.sent.state === 'sent' ? 'Sent' : 'Not recorded yet'
          const name = nameOf(ask)
          return (
            <li key={ask.id} className="w-needs-you__ask" data-testid="needs-you-ask" data-ask={ask.id} data-kind={ask.kind} data-open={isOpen}>
              <button
                type="button"
                className="w-needs-you__line"
                aria-label={`${ask.verb}: ${name}. ${ask.text}${sentWord === null ? '' : `. ${sentWord}`}`}
                aria-expanded={inPlace ? isOpen : undefined}
                aria-controls={inPlace && isOpen ? body : undefined}
                onClick={inPlace ? () => setChosen(ask.id) : (go ?? undefined)}
              >
                <span className="w-needs-you__verb">{ask.verb}</span>
                <span className="w-needs-you__name">{name}</span>
                {sentWord !== null ? <span className="w-needs-you__chip w-mono">{sentWord}</span> : null}
                {isOpen ? null : <span className="w-needs-you__summary">{ask.text}</span>}
              </button>
              {isOpen ? (
                <div id={body} className="w-needs-you__body" role="region" aria-label={`${ask.verb}: ${name}`}>
                  <AskBody projectId={projectId} ask={ask} orchestrator={orchestrator} actions={actions} go={go} revision={revision} />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The section Needs you of the Project the panel stands in; nothing while it has no Asks. */
export function NeedsYou({ projectId, sessionId, claudeSessionId }: WorkSectionProps) {
  const list = useAsks(projectId)
  const orchestratorIds = useMemo(() => new Set([sessionId, claudeSessionId].filter((each): each is string => typeof each === 'string')), [sessionId, claudeSessionId])
  const actions = useMemo(() => needsYouActions(projectId), [projectId])
  if (list === null || list.asks.length === 0) return null
  return <NeedsYouList projectId={projectId} asks={list.asks} revision={list.revision} orchestrator={sessionId} orchestratorIds={orchestratorIds} actions={actions} />
}
