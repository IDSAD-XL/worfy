// The section Needs you of the Project panel's tab Work (worfy-project-panel ticket 07; the spec's adviser decisions on
// the Asks; Q30, Q31, Q42, Q44, Q47): what waits for the owner in the Project now, as main's hub of Asks lists it
// (asks-store.ts), above In work. No Asks — no section. One Ask stands open, the others are one line each (Q30); a line
// opens its Ask in place of the one open.
//
// - Answer to a Session's question and Allow: the Session's own card (session/QuestionCard.tsx, PermissionCard.tsx) —
//   the question, its options and «Other», one question at a time; the command or action whole, Allow, Deny and the
//   other options — answering by the channels the card always used (`agent.answerQuestion`, `agent.permission`).
// - Answer to a Ticket of Waits for you, in three forms (worfy-polish ticket 220): a Question — the question whole, its
//   options as buttons and a field; an Action — the step, Done, and Open where it names a view or a link; an old
//   Ticket with neither — its `Blocked reason:` and a field, marked «No question recorded». Details opens «What
//   happens» of the Ticket file and the link of its `Source:`; Open Ticket leads to the Canvas. The answer goes to the
//   Orchestrator as a message (`agent.send`, as from the conversation's field, so a Run journals it as `human-input`):
//   worfy's words, then the owner's unchanged (src/shared/chat/ticket-answer.ts). Then the hub keeps «Sent»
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
// - A Session whose last message asks a round of questions (Answer: their titles) is one line too, which opens the
//   Session on the poll its chat draws of them (polls/poll-jump.ts): twelve questions have no room here.
//
// A question of a Session shows the real values behind Masking's placeholders, on its card and on its line, as the chat
// of that Session does (worfy-polish ticket 299, session/transcript-view.ts); a window of a Linked machine the names.
//
// The Ask the person is at stays open (worfy-polish ticket 428): the focus or an input in it is its choice, as a click on
// its line, and what they typed is kept outside the panel (ask-drafts.ts). A question's card that opens in place of another
// Ask does not take the focus: the next keys were meant for the Ask that went.
//
// An Ask goes by itself when it is answered anywhere: the hub's next list has it no more. The Assistant's Dismiss does
// not hide it (Q42): nothing here reads the Assistant. On a read-only screen of a Linked machine (worfy-link ticket 25)
// the Asks show and every answer is inactive, its tooltip saying why (projects/read-only.ts).
import { useContext, useEffect, useId, useMemo, useState } from 'react'
import { askSessionTitle, needYouCount, ORCHESTRATOR_TITLE, ticketForm, type Ask } from '../../shared/asks/asks'
import { ticketActionDoneMessage, ticketAnswerMessage, type AnsweredTicket } from '../../shared/chat/ticket-answer'
import { sendProblem } from '../../shared/ipc/linked'
import { saysRound } from '../../shared/polls/text'
import type { Ticket } from '../../shared/workflow/types'
import { useTicketText } from '../canvas/nodes/ticket-text'
import { useLayout } from '../canvas/useLayout'
import { invoke } from '../ipc'
import { useTicketsWait } from '../projects/confirmed'
import { writeAction } from '../projects/read-only'
import { useProjects, useReadOnly } from '../projects/useProjects'
import { PermissionCard } from '../session/PermissionCard'
import { QuestionCard } from '../session/QuestionCard'
import { MASKING_OFF } from '../session/composer/masking-input'
import { ensureProject, useSessionNodeViews } from '../session/node-sessions'
import { askOpenRequests, REQUEST_UNREAD } from '../session/open-requests'
import { ensureAgentEvents, useSessionLog } from '../session/store'
import { MaskingContext, maskedText, maskingView, placeholdersIn, questionTexts, unmask, useMaskedValues, type MaskingView } from '../session/transcript-view'
import { SpinnerWords } from '../theme/kit/Spinner'
import { useWorkflow } from '../workflow/useWorkflow'
import { AskProblem } from './AskProblem'
import { chooseAsk, useAskDrafts, useAskProblem, useAskSending, useAskWords } from './ask-drafts'
import { useAsks } from './asks-store'
import { sessionNodeOf, useAutopilotEpic } from './in-work-sources'
import { actionTarget, isOrchestratorAsk, openAsk, opensInPlace, RESUME_KINDS, RUN_GOES_ON, ticketDetails } from './needs-you'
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
    if (isOrchestratorAsk(ask, orchestrator) && requestId !== undefined) return () => actions.showOrchestratorCard(sessionId, requestId)
    const open = isOrchestratorAsk(ask, orchestrator) ? actions.openOrchestrator : () => actions.openSession(sessionId)
    // Without a request a Session's question is a round of questions, which its chat shows as a poll. A Product Session waits
    // with its last message, whatever that says.
    if (requestId !== undefined || !(ask.kind === 'session-question' || (ask.kind === 'product-session' && saysRound(ask.text)))) return open
    return () => {
      actions.showPoll(sessionId)
      open()
    }
  }
  if (target.kind === 'ticket') return () => actions.openTicket(target)
  if (target.kind === 'view') return target.view === 'pull-requests' ? actions.openPullRequests : target.view === 'acceptance' ? actions.openAcceptance : () => actions.openSchedules(target.scheduleId)
  return null
}

