// The message an answer to a Ticket that waits for the owner sends the Orchestrator (worfy-project-panel ticket 07; the
// spec's adviser decisions on the Asks), and the one «Done» of its step sends. Pure: no DOM, no IPC.

const nn = (num: number): string => String(num).padStart(2, '0')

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
