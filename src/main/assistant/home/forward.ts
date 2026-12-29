// The Assistant's screen on the Machine of a pair where it does not work (worfy-assistant-home ticket 03; ADR-0129): the
// screen of the home over `assistantHome.open` and `.changed`, and every click over `assistantHome.do`.
//
// - The screen is asked for once per connection (RemoteCalls, `epoch`): with it goes what the home subscribed. It comes with
//   a number that grows, so one that comes late undoes nothing. The chat comes only when it changed (screen.ts, SentScreen).
// - Main parses the screen itself: one it does not know says which Machine to update and keeps the window whole. The next
//   one it knows has it asked for anew, whole, for the chat went with the other.
// - Without the screen the view holds the items of this Machine alone, from its own attention core, and why: `trouble`.
// - Nothing is asked twice: a click whose answer the link lost says so, and what became of it comes with the next screen.
// - A window shows the tab Summary: the home is told once for all of them, and again over a new connection.
import type { z } from 'zod'
import type { AttentionItem } from '../../../shared/assistant/attention'
import { NO_OFFER } from '../../../shared/assistant/intro'
import type { AssistantView, HomeTrouble, HomeView, OpenTarget, StartedView } from '../../../shared/assistant/window'
import * as assistantChannels from '../../../shared/ipc/assistant'
import { homeScreenSchema, assistantHomeDo, assistantHomeOpen, assistantHomeSteps, type HomeOp, type HomeScreen, type SentScreen } from '../../../shared/ipc/assistant-home-view'
import { shownReason, type InvokeChannel, type IpcResult } from '../../../shared/ipc/channels'
import type { AccessLevel } from '../../../shared/ipc/link'
import { LINK_LOST_ANSWER, MAY_HAVE_BEEN_SENT } from '../../../shared/ipc/linked'
import { isForeign, outward, turn } from './ids'
import { turnInput, turnScreen } from './screen'
import { MAY_HAVE_BEEN_STARTED } from './start-there'

/** How long after a screen that did not come it is asked for again, in ms, unless the link changes sooner. */
export const OPEN_RETRY_MS = 10_000

export interface HomeLinkState {
  name: string
  online: boolean
  access: AccessLevel
  /** Changes when what was subscribed to there is gone (RemoteCalls). */
  epoch: number
  /** The build of its worfy, from its `hello`; absent while it is offline. */
  build?: string | undefined
}

export interface HomeForwardDeps {
  /** The pair, seen from this Machine: the other Machine, and whether the Assistant works here; null: none. `moving`: it is on its way (HomeMove.moving). */
  pair(): { partner: string; here: boolean; moving: { to: 'here' | 'there'; problem: string | null } | null } | null
  /** This Machine. */
  self(): { id: string; name: string; build: string }
  link(machineId: string): HomeLinkState
  /** Calls a channel there; never rejects (RemoteCalls.call). */
  call(machineId: string, channel: string, input?: unknown): Promise<IpcResult<unknown>>
  /** The items of this Machine's own core. */
  items(): readonly AttentionItem[]
  /** Where Open leads for one of them. */
  openOf(item: AttentionItem): OpenTarget | null
  /** Whether the Canvas of a Project of this Machine still has the Node, archived or not. */
  hasNode(projectId: string, nodeId: string): boolean
  /** The Assistant works here: when the items of the other Machine were last read. */
  knownAt(): number | null
  /** The Projects of the other Machine, by their names here, whose items it could not read then. */
  notRead?(): readonly string[]
  /** Runs `run` once after `ms`; answers the function that cancels it. A timer that does not hold the process, unless given. */
  later?(run: () => void, ms: number): () => void
  log?(message: string): void
}

const CHANNELS: Readonly<Record<HomeOp, InvokeChannel>> = {
  item: assistantChannels.assistantItem,
  snooze: assistantChannels.assistantSnooze,
  rate: assistantChannels.assistantRate,
  forgetRule: assistantChannels.assistantForgetRule,
  dismissProposal: assistantChannels.assistantDismissProposal,
  start: assistantChannels.assistantStart,
  send: assistantChannels.assistantSend,
  newChat: assistantChannels.assistantNewChat,
  stop: assistantChannels.assistantStop,
  unsend: assistantChannels.assistantUnsend,
  shown: assistantChannels.assistantShown,
  cardClosed: assistantChannels.assistantCardClosed,
  apply: assistantChannels.assistantApply,
  undo: assistantChannels.assistantUndo,
  summary: assistantChannels.assistantSummary,
}
/** The channel `assistant.<op>`, whose schemas hold the input and the answer of the operation on both Machines. */
export const channelOf = (op: HomeOp): InvokeChannel => CHANNELS[op]

