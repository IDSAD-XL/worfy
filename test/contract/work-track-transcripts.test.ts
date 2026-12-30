// The reader of the transcripts for Work track (src/main/work-track/transcripts.ts; worfy-work-track
// ticket 05): every Session of a Project on this Machine over a period — those on the Canvas, the
// hidden ones and those with no Node — with their turns and Subagents, from the Claude home's files
// whose modification time lies in the period, and the threads of Codex. Only names reach the facts,
// never the text of a prompt or an answer. A file read once is not read again while its modification
// time and size stay the same, and nothing is written to the Claude home (ADR-0005).
//
// The fixture (test/fixtures/work-track/claude-home/) is synthetic: the Project `/work/acme/shop`,
// Session A on the Canvas (an implementer with a nested Subagent, a background verifier that
// rejects), Session B hidden on the Canvas (its Claude Code stopped while a Subagent worked), Session
// C with no Node, started in the worktree 07 and still being written, Session D of another Project
// whose folder has the same name, Session E from February. Each test copies it into a temporary home
// and sets each file's modification time to its last record's.
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { codexPart, CODEX_ARCHIVED_SESSION, fileLines, NamesOnly, olderCopies, readProjectTranscripts, TranscriptCache, type CanvasSession, type ProjectTranscriptsInput, type Stamp } from '../../src/main/work-track/transcripts'
import type { HistoryPart, HistorySession } from '../../src/main/vendors/history'
import type { TranscriptEntry } from '../../src/shared/transcript/parse'
import { ledgerHome, LEDGER_ROOT, S1_RESPONSES, S4, S5_RESPONSES } from './limits-ledger-fixture'
import { removeTestTree } from '../remove'

const FIXTURE = join(__dirname, '..', 'fixtures', 'work-track', 'claude-home')
const ROOT = '/work/acme/shop'
const A = 'a0a0a0a0-0000-4000-8000-000000000001'
const B = 'b0b0b0b0-0000-4000-8000-000000000002'
const C = 'c0c0c0c0-0000-4000-8000-000000000003'
const D = 'd0d0d0d0-0000-4000-8000-000000000004'
const E = 'e0e0e0e0-0000-4000-8000-000000000005'
const MAIN_DIR = join('projects', '-work-acme-shop')
const CANVAS: CanvasSession[] = [
  { id: A, title: 'Orchestrator', hidden: false },
  { id: B, title: 'Side quest', hidden: true },
]
/** A local midnight, as a period starts (src/shared/work-track/facts.ts). */
const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const WEEK: ProjectTranscriptsInput = { root: ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: '2026-03-06T12:00:00.000Z', canvas: CANVAS }

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-wt-transcripts-')))
})
afterAll(() => {
  removeTestTree(base)
})

async function files(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
}

/** A copy of the fixture's home, each file dated by its last record (a meta file by its transcript's). */
async function home(name: string): Promise<string> {
  const path = join(base, name)
  await cp(FIXTURE, path, { recursive: true })
  for (const file of await files(path)) {
    const transcript = file.endsWith('.meta.json') ? file.replace(/\.meta\.json$/u, '.jsonl') : file
    const last = (await readFile(transcript, 'utf8')).trim().split('\n').at(-1) ?? '{}'
    const at = new Date(String((JSON.parse(last) as { timestamp?: string }).timestamp))
    await utimes(file, at, at)
  }
  return path
}

/** Every file under a folder with its size and modification time: what a read must leave as it was. */
async function snapshot(folder: string): Promise<string[]> {
  return (await Promise.all((await files(folder)).map(async (file) => `${file} ${(await stat(file)).size} ${(await stat(file)).mtimeMs}`))).sort()
}

/** The default line source, counting the files it opens. */
function counted(): { lines: (file: string) => AsyncIterable<string>; opened: string[] } {
  const opened: string[] = []
  return {
    opened,
    lines: (file) => {
      opened.push(file)
      return fileLines(file)
    },
  }
}

const brief = (fact: { id: string; start: string; end: string | null; outcome: string | null; title: string; parent?: string }) => [fact.id, fact.title, fact.start, fact.end, fact.outcome, fact.parent]

