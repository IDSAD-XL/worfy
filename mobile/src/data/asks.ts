// How the answer to a Ticket, and a press on a thing that stands still, go to the computer, by the channels the window of worfy uses
// (src/renderer/project-panel/NeedsYou.tsx, ResumeAsk.tsx). needs.ts holds each for Undo, sends it once at most and says what
// became of it; here is the way of each, and what its page shows. No React Native here.
//
// The answer to a Ticket is two calls: the message to the Orchestrator, and then the mark that keeps the Ticket out of the list
// until the Orchestrator has recorded it. The first that arrived is never repeated for the sake of the second.
//
// A thing that stood still goes on when the list of the computer has it no more: only then the phone says that it is done. That has to
// be a list of after the press, with all that waits (standsOf of projects.ts).
import { z } from 'zod'
import { type Ask, type TicketForm, ticketForm } from '../../../src/shared/asks/asks'
import { type AnsweredTicket, ticketActionDoneMessage, ticketAnswerMessage } from '../../../src/shared/chat/ticket-answer'
import type { HomeAsk, HomeProjectShown } from '../../../src/shared/home/read'
import { agentSend } from '../../../src/shared/ipc/agent'
import { asksAnswerSent, asksDismissRun } from '../../../src/shared/ipc/asks'
import { autopilotInclude } from '../../../src/shared/ipc/autopilot'
import { sessionsStart, sessionsViews } from '../../../src/shared/ipc/sessions'
import { workflowClose, workflowOpen } from '../../../src/shared/ipc/workflow'
import { NotConnected } from '../link/computers'
import { Unanswered } from '../link/connection'
import { MaybeDone, type Transport } from '../link/transport'
import { tellAutopilot } from './autopilot'
import { type ComputerHome, type HomeStore, NO_HOME } from './home'
import { type AskPlace, askPlace, isClosed, keyOf, NotDone, type Way } from './needs'
import { isSent, standsOf } from './projects'

/** A Ticket that waits for the person, whole: the list of the computer has only the beginning of what it asks. */
export interface TicketShown {
  ticket: AnsweredTicket
  form: TicketForm
  options: string[]
}
export type TicketAnswer = { kind: 'choice' | 'words'; text: string } | { kind: 'done' }

// Of a newer worfy too: a Ticket is found by its two names, and a field that does not read is as if there were none.
const words = z.string().nullable().catch(null).default(null)
const ticketRead = z.object({ epic: z.string(), num: z.number(), title: z.string().catch(''), blockedReason: words, question: words, action: words, options: z.array(z.string()).catch([]).default([]) })
const workflowRead = { ...workflowOpen, output: z.object({ tickets: z.array(z.unknown()), error: z.object({ message: z.string() }).nullable().catch(null) }) }

/** Reads one Ticket. No channel gives one alone, so all of the Project come, and the phone hears no more of them. null: it is not there. */
export async function readTicket(transport: Transport, computer: string, root: string, epic: string, num: number): Promise<TicketShown | null> {
  // Given back in every end: a computer that answered too late, or in words this app does not know, tells the phone all the same.
  const { tickets, error } = await transport.call(computer, workflowRead, { root }).finally(() => void transport.call(computer, workflowClose, { root }).catch(() => undefined))
  if (error !== null) throw new Error(error.message)
  for (const each of tickets) {
    const read = ticketRead.safeParse(each)
    if (!read.success || read.data.epic !== epic || read.data.num !== num) continue
    const { options, ...ticket } = read.data
    const form = ticketForm(ticket)
    return { ticket, form, options: form === 'question' ? options : [] }
  }
  return null
}

export type ResumeAct = 'resume' | 'discard' | 'start' | 'dismiss' | 'message' | 'continue' | 'include'
export interface ResumeShown {
  title: string
  /** What the text of the Ask is, before it. */
  label: string
  /** What to know before a press. */
  note: string
  /** `message` is a field and its Send. */
  acts: { act: ResumeAct; title: string; note: string; look: 'fill' | 'plain' | 'critical' }[]
}

