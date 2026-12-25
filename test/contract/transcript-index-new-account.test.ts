// A Claude Code folder that joins the list of the Machine after the transcript index has started (worfy-polish ticket
// 455): an account added in Settings, or the folder of CLAUDE_CONFIG_DIR once the login shell answers. The app asks the
// list before each question (src/main/usage/transcript-index/app-index.ts) and its index goes on with the new one, in
// the worker thread or, where that cannot start, in this one: Work track shows the Sessions of the new folder, the
// ledger counts their responses, and a Run whose Wave went to one of them has its transcript. What the index has read
// is not read again.
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/project-dir'
import { readNewLines } from '../../src/main/claude-home/tail'
import type { LedgerQuestion, LedgerRun } from '../../src/main/usage/ledger-view'
import { RunReads } from '../../src/main/usage/run-reads'
import { SessionChanges, type TranscriptChange } from '../../src/main/usage/transcript-index/changes'
import type { TranscriptIndexPort } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { answersOf, setHomes } from '../../src/main/usage/transcript-index/protocol'
import { SavedIndex } from '../../src/main/usage/transcript-index/store'
import type { ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { bundleIndexWorker } from './index-worker-bundle'

const bundle = vi.hoisted(() => ({ file: '', workers: [] as { terminate(): Promise<number> }[] }))
vi.mock('../../src/main/usage/transcript-index/worker?modulePath', () => ({
  get default() {
    return bundle.file
  },
}))
vi.mock('electron', () => ({ app: { on: () => undefined } }))
vi.mock('node:worker_threads', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:worker_threads')>()
  return {
    ...original,
    Worker: class extends original.Worker {
      constructor(...args: ConstructorParameters<typeof original.Worker>) {
        super(...args)
        bundle.workers.push(this)
      }
    },
  }
})
/** The Claude Code folders of the Machine as the app's list gives them now; an error — the list cannot be read. */
const machine = vi.hoisted(() => ({ homes: [] as string[] | Error }))
vi.mock('../../src/main/storage/vendor-homes', async (original) => ({
  ...(await original<object>()),
  claudeHomes: () => (machine.homes instanceof Error ? Promise.reject(machine.homes) : Promise.resolve([...machine.homes])),
}))

const ROOT = '/work/acme/shop'
const OLD = 'aaaa0001-0000-4000-8000-000000000455'
const NEW = 'bbbb0002-0000-4000-8000-000000000455'
const OTHER = 'cccc0003-0000-4000-8000-000000000455'
const START = '2026-03-04T09:00:00.000Z'
const STOP = '2026-03-04T10:00:00.000Z'
const NOW = '2026-03-04T12:00:00.000Z'
const WEEK: ProjectTranscriptsInput = { root: ROOT, period: { kind: 'week', start: '2026-03-02T00:00:00.000Z' }, now: NOW, canvas: [] }
const OTHERS = { root: ROOT, since: '2026-03-02T00:00:00.000Z' }

let base: string
let first: string
let second: string
let count = 0

const fileOf = (home: string, cwd: string, session: string): string => join(home, 'projects', projectDirName(cwd), `${session}.jsonl`)