describe('the transcripts of every Session of a Project over a period', () => {
  // worfy-polish ticket 371: the Session of the Assistant's Chat, when the Project's folder holds worfy's data folder.
  it('leave out the Sessions of a folder named in exclude, in the facts and in the usage', async () => {
    const claude = await home('exclude')
    const worktree = `${ROOT}/.claude/worktrees/07`
    const of = async (exclude?: string[]) => {
      const read = await readProjectTranscripts({ ...WEEK, ...(exclude === undefined ? {} : { exclude }) }, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux' })
      return new Set(read.facts.map((fact) => fact.session))
    }
    expect(await of()).toContain(C)
    expect(await of([worktree])).not.toContain(C)
    expect(await of([worktree])).toContain(A)
    // Another folder whose name only begins so is not in it.
    expect(await of([worktree.slice(0, -1)])).toContain(C)
  })

  it('give the turns and Subagents of a Session on the Canvas, a hidden one and one with no Node, not of another Project, with no text', async () => {
    const claude = await home('all')
    const before = await snapshot(claude)
    const cache = new TranscriptCache()
    const read = await readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: claude }, cache, platform: 'linux' })
    expect(await snapshot(claude)).toEqual(before)

    const of = (session: string) => read.facts.filter((fact) => fact.session === session).map(brief)
    expect(of(A)).toEqual([
      [`turn:${A}:1`, 'Orchestrator', '2026-03-03T09:00:00.000Z', '2026-03-03T09:20:15.000Z', 'ok', undefined],
      [`subagent:${A}:a1#1`, 'impl-05', '2026-03-03T09:00:05.000Z', '2026-03-03T09:20:00.000Z', 'ok', undefined],
      [`subagent:${A}:n1#1`, 'Find the reader', '2026-03-03T09:01:00.000Z', '2026-03-03T09:03:00.000Z', 'ok', `subagent:${A}:a1#1`],
      [`subagent:${A}:a2#1`, 'verify-05', '2026-03-03T09:20:10.000Z', '2026-03-03T09:40:00.000Z', 'rejected', undefined],
      [`turn:${A}:2`, 'Orchestrator', '2026-03-03T09:40:00.000Z', '2026-03-03T09:41:00.000Z', 'ok', undefined],
    ])
    // Its Claude Code stopped while the Subagent worked: cut off at the Subagent's last record, not running until now.
    expect(of(B)).toEqual([
      [`turn:${B}:1`, 'Side quest', '2026-03-04T14:00:00.000Z', '2026-03-04T14:00:40.000Z', 'ok', undefined],
      [`subagent:${B}:b1#1`, 'researcher', '2026-03-04T14:00:30.000Z', '2026-03-04T14:25:00.000Z', 'cut-off', undefined],
    ])
    // No Node, and its last turn is still going: its file was written a minute ago.
    expect(of(C)).toEqual([
      [`turn:${C}:1`, 'Session c0c0 · 07', '2026-03-06T11:00:00.000Z', '2026-03-06T11:05:00.000Z', 'ok', undefined],
      [`turn:${C}:2`, 'Session c0c0 · 07', '2026-03-06T11:59:00.000Z', null, null, undefined],
    ])
    expect(read.facts.map((fact) => fact.session)).not.toContain(D)
    expect(read.facts.map((fact) => fact.session)).not.toContain(E)
    expect(read.facts.every((fact) => fact.source === 'transcript' && ['turn', 'subagent'].includes(fact.kind))).toBe(true)
    expect(read.facts.filter((fact) => fact.kind === 'turn').every((fact) => fact.id.startsWith('turn:'))).toBe(true)

    expect(read.sessions).toEqual([
      { id: A, name: 'Orchestrator', vendor: 'claude', hidden: false, archived: false },
      { id: B, name: 'Side quest', vendor: 'claude', hidden: true, archived: false },
      { id: C, name: 'Session c0c0 · 07', vendor: 'claude', hidden: false, archived: true },
    ])
    // February's Session is older than the period: the transcripts reach back past its start.
    expect(read.gaps).toEqual([])
    // Only names: no prompt, answer, report, summary or result of a task-notification, in the facts or in what is kept.
    expect(JSON.stringify(read)).not.toContain('SECRET')
    expect(inspect(cache, { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity })).not.toContain('SECRET')
  })

  it('reads a file again only when its modification time or size changed, and writes nothing', async () => {
    const claude = await home('cache')
    const before = await snapshot(claude)
    const cache = new TranscriptCache()
    const first = counted()
    const options = { env: { WORFY_CLAUDE_HOME: claude }, cache, platform: 'linux' as const }
    const once = await readProjectTranscripts(WEEK, { ...options, lines: first.lines })
    // February's file is dated before the period: it is not opened.
    expect(first.opened.some((file) => file.includes(E))).toBe(false)
    expect(first.opened).toHaveLength(8)

    const second = counted()
    const again = await readProjectTranscripts(WEEK, { ...options, lines: second.lines })
    expect(second.opened).toEqual([])
    expect(again).toEqual(once)
    expect(await snapshot(claude)).toEqual(before)

    // Session C answers: only its file is read again.
    const fileC = join(claude, 'projects', '-work-acme-shop--claude-worktrees-07', `${C}.jsonl`)
    await appendFile(fileC, `${JSON.stringify({ type: 'assistant', sessionId: C, cwd: `${ROOT}/.claude/worktrees/07`, timestamp: '2026-03-06T11:59:30.000Z', message: { role: 'assistant', content: [] } })}\n`)
    const third = counted()
    const answered = await readProjectTranscripts(WEEK, { ...options, lines: third.lines })
    expect(third.opened).toEqual([fileC])
    expect(answered.facts.find((fact) => fact.id === `turn:${C}:2`)).toEqual(expect.objectContaining({ end: '2026-03-06T11:59:30.000Z', outcome: 'ok' }))
  })

  it('a period before the oldest transcript and past cleanupPeriodDays is a gap; the setting moves it', async () => {
    const claude = await home('gaps')
    await rm(join(claude, MAIN_DIR, `${E}.jsonl`))
    const input: ProjectTranscriptsInput = { ...WEEK, period: { kind: 'week', start: midnight(1, 26) } }
    const options = { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux' as const }

    // 30 days by default: the transcripts before 2026-02-04T12:00 are deleted, the period ends before that.
    const deleted = await readProjectTranscripts(input, options)
    expect(deleted.facts).toEqual([])
    expect(deleted.gaps).toEqual([{ source: 'transcript', start: midnight(1, 26), end: midnight(2, 2), why: expect.stringContaining('30 days') }])

    // A week that starts before the 30 days and ends after them: the gap ends where the deletion stops.
    const across = await readProjectTranscripts({ ...input, period: { kind: 'week', start: midnight(2, 2) } }, options)
    expect(across.gaps).toEqual([{ source: 'transcript', start: midnight(2, 2), end: '2026-02-04T12:00:00.000Z', why: expect.stringContaining('cleanupPeriodDays') }])

    // 60 days in the settings, saved with a byte order mark: nothing of that week is deleted yet, it simply had no work.
    await writeFile(join(claude, 'settings.json'), `${String.fromCharCode(0xfeff)}${JSON.stringify({ cleanupPeriodDays: 60 })}`)
    expect((await readProjectTranscripts(input, options)).gaps).toEqual([])

    // 30 days again, and a Session that began on January 28 and was last written on February 10: kept, it bounds the gap.
    await writeFile(join(claude, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 30 }))
    const fileE = join(claude, MAIN_DIR, `${E}.jsonl`)
    const record = (type: string, timestamp: string) => JSON.stringify({ type, sessionId: E, cwd: ROOT, timestamp, message: { role: type, content: type === 'user' ? 'SECRET' : [] } })
    await writeFile(fileE, [record('user', '2026-01-28T09:00:00.000Z'), record('assistant', '2026-01-28T09:30:00.000Z'), record('user', '2026-02-10T09:00:00.000Z'), record('assistant', '2026-02-10T09:30:00.000Z')].join('\n'))
    await utimes(fileE, new Date('2026-02-10T09:30:00.000Z'), new Date('2026-02-10T09:30:00.000Z'))
    const bounded = await readProjectTranscripts(input, options)
    expect(bounded.gaps).toEqual([{ source: 'transcript', start: midnight(1, 26), end: '2026-01-28T09:00:00.000Z', why: expect.stringContaining('30 days') }])
    expect(bounded.facts.map((fact) => fact.id)).toEqual([`turn:${E}:1`])
  })
})

