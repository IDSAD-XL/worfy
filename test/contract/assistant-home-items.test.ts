// One Assistant for two Linked machines: the items of both in one list, and a mark on an item of the other Machine, which
// may fail (worfy-assistant-home ticket 02; ADR-0129). The Assistant works on the Mac, the home; the PC serves the items of
// its Projects through the real link adapter (src/main/link/ipc-adapter.ts) and the real handlers
// (src/main/ipc/assistant-home.ts). Each Machine has its own attention core, duties and section over a temporary folder.
//
// No network: a call goes straight into the adapter, as a frame of the connection would, and the wire between the two is
// cut, or loses an answer, when a test says so. The clock is the test's; a test waits for a state, never for a time.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { Duties } from '../../src/main/assistant/duties/duties'
import { assistantMemoryPath, memoryFileStore } from '../../src/main/assistant/duties/memory'
import { NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import { digestOf, idOn, isForeign } from '../../src/main/assistant/home/ids'
import { joinedCore, joinedProjects } from '../../src/main/assistant/home/joined-core'
import { CHANGED_MEANWHILE, PartnerItems, READ_SPACING_MS, type PartnerFile } from '../../src/main/assistant/home/partner-items'
import { isHomeHere, type HomeRecord } from '../../src/main/assistant/home/record'
import { ProposalBook } from '../../src/main/assistant/proposals/book'
import { memoryWakeStore, WakePlanner, type AssistantWake } from '../../src/main/assistant/wake/planner'
import { AssistantNotices } from '../../src/main/assistant/window/notices'
import { LinkedWaits } from '../../src/main/assistant/window/linked'
import { memoryWindowState, type WindowStateStore } from '../../src/main/assistant/window/store'
import { AssistantWindow, ITEM_GONE, MARK_ON_ITS_WAY, MarkLost, WAKE_RETRY_MS } from '../../src/main/assistant/window/view'
import { assistantHandlers } from '../../src/main/ipc/assistant'
import { assistantHomeHandlers, NOT_READ_THERE } from '../../src/main/ipc/assistant-home'
import { createLinkIpc, LinkPeer } from '../../src/main/link/ipc-adapter'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import { ITEM_LINE_MAX, type AttentionEvent, type AttentionItem, type AttentionState } from '../../src/shared/assistant/attention'
import type { ProjectRule } from '../../src/shared/assistant/duties'
import type { PartnerItemsAnswer } from '../../src/shared/ipc/assistant-home'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { noAnswer } from '../../src/shared/ipc/linked'
import { BY_HAND, leaks, maskedSessions, TOKEN } from '../masked-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/', getVersion: () => '0.0.0' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  webContents: { fromId: () => undefined },
  Notification: class {
    static isSupported = () => false
  },
}))

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-home-items-'))
afterAll(() => removeTestTree(temp))

const [MAC, PC, LAPTOP] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
/** A Project of each Machine under one id: the same folder path on both. */
const SHOP = 'shop-0a1b2c3d'
/** One of the PC alone. */
const DOCS = 'docs-9a8b7c6d'
/** The Demo project of the PC: it never leaves it. */
const DEMO = 'demo-5e6f7a8b'
const MIN = 60_000
const HOUR = 60 * MIN
/** A Tuesday, inside the work hours. */
const T0 = Date.parse('2026-11-24T10:00:00Z')
const WORK = { days: ['mon', 'tue', 'wed', 'thu', 'fri'] as ('mon' | 'tue' | 'wed' | 'thu' | 'fri')[], windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: 'UTC' }

interface Clock {
  now: number
}
interface OwnProject {
  id: string
  name: string
  path: string
  localOnly?: true
}

/** A Machine: its Projects in real folders, its attention core and what it keeps of the pair. */
function machineOf(id: string, name: string, clock: Clock, projects: { id: string; name: string; localOnly?: true }[]) {
  const dir = mkdtempSync(join(temp, `${name}-`))
  const own: OwnProject[] = projects.map((project) => ({ ...project, path: join(dir, project.name) }))
  for (const project of own) mkdirSync(project.path)
  const now = (): number => clock.now
  const machine = {
    id,
    name,
    dir,
    now,
    projects: own,
    record: null as HomeRecord | null,
    core: new AttentionCore({
      now,
      store: attentionFileStore(attentionPaths((project) => join(dir, 'data', project), join(dir, 'data'))),
      projects: () => own.map((project) => project.id),
      dutyOf: (event) => new Duties({ now, store: { read: () => undefined, write: () => undefined } }).dutyOf(event),
      settings: () => ({ timeZone: 'UTC' }),
    }),
    /** The state of an item of this Machine. */
    stateOf: (itemId: string): AttentionState | undefined => [null, ...own.map((project) => project.id)].flatMap((scope) => machine.core.items(scope)).find((item) => item.id === itemId)?.state,
  }
  return machine
}
type Machine = ReturnType<typeof machineOf>

/** The section of `machine` over `core`; the Assistant runs, so that its duties count. */
function sectionOf(machine: Machine, extra: Partial<ConstructorParameters<typeof AssistantWindow>[0]>, duties: Duties, store: WindowStateStore) {
  return new AssistantWindow({
    now: machine.now,
    core: () => machine.core,
    duties,
    projects: () => machine.projects,
    proposals: new ProposalBook({ now: machine.now, id: () => 'p-1' }),
    journal: () => [],
    usage: () => ({ today: 0, week: 0, shares: [] }),
    workHours: () => WORK,
    store,
    assistant: () => ({ userMessage: () => null, newChat: () => undefined, tell: () => undefined, compacting: () => false }),
    nodeOf: () => null,
    start: () => ({ nodeId: 'n', sessionId: 's' }),
    elsewhere: () => machine.record !== null && !isHomeHere(machine.record),
    ...extra,
  })
}

/** What the PC serves its pair with. */
interface Served {
  rules: Map<string, ProjectRule[] | Error>
  journal: ActionJournalLine[]
  /** Whether the attention core of the PC runs. */
  running: boolean
  /** The Projects whose items cannot be read there now. */
  unreadable: Set<string>
  masking: ReturnType<typeof maskedSessions>
  projectsChanged: Set<() => void>
}

/** The wire from the Mac to the PC: one connection, its access level, and what a test does to it. */
class Wire {
  online = false
  epoch = 0
  level: AccessLevel = 'all'
  /** The calls that reached the PC, or were lost on the way. */
  readonly calls: string[] = []
  /** Why the PC refused calls. */
  readonly refusals: string[] = []
  /** What becomes of the next mark: its answer is lost after it was made, or it never arrives. */
  loseNextMark: 'answer' | 'request' | null = null
  /** Holds the answer of the next read of the items until it is let go. */
  hold: Promise<void> | null = null
  private peer: LinkPeer | null = null
  onEvent: () => void = () => undefined
  onChanged: () => void = () => undefined

