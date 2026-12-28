// The cards of the changes the chat of the Assistant proposes, and what the person's clicks do (worfy-polish ticket 557,
// point 6). worfy_call puts a change here (propose); nothing runs until Accept.
//
// - One card per message of the person: the changes of one turn of the chat gather on its waiting card, in their order. The
//   same change asked twice is there once; a change of the same settings of the same thing takes the place of the one before.
// - What the card shows is read from the input that will run and from the state now (present.ts). Accept reads both again,
//   before anything runs: when that is not what the person saw (`seen`), nothing runs, and the card shows what is so now and
//   says that it changed.
// - The changes run one after another, by the handlers of the window. The first refusal stops the rest: its reason stands on
//   the card, and Try again runs what has not run.
// - Every change that ran or was refused is a line of the journal of actions, with the person's message it came from.
// - The conversation learns the outcome with the person's next message (`tell`); what it could not be told yet waits here.
// - The cards are in a file of worfy's data folder, so they outlive a restart. A change that ran when worfy closed is shown
//   as interrupted, not as done. New chat takes the waiting cards away.
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { CARD_CHANGES_MAX, CARD_STATES, CARDS_KEPT, CHANGE_STATES, readingSchema, type ChangeCardView, type Reading } from '../../../shared/assistant/change-cards'
import type { ActionJournalLine } from '../../../shared/assistant/actions'
import { shownReason, type InvokeChannel, type IpcResult } from '../../../shared/ipc/channels'
import type { ScheduleFields } from '../../../shared/schedules/schedule'
import { redactSecrets } from '../../../shared/terminal-ai/redact'
import { CallRefused, readInput, type CallMachine } from './calls'
import { present, stillSo, type PresentDeps, type Presented, type UndoCall } from './present'

const undoSchema = z.object({ channel: z.string(), input: z.unknown(), still: z.object({ channel: z.string(), input: z.unknown(), value: z.string() }).nullable() })

const changeSchema = z.object({
  id: z.string(),
  channel: z.string(),
  input: z.unknown(),
  machine: z.object({ id: z.string(), name: z.string() }).nullable(),
  reading: readingSchema,
  state: z.enum(CHANGE_STATES),
  error: z.string().nullable(),
  undo: undoSchema.nullable(),
  undone: z.boolean(),
})
type Change = z.output<typeof changeSchema>

const cardSchema = z.object({
  id: z.string(),
  at: z.number(),
  /** The turn of the chat that proposed it. */
  turn: z.string(),
  /** The message of the person it answers. */
  request: z.string().nullable(),
  state: z.enum(CARD_STATES),
  notice: z.string().nullable(),
  changes: z.array(changeSchema),
})
type Card = z.output<typeof cardSchema>

export const changeCardsFileSchema = z.object({ cards: z.array(cardSchema), untold: z.array(z.object({ at: z.number(), text: z.string() })) })
export type ChangeCardsFile = z.output<typeof changeCardsFileSchema>

export interface ChangeCardsStore {
  read(): ChangeCardsFile
  write(state: ChangeCardsFile): void
}

/** The functions the cards run and read with: ChatFunctions (calls.ts). */
export interface CardFunctions {
  definition(name: string): Promise<InvokeChannel | undefined>
  run(name: string, input: unknown, machine?: string | null): Promise<IpcResult<unknown>>
}

export interface ChangeCardsDeps {
  functions: CardFunctions
  about(channel: string): Promise<string>
  store: ChangeCardsStore
  now(): number
  newId?: () => string
  /** The person's message under answer; null when there is none. */
  request(): string | null
  record(line: ActionJournalLine): void
  /** Tells the conversation with its next message; false while the Assistant is off. */
  tell(news: { at: number; text: string }): boolean
  /** Sends the person's words to the chat, as their message. */
  say(text: string): void
  log(message: string, error: unknown): void
}

export const STATE_CHANGED = 'This changed since the card was made. Here is how it is now: press Accept again if it is still right.'
export const INTERRUPTED = 'worfy closed while this ran. Check whether it was done before you try again.'
const REQUEST_MAX = 300