/** The name of the work an Ask is of. A Session's Node is asked here too: its new name shows at once, and a worfy of a Linked machine may be of before the hub gave names (worfy-mobile ticket 02). */
function useNameOf(projectId: string, orchestrator: ReadonlySet<string>): (ask: Ask) => string {
  const nodes = useLayout(projectId).state?.layout.nodes
  // main's views, which sessionNodeOf reads here and in Continue: asked for, and the names drawn again as they come.
  useEffect(() => {
    ensureProject(projectId)
  }, [projectId])
  useSessionNodeViews()
  return (ask) => {
    if (ask.target.kind !== 'session') return ask.title
    if (orchestrator.has(ask.target.sessionId)) return ORCHESTRATOR_TITLE
    const id = ask.target.sessionId
    const own = nodes?.find((node) => node.id === sessionNodeOf(projectId, nodes, id))?.data.name
    if (typeof own === 'string' && own !== '') return own
    // The Node of a Session worfy runs keeps no name: main gives the title of its history. A worfy of before gave the id.
    return askSessionTitle(id, ask.title === id ? null : ask.title)
  }
}

/** What an Ask shows in place of the placeholders in its texts: of a Session's question the values of its table; nothing of any other. */
function useAskMasking({ kind, target, text }: Ask): MaskingView {
  const asking = kind === 'session-question' && target.kind === 'session' ? target : null
  const sessionId = asking?.sessionId ?? null
  const requestId = asking?.requestId
  const { events } = useSessionLog(sessionId)
  const placeholders = useMemo(() => {
    const texts = sessionId === null ? [] : [text]
    for (const event of events) {
      if (event.type === 'question_request' && event.requestId === requestId) texts.push(...questionTexts(event.questions, {}))
      // Answered here, the card stands until the hub's next list: what the owner typed is on it.
      else if (event.type === 'question_resolved' && event.requestId === requestId) texts.push(...Object.values(event.answers))
    }
    return placeholdersIn(texts)
  }, [sessionId, requestId, text, events])
  const values = useMaskedValues(sessionId === null ? null : { live: sessionId }, placeholders)
  return useMemo(() => maskingView(values, false), [values])
}

/** A Session's open request as its card draws it; while this window has not seen it, main is asked for it until it answers. */
function SessionRequest({ projectId, sessionId, requestId, text, takesFocus }: { projectId: string; sessionId: string; requestId: string; text: string; takesFocus: boolean }) {
  useEffect(ensureAgentEvents, [])
  const { events } = useSessionLog(sessionId)
  const { shown } = useContext(MaskingContext)
  const request = useMemo(() => {
    for (const event of events) if ((event.type === 'question_request' || event.type === 'permission_request') && event.requestId === requestId) return event
    return null
  }, [events, requestId])
  const missing = request === null
  // Main did not answer: why the Ask has no buttons yet.
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    if (!missing) return
    const stop = askOpenRequests(sessionId, 0, (answered) => setRefused(!answered))
    return () => {
      stop()
      setRefused(false)
    }
  }, [missing, sessionId, requestId])
  if (request === null) {
    return (
      <>
        <p className="w-needs-you__text">{maskedText(text, shown)}</p>
        {refused ? (
          <p className="w-needs-you__problem" role="alert">
            {REQUEST_UNREAD}
          </p>
        ) : null}
      </>
    )
  }
  return request.type === 'question_request' ? <QuestionCard request={request} sessionId={sessionId} projectId={projectId} takesFocus={takesFocus} /> : <PermissionCard request={request} sessionId={sessionId} />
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

