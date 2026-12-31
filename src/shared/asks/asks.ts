// The Asks of a Project (worfy-project-panel ticket 02; ADR-0119, item 3; spec, the advisor's table of Asks): what
// waits for the owner in one Project, as Needs you of the Project panel lists it and the sidebar counts it. One pure
// function over a snapshot of the primary sources — the Sessions' questions and permission requests, Sessions in
// `error` or cut off by a restart, the Runs of Autopilot, the Tickets, the PR inbox, Ready to check of Acceptance, a
// Product Session that waits, the Schedules. main's hub of Asks (ticket 04) gathers the snapshot and keeps the list's
// revision; no model is asked. Pure: no Node, no DOM.
//
// The 13 rows of the spec's table, in its order — which is also the order of the list:
//   Answer  a Session's question with options          → that Session
//   Answer  a round of questions a Session waits with  → that Session, on its poll     (a kind of the row above)
//   Allow   a permission request                       → that Session          (with the questions, oldest first)
//   Resume  a Run cut off by a restart                 → Autopilot (Resume, Discard)
//   Resume  a Run that ended in a failure              → the Start Autopilot window, or Dismiss
//   Resume  a Session in `error`                       → that Session
//   Resume  a Session cut off by a restart             → that Session (Continue)
//   Resume  a Ticket with «unknown side effects»       → Autopilot («Checked, include»)
//   Resume  a Schedule paused after three failed runs  → the Schedules view
//   Answer  a Ticket of the group Waits for you        → the Orchestrator, in the owner's words (its checks are in the last)
//   Answer  a Product Session that ended its turn      → its Session
//   Review  the PRs of Needs my review, Needs my answer, Needs a fix: one Ask → the Pull requests view
//   Review  a Schedule that needs Accept               → the Schedules view
//   Accept  the group Ready to check: one Ask          → the Acceptance view
// Update first, Failed, In work and Older of Acceptance are not Asks (Q31).
import { z } from 'zod'
import { waitsForYou } from '../acceptance/queue'
import type { AcceptanceRow } from '../ipc/acceptance'
import { PR_NEED_YOU, type PrInboxGroup } from '../ipc/pr-inbox'
import type { ScheduleView } from '../ipc/schedules'
import type { ContinuedAfter } from '../autopilot/journal'
import type { AutopilotStopReason } from '../autopilot/cycle'
import { STOP_OUTCOMES } from '../flight-recorder/from-journal'
import { briefly, roundInWords } from '../polls/text'
import { visible, visibleLines } from '../visible'
import { ticketNumberSchema, type Ticket } from '../workflow/types'
import { isDone } from '../workflow/waves'

// ── the contract ─────────────────────────────────────────────────────────────

/** The verbs an Ask starts with (Q27, Q33). */
export const ASK_VERBS = ['Answer', 'Allow', 'Resume', 'Review', 'Accept'] as const
export const askVerbSchema = z.enum(ASK_VERBS)
export type AskVerb = z.infer<typeof askVerbSchema>

/** The kinds of Ask: one per row of the spec's table, in the order of the list. */
export const ASK_KINDS = [
  'session-question',
  'permission',
  'run-cut-off',
  'run-failed',
  'session-error',
  'session-cut-off',
  'side-effects',
  'schedule-paused',
  'ticket',
  'product-session',
  'pull-requests',
  'schedule-accept',
  'checks',
] as const
export const askKindSchema = z.enum(ASK_KINDS)
export type AskKind = z.infer<typeof askKindSchema>

/** The verb of each kind. */
export const ASK_VERB_OF: Readonly<Record<AskKind, AskVerb>> = {
  'session-question': 'Answer',
  permission: 'Allow',
  'run-cut-off': 'Resume',
  'run-failed': 'Resume',
  'session-error': 'Resume',
  'session-cut-off': 'Resume',
  'side-effects': 'Resume',
  'schedule-paused': 'Resume',
  ticket: 'Answer',
  'product-session': 'Answer',
  'pull-requests': 'Review',
  'schedule-accept': 'Review',
  checks: 'Accept',
}

