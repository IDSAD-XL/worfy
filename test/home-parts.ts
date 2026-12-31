// The parts of the app `home.watch` is read from (src/main/home/sources.ts, worfy-mobile ticket 17) as stand-ins that
// answer from memory and tell of a change as the app's do, over a real hub of Asks. What is read and who listens is
// counted. And Projects of the three sizes the spec reckons with (.scratch/worfy-mobile/spec.md, `home`): a quiet one, a
// usual one and a busy one.
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { AsksHub, type AsksProject, type ProjectAskSources } from '../src/main/asks/hub'
import { HomeKeeper } from '../src/main/home/keeper'
import { homeSources, type HomeParts, type OrchestratorNow, type ChatView } from '../src/main/home/sources'
import type { MaskedSessions } from '../src/main/agent/client-events'
import type { WorkflowSubscriber } from '../src/main/workflow/watch'
import type { AgentEvent } from '../src/shared/agent/events'
import type { JournalEvent } from '../src/shared/autopilot/journal'
import type { AutopilotState } from '../src/shared/ipc/autopilot'
import { homeSchema, type Home, type HomeProject } from '../src/shared/ipc/home'
import type { Result } from '../src/shared/results/result'
import { SCHEDULE_STATES, type Schedule } from '../src/shared/schedules/schedule'
import type { Ticket, WorkflowModel } from '../src/shared/workflow/types'
import { NO_MASKING } from './no-masking'
import { ms } from './time-scale'

export const HOUR = 3_600_000
export type HomeSize = 'quiet' | 'usual' | 'busy'

export interface StandInProject {
  id: string
  name: string
  path: string
  localOnly?: true
  paused: boolean
  chats: ChatView[]
  titles: Map<string, string>
  orchestrator: OrchestratorNow | null
  asks: Partial<ProjectAskSources>
  model: WorkflowModel | null
  autopilot: AutopilotState | null
  runs: JournalEvent[][]
  spec: string | null
  schedules: Schedule[]
  results: Result[]
}

/** Who listens to one kind of change. */
class Told<T extends unknown[]> {
  readonly listeners = new Set<(...args: T) => void>()
  on = (listener: (...args: T) => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  tell(...args: T): void {
    for (const listener of [...this.listeners]) listener(...args)
  }
}

export const ticket = (epic: string, num: number, title: string, over: Partial<Ticket> = {}): Ticket => ({
  epic,
  num,
  slug: `ticket-${num}`,
  title,
  statusRaw: 'open',
  state: 'open',
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  ...over,
})

export const doneTicket = (epic: string, num: number, title: string, at: number, pr: number | null = null): Ticket => ticket(epic, num, title, { state: 'done', statusRaw: 'done', statusAt: new Date(at).toISOString(), pr })

export const modelOf = (root: string, tickets: Ticket[], over: Partial<WorkflowModel> = {}): WorkflowModel => ({ root, epics: [], tickets, error: null, branchErrors: [], ...over })

export const autopilotState = (projectId: string, over: Partial<AutopilotState> = {}): AutopilotState => ({
  projectId,
  epic: 'returns',
  status: 'running',
  wave: 1,
  backgroundTasks: 0,
  resumesAt: null,
  reason: null,
  message: null,
  resumable: [],
  stopping: false,
  ticketsInWork: 0,
  harnessBehind: null,
  revision: 1,
  ...over,
})

export const line = (project: string, kind: string, at: number, over: object = {}): JournalEvent => ({ kind, run: 'run-1', project, epic: 'returns', at: new Date(at).toISOString(), ...over }) as unknown as JournalEvent

/** A run whose Waves of one Ticket each took `ms`, one after another up to `until`. */
export function pastRun(project: string, run: string, waves: number, ms: number, until: number): JournalEvent[] {
  const events = [line(project, 'run-started', until - waves * ms, { run })]
  for (let wave = 1; wave <= waves; wave += 1) {
    const at = until - (waves - wave + 1) * ms
    events.push(line(project, 'wave-started', at, { run, wave, tickets: ['01'] }), line(project, 'wave-finished', at + ms, { run, wave, remaining: [] }))
  }
  return events
}

export const daily = (hour: number): Schedule['rule'] => ({ freq: 'DAILY', interval: 1, byHour: [hour], byMinute: 40, start: '2026-11-01T00:40', timeZone: 'UTC' }) as Schedule['rule']
export const schedule = (projectId: string, id: string, hour: number, over: Partial<Schedule> = {}): Schedule => ({ id, projectId, name: `Check the dependencies ${id}`, rule: daily(hour), handledUntil: 0, paused: null, ...over }) as unknown as Schedule

export const toolUse = (tool: string, input: object, at: number, parentToolUseId: string | null = null): AgentEvent => ({ type: 'tool_use', id: `tool-${at}`, name: tool, input, parentToolUseId, at })
export const said = (text: string, at: number): AgentEvent => ({ type: 'text', text, messageId: `message-${at}`, parentToolUseId: null, synthetic: false, at })

export class HomeStandIn {
  readonly projects: StandInProject[] = []
  /** Every read so far: `<what> <Project>`. */
  readonly reads: string[] = []
  /** What fails to read now, as `reads` names it. */
  readonly failing = new Set<string>()
  /** What answers only when the test lets it. */
  readonly held = new Map<string, Promise<void>>()
  now: number
  timing: HomeParts['timing']
  readonly projectList = new Told<[]>()
  readonly chatViews = new Told<[ChatView & { projectId: string }]>()
  /** A new name of a Session Node, an archive. */
  readonly nodeChanges = new Told<[string]>()
  readonly events = new Told<[string, AgentEvent]>()
  readonly autopilots = new Told<[string]>()
  readonly lines = new Told<[JournalEvent]>()
  readonly schedulesChanged = new Told<[string]>()
  readonly workflows = new Map<string, WorkflowSubscriber>()
  readonly transcripts = new Map<string, string>()
  private readonly askChanges = new Told<[string | null]>()
  readonly hub: AsksHub
  private sessions: MaskedSessions = NO_MASKING

