// The reader of the transcripts for Flight Recorder (worfy-flight-recorder ticket 14): finds the
// Orchestrator's transcript of each Wave of a Run under the Claude home, reads it and the files of
// the Subagents the Run started, and hands the facts of src/shared/flight-recorder/from-transcript.ts
// to the service (ticket 17) with the worktree paths canonical (facts.ts) and with what lies in the
// Run's Waves.
//
// - Where: `<Claude home>/projects/<projectDirName(root)>/<session>.jsonl`, the Subagents in
//   `<session>/subagents/agent-<id>.jsonl` and `.meta.json`. The folder name is no proof (it loses
//   the difference between `/`, `-` and any other sign; on Windows `C:\Users\User\repo` is
//   `C--Users-User-repo`): a transcript is the Project's when the `cwd` its records name lies in the
//   root, as the registry decides (src/main/claude-home/registry.ts).
// - Which: `wave-started.session` names it. A Journal without it has the Wave's text: the Session
//   whose prompt with that text lies nearest the Wave's start, within WAVE_SLACK_MS. With neither,
//   or with a file that is gone, the Wave's Orchestrator lane and its Tickets' agents are lost
//   («transcript deleted»): the Journal knows of them, the transcript holds nothing more.
// - Which Subagents: only those whose `Agent` call or resuming `SendMessage` lies in the Run's
//   Waves. A long Session keeps thousands of Subagent files (1.1 GB in one of worfy's own); a Run
//   uses a dozen.
// - An agent the transcript names no Ticket for, whose folder is the canonical worktree of an agent
//   of a Ticket, gets that Ticket; any other is the Run's (`ticket: null`), so it never vanishes.
// - Times: only the `timestamp` of the records; the time a file changed is never read.
//
// The lines come from `readLines` of the options, by default a streamed read of the whole file that keeps of each line
// what the facts need (TranscriptCompactor) and holds no file's raw lines; a Subagent's file is parsed as soon as it is
// read, and its lines are let go.
// Whoever reads a live Run (src/main/usage/run-reads.ts) passes a `readLines` that reads its files on from where the
// last read stopped (src/main/claude-home/tail.ts) and keeps the lines, and the `parses` of the Run
// (TranscriptParses, ticket 27): each file's parse is kept from one read to the next and takes only the
// lines that came since, so a step costs what was appended, not the file. It also passes `prompts`, which finds
// the prompt of a Wave that names no Session with no transcript read whole (wave-prompts.ts).
// The worktree of an agent is handed over by `canonicalWorktree` (worktree-path.ts), the helper reader
// 16 calls too, so an agent and a gate run of one worktree meet.
//
// A Run of another Vendor (`run-started.vendor`, worfy-multi-vendor tickets 37 and 40; a Journal that
// names none is Claude's, UNNAMED_VENDOR) is read through the history part of that Vendor's driver
// (src/main/vendors/registry.ts; the caller gives it), not from the Claude home: `history.read(wave-started.session, root)` is
// the Orchestrator's transcript as worfy's entries, and `history.read(<agent id>, root)` the transcript
// of each Subagent whose span starts in the Run's Waves, one after the other (each read may start a
// process of the Vendor). The facts are the same as a Claude Run's (from-transcript.ts, appendEntries).
// A Wave with no session, or one the history cannot read, is lost as a deleted transcript is; a
// Subagent the history cannot read keeps its spans from the Orchestrator's transcript alone.
//
// Next to the facts the reader hands on the model responses of the Run (worfy-limits-ledger ticket 05): those of the
// Orchestrator's Sessions and of the Subagents it reads, within the Run's Waves, as UsageRecord — the id, the model,
// the usage numbers and the marks `compacted` and `limitsRefused`, no text (src/main/usage/transcript-responses.ts).
// A live Run keeps the responses of each file as it keeps its parse (TranscriptParses). A Run of another Vendor gives
// none here: its usage is read from that Vendor.
// shortcut: such a Run is read whole at each recompute (no tail, no kept parse); redo with a tail of the
// history part once a Vendor's driver can give the entries since the last read.
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import type { LostFact, TurnFact, WaveFact, WorkFact } from '../../shared/flight-recorder/facts'
import { PROMPT_LEAD_MS, SubagentParse, TranscriptParse, transcriptCwd, wavePromptTimes } from '../../shared/flight-recorder/from-transcript'
import type { TranscriptEntry } from '../../shared/transcript/parse'
import { AGENT_TOOLS } from '../../shared/transcript/subagents'
import { beforePeriod } from '../../shared/usage/cache-loss'
import type { UsageRecord } from '../../shared/usage/response.mjs'
import { UNNAMED_VENDOR, type VendorId } from '../../shared/vendors/vendor'
import { newestFirst } from '../claude-home/newest-copy'
import { isInsidePath, projectDirName } from '../claude-home/project-dir'
import { stepDone } from '../claude-home/steps'
import { claudeHomes } from '../storage/vendor-homes'
import { oneList, ResponseList, responseFields, type Responder } from '../usage/transcript-responses'
import type { HistoryPart } from '../vendors/history'
import type { WavePrompt } from './wave-prompts'
import { canonicalWorktree, type CanonicalOptions } from './worktree-path'

