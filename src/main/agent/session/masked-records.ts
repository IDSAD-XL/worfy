// The records of a long answer masked for a Linked machine, a step at a time (worfy-polish ticket 619). The Subagents of a
// Session of thousands of them hold tens of MB of text; masked in one go they held the main thread 15-17 seconds, at each
// read. Here the event loop has its turn after every STEP_MS, and a record is masked once.
//
// - The answer is the one a single pass of one masker makes, and it is given out whole, at the end: nothing of it goes
//   before. A table that somebody else writes to meanwhile — the Session's own masker, on a message or an event — is read
//   anew, and the records masked before are looked at again under it: each that may hold a new value is masked again. The
//   finds of this answer itself take effect as in one pass: at once where a detector finds them, and wherever else they
//   stand from the next answer on (HistoryMasker).
// - What was masked is kept by the content of the record: a transcript index that started again gives the same records as
//   new objects, and none is masked again. The masked record is the same object then, so the push scheduler sees that
//   nothing changed and a Linked machine is sent only what did (src/shared/push.ts).
// - It holds under a table that only got new values since, for a record with none of them (HistoryMasker.meets). Under other
//   settings, or a table changed in another way, all of it goes.
// - Kept is what the last answer of each Session is made of, and no Session longer than KEEP_ASKED_MS after its last question.
import { createHash } from 'node:crypto'
import type { MaskedSession } from '../../masking/store'
import { KEEP_ASKED_MS } from '../../usage/transcript-index/agents'
import type { HistoryMasker, HistoryShape } from './masking'

/** How long masking holds the event loop before it gives it a turn, ms; a record begun is ended first. */
export const STEP_MS = 10
/** How many times one answer is begun again for a table or settings that changed meanwhile. */
const MOST_PASSES = 100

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
  /** The masker its records were masked by last: how many values its table had, and its basis. */
  count: number
  basis: string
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
    } finally {
      if (this.running.get(key) === answer) this.running.delete(key)
    }
  }

  private async pass(key: string, make: () => HistoryMasker, lists: readonly RecordList[]): Promise<object[][]> {
    const step = steps()
    for (let passes = 0; passes < MOST_PASSES; passes++) {
      const masker = make()
      const count = masker.count
      const kept = this.sessionFor(key, masker, count)
      const used = new Map<string, MaskedRecord>()
      let waited = false
      let outdated = false
      const answer: object[][] = []
      for (const { records, shape } of lists) {
        const masked: object[] = []
        for (const record of records) {
          if (step.over()) {
            masker.hold()
            await step.turn()
            waited = true
            if ((outdated = masker.outdated())) break
          }
          const each = this.recordOf(kept, record, shape, masker, count)
          used.set(each.key, each)
          masked.push(each.masked)
        }
        if (outdated) break
        answer.push(masked)
      }
      // The settings may have changed meanwhile too: the own word list, by «Always mask».
      if (outdated || (waited && make().basisOf(count) !== kept.basis)) continue
      masker.save()
      kept.byContent = used
      return answer
    }
    throw new Error('the Masking table of the Session changed over and over while its history was masked')
  }

  /** `record` as `masker`, whose table has `count` values, masks it: as it was masked before, while that holds. */
  private recordOf(kept: KeptSession, record: object, shape: HistoryShape, masker: HistoryMasker, count: number): MaskedRecord {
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
  private sessionFor(key: string, masker: HistoryMasker, count: number): KeptSession {
    let kept = this.sessions.get(key)
    if (kept === undefined || kept.count > count || masker.basisOf(kept.count) !== kept.basis) {
      if (kept?.letGo) clearTimeout(kept.letGo)
      kept = { count, basis: '', byContent: new Map(), byRecord: new WeakMap(), letGo: null }
      this.sessions.set(key, kept)
    }
    if (kept.count !== count || kept.basis === '') Object.assign(kept, { count, basis: masker.basis })
    if (kept.letGo !== null) clearTimeout(kept.letGo)
    const asked = kept
    kept.letGo = setTimeout(() => {
      if (this.sessions.get(key) === asked) this.sessions.delete(key)
    }, this.keepMs).unref()
    return kept
  }

  private numberOf(shape: HistoryShape): number {
    let number = this.shapes.get(shape)
    if (number === undefined) this.shapes.set(shape, (number = this.shapes.size))
    return number
  }
}
