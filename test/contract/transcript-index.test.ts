// The transcript index of the Limits ledger and Work track (worfy-polish ticket 193), run in this thread: what it answers
// is what the readers give reading every file from its start (src/main/work-track/transcripts.ts, readProjectTranscripts
// with each file streamed whole; src/main/usage/other-projects.ts, readOtherProjectsUsage), on the fixtures of Work track
// and of the Limits ledger, and the ledger's views through it are those without it. Its run in a real worker thread is
// test/contract/transcript-index-worker.test.ts.
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { LedgerService, type LedgerCanvasSession } from '../../src/main/usage/service'
import { inThread } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { fileLines, readProjectTranscripts, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import type { LedgerScope } from '../../src/shared/ipc/ledger'
import { removeTestTree } from '../remove'
import { LEDGER_FIXTURE, LEDGER_ROOT, S1, S5 } from './limits-ledger-fixture'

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
})