type Env = Readonly<Record<string, string | undefined>>
type Iso = string

/** How far the prompt of a Wave may lie from its `wave-started` for the search by text. */
export const WAVE_SLACK_MS = 60_000
/**
 * How many files are read at once. A step of a live Run waits mostly on the reads of the Subagents'
 * files (a hundred in a long Run), not on its own work: read one after the other, they took most of it.
 */
const READ_AT_ONCE = 16
/** A Session or agent id as Claude Code names its files; anything else (`../x`) names no file. */
const FILE_ID = /^[A-Za-z0-9_-]{1,128}$/u

/** A Wave as the Journal gives it: `wave-started.session` and `wave-started.text` when it has them. */
export interface TranscriptWave extends Pick<WaveFact, 'number' | 'startedAt' | 'finishedAt' | 'tickets' | 'session'> {
  text?: string | undefined
}

/** What the reader needs of a Run. */
export interface TranscriptRun {
  /**
   * The first Epic of the Run. The parse reads each Ticket by its own Epic, from the Tickets of the Waves
   * (`<epic>/<NN>`); this one counts only while no Wave names a Ticket (ParseInput.epic).
   */
  epic: string
  /** The Project's root, as the Orchestrator's Sessions start in it. */
  root: string
  startedAt: Iso
  stoppedAt: Iso | null
  waves: readonly TranscriptWave[]
  /** The Vendor of the Orchestrator (`run-started.vendor`); none — Claude, as every Run before it was written. */
  vendor?: VendorId | undefined
}

/**
 * The lines of a file, empty ones left out; null when there is no such file. A source that reads a
 * file on from where it stopped may hand back the same array, grown at its end, while the file only
 * grows (TailLines of tail-lines.ts does), and must hand a new array when the file was read again from
 * its start: TranscriptParses takes the lines past those it parsed only from the array it parsed.
 */
export type ReadLines = (file: string) => Promise<readonly string[] | null>

export interface TranscriptReadOptions extends CanonicalOptions {
  env?: Env
  /** The Claude Code folders the transcripts are read from; those of the Machine for `env` (claudeHomes) by default. */
  homes?: readonly string[]
  /** Where the lines come from: a streamed read of the whole file, compacted, by default (compactLines); ticket 17 tails. */
  readLines?: ReadLines
  /** When a transcript was last written, asked for each folder of `homes` when there are several; the file system by default. */
  stat?: (file: string) => Promise<{ mtimeMs: number } | null>
  /** The parses kept from the last read (ticket 27); none by default: every file is parsed whole. */
  parses?: TranscriptParses
  /** The times of the prompt of a Wave that names no Session (wave-prompts.ts); by default every transcript of the folder is read whole for them. */
  prompts?: (prompt: WavePrompt) => Promise<ReadonlyMap<string, readonly Iso[]>>
  /**
   * The history part of a Vendor's driver, for a Run of a Vendor other than UNNAMED_VENDOR, which fails without it. The
   * caller gives it (vendorDriver(vendor).history): this file loads no driver, as the worker of the transcript index
   * bundles it (src/main/usage/run-reads.ts).
   */
  history?: (vendor: VendorId) => HistoryPart
}