/** The page of a thing that stands still. `computer`: its name. */
export function resumeShown({ kind, target }: Ask, computer: string): ResumeShown {
  const epic = target.kind === 'run' ? target.epic : ''
  const over = epic === '' ? '' : ` in \u201c${epic}\u201d`
  switch (kind) {
    case 'run-cut-off':
      return {
        title: `Autopilot was cut off${over}`, label: '', note: '',
        acts: [
          { act: 'resume', title: 'Resume', note: 'It goes on where it was', look: 'fill' },
          { act: 'discard', title: 'Discard', note: 'The run ends here, and what is ready stays', look: 'critical' },
        ],
      }
    case 'run-failed':
      return {
        title: `Autopilot stopped${over}`, label: '', note: '',
        acts: [
          // Without an Epic there is nothing to start again.
          ...(epic === '' ? [] : [{ act: 'start', title: 'Start again', note: `All that is left of the Epic, in the default run mode of ${computer}`, look: 'fill' } as const]),
          { act: 'dismiss', title: 'Dismiss', note: 'It stays stopped, and leaves the list', look: 'plain' },
        ],
      }
    case 'session-error':
      return { title: 'This chat ended in an error', label: 'Error', note: 'Your next message goes on with the chat.', acts: [{ act: 'message', title: 'Send', note: '', look: 'fill' }] }
    case 'session-cut-off':
      return { title: 'A restart cut this chat off', label: 'Not continued by worfy', note: '', acts: [{ act: 'continue', title: 'Continue', note: 'It goes on where it was', look: 'fill' }] }
    case 'side-effects':
      return { title: 'A Ticket was left to you', label: '', note: 'Nobody knows whether these calls were done. Look at that first: after your press the run takes the Ticket up again.', acts: [{ act: 'include', title: 'Checked, include', note: '', look: 'fill' }] }
    default:
      return { title: '', label: '', note: '', acts: [] }
  }
}

const started = { ...sessionsStart, output: z.unknown() }
const views = { ...sessionsViews, output: z.object({ views: z.array(z.unknown()) }) }
const viewRead = z.object({ nodeId: z.string().min(1), sessionId: z.string(), sdkSessionId: z.string().nullable().catch(null) })
/** Of the answer only whether the Ticket is still left out, and why. */
const included = { ...autopilotInclude, output: z.object({ message: z.string().nullable().catch(null), unknownSideEffects: z.array(z.object({ epic: z.string(), ticket: z.number() })).catch([]).default([]) }) }

/** Whether a run goes on: an answer must not start its Ticket in the middle of it. */
export const isRunning = ({ run }: HomeProjectShown): boolean => run !== null && run.status !== 'stopped'

const NOT_KNOWN = 'does not have it now, and does not say whether it still waits.'
/** Of a thing that is missing in the list of `computer` and may wait there all the same. */
export const unsureWords = (computer: string, asksMore: number): string =>
  asksMore > 0 ? `The list of ${computer} has only the first things that wait, and this is not among them now. It may still wait there.` : `The list of ${computer} ${NOT_KNOWN}`

