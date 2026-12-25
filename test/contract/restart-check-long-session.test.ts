// The check of a Session a restart cut off reads only the end of a long transcript and the Subagents written in the
// cut-off turn (src/main/agent/continuity.ts, claudeTranscript; src/main/claude-home/tail.ts, lastLinesOf). Read whole,
// a Session of 383 MB with 2,800 Subagents held more than the main process's heap: worfy crashed at every start.
import { mkdirSync, mkdtempSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeTranscript, cutOffTurn, runRestartChecks, SUBAGENT_WRITTEN_MARGIN_MS, type ReadLastLines, type RestartCheckDeps, type SessionTranscript } from '../../src/main/agent/continuity'
import { LAST_WINDOW_FIRST, lastLinesOf } from '../../src/main/claude-home/tail'
import type { LiveSession } from '../../src/shared/agent/live-sessions'
import { parseTranscriptLines } from '../../src/shared/transcript/parse'
import { removeTestTree } from '../remove'

const MINUTE = 60_000
let scratch: string

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-restart-check-')))
})

afterEach(() => {
  removeTestTree(scratch)
})

const stamp = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * MINUTE).toISOString()
const record = (extra: Record<string, unknown>, minutesAgo: number): string =>
  JSON.stringify({ isSidechain: false, timestamp: stamp(minutesAgo), cwd: scratch, sessionId: 'S', ...extra })
const said = (text: string, minutesAgo: number): string => record({ type: 'user', message: { role: 'user', content: text } }, minutesAgo)
const call = (id: string, minutesAgo: number): string =>
  record({ type: 'assistant', message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: `echo ${id}` } }] } }, minutesAgo)
/** An answer of the model padded to about a kilobyte, so a few hundred of them span several windows. */
const filler = (index: number, minutesAgo: number): string =>
  record({ type: 'assistant', message: { id: `f-${index}`, role: 'assistant', content: [{ type: 'text', text: `step ${index} ${'x'.repeat(1000)}` }] } }, minutesAgo)

/** A record of a Subagent's own transcript. */
const own = (extra: Record<string, unknown>, minutesAgo: number): string => record({ isSidechain: true, agentId: 'sub', ...extra }, minutesAgo)
const work = (index: number, letter: string): string =>
  own({ type: 'assistant', message: { id: `w-${index}`, role: 'assistant', content: [{ type: 'text', text: letter.repeat(1000) }] } }, 28)
/** A Subagent that ended: its task, about `kb` kilobytes of work, its final answer. */
const finishedSubagent = (kb: number): string[] => [
  own({ type: 'user', message: { role: 'user', content: 'Review .scratch/demo/issues/03-x.md' } }, 29),
  ...Array.from({ length: kb }, (_, index) => work(index, 'x')),
  own({ type: 'assistant', message: { id: 'end', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } }, 20),
]
/** A Subagent the restart cut off: its task, about `kb` kilobytes of work, a `git push` without a result. */
const cutSubagent = (kb: number): string[] => [
  own({ type: 'user', message: { role: 'user', content: 'Implement .scratch/demo/issues/05-x.md' } }, 29),
  ...Array.from({ length: kb }, (_, index) => work(index, 'y')),
  own({ type: 'assistant', message: { id: 'push', role: 'assistant', content: [{ type: 'tool_use', id: 'push-1', name: 'Bash', input: { command: 'git push origin demo/05' } }] } }, 1),
]

/** lastLinesOf as worfy passes it (app-orchestrators.ts): a bound given stops the read at it. */
const readLast: ReadLastLines = (file, enough, bound) => (bound === undefined ? lastLinesOf(file, enough) : lastLinesOf(file, enough, bound, 'stop'))

const LIVE: LiveSession = {
  nodeId: 'node-1',
  kind: 'session-node',
  vendor: 'claude',
  vendorSessionId: 'S',
  state: 'busy',
  queue: { items: [], held: false },
  runId: null,
  lastEventAt: Date.now() - MINUTE,
  continuedAt: [],
}