  /** `dir`: where the hub of Asks keeps its records. */
  constructor(dir: string, options: { now?: number; sessions?: MaskedSessions; timing?: HomeParts['timing']; asksGapMs?: number } = {}) {
    this.now = options.now ?? Date.parse('2026-12-31T10:00:00.000Z')
    this.sessions = options.sessions ?? NO_MASKING
    this.timing = options.timing
    this.hub = new AsksHub(
      {
        projects: () => this.projects,
        read: async (project: AsksProject) => {
          await this.reading('asks', project.id)
          return { sessions: [], autopilot: null, tickets: [], pullRequests: null, readyToCheck: [], schedules: [], ...this.of(project.id).asks }
        },
        listen: (changed) => this.askChanges.on(changed),
        dataDir: (projectId) => join(dir, projectId),
      },
      { gapMs: options.asksGapMs ?? 10, now: () => this.now },
    )
  }

  /** How many listen to a source now. */
  get listening(): number {
    const told = [this.projectList, this.chatViews, this.nodeChanges, this.events, this.autopilots, this.lines, this.schedulesChanged, this.askChanges]
    return told.reduce((sum, { listeners }) => sum + listeners.size, 0) + this.workflows.size + this.hub.subscriberCount
  }

  of(projectId: string): StandInProject {
    const found = this.projects.find(({ id }) => id === projectId)
    if (found === undefined) throw new Error(`No Project with id ${projectId}`)
    return found
  }

  private async reading(what: string, projectId: string): Promise<void> {
    const name = `${what} ${projectId}`
    this.reads.push(name)
    await this.held.get(name)
    if (this.failing.has(name)) throw new Error(`${name} fails`)
  }

  // ── what changes, told as the app tells it ─────────────────────────────────

  /** An event of a live Session. */
  event(sessionId: string, event: AgentEvent): void {
    this.events.tell(sessionId, event)
  }

  /** A Session Node's view, changed by `over`. */
  chat(projectId: string, nodeId: string, over: Partial<ChatView> = {}): void {
    const project = this.of(projectId)
    const at = project.chats.findIndex((chat) => chat.nodeId === nodeId)
    const view: ChatView = { nodeId, sessionId: nodeId, sdkSessionId: nodeId, state: 'idle', cwd: project.path, backgroundTasks: 0, ...project.chats[at], ...over } as ChatView
    if (at === -1) project.chats.push(view)
    else project.chats[at] = view
    this.chatViews.tell({ ...view, projectId })
  }

  ask(projectId: string, asks: Partial<ProjectAskSources>): void {
    this.of(projectId).asks = asks
    this.askChanges.tell(projectId)
  }

  tickets(projectId: string, tickets: Ticket[], over: Partial<WorkflowModel> = {}): void {
    const project = this.of(projectId)
    project.model = modelOf(project.path, tickets, over)
    this.workflows.get(project.path)?.send({} as never)
  }

  run(projectId: string, state: AutopilotState | null): void {
    this.of(projectId).autopilot = state
    this.autopilots.tell(projectId)
  }

  // ── the parts ──────────────────────────────────────────────────────────────