/** «Details» of a Ticket's Ask: the section «What happens» of its file (needs-you.ts, ticketDetails) and the link of its `Source:` (worfy-polish ticket 220). */
function TicketDetails({ projectId, ticket }: { projectId: string; ticket: Ticket }) {
  const read = useTicketText({ projectId, ticket })
  const details = read.text === undefined ? null : ticketDetails(read.text)
  return (
    <div className="w-needs-you__details" data-testid="ticket-details">
      {read.text === undefined ? (
        <p className="w-needs-you__note">{read.error === undefined ? <SpinnerWords>Reading the Ticket…</SpinnerWords> : `The Ticket could not be read: ${read.error}`}</p>
      ) : (
        <p className="w-needs-you__happens">{details?.happens ?? 'The Ticket says nothing under «What happens».'}</p>
      )}
      {details?.source != null ? (
        <p className="w-needs-you__note">
          Decision:{' '}
          <a
            href={details.source}
            className="w-link w-needs-you__link"
            onClick={(event) => {
              event.preventDefault()
              void invoke('shell.openExternal', { url: details.source! }).then((result) => {
                if (!result.ok) console.error('shell.openExternal failed:', result.error)
              })
            }}
          >
            {details.source}
          </a>
        </p>
      ) : null}
    </div>
  )
}

/** The word a Ticket's line starts with: what it asks (worfy-polish ticket 220); any other Ask, its verb. */
function lineWord(ask: Ask): string {
  if (ask.kind !== 'ticket') return ask.verb
  return ask.form === 'question' ? 'Question' : ask.form === 'action' ? 'Action' : ask.verb
}

/**
 * The answer to a Ticket of Waits for you (worfy-polish ticket 220): a Question — the question whole, its options as
 * buttons and a field; an Action — the step, Done and Open where it names a place; an old Ticket with neither — its
 * `Blocked reason:` and the field, marked «No question recorded». Then «Sent» and «Not recorded yet».
 */
