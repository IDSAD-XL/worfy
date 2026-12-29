// The person's queue that Start now puts aside for the time of an Autopilot Run (Orchestrators.takeNow) over a quit of
// worfy (worfy-polish ticket 302): the app's own wiring of the Orchestrators, the record of live Sessions and the
// continuation after a restart (src/main/agent/app-orchestrators.ts), on the fake agent, over a data folder and a Claude
// home of the test. Each start() is one run of the app over the same folders. The Run itself stands in as what it does to
// the Orchestrator: takeNow, its prompt, halt and giveBackNow.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as AppRegistry from '../../src/main/agent/app-registry'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import type { LiveSessions, LiveSessionsFs } from '../../src/main/agent/live-sessions'
import { Session, SessionRegistry, STATIC_CLAUDE_PARTS } from '../../src/main/agent/session'
import { projectDirName } from '../../src/main/claude-home/registry'
import { quitSteps } from '../../src/main/quit-grace'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import type { Attachment } from '../../src/shared/agent/attachments'
import { LIVE_SESSIONS_FILE, type LiveSession } from '../../src/shared/agent/live-sessions'
import { makeRunId } from '../../src/shared/autopilot/journal'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { parseLiveSessions } from '../live-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: { showMessageBox: () => Promise.reject(new Error('no dialog in this test')) },
  powerSaveBlocker: { start: () => 0, stop: () => undefined, isStarted: () => false },
}))

/** The registry of the run of the app now, and its watcher of live Sessions. */
const stand = vi.hoisted(() => ({ registry: null as unknown, live: null as unknown, liveSessionsOf: null as unknown }))
vi.mock('../../src/main/agent/app-registry', async (original) => {
  const real = await original<typeof AppRegistry>()
  stand.liveSessionsOf = real.liveSessionsOf
  return { ...real, sharedRegistry: () => stand.registry, tellLiveSessions: (tell: (live: LiveSessions) => void) => tell(stand.live as LiveSessions) }
})

const UNTIL = { timeout: ms(5000), interval: 20 }
const PROJECT = 'demo-00000302'
const CLAUDE_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa302'
const RUN = makeRunId(new Date('2026-12-22T00:00:00Z'), 'abc302')

let scratch: string
let data: string
let home: string
let runs: { registry: SessionRegistry; live: LiveSessions }[]
/** The texts of every queue in each version of the file any run of the app wrote. */
let versions: string[][]
/** The Project was taken off the list: the app then refuses its data folder (app-registry.ts, projectStore().get). */
let removed: boolean