const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`)

/** What names a reading: the words the person decides by. */
const seenOf = (changes: readonly Pick<Change, 'id' | 'reading' | 'state'>[]): string =>
  createHash('sha256')
    .update(JSON.stringify(changes.filter(({ state }) => state !== 'done').map(({ id, reading: { title, rows, list, note } }) => [id, title, rows, list, note])))
    .digest('hex')
    .slice(0, 32)

const readingOf = ({ title, about, rows, list, note, link, schedule }: Presented): Reading => {
  const clean = (text: string): string => redactSecrets(text)
  return { title: clean(title), about, rows: rows.map((row) => ({ label: row.label, before: row.before === null ? null : clean(row.before), after: clean(row.after) })), list: list.map(clean), note, link, schedule }
}

export class ChangeCards {
  private state: ChangeCardsFile | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: ChangeCardsDeps) {}

  private load(): ChangeCardsFile {
    if (this.state === null) {
      this.state = this.deps.store.read()
      for (const card of this.state.cards) {
        if (card.state !== 'running') continue
        card.state = 'waiting'
        for (const change of card.changes) if (change.state === 'running') Object.assign(change, { state: 'failed', error: INTERRUPTED })
      }
    }
    return this.state
  }

  private save(): void {
    const state = this.load()
    state.cards.splice(0, Math.max(0, state.cards.length - CARDS_KEPT))
    try {
      this.deps.store.write(state)
    } catch (error) {
      this.deps.log('[assistant] the cards of the chat were not saved', error)
    }
    for (const listener of [...this.listeners]) listener()
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  view(): ChangeCardView[] {
    return this.load().cards.map((card) => ({
      id: card.id,
      at: card.at,
      state: card.state,
      notice: card.notice,
      seen: seenOf(card.changes),
      changes: card.changes.map((change) => ({
        ...change.reading,
        id: change.id,
        machine: change.machine?.name ?? null,
        state: change.state,
        error: change.error,
        undo: change.undone ? 'done' : change.state === 'done' && change.undo !== null ? 'offered' : 'none',
      })),
    }))
  }

  private presentDeps(machine: string | null): PresentDeps & { ready(definition: InvokeChannel): Promise<void> } {
    const known = new Map<string, boolean>()
    return {
      about: this.deps.about,
      has: (channel) => known.get(channel) === true,
      valid: async (channel, input) => (await (await this.deps.functions.definition(channel))?.input.safeParseAsync(input))?.success === true,
      read: async (channel, input) => {
        const result = await this.deps.functions.run(channel, input, machine)
        return result.ok ? (result.value ?? null) : null
      },
      // The names a general card may read beside a write, asked once: `has` answers at once.
      ready: async (definition) => {
        const base = definition.name.slice(0, definition.name.lastIndexOf('.'))
        for (const name of ['get', 'read', 'state'].map((each) => `${base}.${each}`)) known.set(name, (await this.deps.functions.definition(name)) !== undefined)
      },
    }
  }

  private async present(definition: InvokeChannel, input: unknown, machine: string | null): Promise<Presented> {
    const { parsed } = await readInput(definition, input)
    const deps = this.presentDeps(machine)
    await deps.ready(definition)
    return present(definition, parsed, deps)
  }

  /**
   * Puts a change on the card of this turn. Nothing runs. Throws CallRefused, in words for the model, for an input the
   * handler would refuse and for a change that would change nothing.
   */
  async propose(request: { turn: string; definition: InvokeChannel; input: unknown; machine: CallMachine | null; replace?: boolean }): Promise<{ cardId: string; title: string; number: number }> {
    const { turn, definition, machine } = request
    const id = this.newId()
    const input = completed(definition.name, request.input, id)
    await readInput(definition, input)
    const presented = await this.present(definition, input, machine?.id ?? null)
    if (presented.same) throw new CallRefused(`${definition.name}: nothing would change, it is already so.`)
    const state = this.load()
    if (request.replace === true) state.cards = state.cards.filter((card) => card.state !== 'waiting' || card.changes.some((change) => change.state === 'done'))
    let card = state.cards.find((each) => each.turn === turn && each.state === 'waiting')
    if (card === undefined) {
      card = { id: this.newId(), at: this.deps.now(), turn, request: this.deps.request()?.slice(0, REQUEST_MAX) ?? null, state: 'waiting', notice: null, changes: [] }
      state.cards.push(card)
    }
    const change: Change = { id, channel: definition.name, input, machine: machine === null ? null : { id: machine.id, name: machine.name }, reading: readingOf(presented), state: 'waiting', error: null, undo: null, undone: false }
    const at = card.changes.findIndex((each) => each.state !== 'done' && aim(each) === aim(change))
    if (at >= 0) card.changes[at] = change
    else if (card.changes.length < CARD_CHANGES_MAX) card.changes.push(change)
    else throw new CallRefused(`A card takes ${CARD_CHANGES_MAX} changes at most, and this one is full: tell the user what is on it, and go on once they accepted it.`)
    this.save()
    return { cardId: card.id, title: change.reading.title, number: card.changes.length }
  }

  /** Accept, and Try again. Answers false when nothing ran, because the card no longer said what is so. */
  async accept(cardId: string, seen: string, schedule?: ScheduleFields): Promise<boolean> {
    const card = this.card(cardId)
    if (card.state !== 'waiting') throw new Error('This card does not wait any more')
    // Taken at once: a second click, from this window or another, finds the card at work.
    card.state = 'running'
    this.save()
    try {
      if (seen !== seenOf(card.changes) || !(await this.stillShown(card))) {
        card.state = 'waiting'
        card.notice = STATE_CHANGED
        this.save()
        return false
      }
      card.notice = null
      const [only] = card.changes
      // The person's own edits of the new Schedule on its card: what they left is what runs.
      if (schedule !== undefined && card.changes.length === 1 && only?.channel === 'schedules.create') {
        only.input = { ...(only.input as object), fields: schedule }
        only.reading = readingOf(await this.presentOf(only))
      }
      for (const change of card.changes) {
        if (change.state === 'done') continue
        await this.runChange(card, change)
        if (change.state === 'failed') break
      }
      card.state = card.changes.every(({ state }) => state === 'done') ? 'done' : 'waiting'
    } catch (error) {
      card.state = 'waiting'
      this.save()
      throw error
    }
    this.save()
    this.tell(outcomeText(card))
    return true
  }

  private async presentOf(change: Change): Promise<Presented> {
    const definition = await this.deps.functions.definition(change.channel)
    if (definition === undefined) throw new CallRefused(`worfy has no function ${change.channel} any more`)
    return this.present(definition, change.input, change.machine?.id ?? null)
  }

  /** Reads what has not run anew into the card; false when that is not what it showed. */
  private async stillShown(card: Card): Promise<boolean> {
    const before = seenOf(card.changes)
    for (const change of card.changes) {
      if (change.state === 'done') continue
      try {
        const presented = await this.presentOf(change)
        change.reading = readingOf(presented)
        change.error = null
      } catch (error) {
        // What it would change is gone: the card says so, and its handler would refuse.
        change.error = messageOf(error)
        change.state = 'failed'
        return false
      }
      change.state = 'waiting'
    }
    return before === seenOf(card.changes)
  }

  private async runChange(card: Card, change: Change): Promise<void> {
    change.state = 'running'
    this.save()
    let presented: Presented | null = null
    let error: string | null
    try {
      presented = await this.presentOf(change)
      const result = await this.deps.functions.run(change.channel, change.input, change.machine?.id ?? null)
      error = result.ok ? refusalIn(result.value) : shownReason(change.channel, result.error)
      if (result.ok && error === null) change.undo = await this.undoOf(presented, result.value)
    } catch (thrown) {
      error = messageOf(thrown)
    }
    change.state = error === null ? 'done' : 'failed'
    change.error = error === null ? null : redactSecrets(error)
    this.record(card, change, error === null ? change.reading.title : `${change.reading.title}: not done`, change.error)
    this.save()
  }

  /** How to take the change back; a change that ran stays done when that cannot be told. */
  private async undoOf(presented: Presented, output: unknown): Promise<UndoCall | null> {
    try {
      const undo = presented.undo === null ? null : await presented.undo(output)
      if (undo === null) return null
      return (await this.presentDeps(null).valid(undo.channel, undo.input)) ? undo : null
    } catch (error) {
      this.deps.log('[assistant] a change of the chat has no Undo', error)
      return null
    }
  }

  /** Undo of one change: refused when what it wrote was changed since. */
  async undo(cardId: string, changeId: string): Promise<void> {
    const card = this.card(cardId)
    const change = card.changes.find((each) => each.id === changeId)
    if (change === undefined || change.state !== 'done' || change.undo === null || change.undone) throw new Error('There is nothing to undo here')
    const machine = change.machine?.id ?? null
    if (!(await stillSo(change.undo, this.presentDeps(machine).read))) throw new Error('It was changed again since: undo would overwrite that')
    const result = await this.deps.functions.run(change.undo.channel, change.undo.input, machine)
    const error = result.ok ? refusalIn(result.value) : shownReason(change.undo.channel, result.error)
    this.record(card, change, `Undo: ${change.reading.title}`, error)
    if (error !== null) throw new Error(error)
    change.undone = true
    this.save()
    this.tell(`The user undid this change: ${sentence(change.reading.title)}`)
  }

  /** Dismiss; with `correction`, what the person wants instead goes to the chat as their message. */
  dismiss(cardId: string, correction?: string): void {
    const card = this.card(cardId)
    if (card.state !== 'waiting') throw new Error('This card does not wait any more')
    const titles = card.changes.filter(({ state }) => state !== 'done').map(({ reading }) => reading.title)
    // The message first: refused while the Assistant is off, and then the card stays.
    if (correction !== undefined) this.deps.say(`About the card «${titles.join('», «')}», which I did not accept: ${correction}`)
    card.state = 'dismissed'
    card.notice = null
    this.save()
    if (correction === undefined) this.tell(`The user dismissed the card, and nothing of it ran: ${titles.map(sentence).join(' ')}`)
  }

  /** New chat: the cards that wait go; one of which a part ran stays, as it is. */
  newChat(): void {
    const state = this.load()
    const kept = state.cards.filter((card) => card.state !== 'waiting' || card.changes.some(({ state: of }) => of === 'done'))
    for (const card of kept) if (card.state === 'waiting') card.state = 'dismissed'
    state.cards = kept
    state.untold = []
    this.save()
  }

  /** Tells the conversation what it was not told while the Assistant was off. */
  flush(): void {
    const state = this.load()
    if (state.untold.length === 0) return
    const left = state.untold.filter((news) => !this.deps.tell(news))
    if (left.length === state.untold.length) return
    state.untold = left
    this.save()
  }

  private tell(text: string): void {
    const news = { at: this.deps.now(), text }
    if (this.deps.tell(news)) return
    this.load().untold.push(news)
    this.save()
  }

  private record(card: Card, change: Change, text: string, error: string | null): void {
    const { rows, list } = change.reading
    const what = [...rows.map(({ label, before, after }) => `${label}: ${before === null ? '' : `${short(before)} → `}${short(after)}`), ...list.map(short)].join('; ')
    const projectId = change.reading.link !== null && 'projectId' in change.reading.link ? change.reading.link.projectId : null
    try {
      this.deps.record({
        at: this.deps.now(),
        action: change.channel,
        by: 'assistant',
        item: `chat:${card.id}`,
        duty: null,
        projectId,
        itemKind: null,
        itemText: card.request,
        mode: null,
        sessionId: null,
        outcome: error === null ? 'done' : 'refused',
        change: [text, ...(change.machine === null ? [] : [`on ${change.machine.name}`]), ...(what === '' ? [] : [what])].join(' · ').slice(0, 2_000),
        ...(error === null ? {} : { reason: 'failed' as const, detail: error }),
      })
    } catch (failure) {
      this.deps.log('[assistant] a change of the chat is not in the journal', failure)
    }
  }

  private card(id: string): Card {
    const found = this.load().cards.find((card) => card.id === id)
    if (found === undefined) throw new Error('This card is no longer there')
    return found
  }

  private newId(): string {
    return this.deps.newId?.() ?? randomUUID()
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const short = (text: string): string => (text.length > 120 ? `${text.slice(0, 120)}…` : text)

/** What makes two changes of one card one: the function, the Machine and what it is about; the same input otherwise. */
function aim(change: Pick<Change, 'channel' | 'input' | 'machine'>): string {
  const input = change.input
  // Whole settings of one Project or one Machine: the later one says it all.
  const whole = change.channel === 'projects.settings.set' && typeof input === 'object' && input !== null && 'id' in input ? { id: input.id } : input
  return JSON.stringify([change.channel, change.machine?.id ?? null, whole])
}

/** What worfy fills in itself: from where a Schedule was accepted, and the batch of an archive. */
function completed(channel: string, input: unknown, id: string): unknown {
  let given = input
  if (typeof input === 'string') {
    try {
      given = JSON.parse(input)
    } catch {
      return input
    }
  }
  if (typeof given !== 'object' || given === null) return given
  if (channel === 'schedules.create' || channel === 'schedules.accept') return { ...given, from: { kind: 'chat', proposalId: id } }
  if (channel === 'layout.apply' && 'op' in given && typeof given.op === 'object' && given.op !== null && 'op' in given.op && given.op.op === 'archive') return { ...given, op: { batch: `chat-${id}`, ...given.op } }
  return given
}

/** A refusal a handler answers as a value: `{ ok: false, error }`, or a `refused` with words. */
function refusalIn(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  if ('ok' in value && value.ok === false) return 'error' in value && typeof value.error === 'string' ? value.error : 'reason' in value && typeof value.reason === 'string' ? value.reason : 'worfy refused it'
  if ('refused' in value && value.refused !== null && value.refused !== undefined && value.refused !== false) return typeof value.refused === 'string' ? value.refused : JSON.stringify(value.refused)
  return null
}

/** What became of a card, for the conversation: worfy's own words around the titles the card showed. */
function outcomeText(card: Card): string {
  const lines = card.changes.map(({ reading, state, error }) => `${sentence(reading.title)} ${state === 'done' ? 'Done.' : state === 'failed' ? `Not done: ${error ?? 'refused'}` : 'Not run: an earlier change of the card failed.'}`)
  return `The user accepted the card. ${lines.join(' ')}`
}