  constructor(private readonly adapter: Awaited<ReturnType<typeof createLinkIpc>>) {}

  peerOf(machineId: string, level: AccessLevel, push: () => void = () => undefined): LinkPeer {
    const peer = new LinkPeer({ machineId, describe: () => machineId, push, local: () => ({ id: PC, name: 'PC', protocol: 1, build: 'test' }), warn: () => undefined })
    peer.setAccess(level)
    return peer
  }

  connect(): void {
    this.epoch += 1
    this.online = true
    this.peer = this.peerOf(MAC, this.level, () => this.onEvent())
    this.onChanged()
  }

  drop(): void {
    this.online = false
    this.peer?.close()
    this.onChanged()
  }

  /** The person changed the access the PC gives the Mac: turned off, the epoch stays (RemoteCalls.setLevel). */
  setLevel(level: AccessLevel): void {
    this.level = level
    this.peer?.setAccess(level)
    if (level !== 'off') this.epoch += 1
    this.onChanged()
  }

  async call(channel: string, input?: unknown): Promise<IpcResult<unknown>> {
    this.calls.push(channel)
    const { peer, hold } = this
    if (!this.online || peer === null) return { ok: false, error: `${channel}: PC is unreachable` }
    if (channel === 'assistantHome.mark' && this.loseNextMark !== null) {
      const lost = this.loseNextMark
      this.loseNextMark = null
      if (lost === 'answer') await this.adapter.call(peer, channel, input, 'PC')
      return { ok: false, error: noAnswer(channel, 'PC') }
    }
    const answer = await this.adapter.call(peer, channel, input, 'PC')
    if (!answer.ok) this.refusals.push(answer.error)
    if (channel === 'assistantHome.items' && hold !== null) {
      this.hold = null
      await hold
    }
    return answer
  }

  marks(): number {
    return this.calls.filter((channel) => channel === 'assistantHome.mark').length
  }

  reads(): number {
    return this.calls.filter((channel) => channel === 'assistantHome.items').length
  }
}

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

/** The pair: the Assistant works on the Mac. The wire is not connected yet. */
async function pair() {
  const clock: Clock = { now: T0 }
  const mac = machineOf(MAC, 'Mac', clock, [{ id: SHOP, name: 'shop' }])
  const pc = machineOf(PC, 'PC', clock, [{ id: SHOP, name: 'shop' }, { id: DOCS, name: 'docs' }, { id: DEMO, name: 'demo', localOnly: true }])
  mac.record = { partner: PC, home: MAC, on: true, version: 1 }
  pc.record = { partner: MAC, home: MAC, on: true, version: 1 }

  const served: Served = { rules: new Map(), journal: [], running: true, unreadable: new Set(), masking: maskedSessions(pc.dir), projectsChanged: new Set() }
  const pcDuties = new Duties({ now: pc.now, store: memoryFileStore(assistantMemoryPath(pc.dir)), projects: () => pc.projects.map((project) => project.id) })
  const pcSection = sectionOf(pc, {}, pcDuties, memoryWindowState())
  const adapter = await createLinkIpc({
    modules: {
      './assistant.ts': () => Promise.resolve(assistantHandlers(() => pcSection, undefined, undefined, undefined, () => served.masking.sessions)),
      './assistant-home.ts': () =>
        Promise.resolve(
          assistantHomeHandlers({
            now: pc.now,
            record: () => pc.record,
            servesPair: () => true,
            core: () =>
              served.running
                ? {
                    items: (scope) => {
                      if (scope !== null && served.unreadable.has(scope)) throw new Error('EACCES: permission denied')
                      return pc.core.items(scope)
                    },
                    mark: (scope, id, state) => pc.core.mark(scope, id, state),
                    close: (scope, id, by) => pc.core.close(scope, id, by),
                    subscribe: (listener) => pc.core.subscribe(listener),
                  }
                : null,
            projects: () => pc.projects,
            followProjects: (listener) => {
              served.projectsChanged.add(listener)
              return () => served.projectsChanged.delete(listener)
            },
            rules: (project) => {
              const rules = served.rules.get(project) ?? []
              if (rules instanceof Error) throw rules
              return rules
            },
            journal: () => served.journal,
            followJournal: () => () => undefined,
            sessions: () => served.masking.sessions,
            siteOf: (item) => (item.source === 'jira' ? 'acme.atlassian.net' : null),
          }),
        ),
    },
    isLinked: () => true,
  })
  const wire = new Wire(adapter)
  /** What the section of the Mac wrote to the log. */
  const said: string[] = []

  // What outlives a restart of worfy on the Mac.
  const files = { partner: null as PartnerFile | null, window: memoryWindowState(), wake: memoryWakeStore() }

  /** worfy starts on the Mac, wired as the app wires it (src/main/assistant/home/joined-app.ts, ../wake/app.ts). */
  const start = (later: (run: () => void, ms: number) => () => void = (run) => {
    const timer = setTimeout(run, 0)
    return () => clearTimeout(timer)
  }) => {
    const partner = new PartnerItems({
      partner: () => (mac.record !== null && isHomeHere(mac.record) ? mac.record.partner : null),
      link: () => ({ name: 'PC', online: wire.online, refuses: wire.level === 'off', epoch: wire.epoch }),
      call: (_machine, channel, input) => wire.call(channel, input),
      store: { read: () => structuredClone(files.partner), write: (file) => void (files.partner = structuredClone(file)) },
      later,
      log: () => undefined,
    })
    wire.onEvent = () => partner.changedThere(PC)
    wire.onChanged = () => partner.look()
    const core = joinedCore(mac.core, partner)
    const projects = () => joinedProjects(mac.projects, partner)
    const duties = new Duties({
      now: mac.now,
      store: memoryFileStore(assistantMemoryPath(mac.dir)),
      projects: () => projects().map((project) => project.id),
      away: (id) => partner.away(id),
      projectRules: (id) => (isForeign(id) ? partner.rules(id) : []),
    })
    const items = (): AttentionItem[] => [null, ...projects().map((project) => project.id)].flatMap((scope) => core.items(scope))
    const section = sectionOf(mac, { core: () => core, projects, log: (message) => void said.push(message) }, duties, files.window)
    stops.push(section.watch())
    const planner = new WakePlanner({ now: mac.now, items, visible: (each) => duties.visible(each), away: (id) => partner.away(id), workHours: () => WORK, limits: () => ({ windows: {} }), ledger: { automaticWakesToday: () => 0, noteWake: () => undefined }, store: files.wake })
    partner.look()
    return { partner, core, duties, section, planner, projects, items, find: (id: string) => items().find((item) => item.id === id) }
  }
  const home = start()
  return { clock, mac, pc, pcSection, served, adapter, wire, said, files, start, ...home }
}