export interface RunTranscripts {
  work: WorkFact[]
  turns: TurnFact[]
  lost: LostFact[]
  /** The model responses of the Run's Claude Code transcripts within its Waves, in time order, each once. */
  usage: UsageRecord[]
  /** What the search for cache losses needs of their conversations before the Run's Waves (beforePeriod); in no total. */
  earlier: UsageRecord[]
}

const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '')

/** The tool that resumes an agent (from-transcript.ts). */
const SEND_TOOL = 'SendMessage'

type Json = Record<string, unknown>
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The fields of a record the facts of the transcripts and the responses read (from-transcript.ts and the parse it calls; ResponseList); the rest is dropped. */
const KEPT_FIELDS = ['type', 'timestamp', 'cwd', 'isSidechain', 'isMeta', 'isCompactSummary', 'operation'] as const
/** What the facts read of a call of an agent (`Agent`, `Task`) and of `SendMessage`, and of the result of either. */
const AGENT_INPUT = ['name', 'subagent_type', 'description', 'prompt'] as const
const SEND_INPUT = ['to', 'recipient'] as const
const AGENT_RESULT = ['agentId', 'status', 'resumedAgentId', 'description', 'agentType'] as const

/** Only these fields of an object, those it has. */
function only(value: Json, fields: readonly string[]): Json {
  const kept: Json = {}
  for (const field of fields) if (value[field] !== undefined) kept[field] = value[field]
  return kept
}

/**
 * Turns the lines of one transcript file, in file order, into the lines the facts are read from,
 * with only what from-transcript.ts reads: so a live Run keeps them in memory and parses them again
 * on each recompute at a fraction of the cost of the raw lines (worfy-flight-recorder ticket 17), and a
 * read of a Run that is over holds no transcript whole (compactLines).
 * Dropped: the input of every tool call but `Agent`, `Task` and `SendMessage`, the content and the
 * `toolUseResult` of their results (a file read, a command's output), thinking and image blocks,
 * the attachments but a queued command, the content of a queue operation but an enqueue, and the
 * fields no reader looks at. Kept whole: the text of every message, the result of an agent's call
 * (its report); of the call itself and of its `toolUseResult`, the fields the facts read; of a model
 * response, its id, model and usage numbers (responseFields), for its UsageRecord. A line that is
 * not a JSON object reads as nothing, as it does in from-transcript.ts. One instance per file: it
 * remembers the agent calls it has seen, whose results follow them in the file.
 */
export class TranscriptCompactor {
  private readonly agentCalls = new Set<string>()

  /** The line as the facts need it; null for a line no reader takes. */
  line(line: string): string | null {
    let record: unknown
    try {
      record = JSON.parse(line)
    } catch {
      return null
    }
    if (!isJson(record)) return null
    const kept = only(record, KEPT_FIELDS)
    // A queue operation's text is read only when it is enqueued (a prompt typed early, a task-notification).
    if (typeof record.content === 'string' && (record.type !== 'queue-operation' || record.operation === 'enqueue')) kept.content = record.content
    const attachment = record.attachment
    if (isJson(attachment) && attachment.type === 'queued_command') kept.attachment = { type: attachment.type, prompt: attachment.prompt }
    const message = record.message
    let ofAgent = false
    if (isJson(message)) {
      const content = message.content
      const blocks = Array.isArray(content)
        ? content.flatMap((block: unknown) => {
            if (!isJson(block)) return [block]
            if (block.type === 'text') return [block]
            if (block.type === 'tool_use') {
              if (typeof block.id === 'string' && typeof block.name === 'string' && (AGENT_TOOLS.has(block.name) || block.name === SEND_TOOL)) {
                this.agentCalls.add(block.id)
                const input = isJson(block.input) ? only(block.input, block.name === SEND_TOOL ? SEND_INPUT : AGENT_INPUT) : block.input
                return [{ type: 'tool_use', id: block.id, name: block.name, input }]
              }
              return [{ type: 'tool_use', id: block.id, name: block.name, input: {} }]
            }
            if (block.type === 'tool_result') {
              if (typeof block.tool_use_id === 'string' && this.agentCalls.has(block.tool_use_id)) {
                ofAgent = true
                return [block]
              }
              return [{ type: 'tool_result', tool_use_id: block.tool_use_id, content: '' }]
            }
            return []
          })
        : content
      kept.message = { role: message.role, content: blocks, ...responseFields(message) }
    }
    if (ofAgent && isJson(record.toolUseResult)) kept.toolUseResult = only(record.toolUseResult, AGENT_RESULT)
    return JSON.stringify(kept)
  }
}

