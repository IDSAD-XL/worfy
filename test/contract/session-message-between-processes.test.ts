// A person's message between two processes of a Session is neither lost nor sent twice (worfy-polish ticket 443), on both
// Vendors: Claude Code on the fake agent, Codex on the fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts
// sets), each over its real driver and the real Session registry. What a process got is read from its fake, process by
// process, so "exactly once" is what the agents were given, not what the Session says.
// - Interrupt while the process is still being started: the message does not run, and stands in the queue, held.
// - A message sent while a Restart waits for the interrupted turn: the new process gets it, the old one does not.
// - Start now and Force stop with a message the process took and began no turn on: the Session the person gets back has it.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory } from '../../src/main/agent/fake-query'
import { Orchestrators } from '../../src/main/agent/orchestrator'
import { SessionRegistry, type Session } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { LayoutStore } from '../../src/main/layout/store'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const PROJECT = 'demo-00000443'
/** How long a fake app-server, a process of its own, may take to start and answer. */
const UNTIL = { timeout: ms(10_000) }

type Vendor = 'claude' | 'codex'
/** The scripts of each fake: a turn that ends by itself, one that ends at an Interrupt, a message no turn begins on, a resumed conversation. */
const SCRIPTS = {
  claude: { turn: 'turn', long: 'interrupt', silent: 'silent-before-init', resumed: 'turn' },
  codex: { turn: 'turn', long: 'interrupt', silent: 'silent-before-turn', resumed: 'resume' },
} as const

let scratch: string
let repo: string
let registries: SessionRegistry[] = []
let children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-between-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'claude-home'))
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  children = []
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** The texts of the turns worfy asked a fake app-server for, by its log. */
function codexTexts(log: string): string[] {
  let text: string
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    return []
  }
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string; params?: { input?: { type?: string; text?: string }[] } })
    .filter((each) => each.method === 'turn/start' || each.method === 'turn/steer')
    .map((each) => (each.params?.input ?? []).flatMap((item) => (item.text === undefined ? [] : [item.text])).join('\n'))
}

/** The registry over `vendor`'s fake: its n-th process plays the n-th script (the last one from then on); the process `held` starts once up() is called. */
function vendorOf(vendor: Vendor, scripts: readonly string[], held = 0) {
  let up: () => void = () => undefined
  const gate = new Promise<void>((done) => (up = done))
  let asked = 0
  const mayStart = (): Promise<void> => ((asked += 1) === held ? gate : Promise.resolve())
  const claudeTexts: string[][] = []
  const codexLogs: string[] = []
  const script = (n: number): string => scripts[Math.min(n, scripts.length) - 1] ?? ''
  const fake = fakeQueryFactory({
    scriptsDir: join(REPO_ROOT, 'test', 'fixtures', 'agent-scripts'),
    script: () => script(claudeTexts.length + 1),
    record: (call) => {
      if (call.kind === 'start') claudeTexts.push([])
      if (call.kind === 'message') claudeTexts.at(-1)?.push(call.text)
    },
  })
  const claude = claudeSessions(async (request) => {
    await mayStart()
    return fake(request)
  })
  const codex = codexSessions(async () => {
    await mayStart()
    const log = join(scratch, `codex-${codexLogs.length + 1}.log`)
    codexLogs.push(log)
    return {
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO_ROOT,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: script(codexLogs.length), WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }
  })
  const registry = new SessionRegistry({ sessionsOf: (each) => (each === 'claude' ? claude : codex) })
  registries.push(registry)
  /** What the agents got, process by process. */
  const received = (): string[][] => (vendor === 'claude' ? claudeTexts.map((texts) => [...texts]) : codexLogs.map(codexTexts))
  const start = () => {
    const events: AgentEvent[] = []
    const session = registry.start(repo, undefined, (_id, event) => events.push(event), DEFAULT_SETTINGS, undefined, undefined, vendor)
    return { session, events }
  }
  return { registry, received, start, up: () => up() }
}

