// What the section Needs you of the Project panel shows of a list of Asks (worfy-project-panel ticket 07; the spec's
// adviser decisions on the Asks), apart from React (NeedsYou.tsx): which Ask stands open, which are the Orchestrator's
// own, the name of the work, and the message an answer to a Ticket sends the Orchestrator. Pure: no DOM, no IPC.
import type { Ask } from '../../shared/asks/asks'

const nn = (num: number): string => String(num).padStart(2, '0')

/** The kinds of Ask whose body ResumeAsk.tsx draws, each with its own answer (worfy-project-panel ticket 08). */
export const RESUME_KINDS: ReadonlySet<Ask['kind']> = new Set(['run-cut-off', 'run-failed', 'session-error', 'session-cut-off', 'side-effects', 'schedule-paused'])

/** The line under the answer field while a Run of Autopilot goes on. */
export const RUN_GOES_ON = 'Autopilot runs: your answer waits in its queue and changes the run'

/** The Session an Ask leads to, or null for an Ask of a Ticket, a Run or a view. */
export const sessionOf = (ask: Pick<Ask, 'target'>): string | null => (ask.target.kind === 'session' ? ask.target.sessionId : null)

/**
 * An Ask of the Orchestrator itself: its card stands in the conversation beside the panel, so the panel draws it as one
 * line that scrolls the conversation to it, never a second card. `orchestrator` holds every id the Orchestrator goes by.
 */
export function isOrchestratorAsk(ask: Pick<Ask, 'target'>, orchestrator: ReadonlySet<string>): boolean {
  const session = sessionOf(ask)
  return session !== null && orchestrator.has(session)
}

/** Whether an Ask opens in place in the list: one the panel answers, but not the Orchestrator's own. */
export function opensInPlace(ask: Pick<Ask, 'answerHere' | 'target'>, orchestrator: ReadonlySet<string>): boolean {
  return ask.answerHere && !isOrchestratorAsk(ask, orchestrator)
}

/**
 * The Ask that stands open (Q30): the one the person chose while it is in the list, else the first that opens in place
 * and is not «Sent»; null when none opens in place. The others are one line each.
 */
export function openAsk(asks: readonly Ask[], orchestrator: ReadonlySet<string>, chosen: string | null): string | null {
  const opening = asks.filter((ask) => opensInPlace(ask, orchestrator))
  if (chosen !== null && opening.some((ask) => ask.id === chosen)) return chosen
  return (opening.find((ask) => ask.sent?.state !== 'sent') ?? opening[0])?.id ?? null
}

/** A Ticket an answer goes to. */
export interface AnsweredTicket {
  epic: string
  num: number
  title: string
  /** Its `Blocked reason:`; null when it has none. */
  blockedReason: string | null
  /** Its `Question:` whole (worfy-polish ticket 220); none on a Ticket without one. */
  question?: string | null
  /** Its `Action:`; none on a Ticket without one. */
  action?: string | null
}

/**
 * What closes a Ticket whose last check passed before its answer came: the skill `owner-check` leaves it open for its
 * question, and with no PR no merge closes it. The Orchestrator writes the answer in, so it closes the Ticket too.
 */
const CLOSE_LINE =
  'Then, if the Ticket has no `PR:` and no `Branch:` line, every item of its done section is ticked, its blockers are done and this asks for no more work, close it with `ticket done`: no merge will.'

const RUN_LINE = 'An Autopilot run goes on: do not start this Ticket in this Wave.'

/**
 * The message an answer to a Ticket of Waits for you sends the Orchestrator (the spec, the adviser decision on the answer to a Ticket): worfy's
 * words first — the Ticket, its question (an old Ticket without one: its `Blocked reason:`), and the request to write
 * the answer into the Ticket, set it back to open and close it when nothing is left of it; while a Run goes on, also not to start it in this Wave — then
 * the owner's words unchanged, or the option the owner chose (`said: 'choice'`, worfy-polish ticket 220).
 */
export function ticketAnswerMessage(ticket: AnsweredTicket, words: string, running: boolean, said: 'words' | 'choice' = 'words'): string {
  const question = ticket.question ?? null
  const lines = [
    `The owner answers Ticket ${ticket.epic} ${nn(ticket.num)} «${ticket.title}», which waits for them.`,
    question !== null && question.trim() !== '' ? `Its question: ${question}` : `Its Blocked reason: ${ticket.blockedReason ?? 'none given'}`,
    'Write this answer into the Ticket and set the Ticket back to open.',
    CLOSE_LINE,
  ]
  if (running) lines.push(RUN_LINE)
  return `${lines.join('\n')}\n\n${said === 'choice' ? "The owner's choice" : "The owner's words"}:\n${words}`
}

/** The message «Done» of a Ticket's step sends the Orchestrator (worfy-polish ticket 220): the step is done; worfy writes no status (ADR-0002). */
export function ticketActionDoneMessage(ticket: AnsweredTicket, running: boolean): string {
  const lines = [
    `The owner did the step Ticket ${ticket.epic} ${nn(ticket.num)} «${ticket.title}» waits for:`,
    ticket.action ?? 'none given',
    'Record it in the Ticket and set the Ticket back to open.',
    CLOSE_LINE,
  ]
  if (running) lines.push(RUN_LINE)
  return lines.join('\n')
}

/** Where «Open» of a Ticket's step leads: a link in its text, or a view of worfy it names. */
export type ActionTarget = { kind: 'url'; url: string } | { kind: 'view'; view: 'acceptance' | 'pull-requests' | 'schedules' }

/**
 * The place a step names (worfy-polish ticket 220): its first http(s) link, without the punctuation that ends a
 * sentence, else the view of worfy it names by its name; null when it names neither, and the step has no «Open».
 */
export function actionTarget(action: string): ActionTarget | null {
  const link = /https?:\/\/\S+/.exec(action)?.[0].replace(/[.,;:!?)»"']+$/, '')
  if (link !== undefined && link !== '') return { kind: 'url', url: link }
  if (/\bAcceptance\b/i.test(action)) return { kind: 'view', view: 'acceptance' }
  if (/\bPull requests?\b/i.test(action)) return { kind: 'view', view: 'pull-requests' }
  if (/\bSchedules\b/i.test(action)) return { kind: 'view', view: 'schedules' }
  return null
}

/** The heading of the section a Ticket says what happens under, in English. */
const WHAT_HAPPENS = /^##[ \t]+What happens[ \t]*$/i

/**
 * What «Details» shows of a Ticket file (worfy-polish ticket 220): the text of its section «What happens» up to the next
 * `## ` heading, trimmed — null without one — and the first http(s) link of its `Source:` line, the decision it came
 * from — null without one. A Ticket written in another language names that section in its own words, and it comes
 * first (the Tickets of worfy itself): without the English heading, the first `## ` section stands for it.
 */
export function ticketDetails(text: string): { happens: string | null; source: string | null } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const named = lines.findIndex((line) => WHAT_HAPPENS.test(line))
  const at = named !== -1 ? named : lines.findIndex((line) => line.startsWith('## '))
  let happens: string | null = null
  if (at !== -1) {
    const end = lines.findIndex((line, index) => index > at && line.startsWith('## '))
    happens = lines.slice(at + 1, end === -1 ? undefined : end).join('\n').trim() || null
  }
  const sourceLine = lines.find((line) => /^Source:/.test(line)) ?? ''
  const source = /https?:\/\/[^\s)>\]]+/.exec(sourceLine)?.[0].replace(/[.,;:!?»"']+$/, '') ?? null
  return { happens, source }
}
