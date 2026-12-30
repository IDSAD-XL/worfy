// Two Linked machines come to share one Assistant, move it and part (worfy-assistant-home ticket 05; ADR-0129): a Mac and a
// PC in one process, each over its own data folder with the real files, record, duties, cards, section, marks of the checks
// and Jira sites, and the real handlers behind the real link adapter. In the test are the wire, the clock, the items of each
// Machine and the Assistant itself: whether its switch has started it. No Claude Code starts, and no source is read.
//
// A write of a file can be the last thing worfy does: each step of each change is cut off after each of them.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttentionEvent, AttentionItem, AttentionState } from '../../src/shared/assistant/attention'
import type { UsageSummary } from '../../src/shared/assistant/budget'
import { projectRuleDutyId, sourceDutyId } from '../../src/shared/assistant/duties'
import { movingNote, pairSeenOf, type PairChange } from '../../src/shared/assistant/pair'
import type { AssistantProposal } from '../../src/shared/assistant/proposals'
import { assistantOn, chatRightsOf } from '../../src/shared/assistant/settings'
import type { AssistantView } from '../../src/shared/assistant/window'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { noAnswer, unreachable } from '../../src/shared/ipc/linked'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { Duties } from '../../src/main/assistant/duties/duties'
import { assistantMemoryPath, memoryFileStore, type AssistantMemory } from '../../src/main/assistant/duties/memory'
import { FIRST_RETRY_MS, HomeAgreement, LONGEST_MOVE_RETRY_MS } from '../../src/main/assistant/home/agreement'
import { homeRecordFile, homeRecordPath } from '../../src/main/assistant/home/app'
import { NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import { digestOf, idOn, isForeign, outward } from '../../src/main/assistant/home/ids'
import { BOTH_ASKED, HomeMove, ON_ITS_WAY, OTHER_VERSION, STALE, TAKE_SET_MS } from '../../src/main/assistant/home/move'
import { localAmong, type IsLocal } from '../../src/main/assistant/home/portion'
import { homeRecordSchema, isHomeHere, type HomeRecord } from '../../src/main/assistant/home/record'
import { dutiesFor, scheduleInForce } from '../../src/main/assistant/home/serve'
import { BEFORE_PAIR, cardsLeft, clearChat, dropForeign, keepBefore, leftOf, setOf, takeSet, type MovedSet, type SetParts } from '../../src/main/assistant/home/set'
import { memoryProposalStore, ProposalBook } from '../../src/main/assistant/proposals/book'
import { fileCheckMarks } from '../../src/main/assistant/schedule/app'
import { CHECK_MARKS_FILE, CheckScheduler } from '../../src/main/assistant/schedule/scheduler'
import { chatStatePath, type ChatState } from '../../src/main/assistant/session/chat-store'
import { assistantSettingsView } from '../../src/main/assistant/settings/panel'
import { JiraSites, jiraSitesFile, jiraSitesPath, type JiraSitesState } from '../../src/main/assistant/sources/jira-sites'
import { SummaryTeller } from '../../src/main/assistant/summary/teller'
import { WAKE_FILE } from '../../src/main/assistant/wake/loop'
import type { WakeState } from '../../src/main/assistant/wake/planner'
import { AssistantNotices } from '../../src/main/assistant/window/notices'
import { windowStateFile, windowStatePath, type WindowState } from '../../src/main/assistant/window/store'
import { AssistantWindow, type WindowCore } from '../../src/main/assistant/window/view'
import { assistantHomeActsHandlers } from '../../src/main/ipc/assistant-home-acts'
import { assistantHomeMoveHandlers } from '../../src/main/ipc/assistant-home-move'
import { createLinkIpc, LinkPeer, type LinkIpcAdapter } from '../../src/main/link/ipc-adapter'
import { AppSettingsStore } from '../../src/main/settings/store'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const disk = vi.hoisted((): { before: (file: string) => void } => ({ before: () => undefined }))
vi.mock('../../src/main/storage/json-file', async (original) => {
  const real = await original<typeof import('../../src/main/storage/json-file')>()
  const writeJsonFile: typeof real.writeJsonFile = (file, ...rest) => {
    disk.before(file)
    real.writeJsonFile(file, ...rest)
  }
  return { ...real, writeJsonFile }
})
vi.mock('../../src/main/storage/remove', async (original) => {
  const real = await original<typeof import('../../src/main/storage/remove')>()
  const removeFile: typeof real.removeFile = (file, ...rest) => {
    disk.before(file)
    return real.removeFile(file, ...rest)
  }
  return { ...real, removeFile }
})
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/nowhere', getVersion: () => '0.0.0', on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))

const [MAC, PC, LAPTOP] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
/** A Project of the Mac and one of the PC. */
const [SHOP, DOCS] = ['shop-0a1b2c3d', 'docs-9a8b7c6d']
/** The Demo project, which no Linked machine sees. */
const DEMO = 'demo-5e6f7a8b'
/** The duty of the messages of Slack. */
const SLACK = sourceDutyId('slack')
const SITE = 'acme-cloud-id'
/** What a click on the PC is refused with while the Assistant comes to it. */
const COMES_HERE = 'The Assistant is on its way to this PC'
const MIN = 60_000
const HOUR = 60 * MIN
/** A Tuesday, inside the work hours. */
const T0 = Date.parse('2026-11-24T10:00:00Z')

const item = (id: string, projectId: string | null, state: AttentionState = 'new'): AttentionItem => ({
  id,
  source: 'autopilot',
  projectId,
  subject: { kind: 'run', id, label: 'Autopilot' },
  kind: 'run-stopped',
  text: `The Run ${id} stopped`,
  startedAt: T0 - HOUR,
  updatedAt: T0 - HOUR,
  revision: `r-${id}`,
  state,
  duty: 'work-stalled',
  events: 1,
})

/** A message of Slack that names no Project, as its check gives it. */
const message = (id: string, texts: { text?: string; whole?: string } = {}): AttentionEvent => ({
  source: 'slack',
  id: `slack:${id}`,
  revision: new Date(T0 - HOUR).toISOString(),
  projectId: null,
  subject: { kind: 'message', id: `slack:${id}`, label: 'Robin' },
  kind: 'message',
  text: `Message ${id}`,
  at: T0 - HOUR,
  duty: SLACK,
  message: { source: 'slack', id, author: 'Robin', at: new Date(T0 - HOUR).toISOString(), url: `https://chat.example.com/${encodeURIComponent(id)}`, concernsUser: true, urgent: false, project: null, ticket: null },
  ...texts,
})

interface Machine {
  id: string
  name: string
  dir: string
  project: string
  /** Its Projects that no Linked machine sees (the Demo project). */
  localProjects: string[]
  /** Its attention core: the items of its Projects and its Limits; the messages of no Project are in the real one. */
  items: AttentionItem[]
  /** What the other Machine may do here. */
  level: AccessLevel
  process: Process | null
  /** How many more writes go through before a crash; null: none comes. */
  writesLeft: number | null
}
type Process = Awaited<ReturnType<World['run']>>
type Click = PairChange | { op: 'move' | 'separate' }

const usage: UsageSummary = (() => {
  const none = { tokens: 0, calls: 0, costUsd: 0 } as never
  const period = { from: T0, total: none, sources: {}, wakes: { count: 0, total: none, byWake: [] }, conversation: none, summary: none }
  return { day: period, week: period }
})()

class World {
  readonly mac: Machine
  readonly pc: Machine
  now = T0
  connected = false
  /** The channels whose next answer the link loses, once the other Machine has done what was asked. */
  readonly loses = new Set<string>()
  /** The channel whose next answer is lost with the connection. */
  cutsAt: string | null = null
  /** The channel whose next call the caller gives up before it arrives; it does with `held`. */
  late: string | null = null
  held: (() => Promise<unknown>) | null = null
  /** The channels that answer nothing. */
  readonly silent = new Set<string>()
  /** The channels the worfy of the other Machine does not have. */
  readonly unknown = new Set<string>()
  /** Every call, in order, by the name of the caller. */
  readonly calls: string[] = []
  /** Each set that went over the wire. */
  readonly sets: string[] = []
  /** What went into the log, by the name of the Machine. */
  readonly logged: string[] = []
  /** The reads of an outside source: by which Machine, and from when on. */
  readonly reads: { by: string; kind: string; since: number | null }[] = []
  /** What was never to be, once it was. */
  wrong: string | null = null
  crashes = 0
  private timers: { process: { alive: boolean }; at: number; run(): void }[] = []
  private epoch = 0
  private pending = 0
  private wire: Promise<void> = Promise.resolve()
  private readonly peers = new Map<string, LinkPeer>()

  constructor(root: string) {
    const machine = (id: string, name: string, project: string): Machine => ({ id, name, dir: join(root, name), project, localProjects: [], items: [], level: 'all', process: null, writesLeft: null })
    this.mac = machine(MAC, 'Mac', SHOP)
    this.pc = machine(PC, 'PC', DOCS)
    disk.before = (file) => this.beforeWrite(file)
  }

  other = (of: Machine): Machine => (of === this.pc ? this.mac : this.pc)

  private beforeWrite(file: string): void {
    const machine = [this.mac, this.pc].find((each) => file.startsWith(each.dir + sep))
    if (machine === undefined) return
    if (machine.process !== null && machine.writesLeft === 0) this.crash(machine)
    if (machine.process === null && machine.writesLeft !== null) throw new Error('worfy crashed')
    if (machine.writesLeft !== null) machine.writesLeft -= 1
  }

  private crash(machine: Machine): void {
    this.crashes += 1
    this.cut()
    machine.process!.alive = false
    machine.process = null
  }

  /** What is on the disk of `machine`; null when it is not there. */
  read<T>(machine: Machine, ...path: string[]): T | null {
    const file = join(machine.dir, ...path)
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null
  }
  put(machine: Machine, value: unknown, ...path: string[]): void {
    mkdirSync(join(machine.dir, ...path.slice(0, -1)), { recursive: true })
    writeFileSync(join(machine.dir, ...path), JSON.stringify(value))
  }

  private later(process: { alive: boolean }, run: () => void, ms: number) {
    const timer = { process, at: this.now + ms, run }
    this.timers.push(timer)
    return timer
  }
  private cancel(timer: unknown): void {
    this.timers = this.timers.filter((each) => each !== timer)
  }

  /** The clock goes on; what fell due runs in its order. */
  async pass(ms: number): Promise<void> {
    const until = this.now + ms
    for (;;) {
      this.timers = this.timers.filter((each) => each.process.alive).sort((a, b) => a.at - b.at)
      const next = this.timers[0]
      if (next === undefined || next.at > until) break
      this.now = Math.max(this.now, next.at)
      this.timers.shift()
      next.run()
      await this.quiet()
    }
    this.now = until
    for (const machine of [this.mac, this.pc]) machine.process?.window.tick()
    await this.quiet()
  }

  /** Until nothing is on the wire and nothing goes on. */
  async quiet(): Promise<void> {
    for (let still = 0; still < 8; still = this.pending === 0 ? still + 1 : 0) await new Promise((done) => setImmediate(done))
    this.look()
  }

  /** Without a pair each has an Assistant of its own; while one of the two holds a record, one works at most. */
  private look(): void {
    if ([this.mac, this.pc].some((machine) => machine.process?.agreement.record() != null) &&[this.mac, this.pc].every((machine) => machine.process?.working() === true)) this.wrong ??= 'TWO Assistants work'
  }

  /** What was sent before arrives before. */
  private inOrder(): Promise<void> {
    this.wire = this.wire.then(() => new Promise((done) => setImmediate(done)))
    return this.wire
  }

  private async counted<T>(work: Promise<T>): Promise<T> {
    this.pending += 1
    try {
      return await work
    } finally {
      this.pending -= 1
    }
  }

  private async deliver(from: Machine, channel: string, input: unknown): Promise<IpcResult<unknown>> {
    const [epoch, to] = [this.epoch, this.other(from)]
    const lost = { ok: false as const, error: unreachable(channel, to.name) }
    const holds = (): boolean => this.connected && this.epoch === epoch
    if (!this.connected) return lost
    if (this.late === channel) {
      this.late = null
      this.held = () => this.deliver(from, channel, input)
      return { ok: false, error: noAnswer(channel, to.name) }
    }
    await this.inOrder()
    const [peer, process] = [this.peers.get(from.id), to.process]
    if (!holds() || peer === undefined || process === null) return lost
    if (this.unknown.has(channel)) return { ok: false, error: `${channel}: not open to Linked machines` }
    const answer = await process.ipc.call(peer, channel, input === undefined ? undefined : JSON.parse(JSON.stringify(input)), to.name)
    if (this.cutsAt === channel) {
      this.cutsAt = null
      this.cut()
    }
    await this.inOrder()
    if (channel === 'assistantHome.set' && answer.ok) this.sets.push(JSON.stringify(answer.value))
    if (!holds() || this.loses.delete(channel)) return lost
    return JSON.parse(JSON.stringify(answer)) as IpcResult<unknown>
  }

  /** A click of the person on `machine`, in a dialog of what it shows now unless `seen` is given: null when it was done, or the reason shown. */
  async click(machine: Machine, change: Click): Promise<string | null> {
    const process = machine.process!
    const done = process.move.change('machineId' in change || 'seen' in change ? change : { ...change, seen: pairSeenOf(process.move.view().pair!) }).then(
      () => null,
      (error: unknown) => (error as Error).message,
    )
    // Of a worfy that ended meanwhile nothing is heard any more.
    const answer = await Promise.race([done, this.quiet().then(() => (process.alive ? done : 'worfy crashed'))])
    await this.quiet()
    return answer
  }

  connect(): void {
    this.epoch += 1
    this.connected = true
    for (const machine of [this.mac, this.pc]) this.peers.set(machine.id, this.peer(machine.id, this.other(machine)))
    for (const machine of [this.mac, this.pc]) machine.process?.agreement.tell(this.other(machine).id)
  }
  private peer(caller: string, at: Machine, level: AccessLevel = at.level): LinkPeer {
    const peer = new LinkPeer({ machineId: caller, describe: () => caller, push: () => undefined, local: () => ({ id: at.id, name: at.name, protocol: 1, build: 'test' }), warn: () => undefined })
    peer.setAccess(level)
    return peer
  }
  cut(): void {
    this.connected = false
    this.epoch += 1
    for (const peer of this.peers.values()) peer.close()
    this.peers.clear()
  }
  /** The person of `at` sets what the other Machine may do there. */
  allow(at: Machine, level: AccessLevel): void {
    at.level = level
    this.peers.get(this.other(at).id)?.setAccess(level)
    at.process?.agreement.accessChanged()
  }
  /** A call of a third Linked machine with Full access. */
  third = (at: Machine, channel: string, input?: unknown): Promise<IpcResult<unknown>> => at.process!.ipc.call(this.peer(LAPTOP, at, 'all'), channel, input, at.name)

  /** The attention cores of both Machines as `machine` sees them, by the names of ids.ts. */
  private core(machine: Machine, messages: AttentionCore): WindowCore {
    const other = this.other(machine)
    const names = outward(other.id)
    // An item of no Project (its Limits) is shown to its own Machine alone.
    const there = (): AttentionItem[] => other.items.filter((each) => each.projectId === other.project).map((each) => ({ ...each, id: names.item(each.id)!, revision: digestOf(each.revision), projectId: names.project(each.projectId!) }))
    const paired = (): boolean => machine.process?.agreement.record() != null
    return {
      items: (scope) => {
        if (scope === null || scope === machine.project || machine.localProjects.includes(scope)) return [...machine.items.filter((each) => each.projectId === scope), ...(scope === null ? messages.items(null) : [])]
        return paired() && scope === names.project(other.project) ? there() : []
      },
      mark: (scope, id, state) => {
        const [own, far] = [machine.items.find((each) => each.id === id), other.items.find((each) => names.item(each.id) === id)]
        if (scope === null && messages.items(null).some((each) => each.id === id)) messages.mark(null, id, state)
        else if (own !== undefined) own.state = state
        else if (far !== undefined && this.connected) far.state = state
        else throw new Error('it is gone')
      },
      subscribe: () => () => undefined,
    }
  }

  /** worfy starts on `machine`, in the order of src/main/index.ts. */
  async start(machine: Machine): Promise<Process> {
    machine.writesLeft = null
    const process = await this.run(machine)
    await this.quiet()
    return process
  }

  async run(machine: Machine) {
    const other = this.other(machine)
    const at = (...path: string[]): string => join(machine.dir, ...path)
    const now = (): number => this.now
    const running = { alive: true }
    const log = (message: string): void => void this.logged.push(`${machine.name}: ${message}`)
    const later = (run: () => void, ms: number): (() => void) => {
      const timer = this.later(running, run, ms)
      return () => this.cancel(timer)
    }
    const settings = new AppSettingsStore(at('app-settings.json'), { now: () => new Date(now()) })
    let arrive: (record: HomeRecord, stands: () => boolean) => Promise<void> = () => Promise.reject(new Error('not yet'))
    const agreement: HomeAgreement = new HomeAgreement({
      store: homeRecordFile(homeRecordPath(machine.dir)),
      works: () => assistantOn(settings.set({})),
      setWorks: (on) => void settings.set({ assistant: { on } }),
      takeSet: (record, stands) => arrive(record, stands),
      later,
      log,
    })
    settings.on('changed', () => agreement.settingsChanged())
    agreement.start()
    const checks = new CheckScheduler({
      now,
      settings: () => settings.get(),
      marks: fileCheckMarks(at(CHECK_MARKS_FILE)),
      active: () => assistantOn(settings.get()),
      random: () => 0,
      setTimer: (run, ms) => this.later(running, run, ms),
      clearTimer: (timer) => this.cancel(timer),
    })
    settings.on('changed', () => checks.reschedule())
    checks.start()
    for (const kind of ['slack', 'jira'] as const) checks.register(kind, ({ since }) => Promise.resolve(void this.reads.push({ by: machine.name, kind, since })))
    const ids = (): string[] => [machine.project, ...machine.localProjects, ...(agreement.record() === null ? [] : [idOn(other.id, other.project)])]
    const projects = (): { id: string; name: string; path: string | null; localOnly?: true }[] =>
      ids().map((id) => ({ id, name: id.includes(SHOP) ? 'shop' : id.includes(DOCS) ? 'docs' : 'demo', path: null, ...(machine.localProjects.includes(id) ? { localOnly: true } : {}) }))
    const messages = new AttentionCore({ now, store: attentionFileStore(attentionPaths((id) => at('projects', id), machine.dir)), projects: () => machine.localProjects })
    const duties = new Duties({ now, store: memoryFileStore(assistantMemoryPath(machine.dir)), projects: ids })
    const proposals = new ProposalBook({ now, store: memoryProposalStore(assistantMemoryPath(machine.dir)) })
    const jira = new JiraSites(jiraSitesFile(jiraSitesPath(machine.dir)), now)
    const elsewhere = (): boolean => {
      const record = agreement.record()
      return record === null ? agreement.unread() : !isHomeHere(record)
    }
    const window = new AssistantWindow({
      now,
      core: () => this.core(machine, messages),
      duties,
      projects,
      elsewhere,
      offFor: () => (agreement.offFor() === null ? null : other.name),
      proposals,
      journal: () => [],
      usage: () => ({ today: 0, week: 0, shares: [] }),
      workHours: () => ({ days: ['mon', 'tue', 'wed', 'thu', 'fri'], windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: 'UTC' }),
      store: windowStateFile(windowStatePath(machine.dir)),
      assistant: () => null,
      nodeOf: () => null,
      start: () => {
        throw new Error('nothing starts here')
      },
      log,
    })
    const parts: SetParts = { root: machine.dir, settings, duties, proposals, window, checks, jira, messages, projects: () => projects().filter((project) => !isForeign(project.id)) }
    const move = new HomeMove({
      self: () => ({ id: machine.id, name: machine.name }),
      kind: machine.name === 'PC' ? 'PC' : 'Mac',
      machines: () => {
        const access = !this.connected || other.process === null ? 'offline' : other.level === 'all' ? 'full' : other.level === 'read' ? 'read-only' : 'off'
        return [
          { id: other.id, name: other.name, access, accepts: this.connected && !this.unknown.has('assistantHome.join'), mayRead: machine.level !== 'off' },
          { id: LAPTOP, name: 'Laptop', access: 'full', accepts: true, mayRead: true },
        ]
      },
      agreement,
      works: () => assistantOn(settings.get()),
      call: async (_machine, channel, input) => {
        this.calls.push(`${machine.name}: ${channel}`)
        const answer = await this.counted(this.deliver(machine, channel, input))
        return running.alive && !this.silent.has(channel) ? answer : new Promise(() => undefined)
      },
      keepBefore: () => void keepBefore(parts, this.now),
      set: () => setOf(parts),
      take: (set: MovedSet, from, to, left) => takeSet(parts, set, { from, to, items: machine.items.filter((each) => [null, machine.project, ...machine.localProjects].includes(each.projectId)), left }),
      left: (joins) => leftOf(parts, joins),
      cardsLeft: () => cardsLeft(parts),
      clearChat: () => clearChat(machine.dir),
      dropMessages: () => messages.dropMessages(),
      dropForeign: () => dropForeign(parts),
      changed: () => window.changed(),
      later,
      log,
    })
    arrive = (record, stands) => move.takeSet(record, stands)
    agreement.onChange(() => move.look())
    move.look()
    // The switch of the Assistant, last.
    let working = false
    const follow = (): void => {
      working = running.alive && assistantOn(settings.get())
      this.look()
    }
    const view = () => assistantSettingsView({ running: () => working, duties, projects, checks, jira: () => jira.view(), usage: () => usage, shares: () => [], wakesToday: () => 0 })
    const handlers = assistantHomeMoveHandlers({
      move: () => move,
      record: () => agreement.record(),
      view,
      settings: () => settings.get(),
      projects: () => [{ id: machine.project, path: machine.dir }, ...machine.localProjects.map((id) => ({ id, path: machine.dir, localOnly: true as const }))],
      rules: () => duties.rules(),
      sessions: () => ({ masking: null }) as never,
    })
    const acts = assistantHomeActsHandlers({
      home: agreement,
      core: () => ({ items: (scope) => machine.items.filter((each) => each.projectId === scope) }),
      projects: () => projects().flatMap((project) => (isForeign(project.id) ? [] : [{ ...project, path: machine.dir }])),
      duties,
      setSchedule: (assistantSchedule) => void settings.set({ assistantSchedule }),
      taken: () => undefined,
      closedList: () => null,
      moving: () => (move.view().pair?.moving ?? null) !== null,
      mayRead: () => machine.level !== 'off',
      reads: () => Promise.reject(new Error('nothing is read here')),
      sessions: () => ({ masking: null }) as never,
    })
    const ipc: LinkIpcAdapter = await createLinkIpc({ modules: { './assistant-home-move.ts': () => Promise.resolve(handlers), './assistant-home-acts.ts': () => Promise.resolve(acts) }, isLinked: () => true })
    const process = {
      ...running,
      ...{ agreement, settings, checks, duties, proposals, jira, window, messages, move, view, ipc },
      working: () => working,
    }
    Object.defineProperty(process, 'alive', { get: () => running.alive, set: (alive: boolean) => void (running.alive = alive) })
    machine.process = process
    settings.on('changed', follow)
    follow()
    agreement.linked({
      self: machine.id,
      isLinked: () => true,
      accepts: () => this.connected && other.process !== null,
      send: (_id, record) => {
        const [epoch, sent] = [this.epoch, homeRecordSchema.nullable().parse(record)]
        void this.counted(this.inOrder()).then(() => {
          if (this.connected && this.epoch === epoch) void other.process?.agreement.receive(machine.id, sent)
        })
      },
      hasFullAccess: () => machine.level === 'all',
    })
    return process
  }

  /** The home gives the other Machine its duties and its schedule (PartnerServe), as it does whenever they change. */
  async serve(): Promise<void> {
    const from = [this.mac, this.pc].find((machine) => machine.process?.working() === true)!
    const to = this.other(from)
    const { duties, settings, agreement } = from.process!
    const isLocal: IsLocal = localAmong([from.project, ...from.localProjects].map((id) => ({ id, localOnly: from.localProjects.includes(id) })))
    const input = { version: agreement.record()!.version, duties: dutiesFor(to.id, duties.shared(), isLocal), assistantSchedule: scheduleInForce(settings.get()) }
    expect(await to.process!.ipc.call(this.peers.get(from.id)!, 'assistantHome.serve', JSON.parse(JSON.stringify(input)), to.name)).toMatchObject({ ok: true })
    await this.quiet()
  }

  /** worfy of `machine` ends, and starts again. */
  async restart(machine: Machine): Promise<Process> {
    this.cut()
    if (machine.process !== null) machine.process.alive = false
    machine.process = null
    await this.quiet()
    return this.start(machine)
  }

  /** Without what it notes of what stayed there (left.ts). */
  record = (machine: Machine): HomeRecord | null => {
    const record = this.read<HomeRecord>(machine, 'assistant', 'home.json')
    delete record?.left
    return record
  }
  /** Who works, by name. */
  working = (): string[] => [this.mac, this.pc].filter((machine) => machine.process?.working() === true).map((machine) => machine.name)
}

/** What the Assistant of a Machine knows, each of its files filled; `who` is in every text. */
function filled(who: string, project: string, itemId: string) {
  const rule = projectRuleDutyId(project, 'release')
  const counters = { shown: 3, accepted: 1, declined: 1, ignored: 0, liked: 0, disliked: 1 }
  const memory: AssistantMemory = {
    pauseAfter: 7,
    duties: { 'work-stalled': { modes: { 'wake-orchestrator': 'self' }, projects: [project], thresholdMinutes: 40, counters, streak: 1, run: 2 }, [rule]: { counters, streak: 0, enabled: false } },
    rules: [{ id: `rule-${who}`, duty: 'work-stalled', projectId: project, source: 'autopilot', kind: 'run-stopped', text: `Do not show «run-stopped» of the Project ${project}`, createdAt: T0 - HOUR, from: itemId }],
    items: { [itemId]: { duty: 'work-stalled', shownAt: T0 - HOUR } },
    proposals: [{ id: `card-${who}`, title: `Look at the Run of ${who}`, why: 'It stopped', item: itemId, prepare: { projectId: project, text: 'Look at the Run' }, createdAt: T0 - HOUR, updatedAt: T0 - HOUR } as never],
    commitments: [{ id: `promise-${who}`, text: `Look at PR 12 of ${who}`, due: null, at: T0 - HOUR }],
    answers: [{ id: `answer-${who}`, topic: 'tests', text: `The answer of ${who}`, at: T0 - HOUR }],
  }
  const window: WindowState = {
    snoozes: [{ itemId, scope: project, until: T0 + 3 * HOUR, revision: `r-${itemId}` }],
    ratings: [{ key: `item:${itemId}`, rating: 'like', at: T0 - HOUR, counted: { duty: 'work-stalled', item: itemId, run: 2 } }],
    conversation: [{ id: `said-${who}`, at: T0 - HOUR, who: 'you', text: `The word of ${who}`, state: 'done', reason: 'user', rating: null }],
    card: { told: { [itemId]: { events: 1, urgent: false } } },
    notices: { told: [itemId] },
    starts: [{ kind: 'proposal', id: `card-${who}`, version: 'v1', node: { projectId: project, nodeId: 'node-1' } }],
    summary: { id: `summary-${who}`, at: T0 - HOUR, text: `The summary of ${who}`, marks: [] },
  }
  const wake: WakeState = { since: T0 - 48 * HOUR, delivered: { [itemId]: 1 }, escalated: [itemId], lastWakeAt: T0 - HOUR, morningDay: '2026-11-24', pendingSince: { [itemId]: T0 - HOUR } }
  return { memory, window, wake }
}

/** What every test begins with: both Machines have their own Assistant, whose files are full; the Mac's is on. */
const [MAC_RUN, PC_RUN] = ['run-of-shop', 'run-of-docs']
const MAC_CHECKED = T0 - 3 * MIN
const macFiles = filled('Mac', SHOP, MAC_RUN)
const pcFiles = filled('PC', DOCS, PC_RUN)
const macMarks = { slack: { startedAt: MAC_CHECKED, succeededAt: MAC_CHECKED }, jira: { startedAt: MAC_CHECKED, succeededAt: MAC_CHECKED }, 'main-ci': { startedAt: 1, succeededAt: 1 } }
const pcMarks = { slack: { startedAt: T0 - 99 * HOUR, succeededAt: T0 - 99 * HOUR }, 'main-ci': { startedAt: 2, succeededAt: 2 } }
const macJira: JiraSitesState = { connectors: { Jira: { sites: [SITE] } }, sites: { [SITE]: { url: 'https://acme.example.com', on: true, told: true, succeededAt: MAC_CHECKED }, 'other-id': { url: 'https://other.example.com', on: false, told: true, succeededAt: 5 } } }
const pcJira: JiraSitesState = { connectors: { 'My Jira': { sites: [SITE] } }, sites: { [SITE]: { url: 'https://acme.example.com', on: false, told: false, succeededAt: 7 } } }
const talk = (sessionId: string): ChatState => ({ conversation: { sessionId, spent: { costUsd: 1, usage: { inputTokens: 1, outputTokens: 1, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 } }, contextTokens: 9, lastMessageAt: T0, compacted: false, memory: null } as never, news: [{ at: T0, reason: 'batch', text: 'news' }], newsLeftOut: 1 })
const always = { enabled: true, intervalMinutes: 10, sleepOutsideWorkHours: false }
const macSchedule = { checks: { slack: always, jira: always } }
const HOURS = { days: ['mon', 'tue'], windows: [{ from: 60, to: 120 }] }

async function begin(root: string): Promise<World> {
  const world = new World(root)
  const { mac, pc } = world
  mac.items = [item(MAC_RUN, SHOP, 'snoozed'), item('run-2', SHOP)]
  pc.items = [item(PC_RUN, DOCS, 'snoozed'), item('run-3', DOCS)]
  for (const [machine, files, marks, jira, settings] of [
    [mac, macFiles, macMarks, macJira, { assistant: { on: true, onSince: 5, dailyWakeLimit: 33, inWindow: 'none', chat: 'own-data' }, assistantSchedule: macSchedule }],
    [pc, pcFiles, pcMarks, pcJira, { assistant: { on: false, dailyWakeLimit: 11, systemNotices: false }, assistantSchedule: { workHours: HOURS } }],
  ] as const) {
    world.put(machine, files.memory, 'assistant', 'memory.json')
    world.put(machine, files.window, 'assistant', 'window.json')
    world.put(machine, files.wake, WAKE_FILE)
    world.put(machine, marks, CHECK_MARKS_FILE)
    world.put(machine, jira, 'assistant', 'jira-sites.json')
    world.put(machine, talk(`of ${machine.name}`), 'assistant', 'chat.json')
    world.put(machine, { version: 1, ...settings }, 'app-settings.json')
    await world.start(machine)
  }
  world.connect()
  await world.quiet()
  return world
}

let root: string
let world: World
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'worfy-assistant-move-'))
  world = await begin(root)
})
afterEach(() => {
  disk.before = () => undefined
  expect(world.wrong).toBeNull()
  removeTestTree(root)
})