/** A Session's transcript in a Claude Code folder: a prompt and its one response. */
function transcript(home: string, cwd: string, session: string): string {
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const records = [
    { type: 'user', cwd, sessionId: session, isSidechain: false, timestamp: '2026-03-04T09:00:01.000Z', message: { role: 'user', content: 'Go' } },
    { type: 'assistant', cwd, sessionId: session, isSidechain: false, timestamp: '2026-03-04T09:10:00.000Z', message: { id: `msg-${session}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'Done.' }], usage } },
  ]
  const file = fileOf(home, cwd, session)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, records.map((record) => `${JSON.stringify(record)}\n`).join(''))
  return file
}

/** The question of a Run's scope whose one Wave went to `session`. */
function runQuestion(session: string, live = false, version = 1): LedgerQuestion {
  const waves = [{ number: 1, startedAt: START, finishedAt: live ? null : STOP, tickets: ['shop/05'], session }]
  const run: LedgerRun = {
    source: { file: `${live ? 'live-' : ''}journal-of-${session}`, version, live, run: { epic: 'shop', root: ROOT, startedAt: START, stoppedAt: live ? null : STOP, waves } },
    facts: {} as LedgerRun['facts'],
    usage: [],
    earlier: [],
    marks: [],
    sessions: [session],
    track: { facts: [], waves: [] },
    start: Date.parse(START),
    end: Date.parse(STOP),
    vendor: null,
    actual: null,
  }
  return { projectId: 'shop', scope: { kind: 'run', run: 'the-run' }, now: Date.parse(NOW), root: ROOT, platform: 'linux', canvas: [], limits: null, assistant: null, runs: [run], over: [], live: [], codex: null, exclude: [], bindings: [] }
}
const liveRun = (session: string) => {
  const { file, run } = runQuestion(session, true).runs[0]!.source!
  return { file, run }
}

beforeAll(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-index-account-')))
  ;({ file: bundle.file } = await bundleIndexWorker(base))
}, ms(30_000))
beforeEach(() => {
  const folder = join(base, `case-${++count}`)
  first = join(folder, 'claude')
  second = join(folder, 'claude-work')
  transcript(first, ROOT, OLD)
  transcript(second, ROOT, NEW)
  transcript(second, '/work/other', OTHER)
  machine.homes = [first]
  vi.stubEnv('WORFY_DATA_DIR', join(folder, 'data'))
  vi.resetModules()
})
afterEach(async () => {
  for (const worker of bundle.workers.splice(0)) await worker.terminate()
  vi.restoreAllMocks()
})
afterAll(() => {
  vi.unstubAllEnvs()
  removeTestTree(base)
})

/** The Sessions of Work track, and what the ledger's readers see of the other Projects and of a Run in the new folder. */
async function seen(index: TranscriptIndexPort) {
  const [track, others, run] = [await index.workTrackTranscripts(WEEK, 'linux'), await index.otherProjects(OTHERS, 'linux'), await index.ledgerSessions(runQuestion(NEW))]
  return { sessions: track.sessions.map((each) => each.info.id).sort(), others: others.usage.map((record) => record.session), run }
}
const BEFORE = { sessions: [OLD], others: [], run: [] }
const after = () => ({ sessions: [OLD, NEW], others: [OTHER], run: [{ session: NEW, transcript: fileOf(second, ROOT, NEW) }] })

describe("the app's transcript index and an account added while it runs", () => {
  it('the worker that runs answers from the new folder at the next question', async () => {
    const { appTranscriptIndex } = await import('../../src/main/usage/transcript-index/app-index')
    const index = appTranscriptIndex()
    expect(await seen(index)).toEqual(BEFORE)
    const grew = await index.runGrew(liveRun(NEW), 'linux')
    machine.homes = [first, second]
    expect(await seen(index)).toEqual(after())
    // An open live Run whose Wave went to the new account: its transcript is no longer missing.
    expect(await index.runGrew(liveRun(NEW), 'linux')).not.toBe(grew)
    expect(bundle.workers).toHaveLength(1)
  }, ms(60_000))

  it('a worker started after it has the new folder, and a list that cannot be read keeps the last one', async () => {
    const { appTranscriptIndex } = await import('../../src/main/usage/transcript-index/app-index')
    const index = appTranscriptIndex()
    // With no list at all a question fails, and the next one asks again.
    machine.homes = new Error('no list yet')
    await expect(index.otherProjects(OTHERS, 'linux')).rejects.toThrow('no list yet')
    machine.homes = [first]
    expect(await seen(index)).toEqual(BEFORE)
    machine.homes = [first, second]
    expect((await index.otherProjects(OTHERS, 'linux')).usage).toHaveLength(1)
    await bundle.workers[0]!.terminate()
    machine.homes = new Error('the list is being written')
    expect(await seen(index)).toEqual(after())
    expect(bundle.workers).toHaveLength(2)
  }, ms(60_000))

  it('the index of the main process, where no worker starts, does the same', async () => {
    const own = bundle.file
    bundle.file = join(base, 'no-such-worker.cjs')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { appTranscriptIndex } = await import('../../src/main/usage/transcript-index/app-index')
      const index = appTranscriptIndex()
      expect(await seen(index)).toEqual(BEFORE)
      expect(warn).toHaveBeenCalledOnce()
      machine.homes = [first, second]
      expect(await seen(index)).toEqual(after())
    } finally {
      bundle.file = own
    }
  })
})

describe('the index takes another list of folders', () => {
  /** An index over the first folder that names the files it opens, and its watches by the folder they are of. */
  function watched() {
    const opened: string[] = []
    const told: TranscriptChange[] = []
    const tell = new Map<string, (path: string | null) => void>()
    const index = new TranscriptIndex({
      homes: [first],
      tail: (file, cursor, options) => (opened.push(file), readNewLines(file, cursor, options)),
      watch: new SessionChanges((change) => told.push(change)).over((root, changed) => {
        tell.set(root, changed)
        return { close: () => tell.delete(root) }
      }),
    })
    return { index, opened, told, tell, take: () => opened.splice(0) }
  }

  it('reads the files of the new folder only, watches it, and tells of its Sessions', async () => {
    const { index, told, tell, take } = watched()
    await index.projectTranscripts(WEEK, 'linux')
    await index.otherProjects(OTHERS, 'linux')
    expect(take()).toContain(fileOf(first, ROOT, OLD))
    setHomes(index, [first, second])
    expect((await index.projectTranscripts(WEEK, 'linux')).sessions).toHaveLength(2)
    expect((await index.otherProjects(OTHERS, 'linux')).usage).toHaveLength(1)
    const read = take()
    expect(read).not.toContain(fileOf(first, ROOT, OLD))
    expect(read).toEqual(expect.arrayContaining([fileOf(second, ROOT, NEW), fileOf(second, '/work/other', OTHER)]))
    expect([...tell.keys()]).toEqual([join(first, 'projects'), join(second, 'projects')])
    tell.get(join(second, 'projects'))!(fileOf(second, ROOT, NEW))
    await vi.waitFor(() => expect(told.flatMap(({ sessions }) => sessions)).toEqual([NEW]), { timeout: ms(5_000) })
    index.close()
  })

  it('a folder that left the list is not read and not watched; once back, nothing of it is read again', async () => {
    const { index, tell, take } = watched()
    setHomes(index, [first, second])
    await index.projectTranscripts(WEEK, 'linux')
    take()
    setHomes(index, [first])
    expect([...tell.keys()]).toEqual([join(first, 'projects')])
    expect((await index.projectTranscripts(WEEK, 'linux')).sessions.map((each) => each.info.id)).toEqual([OLD])
    setHomes(index, [first, second])
    expect((await index.projectTranscripts(WEEK, 'linux')).sessions).toHaveLength(2)
    expect(take()).toEqual([])
    index.close()
  })

  it('one folder in the place of another is another list; the same folders are the same one', async () => {
    const { index } = watched()
    const before = index.homes
    setHomes(index, [first])
    expect(index.homes).toBe(before)
    setHomes(index, [second])
    expect((await index.projectTranscripts(WEEK, 'linux')).sessions.map((each) => each.info.id)).toEqual([NEW])
    index.close()
  })

  it('a finished Run is read again when a Wave of it had no transcript, and not when the new folder has nothing of it', async () => {
    const index = new SavedIndex({ homes: [first], folder: join(first, '..', 'usage-index') })
    const answers = answersOf(index)
    const whole = async (session: string) => (await answers.ledgerSessions(runQuestion(session))).map((each) => each.session)
    expect(await whole(OLD)).toEqual([OLD])
    expect(await whole(NEW)).toEqual([])
    // The kept answer of the first Run stands though its file is gone: it is not read again for a new folder.
    removeTestTree(join(first, 'projects'))
    setHomes(index, [first, second])
    expect(await whole(OLD)).toEqual([OLD])
    expect(await whole(NEW)).toEqual([NEW])
    index.close()
  })

  it('a finished Run is read again when the new folder has a newer copy of its Session (ADR-0124, point 3)', async () => {
    let homes = [first]
    const reads = new RunReads({ env: {}, homes: () => homes })
    // The Session the Wave names, and one found by the prompt of a Wave that names none.
    const named = runQuestion(OLD).runs[0]!.source!
    const byPrompt = { ...named, file: 'journal-of-a-prompt', run: { ...named.run, waves: named.run.waves.map((wave) => ({ ...wave, session: undefined, text: 'Go' })) } }
    const responses = async () => [(await reads.read(named, 'linux')).usage.length, (await reads.read(byPrompt, 'linux')).usage.length]
    expect(await responses()).toEqual([1, 1])
    // The folder was copied, and the Session went on in the copy within the Run.
    const copy = transcript(second, ROOT, OLD)
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const more = { type: 'assistant', cwd: ROOT, sessionId: OLD, isSidechain: false, timestamp: '2026-03-04T09:20:00.000Z', message: { id: 'msg-more', model: 'claude-opus-5-5', role: 'assistant', content: [], usage } }
    appendFileSync(copy, `${JSON.stringify(more)}\n`)
    utimesSync(copy, new Date('2040-01-01T00:00:00.000Z'), new Date('2040-01-01T00:00:00.000Z'))
    homes = [first, second]
    expect(await responses()).toEqual([2, 2])
  })

  it('a finished Run whose Wave names no Session is read again for one the new folder has', async () => {
    let homes = [join(first, '..', 'claude-empty')]
    const reads = new RunReads({ env: {}, homes: () => homes })
    const { run, ...source } = runQuestion(NEW).runs[0]!.source!
    const byPrompt = { ...source, run: { ...run, waves: run.waves.map((wave) => ({ ...wave, session: undefined, text: 'Go' })) } }
    expect((await reads.read(byPrompt, 'linux')).lost).not.toEqual([])
    homes = [...homes, second]
    expect(await reads.read(byPrompt, 'linux')).toMatchObject({ lost: [], usage: [{ session: NEW }] })
  })

  it('the files of a Subagent in the new folder are known by its events, as those of the first', async () => {
    const { index, tell } = watched()
    const answers = answersOf(index)
    const file = fileOf(second, ROOT, NEW)
    await answers.bindingSignals(file, null)
    setHomes(index, [first, second])
    const { version } = await answers.bindingSignals(file, null)
    const agent = join(dirname(file), NEW, 'subagents', 'agent-a1.jsonl')
    mkdirSync(dirname(agent), { recursive: true })
    writeFileSync(agent, `${JSON.stringify({ type: 'user', isSidechain: true, agentId: 'a1', timestamp: START, message: { role: 'user', content: 'Go' } })}\n`)
    // No event yet: the index answers from what it keeps, and lists nothing anew.
    expect(await answers.bindingSignals(file, version)).toEqual({ version, answer: null })
    tell.get(join(second, 'projects'))!(agent)
    tell.get(join(second, 'projects'))!(dirname(agent))
    expect((await answers.bindingSignals(file, version)).answer?.subagents.map((each) => each.agentId)).toEqual(['a1'])
    index.close()
  })
})