/** The restart checks of the Session (runRestartChecks) over the transcript `transcript` reads. */
const verdict = async (transcript: () => Promise<SessionTranscript | null>) => {
  const deps: RestartCheckDeps = { transcript, previous: async () => null, exited: async () => true, kill: () => undefined, log: () => undefined }
  return runRestartChecks(deps, { id: 'demo', root: scratch, dataDir: scratch }, LIVE, Date.now(), '14:05')
}

const fullRead = {
  lines: async (path: string) => (await readFile(path, 'utf8')).split('\n').filter((line) => line !== ''),
  names: async (dir: string) => readdir(dir).catch(() => []),
  parse: (lines: readonly string[]) => parseTranscriptLines(lines),
}

describe('lastLinesOf', () => {
  it('reads back only to the window that holds what is looked for', async () => {
    const lines = Array.from({ length: 3000 }, (_, index) => (index === 2500 ? 'MARK' : `line ${index} ${'y'.repeat(500)}`))
    const file = join(scratch, 'long.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    const last = (await lastLinesOf(file, (window) => window.includes('MARK')))!
    expect(last.whole).toBe(false)
    expect(last.lines).toContain('MARK')
    expect(last.found).toContain('MARK')
    expect(last.lines.length).toBeLessThan(lines.length)
    // The lines read are the file's last ones, in order.
    expect(last.lines).toEqual(lines.slice(lines.length - last.lines.length))
  })

  it('gives the whole file when nothing is found, and stops at the bound', async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => `line ${index} ${'z'.repeat(500)}`)
    const file = join(scratch, 'plain.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    const all = (await lastLinesOf(file, () => false))!
    expect(all).toEqual({ lines, whole: true, found: null, bytes: expect.any(Number) })
    // Every byte of the file, and the one byte before each window that tells where its first line starts.
    expect(all.bytes).toBeGreaterThanOrEqual(statSync(file).size)
    expect(all.bytes).toBeLessThan(statSync(file).size + 64)
    const bounded = (await lastLinesOf(file, () => false, 300 * 1024))!
    expect(bounded.whole).toBe(false)
    expect(bounded.found).toBeNull()
    expect(bounded.lines.length).toBeLessThan(lines.length)
    expect(bounded.lines).toEqual(lines.slice(lines.length - bounded.lines.length))
  })

  it('past the bound still finds the window looked for, keeping only the lines within the bound', async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => (index === 5 ? 'MARK' : `line ${index} ${'w'.repeat(500)}`))
    const file = join(scratch, 'marked-early.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    const bounded = (await lastLinesOf(file, (window) => window.includes('MARK'), 300 * 1024))!
    expect(bounded.found).toContain('MARK')
    expect(bounded.lines).not.toContain('MARK')
    expect(bounded.whole).toBe(false)
  })

  it('reads a missing file as empty and whole', async () => {
    expect(await lastLinesOf(join(scratch, 'none.jsonl'), () => false)).toEqual({ lines: [], whole: true, found: null, bytes: 0 })
  })

  it('with the bound to stop at, ends the read there instead of searching on', async () => {
    const lines = Array.from({ length: 2000 }, (_, index) => (index === 5 ? 'MARK' : `line ${index} ${'v'.repeat(500)}`))
    const file = join(scratch, 'stopped.jsonl')
    writeFileSync(file, `${lines.join('\n')}\n`)
    const stopped = (await lastLinesOf(file, (window) => window.includes('MARK'), 300 * 1024, 'stop'))!
    expect(stopped.found).toBeNull()
    expect(stopped.whole).toBe(false)
    expect(stopped.lines).toEqual(lines.slice(lines.length - stopped.lines.length))
    // 256 KiB, then 512 KiB: past the bound after the second window, not the whole file.
    expect(stopped.bytes).toBeLessThan(LAST_WINDOW_FIRST * 3 + 64)
  })
})

/**
 * A Session's transcript whose last `tail` bytes begin with the start of the cut-off turn, an earlier turn before them.
 * Answers the file, when the cut-off turn began, and its count of records.
 */
