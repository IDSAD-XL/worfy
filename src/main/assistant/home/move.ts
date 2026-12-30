// How two Linked machines come to share one Assistant, move it and part (worfy-assistant-home ticket 05; ADR-0129): the
// person's click on one of them, and what the other one does about it. agreement.ts keeps the record and never lets two
// work; here is what may be asked of it now, and what goes with it. set.ts is what moves.
//
// - Every step needs the two connected. What refuses a click is looked at in main before anything is written, and Settings
//   shows the same reason beside an inactive button (view).
// - A pair: the Machine where the person clicked asks the other one (`join`), which puts its own data aside, writes the
//   record, stops its Assistant and agrees; then the first writes its record. If the answer is lost, the first has no
//   pair, says so (`null`), and the other one's record goes: a second click makes the pair anew. So the messages of the
//   second Machine's own Assistant stay in place until the first one says that it holds the record (`unconfirmed`). Its
//   Assistant is not turned on again by itself: it says so (view, `offFor`), and the refusal on the first one names it.
// - The person clicked on both at once: the Machine with the greater id goes on with its own, and refuses the other's.
// - A move: only the home gives the Assistant away, by its own click or asked by the other (`yield`). Once it has written
//   the record the move is decided, and it goes on by itself whenever the two are connected: the new home takes the set
//   (`set`) before it writes its own record. Until it has, both show the move, and why its last try failed: the new home
//   tells the old one (`stuck`). A reason names the Machine where something has to be done, so it reads the same on both.
// - A dialog tells of the pair as it was when it opened. If that is another one by the click, main refuses it (`seen`).
import type { z } from 'zod'
import type { AssistantState } from '../../../shared/assistant/settings'
import type { PairChange, PairSeen, PairView } from '../../../shared/assistant/pair'
import type { AssistantSettingsView } from '../../../shared/assistant/settings-view'
import {
  assistantHomeJoin,
  assistantHomeSeparate,
  assistantHomeSet,
  assistantHomeSettings,
  assistantHomeStuck,
  assistantHomeYield,
  STUCK_REASON_MAX,
  type HomeSettings,
} from '../../../shared/ipc/assistant-home-move'
import { shownReason, type InvokeChannel, type IpcResult } from '../../../shared/ipc/channels'
import { LINK_LOST_ANSWER } from '../../../shared/ipc/linked'
import { notOpenRefusal } from '../../link/ipc-adapter'
import type { PartnerAccess } from './access'
import type { HomeAgreement } from './agreement'
import type { Moving } from './app'
import type { Left } from './left'
import { isHomeHere, type HomeRecord } from './record'
import { knownSet, type MovedSet } from './set'
import { settingsIn } from './settings-there'

/** How long the set of the other Machine is waited for, in ms; the move is then tried again (agreement.ts). */
export const TAKE_SET_MS = 60_000

export const NOT_READY = 'worfy is not ready there yet: try again in a moment'
export const OTHER_VERSION = 'The two Machines do not agree yet on where the Assistant works: try again in a moment'
export const UNREAD = 'worfy could not read yet whether this Machine shares its Assistant: try again in a moment'
export const ON_ITS_WAY = 'The Assistant is on its way to the other machine'
export const BOTH_ASKED = 'The other machine asks for the same right now'
export const STALE = 'Where the Assistant works has changed meanwhile: look at it again'

/** Why a try of a move failed, in words for the person on either Machine. Any other error goes to the log alone. */
export class MoveProblem extends Error {}

/** The link lost the answer: what was asked may have been done there. */
class NoAnswer extends Error {}

/** A Linked machine as a click needs to know it. */
export interface MoveLink {
  id: string
  name: string
  /** What this Machine may do there. */
  access: PartnerAccess
  /** Whether its worfy knows of a pair at all; read only while it is connected. */
  accepts: boolean
  /** Whether it may at least read here. */
  mayRead: boolean
}