const question = (session: string, over: Partial<AttentionEvent> = {}): AttentionEvent => ({
  source: 'session',
  id: `${session}:question`,
  revision: 'r-1',
  projectId: DOCS,
  at: T0 - HOUR,
  subject: { kind: 'session', id: session, label: `docs ${session}` },
  kind: 'question',
  text: `Asks: ${session}?`,
  ...over,
})

/** An urgent item. */
const stoppedRun = (): AttentionEvent => ({ source: 'autopilot', id: 'run-1:stopped', revision: '1', projectId: DOCS, at: T0 - HOUR, subject: { kind: 'run', id: 'run-1', label: 'Autopilot · docs' }, kind: 'run-stopped', text: 'The Run stopped' })

/** The PC has an item, the Mac is connected and shows it. */
async function pairWithItem() {
  const world = await pair()
  const own = world.pc.core.ingest(question('sess-1'))!
  const id = idOn(PC, digestOf(own.id))
  world.wire.connect()
  await vi.waitFor(() => expect(world.section.view().items.map((item) => item.id)).toEqual([id]))
  return { ...world, own, id, snoozes: () => world.files.window.read().snoozes }
}

/** What there is no way back from, as the Mac keeps it: the counters of its duties and its section's file. */
const kept = (world: Awaited<ReturnType<typeof pairWithItem>>) => ({ duties: world.duties.look([], { countShown: false }).duties.map((duty) => [duty.id, duty.counters]), window: world.files.window.read() })

describe('the items of both Machines in one list', () => {
  it('stand beside each other, each under its own Project, also when both Machines have one of the same id', async () => {
    const world = await pairWithItem()
    const same = question('sess-1', { projectId: SHOP })
    world.mac.core.ingest(same)
    world.pc.core.ingest(same)
    await vi.waitFor(() => expect(world.section.view().items).toHaveLength(3))
    const view = world.section.view()
    expect(view.items.map((item) => item.projectId).sort()).toEqual([idOn(PC, DOCS), idOn(PC, SHOP), SHOP].sort())
    expect(new Set(view.items.map((item) => item.id)).size).toBe(3)
    expect(world.projects()).toEqual([
      { id: SHOP, name: 'shop', path: world.mac.projects[0]!.path },
      { id: idOn(PC, SHOP), name: 'shop', path: null, machine: 'PC' },
      { id: idOn(PC, DOCS), name: 'docs', path: null, machine: 'PC' },
    ])
    // The items of the PC are not this Machine's to give on, nor its Projects to start a Session in.
    expect(world.section.waiting()).toMatchObject({ projects: [{ id: SHOP }], items: [{ projectId: SHOP }] })
    expect(() => world.section.start({ projectId: idOn(PC, DOCS), text: 'go', itemId: null, proposalId: null })).toThrow(/only in a Project of this Machine/u)
  })

  it("a rule of the PC's Project is a duty on the Mac, and stays one while the PC cannot read its settings", async () => {
    const world = await pair()
    world.served.rules.set(DOCS, [{ id: 'land', title: 'The land is over', when: { task: 'land' }, quietMinutes: 10 }])
    const own = world.pc.core.ingest(question('sess-2', { source: 'rule', duty: `rule:${DOCS}/land`, kind: 'rule' }))!
    world.wire.connect()
    const shown = () => world.section.view().items.map((item) => [item.id, item.duty])
    const expected = [[idOn(PC, digestOf(own.id)), { id: `rule:${idOn(PC, DOCS)}/land`, title: 'The land is over' }]]
    await vi.waitFor(() => expect(shown()).toEqual(expected))
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    world.served.rules.set(DOCS, new Error('the settings cannot be read'))
    world.pc.core.ingest(question('sess-3', { kind: 'turn-end' }))
    await vi.waitFor(() => expect(world.items()).toHaveLength(2))
    expect(shown()).toEqual(expected)
    quiet.mockRestore()
  })

  it('a change there shows here: a new item, one that closed, a Project that came', async () => {
    const world = await pairWithItem()
    world.pc.core.resolve(DOCS, world.own.subject)
    await vi.waitFor(() => expect(world.section.view().items).toEqual([]))
    world.pc.projects.push({ id: 'new-1b2c3d4e', name: 'new', path: join(world.pc.dir, 'new') })
    for (const changed of world.served.projectsChanged) changed()
    await vi.waitFor(() => expect(world.projects().map((project) => project.name)).toContain('new'))
  })

  it('many changes give few reads: one at once, the others together once the pause is over', async () => {
    const pauses: { run: () => void; ms: number }[] = []
    const world = await pair()
    world.start((run, ms) => {
      pauses.push({ run, ms })
      return () => undefined
    })
    world.wire.connect()
    await vi.waitFor(() => expect(world.files.partner).not.toBeNull())
    const before = world.wire.reads()
    for (let n = 0; n < 20; n++) world.pc.core.ingest(question(`many-${n}`))
    expect(world.wire.reads()).toBe(before)
    expect(pauses.map((pause) => pause.ms)).toEqual([READ_SPACING_MS])
    pauses.shift()!.run()
    await vi.waitFor(() => expect(world.files.partner?.snapshot.items).toHaveLength(20))
    expect(world.wire.reads()).toBe(before + 1)
  })

  it('without a connection the items stay, marked, also after a restart; the pair over, they go', async () => {
    const world = await pairWithItem()
    expect(world.section.view().items[0]?.unavailable).toBeUndefined()
    world.wire.drop()
    expect(world.section.view().items).toMatchObject([{ id: world.id, title: 'Asks: sess-1?', unavailable: true }])
    const again = world.start()
    expect(again.section.view().items).toMatchObject([{ id: world.id, unavailable: true }])
    world.wire.connect()
    await vi.waitFor(() => expect(again.section.view().items).toEqual([expect.not.objectContaining({ unavailable: true })]))
    world.mac.record = null
    again.partner.look()
    expect(again.section.view().items).toEqual([])
    expect(world.files.partner).toBeNull()
  })

  it('an urgent item not told of yet gives a system notification once its Machine answers, not from the snapshot', async () => {
    const world = await pairWithItem()
    const urgent = world.pc.core.ingest(stoppedRun())!
    await vi.waitFor(() => expect(world.find(idOn(PC, digestOf(urgent.id)))).toBeDefined())
    world.wire.drop()
    const show = vi.fn()
    const notices = new AssistantNotices({ focused: () => false, show, reveal: () => undefined })
    notices.look(world.section.view())
    expect(show).not.toHaveBeenCalled()
    world.wire.connect()
    await vi.waitFor(() => expect(world.partner.away(world.id)).toBe(false))
    notices.look(world.section.view())
    expect(show).toHaveBeenCalledTimes(1)
  })

  it('while the record of the pair cannot be read, the file stays and nothing is known of the items of another Machine', () => {
    const write = vi.fn()
    const partner = new PartnerItems({ partner: () => undefined, link: () => ({ name: 'PC', online: true, refuses: false, epoch: 1 }), call: () => Promise.reject(new Error('asked')), store: { read: () => ({ partner: PC, snapshot: { readAt: 0, projects: [], items: [], rules: [], journal: [] } }), write } })
    partner.look()
    expect([partner.away(idOn(PC, DOCS)), partner.away(SHOP), partner.projects()]).toEqual([true, false, []])
    expect(write).not.toHaveBeenCalled()
  })

  it('the PC still starting refuses the first read; the one after it is told of each change, until its connection goes', async () => {
    const world = await pair()
    world.served.running = false
    world.wire.connect()
    await vi.waitFor(() => expect(world.wire.refusals).toEqual([expect.stringContaining('still starting')]))
    expect(world.partner.away(idOn(PC, DOCS))).toBe(true)
    world.served.running = true
    world.partner.look()
    await vi.waitFor(() => expect(world.partner.away(idOn(PC, DOCS))).toBe(false))
    world.pc.core.ingest(question('sess-1'))
    await vi.waitFor(() => expect(world.items()).toHaveLength(1))
    expect(world.served.projectsChanged.size).toBe(1)
    world.wire.drop()
    expect(world.served.projectsChanged.size).toBe(0)
  })

  it('a Project the PC cannot read costs its own items alone: the last known stay, marked, wake nobody and lose no Snooze, and are read again a minute later', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const world = await pairWithItem()
    const waits = world.pc.core.ingest(question('sess-4'))!
    await vi.waitFor(() => expect(world.items()).toHaveLength(2), { timeout: ms(10_000) })
    await world.section.snooze(world.id, 'hour')
    world.served.unreadable.add(DOCS)
    const own = world.pc.core.ingest(question('sess-5', { projectId: SHOP }))!
    const [shop, unread] = [own, waits].map((item) => idOn(PC, digestOf(item.id)))
    await vi.waitFor(() => expect(world.find(shop!)).toBeDefined(), { timeout: ms(10_000) })
    expect(world.partner.notRead()).toEqual([idOn(PC, DOCS)])
    expect(world.section.view().items.map((item) => [item.id, item.unavailable === true]).sort()).toEqual([[shop, false], [unread, true]].sort())
    expect([shop!, unread!, world.id, idOn(PC, DOCS), idOn(PC, SHOP), idOn(PC, 'not-known-here')].map((id) => world.partner.away(id))).toEqual([false, true, true, true, false, true])
    world.clock.now += HOUR
    world.section.tick()
    expect(world.snoozes()).toHaveLength(1)
    expect((world.planner.evaluate() as AssistantWake).items.map((item) => item.id)).toEqual([shop])
    await expect(world.section.item(unread!, 'dismiss')).rejects.toThrow(NOT_READ_THERE)
    expect(quiet.mock.calls.filter(([line]) => String(line).includes(`the items of ${DOCS} could not be read`))).toHaveLength(1)
    // Readable again: no event tells of it, the look of each minute does.
    world.served.unreadable.clear()
    world.partner.look()
    await vi.waitFor(() => expect(world.partner.notRead()).toEqual([]), { timeout: ms(10_000) })
    expect([unread!, world.id, idOn(PC, DOCS)].map((id) => world.partner.away(id))).toEqual([false, false, false])
    world.section.tick()
    await vi.waitFor(() => expect(world.pc.stateOf(world.own.id)).toBe('new'), { timeout: ms(10_000) })
    quiet.mockRestore()
  })

  it('a refused read keeps the last items, marked; access given back, they are read again', async () => {
    const world = await pairWithItem()
    world.wire.setLevel('off')
    await vi.waitFor(() => expect(world.section.view().items).toMatchObject([{ id: world.id, unavailable: true }]))
    world.wire.setLevel('read')
    await vi.waitFor(() => expect(world.section.view().items).toEqual([expect.not.objectContaining({ unavailable: true })]))
    // Subscribed anew: a change comes over the new client.
    world.pc.core.ingest(question('sess-2'))
    await vi.waitFor(() => expect(world.section.view().items).toHaveLength(2))
  })
})

