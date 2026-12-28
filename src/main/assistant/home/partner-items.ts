// The items of the other Machine of the pair, as the home of the Assistant keeps them (worfy-assistant-home ticket 02;
// ADR-0129): the last snapshot `assistantHome.items` answered, in assistant/partner-items.json, so that they stay in the
// list while there is no connection and after a restart. Ids are turned to this Machine's point of view (ids.ts).
//
// - Read when the Machines connect and on `assistantHome.itemsChanged`, READ_SPACING_MS apart at least; what came during a
//   read is read after it. A read that fails keeps the snapshot, and look() asks for another.
// - `away(id)`: the snapshot may be old — no connection, no good read over this one yet, its access off, or the answer to
//   a mark lost. Whoever keeps something of an item by its id then concludes nothing from it: no wake, no end of a
//   Snooze, no clean up. The same holds for one Project whose items the other Machine could not read (`notRead`,
//   worfy-polish 566): the items last known of it stay, and look() reads again until it could.
// - A mark changes the snapshot only once the other Machine confirmed it. A read that began before that and ends after it
//   may not know of it, so it is not taken, and another one follows.
// - escalations(): the other Machine has no model. A line `escalated` of its journal says that its closed list did not help
//   with an item, and the model here is woken for it, once: the file keeps which lines were dealt with, for the decision
//   to wake forgets an item it handed over. Those of the first snapshot of a pair are older than the pair: dealt with.
import { z } from 'zod'
import type { ActionJournalLine } from '../../../shared/assistant/actions'
import type { AttentionItem, AttentionState } from '../../../shared/assistant/attention'
import type { ProjectRule } from '../../../shared/assistant/duties'
import { assistantHomeItems, assistantHomeItemsChanged, assistantHomeMark, partnerItemsSchema, type MARK_STATES, type PartnerItemsAnswer } from '../../../shared/ipc/assistant-home'
import { shownReason, type InvokeInput, type IpcResult } from '../../../shared/ipc/channels'
import { LINK_LOST_ANSWER, NOT_KNOWN_THERE } from '../../../shared/ipc/linked'
import type { RemoteCalls } from '../../link/remote-calls'
import { JOURNAL_KEEP_MS } from '../actions/journal'
import { ITEM_GONE, MarkLost } from '../window/view'
import { dutyWith, idOn, isForeign } from './ids'

/** The least time between the starts of two reads, in ms. */
export const READ_SPACING_MS = 1_000

/** An item is in another state than this Machine knew: what was clicked was not about it as it is. */
export const CHANGED_MEANWHILE = 'This item changed meanwhile: look at it again'

export const partnerFileSchema = z.object({
  partner: z.string(),
  snapshot: partnerItemsSchema,
  /** The lines `escalated` dealt with, for as long as the other Machine keeps such a line; absent in a file written before worfy-assistant-home ticket 04. */
  escalated: z.array(z.string()).optional(),
})
export type PartnerFile = z.output<typeof partnerFileSchema>

export interface PartnerItemsDeps {
  /** The other Machine of the pair while the Assistant works here; null: none; undefined: the record cannot be read yet. */
  partner(): string | null | undefined
  /**
   * What the link knows of it: `refuses` — its access is off, and with it goes what was subscribed to there; `epoch` is
   * another one when that is gone for any other reason (RemoteCalls).
   */
  link(machineId: string): { name: string; online: boolean; refuses: boolean; epoch: number }
  /** Calls a channel there; never rejects (RemoteCalls.call). */
  call(machineId: string, channel: string, input?: unknown): Promise<IpcResult<unknown>>
  store: { read(): PartnerFile | null; write(file: PartnerFile | null): void }
  /** Runs `run` once after `ms`; answers the function that cancels it. A timer that does not hold the process, unless given. */
  later?(run: () => void, ms: number): () => void
  log?(message: string): void
}

/** The lines `escalated` of a snapshot, by a key of each, its time first: the clock of the other Machine may go back, so a time alone will not do. */
const escalationsOf = (snapshot: PartnerItemsAnswer, of: (line: ActionJournalLine) => boolean = () => true): Map<string, string> => new Map(snapshot.journal.filter((line) => line.outcome === 'escalated' && of(line)).map((line) => [`${line.at}|${line.item}`, line.item]))

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function laterByTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => clearTimeout(timer)
}

/** An item of Machine `partner`, as this one names it. */
const itemOf = (partner: string, item: AttentionItem): AttentionItem => ({
  ...item,
  id: idOn(partner, item.id),
  projectId: item.projectId === null ? null : idOn(partner, item.projectId),
  duty: item.duty === null ? null : dutyWith(item.duty, (id) => idOn(partner, id)),
})