  parts(): HomeParts {
    return {
      projects: () => this.projects,
      onProjectsChange: this.projectList.on,
      paused: (projectId) => this.of(projectId).paused,
      asks: () => this.hub,
      sessions: () => Object.assign(Object.create(this.sessions) as MaskedSessions, { observe: this.events.on }),
      chats: (projectId) => this.of(projectId).chats,
      onChat: this.chatViews.on,
      orchestrator: (projectId) => this.of(projectId).orchestrator,
      nodes: { name: (projectId, sessionId) => this.of(projectId).titles.get(sessionId) ?? null, saved: () => null, onChange: this.nodeChanges.on },
      title: () => Promise.resolve(null),
      transcript: async (sessionId) => {
        await this.reading('transcript', sessionId)
        return this.transcripts.get(sessionId) ?? null
      },
      workflow: {
        open: (root: string, subscriber: WorkflowSubscriber) => {
          this.workflows.set(root, subscriber)
          return Promise.resolve(this.projects.find(({ path }) => path === root)!.model ?? modelOf(root, []))
        },
        close: (root: string) => Promise.resolve(this.workflows.delete(root)),
        model: async (root: string) => {
          const project = this.projects.find(({ path }) => path === root)!
          await this.reading('model', project.id)
          return project.model
        },
      } as unknown as HomeParts['workflow'],
      autopilot: async (projectId) => {
        await this.reading('autopilot', projectId)
        return this.of(projectId).autopilot
      },
      onAutopilot: this.autopilots.on,
      journal: {
        onLine: this.lines.on,
        recent: async (projectId) => {
          await this.reading('runs', projectId)
          return this.of(projectId).runs
        },
      },
      spec: async (root) => {
        const project = this.projects.find(({ path }) => path === root)!
        await this.reading('spec', project.id)
        return project.spec
      },
      schedules: () => ({
        list: () => this.projects.flatMap(({ schedules }) => schedules),
        stateOf: (one: Schedule) => (one as Schedule & { state?: (typeof SCHEDULE_STATES)[number] }).state ?? 'Active',
        on: (_event: string, listener: (projectId: string) => void) => this.schedulesChanged.listeners.add(listener),
        off: (_event: string, listener: (projectId: string) => void) => this.schedulesChanged.listeners.delete(listener),
      }) as unknown as ReturnType<HomeParts['schedules']>,
      results: async (projectId) => {
        await this.reading('results', projectId)
        return this.of(projectId).results
      },
      now: () => this.now,
      timing: this.timing,
      log: () => undefined,
    }
  }

  // ── Projects ───────────────────────────────────────────────────────────────

  /** A Project with nothing in it. */
  add(id: string, over: Partial<StandInProject> = {}): StandInProject {
    const project: StandInProject = {
      id,
      name: id,
      path: `/home/user/work/${id}`,
      paused: false,
      chats: [],
      titles: new Map(),
      orchestrator: null,
      asks: {},
      model: null,
      autopilot: null,
      runs: [],
      spec: null,
      schedules: [],
      results: [],
      ...over,
    }
    this.projects.push(project)
    return project
  }

  /** A Project as busy as `size` says; `n` tells it from the others. Its chats have said what they do once `speak` ran. */
  addSized(size: HomeSize, n: number): StandInProject {
    const id = `${size}-${String(n).padStart(8, '0')}`
    const at = (minutes: number): number => this.now - minutes * 60_000
    const some = { quiet: { chats: 0, done: 3, results: 2, asks: 0, next: 1 }, usual: { chats: 3, done: 5, results: 4, asks: 1, next: 1 }, busy: { chats: 14, done: 10, results: 4, asks: 4, next: 3 } }[size]
    const project = this.add(id, { name: `${TITLES[n % TITLES.length]!.split(' ')[1]}-shop-${n}` })
    project.orchestrator = { nodeId: `${id}-orchestrator`, sessionId: uuid(n, 99), state: size === 'busy' ? 'busy' : 'idle', backgroundTasks: size === 'busy' ? 3 : 0 }
    for (let c = 0; c < some.chats; c += 1) {
      const sessionId = uuid(n, c)
      project.chats.push({ nodeId: `${id}-node-${c}`, sessionId, sdkSessionId: sessionId, state: c % 3 === 0 ? 'busy' : 'idle', cwd: project.path, backgroundTasks: c % 4 } as ChatView)
      project.titles.set(sessionId, TITLES[(n + c) % TITLES.length]!)
    }
    project.asks = {
      sessions: project.chats.slice(0, some.asks).map(({ sessionId }, a) => ({
        id: sessionId!,
        title: TITLES[(n + a) % TITLES.length]!,
        requests: [a % 2 === 0 ? { requestId: `request-${a}`, type: 'question' as const, at: at(a), text: 'Refunds of a split payment: give the money back to each card in its share, or to the one that was charged last?' } : { requestId: `request-${a}`, type: 'permission' as const, at: at(a), tool: 'Bash', text: 'pnpm vitest run test/unit/refunds.test.ts test/unit/payments.test.ts --reporter=dot' }],
        error: null,
        restart: null,
        product: null,
        poll: null,
      })),
    }
    project.model = modelOf(project.path, [
      ...Array.from({ length: some.done }, (_, d) => doneTicket('payments', d + 1, TITLES[(n + d) % TITLES.length]!, at(60 * (d + 1)), 100 + d)),
      ...Array.from({ length: 5 }, (_, t) => ticket('returns', t + 1, TITLES[(n + t + 3) % TITLES.length]!, { state: t < 2 ? 'done' : 'work', statusRaw: t < 2 ? 'done' : 'claimed' })),
    ])
    project.results = Array.from({ length: some.results + 6 }, (_, r) => ({ id: `card:${id}-card-${r}`, kind: 'card', title: TITLES[(n + r + 5) % TITLES.length]!, at: new Date(at(90 * (r + 1))).toISOString(), origin: {}, image: {}, open: { kind: 'card' } }) as unknown as Result).slice(0, some.results)
    project.schedules = Array.from({ length: some.next }, (_, s) => schedule(id, `${id}-schedule-${s}`, (13 + 2 * s) % 24))
    if (size === 'busy') {
      project.autopilot = autopilotState(id)
      project.spec = '# Returns\n\n## Waves\n\n| Wave | Tickets |\n|---|---|\n| 1 | 01, 02 |\n| 2 | 03, 04, 05 |\n'
      project.runs = [[line(id, 'run-started', at(50)), line(id, 'wave-started', at(40), { wave: 1, tickets: ['03', '04', '05'] })], pastRun(id, 'run-0', 6, HOUR, at(120))]
    }
    return project
  }