/** The longest text an Ask carries. */
export const ASK_TEXT_MAX = 300

/** The longest title of a Session in an Ask: the length the Canvas shows (oneLineTitle, src/main/claude-home/registry.ts). */
export const ASK_TITLE_MAX = 200

/** How long a sent answer to a Ticket reads «Sent» before it reads «Not recorded yet», as Pass and Fail in Acceptance. */
export const ANSWER_RECORD_MS = 24 * 60 * 60 * 1000

/** What an Ask leads to: a Session (and its open request), a Ticket, a Run, or a view. */
export const askTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session'), sessionId: z.string().min(1), requestId: z.string().min(1).optional() }),
  z.object({ kind: z.literal('ticket'), epic: z.string().min(1), num: ticketNumberSchema }),
  z.object({ kind: z.literal('run'), runId: z.string().min(1), epic: z.string() }),
  z.object({ kind: z.literal('view'), view: z.enum(['pull-requests', 'acceptance', 'schedules']), scheduleId: z.string().min(1).optional() }),
])
export type AskTarget = z.infer<typeof askTargetSchema>

/** What a Ticket that waits for the owner asks of them (worfy-polish ticket 220). */
export const TICKET_FORMS = ['question', 'action', 'legacy'] as const
export type TicketForm = (typeof TICKET_FORMS)[number]

/**
 * The form of a Ticket's Ask: its `Question:` first, then its `Action:`; with neither — a Ticket blocked before the
 * Harness asked for them — `legacy`.
 */
export function ticketForm(ticket: Pick<Ticket, 'question' | 'action'>): TicketForm {
  if ((ticket.question ?? '').trim() !== '') return 'question'
  if ((ticket.action ?? '').trim() !== '') return 'action'
  return 'legacy'
}

/** What the Ticket asks in its own line: its question or its step; null for `legacy`. */
export function ticketAsked(ticket: Pick<Ticket, 'question' | 'action'>): string | null {
  const form = ticketForm(ticket)
  return (form === 'question' ? ticket.question : form === 'action' ? ticket.action : null) ?? null
}

/**
 * A Waiting Ticket: `blocked` with no `Waits:` line — it waits for a release, a date or the owner's later word, and
 * asks nothing now. It is no Ask and not counted; the tab Work lists it in its own folded section (Waiting.tsx).
 */
export const isWaiting = (ticket: Pick<Ticket, 'state' | 'waits'>): boolean => ticket.state === 'blocked' && (ticket.waits ?? '').trim() === ''

/** The Waiting Tickets of a list, in its order. */
export const waitingTickets = <T extends Pick<Ticket, 'state' | 'waits'>>(tickets: readonly T[]): T[] => tickets.filter(isWaiting)

/** An answer to a Ticket the owner sent and the Ticket does not show yet: `not-recorded` after ANSWER_RECORD_MS. */
export const askSentSchema = z.object({ at: z.number().int().nonnegative(), state: z.enum(['sent', 'not-recorded']) })
export type AskSent = z.infer<typeof askSentSchema>

/** One Ask: one thing that waits for the owner now, in one Project. */
export const askSchema = z.object({
  /** Stable while its subject waits: the same Ask in the next list has the same id. */
  id: z.string().min(1),
  verb: askVerbSchema,
  kind: askKindSchema,
  /** The name of the work: the Session's title, the Ticket's title, the Run's Epic, the Schedule's name, the view's. */
  title: z.string(),
  /** What waits, in words: the question, the command, the reason; at most ASK_TEXT_MAX characters. */
  text: z.string().max(ASK_TEXT_MAX),
  /** Since when it waits, ms since the epoch; null when no source says. */
  since: z.number().nullable(),
  target: askTargetSchema,
  /** Whether the panel takes the answer itself; else it leads to `target`. */
  answerHere: z.boolean(),
  /** The answer sent and not recorded yet; null when none is. Only an Ask of kind `ticket` has one. */
  sent: askSentSchema.nullable(),
  /**
   * Only an Ask of kind `ticket` (worfy-polish ticket 220): what the Ticket asks — a `question` with options, one
   * `action`, or `legacy`, a `Waits: owner` with neither (the old «Answer» to its `Blocked reason:`). Absent from an
   * older worfy, read as `legacy`.
   */
  form: z.enum(TICKET_FORMS).optional(),
})
export type Ask = z.infer<typeof askSchema>

