// The cards of the changes the chat of the Assistant proposes, and what the person's clicks do (worfy-polish ticket 557,
// point 6). worfy_call puts a change here (propose); nothing runs until Accept.
//
// - One card per message of the person: the changes of one turn of the chat gather on its waiting card, in their order. The
//   same change asked twice is there once; a second change of the settings of one Project is added to the first.
// - What the card shows is read from the input that will run and from the state now (present.ts). Accept reads both again,
//   before anything runs: when that is not what the person saw (`seen`), nothing runs, and the card shows what is so now and
//   says that it changed.
// - The changes run one after another, by the handlers of the window. What an answer says of the change is read by
//   outcomes.ts: done, refused, or asked again. Anything but done stops the rest; Try again runs what has not run.
// - A question of the handler (`asked`) stands on the card until it is answered, whatever else the card has to say. The next
//   Accept is the person's yes to that question and to no other: the handler is asked once more without the yes, and only
//   the same question, about the same things, is answered. Another one is shown anew. The yes is never in the input the
//   card keeps, nor in what the model sends (yes.ts).
// - Every change that ran or was refused is a line of the journal of actions, with the person's message it came from.
// - The conversation learns the outcome with the person's next message (`tell`); what it could not be told yet waits here.
// - The cards are in a file of worfy's data folder, so they outlive a restart. A change that ran when worfy closed is shown
//   as interrupted, not as done; whether it was done nobody knows (`interrupted`), and neither Dismiss nor New chat says
//   that nothing ran. New chat takes the other waiting cards away.
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { CARD_CHANGES_MAX, CARD_STATES, CARDS_KEPT, CHANGE_STATES, readingSchema, type ChangeCardView, type Reading } from '../../../shared/assistant/change-cards'
import type { ActionJournalLine } from '../../../shared/assistant/actions'
import { shownReason, type InvokeChannel, type IpcResult } from '../../../shared/ipc/channels'
import type { ScheduleFields } from '../../../shared/schedules/schedule'
import { redactSecrets } from '../../../shared/terminal-ai/redact'
import { visible, visibleLines } from '../../../shared/visible'
import { idOn } from '../home/ids'
import { CallRefused, readInput, textAsJson, type CallMachine } from './calls'
import { withoutHidden } from './closed'
import { ANSWERING, outcomeOf, questionOf, type Outcome } from './outcomes'
import { freshened, present, stillSo, type PresentDeps, type Presented } from './present'
import { withoutYes } from './yes'

// A function without an input is called with none, which JSON leaves out: `input` may be absent.
const undoSchema = z.object({ channel: z.string(), input: z.unknown().optional(), still: z.object({ channel: z.string(), input: z.unknown().optional(), of: z.object({ list: z.string(), id: z.string() }).optional(), value: z.string() }).nullable(), fresh: z.array(z.string()).optional() })

const changeSchema = z.object({
  id: z.string(),
  channel: z.string(),
  input: z.unknown().optional(),
  machine: z.object({ id: z.string(), name: z.string() }).nullable(),
  reading: readingSchema,
  /** Presented.projects; absent in a file written before worfy-polish 584. */
  projects: z.array(z.string()).optional(),
  state: z.enum(CHANGE_STATES),
  error: z.string().nullable(),
  /** What its answer adds to «Done». */
  result: z.string().nullable().default(null),
  /** worfy closed while it ran, and it has not run to an end since. */
  interrupted: z.boolean().default(false),
  /** What its handler asks before it does it, and the fields the person's yes is. */
  asked: z.object({ text: z.string(), yes: z.record(z.string(), z.unknown()) }).nullable().default(null),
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
  changes: z.array(changeSchema).min(1),
})
type Card = z.output<typeof cardSchema>

const newsSchema = z.object({ at: z.number(), text: z.string() })

export const changeCardsFileSchema = z.object({ cards: z.array(cardSchema), untold: z.array(newsSchema) })
export type ChangeCardsFile = z.output<typeof changeCardsFileSchema>

