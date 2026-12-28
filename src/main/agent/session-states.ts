// The journal of a Session's states (worfy-agent-turn ticket 02; ADR-0005, Amendment 2026-12-08): one observer of the
// app's Session registry (journalSessionStates, attached in app-registry.ts) writes, for every Session of Claude Code
// and of Codex alike, `<WORFY_DATA_DIR>/session-states/<sessionId>.jsonl` — one JSON line per fact, as guard-log.ts
// keeps a file per Session:
// - `state`: the Session's state changed (starting, busy, idle, needs_permission, error, closed);
// - `wait`: the Session waits for a person's answer (`start`) or got it (`end`) — a permission or a question, the id
//   of the request and the `toolUseId` of the call it is about;
// - `status`: Claude Code's `status` went `requesting` or `compacting`, or back to none;
// - `result`: a part of the turn ended — its duration, tokens and cost. Claude Code's `costUsd` is the running total of
//   the conversation (turn-cost.ts), so the cost of the part is its rise since the last `result` (costSinceLast);
//   `totalUsd` keeps that total, so a later run of worfy that resumes the conversation goes on from the file.
// The times are when main heard the event.
//
// No text is written: no prompt, no argument or result of a tool, no answer of the model, no error text, no decision
// on a permission or answer to a question — those are in the Vendor's transcript, which worfy reads and never copies
// (ADR-0005), and every line is built here from the fields above only (worfy-prompt-privacy: worfy's journals carry
// no text a person typed).
//
// A Session that starts under a temporary id (a resume: `pending-…`) is `renamed` to its Vendor's id: its lines move
// into the file of that id. Another conversation that begins in the Session (`/clear`) gets a file of its own: the one
// before keeps its lines, its open waits end there, and it reads `closed`; the running total goes on, for the process
// does (worfy-polish ticket 539), also when `/clear` was the first message after a resume (ticket 568). Files last written
// more than SESSION_STATES_KEEP_MS ago are removed at a start of worfy (pruneSessionStates, src/main/index.ts). Main reads
// one Session's journal with readSessionStates; nothing else reads the folder, and it is never sent to a window as is.
//
// The writes go one after another on a promise chain, off the main thread's own work: an observer of the registry is
// called for every event of every Session, and only the few above are written.
import { appendFile, mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { sessionState, type AgentEvent, type SessionState } from '../../shared/agent/events'
import { dataRoot } from '../storage/paths'
import type { SessionRegistry } from './session'
import type { EventSink } from './session/types'
import { costSinceLast } from './turn-cost'

type Env = Readonly<Record<string, string | undefined>>

/** How long a Session's journal is kept after its last write: as long as the index of transcripts keeps a parse. */
export const SESSION_STATES_KEEP_MS = 35 * 24 * 60 * 60_000

/** The folder of the journals. */
export function sessionStatesFolder(env: Env = process.env): string {
  return join(dataRoot(env), 'session-states')
}

/** The `status` values written; any other is passed over. */
const STATUSES = ['requesting', 'compacting'] as const

const stateLine = z.object({ at: z.number(), kind: z.literal('state'), state: sessionState })
const waitLine = z.object({
  at: z.number(),
  kind: z.literal('wait'),
  phase: z.enum(['start', 'end']),
  requestId: z.string(),
  toolUseId: z.string().nullable(),
  ask: z.enum(['permission', 'question']),
})
const statusLine = z.object({ at: z.number(), kind: z.literal('status'), status: z.enum(STATUSES).nullable() })
const resultLine = z.object({
  at: z.number(),
  kind: z.literal('result'),
  durationMs: z.number(),
  numTurns: z.number(),
  isError: z.boolean(),
  interrupted: z.boolean(),
  /** The cost of this part alone: the rise of `totalUsd` since the last result. */
  costUsd: z.number(),
  /** The running total of the conversation the Vendor reported. */
  totalUsd: z.number(),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number(), cacheCreationInputTokens: z.number(), cacheReadInputTokens: z.number() }),
})
const sessionStateLine = z.discriminatedUnion('kind', [stateLine, waitLine, statusLine, resultLine])

/** One line of a Session's journal. */
export type SessionStateLine = z.output<typeof sessionStateLine>

/** A Session id that is a plain file name; any other is refused, so no path leads out of the folder. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

function fileOf(folder: string, sessionId: string): string {
  if (!SAFE_ID.test(sessionId)) throw new Error(`Not a Session id the journal keeps a file for: ${JSON.stringify(sessionId)}`)
  return join(folder, `${sessionId}.jsonl`)
}

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT'

/** The lines of `text` the journal can read, in order; a line it cannot is passed over. */
function parseLines(text: string): SessionStateLine[] {
  return text.split('\n').flatMap((raw) => {
    if (raw.trim() === '') return []
    try {
      const parsed = sessionStateLine.safeParse(JSON.parse(raw))
      return parsed.success ? [parsed.data] : []
    } catch {
      return []
    }
  })
}