describe('a mark on an item of the other Machine', () => {
  it('Snooze, Wake now and Dismiss are made there, and here once they are', async () => {
    const world = await pairWithItem()
    expect(await world.section.snooze(world.id, 'hour')).toBe(T0 + HOUR)
    expect(world.pc.stateOf(world.own.id)).toBe('snoozed')
    expect(world.snoozes()).toEqual([{ itemId: world.id, scope: idOn(PC, DOCS), until: T0 + HOUR, revision: digestOf('r-1') }])
    expect(world.section.view().snoozed).toMatchObject([{ id: world.id, snoozedUntil: T0 + HOUR }])
    await world.section.item(world.id, 'wake')
    expect([world.pc.stateOf(world.own.id), world.snoozes()]).toEqual(['new', []])
    await world.section.item(world.id, 'dismiss')
    expect([world.pc.stateOf(world.own.id), world.section.view().items]).toEqual(['dismissed', []])
    expect(world.duties.look([], { countShown: false }).duties.find((duty) => duty.id === 'waits-for-user')?.counters).toMatchObject({ shown: 1, declined: 1 })
  })

  it('an item in another state there than here stays as it is, and the click says so', async () => {
    const world = await pairWithItem()
    // The news of it has not come yet.
    world.wire.onEvent = () => undefined
    world.pc.core.mark(DOCS, world.own.id, 'dismissed')
    await expect(world.section.snooze(world.id, 'hour')).rejects.toThrow(CHANGED_MEANWHILE)
    expect([world.pc.stateOf(world.own.id), world.snoozes()]).toEqual(['dismissed', []])
    expect(world.find(world.id)?.state).toBe('dismissed')
  })

  it('without a connection Snooze, Wake now and Dismiss say why, and nothing changes', async () => {
    const world = await pairWithItem()
    const other = world.pc.core.ingest(question('sess-2'))!
    const otherId = idOn(PC, digestOf(other.id))
    await vi.waitFor(() => expect(world.find(otherId)).toBeDefined())
    await world.section.snooze(otherId, 'three-hours')
    world.wire.drop()
    const before = kept(world)
    for (const click of [() => world.section.snooze(world.id, 'hour'), () => world.section.snooze(otherId, 'hour'), () => world.section.item(world.id, 'dismiss'), () => world.section.item(otherId, 'wake')]) await expect(click()).rejects.toThrow('PC is offline')
    expect(kept(world)).toEqual(before)
    expect([world.find(world.id)?.state, world.find(otherId)?.state]).toEqual(['new', 'snoozed'])
    expect([world.pc.stateOf(world.own.id), world.pc.stateOf(other.id)]).toEqual(['new', 'snoozed'])
    // Open opens all the same.
    expect(world.section.item(world.id, 'open')).toBeUndefined()
  })

  it.each([
    ['made', 'answer', 'snoozed'],
    ['not made', 'request', 'new'],
  ] as const)('the answer to a Snooze is lost, and it was %s: the first items read after it decide', async (_made, lose, state) => {
    const world = await pairWithItem()
    world.wire.loseNextMark = lose
    let letGo: () => void = () => undefined
    world.wire.hold = new Promise((resolve) => (letGo = resolve))
    await expect(world.section.snooze(world.id, 'hour')).rejects.toThrow(MarkLost)
    // Not known yet: the Snooze is kept, whatever the clock and the changes say, and the item is not as it was read.
    const snooze = { itemId: world.id, scope: idOn(PC, DOCS), until: T0 + HOUR, revision: digestOf('r-1') }
    for (let n = 0; n < 3; n++) world.section.tick()
    expect(world.snoozes()).toEqual([{ ...snooze, unconfirmed: true }])
    expect(world.partner.away(world.id)).toBe(true)
    letGo()
    await vi.waitFor(() => expect(world.partner.away(world.id)).toBe(false))
    expect([world.find(world.id)?.state, world.pc.stateOf(world.own.id)]).toEqual([state, state])
    expect(world.snoozes()).toEqual(state === 'snoozed' ? [snooze] : [])
  })

  it('a lost answer outlives a restart of worfy: the Snooze waits for the items, then stays or goes', async () => {
    const world = await pairWithItem()
    world.wire.loseNextMark = 'answer'
    const click = world.section.snooze(world.id, 'hour')
    world.wire.online = false
    await expect(click).rejects.toThrow(MarkLost)
    const again = world.start()
    again.section.tick()
    expect(world.snoozes()).toMatchObject([{ unconfirmed: true }])
    world.wire.connect()
    await vi.waitFor(() => expect(world.snoozes()).toEqual([expect.not.objectContaining({ unconfirmed: true })]))
    expect(world.pc.stateOf(world.own.id)).toBe('snoozed')
  })

  it('a refusal puts back the Snooze the item had', async () => {
    const world = await pairWithItem()
    await world.section.snooze(world.id, 'three-hours')
    const before = world.snoozes()
    world.wire.setLevel('read')
    await vi.waitFor(() => expect(world.partner.away(world.id)).toBe(false))
    await expect(world.section.snooze(world.id, 'hour')).rejects.toThrow(/access is read-only/u)
    expect(world.snoozes()).toEqual(before)
    expect(world.pc.stateOf(world.own.id)).toBe('snoozed')
  })

  it('while the answer to a Snooze is on its way, a look drops nothing of it and a second click waits', async () => {
    const world = await pairWithItem()
    const first = world.section.snooze(world.id, 'hour')
    world.section.tick()
    expect(world.snoozes()).toMatchObject([{ itemId: world.id, unconfirmed: true }])
    expect(() => world.section.item(world.id, 'dismiss')).toThrow(MARK_ON_ITS_WAY)
    expect(() => world.section.snooze(world.id, 'three-hours')).toThrow(MARK_ON_ITS_WAY)
    await first
    expect(world.snoozes()).toMatchObject([{ until: T0 + HOUR }])
    expect(world.wire.marks()).toBe(1)
  })

  it.each([
    ['was confirmed', null],
    ['was made and its answer lost', 'answer'],
  ] as const)('a read that began before a Snooze %s and ends after it does not undo it', async (_how, lose) => {
    const world = await pairWithItem()
    let letGo: () => void = () => undefined
    world.wire.hold = new Promise((resolve) => (letGo = resolve))
    const reads = world.wire.reads()
    // Read before the mark, held on the wire: the item is `new` in it.
    world.pc.core.ingest(question('sess-2'))
    await vi.waitFor(() => expect(world.wire.hold).toBeNull())
    world.wire.loseNextMark = lose
    const click = Promise.resolve(world.section.snooze(world.id, 'hour'))
    if (lose === null) await click
    else await expect(click).rejects.toThrow(MarkLost)
    letGo()
    await vi.waitFor(() => expect(world.wire.reads()).toBeGreaterThan(reads + 1))
    await vi.waitFor(() => expect(world.items()).toHaveLength(2))
    expect(world.snoozes()).toHaveLength(1)
    expect([world.find(world.id)?.state, world.pc.stateOf(world.own.id)]).toEqual(['snoozed', 'snoozed'])
  })
})