export class PartnerItems {
  /** The snapshot as the file holds it; undefined until the file was read. */
  private file: PartnerFile | null | undefined
  /** Its items under this Machine's names, by the Project's. */
  private byProject = new Map<string, AttentionItem[]>()
  /** The epoch of the connection the last good read came over; null: what is known may be old. */
  private freshAt: number | null = null
  private begun = 0
  /** The number of the first read whose answer counts. */
  private countsFrom = 1
  private reading = false
  private wanted = false
  /** Cancels the pause between two reads; null while there is none. */
  private cancelPause: (() => void) | null = null
  private toldAway = true
  private problem: string | null = null
  private readonly listeners = new Set<() => void>()
  private readonly log: (message: string) => void

  constructor(private readonly deps: PartnerItemsDeps) {
    this.log = deps.log ?? ((message) => console.warn(`[assistant] ${message}`))
  }

  /** The Projects of the other Machine, under this Machine's names, with its name. */
  projects(): { id: string; name: string; machine: string }[] {
    const file = this.known()
    if (file === null) return []
    const { name: machine } = this.deps.link(file.partner)
    return file.snapshot.projects.map(({ id, name }) => ({ id: idOn(file.partner, id), name, machine }))
  }

  /** The items of a Project of the other Machine, oldest first; the last ones known while it is away. */
  items(projectId: string): readonly AttentionItem[] {
    return this.known() === null ? [] : [...(this.byProject.get(projectId) ?? [])]
  }

  /** The rules of the settings of a Project of the other Machine. */
  rules(projectId: string): ProjectRule[] {
    const file = this.known()
    return file?.snapshot.rules.find((each) => idOn(file.partner, each.projectId) === projectId)?.rules ?? []
  }

  /** What was done about the items of the other Machine, oldest first, under this Machine's names. */
  journal(): ActionJournalLine[] {
    const file = this.known()
    if (file === null) return []
    const on = (id: string): string => idOn(file.partner, id)
    return file.snapshot.journal.map((line) => ({ ...line, item: on(line.item), projectId: line.projectId === null ? null : on(line.projectId), duty: line.duty === null ? null : dutyWith(line.duty, on) }))
  }

  /** The Projects of the other Machine whose items it could not read the last time. */
  notRead(): string[] {
    const file = this.known()
    return (file?.snapshot.notRead ?? []).map((id) => idOn(file!.partner, id))
  }

  /** When the snapshot was read, by the clock of the other Machine; null without one. */
  readAt(): number | null {
    return this.known()?.snapshot.readAt ?? null
  }

  /**
   * Calls `escalate` for each item the closed list there did not help with, once per line of its journal. A throw of it
   * leaves the lines for the next time; so does a Project that could not be read there, for its items not known here.
   */
  escalations(escalate: (itemId: string) => void): void {
    const file = this.known()
    if (file === null) return
    const { items, notRead = [] } = file.snapshot
    const lines = escalationsOf(file.snapshot, (line) => line.projectId === null || !notRead.includes(line.projectId) || items.some((item) => item.id === line.item))
    const done = new Set(file.escalated ?? lines.keys())
    const due = new Set([...lines].flatMap(([key, item]) => (done.has(key) ? [] : [item])))
    if (due.size === 0) return
    for (const item of due) escalate(idOn(file.partner, item))
    // A line that is not in this snapshot may be in a later one: those of a Project local to that Machine for a while.
    const oldest = file.snapshot.readAt - JOURNAL_KEEP_MS
    this.file = { ...file, escalated: [...new Set([...done, ...lines.keys()])].filter((key) => lines.has(key) || Number.parseInt(key, 10) >= oldest) }
    this.write(this.file)
  }

  /** Whether what is known here of `id`, an item or a Project of the other Machine, may be old. */
  away(id: string): boolean {
    const partner = this.deps.partner()
    if (partner === null || !isForeign(id)) return false
    return partner === undefined || (id.startsWith(idOn(partner, '')) && (!this.fresh(partner) || this.unread(id)))
  }

  /** Whether `id` is a Project the other Machine could not read, an item of one, or an item not known here, which may be of one. */
  private unread(id: string): boolean {
    const notRead = this.notRead()
    if (notRead.length === 0 || this.projects().some((project) => project.id === id)) return notRead.includes(id)
    const known = [...this.byProject].find(([, items]) => items.some((item) => item.id === id))
    return known === undefined || notRead.includes(known[0])
  }