/** A parse and the lines it was fed: the array, and how many of its lines. */
interface Fed<P> {
  lines: readonly string[]
  taken: number
  parse: P
}

/**
 * The parses of a live Run's transcript files, kept from one read to the next (worfy-flight-recorder
 * ticket 27): a file whose lines come as the same array, grown, is parsed on from the lines it had
 * (ReadLines); another array — the first read, a file truncated or replaced — is parsed from its
 * start. A file the read does not look at again is let go at its end. With `keep` false nothing is
 * kept, neither parse nor lines: for the one read of a Run that is over.
 */
export class TranscriptParses {
  private readonly orchestrators = new Map<string, Fed<TranscriptParse>>()
  private readonly subagents = new Map<string, Fed<SubagentParse>>()
  private readonly responses = new Map<string, Fed<ResponseList>>()
  private used = new Set<string>()
  /** How each file was parsed in the last read: from its start, or on from the last read, and how many lines. */
  readonly last = new Map<string, { from: 'start' | 'cursor'; lines: number }>()

  constructor(private readonly keep = true) {}

  /** How many Orchestrator transcripts have a parse. */
  get size(): number {
    return this.orchestrators.size
  }

  /** Starts a read: the files it does not look at are let go at `settle`. */
  begin(): void {
    this.used = new Set()
    this.last.clear()
  }

  settle(): void {
    for (const files of [this.orchestrators, this.subagents, this.responses]) for (const file of files.keys()) if (!this.used.has(file)) files.delete(file)
  }

  clear(): void {
    this.orchestrators.clear()
    this.subagents.clear()
    this.responses.clear()
    this.last.clear()
  }

  orchestrator(file: string, lines: readonly string[]): TranscriptParse {
    return this.feed(this.orchestrators, file, lines, () => new TranscriptParse())
  }

  subagent(file: string, lines: readonly string[]): SubagentParse {
    return this.feed(this.subagents, file, lines, () => new SubagentParse())
  }

  /** The model responses of a file, taken on from the lines the last read took, as its parse is; `last` tells of the parse. */
  responsesOf(file: string, lines: readonly string[], who: Responder): readonly UsageRecord[] {
    return this.feed(this.responses, file, lines, () => new ResponseList(who), false).records
  }

  private feed<P extends { append(lines: readonly string[]): P }>(parses: Map<string, Fed<P>>, file: string, lines: readonly string[], make: () => P, told = true): P {
    this.used.add(file)
    const known = parses.get(file)
    if (known !== undefined && known.lines === lines && lines.length >= known.taken) {
      known.parse.append(lines.slice(known.taken))
      if (told) this.last.set(file, { from: 'cursor', lines: lines.length - known.taken })
      known.taken = lines.length
      return known.parse
    }
    const parse = make().append(lines)
    if (this.keep) parses.set(file, { lines, taken: lines.length, parse })
    if (told) this.last.set(file, { from: 'start', lines: lines.length })
    return parse
  }
}

/** What `take` makes of each line of a file, streamed line by line, so no single string holds it whole; null — the line is dropped. */
async function streamed(file: string, take: (line: string) => string | null): Promise<string[] | null> {
  const lines: string[] = []
  try {
    const stream = createReadStream(file, { encoding: 'utf8' })
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      stepDone()
      const taken = line === '' ? null : take(line)
      if (taken !== null) lines.push(taken)
    }
  } catch (error) {
    if (missing(error)) return null
    throw error
  }
  return lines
}

/** The lines of a file as they stand in it. */
export const streamLines: ReadLines = (file) => streamed(file, (line) => line)

/** The default line source: a transcript compacted as it is streamed; any other file (a Subagent's `.meta.json`, one JSON value) as it is. */
const compactLines: ReadLines = (file) => {
  if (!file.endsWith('.jsonl')) return streamLines(file)
  const compactor = new TranscriptCompactor()
  return streamed(file, (line) => compactor.line(line))
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch (error) {
    if (missing(error)) return []
    throw error
  }
}

/**
 * Waits for every promise, then throws the first error, if any: no read of the step is still going
 * when the step is over. A read left going would share its file's cursor with the next recompute's
 * read (TailLines of tail-lines.ts), and both would take the same lines.
 */