/** The Asks of one Project; of two lists the window takes the one with the larger revision. */
export const askListSchema = z.object({
  projectId: z.string().min(1),
  revision: z.number().int().nonnegative(),
  asks: z.array(askSchema),
})
export type AskList = z.infer<typeof askListSchema>

// ── the snapshot of the sources ──────────────────────────────────────────────

/** An open request of a Session: a question with options (AskUserQuestion) or a permission request. */
export interface AskSourceRequest {
  requestId: string
  type: 'question' | 'permission'
  /** When it was asked. */
  at: number
  /** The question being asked now (one at a time), or the command or action whole. */
  text: string
  /** The tool that asks to run the command `text`: named before it, and masked apart from it. */
  tool?: string
  /** What a Codex request that is not to run its command asks for (codexRequestWords): said in place of `text`. */
  words?: (mask: (text: string) => string) => string
}

/** What a Product Session's turn shows: whether it waits for the owner (Q51). */
export interface ProductTurn {
  /** The topic of the Session. */
  topic: string
  /** Its last message, whole: the Ask shows its first lines (firstLines). */
  lastMessage: string
  /** When its last turn ended; null while a turn goes on. */
  turnEndedAt: number | null
  /** How many of its Subagents and of its background tasks work now. */
  subagents: number
  background: number
  /** When the owner last wrote to it; null when never. */
  ownerMessageAt: number | null
  /** Its Node is archived. */
  archived: boolean
}

export interface AskSourceSession {
  id: string
  /** Its title (askSessionTitle), whole: it may be the first message. A Linked machine gets it masked. */
  title: string
  /** Open requests, any order. */
  requests: readonly AskSourceRequest[]
  /** The Session is in `error`: why, and since when. */
  error: { text: string; at: number } | null
  /** A restart cut the Session off and worfy did not continue it (src/shared/ipc/sessions.ts, `restart`). */
  restart: { reason: string; at: number } | null
  /** Set for a Product Session only. */
  product: ProductTurn | null
  /**
   * The round of questions its chat shows as an open poll (src/main/asks/session-polls.ts), and the end of the turn that
   * asked it; null without one, and for a Product Session, whose own Ask has its words.
   */
  poll: { questions: readonly { title: string }[]; since: number } | null
}

/** The newest Run of the Project, as its journal tells it, so the Ask lives through a restart of worfy. */
export interface AskSourceRun {
  id: string
  epic: string
  /** Null while it goes on. `detail`: the journal's own words for the stop, if any. */
  stop: { reason: AutopilotStopReason; at: number; detail: string | null } | null
}

export interface AskSourceAutopilot {
  /** The Project's newest Run; a newer Run replaces the Ask of the one before it. Null without any. */
  last: AskSourceRun | null
  /** The Run a restart cut off, which waits for Resume or Discard (src/shared/ipc/autopilot.ts, `cutOff`). */
  cutOff: { runId: string; epic: string; at: number; after: ContinuedAfter } | null
  /** The Tickets the Run left to the owner over calls without a result (`unknownSideEffects`). */
  unknownSideEffects: readonly { epic: string; ticket: number; actions: readonly string[]; at: number | null }[]
}

/**
 * An answer to a Ticket the owner sent (the record in the Project's data folder, ADR-0119, item 5): when, and the
 * Ticket's `Status:`, `Blocked reason:` and question or step at that moment. It reads «Sent» until one of them changes.
 */
export interface TicketAnswerSent {
  epic: string
  num: number
  at: number
  state: Ticket['state']
  statusAt: string | null
  blockedReason: string | null
  /** ticketAsked of the Ticket (worfy-polish ticket 495); absent from a record of before it, which then says nothing of it. */
  asked?: string | null | undefined
}

export type AskSourceSchedule = Pick<ScheduleView, 'id' | 'name' | 'state' | 'paused' | 'acceptedAt' | 'lastRun'>