/** The file as it is read: its parts are checked one by one (readableParts), so a part of another build costs that part. */
export const changeCardsPartsSchema = z.object({ cards: z.array(z.unknown()), untold: z.array(z.unknown()) })

/** The cards and the news that can be read, and how many cannot. */
export function readableParts(parts: z.output<typeof changeCardsPartsSchema>): { state: ChangeCardsFile; lost: number } {
  const readable = <T>(schema: z.ZodType<T>, values: readonly unknown[]): T[] => values.flatMap((value) => schema.safeParse(value).data ?? [])
  const state = { cards: readable(cardSchema, parts.cards), untold: readable(newsSchema, parts.untold) }
  return { state, lost: parts.cards.length + parts.untold.length - state.cards.length - state.untold.length }
}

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
  /** Whether a Project is local to this Machine: what is of it never goes to another one. */
  localOnly(projectId: string): boolean
  /** Tells the conversation with its next message; false while the Assistant is off. */
  tell(news: { at: number; text: string }): boolean
  /** Sends the person's words to the chat, as their message. */
  say(text: string): void
  log(message: string, error: unknown): void
}

export const STATE_CHANGED = 'This changed since the card was made. Here is how it is now: press Accept again if it is still right.'
export const INTERRUPTED = 'worfy closed while this ran. Check whether it was done before you try again.'
const REQUEST_MAX = 300
/** The most characters of an answer the conversation gets with an outcome: as one answer of worfy_call. */
const ANSWER_MAX_CHARS = 20_000