describe('the end of a Snooze', () => {
  it('that came while there was no connection: kept through every look, and the item waits again once, when there is one', async () => {
    const world = await pairWithItem()
    await world.section.snooze(world.id, 'hour')
    const marked: AttentionState[] = []
    world.pc.core.subscribe(() => void marked.push(world.pc.stateOf(world.own.id)!))
    world.wire.drop()
    const [before, marks] = [world.snoozes(), world.wire.marks()]
    world.clock.now += 2 * HOUR
    for (let n = 0; n < 5; n++) {
      world.clock.now += MIN
      world.section.tick()
    }
    expect(world.snoozes()).toEqual(before)
    expect([world.wire.marks(), world.find(world.id)?.state]).toEqual([marks, 'snoozed'])
    world.wire.connect()
    await vi.waitFor(() => expect(world.snoozes()).toEqual([]))
    for (let n = 0; n < 3; n++) world.section.tick()
    expect([world.pc.stateOf(world.own.id), marked]).toEqual(['new', ['new']])
    expect(world.wire.marks()).toBe(marks + 1)
    expect(world.section.view().items).toMatchObject([{ id: world.id, state: 'new' }])
  })

  it.each([
    ['in a minute', WAKE_RETRY_MS],
    ['at the next look once the clock went back', -HOUR],
  ])('a mark that failed is tried again %s, not at each change; the Snooze stays until it is made', async (_when, later) => {
    const world = await pairWithItem()
    await world.section.snooze(world.id, 'hour')
    world.wire.setLevel('read')
    await vi.waitFor(() => expect(world.partner.away(world.id)).toBe(false))
    const marks = world.wire.marks()
    world.clock.now += 2 * HOUR
    world.section.tick()
    await vi.waitFor(() => expect(world.wire.marks()).toBe(marks + 1))
    await vi.waitFor(() => expect(world.said).toEqual([expect.stringMatching(/not woken/u)]))
    for (let n = 0; n < 3; n++) world.mac.core.ingest(question(`own-${n}`, { projectId: SHOP }))
    expect([world.wire.marks(), world.snoozes()]).toEqual([marks + 1, [expect.objectContaining({ itemId: world.id })]])
    world.wire.setLevel('all')
    await vi.waitFor(() => expect(world.partner.away(world.id)).toBe(false))
    world.clock.now += later
    world.section.tick()
    await vi.waitFor(() => expect(world.snoozes()).toEqual([]))
    expect(world.pc.stateOf(world.own.id)).toBe('new')
  })

  it('until it changes: the item changed there, and waits again', async () => {
    const world = await pairWithItem()
    await world.section.snooze(world.id, 'change')
    world.section.tick()
    expect(world.pc.stateOf(world.own.id)).toBe('snoozed')
    world.pc.core.ingest(question('sess-1', { revision: 'r-2' }))
    await vi.waitFor(() => expect(world.pc.stateOf(world.own.id)).toBe('new'))
    await vi.waitFor(() => expect(world.snoozes()).toEqual([]))
  })

  it('an item snoozed without a Snooze waits again, here and there; the PC, where the Assistant does not work, leaves its own alone', async () => {
    const world = await pair()
    const own = world.mac.core.ingest(question('own-1', { projectId: SHOP }))!
    const far = world.pc.core.ingest(question('sess-1'))!
    // Snoozed before the two shared one Assistant: the Snooze was in the file of the PC, put aside since.
    world.pc.core.mark(DOCS, far.id, 'snoozed')
    stops.push(world.pcSection.watch())
    for (let n = 0; n < 3; n++) world.pcSection.tick()
    world.pc.core.ingest(question('sess-2'))
    expect(world.pc.stateOf(far.id)).toBe('snoozed')
    world.mac.core.mark(SHOP, own.id, 'snoozed')
    expect(world.mac.stateOf(own.id)).toBe('new')
    world.wire.connect()
    await vi.waitFor(() => expect(world.pc.stateOf(far.id)).toBe('new'))
    // The pair over, each keeps its own again.
    world.pc.record = null
    world.pc.core.mark(DOCS, far.id, 'snoozed')
    expect(world.pc.stateOf(far.id)).toBe('new')
  })
})