/** The Mac's Assistant is that of both. */
const pair = async (on = world): Promise<void> => {
  expect(await on.click(on.mac, { op: 'join', machineId: PC })).toBeNull()
}
const memoryOf = (machine: Machine): AssistantMemory => world.read<AssistantMemory>(machine, 'assistant', 'memory.json')!
const windowOf = (machine: Machine): WindowState => world.read<WindowState>(machine, 'assistant', 'window.json')!
const appSettings = (machine: Machine): { assistant?: Record<string, unknown>; assistantSchedule?: unknown } => world.read(machine, 'app-settings.json')!
const beforePair = (machine: Machine): string[] => readdirSync(join(machine.dir, 'assistant')).filter((name) => name.startsWith(BEFORE_PAIR))

describe('one Assistant for both', () => {
  it('that of the Machine of the click takes over: the other one is off, and all it had lies in before-pair', async () => {
    await pair()
    expect(world.working()).toEqual(['Mac'])
    expect([world.record(world.mac), world.record(world.pc)]).toEqual([
      { partner: PC, home: MAC, on: true, version: 1 },
      { partner: MAC, home: MAC, on: true, version: 1 },
    ])
    const kept = (name: string): unknown => world.read(world.pc, 'assistant', BEFORE_PAIR, name)
    expect([kept('memory.json'), kept('window.json'), kept('wake.json'),kept(CHECK_MARKS_FILE)]).toEqual([pcFiles.memory, pcFiles.window, pcFiles.wake, pcMarks])
    expect(kept('app-settings.json')).toMatchObject({ assistantSchedule: { workHours: HOURS } })
    // Of the Mac nothing was touched.
    expect([memoryOf(world.mac), windowOf(world.mac), world.read(world.mac, 'assistant', BEFORE_PAIR)]).toEqual([macFiles.memory, macFiles.window, null])
  })

  it('the Assistant that was on there stops, though the one of the click is off', async () => {
    world.pc.process!.settings.set({ assistant: { on: true } })
    world.mac.process!.settings.set({ assistant: { on: false } })
    await pair()
    expect(world.working()).toEqual([])
    expect(world.record(world.pc)).toMatchObject({ home: MAC, on: false })
  })

  it('a click on both at once makes one pair: that of the Machine with the lesser id', async () => {
    const both = await Promise.all([world.click(world.mac, { op: 'join', machineId: PC }), world.click(world.pc, { op: 'join', machineId: MAC })])
    // The one that asked and was asked at the same moment is in the pair of the other: that click is done too.
    expect([both, world.record(world.mac)?.home, world.record(world.pc)?.home]).toEqual([[null, null], PC, PC])
    expect(world.calls.filter((call) => call.endsWith('assistantHome.join'))).toHaveLength(2)
  })

  it('the answer is lost: this Machine says it has no pair, the other one lets go, and a second click makes the pair', async () => {
    world.loses.add('assistantHome.join')
    expect(await world.click(world.mac, { op: 'join', machineId: PC })).toMatch(/is unreachable/u)
    await world.quiet()
    expect([world.record(world.mac), world.record(world.pc), world.working()]).toEqual([null, null, ['Mac']])
    expect(memoryOf(world.pc)).toEqual(pcFiles.memory)
    await pair()
    expect(world.record(world.pc)).toMatchObject({ home: MAC })
    // What it had is whole in both.
    expect(beforePair(world.pc)).toEqual([BEFORE_PAIR, `${BEFORE_PAIR}-2026-11-24`])
    for (const name of beforePair(world.pc)) expect(world.read(world.pc, 'assistant', name, 'memory.json')).toEqual(pcFiles.memory)
  })

  // worfy-polish ticket 591.
  describe('the answer is lost, and the Assistant there was on', () => {
    const lose = async (on = world): Promise<string | null> => {
      on.pc.process!.settings.set({ assistant: { on: true } })
      on.loses.add('assistantHome.join')
      return on.click(on.mac, { op: 'join', machineId: PC })
    }
    const says = (): unknown[] => [world.pc.process!.move.view().offFor, world.pc.process!.window.view().offFor]

    it('the refusal names the PC, and the PC says why it is off, also after a restart, until the person turns it on', async () => {
      world.mac.process!.settings.set({ assistant: { on: false } })
      expect(await lose()).toBe('PC is unreachable. The Assistant of PC may be off now: turn it on there, or try again here')
      await world.quiet()
      expect([world.working(), world.record(world.mac), world.pc.process!.agreement.record()]).toEqual([[], null, null])
      expect(says()).toEqual(['Mac', 'Mac'])
      expect(world.mac.process!.move.view()).not.toHaveProperty('offFor')
      await world.restart(world.pc)
      expect(says()).toEqual(['Mac', 'Mac'])
      world.connect()
      await world.quiet()
      expect(says()).toEqual(['Mac', 'Mac'])
      world.pc.process!.settings.set({ assistant: { on: true } })
      expect([says(), world.working()]).toEqual([[undefined, undefined], ['PC']])
      await world.restart(world.pc)
      expect(says()).toEqual([undefined, undefined])
      // It goes on by what it had: nothing of its own was touched.
      expect(memoryOf(world.pc)).toEqual(pcFiles.memory)
    })

    it('a second click makes the pair, and nothing is said of the first any more, not after the pair ends either', async () => {
      await lose()
      await pair()
      expect(says()).toEqual([undefined, undefined])
      await world.click(world.mac, { op: 'separate' })
      expect(says()).toEqual([undefined, undefined])
    })

    it('the PC shares its own instead: the same', async () => {
      await lose()
      expect(await world.click(world.pc, { op: 'join', machineId: MAC })).toBeNull()
      expect([says(), world.record(world.mac)?.home]).toEqual([[undefined, undefined], PC])
    })

    it('a refusal that turned nothing off names no Assistant', async () => {
      world.pc.process!.agreement.pairUp({ partner: LAPTOP, home: PC, on: false, version: 1 })
      expect(await world.click(world.mac, { op: 'join', machineId: PC })).toBe('PC already shares its Assistant with another machine')
    })

    it('the PC agreed, and the Mac could not write the pair: the refusal names the PC too', async () => {
      world.pc.process!.settings.set({ assistant: { on: true } })
      const write = disk.before
      disk.before = (file) => {
        if (file.startsWith(world.mac.dir + sep) && file.endsWith('home.json')) throw new Error('no space')
        write(file)
      }
      const answer = await world.click(world.mac, { op: 'join', machineId: PC })
      disk.before = write
      expect(answer).toBe('no space. The Assistant of PC may be off now: turn it on there, or try again here')
      await world.quiet()
      expect(says()).toEqual(['Mac', 'Mac'])
    })
  })

  it('the answer is lost with the connection: the click after it is over the record that is still there', async () => {
    world.cutsAt = 'assistantHome.join'
    expect(await world.click(world.mac, { op: 'join', machineId: PC })).toMatch(/is unreachable/u)
    // Nothing is said on connecting here: the record of the PC still stands when the click comes.
    const tells = [world.mac, world.pc].map((machine) => vi.spyOn(machine.process!.agreement, 'tell').mockImplementation(() => undefined))
    world.connect()
    await world.quiet()
    for (const tell of tells) tell.mockRestore()
    expect(world.record(world.pc)).toMatchObject({ version: 1 })
    await pair()
    expect([world.record(world.mac), world.record(world.pc)]).toMatchObject([{ version: 2 }, { version: 2, home: MAC }])
    // What it had of its own was put aside with the first record.
    expect(beforePair(world.pc)).toEqual([BEFORE_PAIR])
  })

  it('the other Machine agrees only after this one gave up: it hears at once that there is no pair', async () => {
    world.late = 'assistantHome.join'
    expect(await world.click(world.mac, { op: 'join', machineId: PC })).toMatch(/did not answer in time/u)
    expect(world.record(world.pc)).toBeNull()
    await world.held!()
    await world.quiet()
    // Without a new connection: else it would stay in a pair of its own, its Assistant off.
    expect([world.record(world.mac), world.record(world.pc)]).toEqual([null, null])
  })

  it('what the second Machine had of its own in its settings and its messages is put aside too', async () => {
    world.pc.process!.settings.set({ assistant: { dailyWakeLimit: 7 } })
    world.pc.process!.messages.ingest(message('pc-1'))
    await pair()
    expect(world.read(world.pc, 'assistant', BEFORE_PAIR, 'app-settings.json')).toMatchObject({ assistant: { dailyWakeLimit: 7 } })
    expect(world.read(world.pc, 'assistant', BEFORE_PAIR, 'items.json')).toMatchObject({ items: [{ text: 'Message pc-1' }] })
    expect(world.pc.process!.messages.items(null)).toEqual([])
  })
})

