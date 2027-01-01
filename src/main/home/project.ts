// One Project of `home.watch` made of what main read of it (worfy-mobile ticket 17): the fields of homeProjectSchema and no
// other, each list cut to HOME_MAX, and the words of others masked as in every answer for a Linked machine (linkedAnswer):
// a chat's by the table of its Session, a Ticket's and a Result's by the detectors of the Project. What is masked is the
// thing itself, before it is cut or made one line: a value cut in two, or a password whose key is gone, is not found. The
// Asks come masked from their hub (src/main/asks/linked.ts). What stays as it is: the names of the Project, of an Epic and
// of a Schedule, as in the answers that name them today.
//
// A text of 100,000 characters takes about 10 ms to mask, so a Project is not made in one piece: the windows have their turn
// between its chats.
import { mainArgument } from '../../shared/agent-turn/model'
import { ASK_TEXT_MAX, ASK_TITLE_MAX, needYouCount, askSize, type Ask, type AskVerb } from '../../shared/asks/asks'
import { HOME_MAX, HOME_NOW_MAX, HOME_TITLE_MAX, type HomeChat, type HomeProject, type HomeRun } from '../../shared/ipc/home'
import { summaryLine } from '../../shared/transcript/subagents'
import { linkedAnswer, maskedQuote, type LinkedText, type MaskedSessions } from '../agent/client-events'
import { cutMasked, maskedData } from '../agent/session/masking'
import { withoutCutWord } from '../layout/linked'

/**
 * The last thing a chat did: a call of a tool with its input, or an answer. `input` is undefined and `text` empty for one
 * too long to be masked whole at each answer (steps.ts): that there was one is all that is said of it.
 */
export type ChatStep = { tool: string; input: unknown } | { text: string }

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
  /** They are all there are, read for this answer (`asksRead` of homeProjectSchema). */
  asksRead: boolean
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

export const NO_FACTS: HomeFacts = { paused: false, asks: [], asksRead: false, run: null, runAt: null, orchestrator: null, chats: [], finished: [], results: [], next: [] }

/** The verbs whose Asks the phone answers; the others wait at the computer. */
const ANSWERED: ReadonlySet<AskVerb> = new Set(['Answer', 'Allow', 'Resume'])

/** The most of a title that is read. */
const TITLE_READ = 10_000
/** How much of the end of a title read in part is never shown: a value of several words may be cut there. */
const TITLE_END = 500
/** The most of a masked line whose Markdown marks are looked for: the marks at its start and end are, and HOME_NOW_MAX are shown. */
const LINE_READ = 2_000
/** How long a Project is made before the windows have their turn. */
const TURN_MS = 5

/** `at`, ms since the epoch, when it is a time that can be; null for one before 1970, a slip of a pen, and for none. */
export const knownTime = (at: number | null | undefined): number | null => (at == null || !Number.isFinite(at) || at < 0 ? null : at)

const cut = (text: string, max: number): string => (text.length <= max ? text : `${cutMasked(text, max - 1)}…`)

/** `text` without its last word. */
function withoutLastWord(text: string): string {
  let end = text.length
  while (end > 0 && !/\s/.test(text[end - 1]!)) end -= 1
  return text.slice(0, end)
}

/** A title of someone else's, masked and cut to HOME_TITLE_MAX. Of a very long one the start is read. */
function titleLine(title: string, text: LinkedText): string {
  if (title.length <= TITLE_READ) return cut(text((mask) => maskedQuote(mask, withoutCutWord(title))), HOME_TITLE_MAX)
  return text((mask) => {
    const start = maskedQuote(mask, `${withoutLastWord(title.slice(0, TITLE_READ))}…`)
    return cut(start, Math.min(HOME_TITLE_MAX, Math.max(1, start.length - TITLE_END)))
  })
}

/** The last line of `text` that says anything, without its Markdown marks. */
function lastLine(text: string): string | null {
  const lines = text.split('\n')
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const line = summaryLine(cutMasked(lines[at]!, LINE_READ), Infinity)
    if (line !== null) return line
  }
  return null
}