describe('a connection that breaks off and comes back', () => {
  const wakeOf = (decision: ReturnType<WakePlanner['evaluate']>): string[] | null => (decision?.type === 'wake' ? (decision as AssistantWake).items.map((item) => item.id) : null)

  it('the items known before wake no model and keep the marks of the card and the notices; a new one wakes it once', async () => {
    const world = await pairWithItem()
    const urgent = world.pc.core.ingest(stoppedRun())!
    const urgentId = idOn(PC, digestOf(urgent.id))
    await vi.waitFor(() => expect(world.find(urgentId)).toBeDefined())
    const told = vi.fn()
    const notices = new AssistantNotices({ focused: () => false, show: told, reveal: () => undefined, told: { read: () => world.section.noticed(), write: (ids) => world.section.keepNoticed(ids) } })
    notices.look(world.section.view())
    expect(told).toHaveBeenCalledTimes(1)
    const woke = world.planner.evaluate()
    expect(wakeOf(woke)?.sort()).toEqual([urgentId, world.id].sort())
    world.planner.settle((woke as AssistantWake).id, { answered: true })
    world.section.cardClosed([{ id: world.id }, { id: urgentId }])

    // Restarted without the PC, and with it: what the Mac does meanwhile cleans nothing away.
    world.wire.drop()
    const later = world.start()
    world.clock.now += 2 * HOUR
    const own = world.mac.core.ingest(question('own-1', { projectId: SHOP, at: world.clock.now - 20 * MIN }))!
    expect(later.planner.evaluate()).toBeNull()
    world.clock.now += 20 * MIN
    expect(wakeOf(later.planner.evaluate())).toEqual([own.id])
    later.section.cardClosed([{ id: own.id }])
    later.section.keepNoticed([own.id])
    world.wire.connect()
    await vi.waitFor(() => expect(later.partner.away(world.id)).toBe(false))
    expect(later.section.view().items.map((item) => [item.id, item.cardSeen])).toEqual(expect.arrayContaining([[world.id, true], [urgentId, true], [own.id, true]]))
    new AssistantNotices({ focused: () => false, show: told, reveal: () => undefined, told: { read: () => later.section.noticed(), write: (ids) => later.section.keepNoticed(ids) } }).look(later.section.view())
    expect(told).toHaveBeenCalledTimes(1)
    world.clock.now += 2 * HOUR
    expect(later.planner.evaluate()).toBeNull()

    const fresh = world.pc.core.ingest(question('sess-new', { at: world.clock.now }))!
    await vi.waitFor(() => expect(later.find(idOn(PC, digestOf(fresh.id)))).toBeDefined())
    expect(later.planner.evaluate()).toBeNull()
    world.clock.now += 20 * MIN
    expect(wakeOf(later.planner.evaluate())).toEqual([idOn(PC, digestOf(fresh.id))])
    world.clock.now += 2 * HOUR
    expect(later.planner.evaluate()).toBeNull()
  })

  it('a new home that has not read the other Machine yet keeps what it knows of its items, and wakes nobody for them', async () => {
    const world = await pairWithItem()
    await world.section.snooze(world.id, 'three-hours')
    const other = idOn(PC, 'a'.repeat(24))
    world.section.cardClosed([{ id: world.id }])
    world.section.keepNoticed([world.id])
    const wake = { since: T0 - HOUR, delivered: { [world.id]: 1, [other]: 1 }, escalated: [world.id], lastWakeAt: T0 - 2 * HOUR, morningDay: '2026-11-24', pendingSince: { [world.id]: T0 - HOUR } }
    world.files.wake.write(wake)
    world.wire.drop()
    // As after a move here: the files moved, a snapshot did not.
    world.files.partner = null
    const moved = world.start()
    moved.section.tick()
    moved.section.cardClosed([])
    moved.section.keepNoticed([])
    expect(moved.planner.evaluate()).toBeNull()
    moved.planner.userMessage()
    expect(world.files.wake.read()).toMatchObject({ delivered: wake.delivered, escalated: wake.escalated, pendingSince: wake.pendingSince })
    expect(world.files.window.read()).toMatchObject({ snoozes: [{ itemId: world.id }], card: { told: { [world.id]: { events: 1 } } }, notices: { told: [world.id] } })
    // Read, what is there no more goes.
    world.wire.connect()
    await vi.waitFor(() => expect(moved.partner.away(other)).toBe(false))
    moved.planner.userMessage()
    expect(world.files.wake.read()?.delivered).toEqual({ [world.id]: 1 })
    expect(world.snoozes()).toHaveLength(1)
  })

  it('the Assistant goes to the PC and comes back over the same connection: its Snoozes stay, and what woke it before wakes it no more', async () => {
    const world = await pairWithItem()
    const other = world.pc.core.ingest(question('sess-2'))!
    await vi.waitFor(() => expect(world.items()).toHaveLength(2))
    world.clock.now += 20 * MIN
    expect(wakeOf(world.planner.evaluate())).toHaveLength(2)
    await world.section.snooze(world.id, 'three-hours')
    const { epoch } = world.wire
    world.mac.record = { ...world.mac.record!, home: PC, version: 2 }
    world.partner.look()
    // While it is there: the PC changed an item, and the Mac did not hear of it.
    world.pc.core.ingest(question('sess-3', { at: T0 }))
    world.mac.record = { ...world.mac.record, home: MAC, version: 3 }
    world.section.tick()
    world.clock.now += 2 * HOUR
    expect([world.snoozes().length, world.planner.evaluate()]).toEqual([1, null])
    world.partner.look()
    await vi.waitFor(() => expect(world.items()).toHaveLength(3))
    world.section.tick()
    expect([world.wire.epoch, world.snoozes()]).toEqual([epoch, [expect.objectContaining({ itemId: world.id })]])
    const woken = wakeOf(world.planner.evaluate())
    expect(woken).toHaveLength(1)
    expect(woken).not.toContain(idOn(PC, digestOf(other.id)))
  })

  it('a duty narrowed to a Project of the PC does not cover all of them while the PC is not known yet', async () => {
    const world = await pairWithItem()
    world.duties.configure('waits-for-user', { projects: [idOn(PC, DOCS)] })
    world.wire.drop()
    world.files.partner = null
    const moved = world.start()
    world.mac.core.ingest(question('own-1', { projectId: SHOP }))
    expect(moved.section.view().items).toEqual([])
  })
})