export function TicketAnswer({ projectId, ask, orchestrator, actions, revision }: TicketAnswerProps) {
  const target = ask.target.kind === 'ticket' ? ask.target : null
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { model } = useWorkflow(root)
  const running = useAutopilotEpic(projectId) !== null
  const readOnly = useReadOnly()
  // The words of an answer quote the Ticket: they go once it is read on this visit; the field takes them meanwhile.
  const waits = useTicketsWait(root)
  const refusal = readOnly ?? waits
  const [words, setWords] = useAskWords(projectId, ask.id)
  const [again, setAgain] = useState(false)
  const [sending, setSending] = useAskSending(projectId, ask.id)
  const [details, setDetails] = useState(false)
  // The revision of the list that stood when «Sent» was kept from here; null: none.
  const [sentIn, setSentIn] = useState<number | null>(null)
  const [problem, setProblem, refused] = useAskProblem(projectId, ask.id)
  const field = useId()
  const detailsId = useId()
  if (target === null) return null
  // The Ticket as the workflow model reads it: the hub's text is cut to 300 characters, and is the title when no reason is given.
  const ticket = model?.tickets.find((each) => each.epic === target.epic && each.num === target.num)
  const blockedReason = ticket === undefined ? ask.text : (ticket.blockedReason ?? null)
  // What the Ticket asks: the model says it whole; without the Ticket in the model, the hub's form and its cut text.
  const form = ticket === undefined ? (ask.form ?? 'legacy') : ticketForm(ticket)
  const question = form === 'question' ? (ticket?.question ?? ask.text) : null
  const options = form === 'question' ? (ticket?.options ?? []) : []
  const action = form === 'action' ? (ticket?.action ?? ask.text) : null
  const place = action === null ? null : actionTarget(action)
  const answered: AnsweredTicket = { epic: target.epic, num: target.num, title: ticket?.title ?? ask.title, blockedReason, question, action }
  // Sent from here: «Sent» at once, but only until the hub's next list, which says itself whether the answer is kept: a
  // Ticket that waits for the owner again has the same Ask id, and must offer the field again.
  const sent = ask.sent?.state ?? (sentIn === revision ? 'sent' : null)

  /** `asIs`: unmasked, which the person chose after a refusal. */
  const deliver = async (text: string, { asIs = false } = {}): Promise<void> => {
    if (sending) return
    if (orchestrator === null) {
      setProblem('The Orchestrator is not running: open it and send again')
      return
    }
    const shown = revision
    setSending(true)
    setProblem(null)
    const result = await invoke('agent.send', { sessionId: orchestrator, text, attachments: [], ...(asIs ? { masking: { override: MASKING_OFF } } : {}) })
    if (!result.ok) {
      setSending(false)
      setProblem(sendProblem(result.error, `The answer did not go: ${result.error}`), text)
      return
    }
    const marked = await invoke('asks.answerSent', { projectId, epic: target.epic, num: target.num })
    setSending(false)
    setWords('')
    setAgain(false)
    if (marked.ok) setSentIn(shown)
    else setProblem(`The answer went to the Orchestrator, but «Sent» was not kept: ${marked.error}`)
  }
  const send = ({ asIs = false } = {}): void => {
    if (words.trim() !== '') void deliver(ticketAnswerMessage(answered, words, running), { asIs })
  }
  const choose = (option: string): void => void deliver(ticketAnswerMessage(answered, option, running, 'choice'))
  const done = (): void => void deliver(ticketActionDoneMessage(answered, running))
  const open = (): void => {
    if (place === null) return
    if (place.kind === 'view') (place.view === 'acceptance' ? actions.openAcceptance : place.view === 'pull-requests' ? actions.openPullRequests : actions.openSchedules)()
    else
      void invoke('shell.openExternal', { url: place.url }).then((result) => {
        if (!result.ok) setProblem(`The link did not open: ${result.error}`)
      })
  }

  return (
    <div className="w-needs-you__answer" data-testid="ticket-answer" data-form={form}>
      {form === 'question' ? (
        <p className="w-needs-you__question" data-testid="ticket-question">
          {question}
        </p>
      ) : form === 'action' ? (
        <p className="w-needs-you__question" data-testid="ticket-action">
          {action}
        </p>
      ) : (
        <>
          <p className="w-needs-you__note" data-testid="ticket-no-question">
            No question recorded
          </p>
          <p className="w-needs-you__reason">
            <span className="w-needs-you__label w-mono">Blocked reason:</span> {blockedReason ?? 'none given'}
          </p>
        </>
      )}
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
      ) : form === 'action' ? (
        <>
          {running ? (
            <p className="w-needs-you__note" data-testid="ticket-answer-run">
              {RUN_GOES_ON}
            </p>
          ) : null}
          <div className="w-needs-you__actions">
            <button type="button" className="w-link w-needs-you__action w-needs-you__action--primary" data-testid="ticket-action-done" disabled={refusal === null && sending} {...writeAction(refusal, done)}>
              Done
            </button>
            {place !== null ? (
              <button type="button" className="w-link w-needs-you__action" onClick={open}>
                Open
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          {options.length > 0 ? (
            <div className="w-needs-you__options" role="group" aria-label="Options">
              {options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className="w-needs-you__option"
                  data-testid="ticket-option"
                  data-recommended={/\(recommended\)/i.test(option)}
                  disabled={refusal === null && sending}
                  {...writeAction(refusal, () => choose(option))}
                >
                  {option}
                </button>
              ))}
            </div>
          ) : null}
          <label className="w-needs-you__label" htmlFor={field}>
            {options.length > 0 ? 'Or your own answer' : 'Your answer'}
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
            <button type="button" className="w-link w-needs-you__action w-needs-you__action--primary" data-testid="ticket-answer-send" disabled={refusal === null && (sending || words.trim() === '')} {...writeAction(refusal, () => send())}>
              Send
            </button>
          </div>
        </>
      )}
      <div className="w-needs-you__actions">
        {form !== 'legacy' && ticket !== undefined ? (
          <button type="button" className="w-link w-needs-you__action" aria-expanded={details} aria-controls={details ? detailsId : undefined} onClick={() => setDetails((shown) => !shown)}>
            Details
          </button>
        ) : null}
        <button type="button" className="w-link w-needs-you__action" onClick={() => actions.openTicket(target)}>
          Open Ticket
        </button>
      </div>
      {details && ticket !== undefined ? (
        <div id={detailsId}>
          <TicketDetails projectId={projectId} ticket={ticket} />
        </div>
      ) : null}
      {problem !== null ? (
        <AskProblem problem={problem} asIs={sending ? null : refused !== null ? () => void deliver(refused, { asIs: true }) : words.trim() === '' ? null : () => send({ asIs: true })} />
      ) : null}
    </div>
  )
}

