// The transcript index of the Limits ledger and Work track (worfy-polish ticket 193), run in this thread: what it answers
// is what the readers give reading every file from its start (src/main/work-track/transcripts.ts, readProjectTranscripts
// with each file streamed whole; src/main/usage/other-projects.ts, readOtherProjectsUsage), on the fixtures of Work track
// and of the Limits ledger, and the ledger's views through it are those without it. Its run in a real worker thread is
// test/contract/transcript-index-worker.test.ts.
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/project-dir'
import { readNewLines } from '../../src/main/claude-home/tail'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { LedgerService, type LedgerCanvasSession } from '../../src/main/usage/service'
import { inThread } from '../../src/main/usage/transcript-index/client'
import { SWEEP_MS, TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { watchRecursive } from '../../src/main/usage/transcript-index/watch'
import { fileLines, listDir, readProjectTranscripts, statOf, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import type { LedgerScope } from '../../src/shared/ipc/ledger'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { LEDGER_FIXTURE, LEDGER_ROOT, S1, S4, S5 } from './limits-ledger-fixture'

const WORK_FIXTURE = join(__dirname, '..', 'fixtures', 'work-track', 'claude-home')
const ROOT = '/work/acme/shop'
/** A local midnight, as a period starts. */
const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const NOW = '2026-03-06T12:00:00.000Z'
const CANVAS = [
  { id: 'a0a0a0a0-0000-4000-8000-000000000001', title: 'Orchestrator', hidden: false },
  { id: S5, title: 'Side quest', hidden: true },
]
const PERIODS: ProjectTranscriptsInput['period'][] = [
  { kind: 'day', start: midnight(3, 4) },
  { kind: 'week', start: midnight(3, 2) },
  { kind: 'week', start: midnight(2, 2) },
  { kind: 'week', start: midnight(1, 26) },
  { kind: 'month', start: midnight(2, 6) },
]

let base: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-transcript-index-')))
})
afterAll(() => {
  removeTestTree(base)
})

/** A copy of a fixture's home, each file dated by the last record of its transcript (a meta file by its transcript's). */
async function datedHome(fixture: string, name: string): Promise<string> {
  const path = join(base, name)
  await cp(fixture, path, { recursive: true })
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const transcript = file.endsWith('.meta.json') ? file.replace(/\.meta\.json$/u, '.jsonl') : file
    const last = (await readFile(transcript, 'utf8')).trim().split('\n').at(-1) ?? '{}'
    const at = new Date(String((JSON.parse(last) as { timestamp?: string }).timestamp))
    await utimes(file, at, at)
  }
  return path
}

/** The readers over every file from its start: no cache kept, each file's lines streamed whole. */
const fromTheStart = {
  transcripts: (claude: string, input: ProjectTranscriptsInput) => readProjectTranscripts(input, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines }),
  others: (claude: string, root: string, since: string, exclude: string[] = []) =>
    readOtherProjectsUsage({ root, since, exclude }, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache: new TranscriptCache(), lines: fileLines }),
}