describe('a move', () => {
  it('there and back: each thing that moves is whole, each that stays is as it was, and a snoozed item comes back in its time', async () => {
    await pair()
    expect(await world.click(world.mac, { op: 'move' })).toBeNull()
    expect(world.working()).toEqual(['PC'])
    const { mac, pc } = world
    const [run, shop] = [idOn(MAC, digestOf(MAC_RUN)), idOn(MAC, SHOP)]
    // What moved, by the names of the PC.
    expect(memoryOf(pc)).toMatchObject({
      pauseAfter: 7,
      duties: { 'work-stalled': { ...macFiles.memory.duties['work-stalled'], projects: [shop] }, [projectRuleDutyId(shop, 'release')]: { enabled: false } },
      rules: [{ id: 'rule-Mac', projectId: shop, from: run, text: `Do not show «run-stopped» of the Project ${shop}` }],
      proposals: [{ id: 'card-Mac', item: run, prepare: { projectId: shop } }],
      commitments: macFiles.memory.commitments,
      answers: macFiles.memory.answers,
    })
    expect(windowOf(pc)).toMatchObject({
      snoozes: [{ itemId: run, scope: shop, until: T0 + 3 * HOUR }],
      conversation: macFiles.window.conversation,
      summary: macFiles.window.summary,
      starts: [{ id: 'card-Mac', node: { projectId: shop, nodeId: 'node-1' } }],
      notices: { told: [run] },
    })
    expect(world.read<WakeState>(pc, WAKE_FILE)).toEqual({ ...macFiles.wake, delivered: { [run]: 1 }, escalated: [run], pendingSince: { [run]: T0 - HOUR } })
    expect(appSettings(pc)).toMatchObject({ assistant: { dailyWakeLimit: 33 }, assistantSchedule: { checks: { slack: always, jira: always } } })
    // What stayed: the marks of the CI, the choices of the PC, the switch and the connector of the Jira site.
    expect(world.read(pc, CHECK_MARKS_FILE)).toEqual({ ...macMarks, 'main-ci': pcMarks['main-ci'] })
    expect(appSettings(pc).assistant).toMatchObject({ on: true, systemNotices: false })
    expect(appSettings(pc).assistant).not.toHaveProperty('inWindow')
    expect(appSettings(pc).assistant).not.toHaveProperty('chat')
    expect(world.read(pc, 'assistant', 'jira-sites.json')).toEqual({
      connectors: pcJira.connectors,
      sites: { [SITE]: { url: 'https://acme.example.com', on: false, told: true, succeededAt: MAC_CHECKED }, 'other-id': macJira.sites['other-id'] },
    })
    // The model's side of the chat begins anew on both.
    for (const machine of [mac, pc]) expect(world.read(machine, 'assistant', 'chat.json')).toEqual({ conversation: null, news: [], newsLeftOut: 0 })

    // Its time comes while the Assistant is there: the item of the Mac waits again.
    expect(mac.items[0]!.state).toBe('snoozed')
    await world.pass(HOUR)
    expect(mac.items[0]!.state).toBe('snoozed')
    await world.pass(2 * HOUR + MIN)
    expect(mac.items[0]!.state).toBe('new')
    expect(windowOf(pc).snoozes).toEqual([])

    expect(await world.click(mac, { op: 'move' })).toBeNull()
    expect(world.working()).toEqual(['Mac'])
    expect(memoryOf(mac)).toEqual(macFiles.memory)
    expect(windowOf(mac)).toEqual({ ...macFiles.window, snoozes: [] })
    expect(world.read(mac, WAKE_FILE)).toEqual(macFiles.wake)
    expect(appSettings(mac).assistant).toMatchObject({ on: true, dailyWakeLimit: 33, inWindow: 'none', chat: 'own-data' })
    expect(world.read(mac, 'assistant', 'jira-sites.json')).toEqual(macJira)
    expect(world.read<typeof macMarks>(mac, CHECK_MARKS_FILE)!['main-ci']).toEqual(macMarks['main-ci'])
    expect([world.record(mac), world.record(pc)]).toEqual([
      { partner: PC, home: MAC, on: true, version: 3 },
      { partner: MAC, home: MAC, on: true, version: 3 },
    ])
    // No second copy of what the PC had before: there is nothing of its own there any more.
    expect(beforePair(pc)).toEqual([BEFORE_PAIR])
  })

  it('the Snooze of an item of no Project waits on the other Machine, which does not see that item, and comes due after the way back', async () => {
    const { mac, pc } = world
    const limit = 'limit-of-the-mac'
    mac.items.push(item(limit, null, 'snoozed'))
    world.put(mac, { ...macFiles.window, snoozes: [{ itemId: limit, scope: null, until: T0 + HOUR, revision: `r-${limit}` }] }, 'assistant', 'window.json')
    await world.restart(mac)
    world.connect()
    await world.quiet()
    await pair()
    await world.click(mac, { op: 'move' })
    await world.pass(2 * HOUR)
    expect(windowOf(pc).snoozes).toMatchObject([{ itemId: idOn(MAC, digestOf(limit)), scope: null }])
    expect(mac.items.at(-1)).toMatchObject({ id: limit, state: 'snoozed' })
    expect(await world.click(mac, { op: 'move' })).toBeNull()
    await world.pass(2 * MIN)
    expect(mac.items.at(-1)).toMatchObject({ id: limit, state: 'new' })
    expect(windowOf(mac).snoozes).toEqual([])
  })

  it('a rule and a message after it are written over what moved, not over what the process had before, there and back', async () => {
    const { mac, pc } = world
    // Each process has read its files.
    for (const machine of [mac, pc]) {
      machine.process!.duties.look([])
      machine.process!.proposals.list()
      machine.process!.window.view()
      machine.process!.jira.view()
    }
    await pair()
    await world.click(mac, { op: 'move' })
    const change = (machine: Machine, minutes: number, text: string): void => {
      machine.process!.duties.configure('work-stalled', { thresholdMinutes: minutes })
      machine.process!.window.noteAssistantMessage('batch', text)
      machine.process!.proposals.create({ title: text, why: 'It came', item: null, prepare: null })
    }
    change(pc, 41, 'said on the PC')
    expect(memoryOf(pc)).toMatchObject({ duties: { 'work-stalled': { thresholdMinutes: 41, modes: { 'wake-orchestrator': 'self' } } }, rules: [{ id: 'rule-Mac' }], commitments: [{ id: 'promise-Mac' }], proposals: [{ id: 'card-Mac' }, { title: 'said on the PC' }] })
    expect(windowOf(pc).conversation.map((said) => said.text)).toEqual(['The word of Mac', 'said on the PC'])
    await world.click(mac, { op: 'move' })
    change(mac, 42, 'said on the Mac')
    expect(memoryOf(mac)).toMatchObject({ duties: { 'work-stalled': { thresholdMinutes: 42 } }, rules: [{ id: 'rule-Mac', projectId: SHOP }], proposals: [{ id: 'card-Mac' }, { title: 'said on the PC' }, { title: 'said on the Mac' }] })
    expect(windowOf(mac).conversation.map((said) => said.text)).toEqual(['The word of Mac', 'said on the PC', 'said on the Mac'])
  })

  it('Slack and Jira are read on from where the other Machine left off, and not before their time', async () => {
    await pair()
    world.reads.length = 0
    await world.click(world.mac, { op: 'move' })
    expect(world.reads).toEqual([])
    await world.pass(5 * MIN)
    expect(world.reads).toEqual([])
    await world.pass(5 * MIN)
    expect(world.reads).toEqual([
      { by: 'PC', kind: 'slack', since: MAC_CHECKED },
      { by: 'PC', kind: 'jira', since: MAC_CHECKED },
    ])
    expect(world.pc.process!.jira.moved()!.sites[SITE]).toMatchObject({ succeededAt: MAC_CHECKED })
  })

  it('two clicks at once, one on each Machine, make one move', async () => {
    await pair()
    const both = await Promise.all([world.click(world.mac, { op: 'move' }), world.click(world.pc, { op: 'move' })])
    expect(both).toEqual([null, null])
    expect([world.working(), world.record(world.mac), world.record(world.pc)]).toMatchObject([['PC'], { version: 2 }, { version: 2 }])
    expect(world.calls.filter((call) => call.endsWith('assistantHome.set'))).toHaveLength(1)
  })

  it('a click of before the last moves, that comes late, moves nothing', async () => {
    await pair()
    await world.click(world.mac, { op: 'move' })
    await world.click(world.mac, { op: 'move' })
    expect([world.working(), world.record(world.mac)]).toMatchObject([['Mac'], { version: 3 }])
    const late = await world.mac.process!.ipc.call(world['peer'](PC, world.mac), 'assistantHome.yield', { version: 1 }, 'Mac')
    await world.quiet()
    expect(late).toEqual({ ok: true, value: { version: 3 } })
    expect([world.working(), world.record(world.mac)]).toMatchObject([['Mac'], { version: 3 }])
  })

  it('the connection breaks off with the set on its way: it goes on by itself once the two are connected', async () => {
    await pair()
    world.loses.add('assistantHome.set')
    await world.click(world.mac, { op: 'move' })
    world.cut()
    await world.quiet()
    // Nobody works: the Mac gave it away, the PC has not got it.
    expect([world.working(), world.mac.process!.move.view().pair, world.record(world.mac)?.moving]).toMatchObject([[], { here: false, moving: 'there', move: ON_ITS_WAY, separate: ON_ITS_WAY }, true])
    expect(memoryOf(world.pc)).toEqual(pcFiles.memory)
    world.connect()
    await world.quiet()
    expect([world.working(), world.record(world.mac)?.moving]).toEqual([['PC'], undefined])
    expect(memoryOf(world.pc)).toMatchObject({ rules: [{ id: 'rule-Mac' }] })
  })

  it('a Machine that does not send what moves is not waited for longer than the limit, and is asked again', async () => {
    await pair()
    world.silent.add('assistantHome.set')
    await world.click(world.mac, { op: 'move' })
    expect(world.pc.process!.move.view().pair).toMatchObject({ here: false, moving: 'here' })
    world.silent.clear()
    await world.pass(TAKE_SET_MS - 1)
    expect(world.working()).toEqual([])
    await world.pass(10_000)
    expect(world.working()).toEqual(['PC'])
  })

  /** The move as each Machine shows it. */
  const shown = () => [world.mac, world.pc].map((machine) => machine.process!.move.view().pair).map((pair) => [pair?.moving, pair?.problem])
  /** What a later worfy on the Mac would send. */
  function later(change: (set: MovedSet) => unknown): void {
    const { move } = world.mac.process!
    const real = move.setFor.bind(move)
    vi.spyOn(move, 'setFor').mockImplementation((caller, version) => change(structuredClone(real(caller, version))) as MovedSet)
  }

  it.each<[string, (set: MovedSet) => unknown]>([
    ['another kind of value', (set) => ({ ...set, memory: 'of a later worfy' })],
    ['a field of the set', (set) => ({ ...set, moods: ['good'] })],
    ['a field deep in a rule', (set) => ({ ...set, memory: { ...set.memory, rules: set.memory.rules.map((rule) => ({ ...rule, until: T0 })) } })],
    ['a field of an entry kept by id', (set) => ({ ...set, memory: { ...set.memory, duties: Object.fromEntries(Object.entries(set.memory.duties).map(([id, duty]) => [id, { ...duty, mood: 'good' }])) } })],
    ['a field of a message of the chat', (set) => ({ ...set, window: { ...set.window, conversation: set.window.conversation.map((each) => ({ ...each, mood: 'good' })) } })],
  ])('a set with something this worfy does not know is refused before the first write: %s', async (_what, change) => {
    await pair()
    later(change)
    const written: string[] = []
    const before = disk.before
    disk.before = (file) => (file.startsWith(world.pc.dir + sep) && written.push(file), before(file))
    await world.click(world.mac, { op: 'move' })
    expect([world.working(), written]).toEqual([[], []])
    expect(shown()).toEqual([['there', 'Update worfy on PC'], ['here', 'Update worfy on PC']])
  })

  describe('that cannot finish', () => {
    /** The disk of `machine` refuses `file` until the function it answers is called. */
    function refuse(machine: Machine, file: string): () => void {
      const before = disk.before
      disk.before = (path) => {
        if (path === join(machine.dir, 'assistant', file)) throw new Error('EACCES: permission denied')
        before(path)
      }
      return () => void (disk.before = before)
    }
    const DISK = 'PC could not write what moves with the Assistant: check its disk'

    it('both Machines show it under way with the last reason, which goes when the next try succeeds', async () => {
      await pair()
      const mend = refuse(world.pc, 'memory.json')
      await world.click(world.mac, { op: 'move' })
      expect([world.working(), shown()]).toEqual([[], [['there', DISK], ['here', DISK]]])
      // What the disk said is in the log alone.
      expect(world.logged).toContainEqual(expect.stringMatching(/^PC: PC could not write .*EACCES/u))
      for (const [machine, reason] of [[world.mac, ON_ITS_WAY], [world.pc, COMES_HERE]] as const) expect(machine.process!.move.view().pair).toMatchObject({ move: reason, separate: reason })
      mend()
      await world.pass(FIRST_RETRY_MS)
      expect([world.working(), shown()]).toEqual([['PC'], [[null, null], [null, null]]])
    })

    it('a second reason takes the place of the first on both', async () => {
      await pair()
      // The last write of the step, which the agreement makes: in words for the person all the same.
      const mend = refuse(world.pc, 'home.json')
      await world.click(world.mac, { op: 'move' })
      expect([world.working(), shown()]).toEqual([[], [['there', DISK], ['here', DISK]]])
      mend()
      later((set) => ({ ...set, moods: ['good'] }))
      await world.pass(FIRST_RETRY_MS)
      expect(shown()).toEqual([['there', 'Update worfy on PC'], ['here', 'Update worfy on PC']])
    })

    it('what the old home cannot read is named with its Machine, on both', async () => {
      await pair()
      const { messages } = world.mac.process!
      const broken = vi.spyOn(messages, 'messages').mockImplementation(() => {
        throw new Error('EACCES: permission denied')
      })
      await world.click(world.mac, { op: 'move' })
      const reason = 'Mac could not read what its Assistant keeps: check its disk'
      expect(shown()).toEqual([['there', reason], ['here', reason]])
      broken.mockRestore()
      await world.pass(FIRST_RETRY_MS)
      expect(world.working()).toEqual(['PC'])
    })

    it('the tries come after a growing pause of five minutes at most, and at once when the link comes back', async () => {
      await pair()
      const mend = refuse(world.pc, 'memory.json')
      await world.click(world.mac, { op: 'move' })
      const tries = (): number => world.calls.filter((call) => call.endsWith('assistantHome.set')).length
      expect(tries()).toBe(1)
      // After 3, 6, 12, 24, 48, 96 and 192 s, and every 300 s from then on.
      await world.pass(381_000)
      expect(tries()).toBe(8)
      await world.pass(LONGEST_MOVE_RETRY_MS - 1)
      expect(tries()).toBe(8)
      await world.pass(1)
      expect(tries()).toBe(9)
      // Each failure is told of once, though the pair is looked at more often.
      world.allow(world.pc, 'read')
      world.allow(world.pc, 'all')
      await world.quiet()
      expect(world.calls.filter((call) => call.endsWith('assistantHome.stuck'))).toHaveLength(tries())
      world.cut()
      mend()
      world.connect()
      await world.quiet()
      expect(world.working()).toEqual(['PC'])
    })

    it('it continues when the other Machine is connected only while it is not', async () => {
      await pair()
      refuse(world.pc, 'memory.json')
      await world.click(world.mac, { op: 'move' })
      const notes = (): string[] => [world.mac, world.pc].map((machine) => machine.process!.move.view().pair!).map(({ machine: { name }, online, problem }) => movingNote({ name, online, problem }))
      expect(notes()).toEqual([`Last try: ${DISK}. worfy tries again by itself`, `Last try: ${DISK}. worfy tries again by itself`])
      world.cut()
      expect(notes()).toEqual([`It continues when PC is connected. Last try: ${DISK}`, `It continues when Mac is connected. Last try: ${DISK}`])
    })

    it('the old home that lets the other one read nothing says so on both, and the move goes on at once when it does', async () => {
      await pair()
      world.silent.add('assistantHome.set')
      await world.click(world.mac, { op: 'move' })
      world.silent.clear()
      world.allow(world.mac, 'off')
      await world.pass(TAKE_SET_MS + FIRST_RETRY_MS)
      const reason = 'Mac gives PC no access: Settings → Machines on Mac'
      expect(shown()).toEqual([['there', reason], ['here', reason]])
      world.allow(world.mac, 'all')
      await world.quiet()
      expect(world.working()).toEqual(['PC'])
    })

    it('worfy starts anew on the new home: it shows the move and its reason once the two are connected', async () => {
      await pair()
      refuse(world.pc, 'memory.json')
      await world.click(world.mac, { op: 'move' })
      await world.restart(world.pc)
      expect(shown()).toEqual([['there', DISK], [null, null]])
      world.connect()
      await world.quiet()
      expect(shown()).toEqual([['there', DISK], ['here', DISK]])
    })

    it('a reason of an earlier move, or of a third Machine, says nothing of this one', async () => {
      await pair()
      world.silent.add('assistantHome.set')
      await world.click(world.mac, { op: 'move' })
      const stuck = (version: number): Promise<IpcResult<unknown>> => world.mac.process!.ipc.call(world['peer'](PC, world.mac), 'assistantHome.stuck', { version, reason: 'of old' }, 'Mac')
      expect(await world.third(world.mac, 'assistantHome.stuck', { version: 2, reason: 'of another' })).toMatchObject({ ok: false, error: expect.stringContaining(NOT_THE_PAIR) })
      expect(await stuck(1)).toMatchObject({ ok: true })
      expect(shown()[0]).toEqual(['there', null])
      await stuck(2)
      expect(shown()[0]).toEqual(['there', 'of old'])
    })
  })

  it('there and back in one process: what the notifications and Summary hold in memory is what came, not what was here', async () => {
    await pair()
    const shows: string[] = []
    /** As startAssistantWindow() and startAssistantSummary() make them, on `machine` until worfy ends. */
    const hold = (machine: Machine) => {
      const { window } = machine.process!
      const notices = new AssistantNotices({ focused: () => false, show: ({ body }) => void shows.push(`${machine.name}: ${body}`), reveal: () => undefined, told: { read: () => window.noticed(), write: (ids) => window.keepNoticed(ids) } })
      const teller = new SummaryTeller({ now: () => world.now, on: () => false, entries: () => [], digest: () => ({ text: '', open: (text) => text }), instructions: () => '', ask: () => Promise.reject(new Error('none goes out')), gate: () => ({ ok: true }), spent: () => undefined, kept: () => window.keptSummary(), keep: (text) => window.keepSummary(text), closed: (text) => text, newId: () => 'new', changed: () => undefined, log: () => undefined })
      window.onReload(() => teller.reload())
      const urgent = (id: string) => ({ ...window.view(), on: true, workHours: true, items: [{ id, title: id, projectName: 'shop', urgent: true, state: 'new' } as AssistantView['items'][number]] })
      return { look: (id: string) => notices.look(urgent(id)), summary: () => teller.view().shown?.text }
    }
    const [mac, pc] = [hold(world.mac), hold(world.pc)]
    const [own, there] = ['run-2', idOn(MAC, digestOf('run-2'))]
    mac.look('an old one')
    expect([shows.splice(0), mac.summary()]).toEqual([['Mac: shop: an old one'], 'The summary of Mac'])
    await world.click(world.mac, { op: 'move' })
    expect(pc.summary()).toBe('The summary of Mac')
    // Told of on the PC, and a new text written there.
    pc.look(there)
    world.pc.process!.window.keepSummary({ id: 'summary-2', at: T0, text: 'Written on the PC', marks: [] })
    expect(shows.splice(0)).toHaveLength(1)
    await world.click(world.mac, { op: 'move' })
    expect(mac.summary()).toBe('Written on the PC')
    mac.look(own)
    expect(shows).toEqual([])
  })

  it('while it is on its way here, neither Machine ends the pair or moves it again', async () => {
    await pair()
    world.silent.add('assistantHome.set')
    await world.click(world.mac, { op: 'move' })
    const ask = (at: Machine, channel: string, input?: unknown): Promise<IpcResult<unknown>> => at.process!.ipc.call(world['peer'](world.other(at).id, at), channel, input, at.name)
    for (const at of [world.mac, world.pc]) expect(await ask(at, 'assistantHome.separate'), at.name).toMatchObject({ ok: false, error: expect.stringContaining(ON_ITS_WAY) })
    // On the Machine it comes to, «the other machine» would be the one it left.
    for (const [machine, reason] of [[world.mac, ON_ITS_WAY], [world.pc, COMES_HERE]] as const) for (const op of ['move', 'separate'] as const) expect(await world.click(machine, { op })).toBe(reason)
    const { move, view } = world.pc.process!
    expect((await move.settings(view)).home).toEqual({ machine: 'Mac', reason: COMES_HERE })
    expect([world.record(world.mac)?.version, world.record(world.pc)?.version]).toEqual([2, 1])
  })

  it('the pair ends while the set is on its way: nothing of it is written', async () => {
    await pair()
    later((set) => (world.pc.process!.agreement.unlinked(MAC), set))
    await world.click(world.mac, { op: 'move' })
    expect([world.record(world.pc), memoryOf(world.pc)]).toEqual([null, pcFiles.memory])
  })

  it('a dialog of the pair as it was before is refused: the Assistant does not go back by the same click', async () => {
    await pair()
    const pairs = [world.mac, world.pc].map((machine) => pairSeenOf(machine.process!.move.view().pair!))
    await world.click(world.mac, { op: 'move' })
    const before = [world.record(world.mac), world.record(world.pc)]
    for (const [index, machine] of [world.mac, world.pc].entries()) for (const op of ['move', 'separate'] as const) expect(await world.click(machine, { op, seen: pairs[index]! })).toBe(STALE)
    // A record of the same version, but with another Machine.
    const now = pairSeenOf(world.mac.process!.move.view().pair!)
    expect(await world.click(world.mac, { op: 'separate', seen: { ...now, machineId: 'another' } })).toBe(STALE)
    expect([world.record(world.mac), world.record(world.pc)]).toEqual(before)
    // Also once it is back where it was: that is another record.
    await world.click(world.mac, { op: 'move' })
    expect(await world.click(world.mac, { op: 'separate', seen: pairs[0]! })).toBe(STALE)
    // And once there is no pair, or one with another Machine.
    await world.click(world.mac, { op: 'separate' })
    expect(await world.click(world.mac, { op: 'move', seen: pairs[0]! })).toBe(STALE)
  })
})