/** Everything one Project's Asks are computed from. */
export interface AskSources {
  /** Now, ms since the epoch: «Not recorded yet» is measured from it. */
  now: number
  sessions: readonly AskSourceSession[]
  autopilot: AskSourceAutopilot | null
  /** The Runs whose failure the owner dismissed. */
  dismissedRuns: readonly string[]
  /** The Project's Tickets, as the workflow model has them. */
  tickets: readonly Ticket[]
  ticketAnswers: readonly TicketAnswerSent[]
  /** The groups of the Project's PR inbox; null while it is off. */
  pullRequests: readonly { group: PrInboxGroup; rows: readonly unknown[] }[] | null
  /** The rows of the Project's Ready to check group of Acceptance. */
  readyToCheck: readonly AcceptanceRow[]
  schedules: readonly AskSourceSchedule[]
}

// ── the rules ────────────────────────────────────────────────────────────────

/** A stop of a Run, in words, for the text of a Resume Ask. */
export const STOP_REASON_WORDS: Readonly<Record<AutopilotStopReason, string>> = {
  'tickets-done': 'Every Ticket is done',
  'no-ready-wave': 'No Wave was ready to start',
  'blocked-tickets': 'The Tickets left are blocked',
  'user-stop': 'Stopped by you',
  'user-force-stop': 'Force stopped by you',
  'app-quit': 'worfy quit',
  'no-progress': 'The same Wave came back without progress',
  'wave-unfinished': 'A Wave stayed unfinished after the turn',
  'session-error': "The Orchestrator's Session ended in an error",
  'turn-error': "The Orchestrator's turn ended in an error",
  interrupted: "The Orchestrator's turn was interrupted",
  'session-closed': "The Orchestrator's Session closed",
  'send-failed': 'A message to the Orchestrator could not be sent',
  'workflow-error': 'The Tickets could not be read',
  'limits-timeout': 'The wait for the Limits or the API ended',
  'vendor-quota': "The Vendor's quota ran out",
  'background-stalled': 'A background task stopped answering',
  'window-too-short': 'The Start window was too short for any Wave',
  'start-cancelled': 'Cancelled while it waited for the Orchestrator',
  'start-refused': 'The Run was refused',
  'waits-owner': 'The last Epic of the queue waits for you',
  'main-red': 'main was red, so the stuck Ticket was not continued',
  'turn-hung': "The Orchestrator's turn gave no sign of life",
  discarded: 'Discarded after a restart',
}

const CUT_OFF_WORDS: Readonly<Record<ContinuedAfter, string>> = {
  quit: 'Cut off when worfy quit',
  update: 'Cut off by an Update',
  shutdown: 'Cut off by a shutdown of the Mac',
  crash: 'Cut off when worfy stopped unexpectedly',
}

/** Whether a Run's stop gives a Resume Ask: only a failure (STOP_OUTCOMES `failed`), never a stop by a person. */
export const stopAsks = (reason: AutopilotStopReason): boolean => STOP_OUTCOMES[reason] === 'failed'

/**
 * Whether a Product Session waits for the owner (Q51): its turn ended, none of its Subagents and background tasks
 * works, the owner wrote nothing after the turn, and its Node is not archived. Without the second condition it would
 * ask while it waits for its own Subagent.
 */
export function productWaits(turn: ProductTurn): boolean {
  if (turn.archived || turn.turnEndedAt === null) return false
  if (turn.subagents > 0 || turn.background > 0) return false
  return turn.ownerMessageAt === null || turn.ownerMessageAt < turn.turnEndedAt
}

/**
 * The «Sent» mark of an answer to `ticket`: null when none was sent, or when the Ticket's `Status:`, its `Blocked
 * reason:` or what it asks changed since (the Orchestrator recorded it, or the Ticket moved on, to its next question
 * say); after ANSWER_RECORD_MS without a change, `not-recorded` (Send again).
 */