/** `settle`: so long the list of the computer may take to show what was done. */
export function createWays({ transport, home, nameOf, settle = 15_000 }: { transport: Transport; home: Pick<HomeStore, 'get' | 'subscribe'>; nameOf: (computer: string) => string; settle?: number }) {
  /** The thing in the list the phone has now, with its Project. */
  function here(place: AskPlace): { project: HomeProjectShown | undefined; ask: HomeAsk | undefined } {
    const project = (home.get().get(place.computer) ?? NO_HOME).projects?.find(({ id }) => id === place.project)
    return { project, ask: project?.asks.find((one) => keyOf(askPlace(place.computer, place.project, one)) === keyOf(place)) }
  }
  /** The computer tells the phone every change of its list, so the list is asked and not the computer. */
  const waits = (place: AskPlace) => async (): Promise<boolean> => {
    const { fresh, problem } = home.get().get(place.computer) ?? NO_HOME
    if (!fresh) throw problem === '' ? new NotConnected('No connection') : new NotDone(`Not sent: ${problem}`)
    const { project, ask } = here(place)
    if (project === undefined || standsOf(project, ask !== undefined, false) === 'unsure') throw new NotDone(`Not sent: the list of ${nameOf(place.computer)} ${NOT_KNOWN}`)
    return ask !== undefined && !isSent(ask)
  }

  /** Resolves once a list of after `before` says that the thing is gone; false when none did in time. */
  const goes = (place: AskPlace, before: ComputerHome | undefined): Promise<boolean> =>
    new Promise((done) => {
      const end = (went: boolean): void => {
        stop()
        clearTimeout(timer)
        done(went)
      }
      const look = (): void => {
        const now = home.get().get(place.computer)
        const { project, ask } = here(place)
        if (now !== before && now?.fresh === true && project !== undefined && standsOf(project, ask !== undefined, false) === 'gone') end(true)
      }
      const stop = home.subscribe(look)
      const timer = setTimeout(() => end(false), settle)
      look()
    })

  async function send(computer: string, sessionId: string, text: string, closed: string): Promise<void> {
    try {
      await transport.call(computer, { ...agentSend, output: z.unknown() }, { sessionId, text, attachments: [] })
    } catch (error) {
      throw isClosed(error, sessionId) ? new NotDone(closed) : error
    }
  }

  async function press(place: AskPlace, { target }: Ask, act: ResumeAct, text: string): Promise<void> {
    const { computer, project: projectId } = place
    if (act === 'resume' || act === 'discard' || act === 'start') {
      const problem = await tellAutopilot(transport, computer, projectId, act, target.kind === 'run' ? target.epic : '')
      if (problem !== '') throw new NotDone(problem)
    } else if (target.kind === 'run') await transport.call(computer, asksDismissRun, { projectId, runId: target.runId })
    else if (target.kind === 'ticket') {
      const { message, unknownSideEffects } = await transport.call(computer, included, { projectId, epic: target.epic, ticket: target.num })
      // As the window reads it (ResumeAsk.tsx). Without a reason the list says how it is.
      if (message !== null && unknownSideEffects.some(({ epic, ticket }) => epic === target.epic && ticket === target.num)) throw new NotDone(message)
    }
    else if (target.kind === 'session' && act === 'message') await send(computer, target.sessionId, text, `Not sent: this chat is closed. Open it on ${nameOf(computer)}.`)
    else if (target.kind === 'session') {
      // Not `sessions.resume`: that would leave behind the message worfy kept over the restart (src/main/agent/node-sessions.ts).
      const all = (await transport.call(computer, views, { projectId })).views.flatMap((each) => viewRead.safeParse(each).data ?? [])
      const node = all.find(({ sessionId, sdkSessionId }) => sessionId === target.sessionId || sdkSessionId === target.sessionId)
      if (node === undefined) throw new NotDone(`${nameOf(computer)} does not find this chat any more. Look there.`)
      await transport.call(computer, started, { projectId, nodeId: node.nodeId })
    }
  }

  return {
    ticket(place: AskPlace, { ticket }: Pick<TicketShown, 'ticket'>, answer: TicketAnswer): Way {
      const { computer, project: projectId } = place
      const none = (): string => `Not sent: the Orchestrator is not running. Open it on ${nameOf(computer)} and answer again.`
      return {
        waits: waits(place),
        again: 'Answer again',
        look: 'The chat of the Orchestrator shows it.',
        async tell() {
          const { project } = here(place)
          const orchestrator = project?.orchestrator?.sessionId ?? null
          if (project === undefined || orchestrator === null) throw new NotDone(none())
          const running = isRunning(project)
          await send(computer, orchestrator, answer.kind === 'done' ? ticketActionDoneMessage(ticket, running) : ticketAnswerMessage(ticket, answer.text, running, answer.kind), none())
          try {
            await transport.call(computer, asksAnswerSent, { projectId, epic: ticket.epic, num: ticket.num })
            return { counts: true, note: 'The Orchestrator records it in the Ticket.' }
          } catch (error) {
            const why = error instanceof NotConnected || error instanceof Unanswered || error instanceof MaybeDone ? 'the connection was lost' : (error as Error).message
            return { counts: true, note: `The answer went to the Orchestrator, but ${nameOf(computer)} did not keep that it is sent: ${why}. It stays in the list until the Orchestrator has recorded it, and the phone does not send it twice.` }
          }
        },
      }
    },
    /** `text`: the message of `message`. */
    resume(place: AskPlace, ask: Ask, act: ResumeAct, text = ''): Way {
      const name = nameOf(place.computer)
      return {
        waits: waits(place),
        again: 'Press again',
        look: `The list of ${name} shows it once it is connected.`,
        async tell() {
          const before = home.get().get(place.computer)
          await press(place, ask, act, text)
          return (await goes(place, before)) ? { counts: true } : { counts: true, taken: `${name} took it, and the phone has no list yet that shows it done. Look there before you press again.` }
        },
      }
    },
  }
}
