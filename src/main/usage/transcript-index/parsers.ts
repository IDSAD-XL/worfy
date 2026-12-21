// The parses of a Claude Code transcript file as it grows, for the Work track reader (src/main/work-track/transcripts.ts)
// and the pass over the other folders of the Claude home (src/main/usage/other-projects.ts), with no import of Electron
// or of a module that watches or spawns: the transcript index (index.ts) runs them in a worker thread (worfy-polish
// ticket 193). Each parse takes the complete lines of its file in file order (`take`), and is saved as plain JSON and
// loaded again (`save`, `load`) for the index on disk: what it keeps of a line is only what the readers read (no text).
import type { UsageRecord } from '../../../shared/usage/response.mjs'
import { mergeById, responseOf } from '../../../shared/usage/response.mjs'
import { TranscriptParse } from '../../../shared/flight-recorder/from-transcript'
import { AGENT_TOOLS } from '../../../shared/transcript/subagents'
import { findVerdict } from '../../../shared/workflow/verdict.mjs'
import { isLimitsRefusal, ResponseList, responseFields, type Responder } from '../transcript-responses'

type Iso = string
type Json = Record<string, unknown>

/** A parse of a file that the file's new lines extend as the file grows. */
export interface Growing<S> {
  /** The parse of no line yet. */
  start(): S
  /** Takes the next complete lines of the file, in file order. */
  take(state: S, lines: readonly string[]): void
  /** What the parse is of, for the index on disk; with `save` and `load`. */
  readonly kind?: GrowingKind
  /** The parse as plain JSON (no class, no Map), for the index on disk. */
  save?(state: S): unknown
  /** The parse `save` gave; null for a value it does not read (an older form, a broken file). */
  load?(saved: unknown): S | null
}

/** The parses the index keeps on disk, by what they read; `responses-cwd` keeps the first `cwd` of its file too. */
export type GrowingKind = 'session' | 'agent' | 'responses' | 'responses-cwd'

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

// ── names only ───────────────────────────────────────────────────────────────

function only(value: Json, fields: readonly string[]): Json {
  const kept: Json = {}
  for (const field of fields) if (value[field] !== undefined) kept[field] = value[field]
  return kept
}

function tagOf(text: string, name: string): string {
  const value = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'u').exec(text)?.[1]?.trim()
  return value === undefined ? '' : `<${name}>${value}</${name}>`
}

/** A verifier's verdict, the one word of a report the facts take: from its first line that starts with VERIFIED or REJECTED. */
const verdictOf = (text: string): string => findVerdict(text)?.verdict ?? ''

/**
 * A text of a record as the facts need it: a task-notification keeps the id, the call and the status
 * of its Subagent and the verdict of its result; any other text is emptied.
 */
