// The weekly analytics of the developer (worfy-insights ticket 12): his key and the weeks he has read. Both lie in a folder of
// their own, `<data folder>/insights/week/` (0700, ADR-0005), which is there only while he has a key:
//
// - `key.json`: the key, in a FileSecretStore as the other keys of worfy (ADR-0052, ADR-0111);
// - `numbers.json`: the last answer of the server about each week, so that they can be seen without a network.
//
// The key goes into one header (read.ts) and one file. Nobody is told it, no message here quotes it, and no Report has it: the
// count of errors reads neither file. Removing it deletes the folder whole, also what was set aside there as unreadable.
import { join } from 'node:path'
import { z } from 'zod'
import { weekSchema, type Week } from '../../../shared/insights/week'
import type { WeekProblem, WeekRead } from '../../../shared/ipc/insights-week'
import { FileSecretStore } from '../../link/secrets'
import { readJsonFile } from '../../storage/json-file'
import { removeTree } from '../../storage/remove'
import { reasonOf } from '../collect'
import { writePrivate } from '../outbox'
import { askWeek, type Asking } from './read'

export const KEY_FILE = 'key.json'
export const NUMBERS_FILE = 'numbers.json'
/** The name of the key in its file. */
const KEY = 'owner'
/** How many weeks are kept: half a year. */
export const WEEKS_KEPT = 26

/** What the server takes: 32 characters or more, none that a header cannot carry. */
const KEY_FORM = /^[!-~]{32,}$/
export const NO_KEY = 'This is not a key: it has at least 32 characters and no spaces.'

const numbersSchema = z.object({ v: z.literal(1), weeks: z.array(z.object({ read: z.iso.datetime(), numbers: weekSchema })) })
type Kept = z.infer<typeof numbersSchema>['weeks'][number]

export interface OwnerWeeksOptions {
  /** <data folder>/insights/week. */
  folder: string
  address: () => URL | null | Promise<URL | null>
  version: () => string
  /** What a test puts in the place of the network. */
  through?: Omit<Asking, 'address' | 'key' | 'version'>
  now?: () => number
  warn?: (message: string) => void
}

export class OwnerWeeks {
  private secrets: FileSecretStore
  /** Counts the keys: the answer to an earlier one is not kept. */
  private keys = 0

  constructor(private readonly options: OwnerWeeksOptions) {
    this.secrets = this.store()
  }

  hasKey(): boolean {
    return this.secrets.get(KEY) !== undefined
  }

  /** Keeps `text` as the key; throws when it is none, or the disk refuses it. */
  setKey(text: string): void {
    const key = text.trim()
    if (!KEY_FORM.test(key)) throw new Error(NO_KEY)
    this.secrets.set(KEY, key)
    this.keys += 1
  }

  /** Deletes the key and every number; throws when something is still there. */
  removeKey(): void {
    this.keys += 1
    try {
      removeTree(this.options.folder)
    } finally {
      // It read the file once: from now on it says what is there.
      this.secrets = this.store()
    }
  }

  /** The numbers of `week`, null for the last one that has ended: from the server, else those that were read last. */
  async read(week: string | null): Promise<WeekRead> {
    const key = this.secrets.get(KEY)
    if (key === undefined) return { problem: { kind: 'refused' }, numbers: null, read: null }
    const asked = this.keys
    const address = await this.options.address()
    const answer: Week | WeekProblem = address === null ? { kind: 'no-server' } : await askWeek({ ...this.options.through, address, key, version: this.options.version() }, week)
    // The key was removed or replaced meanwhile: nothing is written after that, and nothing shown.
    if (asked !== this.keys) return { problem: { kind: 'refused' }, numbers: null, read: null }
    if (!('kind' in answer)) return { problem: null, ...this.keep(answer) }
    const kept = this.kept()
    const last = week === null ? lastEnded(kept) : kept.find(({ numbers }) => numbers.week === week)
    return { problem: answer, numbers: last?.numbers ?? null, read: last?.read ?? null }
  }

  private store(): FileSecretStore {
    return new FileSecretStore(join(this.options.folder, KEY_FILE), 'insights')
  }

  private kept(): readonly Kept[] {
    try {
      return readJsonFile(join(this.options.folder, NUMBERS_FILE), numbersSchema)?.weeks ?? []
    } catch (error) {
      this.warn(`the weeks read before could not be read: ${reasonOf(error)}`)
      return []
    }
  }

  private keep(numbers: Week): Kept {
    const now: Kept = { read: new Date((this.options.now ?? Date.now)()).toISOString(), numbers }
    const weeks = [now, ...this.kept().filter((each) => each.numbers.week !== numbers.week)].sort(newestFirst).slice(0, WEEKS_KEPT)
    try {
      writePrivate(this.options.folder, NUMBERS_FILE, numbersSchema, { v: 1, weeks })
    } catch (error) {
      this.warn(`the week could not be kept, so it is not there without a network: ${reasonOf(error)}`)
    }
    return now
  }

  private warn(message: string): void {
    ;(this.options.warn ?? ((text) => console.warn(`[insights] ${text}`)))(message)
  }
}

/** `2027-W01` comes after `2026-W53`, as text too. */
const newestFirst = (a: Kept, b: Kept): number => (a.numbers.week < b.numbers.week ? 1 : -1)

/** The newest week that was over when it was read; the newest one when there is none. */
const lastEnded = (kept: readonly Kept[]): Kept | undefined => kept.find(({ numbers }) => numbers.week < numbers.running) ?? kept[0]