/** What a channel answers for one its worfy does not have (src/main/link/ipc-adapter.ts, notOpenRefusal). */
const NOT_OPEN = /: not open to Linked machines$/
/** What `assistantHome.do` answers for an `op` it does not know (src/main/ipc/index.ts). */
const UNKNOWN_INPUT = /: invalid input\b/
/** RemoteCalls: the answer does not fit the channel. */
const OUTSIDE = / answered outside the contract$/

const laterByTimeout = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

const numbersOf = (build: string | undefined): number[] | null => /^(\d+)\.(\d+)\.(\d+)/.exec(build ?? '')?.slice(1).map(Number) ?? null

/** Which of the two Machines has the older worfy, by the versions they say; both when that does not tell. */
export function olderOf(home: { name: string; build?: string | undefined }, self: { name: string; build: string }): string[] {
  const [there, here] = [numbersOf(home.build), numbersOf(self.build)]
  if (there === null || here === null) return [home.name, self.name]
  const at = there.findIndex((part, index) => part !== here[index])
  return at === -1 ? [home.name, self.name] : [there[at]! < here[at]! ? home.name : self.name]
}

/** What a click says when the link lost its answer. */
const lostText = (op: HomeOp, reason: string): string => (op === 'send' ? MAY_HAVE_BEEN_SENT : op === 'start' ? MAY_HAVE_BEEN_STARTED : `${reason}. The change may have been made all the same`)

export class HomeForward {
  private screen: HomeScreen | null = null
  private chat: AssistantView['conversation'] = []
  /** The numbers of the last screen and of the last chat taken. */
  private taken = { screen: 0, chat: 0 }
  /** The number of the last screen this worfy did not know: a chat in it is lost, and the home does not send it again by itself. */
  private lost = 0
  /** Without a pair, or as its home: what of the pair and the link the listeners were last told of. */
  private known = 'null'
  private problem: HomeTrouble | null = null
  /** The home and the epoch the screen was asked for over; null: ask. */
  private asked: { home: string; epoch: number } | null = null
  private cancelRetry: (() => void) | null = null
  private readonly watchers = new Set<unknown>()
  /** The epoch in which the home was told that the tab Summary is shown here, until it took that none is; null: it counts nobody. */
  private counted: number | null = null
  private readonly listeners = new Set<() => void>()
  private readonly log: (message: string) => void