const idle = (session: Session) => vi.waitFor(() => expect(session.state).toBe('idle'), UNTIL)
const queue = (session: Session) => ({ items: session.queued().items.map((item) => item.text), paused: session.queued().paused })
/** Long enough for a message that wrongly goes on its own to reach the fake. */
const settle = () => new Promise((done) => setTimeout(done, 100))

/** A Session with a message its process took and has begun no turn on, and one of worfy's own before it when `own`. */
async function unbegun(vendor: Vendor, own = false) {
  const { received, start } = vendorOf(vendor, [SCRIPTS[vendor].silent])
  const { session } = start()
  await idle(session)
  session.send('look at the red test', [], { own })
  await vi.waitFor(() => expect(received()).toEqual([['look at the red test']]), UNTIL)
  return session
}

describe('what a Session hands over of the messages its process took (worfy-polish ticket 443)', () => {
  it("a halted one: a person's message without a turn, held; worfy's own is not in it, nor is it given twice", async () => {
    const session = await unbegun('claude')
    expect(session.send('then the docs')).toBe('queued')
    await session.halt(20)
    expect(session.unconfirmed()).toEqual([{ text: 'look at the red test' }])
    // In the order they were sent.
    expect(session.handOverQueue()).toEqual({ items: [expect.objectContaining({ text: 'look at the red test' }), expect.objectContaining({ text: 'then the docs' })], paused: true })
    expect(session.unconfirmed()).toEqual([])
    expect(session.handOverQueue()).toEqual({ items: [], paused: false })

    const other = await unbegun('claude', true)
    await other.halt(20)
    expect(other.handOverQueue()).toEqual({ items: [], paused: false })
  })

  it('one whose process goes on (a scheduled run given back): nothing, as the process may begin that turn yet', async () => {
    const session = await unbegun('claude')
    expect(session.handOverQueue()).toEqual({ items: [], paused: false })
    expect(session.unconfirmed()).toEqual([{ text: 'look at the red test' }])
  })

  it('a halted one whose turn began and was interrupted: nothing, the conversation has the message', async () => {
    const { start } = vendorOf('claude', [SCRIPTS.claude.long])
    const { session } = start()
    await idle(session)
    session.send('count')
    expect(await session.halt()).toBe(true)
    expect(session.handOverQueue()).toEqual({ items: [], paused: false })
  })
})

