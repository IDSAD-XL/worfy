// Handlers of `assistantHome.open`, `.steps`, `.do` and `.tell` (src/shared/ipc/assistant-home-view.ts; worfy-assistant-home
// tickets 03 and 07; ADR-0129): what the home of the Assistant gives the other Machine of its pair, and what a click there does
// here. The first three are open to a phone with Full access too, with a pair or without one (worfy-mobile ticket 07):
// screenCaller() says who may, and any other Linked machine is refused; `tell` is the pair's alone. The access level is the
// link adapter's (`open` and `steps` are `read`, `do` is `write`). The screen is that of the section, masked and named for
// the way out (../assistant/home/screen.ts).
//
// - After each change the caller gets the whole screen, SCREEN_SPACING_MS apart at least and one at a time (Client.deliver),
//   the last one at the end; the chat in it only when it is another than it got last. The section looks each minute: a
//   screen it already has does not go.
// - `do` runs the handler of the channel `assistant.<op>` itself, on the input its schema passed, so a click there is a
//   click here. The errors of a handler may quote the chat or a source: through redactSecrets, then by the link adapter
//   through errorTextForLinked. To a phone they go without the paths of this computer (withoutPaths).
// - A phone does what SCREEN_OPS lists. It gets the questions of the chat themselves and answers them; the other Machine of
//   the pair gets their number. The first answer counts, whoever gave it; one that comes later hears ALREADY_ANSWERED.
// - Where the Assistant does not work, a phone is told where it does, or that it is still on its way there, as far as this
//   Machine knows of a move (appMoving). One that looks meanwhile hears each of these once.
// - `tell` goes the other way: the home asks the Machine where the Assistant does not work to show a notification.
// - The tab Summary: the caller counts as one window that shows it, until it says it does not, or is gone.
import { NOT_THIS_MACHINE, type AssistantWindow } from '../assistant/window/view'
import { assistantAnswer } from '../../shared/ipc/assistant'
import { ALREADY_ANSWERED, assistantHomeChanged, assistantHomeDo, assistantHomeOpen, assistantHomeSteps, assistantHomeTell, movesTo, SCREEN_OPS, worksOn, type HomeOp, type ScreenOp, type SentScreen, type ToldAnswer, type ToldNote } from '../../shared/ipc/assistant-home-view'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, type MaskedSessions } from '../agent/client-events'
import { appAssistantHome, appMoving, type Moving } from '../assistant/home/app'
import { NOT_ON_A_PHONE, pairCaller, screenCaller } from '../assistant/home/caller'
import { channelOf } from '../assistant/home/forward'
import { appSelf } from '../assistant/home/forward-app'
import { outward, turn } from '../assistant/home/ids'
import { appLinkTo } from '../assistant/home/joined-app'
import { isHomeHere, type HomeRecord } from '../assistant/home/record'
import { homeScreen, turnInput, turnScreen, withoutPaths } from '../assistant/home/screen'
import { hiddenIn, hiddenRefusal } from '../assistant/home/start-there'
import { appAssistantSummary } from '../assistant/summary/app'
import type { SummaryTeller } from '../assistant/summary/teller'
import { appAssistantWindow, appToldHere } from '../assistant/window/app'
import { bareStrip } from '../assistant/window/steps'
import type { LinkSender } from '../link/ipc-adapter'
import assistantModule from './assistant'
import { defineHandler, emit, type HandlerContext, type HandlerModule } from './index'

/** The least time between two screens sent to one client, in ms. */
export const SCREEN_SPACING_MS = 1_000

/** The Assistant works on the Machine that asks, or on its way there. */
export const NOT_HERE = 'The Assistant does not work on this Machine'
/** The Machine that asks for a notification is not the home. */
export const NOT_FROM_HOME = 'Only the Machine where the Assistant works tells of its items'

export interface AssistantHomeViewDeps {
  /** This Machine. */
  self(): { id: string; name: string }
  /** The name of a Linked machine. */
  nameOf(machineId: string): string
  record(): HomeRecord | null
  /** The move under way; null: none is. */
  moving(): Moving | null
  section(): AssistantWindow
  sessions(): MaskedSessions
  summary(): Pick<SummaryTeller, 'open' | 'close' | 'again'> | null
  /** The handlers of `assistant.*`. */
  operations(): HandlerModule
  /** Shows a notification of the home here, or says why not (../assistant/home/tell.ts). */
  tell(note: ToldNote): Promise<ToldAnswer>
  /** Runs `run` once after `ms`; answers the function that cancels it. A timer that does not hold the process, unless given. */
  later?(run: () => void, ms: number): () => void
}

/** Where the Assistant is when it does not work here, as a phone hears it. */
type Away = Required<Pick<SentScreen, 'elsewhere'>> & Pick<SentScreen, 'moving'>