export function answerSent(sent: TicketAnswerSent | undefined, ticket: Pick<Ticket, 'state' | 'statusAt' | 'blockedReason' | 'question' | 'action'>, now: number): AskSent | null {
  if (sent === undefined) return null
  if (sent.state !== ticket.state || sent.statusAt !== (ticket.statusAt ?? null) || sent.blockedReason !== (ticket.blockedReason ?? null)) return null
  if (sent.asked !== undefined && sent.asked !== ticketAsked(ticket)) return null
  return { at: sent.at, state: now - sent.at >= ANSWER_RECORD_MS ? 'not-recorded' : 'sent' }
}

/** How many Asks the owner owes: «N need you» on the Project card and on the Work tab. A «Sent» one is not counted. */
export const needYouCount = (asks: readonly Pick<Ask, 'sent'>[]): number => asks.filter((ask) => ask.sent?.state !== 'sent').length

/**
 * How many things an Ask stands for (worfy-mobile ticket 17): the one of the pull requests and the one of the checks are of
 * several, and their text begins with the number (asksOf).
 */
export const askSize = ({ kind, text }: Pick<Ask, 'kind' | 'text'>): number => (kind === 'pull-requests' || kind === 'checks' ? Number.parseInt(text, 10) || 1 : 1)

/**
 * How the text of an Ask is made for one reader (worfy-polish ticket 272). `words` gives the whole text, with what is not
 * worfy's own in it — the agent's, a Ticket's, an error — passed through the function it takes: a Linked machine's list
 * masks that (src/main/asks/linked.ts). The cut to ASK_TEXT_MAX comes after: a value cut in two would not be found. So it
 * is with the title of a Session (`title`), cut to ASK_TITLE_MAX: it may be the whole first message.
 */
export type AskWords = (target: AskTarget, words: (mask: (text: string) => string) => string, title?: true) => string

/** The text as a window of this Machine shows it: as it is, cut. */
const plainWords: AskWords = (_target, words, title) => clip(words((text) => text), title === true ? ASK_TITLE_MAX : ASK_TEXT_MAX)

/** How many lines of a Product Session's last message its Ask shows. */
const PRODUCT_LINES = 3

/** The first lines of a message that hold text, on one line; a round of questions in words: «5 questions: Storage, Retries, …». */
export const firstLines = (text: string): string =>
  briefly(text)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, PRODUCT_LINES)
    .join(' ')

/** A text cut to `max` characters, with «…» when cut. */
function clip(text: string, max: number = ASK_TEXT_MAX): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}

/** The name of an Ask of the Orchestrator's own Session. */
export const ORCHESTRATOR_TITLE = 'Orchestrator'

/** The title of a Session in its Ask (worfy-mobile ticket 02): `name` — of its Node or its history — else the beginning of its id. */
export const askSessionTitle = (sessionId: string, name: unknown): string => (typeof name === 'string' && name !== '' ? name : `Session ${sessionId.slice(0, 8)}`)

const nn = (num: number): string => String(num).padStart(2, '0')