describe.each(['claude', 'codex'] as const)('a message between two processes of a Session on %s (worfy-polish ticket 443)', (vendor) => {
  const scripts = SCRIPTS[vendor]

  it('Interrupt while the process starts: the message does not run, stands in the queue, held, and goes once at Send queued', async () => {
    const { received, start, up } = vendorOf(vendor, [scripts.turn], 1)
    const { session, events } = start()
    expect(await session.interrupt()).toBe(false)
    session.send('delete the old migrations')
    expect(session.state).toBe('busy')
    expect(await session.interrupt()).toBe(true)
    expect(session.state).toBe('starting')
    expect(queue(session)).toEqual({ items: ['delete the old migrations'], paused: true })
    // Whoever follows the turn (the chat, an Autopilot run) hears its end, as of any interrupted one.
    expect(events.filter((event) => event.type === 'result')).toEqual([expect.objectContaining({ interrupted: true })])
    // And so does who looks at the Session instead (an Agent review, worfy-polish ticket 496).
    expect(session.turnsEnded).toEqual({ count: 1, failure: 'The turn was interrupted' })
    up()
    await idle(session)
    await settle()
    expect(received().flat()).toEqual([])
    expect(await session.interrupt()).toBe(false)

    session.sendQueued()
    await vi.waitFor(() => expect(events.filter((event) => event.type === 'result')).toHaveLength(2), UNTIL)
    expect(received()).toEqual([['delete the old migrations']])
    expect(events.filter((event) => event.type === 'result').at(-1)).toMatchObject({ interrupted: false })
    expect(session.turnsEnded).toEqual({ count: 2, failure: null })
    expect(queue(session)).toEqual({ items: [], paused: false })
  })

  it('Stop while the process starts tells of the interrupted turn as an Interrupt does, once (worfy-polish ticket 484)', async () => {
    const { received, start, up } = vendorOf(vendor, [scripts.turn, scripts.turn], 1)
    const { session, events } = start()
    const told = () => events.filter((event) => event.type === 'result')
    // No turn runs: there is nothing to tell of.
    await session.stopWork()
    expect(told()).toEqual([])
    session.send('review the change')
    await Promise.all([session.stopWork(), session.stopWork()])
    await session.stopWork()
    expect(await session.interrupt()).toBe(false)
    expect(told()).toEqual([expect.objectContaining({ subtype: 'interrupted', interrupted: true, beforeAgent: true, error: 'The turn was interrupted before the agent started.' })])
    expect(queue(session)).toEqual({ items: ['review the change'], paused: true })
    up()
    await idle(session)
    await settle()
    expect(told()).toHaveLength(1)
    expect(received().flat()).toEqual([])
  })

  it.each(['interrupt', 'stopWork', 'halt'] as const)('a second message in the same start, taken back by %s: the queue keeps the order they were sent in', async (press) => {
    const { received, start, up } = vendorOf(vendor, [scripts.turn], 1)
    const { session } = start()
    expect(session.send('first')).toBe('sent')
    expect(session.send('second')).toBe('queued')
    expect(await session.interrupt()).toBe(true)
    // Past the held ones, to the process that starts; what follows it waits behind it.
    expect(session.send('third')).toBe('sent')
    expect(session.send('fourth')).toBe('queued')
    await session[press]()
    expect(queue(session)).toEqual({ items: ['first', 'second', 'third', 'fourth'], paused: true })
    up()
    // A halted Session stays as it was: whoever halted it closes it.
    if (press !== 'halt') await idle(session)
    await settle()
    expect(received().flat()).toEqual([])
  })

  /** A Session whose Restart waits for the end of the turn it interrupted; the new process starts once up() is called. */
  async function restarting() {
    const { received, start, up } = vendorOf(vendor, [scripts.long, scripts.resumed], 2)
    const { session, events } = start()
    await idle(session)
    session.send('count')
    await vi.waitFor(() => expect(events.some((event) => event.type === 'init')).toBe(true), UNTIL)
    const restart = session.restart()
    expect(session.state).toBe('busy')
    return { session, received, restart, up }
  }

  it('a message sent while a Restart waits for the interrupted turn: the new process gets it, once, and nothing stays held', async () => {
    const { session, received, restart, up } = await restarting()
    expect(session.send('and check X')).toBe('queued')
    up()
    expect(await restart).toEqual({ restarted: true, reason: null })
    await vi.waitFor(() => expect(received().flat()).toHaveLength(2), UNTIL)
    await settle()
    expect(received()).toEqual([['count'], ['and check X']])
    expect(queue(session)).toEqual({ items: [], paused: false })
  })

  it('a stop of the work and a Restart wait for the same turn: a message sent meanwhile goes to the new process, once', async () => {
    const { received, start } = vendorOf(vendor, [scripts.long, scripts.resumed])
    const { session, events } = start()
    await idle(session)
    session.send('count')
    await vi.waitFor(() => expect(events.some((event) => event.type === 'init')).toBe(true), UNTIL)
    const stopped = session.stopWork()
    const restart = session.restart()
    session.send('and check X')
    await Promise.all([stopped, restart])
    await vi.waitFor(() => expect(received().flat()).toHaveLength(2), UNTIL)
    await settle()
    expect(received()).toEqual([['count'], ['and check X']])
    expect(queue(session)).toEqual({ items: [], paused: false })
  })

  it('a message in the queue before the Restart stays held, and what is sent behind it waits with it', async () => {
    const { received, start } = vendorOf(vendor, [scripts.long, scripts.resumed])
    const { session, events } = start()
    await idle(session)
    session.send('count')
    session.send('then the docs')
    await vi.waitFor(() => expect(events.some((event) => event.type === 'init')).toBe(true), UNTIL)
    const restart = session.restart()
    session.send('and check X')
    await restart
    await idle(session)
    await settle()
    expect(received()).toEqual([['count'], []])
    expect(queue(session)).toEqual({ items: ['then the docs', 'and check X'], paused: true })
  })

  it('one more message, sent while the new process starts, goes after it', async () => {
    const { session, received, restart, up } = await restarting()
    session.send('and check X')
    await vi.waitFor(() => expect(session.state).toBe('starting'), UNTIL)
    session.send('and Y')
    up()
    await restart
    await vi.waitFor(() => expect(received().flat()).toHaveLength(3), UNTIL)
    expect(received()).toEqual([['count'], ['and check X', 'and Y']])
    expect(queue(session)).toEqual({ items: [], paused: false })
  })

  /** The Orchestrator of a Project, open and idle; `current` is its Session now. */
  async function orchestrator(registry: SessionRegistry) {
    const orchestrators = new Orchestrators({
      layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
      projectPath: () => repo,
      registry,
      vendor: () => vendor,
      settings: { read: () => DEFAULT_SETTINGS, write: () => undefined },
      transcript: () => Promise.resolve({ model: null, statusBlock: null }),
      broadcast: () => undefined,
      publish: () => undefined,
      exitWaitMs: 500,
    })
    const current = (): Session => orchestrators.liveSession(PROJECT)!
    await orchestrators.open(PROJECT)
    await idle(current())
    return { orchestrators, current }
  }

  it('Force stop with a message the process began no turn on, when Start now kept nothing aside: held, and it goes at Send queued alone', async () => {
    const { registry, received } = vendorOf(vendor, [scripts.turn, scripts.silent, scripts.turn])
    const { orchestrators, current } = await orchestrator(registry)
    await orchestrators.takeNow(PROJECT, undefined, 50)
    await idle(current())
    current().send('stop at Wave 2')
    await vi.waitFor(() => expect(received()).toEqual([[], ['stop at Wave 2']]), UNTIL)
    await current().halt(50)
    await orchestrators.giveBackNow(PROJECT)
    await idle(current())
    await settle()
    expect(queue(current())).toEqual({ items: ['stop at Wave 2'], paused: true })
    expect(received()).toEqual([[], ['stop at Wave 2'], []])

    current().sendQueued()
    await vi.waitFor(() => expect(received()).toEqual([[], ['stop at Wave 2'], ['stop at Wave 2']]), UNTIL)
  })

  it('Start now, then Force stop, with a message the process began no turn on: the person gets it back held, and it goes once', async () => {
    const { registry, received } = vendorOf(vendor, [scripts.silent, scripts.silent, scripts.turn])
    const { orchestrators, current } = await orchestrator(registry)
    current().send('look at the red test')
    await vi.waitFor(() => expect(received()).toEqual([['look at the red test']]), UNTIL)
    // Start now: the run takes the Orchestrator; the message waits aside for the person's Session.
    await orchestrators.takeNow(PROJECT, undefined, 50)
    await idle(current())
    expect(queue(current())).toEqual({ items: [], paused: false })

    // In the run: the person writes again, its process too begins no turn, and the person presses Force stop.
    current().send('stop at Wave 2')
    await vi.waitFor(() => expect(received()).toEqual([['look at the red test'], ['stop at Wave 2']]), UNTIL)
    await current().halt(50)
    await orchestrators.giveBackNow(PROJECT)
    await idle(current())
    await settle()
    expect(queue(current())).toEqual({ items: ['look at the red test', 'stop at Wave 2'], paused: true })
    expect(received()).toEqual([['look at the red test'], ['stop at Wave 2'], []])

    current().sendQueued()
    await vi.waitFor(() => expect(received()[2]?.[0]).toBe('look at the red test'), UNTIL)
  })
})
