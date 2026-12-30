// Handlers of `assistantHome.open`, `.steps`, `.do` and `.tell` (src/shared/ipc/assistant-home-view.ts; worfy-assistant-home
// tickets 03 and 07; ADR-0129): what the home of the Assistant gives the other Machine of its pair, and what a click there does
// here. Each asks pairCaller() first, so any other Linked machine is refused; the access level is the link adapter's
// (`open` and `steps` are `read`, `do` is `write`). The screen is that of the section, masked and named for the way out
// (../assistant/home/screen.ts).
//
// - After each change the caller gets the whole screen, SCREEN_SPACING_MS apart at least and one at a time (Client.deliver),
//   the last one at the end; the chat in it only when it is another than it got last. The section looks each minute: a
//   screen it already has does not go.
// - `do` runs the handler of the channel `assistant.<op>` itself, on the input its schema passed, so a click there is a
//   click here. The errors of a handler may quote the chat or a source: through redactSecrets, then by the link adapter
//   through errorTextForLinked.
// - `tell` goes the other way: the home asks the Machine where the Assistant does not work to show a notification.
// - The tab Summary: the caller counts as one window that shows it, until it says it does not, or is gone.
import { NOT_THIS_MACHINE, type AssistantWindow } from '../assistant/window/view'
import { assistantHomeChanged, assistantHomeDo, assistantHomeOpen, assistantHomeSteps, assistantHomeTell, type HomeOp, type SentScreen, type ToldAnswer, type ToldNote } from '../../shared/ipc/assistant-home-view'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, type MaskedSessions } from '../agent/client-events'
import { appAssistantHome } from '../assistant/home/app'
import { pairCaller } from '../assistant/home/caller'
import { channelOf } from '../assistant/home/forward'
import { appSelf } from '../assistant/home/forward-app'
import { outward, turn } from '../assistant/home/ids'
import { isHomeHere, type HomeRecord } from '../assistant/home/record'
import { homeScreen, turnInput, turnScreen } from '../assistant/home/screen'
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
  record(): HomeRecord | null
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

/** What a client of the other Machine got last, and what waits for it. */
interface Follower {
  chat: string | null
  /** The rest of the screen, without what the clock alone changes. */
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
    const client = pairCaller(event, record)
    if (record === null || !isHomeHere(record)) throw new Error(NOT_HERE)
    return client
  }

  /** The screen now, the chat in it only when `follower` has another; null: it has all of it. */
  const screenFor = (follower: Follower): SentScreen | null => {
    const { conversation, ...rest } = linkedAnswer(deps.sessions(), (textsOf) => homeScreen(deps.section(), textsOf))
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
    const record = deps.record()
    // The pair may have ended, be another one, or have its home there, over the same connection.
    if (client.isDestroyed() || record?.partner !== client.machineId || !isHomeHere(record)) return
    rest(client, follower)
    try {
      const screen = screenFor(follower)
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

  const run = async (op: HomeOp, input: unknown, client: LinkSender, context: HandlerContext): Promise<unknown> => {
    const channel = channelOf(op)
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
    const names = outward(deps.self().id)
    if (op === 'start') return { ...answer, projectId: names.project(answer.projectId as string), ...(typeof answer.problem === 'string' ? { problem: redactSecrets(answer.problem) } : {}) }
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
      return screenFor(follower)!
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
        throw new Error(redactSecrets(error instanceof Error ? error.message : String(error)), { cause: error })
      }
    }),
  ]
}

export default assistantHomeViewHandlers({
  self: appSelf,
  record: () => appAssistantHome().record(),
  section: appAssistantWindow,
  sessions: sharedRegistry,
  summary: appAssistantSummary,
  operations: () => assistantModule,
  tell: (note) => appToldHere().tell(note),
}) satisfies HandlerModule