  /** Told after each change of the items, and of whether they may be old; answers the function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** The link, the pair or a minute went on: reads when what is known may be old. The snapshot of a pair that ended goes. */
  look(): void {
    const partner = this.deps.partner()
    if (partner === undefined) return
    const file = this.loaded()
    // No pair, or the Assistant went to the other Machine: `changedThere` hears nothing until it is back, maybe over the
    // same connection. So nothing read before counts then, a read still on its way neither.
    if (partner === null || (file !== null && file.partner !== partner)) {
      this.freshAt = null
      this.countsFrom = this.begun + 1
      if (file !== null) this.take(null)
    }
    const away = partner !== null && !this.fresh(partner)
    if ((away || this.notRead().length > 0) && partner !== null && this.deps.link(partner).online) this.want()
    if (away !== this.toldAway) this.tell()
  }

  /** Machine `machineId` says its items changed. */
  changedThere(machineId: string): void {
    if (machineId === this.deps.partner()) this.want()
  }

  /**
   * Changes the state of an item there. Rejects, with the reason: with MarkLost when the change may have been made all the
   * same — then a new read says which, and until it has come the items are `away`.
   */
  mark(itemId: string, from: AttentionState, to: (typeof MARK_STATES)[number]): Promise<void> {
    return this.change(itemId, { from, to })
  }

  /** The Assistant closes an open item there, which it read is done, with why (AttentionCore.close). Rejects as mark() does. */
  close(itemId: string, from: AttentionState, why: string): Promise<void> {
    return this.change(itemId, { from, to: 'closed', why })
  }

  private async change(itemId: string, mark: Omit<InvokeInput<'assistantHome.mark'>, 'itemId'>): Promise<void> {
    const partner = this.deps.partner()
    if (partner == null || !itemId.startsWith(idOn(partner, ''))) throw new Error(ITEM_GONE)
    const { name, online } = this.deps.link(partner)
    if (!online) throw new Error(`${name} is offline`)
    let result: IpcResult<unknown>
    try {
      result = await this.deps.call(partner, assistantHomeMark.name, { itemId: itemId.slice(partner.length + 1), ...mark })
    } catch (error) {
      throw this.lost(messageOf(error))
    }
    if (!result.ok) {
      const reason = shownReason(assistantHomeMark.name, result.error)
      // An answer outside the contract says nothing of what was done either.
      if (LINK_LOST_ANSWER.test(result.error) || result.error.endsWith(' answered outside the contract')) throw this.lost(reason)
      // It knows the channel, but not that an item may be closed over it.
      if (mark.to === 'closed' && NOT_KNOWN_THERE.test(result.error)) throw new Error(`Update worfy on ${name}: it cannot close an item for the Assistant yet`)
      throw new Error(reason)
    }
    const answer = assistantHomeMark.output.safeParse(result.value)
    if (!answer.success) throw this.lost(`${name} answered outside the contract`)
    this.countsFrom = this.begun + 1
    this.confirmed(partner, itemId, answer.data.state)
    if (answer.data.state !== mark.to) throw new Error(CHANGED_MEANWHILE)
  }

  /** The section stops: nothing more is read until look(). */
  stop(): void {
    this.wanted = false
    this.cancelPause?.()
    this.cancelPause = null
  }

  private fresh(partner: string): boolean {
    const { online, refuses, epoch } = this.deps.link(partner)
    return online && !refuses && this.freshAt === epoch
  }

  private loaded(): PartnerFile | null {
    if (this.file === undefined) {
      try {
        this.keep(this.deps.store.read())
      } catch (error) {
        // The next good read writes it anew.
        this.log(`the items of the other Machine as last known could not be read: ${messageOf(error)}`)
        this.keep(null)
      }
    }
    return this.file ?? null
  }

  /** The snapshot of the pair in force. */
  private known(): PartnerFile | null {
    const partner = this.deps.partner()
    const file = this.loaded()
    return partner != null && file?.partner === partner ? file : null
  }

  private keep(file: PartnerFile | null): void {
    this.file = file
    this.byProject = new Map()
    for (const item of file?.snapshot.items ?? []) {
      const own = itemOf(file!.partner, item)
      if (own.projectId === null) continue
      const items = this.byProject.get(own.projectId)
      if (items === undefined) this.byProject.set(own.projectId, [own])
      else items.push(own)
    }
  }

  private take(file: PartnerFile | null): void {
    this.keep(file)
    this.write(file)
    this.tell()
  }

  private write(file: PartnerFile | null): void {
    try {
      this.deps.store.write(file)
    } catch (error) {
      this.log(`the items of the other Machine were not kept for a restart: ${messageOf(error)}`)
    }
  }