const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`)
const sentences = (changes: readonly Pick<Change, 'reading'>[]): string => changes.map(({ reading }) => sentence(reading.title)).join(' ')

/** What names a reading: the words the person decides by, a question of the handler among them. */
const seenOf = (changes: readonly Pick<Change, 'id' | 'reading' | 'state' | 'asked'>[]): string =>
  createHash('sha256')
    .update(JSON.stringify(changes.filter(({ state }) => state !== 'done').map(({ id, asked, reading: { title, rows, list, note } }) => [id, title, rows, list, note, asked?.text ?? null])))
    .digest('hex')
    .slice(0, 32)

/** Text of a card: no secret, and nothing in it that hides or turns the text around it. */
const line = (text: string): string => visible(redactSecrets(text))
const value = (text: string): string => visibleLines(redactSecrets(text))

function readingOf({ title, about, rows, list, note, link, schedule }: Presented): Reading {
  // The ready card of a Schedule draws the fields themselves, in fields to change: not a text with something hidden in it.
  const plain = schedule === null || [schedule.name, schedule.model].every((text) => visible(text) === text) && visibleLines(schedule.prompt) === schedule.prompt
  return {
    title: line(title),
    about,
    rows: rows.map((row) => ({ label: line(row.label), before: row.before === null ? null : value(row.before), after: value(row.after) })),
    list: list.map(line),
    note: note === null ? null : value(note),
    link,
    schedule: plain ? schedule : null,
  }
}

/** What stands above the changes of a card: what became of it, and the question that waits for the person. */
function noticeOf({ state, notice, changes }: Card): string | null {
  const asked = state === 'waiting' ? changes.find((change) => change.state !== 'done' && change.asked !== null)?.asked?.text : undefined
  return asked === undefined ? notice : notice === null ? value(asked) : `${notice}\n${value(asked)}`
}

/** Something of it was done, or may have been: such a card says so until the person is through with it. */
const begun = (card: Card): boolean => card.changes.some(({ state, interrupted }) => state === 'done' || interrupted)

export class ChangeCards {
  private state: ChangeCardsFile | null = null
  private readonly listeners = new Set<() => void>()
  /** The changes an Undo is under way for: a second click finds them taken. */
  private readonly undoing = new Set<string>()

  constructor(private readonly deps: ChangeCardsDeps) {}

  private load(): ChangeCardsFile {
    if (this.state === null) {
      this.state = this.deps.store.read()
      for (const card of this.state.cards) {
        if (card.state !== 'running') continue
        card.state = 'waiting'
        for (const change of card.changes) if (change.state === 'running') Object.assign(change, { state: 'failed', error: INTERRUPTED, interrupted: true })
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
      notice: noticeOf(card),
      seen: seenOf(card.changes),
      changes: card.changes.map((change) => ({
        ...change.reading,
        id: change.id,
        machine: change.machine?.name ?? null,
        state: change.state,
        error: change.error,
        result: change.result,
        undo: change.undone ? 'done' : change.state === 'done' && change.undo !== null ? 'offered' : 'none',
      })),
    }))
  }

  private presentDeps(machine: Change['machine']): PresentDeps & { ready(definition: InvokeChannel): Promise<void> } {
    const known = new Map<string, boolean>()
    return {
      machine: machine?.name ?? null,
      about: this.deps.about,
      has: (channel) => known.get(channel) === true,
      valid: async (channel, input) => (await (await this.deps.functions.definition(channel))?.input.safeParseAsync(input))?.success === true,
      read: async (channel, input) => {
        const result = await this.deps.functions.run(channel, input, machine?.id ?? null)
        return result.ok ? (result.value ?? null) : null
      },
      // The names a general card may read beside a write, asked once: `has` answers at once.
      ready: async (definition) => {
        const base = definition.name.slice(0, definition.name.lastIndexOf('.'))
        for (const name of ['get', 'read', 'state'].map((each) => `${base}.${each}`)) known.set(name, (await this.deps.functions.definition(name)) !== undefined)
      },
    }
  }

  private async present(definition: InvokeChannel, input: unknown, machine: Change['machine']): Promise<Presented> {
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
    const waits = (card: Card): boolean => card.turn === turn && card.state === 'waiting'
    const id = this.newId()
    // The input as it will run: with what worfy fills in, and none at all where the function takes none.
    let { input } = await readInput(definition, completed(definition.name, request.input, id))
    const about = aim({ channel: definition.name, input, machine })
    const twin = (card: Card | undefined): number => card?.changes.findIndex((each) => each.state !== 'done' && aim(each) === about) ?? -1
    if (definition.name === 'projects.settings.set' && request.replace !== true) {
      const card = this.load().cards.find(waits)
      const first = card?.changes[twin(card)]
      if (first !== undefined) input = (await readInput(definition, await this.addedTo(first, input))).input
    }
    const presented = await this.present(definition, input, machine)
    if (presented.same) throw new CallRefused(`${definition.name}: nothing would change, it is already so.`)
    const state = this.load()
    if (request.replace === true) state.cards = state.cards.filter((card) => card.state !== 'waiting' || begun(card))
    let card = state.cards.find(waits)
    const change: Change = { id, channel: definition.name, input, machine: machine === null ? null : { id: machine.id, name: machine.name }, reading: readingOf(presented), projects: presented.projects, state: 'waiting', error: null, result: null, interrupted: false, asked: null, undo: null, undone: false }
    if (card === undefined) {
      card = { id: this.newId(), at: this.deps.now(), turn, request: this.deps.request()?.slice(0, REQUEST_MAX) ?? null, state: 'waiting', notice: null, changes: [change] }
      state.cards.push(card)
    } else {
      const at = twin(card)
      if (at >= 0) card.changes[at] = { ...change, interrupted: card.changes[at]?.interrupted ?? false }
      else if (card.changes.length < CARD_CHANGES_MAX) card.changes.push(change)
      else throw new CallRefused(`A card takes ${CARD_CHANGES_MAX} changes at most, and this one is full: tell the user what is on it, and go on once they accepted it.`)
    }
    this.save()
    return { cardId: card.id, title: change.reading.title, number: card.changes.length }
  }

  /** The settings of a Project a second call asks for, with what the waiting first one changes: both write them whole. */
  private async addedTo(first: Change, input: unknown): Promise<unknown> {
    const [before, after] = [first.input, input] as { id: string; settings: object }[]
    if (before === undefined || after === undefined) return input
    const now = await this.presentDeps(first.machine).read('projects.settings.get', { id: after.id })
    return { ...after, settings: added(before.settings, after.settings, now) }
  }

  /** Accept, and Try again. Answers false when nothing ran, because the card no longer said what is so. */
  async accept(cardId: string, seen: string, schedule?: ScheduleFields): Promise<boolean> {
    const card = this.card(cardId)
    if (card.state !== 'waiting') throw new Error('This card does not wait any more')
    // Taken at once: a second click, from this window or another, finds the card at work.
    card.state = 'running'
    this.save()
    const answers: string[] = []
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
        const answer = await this.runChange(card, change)
        if (answer !== null) answers.push(answer)
        if ((change.state as Change['state']) !== 'done') break
      }
      card.state = card.changes.every(({ state }) => state === 'done') ? 'done' : 'waiting'
    } catch (error) {
      card.state = 'waiting'
      this.save()
      throw error
    }
    this.save()
    this.tell([outcomeText(card), ...answers].join('\n'))
    return true
  }

  private async presentOf(change: Change): Promise<Presented> {
    const definition = await this.deps.functions.definition(change.channel)
    if (definition === undefined) throw new CallRefused(`worfy has no function ${change.channel} any more`)
    return this.present(definition, change.input, change.machine)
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
        change.error = value(messageOf(error))
        change.state = 'failed'
        return false
      }
      change.state = 'waiting'
    }
    return before === seenOf(card.changes)
  }

  /** Runs one change; answers what the conversation gets of a function asked for its answer. */
  private async runChange(card: Card, change: Change): Promise<string | null> {
    change.state = 'running'
    this.save()
    let outcome: Outcome
    let answer: string | null = null
    try {
      const presented = await this.presentOf(change)
      change.projects = presented.projects
      const { asked } = change
      let result = await this.runOnce(change, {})
      outcome = result.outcome
      // The yes is to the question the person read: asked again, it must be the same one, about the same things.
      if (outcome.kind === 'asks' && asked !== null && asked.text === outcome.text && same(asked.yes, outcome.yes)) {
        result = await this.runOnce(change, asked.yes)
        outcome = result.outcome
      }
      if (result.ok && outcome.kind === 'done') {
        await this.settle(change, presented, result.value, outcome.note)
        if (ANSWERING.has(change.channel)) answer = answerText(change.channel, result.value)
      }
    } catch (thrown) {
      outcome = { kind: 'refused', text: messageOf(thrown) }
    }
    change.interrupted = false
    // Its handler did nothing and asks: the change waits again, with the question.
    change.asked = outcome.kind === 'asks' ? { text: outcome.text, yes: { ...outcome.yes } } : null
    if (outcome.kind === 'asks') {
      change.state = 'waiting'
      this.save()
      return null
    }
    change.state = outcome.kind === 'done' ? 'done' : 'failed'
    change.error = outcome.kind === 'done' ? null : value(outcome.text)
    this.record(card, change, outcome.kind === 'done' ? change.reading.title : `${change.reading.title}: not done`, change.error)
    this.save()
    return answer
  }

  /** One call of the handler of `change`, with `yes` in its input, and what its answer says. */
  private async runOnce({ channel, input, machine }: Change, yes: Readonly<Record<string, unknown>>): Promise<{ ok: boolean; value: unknown; outcome: Outcome }> {
    const whole = Object.keys(yes).length === 0 ? input : { ...(input as object), ...yes }
    const result = await this.deps.functions.run(channel, whole, machine?.id ?? null)
    if (result.ok) return { ok: true, value: result.value, outcome: outcomeOf(channel, withoutHidden(channel, result.value), whole) }
    const text = shownReason(channel, result.error)
    return { ok: false, value: undefined, outcome: questionOf(channel, text) ?? { kind: 'refused', text } }
  }

  /** What a change that ran left behind, and how to take it back; it stays done when that cannot be told. */
  private async settle(change: Change, presented: Presented, output: unknown, note: string | null): Promise<void> {
    const notes = [note]
    try {
      const became = presented.became === null ? null : await presented.became()
      if (became !== null) {
        change.reading = { ...change.reading, title: line(became.title), list: became.list.map(line) }
        notes.push(became.note)
      }
    } catch (error) {
      this.deps.log('[assistant] what became of a change of the chat was not read', error)
    }
    const words = notes.filter((each) => each !== null).join(' ')
    change.result = words === '' ? null : value(words)
    try {
      const undo = presented.undo === null ? null : await presented.undo(output)
      change.undo = undo !== null && (await this.presentDeps(null).valid(undo.channel, undo.input)) ? undo : null
    } catch (error) {
      this.deps.log('[assistant] a change of the chat has no Undo', error)
      change.undo = null
    }
  }

  /** Undo of one change: refused when what it wrote was changed since. */
  async undo(cardId: string, changeId: string): Promise<void> {
    const card = this.card(cardId)
    const change = card.changes.find((each) => each.id === changeId)
    if (change === undefined || change.state !== 'done' || change.undo === null || change.undone || this.undoing.has(changeId)) throw new Error('There is nothing to undo here')
    this.undoing.add(changeId)
    try {
      const { undo, machine } = change
      if (!(await stillSo(undo, this.presentDeps(machine).read))) throw new Error('It was changed again since: undo would overwrite that')
      const input = await freshened(undo, this.presentDeps(machine).read)
      const result = await this.deps.functions.run(undo.channel, input, machine?.id ?? null)
      const outcome: Outcome = result.ok ? outcomeOf(undo.channel, result.value, input) : { kind: 'refused', text: shownReason(undo.channel, result.error) }
      const error = outcome.kind === 'done' ? null : value(outcome.text)
      this.record(card, change, `Undo: ${change.reading.title}`, error)
      if (error !== null) throw new Error(error)
      change.undone = true
      this.save()
      this.tell(`The user undid this change: ${sentence(change.reading.title)}`)
    } finally {
      this.undoing.delete(changeId)
    }
  }

  /** Dismiss; with `correction`, what the person wants instead goes to the chat as their message. */
  dismiss(cardId: string, correction?: string): void {
    const card = this.card(cardId)
    if (card.state !== 'waiting') throw new Error('This card does not wait any more')
    const open = card.changes.filter(({ state }) => state !== 'done')
    const perhaps = open.filter(({ interrupted }) => interrupted)
    const names = (changes: readonly Change[]): string => `«${changes.map(({ reading }) => reading.title).join('», «')}»`
    // The message first: refused while the Assistant is off, and then the card stays.
    if (correction !== undefined) this.deps.say(`About the card ${names(open)}, which I did not accept${perhaps.length === 0 ? '' : ` (worfy closed while this ran, so it may have been done: ${names(perhaps)})`}: ${correction}`)
    card.state = 'dismissed'
    card.notice = null
    this.save()
    if (correction !== undefined) return
    const ran = card.changes.filter(({ state }) => state === 'done')
    const not = open.filter(({ interrupted }) => !interrupted)
    if (!begun(card)) return this.tell(`The user dismissed the card, and nothing of it ran: ${sentences(not)}`)
    this.tell(
      ['The user dismissed the rest of the card.', ...(ran.length === 0 ? [] : [`Done before: ${sentences(ran)}`]), ...(perhaps.length === 0 ? [] : [`worfy closed while this ran, so it may have been done; read the state before you speak of it: ${sentences(perhaps)}`]), ...(not.length === 0 ? [] : [`Not run: ${sentences(not)}`])].join(' '),
    )
  }

  /** New chat: the cards that wait go; one of which a part ran, or may have, stays as it is. */
  newChat(): void {
    const state = this.load()
    const kept = state.cards.filter((card) => card.state !== 'waiting' || begun(card))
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
    const { link } = change.reading
    const projects = change.projects ?? (link !== null && 'projectId' in link ? [link.projectId] : [])
    // Of a Schedule that moves: the Project local to this Machine, so that the line stays here too, else the one it is in now.
    const about = (change.machine === null ? projects.find((id) => this.deps.localOnly(id)) : undefined) ?? projects.at(-1) ?? null
    const projectId = about === null || change.machine === null ? about : idOn(change.machine.id, about)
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
const isRecord = (given: unknown): given is Record<string, unknown> => typeof given === 'object' && given !== null && !Array.isArray(given)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** What makes two changes of one card one: the function, the Machine and what it is about; the same input otherwise. */
function aim(change: Pick<Change, 'channel' | 'input'> & { machine: { id: string } | null }): string {
  const { channel, input } = change
  return JSON.stringify([channel, change.machine?.id ?? null, isRecord(input) ? subject(channel, input) : input])
}

/** The input of a change without what differs between two askings of the same: the settings of a Project, and worfy's own marks (completed). */
function subject(channel: string, input: Record<string, unknown>): unknown {
  if (channel === 'projects.settings.set') return { id: input.id }
  if (channel === 'schedules.create' || channel === 'schedules.accept') return { ...input, from: null }
  if (channel === 'layout.apply' && isRecord(input.op) && input.op.op === 'archive') return { ...input, op: { ...input.op, batch: null } }
  return input
}

/**
 * `second` with what `first` changes of `now` and it does not, field by field: both were written whole from the same state,
 * so a value of `second` that is as it is now is not a wish.
 */
function added(first: unknown, second: unknown, now: unknown): unknown {
  if (!isRecord(first) || !isRecord(second)) return same(second, now) ? first : second
  const is = isRecord(now) ? now : {}
  return Object.fromEntries(
    [...new Set([...Object.keys(first), ...Object.keys(second)])].flatMap((key): [string, unknown][] => {
      // A field one of them leaves out: taken away by it when the other has it as it is now, else the other's own.
      if (second[key] === undefined) return first[key] === undefined || (is[key] !== undefined && same(first[key], is[key])) ? [] : [[key, first[key]]]
      if (first[key] === undefined) return is[key] !== undefined && same(second[key], is[key]) ? [] : [[key, second[key]]]
      return [[key, added(first[key], second[key], is[key])]]
    }),
  )
}

/**
 * The input of the model as it goes on the card: without a yes only the person gives (yes.ts), and with what worfy fills in
 * itself: from where a Schedule was accepted, and the batch of an archive, by which Undo finds it.
 */
function completed(channel: string, input: unknown, id: string): unknown {
  const given = withoutYes(channel, textAsJson(input))
  if (!isRecord(given)) return given
  if (channel === 'schedules.create' || channel === 'schedules.accept') return { ...given, from: { kind: 'chat', proposalId: id } }
  if (channel === 'layout.apply' && isRecord(given.op) && given.op.op === 'archive') return { ...given, op: { ...given.op, batch: `chat-${id}` } }
  // Without an alias given beside it the model is itself: the old alias would lead to the old one.
  if (channel === 'schedules.update' && isRecord(given.fields) && given.fields.model !== undefined && given.fields.modelAlias === undefined) return { ...given, fields: { ...given.fields, modelAlias: null } }
  return given
}

/** What a function asked for its answer answered, for the conversation: data, as every news of a card (session/prompt.ts). */
function answerText(channel: string, output: unknown): string {
  const text = redactSecrets(JSON.stringify(withoutHidden(channel, output)) ?? 'nothing')
  return `${channel} answered: ${text.length > ANSWER_MAX_CHARS ? `${text.slice(0, ANSWER_MAX_CHARS)}… (${text.length - ANSWER_MAX_CHARS} characters are left out)` : text}`
}

/** What became of a card, for the conversation: worfy's own words around the titles the card showed. */
function outcomeText(card: Card): string {
  const stopped = card.changes.findIndex(({ state }) => state !== 'done')
  const became = ({ state, error, result, asked }: Change, index: number): string => {
    if (state === 'done') return result === null ? 'Done.' : `Done. ${sentence(result)}`
    if (state === 'failed') return `Not done: ${error ?? 'refused'}`
    if (index === stopped) return `Not run yet: worfy asks the user once more, and the card waits for it: ${asked?.text ?? ''}`
    return `Not run: an earlier change of the card ${card.changes[stopped]?.state === 'failed' ? 'failed' : 'waits'}.`
  }
  return `The user accepted the card. ${card.changes.map((change, index) => `${sentence(change.reading.title)} ${became(change, index)}`).join(' ')}`
}