describe('what is of a Project no Linked machine sees', () => {
  const counters = { shown: 1, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }
  const RUN = `${DEMO}|run|run-1|run-stopped|1`
  const own = filled('Demo', DEMO, RUN)
  const demoRule = projectRuleDutyId(DEMO, 'release')
  const offer = (id: string) => ({ id, title: `Of the Demo project: ${id}`, why: 'Why', item: null, prepare: null, createdAt: T0 - HOUR, updatedAt: T0 - HOUR })
  const memory: AssistantMemory = {
    ...macFiles.memory,
    duties: {
      ...macFiles.memory.duties,
      [demoRule]: own.memory.duties[demoRule]!,
      // For the Demo project and another one; for it alone, on and off.
      'waits-for-user': { projects: [SHOP, DEMO], counters, streak: 0 },
      'main-ci-red': { projects: [DEMO], thresholdMinutes: 20, counters, streak: 0 },
      [SLACK]: { projects: [DEMO], enabled: false, counters, streak: 0 },
    },
    rules: [...macFiles.memory.rules, ...own.memory.rules],
    items: { ...macFiles.memory.items, ...own.memory.items },
    proposals: [
      ...macFiles.memory.proposals!,
      // It touches a duty that goes on for another Project too, and one for All Projects: it goes along.
      { ...offer('card-goes'), title: 'Later', change: { duties: { 'waits-for-user': { thresholdMinutes: 9 }, [sourceDutyId('jira')]: { enabled: false } } } },
      ...own.memory.proposals!,
      // The words of these come from an item of the Demo project, whatever they change.
      { ...offer('card-limit'), item: RUN, change: { dailyWakeLimit: 5 } },
      { ...offer('card-schedule'), item: RUN, schedule: { kind: 'change', scheduleId: 'aaaaaaaa-1111-4111-8111-111111111111', action: 'pause' } },
      // Turned on where the duty has no Project of its own, it would be one for All Projects.
      { ...offer('card-duty'), change: { duties: { 'main-ci-red': { enabled: true } } } },
    ],
  }
  const { snoozes, ratings, card, notices, starts } = own.window
  const window: WindowState = {
    ...macFiles.window,
    snoozes: [...macFiles.window.snoozes, ...snoozes],
    ratings: [...macFiles.window.ratings, ...ratings],
    card: { told: { ...macFiles.window.card!.told, ...card!.told } },
    notices: { told: [MAC_RUN, ...notices!.told] },
    starts: [...macFiles.window.starts!, ...starts!],
  }
  const wake: WakeState = { ...macFiles.wake, delivered: { [MAC_RUN]: 1, [RUN]: 1 }, escalated: [MAC_RUN, RUN], pendingSince: { [MAC_RUN]: T0 - HOUR, [RUN]: T0 - HOUR } }
  const has = async (machine: Machine): Promise<void> => {
    machine.localProjects = [DEMO]
    machine.items.push(item(RUN, DEMO, 'snoozed'))
    // The other Project in them is one of `machine`.
    const its = <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll(SHOP, machine.project)) as T
    world.put(machine, its(memory), 'assistant', 'memory.json')
    world.put(machine, its(window), 'assistant', 'window.json')
    world.put(machine, wake, WAKE_FILE)
    await world.restart(machine)
    world.connect()
    await world.quiet()
  }

  it('stays there, and is whole again once the Assistant is back; a duty chosen for it alone is off meanwhile, not for All Projects', async () => {
    const { mac, pc } = world
    await has(mac)
    mac.process!.messages.ingest({ ...message('of Demo'), projectId: DEMO })
    await pair()
    await world.click(mac, { op: 'move' })
    expect(world.working()).toEqual(['PC'])
    expect(world.sets).toHaveLength(1)
    expect(world.sets[0]).not.toContain(DEMO)
    expect(world.sets[0]).not.toContain('Demo')
    const there = memoryOf(pc)
    expect(there.proposals!.map((card) => card.id)).toEqual(['card-Mac', 'card-goes'])
    expect([there.duties['waits-for-user'], there.duties['main-ci-red'], there.duties[SLACK]]).toEqual([
      { projects: [idOn(MAC, SHOP)], counters, streak: 0 },
      { enabled: false, thresholdMinutes: 20, counters, streak: 0 },
      { enabled: false, counters, streak: 0 },
    ])
    // The person changes one of them there, and turns another on for All Projects.
    pc.process!.duties.configure('waits-for-user', { projects: [DOCS] })
    pc.process!.duties.configure(SLACK, { enabled: true })
    await world.click(mac, { op: 'move' })
    expect(world.working()).toEqual(['Mac'])
    const back = memoryOf(mac)
    expect(back.duties['waits-for-user']!.projects).toEqual([idOn(PC, DOCS), DEMO])
    expect(back.duties[SLACK]).toEqual({ enabled: true, counters, streak: 0 })
    // The rest, that of the Demo project alone among it, is as it was.
    expect({ ...back, duties: { ...back.duties, 'waits-for-user': null, [SLACK]: null } }).toEqual({ ...memory, duties: { ...memory.duties, 'waits-for-user': null, [SLACK]: null } })
    expect(windowOf(mac)).toEqual(window)
    expect(world.read(mac, WAKE_FILE)).toEqual(wake)
  })

  it('of the second Machine waits for the Assistant to come there; the rest of what it had does not come back', async () => {
    const { mac, pc } = world
    await has(pc)
    await pair()
    await world.click(mac, { op: 'move' })
    expect(memoryOf(pc).rules.map((rule) => rule.id)).toEqual(['rule-Mac', 'rule-Demo'])
    expect(memoryOf(pc).duties['main-ci-red']).toMatchObject({ projects: [DEMO], thresholdMinutes: 20 })
    expect(windowOf(pc).snoozes.map((snooze) => snooze.itemId)).toEqual([idOn(MAC, digestOf(MAC_RUN)), RUN])
    // Its time comes there.
    await world.pass(3 * HOUR + MIN)
    expect(pc.items.at(-1)).toMatchObject({ id: RUN, state: 'new' })
  })

  it('stays also when the Project was removed from the list before the move', async () => {
    const { mac, pc } = world
    await has(mac)
    mac.localProjects = []
    await pair()
    await world.click(mac, { op: 'move' })
    expect(world.sets[0]).not.toContain(DEMO)
    expect(world.sets[0]).not.toContain('Demo')
    expect(memoryOf(pc).rules.map((rule) => rule.id)).toEqual(['rule-Mac'])
    await world.click(mac, { op: 'move' })
    expect([memoryOf(mac), windowOf(mac)]).toEqual([memory, window])
  })

  it('a Project removed on the old home while the Assistant is away: what comes back of it is there once', async () => {
    const { mac } = world
    await pair()
    await world.click(mac, { op: 'move' })
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac)).toEqual(macFiles.memory)
    expect(windowOf(mac)).toEqual(macFiles.window)
    expect(world.read(mac, WAKE_FILE)).toEqual(macFiles.wake)
  })

  it('what was changed there of such a Project comes back changed', async () => {
    const { mac, pc } = world
    await pair()
    await world.click(mac, { op: 'move' })
    const { duties } = pc.process!
    const [rule, here] = [projectRuleDutyId(idOn(MAC, SHOP), 'release'), projectRuleDutyId(SHOP, 'release')]
    const known = duties.shared()
    expect(known.duties[rule]?.enabled).toBe(false)
    duties.replace({ ...known, duties: { ...known.duties, [rule]: { ...known.duties[rule]!, enabled: true } } })
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac)).toEqual({ ...macFiles.memory, duties: { ...macFiles.memory.duties, [here]: { ...macFiles.memory.duties[here]!, enabled: true } } })
  })

  // worfy-polish ticket 591.
  it('a Project removed while the Assistant is away and put back after its return: its card, its Snooze and its rating waited for it', async () => {
    const { mac } = world
    await pair()
    await world.click(mac, { op: 'move' })
    mac.project = 'another-1a2b3c4d'
    // Both look at the Snoozes meanwhile: the item is not to be found, but it was not dealt with.
    await world.pass(MIN)
    await world.click(mac, { op: 'move' })
    await world.pass(MIN)
    const shown = (): unknown[] => {
      const { items, snoozed, proposals } = mac.process!.window.view()
      return [...items.filter((each) => each.projectId === SHOP), ...snoozed.filter((each) => each.projectId === SHOP)].map((each) => [each.id, each.state, each.proposalId, each.rating]).concat(proposals.map((card) => [card.id]))
    }
    expect(shown()).toEqual([])
    mac.project = SHOP
    expect([memoryOf(mac), windowOf(mac)]).toEqual([macFiles.memory, macFiles.window])
    expect(shown()).toContainEqual([MAC_RUN, 'snoozed', 'card-Mac', 'like'])
    await world.pass(3 * HOUR)
    expect(mac.items.find((each) => each.id === MAC_RUN)!.state).toBe('new')
    expect(windowOf(mac).snoozes).toEqual([])
  })

  it('of such a Project a card and a Snooze that were changed there come back as they are there, and a card closed there stays closed', async () => {
    const { mac, pc } = world
    const [open, closed] = ['card-Mac', 'card-done'].map((id) => ({ ...macFiles.memory.proposals![0]!, id })) as [AssistantProposal, AssistantProposal]
    world.put(mac, { ...macFiles.memory, proposals: [open, closed] }, 'assistant', 'memory.json')
    await world.restart(mac)
    world.connect()
    await world.quiet()
    await pair()
    await world.click(mac, { op: 'move' })
    pc.process!.proposals.update('card-Mac', { title: 'Look again' })
    pc.process!.proposals.remove('card-done', { by: 'assistant', why: 'It goes on' })
    await pc.process!.window.snooze(idOn(MAC, digestOf(MAC_RUN)), 'hour')
    const until = world.now + HOUR
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac).proposals).toMatchObject([{ id: 'card-Mac', title: 'Look again', item: MAC_RUN }, { id: 'card-done', item: MAC_RUN, closed: { why: 'It goes on' } }])
    expect(windowOf(mac).snoozes).toEqual([{ ...macFiles.window.snoozes[0], until }])
  })

  it('an item of such a Project that was snoozed only there sleeps to the time it was given', async () => {
    const { mac, pc } = world
    // The files here name the item by its card alone: they know no revision of it.
    world.put(mac, { ...macFiles.window, snoozes: [], starts: [] }, 'assistant', 'window.json')
    await world.restart(mac)
    world.connect()
    await world.quiet()
    await pair()
    await world.click(mac, { op: 'move' })
    await pc.process!.window.snooze(idOn(MAC, digestOf(MAC_RUN)), 'hour')
    const until = world.now + HOUR
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    expect(windowOf(mac).snoozes).toMatchObject([{ itemId: MAC_RUN, scope: SHOP, until }])
  })

  it('what is kept of an item that is gone from a Project of the list goes, as before', async () => {
    const { mac } = world
    const gone = `${SHOP}|run|r-1|run-stopped|1`
    world.put(mac, { ...macFiles.memory, proposals: [{ ...macFiles.memory.proposals![0]!, id: 'card-gone', item: gone }] }, 'assistant', 'memory.json')
    await world.restart(mac)
    world.connect()
    await world.quiet()
    await pair()
    await world.click(mac, { op: 'move' })
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac).proposals).toEqual([])
  })

  it('a Project removed before the move and put back while the Assistant is away: what stayed of it is in use again', async () => {
    const { mac, pc } = world
    await pair()
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    expect(world.sets[0]).not.toContain(SHOP)
    expect(memoryOf(pc).duties['work-stalled']).toMatchObject({ enabled: false })
    mac.project = SHOP
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac)).toEqual(macFiles.memory)
    expect(windowOf(mac)).toEqual(macFiles.window)
    expect(world.read(mac, WAKE_FILE)).toEqual(macFiles.wake)
  })

  it('what the person deleted on the other Machine stays deleted, though its Project was removed here meanwhile', async () => {
    const { mac, pc } = world
    await pair()
    await world.click(mac, { op: 'move' })
    pc.process!.duties.deleteRule('rule-Mac')
    pc.process!.window.dismissProposal('card-Mac')
    await pc.process!.window.item(idOn(MAC, digestOf(MAC_RUN)), 'wake')
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    expect([memoryOf(mac).rules, memoryOf(mac).proposals, windowOf(mac).snoozes]).toEqual([[], [], []])
  })

  it('what the second Machine had before the pair of a Project it no longer has does not come to life', async () => {
    const { mac, pc } = world
    pc.project = 'another-1a2b3c4d'
    await pair()
    await world.click(mac, { op: 'move' })
    expect([memoryOf(pc).rules, memoryOf(pc).proposals!, windowOf(pc).snoozes.map((snooze) => ({ id: snooze.itemId }))].map((all) => all.map(({ id }) => id))).toEqual([['rule-Mac'], ['card-Mac'], [idOn(MAC, digestOf(MAC_RUN))]])
    expect(memoryOf(pc).duties['work-stalled']!.projects).toEqual([idOn(MAC, SHOP)])
    // It is not lost: it was put aside with the rest.
    expect(world.read(pc, 'assistant', BEFORE_PAIR, 'memory.json')).toEqual(pcFiles.memory)
  })

  it('three times there and back, both restarted each time, the duties given to the other Machine, Projects removed and put back: all is there', async () => {
    const { mac, pc } = world
    await has(mac)
    await pair()
    const both = async (): Promise<void> => {
      for (const machine of [mac, pc]) await world.restart(machine)
      world.connect()
      await world.quiet()
    }
    const cards = memory.proposals!.map((card) => card.id)
    for (const [there, away, back] of [
      // Of the shop nothing goes, then all; the last time it is not in the list at the return either.
      ['another-1a2b3c4d', SHOP, SHOP],
      [SHOP, 'another-1a2b3c4d', SHOP],
      ['another-1a2b3c4d', SHOP, 'another-1a2b3c4d'],
    ] as const) {
      mac.project = there
      await both()
      expect(await world.click(mac, { op: 'move' })).toBeNull()
      await world.serve()
      mac.project = away
      await both()
      expect(world.working()).toEqual(['PC'])
      await world.serve()
      mac.project = back
      await both()
      expect(await world.click(mac, { op: 'move' })).toBeNull()
      expect(world.working()).toEqual(['Mac'])
      await world.serve()
      const now = memoryOf(mac)
      expect({ ...now, proposals: now.proposals!.map((card) => card.id).sort() }).toEqual({ ...memory, proposals: [...cards].sort() })
      expect(now.proposals!.find((card) => card.id === 'card-duty')).toEqual(memory.proposals!.find((card) => card.id === 'card-duty'))
      const { conversation, snoozes, ratings, starts, notices, card } = windowOf(mac)
      expect({ conversation, card }).toEqual({ conversation: window.conversation, card: window.card })
      for (const [found, whole] of [[snoozes, window.snoozes], [ratings, window.ratings], [starts, window.starts], [notices!.told, window.notices!.told]] as const) {
        expect(found).toHaveLength(whole!.length)
        expect(found).toEqual(expect.arrayContaining([...whole!]))
      }
      const { escalated, ...told } = world.read<WakeState>(mac, WAKE_FILE)!
      expect({ ...told, escalated: [...escalated].sort() }).toEqual({ ...wake, escalated: [...wake.escalated].sort() })
      // The other Machine keeps nothing of the Demo project.
      expect(JSON.stringify([memoryOf(pc), windowOf(pc)])).not.toContain(DEMO)
    }
  })

  it('the duties the home gives this Machine do not take away what stayed: a duty of a removed Project is off while it is gone, on once it is back', async () => {
    const { mac, pc } = world
    await pair()
    mac.project = 'another-1a2b3c4d'
    await world.click(mac, { op: 'move' })
    await world.serve()
    const { duties } = mac.process!
    // Without its Project it would cover All Projects here.
    expect([duties.enabled('work-stalled'), duties.shared().duties['work-stalled']?.projects]).toEqual([false, undefined])
    expect(duties.rules().map((rule) => rule.id)).toEqual(['rule-Mac'])
    mac.project = SHOP
    await world.serve()
    expect([duties.enabled('work-stalled'), duties.shared().duties['work-stalled']?.projects]).toEqual([true, [SHOP]])
    // A rule for it made there, given here and deleted there does not stay.
    const made = { ...macFiles.memory.rules[0]!, id: 'rule-made', projectId: idOn(MAC, SHOP), createdAt: T0 }
    pc.process!.duties.replace({ ...pc.process!.duties.shared(), rules: [made] })
    await world.serve()
    expect(duties.rules().map((rule) => rule.id)).toEqual(['rule-Mac', 'rule-made'])
    pc.process!.duties.deleteRule('rule-made')
    await world.serve()
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac)).toEqual(macFiles.memory)
  })

  it('a record of a worfy from before the note: what stays is found by the Projects of today, as before', async () => {
    const { mac } = world
    await has(mac)
    await pair()
    await world.click(mac, { op: 'move' })
    const { left, ...record } = world.read<HomeRecord>(mac, 'assistant', 'home.json')!
    expect(left).toMatchObject({ rules: ['rule-Demo'], cards: ['card-Demo', 'card-limit', 'card-schedule', 'card-duty'], snoozes: [RUN], duties: [demoRule] })
    world.put(mac, record, 'assistant', 'home.json')
    await world.restart(mac)
    world.connect()
    await world.quiet()
    await world.click(mac, { op: 'move' })
    expect([memoryOf(mac), windowOf(mac), world.read(mac, WAKE_FILE)]).toEqual([memory, window, wake])
  })

  it('the disk refuses the note: nothing goes out, and the move goes on once it is written', async () => {
    const { mac, pc } = world
    await has(mac)
    await pair()
    const write = disk.before
    let moving = false
    disk.before = (file) => {
      if (file.startsWith(mac.dir + sep) && file.endsWith('home.json')) {
        if (moving) throw new Error('no space')
        moving = true
      }
      write(file)
    }
    await world.click(mac, { op: 'move' })
    disk.before = write
    expect(world.sets).toEqual([])
    expect(pc.process!.move.view().pair).toMatchObject({ moving: 'here', problem: 'Mac could not write what moves with the Assistant: check its disk' })
    await world.pass(MIN)
    expect(world.working()).toEqual(['PC'])
    await world.click(mac, { op: 'move' })
    expect(memoryOf(mac)).toEqual(memory)
  })

  it('the dialog of a move says on either Machine how many cards stay behind, while there are any', async () => {
    const { mac, pc } = world
    const here = (machine: Machine) => ({ chat: 'everything' as const, jira: machine.process!.view().jira })
    const stay = async (machine: Machine): Promise<string[]> => (await machine.process!.move.notes(here(machine))).filter((note) => note.includes('card'))
    await has(mac)
    await pair()
    expect(await stay(mac)).toEqual(['4 cards stay on this Mac, on no screen until the Assistant is back: PC does not see their Projects'])
    expect(await stay(pc)).toEqual(['4 cards stay on Mac, on no screen until the Assistant is back: this PC does not see their Projects'])
    // One the Assistant has closed is on no screen as it is.
    for (const id of ['card-Demo', 'card-limit']) mac.process!.proposals.remove(id, { by: 'assistant', why: 'Done' })
    mac.process!.proposals.remove('card-schedule')
    expect(await stay(mac)).toEqual(['1 card stays on this Mac, on no screen until the Assistant is back: PC does not see its Project'])
    // It is known without the other Machine too.
    world.cut()
    expect(await stay(mac)).toHaveLength(1)
    world.connect()
    await world.quiet()
    mac.process!.proposals.remove('card-duty')
    expect([await stay(mac), await stay(pc)]).toEqual([[], []])
  })

  it('the dialog counts only the cards the section shows now: none of a removed Project, and none of an item dealt with', async () => {
    const { mac } = world
    const stay = async (): Promise<string[]> => (await mac.process!.move.notes({ chat: 'everything', jira: mac.process!.view().jira })).filter((note) => note.includes('card'))
    const done = `${DEMO}|run|r-1|run-stopped|1`
    await has(mac)
    mac.items.push(item(done, DEMO, 'closed'))
    await pair()
    for (const id of ['card-goes', 'card-limit', 'card-schedule', 'card-duty']) mac.process!.proposals.remove(id)
    expect(await stay()).toEqual([expect.stringMatching(/^1 card stays/u)])
    mac.process!.proposals.create({ title: 'Of an item dealt with', why: 'Why', item: done, prepare: null })
    expect(await stay()).toEqual([expect.stringMatching(/^1 card stays/u)])
    // One of an open item has no card of its own in the section: it is on the item.
    const open = `${DEMO}|run|r-2|run-stopped|1`
    mac.items.push({ ...item(open, DEMO), duty: 'waits-for-user' })
    mac.process!.proposals.create({ title: 'Of an open item', why: 'Why', item: open, prepare: null })
    expect(mac.process!.window.view().proposals.map((card) => card.title)).not.toContain('Of an open item')
    expect(await stay()).toEqual([expect.stringMatching(/^2 cards stay/u)])
    // Of the shop nothing is on the screen, and nothing is said.
    mac.project = 'another-1a2b3c4d'
    expect(await stay()).toEqual([expect.stringMatching(/^2 cards stay/u)])
    mac.localProjects = []
    expect(await stay()).toEqual([])
  })

  it('is still there when the pair ends while the Assistant is away', async () => {
    const { mac } = world
    await has(mac)
    await pair()
    await world.click(mac, { op: 'move' })
    await world.click(mac, { op: 'separate' })
    mac.process!.settings.set({ assistant: { on: true } })
    expect(memoryOf(mac)).toEqual(memory)
    expect(windowOf(mac)).toEqual(window)
  })
})