export interface HomeMoveDeps {
  /** This Machine; its id is empty while the link has not started. */
  self(): { id: string; name: string }
  /** What the texts call this computer. */
  kind: PairView['self']
  machines(): readonly MoveLink[]
  agreement: Pick<HomeAgreement, 'record' | 'offFor' | 'unread' | 'coming' | 'asks' | 'pairUp' | 'leaves' | 'handOver' | 'separate' | 'tell'>
  /** Whether the Assistant works on this Machine. */
  works(): boolean
  /** Calls a channel there; never rejects (RemoteCalls.call). */
  call(machineId: string, channel: string, input?: unknown): Promise<IpcResult<unknown>>
  /** Puts what this Machine has of its own aside (keepBefore). */
  keepBefore(): void
  /** What moves (setOf), and takes it here (takeSet) beside what was `left` here; not known, when absent. */
  set(): MovedSet
  take(set: MovedSet, from: string, to: string, left: Left | undefined): void
  /** What does not move, and stays here (leftOf). `joins`: this Machine enters a pair, and has given nothing away. */
  left(joins: boolean): Left
  /** How many cards on the screen are among it (cardsLeft). */
  cardsLeft(): number
  /** The model's side of the chat goes (clearChat). */
  clearChat(): void
  /** The messages of no Project went with the Assistant (AttentionCore.dropMessages). */
  dropMessages(): void
  /** Nothing of another Machine is left here (dropForeign). */
  dropForeign(): void
  /** What the view shows changed. */
  changed(): void
  /** Runs `run` once after `ms`; answers the function that cancels it. A timer that does not hold the process, unless given. */
  later?(run: () => void, ms: number): () => void
  log?(message: string): void
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const noAccessOn = (machine: string, other: string): string => `${machine} gives ${other} no access: Settings → Machines on ${machine}`

const laterByTimeout = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

export class HomeMove {
  /** The Machine asked to join, until it answered. */
  private joining: string | null = null
  /** Why the other Machine could not take what this one gave away, by the version of the record. */
  private stuck: { version: number; reason: string } | null = null
  /** The failure of a move here the other Machine was last told of. */
  private told: unknown = null
  private readonly log: (message: string) => void