describe('what leaves the other Machine', () => {
  const answerOf = async (world: Awaited<ReturnType<typeof pair>>): Promise<PartnerItemsAnswer> => {
    const answer = await world.adapter.call(world.wire.peerOf(MAC, 'read'), 'assistantHome.items', undefined, 'PC')
    if (!answer.ok) throw new Error(answer.error)
    return answer.value as PartnerItemsAnswer
  }

  it('no Project local to it, no item of no Project, no raw id of an item and no revision', async () => {
    const world = await pair()
    const raw = 'a text of the source'
    world.pc.core.ingest(question('sess-1', { revision: `fail\0${raw}` }))
    world.pc.core.ingest(question('demo-1', { projectId: DEMO }))
    world.pc.core.ingest({ source: 'limits', id: 'five_hour', revision: '1', projectId: null, subject: { kind: 'limit', id: 'five_hour', label: 'five_hour' }, kind: 'limit-reached', text: 'Limits: five_hour reached' })
    world.pc.core.ingest(
      question('m', {
        source: 'slack',
        id: raw,
        subject: { kind: 'message', id: raw, label: 'Kim' },
        kind: 'message',
        message: { source: 'slack', id: raw, author: 'Kim', at: '2026-11-24T09:00:00Z', url: 'https://example.com/m', concernsUser: true, urgent: false, project: null, ticket: null },
      }),
    )
    world.pc.core.expect({ id: raw, source: 'session', projectId: SHOP, subject: { kind: 'session', id: 'sess-9', label: 's' }, kind: 'quiet', text: 'quiet', revision: raw, quietMs: 0 })
    world.pc.core.tick()
    const line = (item: string, projectId: string | null): ActionJournalLine => ({ at: T0, action: 'wake-orchestrator', by: 'main', item, duty: null, projectId, itemKind: 'question', itemText: 'Asks', mode: 'self', sessionId: null, outcome: 'done' })
    const items = [DOCS, SHOP].flatMap((project) => world.pc.core.items(project))
    world.served.journal = [...items.map((item) => line(item.id, item.projectId)), line(`${DEMO}|x`, DEMO), line('machine|limit', null), { ...line(items[0]!.id, DOCS), at: T0 - 15 * 24 * HOUR }]
    const answer = await answerOf(world)
    expect(answer.projects).toEqual([{ id: SHOP, name: 'shop' }, { id: DOCS, name: 'docs' }])
    expect(answer.items.map((item) => item.projectId).sort()).toEqual([DOCS, DOCS, SHOP])
    expect(answer.journal.map((each) => each.item)).toEqual(items.map((item) => digestOf(item.id)))
    const sent = JSON.stringify(answer)
    for (const secret of [raw, ...items.flatMap((item) => [item.id, ...(item.condition === undefined ? [] : [item.condition])]), DEMO, 'five_hour']) expect(sent).not.toContain(JSON.stringify(secret).slice(1, -1))
    expect(answer.items.map((item) => item.revision)).toEqual([...world.pc.core.items(SHOP), ...world.pc.core.items(DOCS)].map((item) => digestOf(item.revision)))
  })

  it('a Project whose items cannot be read there: named, and the others are there; a mark on an item of the others is made', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const world = await pair()
    const [shop] = [world.pc.core.ingest(question('sess-1', { projectId: SHOP }))!, world.pc.core.ingest(question('sess-2'))!]
    expect(await answerOf(world)).not.toHaveProperty('notRead')
    world.served.unreadable = new Set([DOCS, DEMO])
    const answer = await answerOf(world)
    expect([answer.projects.map((project) => project.id), answer.notRead, answer.items.map((item) => item.id)]).toEqual([[SHOP, DOCS], [DOCS], [digestOf(shop!.id)]])
    expect(await world.adapter.call(world.wire.peerOf(MAC, 'all'), 'assistantHome.mark', { itemId: digestOf(shop!.id), from: 'new', to: 'dismissed' }, 'PC')).toEqual({ ok: true, value: { state: 'dismissed' } })
    quiet.mockRestore()
  })

  it('the name of the Jira site of an item, when this Machine shows it (worfy-polish 564)', async () => {
    const world = await pair()
    const id = 'jira:cloud-a:ST-1#created'
    world.pc.core.ingest(question('m', { source: 'jira', id, subject: { kind: 'message', id, label: 'Kim' }, kind: 'message', message: { source: 'jira', id: 'ST-1#created', author: 'Kim', at: '2026-11-24T09:00:00Z', url: 'https://acme.atlassian.net/browse/ST-1', concernsUser: true, urgent: false, project: null, ticket: 'ST-1' } }))
    world.pc.core.ingest(question('sess-1'))
    expect((await answerOf(world)).items.map((item) => item.message?.site)).toEqual(['acme.atlassian.net', undefined])
  })

  it('every text with a placeholder in place of what Masking hides: by the Session, by the Project, and split by the cut of a line', async () => {
    const world = await pair()
    const docs = world.pc.projects.find((project) => project.id === DOCS)!
    world.served.masking.add('sess-1', docs.path)
    // The token begins right before the cut: what stands of it in the line is no token any more.
    const whole = `Asks: ${'x'.repeat(ITEM_LINE_MAX - 20)} ${TOKEN} ${'y'.repeat(50)}`
    const split = `${whole.slice(0, ITEM_LINE_MAX - 1)}…`
    expect(split).toContain(TOKEN.slice(0, 12))
    const own = world.pc.core.ingest(question('sess-1', { text: split, whole, subject: { kind: 'session', id: 'sess-1', label: `about ${BY_HAND}` } }))!
    world.pc.core.ingest(
      question('m', {
        source: 'slack',
        subject: { kind: 'message', id: 'm-1', label: `Kim ${TOKEN}` },
        kind: 'message',
        text: `the key is ${TOKEN}`,
        pr: { repo: 'acme/docs', number: 7, title: `Use ${TOKEN}` },
        message: { source: 'slack', id: 'm-1', author: `Kim ${TOKEN}`, at: '2026-11-24T09:00:00Z', url: `https://example.com/?k=${TOKEN}`, concernsUser: true, urgent: false, project: TOKEN, ticket: TOKEN },
      }),
    )
    const closed = world.pc.core.ingest(question('sess-2', { text: 'done' }))!
    world.pc.core.close(DOCS, closed.id, { by: 'assistant', why: `read ${TOKEN}` })
    world.served.rules.set(DOCS, [
      { id: 'one', title: `After ${TOKEN}`, when: { task: TOKEN }, quietMinutes: 1 },
      { id: 'two', title: 'Two', when: { item: { text: TOKEN } }, quietMinutes: 1 },
    ])
    const line: ActionJournalLine = { at: T0, action: 'continue-session', by: 'main', item: own.id, duty: null, projectId: DOCS, itemKind: 'question', itemText: split, mode: 'self', sessionId: 'sess-1', outcome: 'done', text: `go on with ${BY_HAND}`, detail: `sent ${TOKEN}` }
    // The second is of an item that is gone: what its line was cut from is gone too.
    world.served.journal = [line, { ...line, item: `${DOCS}|session|sess-1|question|1`, itemText: `${split.slice(0, -2)}z…` }]
    const answer = await answerOf(world)
    expect(leaks(answer)).toEqual([])
    const [asked, message, done] = answer.items
    expect(asked?.text.length).toBeLessThanOrEqual(ITEM_LINE_MAX)
    expect(asked?.whole).toMatch(/x ‹.+› y/u)
    expect(asked?.subject.label).toMatch(/^about ‹.+›$/u)
    for (const text of [message?.text, message?.subject.label, message?.pr?.title, message?.message?.author, message?.message?.url, message?.message?.project, message?.message?.ticket, done?.closedWhy, answer.rules[1]?.rules[0]?.title, answer.journal[0]?.text, answer.journal[0]?.detail]) expect(text).toMatch(/‹.+›/u)
    expect(answer.journal.map((each) => each.itemText)).toEqual([asked?.text, 'Not shown here: worfy could not mask this text'])
    // Nor when the Project has Masking off: the shapes of secrets are known without it.
    world.served.masking.settings = { level: 'off' }
    const plain = await answerOf(world)
    expect(leaks(plain).filter((value) => value !== BY_HAND)).toEqual([])
  })
})