it('a token in any text goes to the other Machine without its letters; a word of Masking stays as it is', async () => {
  const { mac, pc } = world
  const token = `ghp_${'a1B2'.repeat(9)}`
  const words = (what: string): string => `${what} of the project Blue Heron with ${token}`
  const { memory, window } = macFiles
  world.put(
    mac,
    {
      ...memory,
      rules: [{ ...memory.rules[0]!, text: words('The rule') }],
      proposals: [
        // As long as it may be: what stands for this short password must not make it longer than the other Machine takes.
        { ...memory.proposals![0]!, title: 'The title https://ada:p1x@example.com/ '.padEnd(200, '.'), why: words('The why').padEnd(2_000, '.'), prepare: { projectId: SHOP, text: words('The text') } },
        { id: 'card-3', title: 'Applied', why: 'It is noisy', item: null, prepare: null, createdAt: T0, updatedAt: T0, change: { dailyWakeLimit: 5 }, applied: { at: T0, rows: [{ label: words('The label'), before: words('The before'), after: words('The after') }] } },
        { id: 'card-2', title: 'A Schedule', why: 'Each day', item: null, prepare: null, createdAt: T0, updatedAt: T0, closed: { at: T0, by: 'assistant', why: words('Done') }, schedule: { kind: 'change', scheduleId: 'aaaaaaaa-1111-4111-8111-111111111111', action: 'edit', fields: { prompt: words('The prompt') } } },
      ],
      commitments: [{ ...memory.commitments![0]!, text: words('The promise') }],
      answers: [{ ...memory.answers![0]!, topic: 'keys', text: words('The answer') }],
    },
    'assistant',
    'memory.json',
  )
  // A Session of this very text runs: the card must not offer to start it once more.
  const started = { ...window.starts![0]!, id: memory.proposals![0]!.id }
  world.put(mac, { ...window, starts: [{ ...started, version: digestOf(words('The text')) }], conversation: [{ ...window.conversation[0]!, text: words('The word') }], summary: { ...window.summary!, text: words('The summary') } }, 'assistant', 'window.json')
  await world.restart(mac)
  mac.process!.messages.ingest(message('9', { text: words('The message'), whole: words('The whole message') }))
  world.connect()
  await world.quiet()
  await pair()
  await world.click(mac, { op: 'move' })
  expect(world.working()).toEqual(['PC'])
  expect(world.sets[0]).not.toContain(token)
  const there = JSON.stringify([memoryOf(pc), windowOf(pc), world.read(pc, 'assistant', 'items.json')])
  expect(there).not.toContain(token)
  const [card] = memoryOf(pc).proposals!
  expect(card!.title).toMatch(/^The title https:\/\/ada:\[redacted\]@example\.com\/ \.+$/)
  expect(windowOf(pc).starts!.map((start) => start.version)).toEqual([digestOf(card!.prepare!.text)])
  for (const what of ['The label', 'The before', 'The after', 'The rule', 'The why', 'The text', 'Done', 'The prompt', 'The promise', 'The answer', 'The word', 'The summary', 'The message', 'The whole message']) expect(there).toContain(words(what).replace(token, '[redacted]'))
  // What stays on the Mac is as it was.
  expect(memoryOf(mac).rules[0]!.text).toContain(token)
})

