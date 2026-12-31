// The records of a long answer masked for a Linked machine, a step at a time (worfy-polish ticket 619). The Subagents of a
// Session of thousands of them hold tens of MB of text; masked in one go they held the main thread 15-17 seconds, at each
// read. Here the event loop has its turn after every STEP_MS, and a record is masked once.
//
// - The answer is the one a single pass of one masker makes, and it is given out whole, at the end: nothing of it goes
//   before. A table that somebody else writes to meanwhile — the Session's own masker, on a message or an event — is read
//   anew, and the masking goes on from where it was; the records done before are then looked at for the new values, until none
//   is new, and each that may hold one is masked again (MOST_LOOKS). The finds of this answer itself take effect as in one
//   pass: at once where a detector finds them, and wherever else they stand from the next answer on (HistoryMasker).
// - What was masked is kept by the content of the record: a transcript index that started again gives the same records as
//   new objects, and none is masked again. The masked record is the same object then, so the push scheduler sees that
//   nothing changed and a Linked machine is sent only what did (src/shared/push.ts).
// - It holds under a table that only got new values since, for a record with none of them (HistoryMasker.meets). Under other
//   settings, or a table changed in another way — one that lost a find of the last answer, too — all of it goes.
// - Kept is what the last answer of each Session is made of, and no Session longer than KEEP_ASKED_MS after its last question.
import { createHash } from 'node:crypto'
import type { MaskedSession } from '../../masking/store'
import { KEEP_ASKED_MS } from '../../usage/transcript-index/agents'
import type { HistoryMasker, HistoryShape, TableMark } from './masking'

/** How long masking holds the event loop before it gives it a turn, ms; a record begun is ended first. */
export const STEP_MS = 10
/** How many times one answer is begun again for settings that changed meanwhile, or a table that changed otherwise than by new values. */
const MOST_PASSES = 100
/**
 * How many times the records are looked at again for the values the table got meanwhile. Each look is far shorter than the
 * masking, and mostly the first finds none come since. When new ones come faster than a look ends, the answer goes by the
 * table as it was when the last look began, or a later one, as one pass begun then would make it; the next answer is
 * masked with the rest.
 */
const MOST_LOOKS = 5

/** A function that says whether STEP_MS went by since the event loop last had its turn, and one that gives it one. */
export function steps(): { over(): boolean; turn(): Promise<void> } {
  let since = performance.now()
  return {
    over: () => performance.now() - since >= STEP_MS,
    turn: async () => {
      await new Promise<void>((resolve) => setImmediate(resolve))
      since = performance.now()
    },
  }
}

/** Runs `work` to its end, with a turn of the event loop wherever it stands still (`yield`) after STEP_MS. */
export async function inSteps<T>(work: Iterator<void, T>): Promise<T> {
  const step = steps()
  for (;;) {
    const next = work.next()
    if (next.done === true) return next.value
    if (step.over()) await step.turn()
  }
}

/** Records of one shape. */
export interface RecordList {
  records: readonly object[]
  shape: HistoryShape
}

interface MaskedRecord {
  /** What the record is known by: its shape and a digest of its content. */
  key: string
  masked: object
  /** How many values of the table it was masked, or looked at, with. */
  count: number
}

/** What is kept of a Session. */
interface KeptSession {
  /** The table its records were masked by last, as the masker was made with it. */
  table: TableMark
  /** That table with what the masker found since: the records hold the placeholders of those finds too. */
  found: TableMark
  byContent: Map<string, MaskedRecord>
  /** The same by the object the reader gave, which it gives again while the record did not change. */
  byRecord: WeakMap<object, MaskedRecord>
  letGo: NodeJS.Timeout | null
}

export class MaskedRecords {
  private readonly sessions = new Map<string, KeptSession>()
  /** The last answer asked for of each Session: the next one waits for it, or the two would each start again for the finds of the other. */
  private readonly running = new Map<string, Promise<unknown>>()
  private readonly shapes = new Map<HistoryShape, number>()

  constructor(private readonly keepMs: number = KEEP_ASKED_MS) {}

  /** How many masked records are kept. */
  get size(): number {
    return [...this.sessions.values()].reduce((sum, { byContent }) => sum + byContent.size, 0)
  }