  private confirmed(partner: string, itemId: string, state: AttentionState): void {
    const file = this.known()
    if (file === null || file.partner !== partner) return
    const items = file.snapshot.items.map((item) => (idOn(partner, item.id) === itemId ? { ...item, state } : item))
    this.take({ ...file, snapshot: { ...file.snapshot, items } })
  }

  private lost(reason: string): MarkLost {
    this.countsFrom = this.begun + 1
    this.freshAt = null
    this.want()
    this.tell()
    return new MarkLost(`${reason}. The change may have been made all the same`)
  }

  private want(): void {
    this.wanted = true
    this.next()
  }

  private next(): void {
    if (!this.wanted || this.reading || this.cancelPause !== null) return
    this.wanted = false
    void this.read()
  }

  private async read(): Promise<void> {
    const partner = this.deps.partner()
    if (partner == null) return
    const { online, epoch } = this.deps.link(partner)
    if (!online) {
      // What changed there was not read: look() reads once the Machine is back, over the same connection too.
      this.freshAt = null
      return
    }
    const number = ++this.begun
    this.reading = true
    this.cancelPause = (this.deps.later ?? laterByTimeout)(() => {
      this.cancelPause = null
      this.next()
    }, READ_SPACING_MS)
    const answer = await this.ask(partner)
    this.reading = false
    if (this.deps.partner() === partner) {
      if (typeof answer === 'string') this.failed(answer)
      // Begun before a mark was confirmed, or its answer lost: read again.
      else if (number < this.countsFrom) this.wanted = true
      else {
        this.problem = null
        // Of the connection it was asked over: when that one is gone by now, look() has asked for another read.
        this.freshAt = epoch
        this.take({ partner, snapshot: this.withKept(partner, answer), escalated: (this.file?.partner === partner ? this.file.escalated : undefined) ?? [...escalationsOf(answer).keys()] })
      }
    }
    this.next()
  }

  /** The answer of the other Machine, or why there is none. */
  private async ask(partner: string): Promise<PartnerItemsAnswer | string> {
    try {
      const result = await this.deps.call(partner, assistantHomeItems.name)
      if (!result.ok) return shownReason(assistantHomeItems.name, result.error)
      const answer = partnerItemsSchema.safeParse(result.value)
      return answer.success ? answer.data : `${this.deps.link(partner).name} answered outside the contract`
    } catch (error) {
      return messageOf(error)
    }
  }

  private failed(reason: string): void {
    this.freshAt = null
    if (reason !== this.problem) this.log(`the items of the other Machine were not read: ${reason}`)
    this.problem = reason
    if (!this.toldAway) this.tell()
  }

  /**
   * `next` with what was known before of each Project the other Machine could not read: its rules, so that its items keep
   * their duty, and its items.
   */
  private withKept(partner: string, next: PartnerItemsAnswer): PartnerItemsAnswer {
    const known = this.file?.partner === partner ? this.file.snapshot : { rules: [], items: [] }
    const read = new Set(next.rules.map((each) => each.projectId))
    const there = (id: string | null): boolean => next.projects.some((project) => project.id === id)
    return {
      ...next,
      items: [...next.items, ...known.items.filter((item) => there(item.projectId) && next.notRead?.includes(item.projectId!) === true)],
      rules: [...next.rules, ...known.rules.filter((each) => !read.has(each.projectId) && there(each.projectId))],
    }
  }

  private tell(): void {
    const partner = this.deps.partner()
    this.toldAway = partner != null && !this.fresh(partner)
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch (error) {
        this.log(`a listener of the items of the other Machine failed: ${messageOf(error)}`)
      }
    }
  }
}

/** Keeps `items` over the calls of the link; answers the function that stops following. */
export function followPartnerItems(items: PartnerItems, calls: Pick<RemoteCalls, 'on' | 'off'>): () => void {
  const changed = (): void => items.look()
  const event = ({ machine, channel }: { machine: string; channel: string }): void => {
    if (channel === assistantHomeItemsChanged.name) items.changedThere(machine)
  }
  calls.on('changed', changed)
  calls.on('event', event)
  items.look()
  return () => {
    calls.off('changed', changed)
    calls.off('event', event)
  }
}

/** Hands the escalations of the other Machine to `escalate`, those that wait at once; answers the function that stops it. */
export function followEscalations(items: PartnerItems, escalate: (itemId: string) => void): () => void {
  const look = (): void => {
    try {
      items.escalations(escalate)
    } catch (error) {
      console.warn('[assistant] an item the other Machine could not help with did not wake the Assistant yet', error)
    }
  }
  look()
  return items.subscribe(look)
}