describe('messages of Slack and Jira of no Project', () => {
  const waiting = (machine: Machine): (string | undefined)[] => machine.process!.window.view().items.map((each) => each.title).filter((title) => title.startsWith('Message'))
  const stored = (machine: Machine): { text: string; state: string }[] => machine.process!.messages.items(null).map(({ text, state }) => ({ text, state }))

  it('move with their Snoozes: the new home shows them and one comes due there, though the old one is offline, and none is taken twice', async () => {
    const { mac, pc } = world
    for (const id of ['1', '2']) mac.process!.messages.ingest(message(id))
    const [first] = mac.process!.messages.items(null)
    await mac.process!.window.snooze(first!.id, 'hour')
    await pair()
    await world.click(mac, { op: 'move' })
    expect(waiting(pc)).toEqual(['Message 2'])
    expect(windowOf(pc).snoozes).toContainEqual(expect.objectContaining({ itemId: first!.id, revision: first!.revision, scope: null }))
    // No second copy that could come back.
    expect(stored(mac)).toEqual([])
    world.cut()
    await world.pass(HOUR + MIN)
    expect(waiting(pc).sort()).toEqual(['Message 1', 'Message 2'])
    // A read that goes over the same time brings nothing new, on either Machine.
    for (const machine of [mac, pc]) expect(machine.process!.messages.ingest(message('1'))).toBeNull()
    expect(waiting(pc)).toHaveLength(2)
    // Dismissed there, it is that on the way back too.
    await pc.process!.window.item(first!.id, 'dismiss')
    world.connect()
    await world.quiet()
    await world.click(mac, { op: 'move' })
    expect(stored(mac)).toEqual([
      { text: 'Message 1', state: 'dismissed' },
      { text: 'Message 2', state: 'new' },
    ])
    expect(stored(pc)).toEqual([])
    // Still so in a new process.
    await world.restart(mac)
    expect(stored(mac)).toHaveLength(2)
  })

  it('of the second Machine are put aside when the pair is made', async () => {
    const { mac, pc } = world
    pc.process!.messages.ingest(message('of the PC'))
    mac.process!.messages.ingest(message('of the Mac'))
    await pair()
    expect(stored(pc)).toEqual([])
    expect(world.read<{ items: AttentionItem[] }>(pc, 'assistant', BEFORE_PAIR, 'items.json')!.items.map((each) => each.text)).toEqual(['Message of the PC'])
    await world.click(mac, { op: 'move' })
    expect(stored(pc)).toEqual([{ text: 'Message of the Mac', state: 'new' }])
  })

  /** Two of the PC's own, one of them snoozed; answers what it keeps of them, by the files. */
  const ownOfThePc = async () => {
    const { pc } = world
    for (const id of ['pc-1', 'pc-2']) pc.process!.messages.ingest(message(id))
    await pc.process!.window.snooze(pc.process!.messages.items(null)[0]!.id, 'hour')
    const kept = () => ({ items: world.read<{ items: AttentionItem[] }>(pc, 'assistant', 'items.json')!.items, snoozes: windowOf(pc).snoozes })
    expect(kept().items.map(({ state }) => state)).toEqual(['snoozed', 'new'])
    return kept
  }

  it.each([
    ['is lost', () => void world.loses.add('assistantHome.join')],
    ['comes too late', () => void (world.late = 'assistantHome.join')],
  ])('of the second Machine stay as they were, the Snooze too, when the answer %s and there is no pair; worfy starts anew in between', async (_what, breaks) => {
    const { mac, pc } = world
    const kept = await ownOfThePc()
    const before = kept()
    breaks()
    // The word of either about its record is lost too, until worfy starts anew.
    const deaf = [mac, pc].map((machine) => vi.spyOn(machine.process!.agreement, 'receive').mockResolvedValue())
    expect(await world.click(mac, { op: 'join', machineId: PC })).not.toBeNull()
    await world.held?.()
    await world.quiet()
    for (const spy of deaf) spy.mockRestore()
    expect(world.record(pc)).toMatchObject({ home: MAC, unconfirmed: true })
    expect(kept()).toEqual(before)
    await world.restart(pc)
    expect(kept()).toEqual(before)
    world.connect()
    await world.quiet()
    expect([world.record(mac), world.record(pc)]).toEqual([null, null])
    expect(kept()).toEqual(before)
    // It is the PC's own Assistant again, and the Snooze ends in its time.
    pc.process!.settings.set({ assistant: { on: true } })
    expect(waiting(pc)).toEqual(['Message pc-2'])
    await world.pass(HOUR + MIN)
    expect(waiting(pc).sort()).toEqual(['Message pc-1', 'Message pc-2'])
  })

  it('of the second Machine go once the first one says that it has written the pair, also after a restart', async () => {
    const { mac, pc } = world
    const kept = await ownOfThePc()
    const before = kept()
    // The answer comes through, and the word of the record of the Mac does not.
    vi.spyOn(pc.process!.agreement, 'receive').mockResolvedValue()
    await pair()
    expect([world.record(mac), world.record(pc)]).toEqual([
      { partner: PC, home: MAC, on: true, version: 1 },
      { partner: MAC, home: MAC, on: true, version: 1, unconfirmed: true },
    ])
    expect(kept()).toEqual(before)
    await world.restart(pc)
    expect(kept()).toEqual(before)
    world.connect()
    await world.quiet()
    expect(world.record(pc)).toEqual({ partner: MAC, home: MAC, on: true, version: 1 })
    expect(kept().items).toEqual([])
    expect(world.read<{ items: AttentionItem[] }>(pc, 'assistant', BEFORE_PAIR, 'items.json')!.items).toHaveLength(2)
  })

  it('that have come are not cleared away before the record says that the Assistant is here', async () => {
    const { mac, pc } = world
    mac.process!.messages.ingest(message('1'))
    await pair()
    // The switch is turned on there while the set is on its way, and the disk refuses to turn it back off.
    const { move } = mac.process!
    const real = move.setFor.bind(move)
    vi.spyOn(move, 'setFor').mockImplementationOnce((caller, version) => {
      const set = real(caller, version)
      const before = disk.before
      let writes = 0
      disk.before = (file) => {
        if (file === join(pc.dir, 'app-settings.json') && (writes += 1) === 2) throw new Error('EACCES: permission denied')
        before(file)
      }
      pc.process!.settings.set({ assistant: { on: true } })
      expect(writes).toBe(2)
      return set
    })
    await world.click(mac, { op: 'move' })
    await world.pass(MIN)
    expect([world.record(pc)?.home, stored(pc), stored(mac)]).toEqual([PC, [{ text: 'Message 1', state: 'new' }], []])
  })

  it('are kept on the old home until the other one has them', async () => {
    const { mac, pc } = world
    mac.process!.messages.ingest(message('1'))
    await pair()
    world.loses.add('assistantHome.set')
    await world.click(mac, { op: 'move' })
    world.cut()
    await world.quiet()
    await world.restart(mac)
    expect([stored(mac), stored(pc)]).toEqual([[{ text: 'Message 1', state: 'new' }], []])
    world.connect()
    await world.quiet()
    expect([stored(mac), stored(pc)]).toEqual([[], [{ text: 'Message 1', state: 'new' }]])
  })
})