beforeEach(async () => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-set-aside-')))
  const repo = join(scratch, 'repo')
  data = join(scratch, 'data')
  home = join(scratch, 'claude-home')
  runs = []
  versions = []
  removed = false
  mkdirSync(repo)
  mkdirSync(join(data, PROJECT), { recursive: true })
  writeFileSync(join(data, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'repo', path: repo }], activeId: PROJECT }))
  writeFileSync(join(data, PROJECT, 'settings.json'), JSON.stringify({ actionTemplates: DEFAULT_ACTION_TEMPLATES }))
  const dir = join(home, 'projects', projectDirName(repo))
  mkdirSync(dir, { recursive: true })
  const lines = [
    { type: 'user', cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, message: { role: 'user', content: 'hello' } },
    { type: 'assistant', cwd: repo, sessionId: CLAUDE_SESSION, isSidechain: false, message: { model: 'claude-sonnet-5', role: 'assistant', content: [{ type: 'text', text: 'Hello.' }] } },
  ]
  writeFileSync(join(dir, `${CLAUDE_SESSION}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
  // Turns that go on until they are interrupted.
  const scripts = join(scratch, 'agent-scripts')
  mkdirSync(scripts)
  writeFileSync(join(scripts, 'turns.jsonl'), readFileSync(join(import.meta.dirname, '..', 'fixtures', 'agent-scripts', 'interrupt.jsonl'), 'utf8').repeat(4))
  vi.stubEnv('WORFY_DATA_DIR', data)
  vi.stubEnv('WORFY_CLAUDE_HOME', home)
  vi.stubEnv('WORFY_HARNESS_HOME', join(scratch, 'harness-home'))
  vi.stubEnv('WORFY_AGENT', 'fake')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(Session.prototype, 'pids').mockImplementation(() => [process.pid])
  // The Node keeps the session of the transcript above.
  vi.resetModules()
  const { layoutStore } = await import('../../src/main/layout/store')
  layoutStore().apply(PROJECT, { op: 'create', node: { kind: 'orchestrator', x: 40, y: 40, w: 360, h: 200, locked: true, data: { sessionId: CLAUDE_SESSION, costUsd: 1 } } })
  layoutStore().flushAll()
})

afterEach(async () => {
  for (const { registry, live } of runs) {
    live.stop()
    await live.settled()
    registry.closeAll()
  }
  const { layoutStore } = await import('../../src/main/layout/store')
  layoutStore().flushAll()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const records = (): LiveSession[] => parseLiveSessions(readFileSync(join(data, PROJECT, LIVE_SESSIONS_FILE), 'utf8'), (line) => expect.fail(line))

/** One run of the app: its Orchestrator open; `owned`: a Run goes on with it (its Journal says so) before the continuation of this start. */
async function start({ owned = false }: { owned?: boolean } = {}) {
  vi.resetModules()
  const fake = fakeQueryFactory({ scriptsDir: join(scratch, 'agent-scripts'), script: 'turns', registryHome: home })
  const claude = claudeSessions(fake, { model: () => null, effort: () => null })
  const registry = new SessionRegistry({ sessionsOf: () => claude, partsOf: () => STATIC_CLAUDE_PARTS })
  stand.registry = registry
  const { continueAfterRestart, sharedOrchestrators } = await import('../../src/main/agent/app-orchestrators')
  const { layoutStore } = await import('../../src/main/layout/store')
  const { continueCutOffRuns } = await import('../../src/main/ipc/autopilot')
  // Whether the Harness's hooks run in Claude Code is not this test's: the Run's own check of them is left out.
  const { vendorDriver } = await import('../../src/main/vendors/registry')
  Object.assign(vendorDriver('claude'), { harnessHooks: undefined })
  const live = (stand.liveSessionsOf as typeof AppRegistry.liveSessionsOf)(registry, (projectId) => {
    if (removed) throw new Error(`unknown project: ${projectId}`)
    return join(data, projectId)
  })
  const { fs } = live as unknown as { fs: LiveSessionsFs }
  const write = fs.writeFile
  ;(live as unknown as { fs: LiveSessionsFs }).fs = {
    ...fs,
    writeFile: (file, text) => {
      versions.push(parseLiveSessions(text, (line) => expect.fail(line)).flatMap((record) => record.queue.items.map((item) => item.text)))
      return write(file, text)
    },
  }
  stand.live = live
  runs.push({ registry, live })
  const prompts: string[] = []
  const notices: string[] = []
  registry.observe((_sessionId, event) => {
    if (event.type === 'prompt') prompts.push(event.text)
    if (event.type === 'notice') notices.push(event.text)
  })
  const orchestrators = sharedOrchestrators()
  const session = (): Session => orchestrators.liveSession(PROJECT)!
  const state = (wanted: string) => vi.waitFor(() => expect(session().state).toBe(wanted), UNTIL)
  await orchestrators.open(PROJECT)
  await state('idle')
  if (owned) {
    await orchestrators.setUnattended(PROJECT, true)
    live.autopilot({ projectId: PROJECT, status: 'running', run: RUN })
  }
  await continueCutOffRuns()
  await continueAfterRestart()
  return {
    live,
    orchestrators,
    prompts,
    notices,
    session,
    state,
    queue: () => ({ items: session().queued().items.map((item) => item.text), paused: session().queued().paused }),
    /** The person's turn, and `texts` queued behind it. */
    async turnWithQueue(...texts: string[]) {
      session().send('count')
      await state('busy')
      for (const text of texts) expect(session().send(text)).toBe('queued')
    },
    /** Start now: the Run takes the Orchestrator at once. */
    async startNow() {
      await orchestrators.takeNow(PROJECT, undefined, ms(5000))
      live.autopilot({ projectId: PROJECT, status: 'running', run: RUN })
      expect(session().unattended).toBe(true)
      expect(session().queued().items).toEqual([])
    },
    /** The Run's prompt of a Wave: its turn goes on until it is interrupted. */
    async wave() {
      session().send('run Wave 1', [], { own: true, run: RUN })
      await state('busy')
    },
    /** The Run is stopped, and gives the Orchestrator back. */
    async endRun() {
      await session().halt(ms(5000))
      live.autopilot({ projectId: PROJECT, status: 'stopped', run: RUN })
      await orchestrators.giveBackNow(PROJECT)
      expect(session().unattended).toBe(false)
      await state('idle')
    },
    /** worfy quits, in the order of quit-grace.ts. */
    async quit() {
      const steps = quitSteps(() => ({ registry, live, haltTurnMs: 0 }))
      steps.depart()
      await steps.halt()
      registry.closeAll()
      layoutStore().flushAll()
    },
    async written(): Promise<LiveSession[]> {
      await live.settled()
      return records()
    },
  }
}

type Started = Awaited<ReturnType<typeof start>>
const HELD = (...items: string[]) => ({ items, paused: true })

/** From the first version of the file that has `text` on, each has it exactly once: a crash at any moment neither loses nor doubles it. */
function alwaysOnce(text: string): void {
  const counts = versions.map((texts) => texts.filter((each) => each === text).length)
  expect(counts).toContain(1)
  expect(counts.slice(counts.indexOf(1)).filter((count) => count !== 1)).toEqual([])
}

describe('the queue Start now puts aside, over a quit of worfy (worfy-polish ticket 302)', () => {
  for (const [moment, wave] of [
    ["before the Run's first prompt", false],
    ["in the Run's turn", true],
  ] as const) {
    it(`quit ${moment}: after the Run, which goes on at the next start, the queue is back once, held, in its order; after a second quit in the same Run too`, async () => {
      const first = await start()
      await first.turnWithQueue('then the docs', 'then the tests')
      await first.startNow()
      if (wave) await first.wave()
      await first.quit()
      expect(records().filter((record) => record.queue.items.length > 0)).toMatchObject([{ kind: 'orchestrator', state: 'idle', runId: null, paused: true, queue: { items: [{ text: 'then the docs' }, { text: 'then the tests' }], held: true } }])

      const second = await start({ owned: true })
      if (wave) await second.wave()
      expect(second.queue()).toEqual({ items: [], paused: false })
      await second.quit()

      const third = await start({ owned: true })
      expect(third.queue()).toEqual({ items: [], paused: false })
      await third.endRun()
      await vi.waitFor(() => expect(third.queue()).toEqual(HELD('then the docs', 'then the tests')), UNTIL)
      expect(third.prompts).toEqual([])
      expect(await third.written()).toMatchObject([{ state: 'idle', queue: { items: [{ text: 'then the docs' }, { text: 'then the tests' }], held: true } }])
      await third.quit()

      const last = await start()
      expect(last.queue()).toEqual(HELD('then the docs', 'then the tests'))
      expect(last.prompts).toEqual([])
      expect(await last.written()).toHaveLength(1)
      alwaysOnce('then the docs')
      alwaysOnce('then the tests')
    })
  }

  it('quit in the Run, which does not go on: the queue is back at the next start', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.quit()
    const second = await start()
    expect(second.queue()).toEqual(HELD('then the docs'))
    expect(second.prompts).toEqual([])
  })

  it("quit after the Run's end, before its Session is given back (its turn still runs): the queue is back once, held", async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.wave()
    await first.orchestrators.setUnattended(PROJECT, false, undefined, { waitForWork: true })
    first.live.autopilot({ projectId: PROJECT, status: 'stopped', run: RUN })
    expect(first.session().unattended).toBe(true)
    await first.quit()
    const second = await start()
    expect(second.queue()).toEqual(HELD('then the docs'))
    expect(second.prompts).not.toContain('then the docs')
  })

  it('the queue put aside and one typed during the Run come back as they were written', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs', 'then the tests')
    await first.startNow()
    await first.wave()
    first.session().send('how is it going?')
    first.session().send('Continue from where you stopped', [], { own: true, run: RUN })
    await first.quit()
    const second = await start({ owned: true })
    await second.endRun()
    await vi.waitFor(() => expect(second.queue()).toEqual(HELD('then the docs', 'then the tests', 'how is it going?')), UNTIL)
  })

  it('given back as it runs, its turn still going on: the queue is back once, held, and in the file with its Session', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.wave()
    first.live.autopilot({ projectId: PROJECT, status: 'stopped', run: RUN })
    await first.orchestrators.setUnattended(PROJECT, false)
    expect(first.session()).toMatchObject({ unattended: false, state: 'busy' })
    expect(first.queue()).toEqual(HELD('then the docs'))
    expect(await first.written()).toMatchObject([{ state: 'busy', queue: { items: [{ text: 'then the docs' }], held: true } }])
    alwaysOnce('then the docs')
  })

  it("the Run's Session closes by itself, or cannot be started again for the person: the queue goes to the next Session of the Orchestrator, held", async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    first.session().close()
    await vi.waitFor(() => expect(first.orchestrators.liveSession(PROJECT)).toBeNull(), UNTIL)
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }] } }])
    await first.orchestrators.open(PROJECT)
    await first.state('idle')
    expect(first.queue()).toEqual(HELD('then the docs'))

    await first.startNow()
    vi.spyOn(stand.registry as SessionRegistry, 'start').mockImplementationOnce(() => {
      throw new Error('already live in another Session')
    })
    await first.orchestrators.giveBackNow(PROJECT)
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }] } }])
    await first.orchestrators.open(PROJECT)
    await first.state('idle')
    expect(first.queue()).toEqual(HELD('then the docs'))
    expect(await first.written()).toHaveLength(1)
    alwaysOnce('then the docs')
  })

  it('Start now again while the Orchestrator is still unattended: what the person typed in it stands behind what was put aside', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.wave()
    first.session().send('how is it going?')
    await first.startNow()
    expect(await first.written()).toMatchObject([{ state: 'idle', queue: { items: [{ text: 'then the docs' }, { text: 'how is it going?' }], held: true } }])
    await first.endRun()
    expect(first.queue()).toEqual(HELD('then the docs', 'how is it going?'))
    alwaysOnce('then the docs')
    alwaysOnce('how is it going?')
  })

  it('both queues without a quit: in the same order, once', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.wave()
    first.session().send('how is it going?')
    await first.endRun()
    expect(first.queue()).toEqual(HELD('then the docs', 'how is it going?'))
    expect(await first.written()).toHaveLength(1)
    alwaysOnce('then the docs')
    alwaysOnce('how is it going?')
  })

  for (const [name, closed] of [
    ['with its Session', false],
    ["after the Run's Session closed", true],
  ] as const) {
    it(`a Project taken off the list in the Run, ${name}, and added again: its queue does not come back, and its record goes`, async () => {
      const first = await start()
      await first.turnWithQueue('then the docs')
      await first.startNow()
      if (closed) {
        first.session().close()
        await vi.waitFor(() => expect(first.orchestrators.liveSession(PROJECT)).toBeNull(), UNTIL)
      }
      expect(await first.written()).toHaveLength(1)
      removed = true
      first.orchestrators.retain(new Set())
      // Its data folder is refused by then, so the file stays as it was.
      expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }] } }])

      removed = false
      await first.orchestrators.open(PROJECT)
      await first.state('idle')
      expect(first.queue()).toEqual({ items: [], paused: false })
      expect(await first.written()).toEqual([])
    })
  }

  it('a Project taken off the list in the Run, worfy quits, and it is in the list again at a later start: the file that stayed brings the queue back, held', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    expect(await first.written()).toHaveLength(1)
    removed = true
    first.orchestrators.retain(new Set())
    await first.quit()
    removed = false
    const second = await start()
    expect(second.queue()).toEqual(HELD('then the docs'))
    expect(second.prompts).toEqual([])
  })

  for (const [name, inPlace] of [
    ['as it runs', true],
    ['by a new start', false],
  ] as const) {
    it(`the Session given back ${name} refuses the queue: it stays kept and in the file, and the next Session gets it once`, async () => {
      const first = await start()
      await first.turnWithQueue('then the docs')
      await first.startNow()
      if (inPlace) await first.wave()
      const refused = vi.spyOn(Session.prototype, 'adoptQueue').mockImplementationOnce(() => {
        throw new Error('the Session is closed')
      })
      if (inPlace) await first.orchestrators.setUnattended(PROJECT, false)
      else await first.orchestrators.giveBackNow(PROJECT)
      expect(refused).toHaveBeenCalledTimes(1)
      expect(first.session().unattended).toBe(false)
      expect(first.queue()).toEqual({ items: [], paused: false })
      expect((await first.written()).flatMap((record) => record.queue.items)).toMatchObject([{ text: 'then the docs' }])

      for (const items of [['then the docs'], []]) {
        first.session().close()
        await vi.waitFor(() => expect(first.orchestrators.liveSession(PROJECT)).toBeNull(), UNTIL)
        await first.orchestrators.open(PROJECT)
        await first.state('idle')
        expect(first.queue()).toEqual({ items, paused: items.length > 0 })
      }
    })
  }

  // Its list says "Held after Interrupt" again, and not only "Held" (worfy-polish ticket 481).
  for (const [name, end] of [
    ['by a new start', (h: Started) => h.endRun()],
    ['as it runs', async (h: Started) => (await h.wave(), void (await h.orchestrators.setUnattended(PROJECT, false)))],
    ['by the next Session, after its own closed', async (h: Started) => {
      h.session().close()
      await vi.waitFor(() => expect(h.orchestrators.liveSession(PROJECT)).toBeNull(), UNTIL)
      await h.orchestrators.open(PROJECT)
      await h.state('idle')
    }],
    ['after a quit in the Run', async (h: Started) => {
      await h.quit()
      const second = await start({ owned: true })
      await second.endRun()
      await vi.waitFor(() => expect(second.queue()).toEqual(HELD('then the docs')), UNTIL)
      return second
    }],
  ] as const) {
    for (const interrupted of [true, false]) {
      it(`${interrupted ? 'a person interrupted the turn before Start now' : 'nobody interrupted'}, and the queue is given back ${name}: it ${interrupted ? 'still says so' : 'is only held'}`, async () => {
        const first = await start()
        await first.turnWithQueue('then the docs')
        if (interrupted) {
          await first.session().interrupt()
          await first.state('idle')
        }
        await first.startNow()
        const after = (await end(first)) ?? first
        expect(after.queue()).toEqual(HELD('then the docs'))
        expect(after.session().queued().interrupted).toBe(interrupted ? true : undefined)
      })
    }
  }

  it('a person interrupts the turn of the Run with a message of theirs queued: given back behind the queue put aside, the Interrupt is kept (worfy-polish ticket 481)', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.wave()
    first.session().send('how is it going?')
    await first.session().interrupt()
    await first.state('idle')
    await first.orchestrators.giveBackNow(PROJECT)
    await first.state('idle')
    expect(first.session().queued()).toMatchObject({ items: [{ text: 'then the docs' }, { text: 'how is it going?' }], paused: true, interrupted: true })
  })

  it('Start now a second time puts a queue nobody interrupted behind one after an Interrupt: the Interrupt is kept (worfy-polish ticket 481)', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.session().interrupt()
    await first.state('idle')
    await first.startNow()
    await first.wave()
    first.session().send('how is it going?')
    await first.startNow()
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }, { text: 'how is it going?' }], held: true, interrupted: true } }])
    await first.endRun()
    expect(first.session().queued()).toMatchObject({ items: [{ text: 'then the docs' }, { text: 'how is it going?' }], paused: true, interrupted: true })
  })

  it('Start now a second time, over the queue the first one put aside and gave back: one record, in order', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await first.startNow()
    await first.endRun()
    first.session().send('and one more')
    await first.state('busy')
    first.session().send('then the tests')
    await first.startNow()
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }, { text: 'then the tests' }], held: true } }])
  })

  it('without a quit: back once, held, after the Run; what the Run ended with leaves no second copy for the next start', async () => {
    const adopted = vi.spyOn(Session.prototype, 'adoptQueue')
    const first = await start()
    const notes: Attachment = { kind: 'file', name: 'notes.md', path: join(scratch, 'notes.md'), size: 3, copied: false }
    await first.turnWithQueue('then the docs')
    first.session().send('use the key [SECRET_1]', [notes], { reveal: ['[SECRET_1]'], override: { level: 'strict' } as never })
    await first.startNow()
    await first.wave()
    await first.endRun()
    expect(first.session().queued()).toMatchObject({ items: [{ text: 'then the docs' }, { text: expect.stringMatching(/^use the key \[SECRET_1\]/u) }], paused: true })
    // The message itself, not its record: its attachment, its Masking choice and its Send as is.
    expect(adopted.mock.calls.at(-1)?.[0].items[1]).toMatchObject({ text: 'use the key [SECRET_1]', attachments: [notes], masking: { reveal: ['[SECRET_1]'], override: { level: 'strict' } } })
    expect(await first.written()).toHaveLength(1)
    await first.quit()
    const second = await start()
    expect(second.session().queued().items).toHaveLength(2)

    for (const item of second.session().queued().items) second.session().removeQueued(item.id)
    expect(await second.written()).toEqual([])
    await second.quit()
    const third = await start()
    expect(third.queue()).toEqual({ items: [], paused: false })
  })

  it("over a quit a message keeps its files, tells of its lost images, and its Send as is stays a placeholder; worfy's own message does not come back", async () => {
    const first = await start()
    const file: Attachment = { kind: 'file', name: 'notes.md', path: join(scratch, 'notes.md'), size: 3, copied: false }
    const image: Attachment = { kind: 'image', name: 'shot.png', mediaType: 'image/png', data: 'AAAA' } as Attachment
    await first.turnWithQueue()
    first.session().send('use the key [SECRET_1]', [file, image], { reveal: ['[SECRET_1]'] })
    first.session().send('worfy updated to 0.6.0; continue demo', [], { own: true })
    await first.startNow()
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'use the key [SECRET_1]', files: [file.path], images: ['shot.png'] }] } }])
    await first.quit()
    const second = await start()
    expect(second.session().queued().items).toHaveLength(1)
    expect(second.session().queued().items[0]?.text).toContain('use the key [SECRET_1]')
    expect(second.session().queued().items[0]?.text).toContain(file.path)
    expect(second.notices).toContain('worfy: 1 image of the queue did not survive the restart')
  })
})

describe('what waits in the queue over «New Orchestrator Session» and a quit of worfy (worfy-polish ticket 568)', () => {
  /** The bindings of the Project as its store has them. */
  const bound = async () => {
    const { bindingStore } = await import('../../src/main/layout/bindings')
    return bindingStore().get(PROJECT).bindings.map(({ sessionId, target, source }) => ({ sessionId, target, source }))
  }
  /** A person holds the queue: the turn is interrupted, and the queue stays. */
  const interrupted = async (run: Started) => {
    await run.session().interrupt()
    await run.state('idle')
  }

  it('it goes to the new Session, held, and once more after a quit: once, in its order', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs', 'then the tests')
    await interrupted(first)
    await first.orchestrators.newConversation(PROJECT)
    await first.state('idle')
    expect(first.queue()).toEqual(HELD('then the docs', 'then the tests'))
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }, { text: 'then the tests' }], held: true } }])
    await first.quit()

    const second = await start()
    expect(second.queue()).toEqual(HELD('then the docs', 'then the tests'))
    expect([...first.prompts, ...second.prompts]).toEqual(['count'])
    alwaysOnce('then the docs')
    alwaysOnce('then the tests')
  })

  it('the new Session does not start and worfy quits: the queue is back at the next start', async () => {
    const first = await start()
    await first.turnWithQueue('then the docs')
    await interrupted(first)
    vi.spyOn(stand.registry as SessionRegistry, 'start').mockImplementationOnce(() => {
      throw new Error('no agent here')
    })
    await first.orchestrators.newConversation(PROJECT)
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'then the docs' }], held: true } }])
    await first.quit()
    const second = await start()
    expect(second.queue()).toEqual(HELD('then the docs'))
    expect(second.prompts).toEqual([])
    alwaysOnce('then the docs')
  })

  it('a «Process gate queue» in it is known as one after the restart, and a second one is refused (worfy-polish 581)', async () => {
    const first = await start()
    first.session().send('count')
    await first.state('busy')
    expect(first.session().send('process the queue', [], { gateQueue: true })).toBe('queued')
    await interrupted(first)
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'process the queue', gateQueue: true }] } }])
    await first.quit()

    const second = await start()
    expect(second.queue()).toEqual(HELD('process the queue'))
    expect(second.session().queued().items).toMatchObject([{ gateQueue: true }])
  })

  it('a «Run wave» in it is bound to the conversation it runs in after the restart, and is under way until then', async () => {
    const first = await start()
    first.session().send('count')
    await first.state('busy')
    expect(first.session().send('run Wave 1 of alpha', [], { wave: 'alpha' })).toBe('queued')
    await interrupted(first)
    expect(await first.written()).toMatchObject([{ queue: { items: [{ text: 'run Wave 1 of alpha', wave: 'alpha' }] } }])
    await first.quit()

    const second = await start()
    expect(second.queue()).toEqual(HELD('run Wave 1 of alpha'))
    expect(await bound()).toEqual([])
    second.session().sendQueued()
    await second.state('busy')
    await vi.waitFor(async () => expect(await bound()).toEqual([{ sessionId: second.session().sdkId, target: { kind: 'epic', epic: 'alpha' }, source: 'launch' }]), UNTIL)
  })
})
