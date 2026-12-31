// One Project of `home.watch` made of what main read of it (worfy-mobile ticket 17): the fields of homeProjectSchema and no
// other, each list cut to HOME_MAX, and the words of others masked as in every answer for a Linked machine (linkedAnswer):
// a chat's by the table of its Session, a Ticket's and a Result's by the detectors of the Project. A text is masked whole
// and cut after: a value cut in two is not found. The Asks come masked from their hub (src/main/asks/linked.ts). What stays
// as it is: the names of the Project, of an Epic and of a Schedule, as in the answers that name them today.
import { needYouCount, askSize, type Ask, type AskVerb } from '../../shared/asks/asks'
import { HOME_MAX, HOME_NOW_MAX, HOME_TITLE_MAX, type HomeChat, type HomeProject, type HomeRun } from '../../shared/ipc/home'
import { summaryLine } from '../../shared/transcript/subagents'
import { linkedAnswer, maskedQuote, type LinkedText, type MaskedSessions } from '../agent/client-events'
import { cutMasked } from '../agent/session/masking'
import { withoutCutWord } from '../layout/linked'

/** The last thing a chat did: a call of a tool with its main argument, or an answer. */
export type ChatStep = { tool: string; argument: string } | { text: string }

/** A chat as main has it, nothing masked. */
export interface ChatFacts extends Omit<HomeChat, 'title' | 'now'> {
  title: string
  step: ChatStep | null
  /** The folder its Session works in. */
  cwd: string
}

/** What main read of a Project, nothing masked but the Asks. */
export interface HomeFacts {
  paused: boolean
  /** Every Ask of the Project, in the order of its list. */
  asks: readonly Ask[]
  run: HomeRun | null
  /** When something last came of the run; null when nothing is known. */
  runAt: number | null
  orchestrator: ChatFacts | null
  chats: readonly ChatFacts[]
  /** The Tickets done, the newest first. */
  finished: HomeProject['finished']
  /** The Results, the newest first. */
  results: HomeProject['results']
  next: HomeProject['next']
}

export const NO_FACTS: HomeFacts = { paused: false, asks: [], run: null, runAt: null, orchestrator: null, chats: [], finished: [], results: [], next: [] }

/** The verbs whose Asks the phone answers; the others wait at the computer. */
const ANSWERED: ReadonlySet<AskVerb> = new Set(['Answer', 'Allow', 'Resume'])

const cut = (text: string, max: number): string => (text.length <= max ? text : `${cutMasked(text, max - 1)}…`)

/** The last line of `text` that says anything, without its Markdown marks. */
function lastLine(text: string): string | null {
  const lines = text.split('\n')
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = summaryLine(lines[at], Infinity)
    if (line !== null) return line
  }
  return null
}

/** What a chat does now, on one line. */
function nowLine(step: ChatStep | null, text: LinkedText): string | null {
  if (step === null) return null
  const line = 'text' in step ? lastLine(text((mask) => mask(step.text))) : `${step.tool}: ${text((mask) => mask(step.argument)).replace(/\s+/g, ' ').trim()}`.replace(/: $/, '')
  return line === null ? null : cut(line, HOME_NOW_MAX)
}

/** The Project `project` of `facts`, as a phone gets it. */
export function homeProjectOf(project: { readonly id: string; readonly name: string; readonly path: string }, facts: HomeFacts, sessions: MaskedSessions): HomeProject {
  return linkedAnswer(sessions, (textsOf) => {
    const ofProject = textsOf({ id: null, cwd: project.path })
    const title = (text: string, by: LinkedText = ofProject): string => cut(by((mask) => maskedQuote(mask, withoutCutWord(text))), HOME_TITLE_MAX)
    const chat = ({ nodeId, sessionId, sdkSessionId, kind, title: named, state, at, tasks, step, cwd }: ChatFacts): HomeChat => {
      const own = textsOf({ id: sessionId ?? sdkSessionId, cwd })
      return { nodeId, sessionId, sdkSessionId, kind, title: title(named, own), state, at, now: nowLine(step, own), tasks }
    }
    const answered = facts.asks.filter(({ verb }) => ANSWERED.has(verb))
    const sizeOf = (verb: AskVerb): number => facts.asks.filter((ask) => ask.verb === verb).reduce((sum, ask) => sum + askSize(ask), 0)
    const live = [...facts.chats].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    const finished = facts.finished.slice(0, HOME_MAX.finished)
    const results = facts.results.slice(0, HOME_MAX.results)
    const moved = [facts.runAt, facts.orchestrator?.at, live[0]?.at, finished[0]?.at, results[0]?.at, ...facts.asks.map(({ since }) => since)].filter((at) => at != null)
    return {
      id: project.id,
      name: project.name,
      path: project.path,
      paused: facts.paused,
      at: moved.length === 0 ? null : Math.max(...moved),
      asks: answered.slice(0, HOME_MAX.asks),
      asksMore: needYouCount(answered.slice(HOME_MAX.asks)),
      counts: { review: sizeOf('Review'), accept: sizeOf('Accept'), waits: needYouCount(facts.asks) },
      run: facts.run === null ? null : { ...facts.run, tickets: facts.run.tickets.slice(0, HOME_MAX.waveTickets).map((ticket) => ({ ...ticket, title: title(ticket.title) })) },
      orchestrator: facts.orchestrator === null ? null : chat(facts.orchestrator),
      live: live.slice(0, HOME_MAX.live).map(chat),
      finished: finished.map((ticket) => ({ ...ticket, title: title(ticket.title) })),
      results: results.map((result) => ({ ...result, title: title(result.title) })),
      next: facts.next.slice(0, HOME_MAX.next),
    }
  })
}

const still = (chat: HomeChat): HomeChat => ({ ...chat, at: null, now: null })

/** `project` without what moves while its chats work (`now`, and when each last moved): two of one are the same Project but for that. */
export const withoutMotion = (project: HomeProject): HomeProject => ({
  ...project,
  at: null,
  orchestrator: project.orchestrator === null ? null : still(project.orchestrator),
  live: project.live.map(still).sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1)),
})