/** What a chat does now, on one line. A call reads as in the chat: its name and its input are masked, then its argument is taken. */
function nowLine(step: ChatStep | null, text: LinkedText): string | null {
  if (step === null) return null
  const masked = text((mask) => {
    if ('text' in step) return mask(step.text)
    const tool = mask(step.tool)
    const argument = mainArgument(maskedData(step.input, mask)).replace(/\s+/g, ' ').trim()
    return argument === '' ? tool : `${tool}: ${argument}`
  })
  const line = 'text' in step ? lastLine(masked) : masked
  return line === null ? null : cut(line, HOME_NOW_MAX)
}

/** An Ask, masked by its hub; its Ticket or its Session may have a title of any length. */
const askLine = (ask: Ask): Ask => ({ ...ask, title: cut(ask.title, ASK_TITLE_MAX), text: cut(ask.text, ASK_TEXT_MAX), since: knownTime(ask.since) })

/** The Project `project` of `facts`, as a phone gets it. */
export async function homeProjectOf(project: { readonly id: string; readonly name: string; readonly path: string }, facts: HomeFacts, sessions: MaskedSessions): Promise<HomeProject> {
  let from = performance.now()
  /** Runs `make` with the texts of the Project's own, after the windows had their turn when it is due. */
  const piece = async <T>(make: (textsOf: Parameters<Parameters<typeof linkedAnswer>[1]>[0]) => T): Promise<T> => {
    if (performance.now() - from > TURN_MS) {
      await new Promise((next) => setImmediate(next))
      from = performance.now()
    }
    return linkedAnswer(sessions, make)
  }
  /** `items` with their titles masked. */
  const titled = <T extends { title: string }>(items: readonly T[]): Promise<T[]> =>
    piece((textsOf) => {
      const own = textsOf({ id: null, cwd: project.path })
      return items.map((item) => ({ ...item, title: titleLine(item.title, own) }))
    })
  const chat = ({ nodeId, sessionId, sdkSessionId, kind, title, state, at, tasks, step, cwd }: ChatFacts): Promise<HomeChat> =>
    piece((textsOf) => {
      const own = textsOf({ id: sessionId ?? sdkSessionId, cwd })
      return { nodeId, sessionId, sdkSessionId, kind, title: titleLine(title, own), state, at: knownTime(at), now: nowLine(step, own), tasks }
    })
  const answered = facts.asks.filter(({ verb }) => ANSWERED.has(verb))
  const sizeOf = (verb: AskVerb): number => facts.asks.filter((ask) => ask.verb === verb).reduce((sum, ask) => sum + askSize(ask), 0)
  const live = [...facts.chats].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
  const moved = [facts.runAt, facts.orchestrator?.at, live[0]?.at, facts.finished[0]?.at, facts.results[0]?.at, ...facts.asks.map(({ since }) => since)].map(knownTime).filter((at) => at !== null)
  const run = facts.run === null ? null : { ...facts.run, tickets: await titled(facts.run.tickets.slice(0, HOME_MAX.waveTickets)) }
  const [finished, results] = [await titled(facts.finished.slice(0, HOME_MAX.finished)), await titled(facts.results.slice(0, HOME_MAX.results))]
  const orchestrator = facts.orchestrator === null ? null : await chat(facts.orchestrator)
  const chats: HomeChat[] = []
  for (const each of live.slice(0, HOME_MAX.live)) chats.push(await chat(each))
  return {
    id: project.id,
    name: cut(project.name, HOME_TITLE_MAX),
    path: project.path,
    paused: facts.paused,
    at: moved.length === 0 ? null : Math.max(...moved),
    asks: answered.slice(0, HOME_MAX.asks).map(askLine),
    asksMore: needYouCount(answered.slice(HOME_MAX.asks)),
    asksRead: facts.asksRead,
    counts: { review: sizeOf('Review'), accept: sizeOf('Accept'), waits: needYouCount(facts.asks) },
    run,
    orchestrator,
    live: chats,
    finished,
    results,
    next: facts.next.slice(0, HOME_MAX.next),
  }
}

const still = (chat: HomeChat): HomeChat => ({ ...chat, at: null, now: null })

/** `project` without what moves while its chats work (`now`, and when each last moved): two of one are the same Project but for that. */
export const withoutMotion = (project: HomeProject): HomeProject => ({
  ...project,
  at: null,
  orchestrator: project.orchestrator === null ? null : still(project.orchestrator),
  live: project.live.map(still).sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1)),
})