/**
 * The journal of the Session `sessionId`, oldest line first; none when it has no file. Refuses an id that is not a
 * plain file name.
 */
export async function readSessionStates(sessionId: string, folder: string = sessionStatesFolder()): Promise<SessionStateLine[]> {
  const file = fileOf(folder, sessionId)
  try {
    return parseLines(await readFile(file, 'utf8'))
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

/** A wait for a person's answer as the journal tells it: `end` null while it goes on, `index` its first line's place. */
export interface JournalWait {
  start: number
  end: number | null
  ask: 'permission' | 'question'
  toolUseId: string | null
  index: number
}

/**
 * The states after which a Session waits for no answer: a wait the journal saw no end of ends there. `starting` — a new
 * process of the Session (resumed after worfy or the Machine went down): no wait outlives the process it was asked in,
 * whose last sign of life is the line before.
 * The end of a turn (`idle`, a `result`) is none: a Subagent in the background waits on (worfy-polish ticket 408).
 */
const ENDS_WAITS: ReadonlySet<string> = new Set(['starting', 'closed', 'error'])

/**
 * When a wait begun at line `from`, whose own end is not in the journal, was over at the latest: the Session worked
 * (`busy`) with no open request. It leaves `needs_permission` for `busy` only once none is open, and a turn that begins
 * with one open goes on to `needs_permission` at once. Null: no line says so. worfy writes the end of every request,
 * so one is missing only where the write failed or worfy went down.
 */
function overBy(lines: readonly SessionStateLine[], from: number): number | null {
  const states = lines.flatMap((line, index) => (line.kind === 'state' ? [{ index, at: line.at, state: line.state }] : []))
  const free = states.find(({ index, state }, place) => {
    if (index <= from || state !== 'busy') return false
    const next = states[place + 1]
    return states[place - 1]?.state === 'needs_permission' || (next !== undefined && next.state !== 'needs_permission')
  })
  return free?.at ?? null
}

/**
 * The waits for a person's answer of one Session's journal, by their start; the one rule of Work track and of a turn of
 * the Sequence: a wait goes from the line that began it to the one that ended it (the same request), past the end of the
 * turn too; one with no end of its own ends where the Session worked with no request open (overBy), closed or failed, or
 * at the last line before it started again; with none of these it goes on (`end: null`) while the app runs the Session
 * (`live`), and ends at the journal's last line when it does not.
 */
export function journalWaits(lines: readonly SessionStateLine[], live: boolean): JournalWait[] {
  const waits: JournalWait[] = []
  const open = new Map<string, JournalWait>()
  const close = (wait: JournalWait, end: number): void => {
    wait.end = Math.max(wait.start, end)
  }
  for (const [index, line] of lines.entries()) {
    if (line.kind === 'wait') {
      const begun = open.get(line.requestId)
      open.delete(line.requestId)
      if (line.phase === 'end') {
        if (begun !== undefined) close(begun, line.at)
        continue
      }
      // The same request told again before its end: one wait, from here.
      if (begun !== undefined) waits.splice(waits.indexOf(begun), 1)
      const wait: JournalWait = { start: line.at, end: null, ask: line.ask, toolUseId: line.toolUseId, index }
      waits.push(wait)
      open.set(line.requestId, wait)
    } else if (line.kind === 'state' && ENDS_WAITS.has(line.state)) {
      const at = line.state === 'starting' ? (lines[index - 1]?.at ?? line.at) : line.at
      for (const wait of open.values()) close(wait, Math.min(at, overBy(lines, wait.index) ?? at))
      open.clear()
    }
  }
  const last = lines.at(-1)
  for (const wait of open.values()) {
    const end = overBy(lines, wait.index) ?? (live || last === undefined ? null : last.at)
    if (end !== null) close(wait, end)
  }
  return waits
}

/**
 * The stretches the Session had no process in, by its journal: from a line `closed` or `error` to the next `starting`
 * (null: none came), or — worfy or the Machine went down, and no line says so — from the last line before a `starting`.
 * `crash`: the second kind, whose process may have worked on past `from`, up to `to` at the latest.
 */
export function processGaps(lines: readonly SessionStateLine[]): { from: number; to: number | null; crash: boolean }[] {
  const gaps: { from: number; to: number | null; crash: boolean }[] = []
  let ended = true
  for (const [index, line] of lines.entries()) {
    if (line.kind !== 'state') continue
    if (line.state === 'closed' || line.state === 'error') {
      if (!ended) gaps.push({ from: line.at, to: null, crash: false })
      ended = true
      continue
    }
    const before = lines[index - 1]
    const last = gaps.at(-1)
    if (ended && last !== undefined) last.to = line.at
    else if (!ended && line.state === 'starting' && before !== undefined) gaps.push({ from: before.at, to: line.at, crash: true })
    ended = false
  }
  return gaps
}

/**
 * Removes the journals of `given` (the app's folder when absent) last written more than SESSION_STATES_KEEP_MS before
 * `now`; other files stay. A missing folder is nothing to remove. Never rejects: a file it cannot remove waits for the
 * next start.
 */
export async function pruneSessionStates(given?: string, now: number = Date.now()): Promise<void> {
  let folder = given ?? ''
  let names: string[]
  try {
    folder = given ?? sessionStatesFolder()
    names = await readdir(folder)
  } catch (error) {
    if (!isMissing(error)) console.warn(`[agent] the journals of Session states could not be listed, ${folder}`, error)
    return
  }
  const before = now - SESSION_STATES_KEEP_MS
  await Promise.all(
    names
      .filter((name) => name.endsWith('.jsonl'))
      .map(async (name) => {
        const file = join(folder, name)
        try {
          if ((await stat(file)).mtimeMs < before) await unlink(file)
        } catch (error) {
          if (!isMissing(error)) console.warn(`[agent] an old journal of Session states could not be removed, ${file}`, error)
        }
      }),
  )
}

/** What the journal remembers of a live Session between its events. */
interface Kept {
  /** The open requests a person is to answer, by request id. */
  open: Map<string, { toolUseId: string | null; ask: 'permission' | 'question' }>
  /** The last state written. */
  state: SessionState | null
  /** The last status written; none at first. */
  status: (typeof STATUSES)[number] | null
  /** The conversations this one took the place of in the same process, the last first: its first result goes on from their total. */
  after: readonly string[]
  /** Requests of the conversation before, ended in its file: their answers are no lines of this one. */
  left: ReadonlySet<string>
  /** The last running total of the conversation; undefined: not known yet in this run of worfy (read from the file). */
  totalUsd: number | undefined
}

/** Writes the journals of the Sessions whose events its observer gets. */
export class SessionStatesJournal {
  private readonly kept = new Map<string, Kept>()
  private chain: Promise<void> = Promise.resolve()

  constructor(
    readonly folder: string,
    private readonly clock: () => number = Date.now,
  ) {}

  /** The observer to give the registry: it notes what the journal keeps and queues the writes. */
  observer(): EventSink {
    return (sessionId, event) => {
      try {
        this.take(sessionId, event)
      } catch (error) {
        console.warn('[agent] an event did not reach the journal of Session states', error)
      }
    }
  }

  /** Settles once every write queued so far is done. */
  flush(): Promise<void> {
    return this.chain
  }

  private keptOf(sessionId: string): Kept {
    let kept = this.kept.get(sessionId)
    if (kept === undefined) {
      kept = { open: new Map(), state: null, status: null, after: [], left: new Set(), totalUsd: undefined }
      this.kept.set(sessionId, kept)
    }
    return kept
  }

  private take(sessionId: string, event: AgentEvent): void {
    const at = this.clock()
    switch (event.type) {
      case 'state': {
        const kept = this.keptOf(sessionId)
        if (kept.state !== event.state) {
          kept.state = event.state
          this.write(sessionId, { at, kind: 'state', state: event.state })
        }
        if (event.state === 'closed') this.kept.delete(sessionId)
        return
      }
      case 'permission_request':
      case 'question_request': {
        const ask = event.type === 'permission_request' ? 'permission' : 'question'
        this.keptOf(sessionId).open.set(event.requestId, { toolUseId: event.toolUseId, ask })
        this.write(sessionId, { at, kind: 'wait', phase: 'start', requestId: event.requestId, toolUseId: event.toolUseId, ask })
        return
      }
      case 'permission_resolved':
      case 'question_resolved': {
        const kept = this.keptOf(sessionId)
        if (kept.left.has(event.requestId)) return
        const open = kept.open.get(event.requestId)
        kept.open.delete(event.requestId)
        const ask = event.type === 'permission_resolved' ? 'permission' : 'question'
        this.write(sessionId, { at, kind: 'wait', phase: 'end', requestId: event.requestId, toolUseId: open?.toolUseId ?? null, ask: open?.ask ?? ask })
        return
      }
      case 'status': {
        const status = STATUSES.find((each) => each === event.status) ?? null
        if (status === null && event.status !== null) return
        const kept = this.keptOf(sessionId)
        if (kept.status === status) return
        kept.status = status
        this.write(sessionId, { at, kind: 'status', status })
        return
      }
      case 'result': {
        const totalUsd = event.costUsd
        const { durationMs, numTurns, isError, interrupted, usage } = event
        const usageCopy = { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, cacheCreationInputTokens: usage.cacheCreationInputTokens, cacheReadInputTokens: usage.cacheReadInputTokens }
        const kept = this.keptOf(sessionId)
        const known = kept.totalUsd
        // A result that reports no cost (Codex's, or a turn of Claude Code that told none) costs 0 and keeps the last
        // total, as turnCostObserver passes it over (turn-cost.ts).
        const priced = totalUsd > 0
        if (priced) kept.totalUsd = totalUsd
        // The last total of this run of worfy, else of the file: the cost is worked out where the write is, in order.
        this.queue(async () => {
          const last = known ?? (await this.lastTotal(sessionId, ...kept.after))
          const costUsd = priced ? costSinceLast(last, totalUsd) : 0
          await this.append(sessionId, { at, kind: 'result', durationMs, numTurns, isError, interrupted, costUsd, totalUsd: priced ? totalUsd : (last ?? 0), usage: usageCopy })
        })
        return
      }
      case 'renamed': {
        const from = this.kept.get(event.from)
        this.kept.delete(event.from)
        // A temporary id is no conversation of its own: its lines are of the process, and go to the one it begins. The process
        // restored the total of the one it was to resume, `after`, whose file has it (worfy-polish ticket 568).
        if (event.newConversation === true && !event.from.startsWith('pending-')) {
          this.begins(sessionId, event.from, from, at)
          return
        }
        if (event.after !== undefined) this.kept.set(sessionId, { ...(from ?? this.keptOf(sessionId)), after: [event.after, ...(from?.after ?? [])] })
        else if (from !== undefined) this.kept.set(sessionId, from)
        this.queue(() => this.move(event.from, sessionId))
        return
      }
      default:
        return
    }
  }

  /** Another conversation, `to`, begins at `at` in the Session of `from`, of which `kept` is remembered. */
  private begins(to: string, from: string, kept: Kept | undefined, at: number): void {
    const open = kept?.open ?? new Map<string, { toolUseId: string | null; ask: 'permission' | 'question' }>()
    for (const [requestId, { toolUseId, ask }] of open) this.write(from, { at, kind: 'wait', phase: 'end', requestId, toolUseId, ask })
    if (kept?.status != null) this.write(from, { at, kind: 'status', status: null })
    if (kept !== undefined && kept.state !== null) this.write(from, { at, kind: 'state', state: 'closed' })
    this.kept.set(to, { open: new Map(), state: kept?.state ?? null, status: null, after: [from, ...(kept?.after ?? [])], left: new Set(open.keys()), totalUsd: kept?.totalUsd })
    // The turn that began the conversation runs on in it, with no change of state to say so.
    if (kept !== undefined && kept.state !== null) this.write(to, { at, kind: 'state', state: kept.state })
  }

  private write(sessionId: string, line: SessionStateLine): void {
    this.queue(() => this.append(sessionId, line))
  }

  private queue(step: () => Promise<void>): void {
    this.chain = this.chain.then(step).catch((error: unknown) => console.warn(`[agent] the journal of Session states could not be written, ${this.folder}`, error))
  }

  private async append(sessionId: string, line: SessionStateLine): Promise<void> {
    const file = fileOf(this.folder, sessionId)
    const text = `${JSON.stringify(line)}\n`
    try {
      await appendFile(file, text, 'utf8')
    } catch (error) {
      // The folder is made at the first write, and again when the user deleted it meanwhile.
      if (!isMissing(error)) throw error
      await mkdir(this.folder, { recursive: true })
      await appendFile(file, text, 'utf8')
    }
  }

  /** The running total of the last result in the first of the Sessions' files that has one; undefined without any. */
  private async lastTotal(...sessionIds: string[]): Promise<number | undefined> {
    for (const sessionId of sessionIds) {
      const result = (await readSessionStates(sessionId, this.folder)).findLast((line) => line.kind === 'result')
      if (result?.kind === 'result') return result.totalUsd
    }
    return undefined
  }

  /** The lines of `from` go to the end of the file of `to`, and the file of `from` goes. */
  private async move(from: string, to: string): Promise<void> {
    if (!SAFE_ID.test(from)) return
    const source = fileOf(this.folder, from)
    let text: string
    try {
      text = await readFile(source, 'utf8')
    } catch (error) {
      if (isMissing(error)) return
      throw error
    }
    if (text !== '') await appendFile(fileOf(this.folder, to), text, 'utf8')
    await unlink(source)
  }
}

/** Attaches a journal of `folder` to `registry`: every Session it starts, of any Vendor, is written. */
export function journalSessionStates(registry: Pick<SessionRegistry, 'observe'>, folder: string = sessionStatesFolder()): SessionStatesJournal {
  const journal = new SessionStatesJournal(folder)
  registry.observe(journal.observer())
  return journal
}
