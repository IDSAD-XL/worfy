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
}

/**
 * The message an answer to a Ticket of Waits for you sends the Orchestrator (the spec, the adviser decision on the answer to a Ticket): worfy's
 * words first — the Ticket, its `Blocked reason:`, and the request to write the answer into the Ticket and set it back
 * to open; while a Run goes on, also not to start it in this Wave — then the owner's words, unchanged.
 */
export function ticketAnswerMessage(ticket: AnsweredTicket, words: string, running: boolean): string {
  const lines = [
    `The owner answers Ticket ${ticket.epic} ${nn(ticket.num)} «${ticket.title}», which waits for them.`,
    `Its Blocked reason: ${ticket.blockedReason ?? 'none given'}`,
    'Write this answer into the Ticket and set the Ticket back to open.',
  ]
  if (running) lines.push('An Autopilot run goes on: do not start this Ticket in this Wave.')
  return `${lines.join('\n')}\n\nThe owner's words:\n${words}`
}
