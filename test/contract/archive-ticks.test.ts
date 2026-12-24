// Which Projects a tick of the automatic archive runs (worfy-perf ticket 11, src/main/layout/archive.ts), on a real
// Claude home in a temporary folder: registry files, transcripts, the registry the app gives the archive. A tick
// passes a Project by only when its run would end as the last one did, and the last tests hold that to the old way:
// a timeline of random changes, an archiver with stamps beside one without, the same Layouts after every tick.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_AGENT_SIGNALS, type AgentSignals, type BindingTarget, type BindingWorkflow } from '../../src/shared/binding/resolve'
import type { ManualBinding } from '../../src/shared/ipc/bindings'
import { isArchived, type LayoutNode, type LayoutOpInput } from '../../src/shared/layout/types'
import { listGitWorktrees } from '../../src/main/claude-home/registry'
import { WorktreeLists } from '../../src/main/claude-home/worktree-lists'
import { ARCHIVE_FULL_MS, ARCHIVE_TICK_MS, archiveRegistry, archiveStamps, AutoArchiver, nextDue, sessionBindings, TICKET_DONE_GRACE_MS, type ArchiveProject, type ArchiveSettings, type AutoArchiveDeps, type StampOf } from '../../src/main/layout/archive'
import { LayoutStore } from '../../src/main/layout/store'
import { removeTestTree } from '../remove'
import { projectDir } from './claude-home-fixture'
import { random } from './perf/heavy-user'

const HOUR = 3_600_000
const START = Date.parse('2026-06-01T00:00:00.000Z')

const stores: LayoutStore[] = []
let base: string
let home: string

beforeEach(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-archive-ticks-')))
  home = join(base, 'claude')
  mkdirSync(join(home, 'sessions'), { recursive: true })
  mkdirSync(join(home, 'projects'))
})

afterEach(() => {
  vi.restoreAllMocks()
  // Written now: a save that comes after the removal would make the folder again.
  for (const store of stores.splice(0)) store.flushAll()
  removeTestTree(base)
})

/** The machine the archivers run on: what the test changes between ticks. */
class World {
  now = START
  settings: ArchiveSettings = { idleMs: 24 * HOUR, ticketDone: true }
  running = new Set<string>()
  /** The Nodes on which a restart left something that waits for a person. */
  waiting = new Set<string>()
  workflow: BindingWorkflow = { epics: ['e'], tickets: [1, 2, 3].map((num) => ({ epic: 'e', num, state: 'open', branch: null })) }
  stored = new Map<string, ManualBinding[]>()
  /** The worktrees of each Project outside its root, and whether git fails to list them. */
  worktrees = new Map<string, string[]>()
  gitFails = false
  /** The start of the process each pid has now. */
  alive = new Map<number, string>()
  /** Projects whose workflow main does not watch. */
  unwatched = new Set<string>()
  /** What the transcript of a Session says that can bind it. */
  signals = new Map<string, AgentSignals>()
  /** How many processes, worktree lists and files outside main's memory were asked for. */
  asked = 0
  /** Run once after the next read of a Project's live Sessions, before the run goes on. */
  afterLive: (() => void) | undefined
  readonly projects: ArchiveProject[]
  /** A time of its own for each change of a transcript folder: two changes are never one time, whatever the file system keeps. */
  private folderTime = 1_700_000_000

  constructor(count: number) {
    this.projects = Array.from({ length: count }, (_, n) => {
      const path = join(base, `project-${n}`)
      mkdirSync(path)
      return { id: `p${n}`, path }
    })
  }

  private folder(cwd: string): string {
    const dir = join(home, 'projects', projectDir(cwd))
    mkdirSync(dir, { recursive: true })
    return dir
  }

  private folderChanged(dir: string): void {
    this.folderTime += 10
    utimesSync(dir, this.folderTime, this.folderTime)
  }