describe('the end of a pair', () => {
  it('leaves the Assistant where it works, without what is of the other Machine; the other one is off until the person turns it on', async () => {
    await pair()
    await world.click(world.mac, { op: 'move' })
    world.pc.process!.duties.configure('waits-for-user', { projects: [DOCS, idOn(MAC, SHOP)] })
    // One of the settings stands without the item of the Mac it grew from; one that would turn on a duty of the Mac's Project alone does not.
    const [stays] = [
      { title: 'Fewer wakes', item: idOn(MAC, digestOf(MAC_RUN)), change: { dailyWakeLimit: 5 } },
      { title: 'Turn it on', item: null, change: { duties: { 'work-stalled': { enabled: true } } } },
    ].map((card) => world.pc.process!.proposals.create({ ...card, why: 'Why', prepare: null }))
    expect(await world.click(world.mac, { op: 'separate' })).toBeNull()
    const { mac, pc } = world
    expect([world.working(), world.record(mac), world.record(pc)]).toEqual([['PC'], null, null])
    const memory = memoryOf(pc)
    expect(memory.proposals).toEqual([{ ...stays, item: null }])
    expect(memory.rules).toEqual([])
    expect(memory.duties['waits-for-user']!.projects).toEqual([DOCS])
    // It covered a Project of the Mac alone: without that it must not read as one for All Projects.
    expect(memory.duties['work-stalled']).toMatchObject({ enabled: false })
    expect(memory.duties['work-stalled']).not.toHaveProperty('projects')
    expect(JSON.stringify([memory.duties, memory.rules, memory.items, memory.proposals, windowOf(pc).snoozes])).not.toContain(MAC)
    expect(memory.commitments).toEqual(macFiles.memory.commitments)
    // Turned on, the Mac goes on by what it last knew.
    mac.process!.settings.set({ assistant: { on: true } })
    expect(memoryOf(mac)).toEqual(macFiles.memory)
  })

  it('on the home, by a click on the other Machine', async () => {
    await pair()
    expect(await world.click(world.pc, { op: 'separate' })).toBeNull()
    expect([world.working(), world.record(world.mac), world.record(world.pc)]).toEqual([['Mac'], null, null])
    expect(memoryOf(world.mac)).toEqual(macFiles.memory)
  })

  it('after a Remove the second Machine, turned on, works by the last duties it had; what it had before the pair is still there, whole', async () => {
    await pair()
    // What the home gave the PC for its Projects (assistantHome.serve): the duties without those of the Mac alone.
    const { mac, pc } = world
    pc.process!.duties.replace({ duties: { 'work-stalled': { projects: [DOCS], thresholdMinutes: 55, counters: { shown: 0, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 }, streak: 0 } }, rules: [], items: {} })
    world.cut()
    pc.process!.agreement.unlinked(MAC)
    mac.process!.agreement.unlinked(PC)
    await world.quiet()
    expect(world.working()).toEqual(['Mac'])
    pc.process!.settings.set({ assistant: { on: true } })
    expect(world.working()).toEqual(['Mac', 'PC'])
    expect(pc.process!.duties.look([]).duties.find((duty) => duty.id === 'work-stalled')).toMatchObject({ thresholdMinutes: 55, scope: { projects: [DOCS] } })
    expect(world.read(pc, 'assistant', BEFORE_PAIR, 'memory.json')).toEqual(pcFiles.memory)
    expect(world.read(pc, 'assistant', BEFORE_PAIR, 'window.json')).toEqual(pcFiles.window)
  })
})