  /**
   * The records of each of `lists` masked by a masker of `session`, in their order, its finds saved. `maskers` reads the settings
   * and gives the maskers of the Sessions (historyMaskers); `place` names the folder those settings are of.
   */
  async masked(session: MaskedSession, place: string, maskers: () => (session: MaskedSession) => HistoryMasker, lists: readonly RecordList[]): Promise<object[][]> {
    const key = JSON.stringify([session.vendor, session.id, place])
    const before = this.running.get(key)
    const answer = (async () => {
      await before?.catch(() => undefined)
      return this.pass(key, () => maskers()(session), lists)
    })()
    this.running.set(key, answer)
    try {
      return await answer
    } catch (error) {
      // Its last finds may be in no table: what was masked with them does not stay.
      this.forget(key)
      throw error
    } finally {
      if (this.running.get(key) === answer) this.running.delete(key)
    }
  }

  private async pass(key: string, make: () => HistoryMasker, lists: readonly RecordList[]): Promise<object[][]> {
    const step = steps()
    const all = lists.flatMap(({ records, shape }) => records.map((record) => ({ record, shape })))
    const done: MaskedRecord[] = []
    let masker = make()
    let kept = this.keptFor(key, masker)
    let begun = 1
    let looks = 0
    let waited = false
    /** Whether finds of this answer are in the store's memory alone. */
    let held = false
    /** Goes on with a masker of the table and the settings as they are now; answers whether what is done holds under them. */
    const renew = (): boolean => {
      const before = kept
      masker = make()
      kept = this.keptFor(key, masker)
      if (kept === before) return true
      if (++begun > MOST_PASSES) throw new Error('the Masking table of the Session changed over and over while its history was masked')
      done.length = looks = 0
      return false
    }
    for (let at = 0; ; at++) {
      if (at === all.length) {
        // The settings may have changed meanwhile too: the own word list, by «Always mask».
        const same = !waited || make().goesOnFrom(kept.table) || renew()
        if (same && (done.every(({ count }) => count === masker.count) || ++looks > MOST_LOOKS)) break
        at = 0
      }
      if (step.over()) {
        held = masker.hold() || held
        kept.found = masker.markNow
        await step.turn()
        waited = true
        if (masker.outdated() && !renew()) at = 0
      }
      const { record, shape } = all[at]!
      done[at] = this.recordOf(kept, record, shape, masker)
    }
    masker.save(held)
    kept.found = masker.markNow
    kept.byContent = new Map(done.map((each) => [each.key, each]))
    let from = 0
    return lists.map(({ records }) => done.slice(from, (from += records.length)).map(({ masked }) => masked))
  }

  /** `record` as `masker` masks it: as it was masked before, while that holds. */
  private recordOf(kept: KeptSession, record: object, shape: HistoryShape, masker: HistoryMasker): MaskedRecord {
    const { count } = masker
    let known = kept.byRecord.get(record)
    if (known === undefined) {
      const key = `${this.numberOf(shape)}:${createHash('sha256').update(JSON.stringify(record)).digest('base64')}`
      known = kept.byContent.get(key)
      if (known === undefined) kept.byContent.set(key, (known = { key, masked: masker.masked(record, shape), count }))
      kept.byRecord.set(record, known)
    }
    if (known.count !== count) {
      if (masker.meets(record, shape, known.count)) known.masked = masker.masked(record, shape)
      known.count = count
    }
    return known
  }

  /** What is kept of the Session of `key` that `masker` may go on from: nothing under another table or other settings. */
  private keptFor(key: string, masker: HistoryMasker): KeptSession {
    let kept = this.sessions.get(key)
    const { mark } = masker
    if (kept === undefined || !masker.goesOnFrom(kept.table) || !masker.goesOnFrom(kept.found)) {
      this.forget(key)
      kept = { table: mark, found: mark, byContent: new Map(), byRecord: new WeakMap(), letGo: null }
      this.sessions.set(key, kept)
    }
    kept.table = kept.found = mark
    if (kept.letGo !== null) clearTimeout(kept.letGo)
    const asked = kept
    kept.letGo = setTimeout(() => {
      if (this.sessions.get(key) === asked) this.sessions.delete(key)
    }, this.keepMs).unref()
    return kept
  }

  private forget(key: string): void {
    const letGo = this.sessions.get(key)?.letGo
    if (letGo) clearTimeout(letGo)
    this.sessions.delete(key)
  }

  private numberOf(shape: HistoryShape): number {
    let number = this.shapes.get(shape)
    if (number === undefined) this.shapes.set(shape, (number = this.shapes.size))
    return number
  }
}