const throughIndex = (index: TranscriptIndex, claude: string, input: ProjectTranscriptsInput) =>
  readProjectTranscripts(input, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', claude: (asked, platform) => index.projectTranscripts(asked, platform) })

describe('the transcript index answers as the readers from the start', () => {
  it.each([
    ['Work track', WORK_FIXTURE],
    ['the Limits ledger', LEDGER_FIXTURE],
  ])('on the fixture of %s: the Project\'s transcripts over every period, and the other folders', async (name, fixture) => {
    const claude = await datedHome(fixture, `answers-${name.replace(/\s/gu, '-')}`)
    // One index for every question: what an earlier one kept answers the next.
    const index = new TranscriptIndex({ home: claude })
    let facts = 0
    for (const period of PERIODS) {
      const input: ProjectTranscriptsInput = { root: ROOT, period, now: NOW, canvas: CANVAS }
      const expected = await fromTheStart.transcripts(claude, input)
      facts += expected.facts.length + expected.usage.length
      expect(await throughIndex(index, claude, input), JSON.stringify(period)).toEqual(expected)
    }
    expect(facts).toBeGreaterThan(10)
    for (const [root, since] of [
      [ROOT, '2026-03-02T00:00:00.000Z'],
      [ROOT, '2026-01-01T00:00:00.000Z'],
      ['/work/other/place', '2026-03-01T00:00:00.000Z'],
      ['/work/acme/shop-old', '2026-02-01T00:00:00.000Z'],
    ] as const) {
      const expected = await fromTheStart.others(claude, root, since)
      const answer = await index.otherProjects({ root, since, exclude: [] }, 'linux')
      expect(answer.usage, `${root} ${since}`).toEqual(expected)
      expect(answer.unreadable).toBe(0)
    }
  })
})

describe('the Limits ledger through the transcript index', () => {
  const PROJECT = 'shop-0a1b2c3d'
  const RUN = makeRunId(new Date('2026-03-03T09:00:00.000Z'), 'aaaaaa')
  const RESETS_AT = Date.parse('2026-03-09T00:00:00.000Z') / 1000
  const LEDGER_CANVAS: LedgerCanvasSession[] = [{ id: S5, title: 'Side quest', hidden: false, orchestrator: false }]

  async function put(path: string, text: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  }

  it('gives the views it gives without: a period, a Session, a Ticket, a Run, and the lines before a cache loss', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'ledger-views')
    const data = join(base, 'ledger-views-data')
    const events = [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: { share: 0.1, waves: 1, counted: 1 } },
    ]
    await put(join(data, 'autopilot', `${RUN}.jsonl`), events.map((event) => formatJournalLine({ run: RUN, project: PROJECT, epic: 'shop', ...event } as JournalEvent)).join(''))
    await put(join(data, 'limits.json'), JSON.stringify({ windows: { seven_day: { utilization: 0.4, resetsAt: RESETS_AT, status: 'allowed', receivedAt: Date.parse(NOW), source: 'sdk' } } }))
    // A «file» of another Project that cannot be read: a folder by that name.
    await mkdir(join(claude, 'projects', '-work-other-place', 'ffff0006-0000-4000-8000-000000000006.jsonl'), { recursive: true })
    const service = (index?: TranscriptIndex) =>
      new LedgerService({
        env: { WORFY_CLAUDE_HOME: claude, WORFY_DATA_DIR: data },
        projectRoot: () => LEDGER_ROOT,
        canvas: () => Promise.resolve(LEDGER_CANVAS),
        running: () => false,
        platform: 'linux',
        now: () => Date.parse(NOW),
        transcriptCache: new TranscriptCache(),
        otherCache: new TranscriptCache(),
        ...(index === undefined ? {} : { index: inThread(index) }),
      })
    const without = service()
    const through = service(new TranscriptIndex({ home: claude }))
    const scopes: LedgerScope[] = [
      { kind: 'period', period: { kind: 'week', start: midnight(3, 2) } },
      { kind: 'period', period: { kind: 'month', start: midnight(2, 6) } },
      { kind: 'session', session: S1, period: { kind: 'week', start: midnight(3, 2) } },
      { kind: 'ticket', ticket: 'shop/05', period: { kind: 'week', start: midnight(3, 2) } },
      { kind: 'run', run: RUN },
    ]
    for (const scope of scopes) {
      const expected = await without.read(PROJECT, scope)
      expect(await through.read(PROJECT, scope), JSON.stringify(scope)).toEqual(expected)
    }
    const view = await through.read(PROJECT, scopes[0]!)
    expect(view.ledger.total.weight).toBeGreaterThan(0)
    expect(view.calibration.unreadable).toBe(1)
    expect(await through.cache(PROJECT, S1)).toEqual(await without.cache(PROJECT, S1))
  })

  // worfy-polish ticket 193 (review of #2482): the service asks the index for the view and parses no transcript itself.
  it('names the transcripts of the Project\'s Sessions, none of another folder, and reads no file it has read', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'session-files')
    const read: string[] = []
    const index = new TranscriptIndex({ home: claude, tail: (file, cursor, options) => (read.push(file), readNewLines(file, cursor, options)) })
    await throughIndex(index, claude, { root: LEDGER_ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: NOW, canvas: [] })
    read.length = 0
    const projects = join(claude, 'projects')
    // S5 has a folder of its own, its worktree's; S4 is of another root, whose folder name starts like the Project's.
    expect(await index.sessionFiles(LEDGER_ROOT, [S5, S1, 'thr_codex_1'], 'linux')).toEqual({
      [S1]: join(projects, projectDirName(LEDGER_ROOT), `${S1}.jsonl`),
      [S5]: (await readdir(projects, { recursive: true })).map((name) => join(projects, name)).find((path) => path.endsWith(`${S5}.jsonl`)),
    })
    expect(read).toEqual([])
    expect(await index.sessionFiles(LEDGER_ROOT, [S4], 'linux')).toEqual({})
  })

  it('asks the index for the ledger, a view of a few KB, and reads no transcript in its own caches', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'ledger-asks')
    const data = join(base, 'ledger-asks-data')
    await put(join(data, 'limits.json'), JSON.stringify({ windows: { seven_day: { utilization: 0.4, resetsAt: RESETS_AT, status: 'allowed', receivedAt: Date.parse(NOW), source: 'sdk' } } }))
    const port = inThread(new TranscriptIndex({ home: claude }))
    const views = vi.spyOn(port, 'ledgerView')
    const caches = vi.spyOn(port, 'ledgerCache')
    const files = vi.spyOn(port, 'projectTranscripts')
    const transcriptCache = new TranscriptCache()
    const otherCache = new TranscriptCache()
    const service = new LedgerService({
      env: { WORFY_CLAUDE_HOME: claude, WORFY_DATA_DIR: data },
      projectRoot: () => LEDGER_ROOT,
      canvas: () => Promise.resolve(LEDGER_CANVAS),
      running: () => false,
      platform: 'linux',
      now: () => Date.parse(NOW),
      transcriptCache,
      otherCache,
      index: port,
    })
    const view = await service.read(PROJECT, { kind: 'period', period: { kind: 'week', start: midnight(3, 2) } })
    await service.cache(PROJECT, S1)
    expect(views).toHaveBeenCalledTimes(1)
    expect(caches).toHaveBeenCalledTimes(1)
    // The records stay where the index is: the service asks for no part of the transcripts.
    expect(files).not.toHaveBeenCalled()
    expect([...transcriptCache.entries(), ...otherCache.entries()]).toEqual([])
    expect(view.ledger.total.responses).toBeGreaterThan(0)
    expect(JSON.stringify(view).length).toBeLessThan(64 * 1024)
  })
})

