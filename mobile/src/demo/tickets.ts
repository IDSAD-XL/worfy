// The Tickets of a made-up computer (home.ts) that wait for the person, each in another form, and the things there that stand still:
// one of every kind worfy asks about. Invented names. `since` is in minutes ago.
import type { Ask } from '../../../src/shared/asks/asks'
import type { Ticket } from '../../../src/shared/workflow/types'

type Made = Pick<Ask, 'id' | 'kind' | 'verb' | 'title' | 'text' | 'target'> & Partial<Pick<Ask, 'form' | 'sent'>> & { minutes: number }

const ticket = (num: number, title: string, over: Partial<Ticket>): Ticket => ({
  epic: 'returns', num, slug: `ticket-${num}`, title, statusRaw: 'blocked', state: 'blocked', blockedReason: null, waits: 'owner', blockedRaw: null, blockedNums: [], blockedParsed: true, files: [], filesListed: false, fromBranch: null, ...over,
})
/** Longer than the 300 letters of an Ask: only the Ticket itself has the end. */
const SHELF = 'Where does a parcel stand until somebody opens it? There is one free shelf at the door, where every customer can reach it, and one in the back room, which is locked after six. At the door it is quicker for the shop: 40 parcels come on a Monday. In the back room nothing gets lost, but the driver has to ring first. Say which shelf, and whether the driver gets a key.'

export const TICKETS: readonly Ticket[] = [
  ticket(21, 'A place for the parcels', { question: SHELF, options: ['The shelf at the door', 'The back room, and the driver gets a key (recommended)'] }),
  ticket(22, 'The label printer is plugged in', { action: 'Plug the printer into the computer at the counter and print the test page.' }),
  ticket(23, 'Who writes to the customer', { blockedReason: 'It is not said who writes the mail about a late refund, the shop or the bank.' }),
  ticket(24, 'The colour of the button', { question: 'Which colour has the button?', options: ['Green', 'Blue'] }),
  ticket(25, 'Parcels from abroad', { question: 'Do we take returns from abroad?', options: ['Yes', 'No'] }),
]

const asked = ({ epic, num, title, question, action, blockedReason }: Ticket, minutes: number, over: Partial<Made> = {}): Made => ({
  id: `ticket:${epic}/${num}:answer`, kind: 'ticket', verb: 'Answer', title, text: (question ?? action ?? blockedReason ?? '').slice(0, 300), target: { kind: 'ticket', epic, num }, form: question ? 'question' : action ? 'action' : 'legacy', minutes, ...over,
})
const [shelf, printer, mail, colour, abroad] = TICKETS as [Ticket, Ticket, Ticket, Ticket, Ticket]
/** A question, a step, one of before, one whose answer is sent, and one whose answer nobody wrote down in a day. */
export const TICKET_ASKS: readonly Made[] = [
  asked(shelf, 60 * 30),
  asked(printer, 40),
  asked(mail, 60 * 5),
  asked(colour, 60 * 3, { sent: { at: Date.now() - 60_000, state: 'sent' } }),
  asked(abroad, 60 * 28, { sent: { at: Date.now() - 25 * 60 * 60_000, state: 'not-recorded' } }),
]
/** Of the other computer: between those above. */
export const OTHER_ASKS: readonly Made[] = [asked(ticket(3, 'Folded by hand', { question: 'Who folds the boats on Sunday?', options: ['The club', 'Nobody'] }), 90)]
export const OTHER_TICKETS: readonly Ticket[] = [ticket(3, 'Folded by hand', { question: 'Who folds the boats on Sunday?', options: ['The club', 'Nobody'] })]

const still = { verb: 'Resume' } as const
export const STILL_ASKS: readonly Made[] = [
  { ...still, id: 'run:r1:cut-off', kind: 'run-cut-off', title: 'returns', text: 'Cut off by an Update', target: { kind: 'run', runId: 'r1', epic: 'returns' }, minutes: 80 },
  { ...still, id: 'run:r2:failed', kind: 'run-failed', title: 'prices', text: 'The same Wave came back without progress', target: { kind: 'run', runId: 'r2', epic: 'prices' }, minutes: 70 },
  { ...still, id: 'session:live-photo:error', kind: 'session-error', title: 'The form takes a photo', text: 'The Vendor did not answer: 529 overloaded', target: { kind: 'session', sessionId: 'live-photo' }, minutes: 60 },
  { ...still, id: 'session:live-old:restart', kind: 'session-cut-off', title: 'The basket keeps its goods', text: 'It waited for an answer when worfy quit', target: { kind: 'session', sessionId: 'live-old' }, minutes: 50 },
  { ...still, id: 'ticket:returns/19:side-effects', kind: 'side-effects', title: 'A return is undone', text: 'Calls without a result: git push origin returns/19', target: { kind: 'ticket', epic: 'returns', num: 19 }, minutes: 45 },
  { ...still, id: 'schedule:night:paused', kind: 'schedule-paused', title: 'Every night at two', text: 'Three runs failed: the disk was full', target: { kind: 'view', view: 'schedules', scheduleId: 'night' }, minutes: 30 },
  { id: 'session:live-list:product', kind: 'product-session', verb: 'Answer', title: 'The list of returns', text: 'returns: three ways to sort the list are drawn. Which one do we take?', target: { kind: 'session', sessionId: 'live-list' }, minutes: 20 },
]

/** Of a kind this app does not know: worfy may be newer than the app. */
export const STRANGE_ASK = { id: 'budget:returns', kind: 'budget', verb: 'Decide', title: 'The budget of returns', text: 'The Epic has used 80 % of its share. Raise it to 120 %?', target: { kind: 'budget' }, minutes: 15 } as unknown as Made