function turnFromEnd(tail: number): { transcript: string; since: number; records: number } {
  const head = [said('the first task', 50), ...Array.from({ length: 100 }, (_, index) => filler(index, 49))]
  const start = said('the last task', 30)
  const steps = Array.from({ length: 200 }, (_, index) => filler(1000 + index, 29))
  const used = [start, ...steps].reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0)
  const padded = (text: string): string => record({ type: 'assistant', message: { id: 'pad', role: 'assistant', content: [{ type: 'text', text }] } }, 28)
  const pad = padded('p'.repeat(tail - used - Buffer.byteLength(padded('')) - 1))
  const turn = [start, ...steps, pad]
  expect(Buffer.byteLength(`${turn.join('\n')}\n`)).toBe(tail)
  const transcript = join(scratch, 'S.jsonl')
  writeFileSync(transcript, `${[...head, ...turn].join('\n')}\n`)
  return { transcript, since: Date.parse(JSON.parse(start).timestamp as string), records: turn.length }
}

describe('claudeTranscript at the edge of the first window read back', () => {
  it('finds a turn that starts exactly where the first window does', async () => {
    const { transcript, since, records } = turnFromEnd(LAST_WINDOW_FIRST)
    const result = (await claudeTranscript(async () => transcript, { ...fullRead, last: readLast }))!
    expect(result.since).toBe(since)
    expect(cutOffTurn(result.entries).since).toBe(since)
    expect(result.entries).toHaveLength(records)
  })

  it('finds a turn that starts one byte before the first window, in the window before it', async () => {
    const { transcript, since } = turnFromEnd(LAST_WINDOW_FIRST + 1)
    const result = (await claudeTranscript(async () => transcript, { ...fullRead, last: readLast }))!
    expect(result.since).toBe(since)
    expect(cutOffTurn(result.entries).since).toBe(since)
  })
})