async function settled<T extends readonly unknown[]>(promises: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
  const results = await Promise.allSettled(promises)
  const failed = results.find((result) => result.status === 'rejected')
  if (failed !== undefined) throw failed.reason
  return results.map((result) => (result as PromiseFulfilledResult<unknown>).value) as unknown as T
}

/**
 * `each` of every item, at most `limit` at once; the answers in the order of the items. After an
 * error no item is started, the ones under way are waited for, and the first error is thrown.
 */
async function inParallel<T, R>(items: readonly T[], limit: number, each: (item: T) => Promise<R>): Promise<R[]> {
  const answers = new Array<R>(items.length)
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const index = next++
      try {
        answers[index] = await each(items[index]!)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await settled(Array.from({ length: Math.min(limit, items.length) }, worker))
  return answers
}

/** The files of the Subagents `ids` of a Session, parsed, with their responses; an id that names no file is left out. */
async function subagentFiles(dir: string, session: string, ids: ReadonlySet<string>, readLines: ReadLines, parses: TranscriptParses): Promise<{ files: Map<string, { meta: unknown; parse: SubagentParse }>; usage: (readonly UsageRecord[])[] }> {
  const folder = join(dir, session, 'subagents')
  const read = await inParallel([...ids].filter((id) => FILE_ID.test(id)), READ_AT_ONCE, async (id) => {
    const file = join(folder, `agent-${id}.jsonl`)
    const [lines, metaLines] = await settled<[readonly string[] | null, readonly string[] | null]>([readLines(file), readLines(join(folder, `agent-${id}.meta.json`))])
    let meta: unknown
    try {
      meta = metaLines === null ? null : JSON.parse(metaLines.join('\n'))
    } catch {
      meta = null
    }
    if (lines === null && metaLines === null) return null
    // Parsed here, not once every file is read: the lines of the files read are not held while the others are.
    return { id, meta, parse: parses.subagent(file, lines ?? []), usage: parses.responsesOf(file, lines ?? [], { session, subagent: id }) }
  })
  const files = new Map<string, { meta: unknown; parse: SubagentParse }>()
  const usage: (readonly UsageRecord[])[] = []
  for (const each of read) {
    if (each === null) continue
    files.set(each.id, { meta: each.meta, parse: each.parse })
    usage.push(each.usage)
  }
  return { files, usage }
}

const ms = (iso: Iso): number => Date.parse(iso)

/** The Orchestrator lane and the agents of the Tickets of a Wave whose transcript is gone. */
function lostWave(wave: TranscriptWave, end: Iso | null): LostFact[] {
  return [
    { kind: 'orchestrator-turn', name: 'Orchestrator', source: 'transcript-deleted', start: wave.startedAt, ...(end === null ? {} : { end }) },
    ...wave.tickets.map((ticket): LostFact => ({ kind: 'agent', ticket, name: `impl-${/(\d+)$/u.exec(ticket)?.[1] ?? ticket}`, source: 'transcript-deleted' })),
  ]
}

/** The time window of each Session: from just before its first Wave's start to its last Wave's end. */
function widen(windows: Map<string, { start: number; end: number }>, session: string, wave: TranscriptWave, end: Iso | null): void {
  const window = windows.get(session) ?? { start: Infinity, end: -Infinity }
  window.start = Math.min(window.start, ms(wave.startedAt) - PROMPT_LEAD_MS)
  window.end = Math.max(window.end, end === null ? Infinity : ms(end))
  windows.set(session, window)
}

/** An agent with no Ticket of its own: the Ticket of an agent in the same worktree, else the Run's. */
function placeByWorktree(work: WorkFact[]): void {
  const ticketOfWorktree = new Map<string, string>()
  for (const fact of work) if (typeof fact.ticket === 'string' && fact.worktree !== undefined) ticketOfWorktree.set(fact.worktree, fact.ticket)
  for (const fact of work) if (fact.ticket === undefined) fact.ticket = ticketOfWorktree.get(fact.worktree ?? '') ?? null
}

/**
 * The facts of a Run of a Vendor whose transcripts its driver's history reads (the header): the
 * Orchestrator's thread of each Wave, then each Subagent the Run's Waves started, one read at a time.
 */
async function readHistoryTranscripts(run: TranscriptRun, history: HistoryPart, options: TranscriptReadOptions): Promise<RunTranscripts> {
  const tickets = [...new Set(run.waves.flatMap((wave) => wave.tickets))]
  const read = new Map<string, TranscriptEntry[] | null>()
  const entriesOf = async (id: string): Promise<TranscriptEntry[] | null> => {
    if (!read.has(id)) read.set(id, await history.read(id, run.root).catch(() => null))
    return read.get(id) ?? null
  }
  const lost: LostFact[] = []
  const windows = new Map<string, { start: number; end: number }>()
  for (const wave of run.waves) {
    const end = wave.finishedAt ?? run.stoppedAt
    if (wave.session === undefined || (await entriesOf(wave.session)) === null) lost.push(...lostWave(wave, end))
    else widen(windows, wave.session, wave, end)
  }
  const work: WorkFact[] = []
  const turns: TurnFact[] = []
  for (const [session, window] of windows) {
    const parse = new TranscriptParse().appendEntries(read.get(session)!)
    const inside = (at: Iso) => ms(at) >= window.start && ms(at) <= window.end
    const subagents = new Map<string, { meta: unknown; parse: SubagentParse }>()
    // A spawn that failed names its Subagent by the call's id (codex/history.ts, subagentEvents): there is no such thread.
    const calls = new Set(read.get(session)!.flatMap(({ event }) => (event.type === 'subagent' && event.taskId === event.toolUseId ? [event.taskId] : [])))
    for (const id of parse.agentIdsIn(inside)) {
      const entries = calls.has(id) ? null : await entriesOf(id)
      if (entries !== null) subagents.set(id, { meta: null, parse: new SubagentParse().appendEntries(entries) })
    }
    const facts = parse.facts({ session, epic: run.epic, tickets, subagents, inside })
    for (const fact of facts.work) work.push(fact.worktree === undefined ? fact : { ...fact, worktree: await canonicalWorktree(fact.worktree, options) })
    turns.push(...facts.turns)
  }
  placeByWorktree(work)
  return { work, turns, lost, usage: [], earlier: [] }
}

/** The facts of the transcripts of a Run. */
export async function readRunTranscripts(run: TranscriptRun, options: TranscriptReadOptions = {}): Promise<RunTranscripts> {
  const vendor = run.vendor ?? UNNAMED_VENDOR
  if (vendor !== UNNAMED_VENDOR) {
    if (options.history === undefined) throw new Error(`The transcripts of a Run of ${vendor} are read through its history part, and none was given`)
    return readHistoryTranscripts(run, options.history(vendor), options)
  }
  const platform = options.platform ?? process.platform
  const readLines = options.readLines ?? compactLines
  const parses = options.parses ?? new TranscriptParses(false)
  parses.begin()
  // The Project's transcript folder in each Claude Code folder of the Machine (worfy-polish ticket 234): a Session is read
  // from the one with its newest transcript (ADR-0124, point 3).
  const dirs = (options.homes ?? (await claudeHomes(options.env))).map((home) => join(home, 'projects', projectDirName(run.root)))
  /** The folders of `dirs` to read `session` from, its newest transcript first; the one folder without a look. */
  const dirsWith = async (session: string): Promise<string[]> =>
    dirs.length < 2 ? dirs : (await newestFirst(dirs.map((dir) => join(dir, `${session}.jsonl`)), options.stat)).map((file) => dirname(file))
  const tickets = [...new Set(run.waves.flatMap((wave) => wave.tickets))]
  const inRoot = (cwd: string): boolean => isInsidePath(cwd.normalize('NFC'), run.root.normalize('NFC'), platform as NodeJS.Platform)
  const ofProject = (lines: readonly string[]): boolean => {
    const cwd = transcriptCwd(lines)
    return cwd !== undefined && inRoot(cwd)
  }
  const read = new Map<string, readonly string[] | null>()
  /** The folder each Session read was found in. */
  const dirOf = new Map<string, string>()
  const sessionLines = async (session: string): Promise<readonly string[] | null> => {
    if (!read.has(session)) {
      read.set(session, null)
      for (const dir of FILE_ID.test(session) ? await dirsWith(session) : []) {
        const lines = await readLines(join(dir, `${session}.jsonl`))
        if (lines === null || !ofProject(lines)) continue
        read.set(session, lines)
        dirOf.set(session, dir)
        break
      }
    }
    return read.get(session) ?? null
  }

  const sessionOf = (name: string): string | null => {
    const session = name.endsWith('.jsonl') ? name.slice(0, -'.jsonl'.length) : ''
    return FILE_ID.test(session) ? session : null
  }
  // The prompts of the folders' transcripts for the Waves that have no session, with no `prompts` in the options: each
  // file read once, and only the times kept, so the files are not held while the others are read. A Session found in two
  // folders keeps the times of its newest transcript, as sessionLines reads it from there.
  const prompts = new Map<string, Map<string, Iso[]>>()
  const promptTimes = async (text: string, startedAt: Iso): Promise<ReadonlyMap<string, readonly Iso[]>> => {
    const asked = options.prompts
    if (asked !== undefined) {
      const each = await Promise.all(dirs.map((dir) => asked({ dir, sessionOf, text, at: ms(startedAt), slackMs: WAVE_SLACK_MS, ofProject: inRoot })))
      if (each.length === 1 && each[0] !== undefined) return each[0]
      const merged = new Map<string, readonly Iso[]>()
      for (const [index, times] of each.entries()) {
        for (const [session, at] of times) if ((await dirsWith(session))[0] === dirs[index]) merged.set(session, at)
      }
      return merged
    }
    const known = prompts.get(text)
    if (known !== undefined) return known
    const found = new Map<string, Iso[]>()
    for (const dir of dirs) {
      for (const name of (await listDir(dir)).sort()) {
        const session = sessionOf(name)
        if (session === null || (await dirsWith(session))[0] !== dir) continue
        const lines = await readLines(join(dir, name))
        if (lines === null || !ofProject(lines)) continue
        const times = wavePromptTimes(lines, text)
        if (times.length > 0) found.set(session, times)
      }
    }
    prompts.set(text, found)
    return found
  }

  const lost: LostFact[] = []
  const windows = new Map<string, { start: number; end: number }>()
  for (const wave of run.waves) {
    let session: string | undefined
    if (wave.session !== undefined) {
      if ((await sessionLines(wave.session)) !== null) session = wave.session
    } else if (wave.text !== undefined && wave.text.trim() !== '') {
      let nearest = WAVE_SLACK_MS + 1
      for (const [id, times] of await promptTimes(wave.text, wave.startedAt)) {
        for (const at of times) {
          const distance = Math.abs(ms(at) - ms(wave.startedAt))
          if (distance < nearest) [nearest, session] = [distance, id]
        }
      }
      if (session !== undefined && (await sessionLines(session)) === null) session = undefined
    }
    const end = wave.finishedAt ?? run.stoppedAt
    if (session === undefined) lost.push(...lostWave(wave, end))
    else widen(windows, session, wave, end)
  }

  const work: WorkFact[] = []
  const turns: TurnFact[] = []
  const usage: UsageRecord[] = []
  const earlier: UsageRecord[] = []
  for (const [session, window] of windows) {
    const dir = dirOf.get(session) ?? dirs[0] ?? ''
    const file = join(dir, `${session}.jsonl`)
    const parse = parses.orchestrator(file, read.get(session)!)
    const inside = (at: Iso) => ms(at) >= window.start && ms(at) <= window.end
    const { files: subagents, usage: ofSubagents } = await subagentFiles(dir, session, parse.agentIdsIn(inside), readLines, parses)
    const responses = oneList([parses.responsesOf(file, read.get(session)!, { session, subagent: null }), ...ofSubagents])
    usage.push(...responses.filter((record) => record.ts >= window.start && record.ts <= window.end))
    earlier.push(...beforePeriod(responses, window.start))
    const facts = parse.facts({ session, epic: run.epic, tickets, subagents, inside })
    const placed = await inParallel(
      facts.work,
      READ_AT_ONCE,
      async (fact) => (fact.worktree === undefined ? fact : { ...fact, worktree: await canonicalWorktree(fact.worktree, options) }),
    )
    work.push(...placed)
    turns.push(...facts.turns)
  }

  placeByWorktree(work)
  parses.settle()
  return { work, turns, lost, usage: oneList([usage]), earlier }
}