describe('a transcript that lies in two folders of the Claude home', () => {
  // A Claude Code folder copied into another (worfy-polish ticket 234): Work track and the Limits ledger read the
  // Session once, from its newest copy; the older one is passed over.
  const first = join('/claude', 'projects', '-work-acme-shop')
  const second = join('/claude', 'projects', '-work-acme-shop-copy')
  const mtimes = new Map<string, number>([
    [join(first, `${A}.jsonl`), 1],
    [join(second, `${A}.jsonl`), 2],
    [join(first, `${B}.jsonl`), 5],
  ])
  const files = {
    stat: async (file: string): Promise<Stamp | null> => {
      const mtimeMs = mtimes.get(file)
      return mtimeMs === undefined ? null : { mtimeMs, size: 10, isFile: true }
    },
  }

  it('passes over the copy with the older modification time, whichever folder comes first', async () => {
    const one = { dir: first, names: [`${A}.jsonl`, `${B}.jsonl`, 'notes.txt'] }
    const two = { dir: second, names: [`${A}.jsonl`] }
    expect([...(await olderCopies([one, two], files))]).toEqual([join(first, `${A}.jsonl`)])
    expect([...(await olderCopies([two, one], files))]).toEqual([join(first, `${A}.jsonl`)])
  })

  it('picks the newest copy by modification time, not by its folder', async () => {
    // The same two folders with the times swapped: now the copy in the second folder is the older one.
    const swapped = {
      stat: async (file: string): Promise<Stamp | null> => (file === join(first, `${A}.jsonl`) ? { mtimeMs: 2, size: 10, isFile: true } : file === join(second, `${A}.jsonl`) ? { mtimeMs: 1, size: 10, isFile: true } : null),
    }
    const one = { dir: first, names: [`${A}.jsonl`] }
    const two = { dir: second, names: [`${A}.jsonl`] }
    expect([...(await olderCopies([one, two], swapped))]).toEqual([join(second, `${A}.jsonl`)])
    expect([...(await olderCopies([two, one], swapped))]).toEqual([join(second, `${A}.jsonl`)])
  })
})