  constructor(private readonly deps: HomeForwardDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The Machine where the Assistant works when it is not this one; null: this one, or there is no pair. */
  home(): { id: string; name: string } | null {
    const pair = this.deps.pair()
    return pair === null || pair.here ? null : { id: pair.partner, name: this.deps.link(pair.partner).name }
  }

  /** Told after each change of what view() makes of the section's; answers the function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** The link, the pair or a minute went on: asks for the screen when it is not on its way over this connection. */
  look(): void {
    const home = this.home()
    const known = this.pairNow()
    if (home === null) {
      this.forget()
      // The view here is the section's own, but for `home`: only a change of that is news.
      if (known === this.known) return
      this.known = known
      return this.tell()
    }
    this.known = known
    const { online, access, epoch } = this.deps.link(home.id)
    // On its way: the Machine it goes to works with it only once it has the record, and says so.
    if (!online || access === 'off' || this.trouble()?.kind === 'moving') this.asked = null
    else if (this.asked?.home !== home.id || this.asked.epoch !== epoch) void this.open(home.id, epoch)
    this.tell()
  }

  private pairNow(): string {
    const pair = this.deps.pair()
    return JSON.stringify(pair === null ? null : [pair, this.deps.link(pair.partner)])
  }

  /** The home sent a screen. After those this worfy did not know it is asked for whole again, for a chat they may have had. */
  changedThere(machineId: string, sent: SentScreen): void {
    if (machineId !== this.home()?.id) return
    this.take(sent)
    if (this.problem === null && this.lost > this.taken.chat) this.asked = null
    this.look()
  }

  /** What the window draws: `own`, the view of this Machine's section, without a pair; with one, says so in `home`. */
  view(own: AssistantView): AssistantView {
    const pair = this.deps.pair()
    if (pair === null) return own
    const { name, online, access } = this.deps.link(pair.partner)
    const home: HomeView = { here: pair.here, machine: { id: pair.partner, name }, online, access }
    if (pair.here) {
      const knownAt = this.deps.knownAt()
      const notRead = this.deps.notRead?.() ?? []
      return { ...own, home: { ...home, ...(knownAt === null ? {} : { knownAt }), ...(notRead.length === 0 ? {} : { notRead: [...notRead] }) } }
    }
    const trouble = this.trouble()
    // Unless they are on their way from here, the messages of no Project are of the Assistant this Machine had before the
    // pair: they wait until the home has confirmed it, and go then.
    const mine = pair.moving?.to === 'there' ? own.items : own.items.filter((item) => item.outside === null || item.projectId !== null)
    if (trouble !== null || this.screen === null) return { ...own, items: mine, on: false, snoozed: [], hidden: [], proposals: [], journal: [], conversation: [], offer: { ...NO_OFFER }, home: { ...home, trouble: trouble ?? { kind: 'reading' } } }
    const items = this.deps.items()
    const byId = new Map(items.map((item) => [item.id, item]))
    const turned = turnScreen(this.screen, turn({ from: pair.partner, to: this.deps.self().id, items }))
    /** The home does not know that a Session on a Canvas of this Machine was deleted: this Canvas does. */
    const standing = <T extends { started?: StartedView | undefined }>(card: T): T => {
      const open = card.started?.open
      if (open?.kind !== 'session' || isForeign(open.projectId) || this.deps.hasNode(open.projectId, open.nodeId)) return card
      const left = { ...card }
      delete left.started
      return left
    }
    const here = (card: AssistantView['items'][number]): AssistantView['items'][number] => {
      const item = standing(card)
      const mine = byId.get(item.id)
      if (mine === undefined) return item
      // An item of this Machine: it can always be asked, and it knows where its Session stands.
      const known = { ...item, open: this.deps.openOf(mine) }
      delete known.unavailable
      return known
    }
    return {
      ...turned,
      items: turned.items.map(here),
      snoozed: turned.snoozed.map(here),
      hidden: turned.hidden.map(({ item, rule }) => ({ item: here(item), rule })),
      proposals: turned.proposals.map(standing),
      conversation: this.chat,
      // By this clock: the home sends no screen for a minute that went by.
      summary: { ...turned.summary, since: own.summary.since },
      linked: own.linked,
      offer: { ...NO_OFFER },
      home,
    }
  }

  /** Why the home's screen is not shown; null: it is. */
  trouble(): HomeTrouble | null {
    const pair = this.deps.pair()
    if (pair === null || pair.here) return null
    const { online, access } = this.deps.link(pair.partner)
    if (pair.moving !== null) return { kind: 'moving', ...(pair.moving.to === 'here' ? { here: true } : {}), ...(pair.moving.problem === null ? {} : { reason: pair.moving.problem }) }
    if (!online) return { kind: 'offline' }
    if (access === 'off') return { kind: 'off' }
    return this.problem ?? (this.screen === null ? { kind: 'reading' } : null)
  }

  /** Does the operation `op` of the window on the home, and answers what it answered; rejects with the reason. Never asked twice. */
  async do(op: HomeOp, input: unknown): Promise<unknown> {
    const home = this.home()
    if (home === null) throw new Error('The Assistant works on this Machine')
    const { name, online, access } = this.deps.link(home.id)
    const self = this.deps.self().id
    if (access === 'read') {
      // What the window tells of by itself, and Open, which changes nothing on this Machine's screen, are no refusal.
      if (op === 'shown' || op === 'cardClosed' || (op === 'item' && (input as { op?: unknown }).op === 'open')) return {}
      throw new Error(`${name} gives this Machine read-only access`)
    }
    if (!online) throw new Error(`${name} is offline`)
    const result = await this.deps.call(home.id, assistantHomeDo.name, { op, input: turnInput(op, input, outward(self)) })
    if (!result.ok) {
      const reason = shownReason(assistantHomeDo.name, result.error)
      // An operation the worfy there does not have yet is an input it does not know.
      if (NOT_OPEN.test(result.error) || ((op === 'stop' || op === 'unsend') && UNKNOWN_INPUT.test(result.error))) throw new Error(this.updateText(home.id))
      throw new Error(LINK_LOST_ANSWER.test(result.error) || OUTSIDE.test(result.error) ? lostText(op, reason) : reason)
    }
    const { value } = assistantHomeDo.output.parse(result.value)
    const answer = channelOf(op).output.safeParse(value)
    if (!answer.success) throw new Error(lostText(op, `${name} answered outside the contract`))
    if (op !== 'start') return answer.data
    const started = answer.data as { projectId: string }
    return { ...started, projectId: turn({ from: home.id, to: self, items: [] }).project(started.projectId) }
  }

  /** The steps of answers in the home's chat; rejects with the reason. It changes nothing there, so read-only access has them. */
  async steps(asked: z.output<typeof assistantHomeSteps.input>): Promise<z.output<typeof assistantHomeSteps.output>> {
    const home = this.home()
    if (home === null) throw new Error('The Assistant works on this Machine')
    if (!this.deps.link(home.id).online) throw new Error(`${home.name} is offline`)
    const result = await this.deps.call(home.id, assistantHomeSteps.name, asked)
    if (result.ok) return assistantHomeSteps.output.parse(result.value)
    throw new Error(NOT_OPEN.test(result.error) || OUTSIDE.test(result.error) ? this.updateText(home.id) : shownReason(assistantHomeSteps.name, result.error))
  }

  /** `watcher`, a window, shows the tab Summary, or no longer does; `again`: the person's «Update now». */
  async summary(op: 'open' | 'close' | 'again', watcher: unknown): Promise<void> {
    if (op === 'again') return void (await this.do('summary', { op }))
    const before = this.watchers.size
    if (op === 'open') this.watchers.add(watcher)
    else this.watchers.delete(watcher)
    if ((before === 0) !== (this.watchers.size === 0)) this.tellSummary()
  }

  /** The section stops: nothing more is asked. */
  stop(): void {
    this.cancelRetry?.()
    this.cancelRetry = null
  }

  /**
   * Whether a window shows the tab. That none does any more is told while its screen does not come too, or the home would go
   * on writing the text for nobody. Without a connection nothing is told: the home counts nobody once the connection is over,
   * and one that goes on after a short break (the same `epoch`) is told with the next screen (open).
   */
  private tellSummary(): void {
    const home = this.home()
    const closed = this.watchers.size === 0
    const trouble = this.trouble()?.kind
    if (home === null) return
    const { access, epoch } = this.deps.link(home.id)
    if (access !== 'all') return
    if (trouble !== undefined && (!closed || trouble === 'offline' || trouble === 'moving')) return
    if (!closed) this.counted = epoch
    this.do('summary', { op: closed ? 'close' : 'open' }).then(
      () => {
        if (closed && this.watchers.size === 0) this.counted = null
      },
      (error: unknown) => this.log(`the tab Summary was not told of: ${error instanceof Error ? error.message : String(error)}`),
    )
  }

  private async open(home: string, epoch: number): Promise<void> {
    this.stop()
    const asked = { home, epoch }
    this.asked = asked
    this.taken = { screen: 0, chat: 0 }
    this.lost = 0
    const result = await this.deps.call(home, assistantHomeOpen.name)
    // Another connection, or another home, by now.
    if (this.asked !== asked) return
    if (result.ok) {
      const sent = assistantHomeOpen.output.safeParse(result.value)
      if (sent.success) this.take(sent.data)
      else this.unknown(home)
      // The home forgot who looks with the connection before, or still counts a window that closed the tab during a short break.
      if (this.watchers.size > 0 || this.counted === epoch) this.tellSummary()
    } else if (NOT_OPEN.test(result.error) || OUTSIDE.test(result.error)) this.unknown(home)
    else {
      this.problem = { kind: 'failed', reason: shownReason(assistantHomeOpen.name, result.error) }
      this.cancelRetry = (this.deps.later ?? laterByTimeout)(() => {
        this.cancelRetry = null
        if (this.asked === asked) this.asked = null
        this.look()
      }, OPEN_RETRY_MS)
    }
    this.tell()
  }

  private take({ n, screen }: SentScreen): void {
    const read = homeScreenSchema.safeParse(screen)
    if (!read.success) {
      this.lost = Math.max(this.lost, n)
      if (n > this.taken.screen) this.unknown(this.home()?.id ?? '')
      return
    }
    const { conversation } = read.data
    if (conversation !== undefined && n > this.taken.chat) {
      this.taken.chat = n
      this.chat = conversation
    }
    if (n <= this.taken.screen) return
    this.taken.screen = n
    this.screen = read.data
    this.problem = null
  }

  /** The other Machine said something this worfy does not know, or does not know what it was asked. */
  private unknown(home: string): void {
    this.problem = { kind: 'update', machines: this.older(home) }
  }

  private older(home: string): string[] {
    const { name, build } = this.deps.link(home)
    return olderOf({ name, build }, this.deps.self())
  }

  private updateText(home: string): string {
    return `Update worfy on ${this.older(home).join(' and ')}`
  }

  private forget(): void {
    this.stop()
    this.asked = null
    this.screen = null
    this.chat = []
    this.problem = null
  }

  private tell(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        this.log(`a listener of the Assistant's screen failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
}