  /** A transcript whose only record is `ago` ms old; `timeless`: it tells no time. */
  transcript(sessionId: string, cwd: string, ago: number, timeless = false): void {
    const dir = this.folder(cwd)
    const time = timeless ? {} : { timestamp: new Date(this.now - ago).toISOString() }
    writeFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ type: 'user', uuid: 'u', sessionId, isSidechain: false, cwd, ...time, message: { role: 'user', content: 'x' } })}\n`)
    this.folderChanged(dir)
  }

  /** One more record of now. */
  append(sessionId: string, cwd: string): void {
    appendFileSync(join(this.folder(cwd), `${sessionId}.jsonl`), `${JSON.stringify({ type: 'user', uuid: 'v', sessionId, isSidechain: false, cwd, timestamp: new Date(this.now).toISOString(), message: { role: 'user', content: 'y' } })}\n`)
  }

  forgetTranscript(sessionId: string, cwd: string): void {
    const dir = this.folder(cwd)
    rmSync(join(dir, `${sessionId}.jsonl`), { force: true })
    this.folderChanged(dir)
  }

  comeAlive(pid: number, sessionId: string, cwd: string): void {
    this.alive.set(pid, 'S')
    writeFileSync(join(home, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, cwd, procStart: 'S', status: 'idle' }))
  }

  /** The process ended, nobody saw it, and another one has its number; its registry file stays. */
  reuse(pid: number): void {
    this.alive.set(pid, 'another start')
  }

  /** The process ends; `cleanly`: Claude Code removes its registry file. */
  die(pid: number, cleanly: boolean): void {
    this.alive.delete(pid)
    if (cleanly) rmSync(join(home, 'sessions', `${pid}.json`), { force: true })
  }
}

/** How an archiver learns of the world's worktrees: as the world says, by a lister of its own, or by the app's git and stamps. */
type Worktrees = 'world' | 'git' | ((root: string) => Promise<string[]>)

interface Machine {
  archiver: AutoArchiver
  store: LayoutStore
  /** The Projects whose transcripts a run read, in order, since the last reset. */
  walks: string[]
  /** How many times the workflow of a Project was opened. */
  opened: string[]
}

let machines = 0

/** An archiver over the world, with Layouts of its own; `stamps: false` — the old way, every Project at every tick. */
function machineOf(world: World, stamps: boolean, overrides: Partial<AutoArchiveDeps> = {}, worktrees: Worktrees = 'world'): Machine {
  const layouts = join(base, `layouts-${(machines += 1)}`)
  const store = new LayoutStore((id) => join(layouts, id), { now: () => world.now })
  stores.push(store)
  const registry = archiveRegistry({
    home,
    processState: async (pid, start) => {
      world.asked += 1
      return world.alive.get(pid) === start ? 'alive' : 'gone'
    },
    ...(worktrees === 'git'
      ? {}
      : {
          listWorktrees:
            typeof worktrees === 'function'
              ? worktrees
              : async (root: string) => {
                  world.asked += 1
                  if (world.gitFails) throw new Error('git worktree list timed out')
                  return world.worktrees.get(root) ?? []
                },
        }),
  })
  const local = (path: string) => ({ path, local: true })
  const walks: string[] = []
  const opened: string[] = []
  let batch = 0
  const archiver = new AutoArchiver({
    store,
    projects: () => world.projects,
    live: async (project) => {
      world.asked += 1
      const found = await registry.live(local(project.path))
      world.afterLive?.()
      world.afterLive = undefined
      return found
    },
    history: async (project) => {
      world.asked += 1
      walks.push(project.id)
      return (await registry.sessions(local(project.path))).history
    },
    running: () => world.running,
    waiting: (projectId) => new Set([...world.waiting].filter((id) => id.startsWith(`session:${projectId}-`))),
    workflow: async (project) => {
      opened.push(project.id)
      return structuredClone(world.workflow)
    },
    bindings: (project, sessionIds, workflow) =>
      sessionBindings(project, sessionIds, workflow, {
        stored: (projectId) => world.stored.get(projectId) ?? [],
        transcriptPath: (root, sessionId) => registry.transcriptPath(local(root), sessionId),
        signals: async (path) => world.signals.get(basename(path, '.jsonl')) ?? EMPTY_AGENT_SIGNALS,
      }),
    settings: () => world.settings,
    now: () => world.now,
    batchId: () => `batch-${(batch += 1)}`,
    worktreeFailures: () => registry.worktreeFailures(),
    ...(stamps
      ? {
          stamps: archiveStamps({
            registry,
            stored: (projectId) => world.stored.get(projectId) ?? [],
            heldWorkflow: async (project) => (world.unwatched.has(project.id) ? null : structuredClone(world.workflow)),
            ...(worktrees === 'world' ? { worktrees: async (root: string) => `${(world.worktrees.get(root) ?? []).length > 0 ? 'linked ' : ''}${JSON.stringify(world.worktrees.get(root) ?? [])}` } : {}),
          }),
        }
      : {}),
    ...overrides,
  })
  return { archiver, store, walks, opened }
}

const node = (sessionId: string, x = 0, y = 0): LayoutOpInput => ({
  op: 'create',
  node: { id: `session:${sessionId}`, kind: 'session', x, y, w: 300, h: 120, data: { sessionId, origin: 'external', source: 'terminal', cwd: '/p' } },
})
const archivedIds = ({ store }: Machine, project: string): string[] =>
  store
    .get(project)
    .layout.nodes.filter(isArchived)
    .map((each) => each.id)
const bound = (sessionId: string, num: number): ManualBinding => ({ sessionId, agentId: null, target: { kind: 'ticket', epic: 'e', num } as BindingTarget })
const finishTicket = (world: World, num: number, state: string): void => {
  world.workflow = { ...world.workflow, tickets: world.workflow.tickets.map((ticket) => (ticket.num === num ? { ...ticket, state } : ticket)) }
}

describe('a Project with a Codex Session (worfy-polish ticket 411)', () => {
  it('is run at every tick while Codex is silent, then not before the hour or the Session is due', async () => {
    const world = new World(1)
    // With the ticket-done rule a Session of another Vendor runs its Project at every tick (its Binding has no stamp).
    world.settings = { idleMs: 24 * HOUR, ticketDone: false }
    let thread: number | null = null
    const codexHistory = vi.fn(async () => (thread === null ? null : [{ sessionId: 'x', lastAt: new Date(thread).toISOString() }]))
    const machine = machineOf(world, true, { codexHistory })
    const made = node('x') as Extract<LayoutOpInput, { op: 'create' }>
    machine.store.apply('p0', { op: 'create', node: { ...made.node, touchedAt: START - 48 * HOUR, data: { ...made.node.data, vendor: 'codex' } } }, null)
    const tick = async (): Promise<number> => {
      const before = codexHistory.mock.calls.length
      await machine.archiver.runAll()
      world.now += ARCHIVE_TICK_MS
      return codexHistory.mock.calls.length - before
    }
    expect([await tick(), await tick()]).toEqual([1, 1])
    expect(archivedIds(machine, 'p0')).toEqual([])
    thread = world.now - 23.5 * HOUR
    // Asked now; then left alone till the thread is 24 h old, though the Node was last touched long ago.
    expect([await tick(), await tick(), await tick(), await tick()]).toEqual([1, 0, 0, 0])
    expect(archivedIds(machine, 'p0')).toEqual([])
    expect(await tick()).toBe(1)
    expect(archivedIds(machine, 'p0')).toEqual(['session:x'])
  })
})

/** Three Projects, each with a Session that ended an hour or less ago and one that ended at the world's start. */
async function settled(): Promise<{ world: World; machine: Machine; tick: () => Promise<string[]> }> {
  const world = new World(3)
  const machine = machineOf(world, true)
  for (const { id, path } of world.projects) {
    world.transcript(`${id}-a`, path, 2 * HOUR)
    world.transcript(`${id}-b`, path, 0.5 * HOUR)
    machine.store.apply(id, node(`${id}-a`))
    machine.store.apply(id, node(`${id}-b`, 400))
  }
  // Created without a screen: no touchedAt, so only the transcripts count.
  const tick = async (): Promise<string[]> => {
    machine.walks.length = 0
    machine.opened.length = 0
    world.now += ARCHIVE_TICK_MS
    await machine.archiver.runAll()
    return [...machine.walks].sort()
  }
  // The first tick reads every Project; the second those where a Binding decides, with the Bindings' stamp.
  expect(await tick()).toEqual(['p0', 'p1', 'p2'])
  expect(await tick()).toEqual(['p0', 'p1', 'p2'])
  return { world, machine, tick }
}

describe('a tick runs only the Projects whose run can end otherwise', () => {
  it('without a change it opens none: no transcripts, no workflow, no live Sessions of a Project', async () => {
    const { machine, tick } = await settled()
    // The 1 h grace of `-b` is over 30 minutes after the start, at the fourth tick; until then nothing is due.
    expect(await tick()).toEqual([])
    expect(machine.opened).toEqual([])
  })

  it('a Session of its Nodes that came to life, ended, or died without a trace in the registry folder: that Project alone', async () => {
    const { world, tick } = await settledQuiet()
    world.comeAlive(502, 'p1-a', world.projects[1]!.path)
    expect(await tick()).toEqual(['p1'])
    expect(await tick()).toEqual([])
    world.die(502, false) // its file stays
    expect(await tick()).toEqual(['p1'])
    world.comeAlive(503, 'p2-a', world.projects[2]!.path)
    expect(await tick()).toEqual(['p2'])
    world.die(503, true)
    expect(await tick()).toEqual(['p2'])
  })

  /** As settled(), with every Session fresh: nothing is due for an hour and no Binding decides. */
  async function settledQuiet(): Promise<{ world: World; machine: Machine; tick: () => Promise<string[]> }> {
    const world = new World(3)
    const machine = machineOf(world, true)
    for (const { id, path } of world.projects) {
      world.transcript(`${id}-a`, path, 0)
      machine.store.apply(id, node(`${id}-a`))
    }
    const tick = async (): Promise<string[]> => {
      machine.walks.length = 0
      world.now += 1_000
      await machine.archiver.runAll()
      return [...machine.walks].sort()
    }
    expect(await tick()).toEqual(['p0', 'p1', 'p2'])
    expect(await tick()).toEqual([])
    return { world, machine, tick }
  }

  it('a live Session no Node names, and one of another Project, run nothing here', async () => {
    const { world, tick } = await settledQuiet()
    world.comeAlive(510, 'nobody', world.projects[0]!.path)
    expect(await tick()).toEqual([])
  })

  it('a Session worfy itself runs that began or ended: that Project', async () => {
    const { world, tick } = await settledQuiet()
    world.running.add('p0-a')
    expect(await tick()).toEqual(['p0'])
    world.running.add('someone else')
    expect(await tick()).toEqual([])
    world.running.clear()
    expect(await tick()).toEqual(['p0'])
  })

  it('a Node waited for a person after a restart and does not any more: the next tick runs that Project and takes it (worfy-polish ticket 332)', async () => {
    const { world, machine, tick } = await settledQuiet()
    world.waiting.add('session:p0-a')
    expect(await tick()).toEqual(['p0'])
    world.now += 30 * HOUR
    await tick()
    expect(['p0', 'p1'].flatMap((id) => archivedIds(machine, id))).toEqual(['session:p1-a'])
    // While it waits it is not due, however old: the ticks after it pass the Project by.
    expect(await tick()).toEqual([])
    world.waiting.clear()
    expect(await tick()).toEqual(['p0'])
    expect(archivedIds(machine, 'p0')).toEqual(['session:p0-a'])
  })

  it('an archived Node whose Session comes back right after the run read the live Sessions: the next tick brings it back', async () => {
    const { world, machine, tick } = await settledQuiet()
    const path = world.projects[1]!.path
    machine.store.apply('p1', { op: 'archive', batch: 'b', nodes: [{ id: 'session:p1-a', rule: 'idle' }] })
    world.afterLive = () => world.comeAlive(520, 'p1-a', path)
    expect(await tick()).toEqual(['p1'])
    expect(archivedIds(machine, 'p1')).toEqual(['session:p1-a'])
    expect(await tick()).toEqual(['p1'])
    expect(archivedIds(machine, 'p1')).toEqual([])
  })

  it('a worktree where its Session already runs, added right after the run read the live Sessions: the next tick brings the Node back', async () => {
    const { world, machine, tick } = await settledQuiet()
    const outside = join(base, 'added')
    machine.store.apply('p1', { op: 'archive', batch: 'b', nodes: [{ id: 'session:p1-a', rule: 'idle' }] })
    world.comeAlive(523, 'p1-a', outside)
    world.afterLive = () => world.worktrees.set(world.projects[1]!.path, [outside])
    expect(await tick()).toEqual(['p1'])
    expect(archivedIds(machine, 'p1')).toEqual(['session:p1-a'])
    expect(await tick()).toEqual(['p1'])
    expect(archivedIds(machine, 'p1')).toEqual([])
  })

  it('an archived Node whose Session, live outside the Project, goes on inside it between two ticks: it comes back', async () => {
    const { world, machine, tick } = await settledQuiet()
    machine.store.apply('p1', { op: 'archive', batch: 'b', nodes: [{ id: 'session:p1-a', rule: 'idle' }] })
    world.comeAlive(521, 'p1-a', join(base, 'elsewhere'))
    expect(await tick()).toEqual(['p1'])
    expect(archivedIds(machine, 'p1')).toEqual(['session:p1-a'])
    world.die(521, true)
    world.comeAlive(522, 'p1-a', world.projects[1]!.path)
    expect(await tick()).toEqual(['p1'])
    expect(archivedIds(machine, 'p1')).toEqual([])
  })

  it('its Layout changed; a transcript was made or removed in one of its folders; its worktrees changed', async () => {
    const { world, machine, tick } = await settledQuiet()
    machine.store.apply('p1', { op: 'keep', id: 'session:p1-a', keep: true })
    expect(await tick()).toEqual(['p1'])
    world.transcript('new', world.projects[2]!.path, 0)
    expect(await tick()).toEqual(['p2'])
    world.forgetTranscript('p0-a', world.projects[0]!.path)
    expect(await tick()).toEqual(['p0']) // it starts the clock of the Node, and knows its own touch
    expect(await tick()).toEqual([])
    const outside = join(base, 'outside')
    world.worktrees.set(world.projects[2]!.path, [outside])
    expect(await tick()).toEqual(['p2'])
    world.transcript('in-worktree', outside, 0)
    expect(await tick()).toEqual(['p2'])
    expect(await tick()).toEqual([])
  })

  it('the settings changed: every Project', async () => {
    const { world, tick } = await settledQuiet()
    world.settings = { ...world.settings, idleMs: 6 * HOUR }
    expect(await tick()).toEqual(['p0', 'p1', 'p2'])
    expect(await tick()).toEqual([])
  })

  it('a Layout main first reads is run at once, and its first tick runs it whole', async () => {
    const { world, machine, tick } = await settledQuiet()
    const path = join(base, 'late')
    mkdirSync(path)
    const stop = machine.archiver.start(1_000_000_000)
    world.projects.push({ id: 'late', path })
    world.transcript('late-a', path, 30 * HOUR)
    machine.store.apply('late', node('late-a'))
    await vi.waitFor(() => expect(machine.walks).toContain('late'))
    stop()
    await vi.waitFor(() => expect(archivedIds(machine, 'late')).toEqual(['session:late-a']))
    // Neither the tick of the start nor the first read ran another Project.
    expect(machine.walks).toEqual(['late'])
    expect(await tick()).toEqual(['late'])
    expect(await tick()).toEqual([])
  })
})

describe('a tick with nothing to read starts no process and reads no file', () => {
  it('under «Never» while no Node is archived; with an archived one it looks at the live Sessions, which bring it back', async () => {
    const world = new World(2)
    world.settings = { idleMs: null, ticketDone: true }
    const machine = machineOf(world, true)
    for (const { id, path } of world.projects) {
      world.transcript(`${id}-a`, path, 30 * HOUR)
      machine.store.apply(id, node(`${id}-a`))
    }
    world.comeAlive(530, 'p0-a', world.projects[0]!.path)
    for (let n = 0; n < 3; n += 1) await machine.archiver.runAll()
    expect(world.asked).toBe(0)
    machine.store.apply('p0', { op: 'archive', batch: 'b', nodes: [{ id: 'session:p0-a', rule: 'idle' }] })
    await machine.archiver.runAll()
    expect(world.asked).toBeGreaterThan(0)
    expect(archivedIds(machine, 'p0')).toEqual([])
    expect(machine.walks).toEqual([])
  })

  it('with no Project whose Layout main holds', async () => {
    const world = new World(2)
    world.comeAlive(531, 's', world.projects[0]!.path)
    world.transcript('s', world.projects[0]!.path, 0)
    await machineOf(world, true).archiver.runAll()
    expect(world.asked).toBe(0)
  })
})

describe('due by age alone, with no file changed', () => {
  it('the idle threshold: archived by the very tick that archived it before, and no tick before it runs the Project', async () => {
    const world = new World(1)
    world.settings = { idleMs: 6 * HOUR, ticketDone: false }
    const [fresh, old] = [machineOf(world, true), machineOf(world, false)]
    world.transcript('s', world.projects[0]!.path, 0)
    for (const { store } of [fresh, old]) store.apply('p0', node('s'))
    let archivedAt: number | undefined
    for (let n = 1; archivedAt === undefined; n += 1) {
      world.now = START + n * ARCHIVE_TICK_MS
      for (const { archiver } of [fresh, old]) await archiver.runAll()
      expect(archivedIds(fresh, 'p0')).toEqual(archivedIds(old, 'p0'))
      if (archivedIds(fresh, 'p0').length > 0) archivedAt = n
    }
    // 36 ticks are exactly 6 h, which is not past the threshold.
    expect(archivedAt).toBe(37)
    expect(old.walks).toHaveLength(37)
    // The first, the one that archived, and the hourly ones in between.
    expect(fresh.walks.length).toBeLessThanOrEqual(1 + 6 + 1)
  })

  it('the 1 h grace of the ticket-done rule, then a Ticket that becomes done later, then a Binding stored by hand', async () => {
    const world = new World(1)
    world.transcript('s', world.projects[0]!.path, 0)
    world.transcript('t', world.projects[0]!.path, 0)
    world.stored.set('p0', [bound('s', 1)])
    const machine = machineOf(world, true)
    machine.store.apply('p0', node('s'))
    machine.store.apply('p0', node('t', 400))
    const at = async (minutes: number): Promise<{ walked: boolean; archived: string[] }> => {
      machine.walks.length = 0
      world.now = START + minutes * 60_000
      await machine.archiver.runAll()
      return { walked: machine.walks.length > 0, archived: archivedIds(machine, 'p0') }
    }
    finishTicket(world, 1, 'done')
    expect(await at(10)).toEqual({ walked: true, archived: [] })
    expect(await at(60)).toEqual({ walked: false, archived: [] })
    // Past the grace: due by age, and its Ticket is done.
    expect(await at(61)).toEqual({ walked: true, archived: ['session:s'] })
    expect((await at(62)).walked).toBe(true) // its Binding was read without a stamp to compare with
    expect(await at(63)).toEqual({ walked: false, archived: ['session:s'] })
    finishTicket(world, 2, 'done')
    expect(await at(64)).toEqual({ walked: true, archived: ['session:s'] })
    expect((await at(65)).walked).toBe(false)
    world.stored.set('p0', [bound('s', 1), bound('t', 2)])
    expect(await at(66)).toEqual({ walked: true, archived: ['session:s', 'session:t'] })
  })

  it('a Node its transcript left without a time, counted from its touch', async () => {
    const world = new World(1)
    const machine = machineOf(world, true)
    machine.store.apply('p0', node('gone'))
    await machine.archiver.runAll()
    const touchedAt = machine.store.get('p0').layout.nodes[0]!.touchedAt
    expect(touchedAt).toBe(START)
    for (const [ms, archived] of [[24 * HOUR, []], [24 * HOUR + 1, ['session:gone']]] as const) {
      world.now = START + ms
      await machine.archiver.runAll()
      expect(archivedIds(machine, 'p0')).toEqual(archived)
    }
  })

  it('nextDue is the first ms the rule takes a Node: the idle threshold, the grace, the touch', () => {
    const settings: ArchiveSettings = { idleMs: 24 * HOUR, ticketDone: true }
    const of = (fields: Partial<LayoutNode>): LayoutNode[] => [{ id: 'n', kind: 'session', x: 0, y: 0, w: 1, h: 1, data: { sessionId: 's' }, pinned: false, hidden: false, ...fields } as unknown as LayoutNode]
    const history = [{ sessionId: 's', lastAt: new Date(START).toISOString() }]
    const read = new Map([['s', null]])
    expect(nextDue(of({}), [], history, new Map(), settings)).toBe(START + HOUR + 1)
    expect(nextDue(of({}), [], history, read, settings)).toBe(START + 24 * HOUR + 1)
    expect(nextDue(of({}), [], history, new Map(), { ...settings, ticketDone: false })).toBe(START + 24 * HOUR + 1)
    expect(nextDue(of({ touchedAt: START + 5 * HOUR }), [], history, new Map(), settings)).toBe(START + 29 * HOUR)
    expect(nextDue(of({ touchedAt: START }), [], [], new Map(), settings)).toBe(START + 24 * HOUR)
    expect(nextDue(of({}), [], [], new Map(), settings)).toBe(Number.NEGATIVE_INFINITY)
    expect(nextDue(of({}), [{ sessionId: 's', status: 'idle' }], history, new Map(), settings)).toBe(Number.POSITIVE_INFINITY)
    expect(nextDue(of({ keep: true }), [], history, new Map(), settings)).toBe(Number.POSITIVE_INFINITY)
    expect(nextDue(of({}), [], history, new Map(), { idleMs: null, ticketDone: true })).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('what cannot be told is run', () => {
  const quiet = (world: World, machine: Machine): (() => Promise<number>) => {
    world.transcript('s', world.projects[0]!.path, 0)
    machine.store.apply('p0', node('s'))
    return async () => {
      machine.walks.length = 0
      world.now += 1_000
      await machine.archiver.runAll()
      return machine.walks.length
    }
  }

  it('every Project once an hour, whatever its stamps say', async () => {
    const world = new World(1)
    world.settings = { idleMs: 24 * HOUR, ticketDone: false }
    const machine = machineOf(world, true)
    const tick = quiet(world, machine)
    expect(await tick()).toBe(1)
    world.now += ARCHIVE_FULL_MS - 2_000
    expect(await tick()).toBe(0)
    expect(await tick()).toBe(1)
    expect(await tick()).toBe(0)
    // A clock set back.
    world.now -= HOUR
    expect(await tick()).toBe(1)
  })

  it.each([
    ['the stamps saw it too', {}],
    ['the stamps did not', { stamps: async () => async () => ({ sessions: 'same', bindings: null, live: new Set<string>() }) }],
  ])('a run whose worktree list failed, %s: the next tick runs the Project again', async (_, overrides) => {
    const world = new World(1)
    const machine = machineOf(world, true, overrides)
    const tick = quiet(world, machine)
    world.gitFails = true
    expect(await tick()).toBe(1)
    expect(await tick()).toBe(1)
    world.gitFails = false
    expect(await tick()).toBe(1)
    expect(await tick()).toBe(0)
  })

  it('stamps that fail, of the tick or of the Project, and worktrees that cannot be read', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const fixed = { sessions: 'same', bindings: null, live: new Set<string>() }
    for (const stamps of [() => Promise.reject(new Error('no registry')), async () => (): ReturnType<StampOf> => Promise.reject(new Error('no Project')), async () => async () => ({ ...fixed, sessions: null })]) {
      removeTestTree(join(home, 'projects'))
      const world = new World(0)
      const path = join(base, `project-${machines}`)
      mkdirSync(path)
      world.projects.push({ id: 'p0', path })
      const tick = quiet(world, machineOf(world, true, { stamps }))
      expect(await tick()).toBe(1)
      expect(await tick()).toBe(1)
    }
    expect(errors).toHaveBeenCalled()
    const world = new World(1)
    const tick = quiet(world, machineOf(world, true, { stamps: async () => async () => fixed }))
    expect(await tick()).toBe(1)
    expect(await tick()).toBe(0)
  })

  it('a workflow main does not watch, while a Binding decides: every tick runs the Project', async () => {
    const world = new World(1)
    world.unwatched.add('p0')
    world.transcript('s', world.projects[0]!.path, 2 * HOUR)
    world.stored.set('p0', [bound('s', 1)])
    const machine = machineOf(world, true)
    machine.store.apply('p0', node('s'))
    for (let n = 0; n < 3; n += 1) {
      world.now += 1_000
      await machine.archiver.runAll()
    }
    expect(machine.walks).toHaveLength(3)
    finishTicket(world, 1, 'done')
    await machine.archiver.runAll()
    expect(archivedIds(machine, 'p0')).toEqual(['session:s'])
  })

  it('a transcript that grew and says another Ticket is read again by the run after the grace', () => {
    expect(ARCHIVE_FULL_MS).toBeLessThanOrEqual(TICKET_DONE_GRACE_MS)
  })

  it('a Project that was removed and added again is run again', async () => {
    const world = new World(1)
    const machine = machineOf(world, true)
    const tick = quiet(world, machine)
    expect(await tick()).toBe(1)
    expect(await tick()).toBe(0)
    const [project] = world.projects.splice(0)
    expect(await tick()).toBe(0)
    world.projects.push(project!)
    expect(await tick()).toBe(1)
  })

  it('the roots of a Project a tick did not ask about are not kept', async () => {
    const world = new World(1)
    const asked: string[] = []
    const registry = archiveRegistry({ home, processState: async () => 'gone', listWorktrees: async () => [] })
    const roots = registry.roots.bind(registry)
    registry.roots = async (root) => {
      asked.push(typeof root === 'string' ? root : root.path)
      return roots(root)
    }
    const stamps = archiveStamps({ registry, stored: () => [], heldWorkflow: async () => null, worktrees: async () => 'no repository' })
    const ask = async () => (await stamps())(world.projects[0]!, new Set(), false)
    await ask()
    await ask()
    expect(asked).toHaveLength(1)
    await stamps() // a tick that asks about no Project
    await ask()
    expect(asked).toHaveLength(2)
  })

  it('a Session the run found live that the stamp of its tick does not know: the next tick runs the Project again', async () => {
    const world = new World(1)
    // It comes to life while the tick reads, and ends before the next one.
    const machine = machineOf(world, true)
    const tick = quiet(world, machine)
    expect(await tick()).toBe(1)
    const path = world.projects[0]!.path
    machine.store.apply('p0', { op: 'keep', id: 'session:s', keep: true })
    machine.store.apply('p0', { op: 'keep', id: 'session:s', keep: false })
    const peek = vi.spyOn(machine.store, 'get')
    peek.mockImplementationOnce((id) => {
      world.comeAlive(601, 's', path)
      peek.mockRestore()
      return machine.store.get(id)
    })
    expect(await tick()).toBe(1)
    world.die(601, true)
    expect(await tick()).toBe(1)
    expect(await tick()).toBe(0)
  })
})

const git = (dir: string, ...args: string[]): void => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))
  execFileSync('git', ['-C', dir, '-c', 'user.name=worfy-test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { env, stdio: 'pipe' })
}
/** Makes `dir` a repository with one commit. */
const repository = (dir: string): void => {
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'init')
}

describe('a `git worktree list` that says there are none, of a repository that has some (git not found for a moment)', () => {
  /** A Project with a linked worktree outside it, where an external Session runs whose Node is on its Canvas. */
  const liveInWorktree = (): { world: World; machine: Machine; fault: { on: boolean }; list: (root: string) => Promise<string[]> } => {
    const world = new World(1)
    world.settings = { idleMs: 6 * HOUR, ticketDone: false }
    const root = world.projects[0]!.path
    const worktree = join(base, 'linked')
    repository(root)
    git(root, 'worktree', 'add', '-q', '-b', 'linked', worktree)
    world.transcript('s', root, 30 * HOUR)
    world.comeAlive(540, 's', worktree)
    const fault = { on: true }
    const { list } = new WorktreeLists(async (path) => (fault.on ? [] : listGitWorktrees(path)))
    const machine = machineOf(world, true, {}, list)
    machine.store.apply('p0', node('s'))
    return { world, machine, fault, list }
  }

  it('is not kept: a run after it does not take the Node of a Session that runs in the worktree', async () => {
    const { machine, fault, list } = liveInWorktree()
    expect(await list(join(base, 'project-0'))).toEqual([])
    fault.on = false
    await machine.archiver.runAll()
    expect(archivedIds(machine, 'p0')).toEqual([])
  })

  it('during a run: the next tick runs the Project again, and the Node comes back', async () => {
    const { world, machine, fault } = liveInWorktree()
    await machine.archiver.runAll()
    expect(archivedIds(machine, 'p0')).toEqual(['session:s'])
    fault.on = false
    world.now += ARCHIVE_TICK_MS
    await machine.archiver.runAll()
    expect(archivedIds(machine, 'p0')).toEqual([])
  })
})

describe('the same decisions as with a run of every Project at every tick', () => {
  /**
   * `ticks` ticks with random changes between them, under an archiver with stamps and one without (the old way): the
   * Layouts are the same after every tick. With `real` the first Project is a git repository, its worktrees are added,
   * moved and removed by git, and the archiver with stamps learns of them as the app does (keptGitWorktrees, worktreesStamp).
   */
  async function timeline(seed: number, { projects, ticks, changes, real = false }: { projects: number; ticks: number; changes: number; real?: boolean }): Promise<{ archived: number; restored: number; runs: number; oldRuns: number }> {
    const next = random(seed)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
    const world = new World(projects)
    world.settings = { idleMs: 6 * HOUR, ticketDone: true }
    const [fresh, old] = [machineOf(world, true, {}, real ? 'git' : 'world'), machineOf(world, false)]
    const both = (project: string, op: LayoutOpInput, screen: string | null): void => {
      for (const { store } of [fresh, old]) store.apply(project, op, screen)
    }
    interface Subject {
      id: string
      project: ArchiveProject
      cwd: string
      pid: number
    }
    const subjects: Subject[] = []
    const outside = world.projects.map((_, n) => join(base, `worktree-${n}`))
    const moved = join(base, 'moved-0')
    if (real) repository(world.projects[0]!.path)
    const claims = (): AgentSignals => ({ ...EMPTY_AGENT_SIGNALS, claim: { epic: 'e', num: 1 + Math.floor(next() * 3), command: 'ticket claim' } })
    const add = (n: number): void => {
      const project = world.projects[n]!
      const id = `s${subjects.length}`
      const cwd = next() < 0.3 ? outside[n]! : real && n === 0 && next() < 0.2 ? moved : project.path
      subjects.push({ id, project, cwd, pid: 1000 + subjects.length })
      if (next() < 0.8) world.transcript(id, cwd, next() * 8 * HOUR, next() < 0.15)
      if (next() < 0.4) world.signals.set(id, claims())
      both(project.id, node(id, (subjects.length % 10) * 400, Math.floor(subjects.length / 10) * 200), null)
      if (next() < 0.3) world.stored.set(project.id, [...(world.stored.get(project.id) ?? []), bound(id, 1 + Math.floor(next() * 3))])
    }
    for (let n = 0; n < 6 * projects; n += 1) add(n % projects)
    /** The worktrees of the first Project, changed by git: added, moved, removed, again. */
    let step = 0
    const realWorktrees = async (): Promise<void> => {
      const root = world.projects[0]!.path
      if (step % 3 === 0) git(root, 'worktree', 'add', '-q', '-B', 'w', outside[0]!)
      else if (step % 3 === 1) git(root, 'worktree', 'move', outside[0]!, moved)
      else git(root, 'worktree', 'remove', moved)
      step += 1
      world.worktrees.set(root, await listGitWorktrees(root))
    }
    const change = async (): Promise<void> => {
      const { id, project, cwd, pid } = pick(subjects)
      const nodeId = `session:${id}`
      const kind = Math.floor(next() * 19)
      if (kind === 0) world.comeAlive(pid, id, cwd)
      else if (kind === 1) world.die(pid, true)
      else if (kind === 2) world.die(pid, false)
      else if (kind === 3) {
        world.append(id, cwd)
        if (next() < 0.5) world.signals.set(id, claims())
      } else if (kind === 4) world.forgetTranscript(id, cwd)
      else if (kind === 5) world.transcript(id, cwd, next() * 10 * HOUR, next() < 0.2)
      else if (kind === 6) both(project.id, { op: 'keep', id: nodeId, keep: next() < 0.3 }, 'screen')
      else if (kind === 7) both(project.id, { op: 'touch', id: nodeId }, 'screen')
      else if (kind === 8) both(project.id, { op: 'restore', ids: [nodeId] }, 'screen')
      else if (kind === 9) finishTicket(world, 1 + Math.floor(next() * 3), pick(['open', 'done']))
      else if (kind === 10) world.stored.set(project.id, [...(world.stored.get(project.id) ?? []).filter((binding) => binding.sessionId !== id), ...(next() < 0.7 ? [bound(id, 1 + Math.floor(next() * 3))] : [])])
      else if (kind === 11) {
        if (real) await realWorktrees()
        else world.worktrees.set(project.path, next() < 0.6 ? [outside[world.projects.indexOf(project)]!] : [])
      } else if (kind === 12) {
        if (next() < 0.5) world.running.add(id)
        else world.running.clear()
      } else if (kind === 13 && next() < 0.2) world.settings = { idleMs: pick([null, 6 * HOUR, 24 * HOUR]), ticketDone: next() < 0.8 }
      else if (kind === 14 && !real) world.gitFails = next() < 0.2
      else if (kind === 15 && subjects.length < 10 * projects) add(Math.floor(next() * projects))
      else if (kind === 16) {
        // The Session goes on in another folder: outside the Project, or back in it.
        world.die(pid, true)
        world.comeAlive(pid, id, pick([join(base, 'elsewhere'), cwd, project.path]))
      } else if (kind === 17) world.reuse(pid)
      else if (kind === 18) {
        if (next() < 0.5) world.unwatched.add(project.id)
        else world.unwatched.delete(project.id)
      }
    }
    const state = ({ store }: Machine) => world.projects.map(({ id }) => store.get(id).layout.nodes.map((each) => [each.id, each.archived === undefined || each.archived === null ? null : { at: each.archived.at, rule: each.archived.rule }, each.touchedAt ?? null, each.x, each.y]))
    let archived = 0
    let restored = 0
    for (let n = 0; n < ticks; n += 1) {
      world.now += ARCHIVE_TICK_MS
      if (real && n % 8 === 4) await realWorktrees()
      if (next() < changes) await change()
      const before = state(old).flat()
      for (const { archiver } of [fresh, old]) await archiver.runAll()
      const after = state(old).flat()
      archived += after.filter((each, at) => each[1] !== null && before[at]![1] === null).length
      restored += after.filter((each, at) => each[1] === null && before[at]![1] !== null).length
      expect(state(fresh), `seed ${seed}, tick ${n}`).toEqual(state(old))
    }
    console.info(`[archive] seed ${seed}: ${archived} archived, ${restored} restored by a tick; ${fresh.walks.length} runs of ${old.walks.length}`)
    return { archived, restored, runs: fresh.walks.length, oldRuns: old.walks.length }
  }

  it.each([1, 2, 3])('a timeline of random changes, seed %i: after every tick the Layouts are the same, with far fewer runs', async (seed) => {
    const { archived, restored, runs, oldRuns } = await timeline(seed, { projects: 3, ticks: 130, changes: 0.5 })
    expect(archived).toBeGreaterThan(5)
    expect(restored).toBeGreaterThan(0)
    expect(runs).toBeLessThan(oldRuns * 0.8)
  })

  it('a timeline with a git repository, its worktrees listed by git and kept as in the app', async () => {
    const { archived, runs, oldRuns } = await timeline(11, { projects: 2, ticks: 60, changes: 0.5, real: true })
    expect(archived).toBeGreaterThan(2)
    expect(runs).toBeLessThan(oldRuns)
  })
})