describe('what the transcript index reads again', () => {
  const S1_FILE = (claude: string) => join(claude, 'projects', '-work-acme-shop', `${S1}.jsonl`)
  const WEEK_INPUT: ProjectTranscriptsInput = { root: ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: NOW, canvas: CANVAS }
  const OTHERS = { root: '/work/other/place', since: '2026-03-01T00:00:00.000Z' }
  const WRITTEN = new Date('2026-03-05T18:00:00.000Z')
  const line = (id: string) =>
    `${JSON.stringify({ type: 'assistant', sessionId: S1, cwd: ROOT, timestamp: '2026-03-05T17:59:00.000Z', message: { id, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'SECRET' }], usage: { input_tokens: 3, output_tokens: 4 } } })}\n`

  /** An index whose reads are counted, its watch a stub the test tells of changes, its clock the test's. */
  function counted(claude: string, options: { watch?: boolean } = {}) {
    const reads: { file: string; bytes: number }[] = []
    const stats: string[] = []
    const lists: string[] = []
    let told: ((path: string | null) => void) | null = null
    let failed: ((error: Error) => void) | null = null
    let now = Date.parse(NOW)
    const index = new TranscriptIndex({
      home: claude,
      now: () => now,
      tail: async (file, cursor, given) => {
        const chunk = await readNewLines(file, cursor, given)
        reads.push({ file, bytes: chunk.bytesRead })
        return chunk
      },
      stat: (file) => {
        stats.push(file)
        return statOf(file)
      },
      list: (dir) => {
        lists.push(dir)
        return listDir(dir)
      },
      ...(options.watch === false
        ? {}
        : {
            watch: (_root: string, changed: (path: string | null) => void, broke: (error: Error) => void) => {
              told = changed
              failed = broke
              return { close: () => undefined }
            },
          }),
    })
    const clear = (): void => {
      reads.length = 0
      stats.length = 0
      lists.length = 0
    }
    return {
      index,
      reads,
      stats,
      lists,
      clear,
      tell: (path: string | null) => told?.(path),
      fail: () => failed?.(new Error('EMFILE: too many open files, watch')),
      later: (ms: number) => void (now += ms),
      bytesOf: (file: string) => reads.filter((read) => read.file === file).reduce((all, read) => all + read.bytes, 0),
    }
  }

  it('an appended line marks only its file: the next answer stats and reads only that file, only its new bytes', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'events-append')
    const index = counted(claude)
    await throughIndex(index.index, claude, WEEK_INPUT)
    await index.index.otherProjects(OTHERS, 'linux')
    expect(index.stats.length).toBeGreaterThan(4)
    index.clear()

    const appended = line('msg_appended')
    await appendFile(S1_FILE(claude), appended)
    await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
    index.tell(S1_FILE(claude))
    // The file and its folder (whose names may have changed), nothing else.
    expect(index.index.pending).toBe(2)
    index.later(60_000)
    const read = await throughIndex(index.index, claude, WEEK_INPUT)
    const others = await index.index.otherProjects(OTHERS, 'linux')
    expect(index.stats).toEqual([S1_FILE(claude)])
    expect(index.lists).toEqual([dirname(S1_FILE(claude))])
    // Each parse of the file (Work track's and the other folders' pass) reads the new bytes and the byte before them.
    expect(index.reads.map((each) => each.file)).toEqual([S1_FILE(claude), S1_FILE(claude)])
    expect(index.bytesOf(S1_FILE(claude))).toBe(2 * (Buffer.byteLength(appended) + 1))
    expect(read.usage.map((record) => record.id)).toContain('msg_appended')
    expect(read).toEqual(await fromTheStart.transcripts(claude, WEEK_INPUT))
    expect(others.usage).toEqual(await fromTheStart.others(claude, OTHERS.root, OTHERS.since))
  })

  it('a lost event is caught by the sweep: within SWEEP_MS the answer may be old, after it the change is read', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'events-lost')
    const index = counted(claude)
    const first = await throughIndex(index.index, claude, WEEK_INPUT)
    await appendFile(S1_FILE(claude), line('msg_untold'))
    await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
    // The watch says nothing: nothing is stated again before the sweep is due.
    index.later(SWEEP_MS - 1)
    index.clear()
    expect(await throughIndex(index.index, claude, WEEK_INPUT)).toEqual(first)
    expect(index.stats).toEqual([])
    expect(index.lists).toEqual([])
    index.later(1)
    const swept = await throughIndex(index.index, claude, WEEK_INPUT)
    expect(swept.usage.map((record) => record.id)).toContain('msg_untold')
    expect(swept).toEqual(await fromTheStart.transcripts(claude, WEEK_INPUT))
  })

  it('with no watch, or a watch that failed, every question sweeps; what was read stays kept', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'events-none')
    for (const index of [counted(claude, { watch: false }), counted(claude)]) {
      await throughIndex(index.index, claude, WEEK_INPUT)
      index.fail()
      index.clear()
      await throughIndex(index.index, claude, WEEK_INPUT)
      expect(index.stats.length).toBeGreaterThan(1)
      expect(index.lists.length).toBeGreaterThan(1)
      // An unchanged file is stated, not read.
      expect(index.reads).toEqual([])
    }
  })

  it('an event with no path is a sweep', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'events-no-path')
    const index = counted(claude)
    await throughIndex(index.index, claude, WEEK_INPUT)
    index.tell(null)
    index.clear()
    await throughIndex(index.index, claude, WEEK_INPUT)
    expect(index.stats.length).toBeGreaterThan(1)
  })

  it('the watch of the file system tells of an appended line (recursive fs.watch: FSEvents, ReadDirectoryChangesW, inotify)', async () => {
    const claude = await datedHome(LEDGER_FIXTURE, 'events-real')
    // The real watch, with the paths it reports recorded. The events of S5's transcript are held back from the index:
    // a line appended there is read only by a sweep, so an answer without it shows the appended line of S1 came by the
    // mark of an event, not by a sweep.
    const S5_FILE = join(claude, 'projects', '-work-acme-shop--claude-worktrees-05', `${S5}.jsonl`)
    const reported: (string | null)[] = []
    let starts = 0
    let failures = 0
    const index = new TranscriptIndex({
      home: claude,
      watch: (root, changed, failed) => {
        starts++
        return watchRecursive(
          root,
          (path) => {
            reported.push(path)
            if (path !== S5_FILE) changed(path)
          },
          (error) => {
            failures++
            failed(error)
          },
        )
      },
    })
    try {
      await throughIndex(index, claude, WEEK_INPUT)
      await appendFile(S1_FILE(claude), line('msg_watched'))
      await utimes(S1_FILE(claude), WRITTEN, WRITTEN)
      const expected = await fromTheStart.transcripts(claude, WEEK_INPUT)
      await appendFile(S5_FILE, line('msg_unmarked').replace(S1, S5))
      await utimes(S5_FILE, WRITTEN, WRITTEN)
      // FSEvents delivers the events of the fixture's own copy (datedHome) late, after the watch has started: they
      // mark the other files first, and the event of this file may come in a later batch (worfy-polish ticket 213).
      // So the wait is for the answer that holds the line, not for any mark.
      const read = await vi.waitFor(
        async () => {
          const answer = await throughIndex(index, claude, WEEK_INPUT)
          expect(answer.usage.map((record) => record.id)).toContain('msg_watched')
          return answer
        },
        { timeout: ms(10_000), interval: 20 },
      )
      // Late events of the fixture's copy may be among the paths too: S1's must be one of them.
      expect(reported).toContain(S1_FILE(claude))
      expect(starts).toBe(1)
      expect(failures).toBe(0)
      // An event without a path (a dropped batch, e.g. a ReadDirectoryChangesW overflow) is a sweep by design, and a
      // sweep reads S5 too: only without one does the answer prove that no sweep brought the lines.
      if (!reported.includes(null)) {
        expect(read.usage.map((record) => record.id)).not.toContain('msg_unmarked')
        expect(read).toEqual(expected)
      }
    } finally {
      index.close()
    }
  })
})