describe('claudeTranscript of a long Session', () => {
  it('reads the cut-off turn from the end and only the Subagents written in it', async () => {
    const transcript = join(scratch, 'S.jsonl')
    const older = Array.from({ length: 2000 }, (_, index) => filler(index, 120))
    const lines = [said('the first task', 121), ...older, call('old-call', 100), said('the last task', 30), call('cut-call', 29), filler(9999, 28)]
    writeFileSync(transcript, `${lines.join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'agent-old.jsonl'), `${record({ type: 'user', message: { role: 'user', content: 'old work' } }, 110)}\n`)
    writeFileSync(join(folder, 'agent-new.jsonl'), `${record({ type: 'user', message: { role: 'user', content: 'new work' } }, 29)}\n`)
    // The old Subagent's file was last written well before the cut-off turn began.
    const oldAt = new Date(Date.now() - 110 * MINUTE)
    utimesSync(join(folder, 'agent-old.jsonl'), oldAt, oldAt)

    const read: string[] = []
    const result = await claudeTranscript(async () => transcript, {
      ...fullRead,
      lines: async (path) => {
        read.push(path)
        return fullRead.lines(path)
      },
      last: readLast,
      modifiedAt: async (path) => statSync(path).mtimeMs,
    })
    expect(result).not.toBeNull()
    // The Session's own transcript is not read whole: only its end, and the turn's start is in it.
    expect(read).not.toContain(transcript)
    expect(result!.entries.length).toBeLessThan(parseTranscriptLines(lines).length)
    const whole = await claudeTranscript(async () => transcript, fullRead)
    expect(cutOffTurn(result!.entries)).toEqual(cutOffTurn(whole!.entries))
    // Only the Subagent written in the cut-off turn is read.
    expect(result!.subagents.map((subagent) => subagent.agentId)).toEqual(['new'])
    expect(whole!.subagents.map((subagent) => subagent.agentId)).toEqual(['new', 'old'])
  })

  it('in a turn longer than the bound, keeps the Subagents written since the turn began', async () => {
    const transcript = join(scratch, 'S.jsonl')
    const turn = Array.from({ length: 1500 }, (_, index) => filler(index, 60 - index / 100))
    const start = said('the long task', 61)
    writeFileSync(transcript, `${[said('old task', 200), start, ...turn].join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    // Started early in the long turn and silent since: written before the lines the bound keeps, after the turn began.
    const early = join(folder, 'agent-early.jsonl')
    writeFileSync(early, `${record({ type: 'user', message: { role: 'user', content: 'early' } }, 59)}\n`)
    utimesSync(early, new Date(Date.now() - 59 * MINUTE), new Date(Date.now() - 59 * MINUTE))
    const before = join(folder, 'agent-before.jsonl')
    writeFileSync(before, `${record({ type: 'user', message: { role: 'user', content: 'before' } }, 150)}\n`)
    utimesSync(before, new Date(Date.now() - 150 * MINUTE), new Date(Date.now() - 150 * MINUTE))
    const result = await claudeTranscript(async () => transcript, {
      ...fullRead,
      last: (file, enough, bound) => (bound === undefined ? lastLinesOf(file, enough, 200 * 1024) : lastLinesOf(file, enough, bound, 'stop')),
      modifiedAt: async (path) => statSync(path).mtimeMs,
    })
    expect(result!.entries.length).toBeLessThan(turn.length)
    expect(result!.subagents.map((subagent) => subagent.agentId)).toEqual(['early'])
    // The turn's start is not among the entries kept: the transcript carries it.
    expect(cutOffTurn(result!.entries).since).toBeNull()
    expect(result!.since).toBe(Date.parse(JSON.parse(start).timestamp as string))
  })

  it('a turn longer than the bound: a Subagent quiet since just before the turn does not hold the Session', async () => {
    const since = Date.now() - 61 * MINUTE
    // The end of a turn longer than the bound: its start is not among the entries, only in `since`.
    const entries = parseTranscriptLines(Array.from({ length: 20 }, (_, index) => filler(index, 60 - index)))
    expect(cutOffTurn(entries).since).toBeNull()
    // Its last record lies 30 s before the turn: within the margin its file is read by, yet not one the restart cut off.
    const quiet = JSON.stringify({
      isSidechain: true,
      agentId: 'quiet',
      timestamp: new Date(since - 30_000).toISOString(),
      type: 'assistant',
      message: { id: 'q', role: 'assistant', content: [{ type: 'tool_use', id: 'q-1', name: 'Bash', input: { command: 'git push origin demo/07' } }] },
    })
    const transcript: SessionTranscript = { entries, since, subagents: [{ agentId: 'quiet', lines: [quiet] }] }
    expect((await verdict(async () => transcript)).go).toBe(true)
    // Without the turn's start every Subagent without an end counts: its push holds the Session.
    expect(await verdict(async () => ({ ...transcript, since: null }))).toEqual({ go: false, reason: '`git push origin demo/07` (Subagent quiet) may or may not have run' })
  })

  it('reads as unreadable a transcript whose end cannot be read', async () => {
    const transcript = join(scratch, 'S.jsonl')
    writeFileSync(transcript, `${said('task', 1)}\n`)
    expect(await claudeTranscript(async () => transcript, { ...fullRead, last: async () => null })).toBeNull()
  })

  it('keeps a Subagent written within the margin before the turn', async () => {
    const transcript = join(scratch, 'S.jsonl')
    writeFileSync(transcript, `${[said('task', 10), call('c', 9)].join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    const file = join(folder, 'agent-edge.jsonl')
    writeFileSync(file, `${record({ type: 'user', message: { role: 'user', content: 'edge' } }, 10)}\n`)
    const edge = new Date(Date.now() - 10 * MINUTE - SUBAGENT_WRITTEN_MARGIN_MS / 2)
    utimesSync(file, edge, edge)
    const result = await claudeTranscript(async () => transcript, { ...fullRead, last: readLast, modifiedAt: async (path) => statSync(path).mtimeMs })
    expect(result!.subagents.map((subagent) => subagent.agentId)).toEqual(['edge'])
  })
})

describe('claudeTranscript: the agents of a workflow script (ADR-0035)', () => {
  /** A Session with one Subagent cut off and a workflow run of `agents`, and the run's journal unless it has none. */
  function session(agents: Record<string, string[]>, journal: object[] | null): string {
    const transcript = join(scratch, 'S.jsonl')
    writeFileSync(transcript, `${[said('the last task', 30), filler(1, 29)].join('\n')}\n`)
    const run = join(scratch, 'S', 'subagents', 'workflows', 'wf_1')
    mkdirSync(run, { recursive: true })
    for (const [id, lines] of Object.entries(agents)) writeFileSync(join(run, `agent-${id}.jsonl`), `${lines.join('\n')}\n`)
    if (journal !== null) writeFileSync(join(run, 'journal.jsonl'), `${journal.map((line) => JSON.stringify(line)).join('\n')}\n`)
    return transcript
  }
  /** An agent that gave its answer: its transcript ends with a StructuredOutput result, no `end_turn`. */
  const answered = (): string[] => [
    own({ type: 'user', message: { role: 'user', content: 'Review .scratch/demo/issues/03-x.md' } }, 29),
    own({ type: 'assistant', message: { id: 'out', role: 'assistant', content: [{ type: 'tool_use', id: 'out-1', name: 'StructuredOutput', input: {} }] } }, 20),
    own({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'out-1', content: 'ok' }] } }, 20),
  ]

  it.each([
    ['read whole', fullRead],
    ['read from its end', { ...fullRead, last: readLast, modifiedAt: async (path: string) => statSync(path).mtimeMs }],
  ])('one cut in git push holds the Session, one its run\'s journal ends is left out: %s', async (_name, read) => {
    const transcript = session({ cut: cutSubagent(1), done: answered() }, [
      { type: 'started', agentId: 'cut' },
      { type: 'started', agentId: 'done' },
      { type: 'result', agentId: 'done', result: 'fine' },
    ])
    const result = await claudeTranscript(async () => transcript, read)
    expect(result?.subagents.map((subagent) => subagent.agentId)).toEqual(['cut'])
    expect(await verdict(async () => result)).toEqual({ go: false, reason: '`git push origin demo/05` (Subagent cut) may or may not have run' })
  })

  it('without the journal of the run the transcripts of its agents decide', async () => {
    const transcript = session({ cut: cutSubagent(1), done: finishedSubagent(1) }, null)
    const result = await claudeTranscript(async () => transcript, fullRead)
    expect(await verdict(async () => result)).toEqual({ go: false, reason: '`git push origin demo/05` (Subagent cut) may or may not have run' })
  })
})

describe('claudeTranscript: the Subagents of a long cut-off turn', () => {
  /** The Session's transcript, its turn begun 30 minutes ago, and its Subagents' files by id. */
  function session(subagents: Record<string, string[]>): string {
    const transcript = join(scratch, 'S.jsonl')
    writeFileSync(transcript, `${[said('old task', 120), said('the last task', 30), filler(1, 29)].join('\n')}\n`)
    const folder = join(scratch, 'S', 'subagents')
    mkdirSync(folder, { recursive: true })
    for (const [id, lines] of Object.entries(subagents)) writeFileSync(join(folder, `agent-${id}.jsonl`), `${lines.join('\n')}\n`)
    return transcript
  }
  const subagentFile = (id: string): string => join(scratch, 'S', 'subagents', `agent-${id}.jsonl`)

  /** The reads of claudeTranscript with the bytes each read of a file, whole or from its end. */
  function counted(budget?: number) {
    const bytes = new Map<string, number>()
    const add = (path: string, count: number): void => void bytes.set(path, (bytes.get(path) ?? 0) + count)
    const last: ReadLastLines = async (file, enough, bound) => {
      const read = await readLast(file, enough, bound)
      if (read !== null) add(file, read.bytes)
      return read
    }
    const read = {
      ...fullRead,
      lines: async (path: string) => {
        add(path, statSync(path).size)
        return fullRead.lines(path)
      },
      last,
      modifiedAt: async (path: string) => statSync(path).mtimeMs,
      ...(budget === undefined ? {} : { subagentBytes: budget }),
    }
    const ofSubagents = (): number => [...bytes].filter(([path]) => path.includes(`${join('S', 'subagents')}`)).reduce((sum, [, count]) => sum + count, 0)
    return { read, bytes, ofSubagents }
  }

  it('of a Subagent that ended reads only its last window, and comes to the verdict of a whole read', async () => {
    const files: Record<string, string[]> = { 'zz-cut': cutSubagent(400) }
    for (let index = 0; index < 24; index++) files[`done-${String(index).padStart(2, '0')}`] = finishedSubagent(600)
    const transcript = session(files)
    const total = Object.keys(files).reduce((sum, id) => sum + statSync(subagentFile(id)).size, 0)

    const { read, bytes, ofSubagents } = counted()
    const bounded = await verdict(() => claudeTranscript(async () => transcript, read))
    const whole = await verdict(() => claudeTranscript(async () => transcript, fullRead))
    expect(bounded).toEqual(whole)
    expect(bounded).toEqual({ go: false, reason: '`git push origin demo/05` (Subagent zz-cut) may or may not have run' })
    // Each Subagent that ended: its first window from the end, and a few bytes at its edges.
    const done = [...bytes].filter(([path]) => path.includes('agent-done-'))
    expect(done).toHaveLength(24)
    for (const [, count] of done) expect(count).toBeLessThan(LAST_WINDOW_FIRST + 64)
    // The one cut off is read back to its start: its task names its Ticket.
    expect(bytes.get(subagentFile('zz-cut'))).toBeGreaterThanOrEqual(statSync(subagentFile('zz-cut')).size)
    expect(ofSubagents()).toBeLessThan(24 * (LAST_WINDOW_FIRST + 64) + statSync(subagentFile('zz-cut')).size + 1024)
    expect(ofSubagents()).toBeLessThan(total / 2)
  })

  it('past the shared budget a Subagent cut off makes the transcript unreadable, never one that ended', async () => {
    const files: Record<string, string[]> = {}
    for (let index = 0; index < 12; index++) files[`cut-${String(index).padStart(2, '0')}`] = cutSubagent(600)
    const transcript = session(files)
    const budget = 2 * 1024 * 1024
    const { read, ofSubagents } = counted(budget)
    expect(await claudeTranscript(async () => transcript, read)).toBeNull()
    // The budget, the file that went past it, and no more than the first window of each other one.
    expect(ofSubagents()).toBeLessThan(budget + statSync(subagentFile('cut-00')).size + 12 * (LAST_WINDOW_FIRST + 64))
    expect(await verdict(() => claudeTranscript(async () => transcript, counted(budget).read))).toEqual({
      go: false,
      reason: 'its transcript could not be read, so its last commands are not known',
    })
  })

  it('a Subagent started before the turn and cut off in it is read as cut off, its older windows not looked at', async () => {
    const task = own({ type: 'user', message: { role: 'user', content: 'Implement .scratch/demo/issues/05-x.md' } }, 100)
    const before = Array.from({ length: 600 }, (_, index) => own({ type: 'assistant', message: { id: `b-${index}`, role: 'assistant', content: [{ type: 'text', text: 'b'.repeat(1000) }] } }, 90))
    // Its last window holds records of the cut-off turn; the window before it only older ones.
    const [, ...since] = cutSubagent(50)
    const transcript = session({ background: [task, ...before, ...since] })
    const { read } = counted()
    const bounded = await verdict(() => claudeTranscript(async () => transcript, read))
    expect(bounded).toEqual(await verdict(() => claudeTranscript(async () => transcript, fullRead)))
    expect(bounded).toEqual({ go: false, reason: '`git push origin demo/05` (Subagent background) may or may not have run' })
  })

  it('a Subagent whose end cannot be read makes the transcript unreadable', async () => {
    const transcript = session({ cut: cutSubagent(1) })
    const last: ReadLastLines = (file, enough, bound) => (file.includes('agent-') ? Promise.resolve(null) : readLast(file, enough, bound))
    expect(await claudeTranscript(async () => transcript, { ...fullRead, last, modifiedAt: async (path) => statSync(path).mtimeMs })).toBeNull()
  })
})