describe('the threads of Codex', () => {
  const entry = (timestamp: string, event: TranscriptEntry['event']): TranscriptEntry => ({ timestamp, sidechain: false, event })
  const THREADS: Record<string, TranscriptEntry[]> = {
    'thr1-0001': [
      entry('2026-03-05T10:00:00.000Z', { type: 'notice', kind: 'user', text: 'SECRET-CODEX-PROMPT-1' }),
      entry('2026-03-05T10:00:20.000Z', { type: 'subagent', phase: 'started', taskId: 'cx1', toolUseId: 'call-1', description: 'impl_05', subagentType: null, status: null, summary: null }),
      entry('2026-03-05T10:04:00.000Z', { type: 'subagent', phase: 'finished', taskId: 'cx1', toolUseId: 'call-2', description: null, subagentType: null, status: 'completed', summary: null, result: 'SECRET-CODEX-REPORT' }),
      entry('2026-03-05T10:05:00.000Z', { type: 'text', text: 'SECRET-CODEX-ANSWER-1', messageId: 'm1', parentToolUseId: null, synthetic: false }),
    ],
    'thr2-0002': [
      entry('2026-03-05T16:00:00.000Z', { type: 'notice', kind: 'user', text: 'SECRET-CODEX-PROMPT-2' }),
      entry('2026-03-05T16:30:00.000Z', { type: 'text', text: 'SECRET-CODEX-ANSWER-2', messageId: 'm2', parentToolUseId: null, synthetic: false }),
    ],
  }
  const LISTED: HistorySession[] = [
    { id: 'thr1-0001', cwd: ROOT, title: 'SECRET-CODEX-TITLE', updatedAt: Date.parse('2026-03-05T10:05:00.000Z'), origin: 'worfy' },
    { id: 'thr2-0002', cwd: `${ROOT}/.claude/worktrees/09`, title: null, updatedAt: Date.parse('2026-03-05T16:30:00.000Z'), origin: 'external' },
    // Last written before the period: not read.
    { id: 'thr3-0003', cwd: ROOT, title: null, updatedAt: Date.parse('2026-02-20T08:00:00.000Z'), origin: 'external' },
  ]

  function fakeCodex(): { history: HistoryPart; read: string[] } {
    const read: string[] = []
    return {
      read,
      history: {
        list: async (cwd) => (cwd === ROOT ? LISTED : []),
        read: async (id) => {
          read.push(id)
          const entries = THREADS[id]
          if (entries === undefined) throw new Error(`no thread ${id}`)
          return entries
        },
      },
    }
  }

  it('give the turns of a Session on Codex with its Subagents, read once while the thread is unchanged; archived threads are a gap', async () => {
    const claude = await home('codex')
    const codex = fakeCodex()
    const cache = new TranscriptCache()
    const canvas: CanvasSession[] = [...CANVAS, { id: 'thr1-0001', title: 'Codex helper', hidden: false }]
    const options = { env: { WORFY_CLAUDE_HOME: claude }, cache, platform: 'linux' as const, codex: codex.history }
    const read = await readProjectTranscripts({ ...WEEK, canvas }, options)

    const codexFacts = read.facts.filter((fact) => fact.source === 'codex').map(brief)
    expect(codexFacts).toEqual([
      ['turn:thr1-0001:1', 'Codex helper', '2026-03-05T10:00:00.000Z', '2026-03-05T10:05:00.000Z', 'ok', undefined],
      ['subagent:thr1-0001:cx1#1', 'impl_05', '2026-03-05T10:00:20.000Z', '2026-03-05T10:04:00.000Z', 'ok', undefined],
      ['turn:thr2-0002:1', 'Session thr2 · 09', '2026-03-05T16:00:00.000Z', '2026-03-05T16:30:00.000Z', 'ok', undefined],
    ])
    expect(read.sessions.filter((session) => session.vendor === 'codex')).toEqual([
      { id: 'thr1-0001', name: 'Codex helper', vendor: 'codex', hidden: false, archived: false },
      { id: 'thr2-0002', name: 'Session thr2 · 09', vendor: 'codex', hidden: false, archived: true },
      { id: CODEX_ARCHIVED_SESSION, name: 'Codex archived threads', vendor: 'codex', hidden: false, archived: true },
    ])
    expect(read.gaps).toEqual([{ source: 'codex', session: CODEX_ARCHIVED_SESSION, start: midnight(3, 2), end: '2026-03-06T12:00:00.000Z', why: expect.stringContaining('archived') }])
    expect(codex.read.sort()).toEqual(['thr1-0001', 'thr2-0002'])
    expect(JSON.stringify(read)).not.toContain('SECRET')
    expect(inspect(cache, { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity })).not.toContain('SECRET')

    await readProjectTranscripts({ ...WEEK, canvas }, options)
    expect(codex.read).toHaveLength(2)
  })

  // worfy-polish ticket 449: each read of a thread starts a `codex app-server`; one that failed is no answer to keep.
  describe('a thread Codex did not give', () => {
    /** Codex with threads `ids` of the week, each with one turn; it fails to read those in `failing` and counts its reads. */
    function flakyCodex(ids: readonly string[]) {
      const failing = new Set<string>()
      const read: string[] = []
      const touched = new Map<string, number>()
      let running = 0
      const seen = { atOnce: 0 }
      const history: HistoryPart = {
        list: async () => ids.map((id) => ({ id, cwd: ROOT, title: null, updatedAt: touched.get(id) ?? Date.parse('2026-03-05T10:05:00.000Z'), origin: 'worfy' })),
        read: async (id) => {
          read.push(id)
          seen.atOnce = Math.max(seen.atOnce, ++running)
          await new Promise((done) => setImmediate(done))
          running--
          if (failing.has(id)) throw new Error('codex app-server did not answer in 30 s')
          return THREADS['thr1-0001']!
        },
      }
      let now = 0
      const cache = new TranscriptCache({ now: () => now })
      /** Reads the week `later` ms after the last read: a minute, the pause between two tries of a thread, by default. */
      const ask = async (later = 60_000) => {
        now += later
        read.length = 0
        const part = await codexPart({ ...WEEK, canvas: [] }, history, cache)
        const missing = part.gaps.filter((gap) => gap.why === 'Codex did not give this thread').map((gap) => gap.session)
        const given = [...new Set(part.facts.map((fact) => fact.session))]
        return { missing, given, read: [...read] }
      }
      return { failing, touched, seen, ask }
    }

    it('is asked for again at the next read, and its gap is gone once it answers', async () => {
      const codex = flakyCodex(['t1', 't2'])
      codex.failing.add('t1')
      expect(await codex.ask()).toEqual({ missing: ['t1'], given: ['t2'], read: ['t1', 't2'] })
      codex.failing.clear()
      // The one that answered is kept, the other is read; then both are.
      expect(await codex.ask()).toEqual({ missing: [], given: ['t1', 't2'], read: ['t1'] })
      expect(await codex.ask()).toEqual({ missing: [], given: ['t1', 't2'], read: [] })
    })

    it('costs one more try in a read while Codex still fails, the next one another thread, and all of them once it answers', async () => {
      const codex = flakyCodex(['t1', 't2', 't3'])
      for (const id of ['t1', 't2', 't3']) codex.failing.add(id)
      expect((await codex.ask()).read).toEqual(['t1', 't2', 't3'])
      expect(await codex.ask()).toEqual({ missing: ['t1', 't2', 't3'], given: [], read: ['t1'] })
      expect((await codex.ask()).read).toEqual(['t2'])
      codex.failing.clear()
      expect(await codex.ask()).toEqual({ missing: [], given: ['t1', 't2', 't3'], read: ['t3', 't1', 't2'] })
      expect(codex.seen.atOnce).toBe(1)
    })

    it('that never answers keeps no other thread from being read, and is read at once when it changed', async () => {
      const codex = flakyCodex(['t1', 't2', 't3'])
      codex.failing.add('t1')
      codex.failing.add('t2')
      expect((await codex.ask()).given).toEqual(['t3'])
      codex.failing.delete('t2')
      expect(await codex.ask()).toEqual({ missing: ['t1', 't2'], given: ['t3'], read: ['t1'] })
      expect(await codex.ask()).toEqual({ missing: ['t1'], given: ['t2', 't3'], read: ['t2', 't1'] })
      // A thread that changed since its failed read is a new one to read, whatever still fails.
      codex.failing.add('t2')
      codex.touched.set('t2', Date.parse('2026-03-05T11:00:00.000Z'))
      expect((await codex.ask()).read).toEqual(['t2', 't1'])
      codex.failing.delete('t1')
      codex.touched.set('t1', Date.parse('2026-03-05T11:30:00.000Z'))
      expect(await codex.ask()).toEqual({ missing: ['t2'], given: ['t1', 't3'], read: ['t1', 't2'] })
    })

    // An open Day is computed again every few seconds, and a try may hang to the time limit of Codex.
    it('is left alone for a minute, also when it changed, and one try in vain ends the tries of the others for a minute', async () => {
      const codex = flakyCodex(['t1', 't2'])
      codex.failing.add('t1')
      codex.failing.add('t2')
      await codex.ask()
      codex.touched.set('t1', Date.parse('2026-03-05T11:00:00.000Z'))
      expect(await codex.ask(59_999)).toEqual({ missing: ['t1', 't2'], given: [], read: [] })
      // t1 as a changed thread, then t2 as the one failed before.
      expect((await codex.ask(1)).read).toEqual(['t1', 't2'])
      expect((await codex.ask()).read).toEqual(['t1'])
      expect((await codex.ask(30_000)).read).toEqual([])
      expect((await codex.ask(30_000)).read).toEqual(['t2'])
    })

    it('is tried once by two reads at a time', async () => {
      const codex = flakyCodex(['t1', 't2'])
      codex.failing.add('t1')
      codex.failing.add('t2')
      await codex.ask()
      const [, both] = await Promise.all([codex.ask(), codex.ask(0)])
      expect(both.read).toEqual(['t1'])
    })
  })

  it('a Codex that does not answer is a gap of the whole period, and the transcripts still read', async () => {
    const claude = await home('codex-down')
    const history: HistoryPart = {
      list: async () => {
        throw new Error('app-server did not start')
      },
      read: async () => [],
    }
    const read = await readProjectTranscripts(WEEK, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', codex: history })
    expect(read.facts.some((fact) => fact.session === A)).toBe(true)
    expect(read.gaps).toEqual([{ source: 'codex', start: midnight(3, 2), end: '2026-03-06T12:00:00.000Z', why: expect.stringContaining('did not answer') }])
  })
})

// A verifier's report is cut to its verdict word, read as every verdict is (src/shared/workflow/verdict.mjs,
// worfy-polish 91): the first line that starts with VERIFIED or REJECTED, a lead-in before it dropped.
describe('the verdict a cut-down transcript keeps', () => {
  const resultOf = (answer: string): unknown => {
    const names = new NamesOnly()
    names.record(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_v', name: 'Agent', input: { name: 'verify-05' } }] } }))
    const kept = names.record(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_v', content: answer }] } }))
    return (kept?.message as { content: { content: unknown }[] }).content[0]?.content
  }
  const notificationOf = (answer: string): unknown =>
    new NamesOnly().record(JSON.stringify({ type: 'user', content: `<task-notification><task-id>t1</task-id><status>completed</status><result>${answer}</result></task-notification>` }))?.content

  it('a lead-in, then REJECTED: the word stays; a word inside a sentence or no verdict line: nothing', () => {
    expect(resultOf('This confirms a clear discrepancy.\n\nREJECTED: node --test exits 1')).toBe('REJECTED')
    expect(resultOf('Every claim was VERIFIED by re-running it.')).toBe('')
    expect(resultOf('VERIFIED')).toBe('VERIFIED')
    expect(notificationOf('Checked.\nVERIFIED\nRan: node --test')).toBe('<task-notification><task-id>t1</task-id><status>completed</status><result>VERIFIED</result></task-notification>')
    expect(notificationOf('Nothing was REJECTED.')).toBe('<task-notification><task-id>t1</task-id><status>completed</status></task-notification>')
  })
})

// The responses of the Project's Sessions (Epic worfy-limits-ledger, ticket 05): a list of UsageRecord next to the
// facts, with the id, the model, the usage numbers and the marks `compacted` and `limitsRefused`; no text of a turn,
// no response of another Project, and none with no usage (it stays «Not counted», not zero).
describe('the responses of the Sessions, for the Limits ledger', () => {
  const LEDGER_WEEK: ProjectTranscriptsInput = { ...WEEK, root: LEDGER_ROOT, canvas: [] }

  it('give each response once with its numbers and marks, in time order, and no text of a turn', async () => {
    const claude = await ledgerHome(base, 'ledger')
    const cache = new TranscriptCache()
    const options = { env: { WORFY_CLAUDE_HOME: claude }, cache, platform: 'linux' as const }
    const read = await readProjectTranscripts(LEDGER_WEEK, options)
    expect(read.usage).toEqual([...S1_RESPONSES, ...S5_RESPONSES])
    // Not another Project whose folder only starts like the Project's.
    expect(read.usage.map((record) => record.session)).not.toContain(S4)
    expect(JSON.stringify(read)).not.toContain('SECRET')
    expect(inspect(cache, { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity })).not.toContain('SECRET')
    // The cache holds the list too: a second read opens no file and gives the same.
    const second = counted()
    expect(await readProjectTranscripts(LEDGER_WEEK, { ...options, lines: second.lines })).toEqual(read)
    expect(second.opened).toEqual([])
  })

  it('keep only the responses in the period', async () => {
    const claude = await ledgerHome(base, 'ledger-later')
    // From March 4: S1 answered on March 3, S5 on March 4 at 15:00 UTC — on either side of that midnight in every time zone.
    const later: ProjectTranscriptsInput = { ...LEDGER_WEEK, period: { kind: 'week', start: midnight(3, 4) } }
    const read = await readProjectTranscripts(later, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux' })
    expect(read.usage).toEqual(S5_RESPONSES)
  })

  it('mark the first real response after a summary, not a refusal before it; a 429 is no refusal; a response in two files and one before the period', async () => {
    const claude = join(base, 'ledger-edges')
    const session = 'f0f0f0f0-0000-4000-8000-000000000009'
    const dir = join(claude, 'projects', '-work-acme-shop')
    await mkdir(join(dir, session, 'subagents'), { recursive: true })
    const rec = (timestamp: string, value: Record<string, unknown>) => JSON.stringify({ sessionId: session, cwd: LEDGER_ROOT, timestamp, ...value })
    const answer = (timestamp: string, message: Record<string, unknown>, more: Record<string, unknown> = {}) => rec(timestamp, { type: 'assistant', ...more, message: { role: 'assistant', ...message } })
    const text = (value: string) => [{ type: 'text', text: value }]
    const usage = (counts: Record<string, number>) => ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...counts })
    await writeFile(
      join(dir, `${session}.jsonl`),
      [
        // Written on March 1, before the period: the file is new enough, the record is not.
        answer('2026-03-01T05:00:00.000Z', { id: 'msg_early', model: 'claude-opus-5-5', content: text('SECRET'), usage: usage({ output_tokens: 1 }) }),
        rec('2026-03-03T09:00:00.000Z', { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'SECRET summary' } }),
        answer('2026-03-03T09:00:01.000Z', { id: 'syn-limit', model: '<synthetic>', content: text("You've hit your limit · resets 5pm"), usage: usage({}) }),
        rec('2026-03-03T09:01:00.000Z', { type: 'user', message: { role: 'user', content: 'SECRET go on' } }),
        answer('2026-03-03T09:01:05.000Z', { id: 'msg_after', model: 'claude-opus-5-5', content: text('SECRET'), usage: usage({ input_tokens: 2, cache_creation_input_tokens: 3000 }) }),
        // The API's own 429 says it is not the Limits: no refusal, and a <synthetic> response is no model call.
        answer('2026-03-03T09:02:00.000Z', { id: 'syn-429', model: '<synthetic>', content: text('API Error: Server is temporarily limiting requests (not your usage limit) · Rate limited'), usage: usage({}) }, { isApiErrorMessage: true }),
        // A Subagent's response copied into the Session's file, later and with a smaller count than in its own file.
        answer('2026-03-03T09:10:00.000Z', { id: 'msg_shared', model: 'claude-opus-5-5', content: text('SECRET'), usage: usage({ output_tokens: 5 }) }),
      ].join('\n') + '\n',
    )
    await writeFile(join(dir, session, 'subagents', 'agent-k1.jsonl'), answer('2026-03-03T09:09:00.000Z', { id: 'msg_shared', model: 'claude-opus-5-5', content: text('SECRET'), usage: usage({ output_tokens: 9 }) }) + '\n')
    for (const file of [join(dir, `${session}.jsonl`), join(dir, session, 'subagents', 'agent-k1.jsonl')]) await utimes(file, new Date('2026-03-03T09:10:00.000Z'), new Date('2026-03-03T09:10:00.000Z'))

    const read = await readProjectTranscripts(LEDGER_WEEK, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux' })
    const blank = { session, subagent: null, fast: false, model: 'claude-opus-5-5', input: 0, output: 0, cacheRead: 0, write5m: 0, write1h: 0, compacted: false, limitsRefused: false }
    expect(read.usage).toEqual([
      { ...blank, id: 'syn-limit', ts: Date.parse('2026-03-03T09:00:01.000Z'), model: '<synthetic>', limitsRefused: true },
      { ...blank, id: 'msg_after', ts: Date.parse('2026-03-03T09:01:05.000Z'), input: 2, write5m: 3000, compacted: true },
      { ...blank, id: 'msg_shared', ts: Date.parse('2026-03-03T09:09:00.000Z'), subagent: 'k1', output: 9 },
    ])
    expect(JSON.stringify(read.usage)).not.toContain('SECRET')
    // The response before the period is no usage of it: the search for cache losses gets it apart (worfy-polish ticket 455).
    expect(read.earlier.map((record) => record.id)).toEqual(['msg_early'])
  })

  it('cut a line to the id, the model and the usage numbers of its message, and mark a refusal of the Limits without its text', () => {
    const names = new NamesOnly()
    const usage = { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_creation: { ephemeral_5m_input_tokens: 1, ephemeral_1h_input_tokens: 2 }, speed: 'fast', service_tier: 'SECRET tier' }
    const at = '2026-03-03T09:00:00.000Z'
    const answer = names.record(JSON.stringify({ type: 'assistant', timestamp: at, message: { id: 'msg_1', model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'SECRET' }], usage } }))
    expect(answer?.message).toEqual({
      role: 'assistant',
      content: [{ type: 'text', text: '' }],
      id: 'msg_1',
      model: 'claude-opus-5-5',
      usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_creation: { ephemeral_5m_input_tokens: 1, ephemeral_1h_input_tokens: 2 }, speed: 'fast' },
    })
    const refusal = names.record(JSON.stringify({ type: 'assistant', timestamp: at, message: { id: 'syn', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: "You've hit your limit · resets SECRET" }] } }))
    expect(refusal).toEqual({ type: 'assistant', timestamp: at, limitsRefused: true, message: { role: 'assistant', content: [{ type: 'text', text: '' }], id: 'syn', model: '<synthetic>' } })
    const other = names.record(JSON.stringify({ type: 'assistant', timestamp: at, message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'No response requested.' }] } }))
    expect(other).not.toHaveProperty('limitsRefused')
  })
})