describe('main refuses a click, and nothing was written', () => {
  const files = (): string => JSON.stringify([world.mac, world.pc].map((machine) => [world.record(machine), memoryOf(machine), windowOf(machine), appSettings(machine), beforePair(machine)]))
  it.each([
    ['is offline', () => world.cut(), 'PC is offline'],
    ['has an older worfy', () => world.unknown.add('assistantHome.join'), 'Update worfy on PC'],
    ['gives no access', () => world.allow(world.pc, 'off'), 'PC gives this Mac no access: Settings → Machines there'],
    ['gives read-only access', () => world.allow(world.pc, 'read'), 'PC gives this Mac read-only access: Settings → Machines there'],
    ['may not read here', () => world.allow(world.mac, 'off'), 'This Mac gives PC no access: Settings → Machines'],
  ])('to share, when the other Machine %s', async (_what, change, reason) => {
    const before = files()
    change()
    expect(world.mac.process!.move.view().machines.find((each) => each.id === PC)?.join).toBe(reason)
    expect(await world.click(world.mac, { op: 'join', machineId: PC })).toBe(reason)
    expect([files(), world.calls]).toEqual([before, []])
  })

  it.each([
    ['is offline', () => world.cut(), 'Mac is offline'],
    ['gives read-only access', () => world.allow(world.mac, 'read'), 'Mac gives this PC read-only access: Settings → Machines there'],
    ['gives no access', () => world.allow(world.mac, 'off'), 'Mac gives this PC no access: Settings → Machines there'],
  ])('to run it here and to separate, when the home %s', async (_what, change, reason) => {
    await pair()
    const before = files()
    change()
    world.calls.length = 0
    expect(world.pc.process!.move.view().pair).toMatchObject({ here: false, move: reason, separate: reason })
    expect([await world.click(world.pc, { op: 'move' }), await world.click(world.pc, { op: 'separate' })]).toEqual([reason, reason])
    expect([files(), world.calls]).toEqual([before, []])
  })

  it.each([
    ['the home', () => world.mac, 'This Mac gives PC no access: Settings → Machines', null],
    ['the other Machine', () => world.pc, 'This PC gives Mac no access: Settings → Machines', null],
  ])('to move, while %s lets the other one read nothing: it could not read the set, or who works', async (_what, at, reason, separate) => {
    await pair()
    world.allow(at(), 'off')
    const before = files()
    expect(at().process!.move.view().pair).toMatchObject({ move: reason, separate })
    expect(await world.click(at(), { op: 'move' })).toBe(reason)
    expect(files()).toEqual(before)
  })

  it('to move it away needs no Full access there: the other Machine only reads the set', async () => {
    await pair()
    world.allow(world.pc, 'read')
    expect(world.mac.process!.move.view().pair).toMatchObject({ move: null, separate: 'PC gives this Mac read-only access: Settings → Machines there' })
    expect(await world.click(world.mac, { op: 'move' })).toBeNull()
    expect(world.working()).toEqual(['PC'])
  })

  it('the other Machine asks and may not: the link refuses it before main hears of it', async () => {
    await pair()
    world.allow(world.mac, 'read')
    const peer = world['peer'](PC, world.mac)
    const ask = (channel: string, input?: unknown): Promise<IpcResult<unknown>> => world.mac.process!.ipc.call(peer, channel, input, 'Mac')
    for (const [channel, input] of [['assistantHome.join', { version: 9, on: true }], ['assistantHome.yield', { version: 1 }], ['assistantHome.separate', undefined]] as const) {
      expect(await ask(channel, input), channel).toMatchObject({ ok: false, error: expect.stringContaining('access is read-only') })
    }
    expect(await ask('assistantHome.settings')).toMatchObject({ ok: true })
  })

  it('a third Machine does not enter a pair, reads no set and no settings, and ends nothing', async () => {
    await pair()
    const before = files()
    expect(await world.third(world.pc, 'assistantHome.join', { version: 9, on: true })).toMatchObject({ ok: false, error: expect.stringContaining('PC already shares its Assistant with another machine') })
    expect(await world.third(world.mac, 'assistantHome.join', { version: 9, on: true })).toMatchObject({ ok: false })
    for (const [channel, input] of [['assistantHome.set', { version: 1 }], ['assistantHome.settings', undefined], ['assistantHome.yield', { version: 1 }], ['assistantHome.separate', undefined]] as const) {
      expect(await world.third(world.mac, channel, input), channel).toMatchObject({ ok: false, error: expect.stringContaining(NOT_THE_PAIR) })
    }
    expect(world.mac.process!.move.view().machines).toEqual([{ id: LAPTOP, name: 'Laptop', join: 'This Mac already shares its Assistant with PC' }])
    expect(await world.click(world.mac, { op: 'join', machineId: LAPTOP })).toBe('This Mac already shares its Assistant with PC')
    expect(files()).toEqual(before)
  })

  it('the set goes to the home of the record in force alone, and only once the Assistant has stopped', async () => {
    await pair()
    const ask = (version: number): Promise<IpcResult<unknown>> => world.mac.process!.ipc.call(world['peer'](PC, world.mac), 'assistantHome.set', { version }, 'Mac')
    expect(await ask(1)).toMatchObject({ ok: false, error: expect.stringContaining(OTHER_VERSION) })
    world.cut()
    world.mac.process!.agreement.handOver()
    expect(await ask(1)).toMatchObject({ ok: false, error: expect.stringContaining(OTHER_VERSION) })
    expect(await ask(2)).toMatchObject({ ok: true, value: { version: 2 } })
    world.mac.process!.settings.on('changed', () => undefined)
    vi.spyOn(world.mac.process!.agreement, 'settingsChanged').mockImplementation(() => undefined)
    world.mac.process!.settings.set({ assistant: { on: true } })
    expect(await ask(2)).toMatchObject({ ok: false, error: expect.stringContaining('has not stopped on Mac yet') })
  })

  it('a click that waits for the other one refuses what that one asks', async () => {
    world.silent.add('assistantHome.join')
    void world.pc.process!.move.change({ op: 'join', machineId: MAC })
    const answer = await world.third(world.pc, 'assistantHome.join', { version: 1, on: true })
    expect(answer).toMatchObject({ ok: false, error: expect.stringContaining(BOTH_ASKED) })
    await world.quiet()
  })
})

describe('worfy ends after any write of any step', () => {
  /** What the person does until it is so, on a Machine whose worfy may have ended in between. */
  interface Step {
    name: string
    /** What was done before; the click, by whom; whether it is done. */
    before(on: World): Promise<unknown>
    by(on: World): Machine
    change: Click
    done(on: World): boolean
    /** Holds at the end. */
    after(on: World): void
  }
  const homeAt = (on: World, machine: Machine): boolean => [on.mac, on.pc].every((each) => on.record(each)?.home === machine.id)
  const wholeAt = (on: World, machine: Machine): void => {
    const names = machine === on.pc ? { run: idOn(MAC, digestOf(MAC_RUN)), shop: idOn(MAC, SHOP) } : { run: MAC_RUN, shop: SHOP }
    expect(on.read<AssistantMemory>(machine, 'assistant', 'memory.json')).toMatchObject({ pauseAfter: 7, rules: [{ id: 'rule-Mac', projectId: names.shop }], commitments: macFiles.memory.commitments, proposals: [{ id: 'card-Mac', item: names.run }] })
    expect(on.read<WindowState>(machine, 'assistant', 'window.json')).toMatchObject({ conversation: macFiles.window.conversation, snoozes: [{ itemId: names.run }] })
    expect(on.read<WakeState>(machine, WAKE_FILE)).toMatchObject({ delivered: { [names.run]: 1 } })
    expect(on.read(machine, CHECK_MARKS_FILE)).toMatchObject({ slack: macMarks.slack, jira: macMarks.jira })
    expect(on.read<{ assistant: unknown }>(machine, 'app-settings.json')!.assistant).toMatchObject({ on: true, dailyWakeLimit: 33 })
  }
  const paired = async (on: World): Promise<void> => void (await pair(on))
  const movedToPc = async (on: World): Promise<void> => {
    await pair(on)
    await on.click(on.mac, { op: 'move' })
  }
  const steps: Step[] = [
    {
      name: 'a pair is made',
      before: async () => undefined,
      by: (on) => on.mac,
      change: { op: 'join', machineId: PC },
      done: (on) => homeAt(on, on.mac),
      after: (on) => {
        wholeAt(on, on.mac)
        const folders = readdirSync(join(on.pc.dir, 'assistant')).filter((name) => name.startsWith(BEFORE_PAIR))
        expect(folders.map((name) => on.read(on.pc, 'assistant', name, 'memory.json'))).toContainEqual(pcFiles.memory)
      },
    },
    { name: 'the Assistant moves away', before: paired, by: (on) => on.mac, change: { op: 'move' }, done: (on) => homeAt(on, on.pc), after: (on) => wholeAt(on, on.pc) },
    { name: 'the Assistant is taken', before: paired, by: (on) => on.pc, change: { op: 'move' }, done: (on) => homeAt(on, on.pc), after: (on) => wholeAt(on, on.pc) },
    { name: 'the Assistant comes back', before: movedToPc, by: (on) => on.mac, change: { op: 'move' }, done: (on) => homeAt(on, on.mac), after: (on) => wholeAt(on, on.mac) },
    {
      name: 'the pair ends',
      before: movedToPc,
      by: (on) => on.mac,
      change: { op: 'separate' },
      done: (on) => on.record(on.mac) === null && on.record(on.pc) === null,
      after: (on) => {
        const { duties, rules } = on.read<AssistantMemory>(on.pc, 'assistant', 'memory.json')!
        expect([on.working(), rules]).toEqual([['PC'], []])
        expect(JSON.stringify(duties)).not.toContain(MAC)
      },
    },
  ]

  it.each(steps.flatMap((step) => (['mac', 'pc'] as const).map((victim) => [step.name, victim, step] as const)))('%s, and worfy of the %s ends', async (_name, victim, step) => {
    let writes = 0
    for (; ; writes += 1) {
      const folder = mkdtempSync(join(root, 'crash-'))
      const on = await begin(folder)
      await step.before(on)
      on[victim].writesLeft = writes
      await on.click(step.by(on), step.change)
      await on.pass(MIN)
      const crashed = on.crashes > 0
      const text = `after ${writes} writes`
      if (crashed) {
        await on.start(on[victim])
        expect(on.working().length, text).toBeLessThan(2)
        on.connect()
        await on.quiet()
        await on.pass(2 * MIN)
        // Before it was written that it goes on by itself, it is as if the person had not clicked.
        if (!step.done(on)) expect([text, await on.click(step.by(on), step.change)]).toEqual([text, null])
        await on.pass(MIN)
      }
      expect([text, step.done(on), on.wrong, on.working().length]).toEqual([text, true, null, 1])
      step.after(on)
      if (!crashed) break
    }
    // The Machine that is asked, or asks, writes something in each step.
    expect(writes).toBeGreaterThan(0)
  }, ms(60_000))
})

describe('Settings → Assistant on the second Machine', () => {
  it('shows the settings of the home by its own names, with what is in force there', async () => {
    await pair()
    const view = await world.pc.process!.move.settings(world.pc.process!.view)
    expect(view.home).toMatchObject({ machine: 'Mac', choice: { assistant: { on: true, dailyWakeLimit: 33, chat: 'own-data' }, assistantSchedule: { checks: { slack: always } } } })
    expect(view.running).toBe(true)
    expect(view.projects).toEqual([
      { id: idOn(MAC, SHOP), name: 'shop' },
      { id: DOCS, name: 'docs' },
    ])
    expect(view.duties.find((duty) => duty.id === 'work-stalled')).toMatchObject({ projects: [idOn(MAC, SHOP)], thresholdMinutes: 40 })
    // A rule names its Project in words, not by an id.
    expect(view.rules).toMatchObject([{ id: 'rule-Mac', text: 'Do not show «run-stopped» of the Project shop' }])
    // On the home it is its own.
    expect((await world.mac.process!.move.settings(world.mac.process!.view)).home).toBeUndefined()
  })

  it('says why it cannot, and shows its own then', async () => {
    await pair()
    world.cut()
    const view = await world.pc.process!.move.settings(world.pc.process!.view)
    expect(view.home).toEqual({ machine: 'Mac', reason: 'Mac is offline' })
    expect(view.duties.map((duty) => duty.id)).toContain('work-stalled')
  })

  it('the dialog of a move says what is another there: the rights of the chat and the switch of a Jira site', async () => {
    await pair()
    const { mac, pc } = world
    const here = (machine: Machine) => ({ chat: chatRightsOf(machine.process!.settings.get()), jira: machine.process!.view().jira })
    expect(await mac.process!.move.notes(here(mac))).toEqual(['On PC the chat may do everything: files, commands, the web', 'On PC the Jira site acme.example.com is off'])
    expect(await pc.process!.move.notes(here(pc))).toEqual(['On this PC the chat may do everything: files, commands, the web', 'On this PC the Jira site acme.example.com is off'])
    pc.process!.settings.set({ assistant: { chat: 'own-data' } })
    pc.process!.jira.setOn(SITE, true)
    expect(await mac.process!.move.notes(here(mac))).toEqual([])
    world.cut()
    expect(await mac.process!.move.notes(here(mac))).toEqual(['What the chat may do is set on each machine: PC did not say what it is there'])
  })
})

it('the file of the chat is the one the Chat reads', () => {
  expect(world.read(world.mac, 'assistant', 'chat.json')).not.toBeNull()
  expect(chatStatePath(world.mac.dir)).toBe(join(world.mac.dir, 'assistant', 'chat.json'))
})
