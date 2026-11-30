// The model responses of a Claude Code transcript as the readers hand them on (Epic worfy-limits-ledger, ticket 05):
// one UsageRecord per response, with its numbers and the two marks only a reader can set. The readers of Work track
// (src/main/work-track/transcripts.ts), Flight Recorder (src/main/flight-recorder/transcripts.ts) and the pass over
// the other folders of the Claude home (other-projects.ts) share it, so the three count a response alike: by the rule
// of src/shared/usage/response.mjs.
//
// No text of a turn reaches a record: of a `message` a reader keeps only its id, its model and the numbers of its
// usage (responseFields); a refusal of the Limits is read off its text and leaves only the mark `limitsRefused`, as a
// verifier's report leaves only its verdict. A response with no usage gives no record: it is not counted as zero,
// so what the Limits journal saw and the transcripts did not stays «Not counted».
import { isLimitsMessage } from '../../shared/autopilot/resume-at'
import { mergeById, responseOf, type UsageRecord } from '../../shared/usage/response.mjs'

type Json = Record<string, unknown>

/** The model of a response Claude Code wrote itself, not a model call (an error, a refusal of the Limits). */
const SYNTHETIC = '<synthetic>'
/** A value of `usage.speed`: one word ("fast", "standard"), never a text. */
const SPEED = /^[a-z_]{1,32}$/u

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The numeric fields of an object, those it has. */
function numbers(value: Json): Json {
  const kept: Json = {}
  for (const [key, field] of Object.entries(value)) if (typeof field === 'number' && Number.isFinite(field)) kept[key] = field
  return kept
}

/** What a reader keeps of `message.usage`: its numbers, the 5-minute and 1-hour split of its cache write, its speed. */
function usageNumbers(usage: unknown): Json | undefined {
  if (!isJson(usage)) return undefined
  const kept = numbers(usage)
  if (isJson(usage.cache_creation)) kept.cache_creation = numbers(usage.cache_creation)
  if (typeof usage.speed === 'string' && SPEED.test(usage.speed)) kept.speed = usage.speed
  return kept
}

/** What a reader keeps of a transcript's `message` besides its role and its content: the id, the model and the usage numbers. */
export function responseFields(message: Json): Json {
  const kept: Json = {}
  if (typeof message.id === 'string') kept.id = message.id
  if (typeof message.model === 'string') kept.model = message.model
  const usage = usageNumbers(message.usage)
  if (usage !== undefined) kept.usage = usage
  return kept
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((block: unknown) => (isJson(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n')
}

/**
 * An error of the API Claude Code wrote as a response: its own rate limiting says «not your usage limit», and
 * isLimitsMessage would still take its «Rate limited» for the Limits (worfy-retry ticket 01 records the text).
 */
const API_ERROR = /^\s*API Error:|not your usage limit/iu

/**
 * Whether a transcript record is a refusal of the Limits: a response of Claude Code itself whose text says so
 * (isLimitsMessage), and not an error of the API.
 */
export function isLimitsRefusal(record: Json): boolean {
  const message = record.message
  if (record.type !== 'assistant' || !isJson(message) || message.model !== SYNTHETIC) return false
  const text = textOf(message.content)
  return isLimitsMessage(text) && !API_ERROR.test(text)
}

/** Whose responses a list holds: the Session of the file, and the Subagent of a Subagent's own file (null for a Session's). */
export interface Responder {
  session: string
  subagent: string | null
}

/**
 * The responses of one transcript file, fed its records in file order, each response once (the copies of one
 * `message.id` in the file merged by mergeById). `compacted` goes to the first model response after a compaction
 * summary (`isCompactSummary`), past a refusal between them: the losses of the prompt cache pass refusals over
 * (src/shared/usage/cache-loss.ts). `limitsRefused` goes to a refusal of the Limits, a record of no tokens, the text
 * it was known by dropped. A record may come whole or cut down by a reader, which then marks a refusal with
 * `limitsRefused: true`.
 */
export class ResponseList {
  readonly records: UsageRecord[] = []
  private readonly byId = new Map<string, UsageRecord>()
  /** A compaction summary came, and no response after it yet. */
  private summary = false

  constructor(private readonly who: Responder) {}

  take(record: Json): void {
    if (record.isCompactSummary === true) {
      this.summary = true
      return
    }
    const message = record.message
    if (record.type !== 'assistant' || !isJson(message)) return
    const response = record.limitsRefused === true || isLimitsRefusal(record) ? this.refusal(record, message) : responseOf({ type: 'assistant', timestamp: record.timestamp, message: responseFields(message) }, { ...this.who })
    if (response === null) return
    if (this.summary && !response.limitsRefused) [response.compacted, this.summary] = [true, false]
    const seen = response.id === null ? undefined : this.byId.get(response.id)
    if (seen !== undefined) {
      mergeById([seen, response])
      return
    }
    this.records.push(response)
    if (response.id !== null) this.byId.set(response.id, response)
  }

  /** Takes the lines of the file, each a JSON record; a line that is not one is skipped. */
  append(lines: readonly string[]): this {
    for (const line of lines) {
      let record: unknown
      try {
        record = JSON.parse(line)
      } catch {
        continue
      }
      if (isJson(record)) this.take(record)
    }
    return this
  }

  /** A refusal of the Limits: responseOf skips `<synthetic>`, so the reader builds its record, with no tokens. */
  private refusal(record: Json, message: Json): UsageRecord | null {
    const ts = Date.parse(String(record.timestamp))
    if (Number.isNaN(ts)) return null
    const id = typeof message.id === 'string' && message.id !== '' ? message.id : null
    return { ...this.who, id, ts, model: SYNTHETIC, fast: false, input: 0, output: 0, cacheRead: 0, write5m: 0, write1h: 0, compacted: false, limitsRefused: true }
  }
}

/**
 * The records of several files as one list, in time order: a response written in two files (a Subagent's, in its own
 * file and the Session's) counted once (mergeById). The records are copied first: the lists given may be kept in a
 * cache, and a merge changes its first record.
 */
export function oneList(lists: Iterable<readonly UsageRecord[]>): UsageRecord[] {
  const copies: UsageRecord[] = []
  for (const list of lists) for (const record of list) copies.push({ ...record })
  return mergeById(copies).records.sort((a, b) => a.ts - b.ts)
}