/** The body of the Ask standing open. */
function AskBody({ projectId, ask, orchestrator, actions, go, revision, takesFocus }: Pick<AskItemProps, 'projectId' | 'ask' | 'orchestrator' | 'actions' | 'go' | 'revision' | 'takesFocus'>) {
  const { target } = ask
  if ((ask.kind === 'session-question' || ask.kind === 'permission') && target.kind === 'session' && target.requestId !== undefined) {
    return <SessionRequest projectId={projectId} sessionId={target.sessionId} requestId={target.requestId} text={ask.text} takesFocus={takesFocus} />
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

interface AskItemProps {
  projectId: string
  ask: Ask
  /** The name of the work the Ask is of (useNameOf). */
  name: string
  /** The id of its body's element. */
  body: string
  isOpen: boolean
  /** Whether its question's card may take the focus when it appears and nothing has it. */
  takesFocus: boolean
  /** Opens the Ask in place; null for one whose line leads elsewhere (`go`). */
  choose: (() => void) | null
  go: (() => void) | null
  orchestrator: string | null
  actions: NeedsYouActions
  revision: number
}

/** One Ask of the list: its line, and its body while it stands open. */
function AskItem({ projectId, ask, name, body, isOpen, takesFocus, choose, go, orchestrator, actions, revision }: AskItemProps) {
  const masking = useAskMasking(ask)
  const sentWord = ask.sent === null ? null : ask.sent.state === 'sent' ? 'Sent' : 'Not recorded yet'
  const word = lineWord(ask)
  // The person is at the open Ask: it is their choice, and an Ask that comes does not close it.
  const hold = isOpen ? (choose ?? undefined) : undefined
  return (
    <li className="w-needs-you__ask" data-testid="needs-you-ask" data-ask={ask.id} data-kind={ask.kind} data-open={isOpen} onFocus={hold} onChange={hold}>
      <button
        type="button"
        className="w-needs-you__line"
        aria-label={`${word}: ${name}. ${unmask(ask.text, masking.shown)}${sentWord === null ? '' : `. ${sentWord}`}`}
        aria-expanded={choose === null ? undefined : isOpen}
        aria-controls={choose !== null && isOpen ? body : undefined}
        onClick={choose ?? go ?? undefined}
      >
        <span className="w-needs-you__verb">{word}</span>
        <span className="w-needs-you__name">{name}</span>
        {sentWord !== null ? <span className="w-needs-you__chip w-mono">{sentWord}</span> : null}
        {isOpen ? null : <span className="w-needs-you__summary">{maskedText(ask.text, masking.shown)}</span>}
      </button>
      {isOpen ? (
        <div id={body} className="w-needs-you__body" role="region" aria-label={`${word}: ${name}`}>
          <MaskingContext.Provider value={masking}>
            <AskBody projectId={projectId} ask={ask} orchestrator={orchestrator} actions={actions} go={go} revision={revision} takesFocus={takesFocus} />
          </MaskingContext.Provider>
        </div>
      ) : null}
    </li>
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
  const chosen = useAskDrafts((state) => state.byProject[projectId]?.chosen ?? null)
  const nameOf = useNameOf(projectId, orchestratorIds)
  const id = useId()
  const open = openAsk(asks, orchestratorIds, chosen)
  // Whether the open Ask took the place of another. Set while rendering, as React advises for state that follows other state.
  const [stood, setStood] = useState({ open, replaced: false })
  if (stood.open !== open) setStood({ open, replaced: stood.open !== null })
  const count = needYouCount(asks)
  return (
    <section className="w-needs-you" aria-labelledby={`${id}-heading`} data-testid="needs-you">
      <h2 id={`${id}-heading`} className="w-needs-you__heading">
        Needs you <span className="w-needs-you__count">{count}</span>
      </h2>
      <ul className="w-needs-you__asks">
        {asks.map((ask) => (
          <AskItem
            key={ask.id}
            projectId={projectId}
            ask={ask}
            name={nameOf(ask)}
            body={`${id}-${ask.id}`}
            isOpen={ask.id === open}
            takesFocus={!stood.replaced}
            choose={opensInPlace(ask, orchestratorIds) ? () => chooseAsk(projectId, ask.id) : null}
            go={lead(ask, actions, orchestratorIds)}
            orchestrator={orchestrator}
            actions={actions}
            revision={revision}
          />
        ))}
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