describe('who may ask', () => {
  it('a third Linked machine is refused on each channel with Full access, and so is everyone once the pair is over', async () => {
    const world = await pairWithItem()
    const calls: [string, unknown][] = [
      ['assistantHome.items', undefined],
      ['assistantHome.mark', { itemId: digestOf(world.own.id), from: 'new', to: 'dismissed' }],
    ]
    const heard = vi.fn()
    const third = world.wire.peerOf(LAPTOP, 'all', heard)
    const mac = world.wire.peerOf(MAC, 'all')
    for (const [channel, input] of calls) expect(await world.adapter.call(third, channel, input, 'PC'), channel).toEqual({ ok: false, error: `${channel} failed: ${NOT_THE_PAIR}` })
    world.pc.core.ingest(question('sess-2'))
    expect(heard).not.toHaveBeenCalled()
    world.pc.record = null
    for (const [channel, input] of calls) expect(await world.adapter.call(mac, channel, input, 'PC'), channel).toEqual({ ok: false, error: `${channel} failed: ${NOT_THE_PAIR}` })
    expect(world.pc.stateOf(world.own.id)).toBe('new')
    // Nor does the one that was the pair hear of what comes after.
    const reads = world.wire.reads()
    const news = vi.fn()
    world.wire.onEvent = news
    world.pc.core.ingest(question('sess-3'))
    expect([news.mock.calls.length, world.wire.reads()]).toEqual([0, reads])
  })

  it('an item of a Project local to its Machine cannot be marked, by its digest either', async () => {
    const world = await pairWithItem()
    const demo = world.pc.core.ingest(question('demo-1', { projectId: DEMO }))!
    expect(await world.adapter.call(world.wire.peerOf(MAC, 'all'), 'assistantHome.mark', { itemId: digestOf(demo.id), from: 'new', to: 'dismissed' }, 'PC')).toMatchObject({ ok: false, error: expect.stringContaining(ITEM_GONE) })
    expect(world.pc.stateOf(demo.id)).toBe('new')
  })

  it('the Machine of the pair does not stand among the Linked machines a second time; a third one does', async () => {
    const world = await pairWithItem()
    const call = vi.fn((machine: string) => world.adapter.call(world.wire.peerOf(MAC, 'read'), 'assistant.waiting', undefined, machine))
    let partner: string | null = PC
    const waits = new LinkedWaits({ machines: () => [{ id: PC, name: 'PC', online: true }, { id: LAPTOP, name: 'Laptop', online: true }], partner: () => partner, call })
    expect((await waits.refresh()).map((machine) => machine.name)).toEqual(['Laptop'])
    expect(call.mock.calls).toEqual([[LAPTOP]])
    partner = null
    expect((await waits.refresh()).map((machine) => machine.name)).toEqual(['PC', 'Laptop'])
  })
})