function textOf(text: unknown): string {
  if (typeof text !== 'string' || !text.trimStart().startsWith('<task-notification>')) return ''
  const result = /<result>([\s\S]*?)<\/result>/u.exec(text)?.[1] ?? ''
  const verdict = verdictOf(result)
  return `<task-notification>${tagOf(text, 'task-id')}${tagOf(text, 'tool-use-id')}${tagOf(text, 'status')}${verdict === '' ? '' : `<result>${verdict}</result>`}</task-notification>`
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((block: unknown) => (isJson(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n')
}

const KEPT_FIELDS = ['type', 'timestamp', 'cwd', 'isSidechain', 'isMeta', 'isCompactSummary', 'operation'] as const
const AGENT_INPUT = ['name', 'subagent_type', 'description'] as const
const SEND_INPUT = ['to', 'recipient'] as const
const AGENT_RESULT = ['agentId', 'status', 'resumedAgentId', 'description', 'agentType'] as const
const SEND_TOOL = 'SendMessage'
const LAUNCHED = /^\s*Async agent launched/iu

/**
 * Cuts each line of one transcript file down to what the facts read, with no text — and, of a model
 * response, its id, model and usage numbers (responseFields), and `limitsRefused` for a refusal of
 * the Limits, for the Limits ledger (worfy-limits-ledger ticket 05): one instance per
 * file, as it remembers the agent calls whose results follow them. A Subagent's own file is read as
 * the transcript of a Session (`sidechain: false` drops its `isSidechain`), so the Subagents it
 * started are found the same way.
 */
export class NamesOnly {
  private readonly calls: Set<string>

  /** `calls`: the agent calls of the lines already cut, as `known` gave them (a parse loaded from the index on disk). */
  constructor(
    private readonly sidechain = true,
    calls: Iterable<string> = [],
  ) {
    this.calls = new Set(calls)
  }

  /** The ids of the agent calls seen so far: what a later line's result is matched against. */
  known(): string[] {
    return [...this.calls]
  }

  /** The record of the line cut down; null for a line that is not a JSON object. */
  record(line: string): Json | null {
    let record: unknown
    try {
      record = JSON.parse(line)
    } catch {
      return null
    }
    if (!isJson(record)) return null
    const kept = only(record, KEPT_FIELDS)
    if (!this.sidechain) delete kept.isSidechain
    if (typeof record.content === 'string') kept.content = textOf(record.content)
    if (isJson(record.attachment) && record.attachment.type === 'queued_command') kept.attachment = { type: 'queued_command', prompt: textOf(record.attachment.prompt) }
    const message = record.message
    let ofAgent = false
    if (isJson(message)) {
      const content = Array.isArray(message.content)
        ? message.content.flatMap((block: unknown): Json[] => {
            if (!isJson(block)) return []
            if (block.type === 'text') return [{ type: 'text', text: textOf(block.text) }]
            if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string' && (AGENT_TOOLS.has(block.name) || block.name === SEND_TOOL)) {
              this.calls.add(block.id)
              return [{ type: 'tool_use', id: block.id, name: block.name, input: isJson(block.input) ? only(block.input, block.name === SEND_TOOL ? SEND_INPUT : AGENT_INPUT) : {} }]
            }
            if (block.type === 'tool_result' && typeof block.tool_use_id === 'string' && this.calls.has(block.tool_use_id)) {
              ofAgent = true
              const text = resultText(block.content)
              return [{ type: 'tool_result', tool_use_id: block.tool_use_id, is_error: block.is_error === true, content: LAUNCHED.test(text) ? 'Async agent launched' : verdictOf(text) }]
            }
            // Another tool's call or result, thinking, an image: none of them a fact reads.
            return []
          })
        : textOf(message.content)
      kept.message = { role: message.role, content, ...responseFields(message) }
    }
    // A refusal of the Limits leaves its mark, not its text, as a verifier's report leaves its verdict.
    if (isLimitsRefusal(record)) kept.limitsRefused = true
    if (ofAgent && isJson(record.toolUseResult)) kept.toolUseResult = only(record.toolUseResult, AGENT_RESULT)
    return kept
  }
}

// ── a Session's and a Subagent's file ────────────────────────────────────────

/** What one Session file says, its text dropped. */
export interface SessionParse {
  /** The first `cwd` its records name: whose Session it is. */
  cwd: string | undefined
  firstAt: Iso | undefined
  lastAt: Iso | undefined
  parse: TranscriptParse
  /** Its model responses, each once. */
  usage: readonly UsageRecord[]
}

/** What one Subagent file says: the times of its records, the parse of the Subagents it started, its responses. */
export interface AgentParse {
  times: readonly number[]
  parse: TranscriptParse
  usage: readonly UsageRecord[]
}

/** What a parse keeps to be saved: the records it took, cut down (JSON, no text), and the agent calls seen. */
interface Lines {
  /** The records taken, cut down, as JSON: what is saved. Kept only when asked (`keep`): the index on disk. */
  kept: string[] | null
  names: NamesOnly
  responses: ResponseList
}

/** A Session file's parse as it grows: what the file says, with the cut and the responses of its lines so far. */
export interface SessionState extends SessionParse, Lines {}

/** A Subagent file's parse as it grows. */
export interface AgentState extends AgentParse, Lines {
  times: number[]
}

/** The saved form of a Session's or a Subagent's parse: the records it took, cut down, and the agent calls seen. */
interface SavedLines {
  calls: string[]
  lines: string[]
}

const savedLines = (saved: unknown): SavedLines | null => (isJson(saved) && strings(saved.calls) && strings(saved.lines) ? { calls: saved.calls, lines: saved.lines } : null)

/** Takes the cut-down records into a Session's parse. */
function sessionTake(state: SessionState, records: readonly Json[]): void {
  const kept: string[] = []
  for (const record of records) {
    state.cwd ??= str(record.cwd)
    const at = str(record.timestamp)
    if (at !== undefined && Number.isFinite(Date.parse(at))) {
      state.firstAt ??= at
      state.lastAt = at
    }
    kept.push(JSON.stringify(record))
    state.responses.take(record)
  }
  state.parse.append(kept)
  // One at a time: a spread of a long Session's lines (150,000 and more) overflows the stack.
  if (state.kept !== null) for (const line of kept) state.kept.push(line)
}

/** Takes the cut-down records into a Subagent's parse. */
function agentTake(state: AgentState, records: readonly Json[]): void {
  const kept: string[] = []
  for (const record of records) {
    const at = Date.parse(String(record.timestamp))
    if (Number.isFinite(at)) state.times.push(at)
    kept.push(JSON.stringify(record))
    state.responses.take(record)
  }
  state.parse.append(kept)
  // One at a time: a spread of a long Session's lines (150,000 and more) overflows the stack.
  if (state.kept !== null) for (const line of kept) state.kept.push(line)
}

/** The lines cut down by the parse's NamesOnly; a line that is not a JSON object is left out. */
function cut(names: NamesOnly, lines: readonly string[]): Json[] {
  const records: Json[] = []
  for (const line of lines) {
    const record = names.record(line)
    if (record !== null) records.push(record)
  }
  return records
}

/** The saved records again, as objects; null when one of them is not a JSON object. */
function records(lines: readonly string[]): Json[] | null {
  const all: Json[] = []
  for (const line of lines) {
    let record: unknown
    try {
      record = JSON.parse(line)
    } catch {
      return null
    }
    if (!isJson(record)) return null
    all.push(record)
  }
  return all
}

/** How the parses are built: `keep` keeps the cut-down records, which only the index on disk saves. */
export interface GrowingOptions {
  keep?: boolean
}

/** A Session's file: each line cut down to names only (NamesOnly), then parsed as the Flight Recorder parses a Run's. */
export function sessionGrowing(session: string, options: GrowingOptions = {}): Growing<SessionState> {
  const fresh = (calls: Iterable<string> = []): SessionState => {
    const responses = new ResponseList({ session, subagent: null })
    return { cwd: undefined, firstAt: undefined, lastAt: undefined, parse: new TranscriptParse(), usage: responses.records, kept: options.keep ? [] : null, names: new NamesOnly(true, calls), responses }
  }
  return {
    kind: 'session',
    start: () => fresh(),
    take: (state, lines) => sessionTake(state, cut(state.names, lines)),
    save: (state): SavedLines => ({ calls: state.names.known(), lines: state.kept ?? [] }),
    load: (saved) => {
      const known = savedLines(saved)
      const taken = known === null ? null : records(known.lines)
      if (known === null || taken === null) return null
      const state = fresh(known.calls)
      sessionTake(state, taken)
      return state
    },
  }
}

/** A Subagent's own file, read as the transcript of a Session (its `isSidechain` dropped), with the times of its records. */
export function agentGrowing(session: string, agent: string, options: GrowingOptions = {}): Growing<AgentState> {
  const fresh = (calls: Iterable<string> = []): AgentState => {
    const responses = new ResponseList({ session, subagent: agent })
    return { times: [], parse: new TranscriptParse(), usage: responses.records, kept: options.keep ? [] : null, names: new NamesOnly(false, calls), responses }
  }
  return {
    kind: 'agent',
    start: () => fresh(),
    take: (state, lines) => agentTake(state, cut(state.names, lines)),
    save: (state): SavedLines => ({ calls: state.names.known(), lines: state.kept ?? [] }),
    load: (saved) => {
      const known = savedLines(saved)
      const taken = known === null ? null : records(known.lines)
      if (known === null || taken === null) return null
      const state = fresh(known.calls)
      agentTake(state, taken)
      return state
    },
  }
}

// ── the responses of a file of any folder ────────────────────────────────────

/** What one file gave the pass over the other folders: the first `cwd` of its records when asked for (whose Session it is), and its responses, each once. */
export interface FileResponses {
  cwd: string | undefined
  usage: UsageRecord[]
}

/** What a file gave as it grows: its responses so far, each once, by id. */
export interface ResponsesState extends FileResponses {
  byId: Map<string, UsageRecord>
}

const NUMBERS = ['ts', 'input', 'output', 'cacheRead', 'write5m', 'write1h'] as const

/** A saved response, checked field by field: a broken file gives none. */
function usageRecord(value: unknown): value is UsageRecord {
  if (!isJson(value) || typeof value.session !== 'string' || typeof value.model !== 'string') return false
  if (!(value.subagent === null || typeof value.subagent === 'string') || !(value.id === null || typeof value.id === 'string')) return false
  return NUMBERS.every((field) => typeof value[field] === 'number') && typeof value.fast === 'boolean' && typeof value.compacted === 'boolean' && typeof value.limitsRefused === 'boolean'
}

/**
 * A file's responses, the copies of one id merged as mergeById merges them, in file order; its first `cwd` when wanted
 * (a file of a folder that may be the Project's, and no other: the pass keeps no other folder's `cwd`).
 */
export function responsesGrowing(who: Responder, wantCwd: boolean): Growing<ResponsesState> {
  return {
    kind: wantCwd ? 'responses-cwd' : 'responses',
    start: () => ({ cwd: undefined, usage: [], byId: new Map() }),
    take: (state, lines) => {
      for (const line of lines) {
        // A line that names no assistant is no response: it is parsed only while a `cwd` is wanted and not known yet.
        if ((!wantCwd || state.cwd !== undefined) && !line.includes('"assistant"')) continue
        let record: unknown
        try {
          record = JSON.parse(line)
        } catch {
          continue
        }
        if (!isJson(record)) continue
        if (wantCwd && state.cwd === undefined && typeof record.cwd === 'string' && record.cwd !== '') state.cwd = record.cwd
        if (!isJson(record.message)) continue
        const response = responseOf({ type: record.type, timestamp: record.timestamp, message: responseFields(record.message) }, who)
        if (response === null) continue
        const seen = response.id === null ? undefined : state.byId.get(response.id)
        if (seen !== undefined) {
          mergeById([seen, response])
          continue
        }
        state.usage.push(response)
        if (response.id !== null) state.byId.set(response.id, response)
      }
    },
    save: (state) => ({ cwd: state.cwd ?? null, usage: state.usage }),
    load: (saved) => {
      if (!isJson(saved) || !(saved.cwd === null || (wantCwd && typeof saved.cwd === 'string')) || !Array.isArray(saved.usage) || !saved.usage.every(usageRecord)) return null
      const usage = saved.usage.map((record) => ({ ...record }))
      const byId = new Map<string, UsageRecord>()
      for (const record of usage) if (record.id !== null) byId.set(record.id, record)
      return { cwd: saved.cwd ?? undefined, usage, byId }
    },
  }
}