  constructor(private readonly deps: HomeMoveDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The pair changed, or worfy started: what must not be left of the Assistant where it no longer works, and what the other Machine has to hear of a move. Never throws. */
  look(): void {
    const { agreement } = this.deps
    if (agreement.unread()) return
    const [record, coming] = [agreement.record(), agreement.coming()]
    try {
      if (record === null) this.deps.dropForeign()
      else if (record.moving === true) this.deps.clearChat()
      // The Assistant and its messages are on the other Machine. Not before that one has confirmed the pair: without it this
      // one goes on with its own. And not while they come here: they may be here already, and the record is written last.
      else if (!isHomeHere(record) && record.unconfirmed !== true && coming === null) this.deps.dropMessages()
    } catch (error) {
      this.log(`what the other Machine of the pair left here was not cleaned up, it is tried at the next start: ${messageOf(error)}`)
    }
    // Each failure is told once; the answer says nothing.
    const { told } = this
    this.told = coming?.problem ?? null
    if (record !== null && coming !== null && this.told !== null && this.told !== told) {
      void this.deps.call(record.partner, assistantHomeStuck.name, { version: coming.version, reason: this.wordsOf(this.told).slice(0, STUCK_REASON_MAX) })
    }
  }

  /** A failure of a move here for the person: what is no MoveProblem is a file that was not written, last of all the record. */
  private wordsOf(problem: unknown): string {
    return problem instanceof MoveProblem ? problem.message : this.notWritten()
  }
  private notWritten(): string {
    return `${this.deps.self().name} could not write what moves with the Assistant: check its disk`
  }

  /** The move under way, as this Machine sees it; null: none is. */
  moving(): Moving | null {
    const { agreement } = this.deps
    const record = agreement.record()
    if (record?.moving === true) {
      const { name, mayRead } = this.linkTo(record.partner)
      // Without access the other Machine cannot say so here.
      return { to: 'there', problem: !mayRead ? noAccessOn(this.deps.self().name, name) : this.stuck?.version === record.version ? this.stuck.reason : null }
    }
    const coming = agreement.coming()
    return coming === null ? null : { to: 'here', problem: coming.problem === null ? null : this.wordsOf(coming.problem) }
  }

  /** The other Machine of the pair could not take what moves by the record of `version`: moving() says so while that one is in force. */
  stuckThere(version: number, reason: string): void {
    this.stuck = { version, reason }
    this.deps.changed()
  }

  view(): PairView {
    const { kind, agreement } = this.deps
    const record = agreement.record()
    const machines = this.deps.machines()
    const others = machines.filter((each) => each.id !== record?.partner).map(({ id, name }) => ({ id, name, join: this.whyNotJoin(id) }))
    const own = { self: kind, on: this.deps.works(), machines: others }
    if (record === null) {
      const off = agreement.offFor()
      return { ...own, pair: null, ...(off === null ? {} : { offFor: this.linkTo(off).name }) }
    }
    const { id, name, access } = this.linkTo(record.partner)
    const moving = this.moving()
    return {
      ...own,
      pair: {
        machine: { id, name },
        here: isHomeHere(record),
        version: record.version,
        online: access !== 'offline',
        moving: moving?.to ?? null,
        problem: moving?.problem ?? null,
        move: this.whyNotMove(record),
        separate: this.whyNotSeparate(record),
      },
    }
  }

  /** The person's click; rejects with the reason, and nothing was written then but for what a lost answer leaves on the other Machine. */
  async change(change: PairChange): Promise<void> {
    if (change.op === 'join') await this.join(change.machineId)
    else if (change.op === 'move') await this.move(this.pairAsSeen(change.seen))
    else await this.separate(this.pairAsSeen(change.seen))
    this.deps.changed()
  }

  /** The record, if it is the pair the dialog told of. */
  private pairAsSeen({ machineId, here, version }: PairSeen): HomeRecord {
    const record = this.deps.agreement.record()
    if (record?.partner !== machineId || isHomeHere(record) !== here || record.version !== version) throw new Error(STALE)
    return record
  }

  private async join(id: string): Promise<void> {
    const reason = this.whyNotJoin(id)
    if (reason !== null) throw new Error(reason)
    const { agreement } = this.deps
    this.joining = id
    agreement.asks(id)
    let answered = false
    try {
      const on = this.deps.works()
      let version = 1
      let answer = await this.ask(assistantHomeJoin, id, { version, on })
      answered = true
      if (!answer.ok) {
        // It still holds a record of a pair with this one, of which nothing is known here.
        version = answer.version + 1
        answer = await this.ask(assistantHomeJoin, id, { version, on })
      }
      if (!answer.ok) throw new Error(OTHER_VERSION)
      if (agreement.record() === null) agreement.pairUp({ partner: id, home: this.deps.self().id, on, version })
    } catch (error) {
      // What it still says of the pair is answered from here on.
      agreement.asks(null)
      const record = agreement.record()
      // Its own click was quicker: this Machine is in that pair now.
      if (record?.partner === id) return
      // It may have agreed all the same: it hears that there is no pair, and its record goes.
      if (record === null) agreement.tell(id)
      // It holds a record of a pair with this one, or may hold one: nothing works there then, and nobody there clicked.
      if (!answered && !(error instanceof NoAnswer)) throw error
      throw new Error(`${messageOf(error)}. The Assistant of ${this.linkTo(id).name} may be off now: turn it on there, or try again here`, { cause: error })
    } finally {
      this.joining = null
      agreement.asks(null)
    }
  }

  private async move(record: HomeRecord): Promise<void> {
    const reason = this.whyNotMove(record)
    if (reason !== null) throw new Error(reason)
    if (isHomeHere(record)) this.giveAway()
    else await this.ask(assistantHomeYield, record.partner, { version: record.version })
  }

  private giveAway(): void {
    const { agreement } = this.deps
    try {
      agreement.handOver()
    } catch (error) {
      // The record is written: the move is decided, and the rest of the step is tried again.
      if (agreement.record()?.moving !== true) throw error
      this.log(`the Assistant has not stopped here yet: ${messageOf(error)}`)
    }
  }

  private async separate(record: HomeRecord): Promise<void> {
    const reason = this.whyNotSeparate(record)
    if (reason !== null) throw new Error(reason)
    await this.ask(assistantHomeSeparate, record.partner, undefined)
    // Unless its word that there is no pair was quicker.
    this.deps.agreement.separate()
  }

  /** Machine `caller`, any Linked one with Full access here, asks to share its Assistant with this one. */
  joined(caller: string, { version, on }: { version: number; on: boolean }): { ok: true } | { ok: false; version: number } {
    const { agreement } = this.deps
    const self = this.deps.self()
    if (self.id === '') throw new Error(NOT_READY)
    if (agreement.unread()) throw new Error(UNREAD)
    const own = agreement.record()
    if (own !== null && own.partner !== caller) throw new Error(`${self.name} already shares its Assistant with another machine`)
    if (this.joining !== null && (this.joining !== caller || self.id > caller)) throw new Error(BOTH_ASKED)
    if (own !== null && own.version >= version) return { ok: false, version: own.version }
    // Where the Assistant of a pair does not work there is nothing of its own any more: that was put aside before.
    const enters = own === null || isHomeHere(own)
    if (enters) this.deps.keepBefore()
    agreement.pairUp({ partner: caller, home: caller, on, version, unconfirmed: true, ...(enters ? { left: this.deps.left(true) } : {}) })
    this.deps.changed()
    return { ok: true }
  }

  /** The other Machine of the pair, by its record of `version`, asks for the Assistant. Answers the version in force. */
  yielded(caller: string, version: number): number {
    const own = this.inPair()
    if (own.version < version) {
      this.deps.agreement.tell(caller)
      throw new Error(OTHER_VERSION)
    }
    // A move was made meanwhile, by the click here: that one is it.
    if (own.version > version || !isHomeHere(own)) return own.version
    const reason = this.whyNotMove(own)
    if (reason !== null) throw new Error(reason)
    this.giveAway()
    return this.inPair().version
  }

  /** The other Machine of the pair ends it. */
  separated(): void {
    this.inPair()
    if (this.moving() !== null) throw new Error(ON_ITS_WAY)
    this.deps.agreement.separate()
    this.deps.changed()
  }

  /** The set for Machine `caller`, the home by the record of `version`; the Assistant has stopped here. */
  setFor(caller: string, version: number): MovedSet {
    const own = this.inPair()
    const { name } = this.deps.self()
    if (own.version !== version || own.home !== caller) throw new Error(OTHER_VERSION)
    if (this.deps.works()) throw new Error(`The Assistant has not stopped on ${name} yet`)
    const unread = `${name} could not read what its Assistant keeps: check its disk`
    const [set, left] = this.plainly(() => [this.deps.set(), this.deps.left(false)] as const, unread)
    // Before the set goes: nobody could tell later what was not in it.
    this.plainly(() => this.deps.agreement.leaves(left), this.notWritten())
    return set
  }

  /** How many cards stay here, on no screen, while the Assistant works on the other Machine; 0 also when that cannot be read. */
  staying(): number {
    try {
      return this.deps.cardsLeft()
    } catch (error) {
      this.log(`the cards that stay here were not counted: ${messageOf(error)}`)
      return 0
    }
  }

  /** What the agreement asks before this Machine becomes the home (HomeAgreementDeps.takeSet). Rejects with a MoveProblem. */
  async takeSet(record: HomeRecord, stands: () => boolean): Promise<void> {
    const [self, there] = [this.deps.self(), this.linkTo(record.partner)]
    if (there.access === 'off') throw new MoveProblem(noAccessOn(there.name, self.name))
    let raw: unknown
    try {
      raw = (await this.within(this.ask(assistantHomeSet, record.partner, { version: record.version }), there.name, TAKE_SET_MS)).set
    } catch (error) {
      throw new MoveProblem(messageOf(error), { cause: error })
    }
    if (!stands()) throw new Error('the pair is another one by now')
    // Before the first write: what this worfy does not know would be lost for good, for the old home lets go of its own.
    const set = knownSet(raw)
    if (set === null) throw new MoveProblem(`Update worfy on ${self.name}`)
    this.plainly(() => this.deps.take(set, record.partner, self.id, this.deps.agreement.record()?.left), this.notWritten())
  }

  /** What `work` gives; an error it throws goes to the log, and `words` to the person. */
  private plainly<T>(work: () => T, words: string): T {
    try {
      return work()
    } catch (error) {
      if (error instanceof MoveProblem) throw error
      this.log(`${words}: ${messageOf(error)}`)
      throw new MoveProblem(words, { cause: error })
    }
  }

  /** What Settings → Assistant shows on this Machine: `own`, or that of the home where the Assistant does not work, else why not. */
  async settings(own: () => AssistantSettingsView): Promise<AssistantSettingsView> {
    const record = this.deps.agreement.record()
    if (record === null || isHomeHere(record)) return own()
    const machine = this.linkTo(record.partner).name
    try {
      const way = this.whyMoving()
      if (way !== null) throw new Error(way)
      return settingsIn(await this.settingsThere(), { from: record.partner, to: this.deps.self().id, machine })
    } catch (error) {
      return { ...own(), home: { machine, reason: messageOf(error) } }
    }
  }

  private async settingsThere(): Promise<HomeSettings> {
    const { partner } = this.inPair()
    const { name, access } = this.linkTo(partner)
    if (access === 'offline') throw new Error(`${name} is offline`)
    if (access === 'off') throw new Error(this.noAccess(name))
    return this.ask(assistantHomeSettings, partner, undefined)
  }

  /**
   * What the dialog of a move says besides: the cards that stay behind, and what each Machine keeps for itself and the
   * Assistant would go by there. `here` is this Machine's part of it.
   */
  async notes(here: { chat: AssistantState['chat']; jira: AssistantSettingsView['jira'] }): Promise<string[]> {
    const { name } = this.linkTo(this.inPair().partner)
    const leaves = isHomeHere(this.inPair())
    let there: HomeSettings
    try {
      there = await this.settingsThere()
    } catch {
      return [...(leaves ? this.stayNote(this.staying(), `this ${this.deps.kind}`, name) : []), `What the chat may do is set on each machine: ${name} did not say what it is there`]
    }
    const own = { chat: here.chat, jira: here.jira }
    const its = { chat: there.choice.assistant.chat, jira: there.jira }
    const [from, to, place] = leaves ? [own, its, `On ${name}`] : [its, own, `On this ${this.deps.kind}`]
    const notes = leaves ? this.stayNote(this.staying(), `this ${this.deps.kind}`, name) : this.stayNote(there.staying ?? 0, name, `this ${this.deps.kind}`)
    if (from.chat !== to.chat) notes.push(to.chat === 'own-data' ? `${place} the chat only reads worfy’s own data: no files, commands or web` : `${place} the chat may do everything: files, commands, the web`)
    const switches = new Map((from.jira?.sites ?? []).map((site) => [site.id, site.on]))
    const differ = (to.jira?.sites ?? []).filter((site) => switches.has(site.id) && switches.get(site.id) !== site.on)
    for (const site of differ) notes.push(`${place} the Jira site ${site.name} is ${site.on ? 'on' : 'off'}`)
    return notes
  }

  /** That `count` cards stay on `home`, for `other` does not see their Projects. */
  private stayNote(count: number, home: string, other: string): string[] {
    if (count === 0) return []
    return [count === 1 ? `1 card stays on ${home}, on no screen until the Assistant is back: ${other} does not see its Project` : `${count} cards stay on ${home}, on no screen until the Assistant is back: ${other} does not see their Projects`]
  }

  private inPair(): HomeRecord {
    const record = this.deps.agreement.record()
    if (record === null) throw new Error('This machine shares its Assistant with no other')
    return record
  }

  private linkTo(id: string): MoveLink {
    return this.deps.machines().find((each) => each.id === id) ?? { id, name: 'The other machine', access: 'offline', accepts: false, mayRead: false }
  }

  private noAccess(name: string): string {
    return `${name} gives this ${this.deps.kind} no access: Settings → Machines there`
  }

  /** What every step needs; `write`: it asks the other Machine for something. */
  private held({ name, access, accepts }: MoveLink, write: boolean): string | null {
    if (access === 'offline') return `${name} is offline`
    if (!accepts) return `Update worfy on ${name}`
    if (access === 'off') return this.noAccess(name)
    return write && access === 'read-only' ? `${name} gives this ${this.deps.kind} read-only access: Settings → Machines there` : null
  }

  private whyNotJoin(id: string): string | null {
    const { kind, agreement, machines, self } = this.deps
    const link = machines().find((each) => each.id === id)
    if (link === undefined || self().id === '') return 'It is not linked with this machine'
    if (agreement.unread()) return UNREAD
    const record = agreement.record()
    if (record !== null) return `This ${kind} already shares its Assistant with ${this.linkTo(record.partner).name}`
    if (this.joining !== null) return 'It is being set up'
    return this.held(link, true) ?? this.mayNotRead(link)
  }

  /** Where the Assistant is on its way to, for the person at this Machine; null: it is not. */
  private whyMoving(): string | null {
    const moving = this.moving()
    if (moving === null) return null
    return moving.to === 'here' ? `The Assistant is on its way to this ${this.deps.kind}` : ON_ITS_WAY
  }

  private whyNotMove(record: HomeRecord): string | null {
    const link = this.linkTo(record.partner)
    return this.whyMoving() ?? this.held(link, !isHomeHere(record)) ?? this.mayNotRead(link)
  }

  private whyNotSeparate(record: HomeRecord): string | null {
    return this.whyMoving() ?? this.held(this.linkTo(record.partner), true)
  }

  private mayNotRead({ name, mayRead }: MoveLink): string | null {
    return mayRead ? null : `This ${this.deps.kind} gives ${name} no access: Settings → Machines`
  }

  private async ask<N extends string, I extends z.ZodType, O extends z.ZodType>(channel: InvokeChannel<N, I, O>, machineId: string, input: z.input<I>): Promise<z.output<O>> {
    const result = await this.deps.call(machineId, channel.name, input)
    if (result.ok) return channel.output.parse(result.value)
    if (result.error === notOpenRefusal(channel.name)) throw new Error(`Update worfy on ${this.linkTo(machineId).name}`)
    throw new (LINK_LOST_ANSWER.test(result.error) ? NoAnswer : Error)(shownReason(channel.name, result.error))
  }

  private within<T>(work: Promise<T>, name: string, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const cancel = (this.deps.later ?? laterByTimeout)(() => reject(new Error(`${name} did not send what moves in time`)), ms)
      work.then(resolve, reject).finally(cancel)
    })
  }
}