/** The time of a `Status:` line in ms; null when it does not read. */
function statusTime(at: string | null | undefined): number | null {
  if (!at) return null
  const time = Date.parse(at)
  return Number.isNaN(time) ? null : time
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`

/**
 * An Ask before its verb is set and its text made. A text that is a string is worfy's own words and reaches every reader
 * as it is; any other is a function, which passes what others wrote through `mask` (AskWords), as the title of an Ask of
 * a Session does at the end.
 */
type Draft = Omit<Ask, 'verb' | 'text'> & { text: string | ((mask: (text: string) => string) => string) }

/**
 * An open request in words. What a permission is asked for shows its hidden characters as its card and its notification do
 * (worfy-polish ticket 518), spelled out after `mask`, which knows a value as it came.
 */
function requestWords({ type, text, tool, words }: AskSourceRequest): Exclude<Draft['text'], string> {
  if (words !== undefined) return words
  if (type === 'question') return (mask) => mask(text)
  return (mask) => `${tool === undefined ? '' : `${visible(mask(tool))}: `}${visibleLines(mask(text))}`
}

/** The Asks of one Project, in the order of the list (see the table at the top), their texts made by `words`. */
export function asksOf(sources: AskSources, words: AskWords = plainWords): Ask[] {
  const drafts: Draft[] = []
  const push = (draft: Draft): number => drafts.push(draft)

  for (const session of sources.sessions) {
    for (const request of session.requests) {
      push({
        id: `session:${session.id}:request:${request.requestId}`,
        kind: request.type === 'question' ? 'session-question' : 'permission',
        title: session.title,
        text: requestWords(request),
        since: request.at,
        target: { kind: 'session', sessionId: session.id, requestId: request.requestId },
        answerHere: true,
        sent: null,
      })
    }
    const { error, restart, product, poll } = session
    if (error !== null) {
      push({ id: `session:${session.id}:error`, kind: 'session-error', title: session.title, text: (mask) => mask(error.text), since: error.at, target: { kind: 'session', sessionId: session.id }, answerHere: true, sent: null })
    }
    if (restart !== null) {
      push({ id: `session:${session.id}:restart`, kind: 'session-cut-off', title: session.title, text: (mask) => mask(restart.reason), since: restart.at, target: { kind: 'session', sessionId: session.id }, answerHere: true, sent: null })
    }
    if (product !== null && productWaits(product)) {
      const { topic, lastMessage, turnEndedAt } = product
      push({ id: `session:${session.id}:product`, kind: 'product-session', title: session.title, text: (mask) => [mask(topic), firstLines(mask(lastMessage))].filter((part) => part !== '').join(': '), since: turnEndedAt, target: { kind: 'session', sessionId: session.id }, answerHere: false, sent: null })
    }
    // No kind of its own: an older worfy on a Linked machine refuses a whole list with a kind it does not know.
    if (product === null && poll !== null) {
      const words = roundInWords(poll)
      push({ id: `session:${session.id}:poll`, kind: 'session-question', title: session.title, text: (mask) => mask(words), since: poll.since, target: { kind: 'session', sessionId: session.id }, answerHere: false, sent: null })
    }
  }

  const autopilot = sources.autopilot
  if (autopilot !== null) {
    const { cutOff, last } = autopilot
    if (cutOff !== null) {
      push({ id: `run:${cutOff.runId}:cut-off`, kind: 'run-cut-off', title: cutOff.epic, text: CUT_OFF_WORDS[cutOff.after], since: cutOff.at, target: { kind: 'run', runId: cutOff.runId, epic: cutOff.epic }, answerHere: true, sent: null })
    }
    const stop = last?.stop ?? null
    if (last !== null && stop !== null && stopAsks(stop.reason) && !sources.dismissedRuns.includes(last.id)) {
      const { detail } = stop
      const reason = STOP_REASON_WORDS[stop.reason]
      push({
        id: `run:${last.id}:failed`,
        kind: 'run-failed',
        title: last.epic,
        text: detail === null || detail === '' ? reason : (mask) => `${reason}: ${mask(detail)}`,
        since: stop.at,
        target: { kind: 'run', runId: last.id, epic: last.epic },
        answerHere: true,
        sent: null,
      })
    }
    for (const left of autopilot.unknownSideEffects) {
      // Closed since, while no run went on to take its mark off (worfy-polish ticket 567): nothing to ask.
      if (sources.tickets.some((ticket) => ticket.epic === left.epic && ticket.num === left.ticket && isDone(ticket))) continue
      push({
        id: `ticket:${left.epic}/${nn(left.ticket)}:side-effects`,
        kind: 'side-effects',
        title: titleOf(sources.tickets, left.epic, left.ticket),
        text: (mask) => `Calls without a result: ${left.actions.map(mask).join('; ')}`,
        since: left.at,
        target: { kind: 'ticket', epic: left.epic, num: left.ticket },
        answerHere: true,
        sent: null,
      })
    }
  }

  for (const ticket of sources.tickets) {
    if (!waitsForYou(ticket)) continue
    const sent = answerSent(
      sources.ticketAnswers.find((answer) => answer.epic === ticket.epic && answer.num === ticket.num),
      ticket,
      sources.now,
    )
    // The line says what the Ticket asks: its question, its step, or — an old Ticket — its Blocked reason. The panel
    // takes the whole question from the workflow model (NeedsYou.tsx): this text is cut to ASK_TEXT_MAX.
    const form = ticketForm(ticket)
    const asked = ticketAsked(ticket) ?? ticket.blockedReason
    push({
      id: `ticket:${ticket.epic}/${nn(ticket.num)}:answer`,
      kind: 'ticket',
      title: ticket.title,
      text: asked == null ? `${ticket.epic} ${nn(ticket.num)} — ${ticket.title}` : (mask) => mask(asked),
      since: statusTime(ticket.statusAt),
      target: { kind: 'ticket', epic: ticket.epic, num: ticket.num },
      answerHere: true,
      sent,
      form,
    })
  }

  const prs = (sources.pullRequests ?? []).filter((group) => PR_NEED_YOU.has(group.group)).reduce((sum, group) => sum + group.rows.length, 0)
  if (prs > 0) {
    push({ id: 'pull-requests', kind: 'pull-requests', title: 'Pull requests', text: `${plural(prs, 'PR needs', 'PRs need')} you`, since: null, target: { kind: 'view', view: 'pull-requests' }, answerHere: false, sent: null })
  }

  for (const schedule of sources.schedules) {
    if (schedule.state === 'Paused' && schedule.paused?.kind === 'failures') {
      const outcome = schedule.lastRun?.outcome
      push({
        id: `schedule:${schedule.id}:paused`,
        kind: 'schedule-paused',
        title: schedule.name,
        text: outcome?.kind === 'error' ? (mask) => mask(outcome.reason) : 'Paused after 3 failed runs',
        since: schedule.lastRun?.endedAt ?? schedule.lastRun?.plannedAt ?? null,
        target: { kind: 'view', view: 'schedules', scheduleId: schedule.id },
        answerHere: true,
        sent: null,
      })
    }
    if (schedule.state === 'Needs Accept') {
      push({
        id: `schedule:${schedule.id}:accept`,
        kind: 'schedule-accept',
        title: schedule.name,
        text: schedule.acceptedAt === null ? 'Not accepted yet' : 'Changed since the last Accept',
        since: null,
        target: { kind: 'view', view: 'schedules', scheduleId: schedule.id },
        answerHere: false,
        sent: null,
      })
    }
  }

  // An item Sent and not recorded yet is not the owner's to do; one «Not recorded yet» is again (as the Acceptance tab counts).
  const checks = sources.readyToCheck.filter((row) => row.kind !== 'item' || row.sent?.state !== 'sent').length
  if (checks > 0) {
    push({ id: 'acceptance', kind: 'checks', title: 'Acceptance', text: `${plural(checks, 'check is', 'checks are')} ready`, since: null, target: { kind: 'view', view: 'acceptance' }, answerHere: false, sent: null })
  }

  return drafts
    .map((draft, at) => ({ draft, at }))
    .sort((a, b) => rank(a.draft) - rank(b.draft) || bySince(a.draft, b.draft) || a.at - b.at)
    .map(({ draft }) => ({
      ...draft,
      verb: ASK_VERB_OF[draft.kind],
      title: draft.target.kind === 'session' ? words(draft.target, (mask) => mask(draft.title), true) : draft.title,
      text: typeof draft.text === 'string' ? clip(draft.text) : words(draft.target, draft.text),
    }))
}

/** The place of a kind in the list: the questions and permission requests of Sessions share the first. */
function rank(draft: Pick<Ask, 'kind'>): number {
  return draft.kind === 'permission' ? 0 : ASK_KINDS.indexOf(draft.kind)
}

/** The oldest first; an Ask without a time after those with one. */
function bySince(a: Pick<Ask, 'since'>, b: Pick<Ask, 'since'>): number {
  if (a.since === b.since) return 0
  if (a.since === null) return 1
  if (b.since === null) return -1
  return a.since - b.since
}

/** The title of a Ticket of the model, else `<epic> NN`. */
function titleOf(tickets: readonly Ticket[], epic: string, num: number): string {
  return tickets.find((ticket) => ticket.epic === epic && ticket.num === num)?.title ?? `${epic} ${nn(num)}`
}