/** What a client of the other Machine, or of a phone, got last, and what waits for it. */
interface Follower {
  chat: string | null
  /** The rest of the screen, without what the clock alone changes; or, for a phone, where the Assistant works. */
  rest: string | null
  /** Cancels the pause after a screen; null: none. */
  pause: (() => void) | null
  /** A screen is on its way out of this process. */
  leaving: boolean
  dirty: boolean
}

const laterByTimeout = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

/** One count for every client: a later screen has a higher number over any connection of this process. */
let sent = 0

export function assistantHomeViewHandlers(deps: AssistantHomeViewDeps): HandlerModule {
  const followers = new WeakMap<LinkSender, Follower>()

  const caller = (event: HandlerContext['event']): LinkSender => {
    const record = deps.record()
    const client = screenCaller(event, record, deps.self().name)
    if (record !== null && !isHomeHere(record)) throw new Error(client.isPhone ? awayWords(awayBy(record)) : NOT_HERE)
    return client
  }

  /** The words of an error, as `client` hears them. */
  const errorFor = (client: LinkSender, words: string): string => (client.isPhone ? withoutPaths(redactSecrets(words)) : redactSecrets(words))

  /** What a phone hears of an Assistant that does not work here by `record`. A move that hangs may name the other computer as well as this one. */
  const awayBy = (record: HomeRecord): Away => {
    const moving = deps.moving()
    if (moving === null) return { elsewhere: deps.nameOf(record.partner) }
    return {
      elsewhere: moving.to === 'here' ? deps.self().name : deps.nameOf(record.partner),
      moving: moving.problem === null ? {} : { reason: withoutPaths(redactSecrets(moving.problem)) },
    }
  }
  const awayWords = ({ elsewhere, moving }: Away): string => (moving === undefined ? worksOn(elsewhere) : movesTo(elsewhere, moving.reason))

  /** What a change sends `client`: the screen, or where the Assistant is; null: nothing. */
  const goesTo = (client: LinkSender): 'screen' | Away | null => {
    const record = deps.record()
    const here = record === null || isHomeHere(record)
    // It was a computer when it asked, and may only read.
    if (client.isPhone) return client.readOnly ? null : here ? 'screen' : awayBy(record)
    // The pair may have ended, be another one, or have its home there, over the same connection.
    return record?.partner === client.machineId && here ? 'screen' : null
  }

  /**
   * Where the Assistant is now, once; null: `follower` knows. Of the screen it had it keeps nothing, so its tab Summary is
   * open here no more: a `close` would be refused, and the text be written for nobody after the return.
   */
  const awayFor = (client: LinkSender, follower: Follower, away: Away): SentScreen | null => {
    const rest = JSON.stringify(away)
    if (rest === follower.rest) return null
    Object.assign(follower, { chat: null, rest })
    deps.summary()?.close(client)
    return { n: ++sent, screen: null, ...away }
  }

  /** The screen now, the chat in it only when `follower` has another; null: it has all of it. */
  const screenFor = (client: LinkSender, follower: Follower): SentScreen | null => {
    const { conversation, ...rest } = linkedAnswer(deps.sessions(), (textsOf) => homeScreen(deps.section(), textsOf, client.isPhone ? 'phone' : 'pair'))
    const chat = JSON.stringify(conversation)
    // Its hour moves with each minute, and the other Machine counts it itself (HomeForward.view).
    const now = JSON.stringify({ ...rest, summary: { ...rest.summary, since: 0 } })
    const news = chat !== follower.chat
    if (!news && now === follower.rest) return null
    Object.assign(follower, { chat, rest: now })
    return { n: ++sent, screen: turnScreen(news ? { ...rest, conversation } : rest, outward(deps.self().id)) }
  }

  const rest = (client: LinkSender, follower: Follower): void => {
    follower.dirty = false
    follower.pause = (deps.later ?? laterByTimeout)(() => {
      follower.pause = null
      next(client, follower)
    }, SCREEN_SPACING_MS)
  }

  /** Sends what changed meanwhile, once the pause is over and the screen before is out: a slow link gets the last one, not each. */
  const next = (client: LinkSender, follower: Follower): void => {
    if (follower.dirty && follower.pause === null && !follower.leaving) send(client, follower)
  }

  const send = (client: LinkSender, follower: Follower): void => {
    const goes = client.isDestroyed() ? null : goesTo(client)
    if (goes === null) return
    rest(client, follower)
    try {
      const screen = goes === 'screen' ? screenFor(client, follower) : awayFor(client, follower, goes)
      if (screen === null) return
      let fits = true
      follower.leaving = true
      const out = (): void => {
        follower.leaving = false
        next(client, follower)
      }
      emit({ send: (channel, payload) => (fits = client.deliver(channel, payload, out)) }, assistantHomeChanged, screen)
      if (!fits) throw new Error('it is too large for the connection')
    } catch (error) {
      // What was in it may not have gone.
      Object.assign(follower, { chat: null, rest: null, leaving: false })
      console.warn('[assistant] the screen was not sent to the other Machine', error)
    }
  }

  const follow = (client: LinkSender): Follower => {
    const known = followers.get(client)
    if (known !== undefined) return known
    const follower: Follower = { chat: null, rest: null, pause: null, leaving: false, dirty: false }
    followers.set(client, follower)
    if (client.isDestroyed()) return follower
    const unsubscribe = deps.section().subscribe(() => {
      follower.dirty = true
      next(client, follower)
    })
    client.once('destroyed', () => {
      unsubscribe()
      follower.pause?.()
      deps.summary()?.close(client)
    })
    return follower
  }

  /** The names of this Machine for the ids of a click there: of what the other Machine was shown, an item that is gone from the list by a line of the journal too. */
  const named = (partner: string) => {
    const { items, lines } = deps.section().sources({ shared: true })
    return turn({ from: partner, to: deps.self().id, items: [...lines.map((line) => ({ id: line.item, revision: '' })), ...items] })
  }

  const run = async (op: HomeOp | ScreenOp, input: unknown, client: LinkSender, context: HandlerContext): Promise<unknown> => {
    if (client.isPhone && !(SCREEN_OPS as readonly string[]).includes(op)) throw new Error(NOT_ON_A_PHONE)
    // What the chat may do is allowed on the Machine it does it on, or from the person's phone.
    if (!client.isPhone && op === 'answer') throw new Error(`Answer this on ${deps.self().name}`)
    const channel = op === 'answer' ? assistantAnswer : channelOf(op)
    const parsed = channel.input.safeParse(input)
    if (!parsed.success) throw new Error('invalid input')
    const turned = turnInput(op, parsed.data, named(client.machineId))
    if (op === 'summary') {
      const { op: what } = turned as { op: 'open' | 'close' | 'again' }
      follow(client)
      if (what === 'again') deps.summary()?.again()
      else deps.summary()?.[what](client)
      return {}
    }
    if (op === 'start') {
      const { projectId, text } = turned as { projectId: string; text: string }
      const project = deps.section().sources({ shared: true }).projects.find((each) => each.id === projectId)
      if (project === undefined) throw new Error(NOT_THIS_MACHINE)
      // The user read the text as it went there: with the names of its hidden values.
      if (project.machine === undefined && hiddenIn(text)) throw new Error(hiddenRefusal(deps.self().name))
    }
    const handler = deps.operations().find((each) => each.channel.name === channel.name)
    if (handler === undefined) throw new Error(`${channel.name} has no handler`)
    const answer = channel.output.parse(await handler.handle(turned, context)) as Record<string, unknown>
    if (op === 'answer' && answer.answered !== true) throw new Error(ALREADY_ANSWERED)
    const names = outward(deps.self().id)
    if (op === 'start') return { ...answer, projectId: names.project(answer.projectId as string), ...(typeof answer.problem === 'string' ? { problem: errorFor(client, answer.problem) } : {}) }
    const rule = op === 'rate' ? (answer.rule as { id: string; text: string } | null) : null
    return rule === null ? answer : { rule: { id: rule.id, text: redactSecrets(rule.text) } }
  }

  return [
    defineHandler(assistantHomeOpen, (_input, { event }) => {
      const client = caller(event)
      const follower = follow(client)
      // Whole: the caller asks when it has nothing, or does not know what it has.
      Object.assign(follower, { chat: null, rest: null })
      follower.pause?.()
      rest(client, follower)
      return screenFor(client, follower)!
    }),
    defineHandler(assistantHomeSteps, async ({ messageIds, index }, { event }) => {
      caller(event)
      return { strips: (await deps.section().stepsOf(messageIds, index)).map(bareStrip) }
    }),
    defineHandler(assistantHomeTell, (note, { event }) => {
      const record = deps.record()
      pairCaller(event, record)
      if (isHomeHere(record!)) throw new Error(NOT_FROM_HOME)
      return deps.tell(note)
    }),
    defineHandler(assistantHomeDo, async ({ op, input }, context) => {
      const client = caller(context.event)
      try {
        return { value: await run(op, input, client, context) }
      } catch (error) {
        throw new Error(errorFor(client, error instanceof Error ? error.message : String(error)), { cause: error })
      }
    }),
  ]
}

export default assistantHomeViewHandlers({
  self: appSelf,
  nameOf: (machineId) => appLinkTo(machineId).name,
  record: () => appAssistantHome().record(),
  moving: appMoving,
  section: appAssistantWindow,
  sessions: sharedRegistry,
  summary: appAssistantSummary,
  operations: () => assistantModule,
  tell: (note) => appToldHere().tell(note),
}) satisfies HandlerModule