  /** 20 Projects as the spec reckons a usual computer: 13 quiet, 5 usual, 2 busy. */
  addTwenty(): void {
    for (let n = 0; n < 20; n += 1) this.addSized(n < 13 ? 'quiet' : n < 18 ? 'usual' : 'busy', n)
  }

  /** Every chat that lives takes a step: call it once somebody listens. */
  speak(round = 0): void {
    for (const project of this.projects) {
      for (const [c, id] of [project.orchestrator?.sessionId ?? null, ...project.chats.map(({ sessionId }) => sessionId)].entries()) {
        if (id === null) continue
        const text = `${STEPS[(c + round) % STEPS.length]!}${round === 0 ? '' : ` (${round})`}`
        this.event(id, c % 2 === 0 ? said(text, this.now - c * 1_000) : toolUse('Bash', { command: text }, this.now - c * 1_000))
      }
    }
  }
}

/** A keeper over `stand` with a clock of the test. */
export function keeping(stand: HomeStandIn) {
  const state = { clock: 0, touches: 0 }
  const parts = stand.parts()
  const keeper = new HomeKeeper(homeSources(parts), parts.sessions, () => (state.touches += 1), () => state.clock)
  const read = async (fresh = false): Promise<Home> => {
    const home = await keeper.read(fresh)
    // The very objects are what a patch is made by.
    expect(homeSchema.parse(home)).toEqual(home)
    return home
  }
  return { keeper, state, read }
}

export const named = (home: Home, id: string): HomeProject => home.projects.find((project) => project.id === id)!

/** Reads until the Results have come: they do after the first answer. */
export async function settled(stand: HomeStandIn, { read, state }: ReturnType<typeof keeping>): Promise<void> {
  const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 5 })
  await read()
  await until(() => expect(stand.reads.filter((what) => what.startsWith('results')).length).toBe(stand.projects.filter(({ localOnly }) => localOnly !== true).length))
  await until(() => expect(state.touches).toBeGreaterThan(0))
  await read()
  stand.reads.length = 0
  state.touches = 0
}

const uuid = (n: number, c: number): string => `0d6f4c9e-${String(n).padStart(4, '0')}-4222-8333-${String(c).padStart(12, '0')}`

const TITLES = [
  'Give a refund back to the card that paid for the order',
  'Show the delivery date in the order list and in the mail',
  'Move the invoices of last year into the archive folder',
  'The basket keeps its goods after the customer signs in',
  'Search by the number of an order finds cancelled ones too',
  'Prices with a discount are rounded the way the bank does it',
  'Check the address of a warehouse before the parcel is made',
]
const STEPS = [
  'The refund of a split payment now goes back to each card in its share; the unit tests pass, the page is next.',
  'pnpm vitest run test/unit/refunds.test.ts test/unit/payments.test.ts --reporter=dot',
  'Reading how the invoices are numbered before the archive folder is made.',
  'git diff --stat main...refunds-by-share -- src/payments src/orders test/unit',
]
