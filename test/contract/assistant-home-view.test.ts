// One screen of the Assistant on both Machines of a pair (worfy-assistant-home ticket 03; ADR-0129). The Assistant works on
// the Mac, the home; the PC shows the same section. Each Machine has its own attention core, duties and section over a
// temporary folder, its real handlers (src/main/ipc/assistant.ts, assistant-home.ts, assistant-home-view.ts) behind the real
// link adapter, and one window. What the windows ask goes through the handlers, as in the app.
//
// No network: a call goes straight into the adapter of the other Machine as JSON, as a frame would, and its answer is held to
// the schema of its channel, as RemoteCalls does; a test cuts the wire, or has it lose an answer. A test waits for a state.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import { Duties } from '../../src/main/assistant/duties/duties'
import { assistantMemoryPath, memoryFileStore } from '../../src/main/assistant/duties/memory'
import type { Moving } from '../../src/main/assistant/home/app'
import { NOT_ON_A_PHONE, NOT_THE_PAIR } from '../../src/main/assistant/home/caller'
import { HomeForward } from '../../src/main/assistant/home/forward'
import { digestOf, idOn, isForeign } from '../../src/main/assistant/home/ids'
import { joinedCore, joinedProjects } from '../../src/main/assistant/home/joined-core'
import { PartnerItems, type PartnerFile } from '../../src/main/assistant/home/partner-items'
import { isHomeHere, type HomeRecord } from '../../src/main/assistant/home/record'
import { MAY_HAVE_BEEN_STARTED, nodeThere, startThere } from '../../src/main/assistant/home/start-there'
import { noteForOther } from '../../src/main/assistant/home/tell'
import { ProposalBook } from '../../src/main/assistant/proposals/book'
import { publicItemId } from '../../src/main/assistant/public-id'
import type { MessageFollower } from '../../src/main/assistant/session/chat'
import type { StepEvent } from '../../src/main/assistant/session/chat-steps'
import { ChatQuestions } from '../../src/main/assistant/session/question'
import { memoryWindowState } from '../../src/main/assistant/window/store'
import { AssistantReveal } from '../../src/main/assistant/window/reveal'
import { AssistantWindow, ITEM_GONE, openTargetOf, PROPOSAL_GONE, START_MADE, START_ON_ITS_WAY, type AssistantRunLike } from '../../src/main/assistant/window/view'
import type { Client } from '../../src/main/clients'
import { assistantHandlers } from '../../src/main/ipc/assistant'
import { assistantHomeHandlers } from '../../src/main/ipc/assistant-home'
import { assistantHomeViewHandlers, NOT_HERE, SCREEN_SPACING_MS } from '../../src/main/ipc/assistant-home-view'
import { defineHandler, registerIpc } from '../../src/main/ipc/index'
import { createLinkIpc, LinkPeer, notOpenRefusal } from '../../src/main/link/ipc-adapter'
import { setErrorMasking } from '../../src/main/link/caller'
import { errorTextForLinked, NOT_SHOWN, requestsForLinked } from '../../src/main/agent/client-events'
import type { ActionJournalLine } from '../../src/shared/assistant/actions'
import { ITEM_LINE_MAX, type AttentionEvent, type AttentionItem } from '../../src/shared/assistant/attention'
import { SUMMARY_HOURS, type AssistantView } from '../../src/shared/assistant/window'
import type { ScheduleFields } from '../../src/shared/schedules/schedule'
import { agentSend } from '../../src/shared/ipc/agent'
import { layoutGet } from '../../src/shared/ipc/layout'
import { ALREADY_ANSWERED, HOME_OPS, movesTo, phoneScreenSchema, SCREEN_OPS, worksOn, type PhoneScreen, type SentScreen } from '../../src/shared/ipc/assistant-home-view'
import { definitionOf, IPC_CHANNEL_PREFIX, type IpcResult } from '../../src/shared/ipc/channels'
import type { AccessLevel } from '../../src/shared/ipc/link'
import { MAY_HAVE_BEEN_SENT, noAnswer, unreachable } from '../../src/shared/ipc/linked'
import { sessionsNew } from '../../src/shared/ipc/sessions'
import { BY_HAND, leaks, maskedSessions, PASSWORD, TOKEN } from '../masked-sessions'
import { removeTestTree } from '../remove'

vi.mock('electron', () => ({
  app: { on: () => undefined, isPackaged: false, getAppPath: () => '/', getVersion: () => '0.0.0' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  webContents: { fromId: () => undefined },
  Notification: class {
    static isSupported = () => false
  },
}))

const temp = mkdtempSync(join(tmpdir(), 'worfy-assistant-home-view-'))
afterAll(() => removeTestTree(temp))

const [MAC, PC, LAPTOP] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
/** The Project of the Mac, of the PC, and the Demo project of the Mac, which never leaves it. */
const [SHOP, DOCS, DEMO] = ['shop-0a1b2c3d', 'docs-9a8b7c6d', 'demo-5e6f7a8b']
const HOUR = 60 * 60_000
/** A Tuesday, inside the work hours. */
const T0 = Date.parse('2026-11-24T10:00:00Z')
const WORK = { days: ['mon', 'tue', 'wed', 'thu', 'fri'] as ('mon' | 'tue' | 'wed' | 'thu' | 'fri')[], windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: 'UTC' }

type Side = 'mac' | 'pc'
const other = (side: Side): Side => (side === 'mac' ? 'pc' : 'mac')
const soon = (run: () => void): (() => void) => {
  const timer = setTimeout(run, 0)
  return () => clearTimeout(timer)
}
const wire = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

/** What a test does to the link: one connection, the access each Machine gives the other, and what is lost. */
class Link {
  online = false
  epoch = 0
  /** What `side` lets the other Machine do. */
  readonly level: Record<Side, AccessLevel> = { mac: 'all', pc: 'all' }
  /** The builds the Machines say. */
  readonly build: Record<Side, string> = { mac: '0.4.0+aaaaaaa', pc: '0.4.0+bbbbbbb' }
  /** The channels whose next answer is lost after the call was made there. */
  readonly loseAnswer = new Set<string>()
  /** The calls each Machine got, by channel. */
  readonly calls: { to: Side; channel: string; input: unknown }[] = []
  /** Changes an answer or an event of a Machine on its way: a worfy of another build. */
  spoil: ((channel: string, payload: unknown) => unknown) | null = null
  /** A slow link: what says that an event is out of its Machine; null: each is at once. */
  slow: (() => void)[] | null = null
  /** How many of the next events are too large for the connection: they do not go, and nothing says that they are out. */
  tooLarge = 0
  readonly adapters = {} as Record<Side, Awaited<ReturnType<typeof createLinkIpc>>>
  readonly peers: Partial<Record<Side, LinkPeer>> = {}
  readonly changed: Record<Side, Set<() => void>> = { mac: new Set(), pc: new Set() }
  /** What each Machine heard of the other, by channel. */
  readonly heard: Record<Side, { channel: string; payload: unknown }[]> = { mac: [], pc: [] }
  readonly onEvent: Record<Side, Set<(channel: string, payload: unknown) => void>> = { mac: new Set(), pc: new Set() }

  peer(to: Side, machineId: string, push: (channel: string, payload: unknown) => void = () => undefined, isPhone: () => boolean = () => false): LinkPeer {
    const id = to === 'mac' ? MAC : PC
    const deliver = (channel: string, payload: unknown, out: () => void): boolean => {
      if (this.tooLarge > 0) {
        this.tooLarge -= 1
        return false
      }
      push(channel, payload)
      if (this.slow === null) out()
      else this.slow.push(out)
      return true
    }
    return new LinkPeer({ machineId, describe: () => machineId, push, deliver, isPhone, local: () => ({ id, name: to, protocol: 1, build: this.build[to] }), warn: () => undefined })
  }

  connect(): void {
    this.online = true
    this.epoch += 1
    for (const to of ['mac', 'pc'] as const) {
      const from = other(to)
      const peer = this.peer(to, from === 'mac' ? MAC : PC, (channel, payload) => {
        const came = wire(this.spoil === null ? payload : this.spoil(channel, payload))
        this.heard[from].push({ channel, payload: came })
        for (const listener of this.onEvent[from]) listener(channel, came)
      })
      peer.setAccess(this.level[to])
      this.peers[to] = peer
    }
    this.tell()
  }

  drop(): void {
    this.online = false
    for (const peer of Object.values(this.peers)) peer.close()
    this.tell()
  }

  /** The connection breaks, and goes on within its time: neither Machine forgets what the other asked of it. */
  pause(): void {
    this.online = false
    this.tell()
  }

  goOn(): void {
    this.online = true
    this.tell()
  }

  setLevel(side: Side, level: AccessLevel): void {
    this.level[side] = level
    this.peers[side]?.setAccess(level)
    if (level !== 'off') this.epoch += 1
    this.tell()
  }

  private tell(): void {
    for (const listeners of Object.values(this.changed)) for (const listener of [...listeners]) listener()
  }

  /** As RemoteCalls.call: never rejects. */
  async call(to: Side, channel: string, input?: unknown): Promise<IpcResult<unknown>> {
    const name = to === 'mac' ? 'Mac' : 'PC'
    const peer = this.peers[to]
    if (!this.online || peer === undefined) return { ok: false, error: unreachable(channel, name) }
    this.calls.push({ to, channel, input: wire(input) })
    const answer = wire(await this.adapters[to].call(peer, channel, wire(input), name))
    if (this.loseAnswer.delete(channel)) return { ok: false, error: noAnswer(channel, name) }
    if (!answer.ok) return answer
    const definition = definitionOf(channel)
    const parsed = definition?.kind === 'invoke' ? definition.output.safeParse(this.spoil === null ? answer.value : this.spoil(channel, answer.value)) : undefined
    return parsed?.success === true ? { ok: true, value: parsed.data } : { ok: false, error: `${channel}: ${name} answered outside the contract` }
  }

  /** How many calls of `op` reached the home. */
  done(op: string): number {
    return this.calls.filter((call) => call.channel === 'assistantHome.do' && (call.input as { op: string }).op === op).length
  }
}

/** A window: what it asks, and what main tells it. */
interface TestWindow {
  ask(channel: string, input?: unknown): Promise<IpcResult<unknown>>
  /** The view it draws now: the last main sent, or answered to `assistant.open`. */
  view(): AssistantView
  open(): Promise<void>
  close(): void
}

let clients = 0
async function windowOf(modules: Parameters<typeof registerIpc>[1]['modules']): Promise<TestWindow> {
  const listeners = new Map<string, (event: IpcMainInvokeEvent, input: unknown) => unknown>()
  await registerIpc({ handle: (channel, listener) => void listeners.set(channel, listener) }, { ...(modules === undefined ? {} : { modules }), isTrustedSender: () => true })
  let drawn: AssistantView | null = null
  let gone: (() => void)[] = []
  let destroyed = false
  const sender = {
    id: ++clients,
    isDestroyed: () => destroyed,
    on: () => undefined,
    once: (_event: string, run: () => void) => void gone.push(run),
    send: (channel: string, payload: unknown) => {
      if (channel === `${IPC_CHANNEL_PREFIX}assistant.changed`) drawn = payload as AssistantView
    },
  }
  const ask: TestWindow['ask'] = async (channel, input) => (await listeners.get(IPC_CHANNEL_PREFIX + channel)!({ senderFrame: { url: 'app://worfy/index.html' }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
  return {
    ask,
    view: () => drawn!,
    open: async () => {
      const result = await ask('assistant.open')
      if (!result.ok) throw new Error(result.error)
      drawn = (result.value as { view: AssistantView }).view
    },
    close: () => {
      destroyed = true
      for (const run of gone) run()
      gone = []
    },
  }
}

const stops: (() => void)[] = []
afterEach(() => {
  setErrorMasking((_input, error) => error)
  for (const stop of stops.splice(0)) stop()
  vi.restoreAllMocks()
})

interface OwnProject {
  id: string
  name: string
  path: string
  localOnly?: true
}

/** worfy on one Machine, wired as src/main/assistant/window/app.ts and ../home/forward-app.ts wire it. */
async function worfyOn(side: Side, link: Link, record: HomeRecord | null, own: { id: string; name: string; localOnly?: true }[], clock: { now: number }) {
  const [id, name] = side === 'mac' ? [MAC, 'Mac'] : [PC, 'PC']
  const there = other(side)
  const dir = mkdtempSync(join(temp, `${name}-`))
  const projects: OwnProject[] = own.map((project) => ({ ...project, path: join(dir, project.name) }))
  for (const project of projects) mkdirSync(project.path)
  const now = (): number => clock.now
  /** `stuck`: why the last try of a move from here failed; `coming`: a move here that is not done yet. */
  const machine = { record, stuck: null as string | null, coming: null as { problem: string | null } | null }
  const moving = (): Moving | null => (machine.record?.moving === true ? { to: 'there', problem: machine.stuck } : machine.coming === null ? null : { to: 'here', ...machine.coming })
  const core = new AttentionCore({
    now,
    store: attentionFileStore(attentionPaths((project) => join(dir, 'data', project), join(dir, 'data'))),
    projects: () => projects.map((project) => project.id),
    dutyOf: (event) => new Duties({ now, store: { read: () => undefined, write: () => undefined } }).dutyOf(event),
    settings: () => ({ timeZone: 'UTC' }),
  })
  const state = (machineId: string) => {
    const to = machineId === PC ? 'pc' : 'mac'
    return { name: to === 'mac' ? 'Mac' : 'PC', online: link.online, access: link.level[to], epoch: link.epoch, build: link.online ? link.build[to] : undefined }
  }
  const works = (): boolean => machine.record === null || isHomeHere(machine.record)
  let file: PartnerFile | null = null
  const partner = new PartnerItems({
    partner: () => (machine.record !== null && isHomeHere(machine.record) ? machine.record.partner : null),
    link: (machineId) => ({ ...state(machineId), refuses: state(machineId).access === 'off' }),
    call: (_machine, channel, input) => link.call(there, channel, input),
    store: { read: () => file, write: (next) => void (file = structuredClone(next)) },
    later: soon,
    log: () => undefined,
  })
  const joined = joinedCore(core, partner)
  const all = () => joinedProjects(projects, partner, link.level[there] === 'all')
  const duties = new Duties({ now, store: memoryFileStore(assistantMemoryPath(dir)), projects: () => all().map((project) => project.id), away: (each) => partner.away(each), projectRules: (each) => (isForeign(each) ? partner.rules(each) : []) })
  const journal: ActionJournalLine[] = []
  const took = new Set<() => void>()
  let proposed = 0
  const proposals = new ProposalBook({ now, id: () => `p-${++proposed}` })
  /** What the user wrote to the Assistant, and what it answers. */
  const chat = { asked: [] as string[], follow: [] as MessageFollower[], answer: Promise.resolve<AssistantRunLike>({ outcome: 'answered', text: 'Two things wait.', trouble: null } as AssistantRunLike) }
  const started: { projectId: string; text: string }[] = []
  /** The Session Nodes the person deleted from the Canvas here. */
  const deleted = new Set<string>()
  /** The Schedules of this Machine: the Project of each, by its id. */
  const schedules = new Map<string, string>()
  const window = memoryWindowState()
  const nodeOf = (_project: string, sessionId: string): string => `node-${sessionId}`
  const summary = { open: vi.fn(), close: vi.fn(), again: vi.fn() }
  const text = { shown: null as { id: string; at: number; text: string } | null }
  const questions = new ChatQuestions()
  const section = new AssistantWindow({
    now,
    core: () => joined,
    duties,
    projects: all,
    elsewhere: () => !works(),
    proposals,
    journal: () => [...journal, ...partner.journal()].sort((a, b) => a.at - b.at),
    usage: () => ({ today: 100, week: 1_000, shares: [] }),
    workHours: () => WORK,
    store: window,
    assistant: () =>
      works()
        ? {
            userMessage: (said, follow) => {
              chat.follow.push(follow)
              chat.asked.push(said)
              return chat.answer
            },
            newChat: () => undefined,
            tell: () => undefined,
            compacting: () => false,
          }
        : null,
    questions,
    nodeOf,
    start: (projectId, words) => {
      started.push({ projectId, text: words })
      return { nodeId: `n-${started.length}`, sessionId: `s-${started.length}` }
    },
    startThere: (projectId, words) => startThere({ link: () => state(there === 'mac' ? MAC : PC), call: (channel, input) => link.call(there, channel, input), vendor: 'claude' }, projectId.slice(projectId.indexOf('/') + 1), words),
    hasNode: (_project, nodeId) => !deleted.has(nodeId),
    nodeThere: (projectId, nodeId) => nodeThere({ link: () => state(there === 'mac' ? MAC : PC), call: (channel, input) => link.call(there, channel, input) }, projectId.slice(projectId.indexOf('/') + 1), nodeId),
    projectOfSchedule: (schedule) => schedules.get(schedule) ?? null,
    summaryText: () => ({ shown: text.shown, writing: false, problem: null }),
    siteOf: (item) => (item.source === 'jira' ? new URL(item.message!.url).host : null),
  })
  const unread: string[] = []
  const forward = new HomeForward({
    pair: () => (machine.record === null ? null : { partner: machine.record.partner, here: isHomeHere(machine.record), moving: moving() }),
    self: () => ({ id, name, build: link.build[side] }),
    link: state,
    call: (_machine, channel, input) => link.call(there, channel, input),
    items: () => [null, ...projects.map((project) => project.id)].flatMap((scope) => core.items(scope)),
    openOf: (item) => openTargetOf(item, nodeOf),
    hasNode: (_project, nodeId) => !deleted.has(nodeId),
    knownAt: () => partner.readAt(),
    notRead: () => unread,
    later: soon,
    log: () => undefined,
  })
  const masking = maskedSessions(dir)
  const screens: (() => void)[] = []
  const sessions = { made: [] as { projectId: string }[], sent: [] as { sessionId: string; text: string }[], refuse: null as string | null }
  const own1 = assistantHandlers(() => section, () => new AssistantReveal<Client>(), undefined, undefined, () => masking.sessions, () => summary, () => forward)
  const modules = {
    './assistant.ts': () => Promise.resolve(own1),
    './assistant-home.ts': () =>
      Promise.resolve(assistantHomeHandlers({ now, record: () => machine.record, servesPair: () => false, core: () => core, projects: () => projects, followProjects: () => () => undefined, rules: () => [], journal: () => journal, followJournal: (listener) => (took.add(listener), () => void took.delete(listener)), sessions: () => masking.sessions })),
    './assistant-home-view.ts': () =>
      Promise.resolve(
        assistantHomeViewHandlers({
          self: () => ({ id, name }),
          nameOf: (machineId) => state(machineId).name,
          record: () => machine.record,
          moving,
          section: () => section,
          sessions: () => masking.sessions,
          summary: () => summary,
          operations: () => own1,
          tell: () => Promise.reject(new Error('no notification in this test')),
          later: (run, ms) => {
            expect(ms).toBe(SCREEN_SPACING_MS)
            screens.push(run)
            return () => void screens.splice(screens.indexOf(run) >>> 0, 1)
          },
        }),
      ),
    // The two calls Start makes there: a Session of the Project, and its first message.
    './sessions.ts': () =>
      Promise.resolve([
        defineHandler(sessionsNew, ({ projectId }) => {
          sessions.made.push({ projectId })
          return { projectId, nodeId: `n-there-${sessions.made.length}`, vendor: 'claude', sessionId: 's-there', sdkSessionId: null, state: 'idle', error: null, cwd: dir, model: null, version: 1 } as never
        }),
        defineHandler(agentSend, ({ sessionId, text: words }) => {
          if (sessions.refuse !== null) throw new Error(sessions.refuse)
          sessions.sent.push({ sessionId, text: words })
          return undefined as never
        }),
      ]),
    './layout.ts': () =>
      Promise.resolve([
        defineHandler(layoutGet, ({ projectId }) => {
          // As ProjectStore.get().
          if (!projects.some((project) => project.id === projectId)) throw new Error(`No Project with id ${projectId}`)
          const ids = [...started.map((_each, index) => `n-${index + 1}`), ...sessions.made.map((_each, index) => `n-there-${index + 1}`)].filter((node) => !deleted.has(node))
          return { projectId, layout: { nodes: ids.map((node) => ({ id: node, kind: 'session', x: 0, y: 0, w: 10, h: 10, z: 0, data: {} })), viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 } as never
        }),
      ]),
  }
  link.adapters[side] = await createLinkIpc({ modules, isLinked: () => true })
  const look = (): void => {
    partner.look()
    forward.look()
  }
  link.changed[side].add(look)
  link.onEvent[side].add((channel, payload) => {
    if (channel === 'assistantHome.itemsChanged') partner.changedThere(machine.record?.partner ?? '')
    if (channel === 'assistantHome.changed') forward.changedThere(machine.record?.partner ?? '', payload as never)
  })
  stops.push(questions.onChange(() => section.changed()), section.watch(), () => partner.stop(), () => forward.stop())
  const shown = await windowOf({ './assistant.ts': modules['./assistant.ts'] })
  return {
    id,
    name,
    core,
    projects,
    section,
    forward,
    partner,
    /** The Projects of the other Machine that could not be read there. */
    unread,
    duties,
    proposals,
    journal,
    /** The journal file took a line. */
    record: (line: ActionJournalLine) => {
      journal.push(line)
      for (const listener of took) listener()
    },
    chat,
    started,
    deleted,
    schedules,
    summary,
    text,
    questions,
    file: window,
    masking,
    sessions,
    machine,
    modules,
    window: shown,
    /** The pause after the last screen is over. */
    paused: () => screens.length,
    pauseOver: () => {
      for (const run of screens.splice(0)) run()
    },
  }
}

const question = (session: string, projectId: string, over: Partial<AttentionEvent> = {}): AttentionEvent => ({
  source: 'session',
  id: `${session}:question`,
  revision: 'r-1',
  projectId,
  at: T0 - HOUR,
  subject: { kind: 'session', id: session, label: session },
  kind: 'question',
  text: `Asks: ${session}?`,
  ...over,
})

/** The pair with an item on each Machine and one of the Demo project, connected, and both windows open. */
async function pair({ connect = true }: { connect?: boolean } = {}) {
  const clock = { now: T0 }
  const link = new Link()
  const mac = await worfyOn('mac', link, { partner: PC, home: MAC, on: true, version: 1 }, [{ id: SHOP, name: 'shop' }, { id: DEMO, name: 'demo', localOnly: true }], clock)
  const pc = await worfyOn('pc', link, { partner: MAC, home: MAC, on: true, version: 1 }, [{ id: DOCS, name: 'docs' }], clock)
  const onMac = mac.core.ingest(question('sess-mac', SHOP))!
  const onPc = pc.core.ingest(question('sess-pc', DOCS))!
  const demo = mac.core.ingest(question('sess-demo', DEMO))!
  if (connect) link.connect()
  await mac.window.open()
  await pc.window.open()
  /** The pauses between the screens end until `check` holds: the last screen always comes. */
  const until = (check: () => void): Promise<void> =>
    vi.waitFor(() => {
      mac.pauseOver()
      check()
    })
  /** The ids of the two items in the window of a Machine. */
  const ids = { onMac: { mac: onMac.id, pc: idOn(MAC, digestOf(onMac.id)) }, onPc: { mac: idOn(PC, digestOf(onPc.id)), pc: onPc.id } }
  if (connect && link.level.mac !== 'off') await until(() => expect(pc.window.view().items.map((item) => item.id).sort()).toEqual([ids.onMac.pc, ids.onPc.pc].sort()))
  return { clock, link, mac, pc, onMac, onPc, demo, ids, until }
}
const itemIn = (view: AssistantView, id: string) => [...view.items, ...view.snoozed].find((item) => item.id === id)

describe('the same screen on both Machines', () => {
  it('each item stands under the name its own window knows, with its Open and its Project; the Demo project does not leave', async () => {
    const { link, mac, pc, ids, demo } = await pair()
    const view = pc.window.view()
    expect(view.home).toEqual({ here: false, machine: { id: MAC, name: 'Mac' }, online: true, access: 'all' })
    expect(view.on).toBe(true)
    expect(itemIn(view, ids.onPc.pc)).toMatchObject({ projectId: DOCS, projectName: 'docs', open: { kind: 'session', projectId: DOCS, nodeId: 'node-sess-pc' } })
    expect(itemIn(view, ids.onMac.pc)).toMatchObject({ projectId: idOn(MAC, SHOP), projectName: 'shop', open: { kind: 'session', projectId: idOn(MAC, SHOP) } })
    expect(view.summary).toMatchObject({ waiting: 2, first: expect.arrayContaining([ids.onPc.pc]) as unknown })
    expect(view.projects).toBe(2)
    expect(JSON.stringify(view)).not.toMatch(/demo/iu)
    // No raw id of an item goes: it may hold a source's text.
    expect(link.heard.pc.length).toBeGreaterThan(0)
    expect(JSON.stringify([view, await link.call('mac', 'assistantHome.open'), link.heard.pc])).not.toContain(mac.core.items(SHOP)[0]!.id)
    expect(itemIn(mac.window.view(), demo.id)).toBeDefined()
    expect(mac.window.view().home).toEqual({ here: true, machine: { id: PC, name: 'PC' }, online: true, access: 'all', knownAt: T0 })
    // A Project of the other Machine that could not be read there is named to the window, by its name here.
    mac.unread.push(idOn(PC, DOCS))
    expect(await mac.window.ask('assistant.open')).toMatchObject({ ok: true, value: { view: { home: { here: true, notRead: [idOn(PC, DOCS)] } } } })
  })

  it('a like, a Snooze and a message of the chat from the other Machine show on both; the answer of the model came to both', async () => {
    const { link, mac, pc, ids, until } = await pair()
    expect(await pc.window.ask('assistant.rate', { target: { kind: 'item', id: ids.onMac.pc }, rating: 'like' })).toEqual({ ok: true, value: { rule: null } })
    await until(() => expect([itemIn(mac.window.view(), ids.onMac.mac)?.rating, itemIn(pc.window.view(), ids.onMac.pc)?.rating]).toEqual(['like', 'like']))

    const until3 = T0 + 3 * HOUR
    expect(await pc.window.ask('assistant.snooze', { itemId: ids.onPc.pc, choice: 'three-hours' })).toEqual({ ok: true, value: { until: until3 } })
    expect(await pc.window.ask('assistant.snooze', { itemId: ids.onMac.pc, choice: 'three-hours' })).toEqual({ ok: true, value: { until: until3 } })
    expect([pc.core.items(DOCS)[0]?.state, mac.core.items(SHOP)[0]?.state]).toEqual(['snoozed', 'snoozed'])
    await until(() => {
      expect(mac.window.view().snoozed.map((item) => [item.id, item.snoozedUntil]).sort()).toEqual([[ids.onMac.mac, until3], [ids.onPc.mac, until3]].sort())
      expect(pc.window.view().snoozed.map((item) => [item.id, item.snoozedUntil]).sort()).toEqual([[ids.onMac.pc, until3], [ids.onPc.pc, until3]].sort())
    })

    let answered: (run: AssistantRunLike) => void = () => undefined
    mac.chat.answer = new Promise((resolve) => (answered = resolve))
    expect(await pc.window.ask('assistant.send', { text: 'What waits?' })).toEqual({ ok: true, value: {} })
    const said = (view: AssistantView) => view.conversation.map((message) => [message.who, message.state, message.text])
    await until(() => expect([said(mac.window.view()), said(pc.window.view())]).toEqual([[['you', 'done', 'What waits?'], ['assistant', 'pending', '']], [['you', 'done', 'What waits?'], ['assistant', 'pending', '']]]))
    answered({ outcome: 'answered', text: 'Two things wait.', trouble: null } as AssistantRunLike)
    await until(() => expect([said(mac.window.view())[1], said(pc.window.view())[1]]).toEqual([['assistant', 'done', 'Two things wait.'], ['assistant', 'done', 'Two things wait.']]))
    expect([mac.chat.asked, link.done('send'), pc.chat.asked]).toEqual([['What waits?'], 1, []])
  })

  // worfy-polish ticket 610: each window writes the time by its own clock (src/renderer/assistant/Answer.tsx).
  it('an answer the Limits refused comes with the moment of their reset', async () => {
    const { mac, pc, until } = await pair()
    mac.chat.answer = Promise.resolve({ outcome: 'failed', text: null, trouble: { kind: 'limits', until: T0 + HOUR } } as AssistantRunLike)
    await pc.window.ask('assistant.send', { text: 'What waits?' })
    await until(() => expect([mac.window.view(), pc.window.view()].map((view) => view.conversation[1]?.time?.at)).toEqual([T0 + HOUR, T0 + HOUR]))
    expect(pc.window.view().conversation[1]!.text).toContain(`They reset at ${pc.window.view().conversation[1]!.time!.words}:`)
  })

  // worfy-polish ticket 558.
  it('the steps of an answer, a message that waits, its × and Stop: seen and done from the other Machine too', async () => {
    const { link, mac, pc, until } = await pair()
    const answered: ((run: AssistantRunLike) => void)[] = []
    const ask = async (text: string) => {
      mac.chat.answer = new Promise((resolve) => answered.push(resolve))
      expect(await pc.window.ask('assistant.send', { text })).toEqual({ ok: true, value: {} })
    }
    await ask('First')
    const long = 'word '.repeat(200)
    const steps: StepEvent[] = [
      { type: 'tool_use', id: 't-1', name: 'Bash', input: { command: `echo ${TOKEN} ${long}` }, parentToolUseId: null, at: T0 },
      { type: 'tool_result', toolUseId: 't-1', content: 'no such file', isError: true, parentToolUseId: null, at: T0 + 1000 },
    ]
    mac.chat.follow[0]!.onSteps!(steps)
    await ask('Second')
    await ask('Third')
    const rows = (view: AssistantView) => view.conversation.map((message) => `${message.who}:${message.waiting === true ? 'waiting' : message.state}`)
    const wanted = ['you:done', 'assistant:pending', 'you:waiting', 'you:waiting']
    await until(() => expect([rows(mac.window.view()), rows(pc.window.view()), pc.window.view().work?.events.length]).toEqual([wanted, wanted, 2]))
    // The name, the state and the time of the step: the command and its output stay on the Machine it ran on (ADR-0129, point 8).
    const bare = [
      { type: 'tool_use', id: 't-1', name: 'Bash', input: {}, parentToolUseId: null, at: T0 },
      { type: 'tool_result', toolUseId: 't-1', content: '', isError: true, parentToolUseId: null, at: T0 + 1000 },
    ]
    expect(pc.window.view().work).toEqual({ messageId: expect.any(String) as unknown, first: 0, bare: true, events: bare })
    expect(mac.window.view().work).toMatchObject({ events: [{ input: { command: expect.stringContaining('echo') as unknown } }, { content: 'no such file' }] })
    const [, first, , third] = pc.window.view().conversation.map((message) => message.id)

    expect(await pc.window.ask('assistant.unsend', { messageId: third })).toEqual({ ok: true, value: { removed: true } })
    expect(await pc.window.ask('assistant.stop', { messageId: first })).toEqual({ ok: true, value: { stopped: true } })
    expect(mac.chat.follow.map((each) => each.signal!.aborted)).toEqual([true, false, true])
    answered[0]!({ outcome: 'interrupted', text: null, trouble: null } as AssistantRunLike)
    mac.chat.follow[1]!.onStart!()
    await until(() => expect(pc.window.view().conversation.map((message) => message.state)).toEqual(['done', 'failed', 'done', 'pending']))
    expect(pc.window.view()).not.toHaveProperty('work')
    // The strip above an answer that ended, and one step of it, are as bare; with Read only as well.
    link.setLevel('mac', 'read')
    await until(() => expect(pc.window.view().home).toMatchObject({ access: 'read' }))
    const strips = async (window: typeof mac.window, input: object) => ((await window.ask('assistant.steps', input)) as { value: { strips: { first: number; events: StepEvent[] }[] } }).value.strips
    const strip = await strips(pc.window, { messageIds: [first] })
    expect(strip).toEqual([{ messageId: first, first: 0, bare: true, events: bare }])
    expect(await strips(pc.window, { messageIds: [first], index: 0 })).toEqual(strip)
    const [whole] = await strips(mac.window, { messageIds: [first], index: 0 })
    expect((whole!.events[0] as { input: { command: string } }).input.command).toContain(long)
    for (const text of [TOKEN, 'word word', 'no such file']) expect(JSON.stringify([strip, link.heard.pc]), text).not.toContain(text)
    expect(await pc.window.ask('assistant.stop', { messageId: 'any' })).toMatchObject({ ok: false, error: expect.stringContaining('read-only access') as unknown })
  })

  it('a home whose worfy has no steps and no Stop yet: the click says which Machine to update', async () => {
    const { link, mac, pc } = await pair()
    link.build.mac = '0.3.0+aaaaaaa'
    vi.spyOn(link.adapters.mac, 'call').mockImplementation((_peer, channel) => Promise.resolve({ ok: false, error: channel === 'assistantHome.do' ? `${channel}: invalid input\n✖ Invalid option → at op` : notOpenRefusal(channel) }))
    for (const [channel, input] of [['assistant.stop', { messageId: 'm' }], ['assistant.unsend', { messageId: 'm' }], ['assistant.steps', { messageIds: ['m'] }]] as const)
      expect(await pc.window.ask(channel, input), channel).toMatchObject({ ok: false, error: expect.stringContaining('Update worfy on Mac') as unknown })
    expect(mac.chat.asked).toEqual([])
  })

  // worfy-polish ticket 556: what the chat may do is allowed on the Machine it does it on.
  it('a question of the chat stands at the home; the other Machine knows only that one waits there, and cannot answer it', async () => {
    const { mac, pc, until } = await pair()
    const command = `rm -rf ${TOKEN}/*`
    const asked = mac.questions.asker.ask({ toolName: 'Bash', subject: 'Bash', title: null, description: null, blockedPath: null, suggestions: [], toolUseId: 'toolu_1', input: { command }, remember: null, signal: new AbortController().signal, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }] } as never)
    await until(() => expect(pc.window.view().asks).toBe(1))
    expect(mac.window.view()).toMatchObject({ questions: [{ input: { command } }] })
    expect(mac.window.view()).not.toHaveProperty('asks')
    expect(pc.window.view()).not.toHaveProperty('questions')
    expect(JSON.stringify(pc.window.view())).not.toMatch(/rm -rf/u)
    const [question] = mac.window.view().questions!
    const allow = question!.options.find((option) => option.kind === 'allow')!.id
    expect(await pc.window.ask('assistant.answer', { requestId: question!.requestId, optionId: allow })).toMatchObject({ ok: false, error: expect.stringContaining('Change this on Mac') as unknown })
    expect(mac.questions.open()).toHaveLength(1)
    expect(await mac.window.ask('assistant.answer', { requestId: question!.requestId, optionId: allow })).toEqual({ ok: true, value: { answered: true } })
    expect(await asked).toBe(allow)
    await until(() => expect(pc.window.view()).not.toHaveProperty('asks'))
  })

  it('a dislike on the other Machine hides the item on both, by a rule in the words of its Project, and Show again takes it back', async () => {
    const { mac, pc, ids, until } = await pair()
    const result = (await pc.window.ask('assistant.rate', { target: { kind: 'item', id: ids.onPc.pc }, rating: 'dislike' })) as { value: { rule: { id: string; text: string } } }
    expect(result.value.rule.text).toContain('for the Project docs')
    await until(() => expect([mac.window.view().hidden.map((each) => each.item.id), pc.window.view().hidden.map((each) => each.item.id)]).toEqual([[ids.onPc.mac], [ids.onPc.pc]]))
    expect(pc.window.view().hidden[0]!.rule.text).toBe(result.value.rule.text)
    expect(await pc.window.ask('assistant.forgetRule', { ruleId: result.value.rule.id })).toEqual({ ok: true, value: {} })
    await until(() => expect(pc.window.view().items.map((item) => item.id)).toContain(ids.onPc.pc))
  })

  it('the journal has the lines of both Machines by time; a like of a line from the other Machine finds it', async () => {
    const { mac, pc, ids, until, onMac, onPc } = await pair()
    const line = (at: number, item: AttentionItem): ActionJournalLine => ({ at, action: 'wake-orchestrator', by: 'main', item: item.id, duty: null, projectId: item.projectId, itemKind: item.kind, itemText: item.text, mode: 'self', sessionId: null, outcome: 'done' })
    mac.journal.push(line(T0 - 2_000, onMac))
    pc.journal.push(line(T0 - 1_000, onPc))
    pc.core.ingest(question('news', DOCS, { kind: 'turn-end' }))
    await until(() => expect(pc.window.view().journal.map((row) => row.cause.itemId)).toEqual([ids.onPc.pc, ids.onMac.pc]))
    expect(mac.window.view().journal.map((row) => row.cause.itemId)).toEqual([ids.onPc.mac, ids.onMac.mac])
    for (const row of pc.window.view().journal) expect(await pc.window.ask('assistant.rate', { target: { kind: 'journal', id: row.id }, rating: 'like' }), row.id).toEqual({ ok: true, value: { rule: null } })
    await until(() => expect([mac.window.view(), pc.window.view()].map((view) => view.journal.map((row) => row.rating))).toEqual([['like', 'like'], ['like', 'like']]))
  })

  it('screens come once a second at most, the last one at the end, and the chat in them only when it changed', async () => {
    const { link, mac, pc, until } = await pair()
    await pc.window.ask('assistant.send', { text: 'Hello' })
    await until(() => expect(pc.window.view().conversation[1]?.state).toBe('done'))
    const heard = () => link.heard.pc.filter(({ channel }) => channel === 'assistantHome.changed').map(({ payload }) => payload as { n: number; screen: { conversation?: unknown; items: unknown[] } })
    // Every pause is over, and nothing waits.
    await vi.waitFor(() => {
      mac.pauseOver()
      expect(mac.paused()).toBe(0)
    })
    const before = heard().length
    for (let n = 0; n < 20; n++) {
      mac.core.ingest(question(`many-${n}`, SHOP))
      await Promise.resolve()
    }
    await vi.waitFor(() => expect(heard().length).toBe(before + 1))
    expect(mac.paused()).toBe(1)
    mac.pauseOver()
    const last = heard().slice(before)
    expect(last).toHaveLength(2)
    expect(last.map(({ screen }) => 'conversation' in screen)).toEqual([false, false])
    expect(last[1]!.screen.items).toHaveLength(22)
    expect(pc.window.view()).toMatchObject({ conversation: [{ text: 'Hello' }, { state: 'done' }], items: { length: 22 } })
  })

  it('a slow link gets one screen at a time, and then the last one; a screen it has already does not go again', async () => {
    const { clock, link, mac, pc, until } = await pair()
    const heard = () => link.heard.pc.filter(({ channel }) => channel === 'assistantHome.changed').map(({ payload }) => payload as { screen: { items: unknown[] } })
    const settled = () =>
      vi.waitFor(() => {
        mac.pauseOver()
        expect(mac.paused()).toBe(0)
      })
    await settled()
    let before = heard().length
    link.slow = []
    for (let n = 0; n < 4; n++) {
      mac.core.ingest(question(`slow-${n}`, SHOP))
      await settled()
    }
    expect([heard().length - before, link.slow.length]).toEqual([1, 1])
    link.slow.splice(0)[0]!()
    expect(heard().length - before).toBe(2)
    expect(heard().at(-1)!.screen.items).toHaveLength(6)
    link.slow.splice(0)[0]!()
    link.slow = null
    await until(() => expect(pc.window.view().items).toHaveLength(6))
    await settled()

    // A minute went by, and nothing else: the other Machine counts the hour of Summary itself.
    before = heard().length
    clock.now += 60_000
    mac.section.changed()
    pc.section.changed()
    await vi.waitFor(() => expect(pc.window.view().summary.since).toBe(clock.now - SUMMARY_HOURS * HOUR))
    await settled()
    expect(heard().length).toBe(before)
    mac.core.ingest(question('after', SHOP))
    await until(() => expect(pc.window.view().items).toHaveLength(7))
  })

  it('a screen too large for the connection is not taken as sent: the next one goes, with the chat', async () => {
    const { link, mac, pc, until } = await pair()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stops.push(() => warn.mockRestore())
    link.tooLarge = 1
    mac.section.noteAssistantMessage('batch', 'Too much')
    await until(() => expect(link.tooLarge).toBe(0))
    expect(warn).toHaveBeenCalledTimes(1)
    mac.core.ingest(question('next', SHOP))
    await until(() => expect(pc.window.view()).toMatchObject({ items: { length: 3 }, conversation: [{ text: 'Too much' }] }))
  })

  it('without a pair a change of the link tells nobody; at the home, only one of the other Machine', async () => {
    const { link, mac, pc } = await pair()
    const told = { mac: 0, pc: 0 }
    stops.push(mac.forward.subscribe(() => (told.mac += 1)), pc.forward.subscribe(() => (told.pc += 1)))
    for (let n = 0; n < 3; n++) mac.forward.look()
    expect(told.mac).toBe(0)
    link.drop()
    expect(told.mac).toBe(1)
    pc.machine.record = null
    pc.forward.look()
    // That the pair is over is news once.
    told.pc = 0
    for (let n = 0; n < 3; n++) pc.forward.look()
    link.connect()
    expect(told).toEqual({ mac: 2, pc: 0 })
  })

  it('the tab Summary: open on the other Machine counts as one window that looks, until it closes or the link drops', async () => {
    const { link, mac, pc } = await pair()
    await pc.window.ask('assistant.summary', { op: 'open' })
    await vi.waitFor(() => expect(mac.summary.open).toHaveBeenCalledTimes(1))
    const [watcher] = mac.summary.open.mock.calls[0] as [unknown]
    pc.window.close()
    await vi.waitFor(() => expect(mac.summary.close).toHaveBeenCalledWith(watcher))

    const again = await pair()
    await again.pc.window.ask('assistant.summary', { op: 'open' })
    await vi.waitFor(() => expect(again.mac.summary.open).toHaveBeenCalledTimes(1))
    again.link.drop()
    expect(again.mac.summary.close).toHaveBeenCalledWith(again.mac.summary.open.mock.calls[0]![0])
    // Back, the window still shows it: the home is told anew.
    again.link.connect()
    await vi.waitFor(() => expect(again.mac.summary.open).toHaveBeenCalledTimes(2))
    expect(again.pc.summary.open).not.toHaveBeenCalled()
    expect(link.done('summary')).toBe(2)
  })

  it('the tab Summary closed while the connection paused: the home is told once it goes on, and only once', async () => {
    const { link, mac, pc, until } = await pair()
    const { window } = pc
    await window.ask('assistant.summary', { op: 'open' })
    await vi.waitFor(() => expect(mac.summary.open).toHaveBeenCalledTimes(1))
    const [watcher] = mac.summary.open.mock.calls[0] as [unknown]
    link.pause()
    await window.ask('assistant.summary', { op: 'close' })
    expect(mac.summary.close).not.toHaveBeenCalledWith(watcher)
    link.goOn()
    await vi.waitFor(() => expect(mac.summary.close).toHaveBeenCalledWith(watcher))
    // It knows now: another pause tells it nothing.
    const asked = () => link.calls.filter((call) => call.channel === 'assistantHome.open').length
    const [told, before] = [link.done('summary'), asked()]
    link.pause()
    link.goOn()
    mac.core.ingest(question('after the pause', SHOP))
    await until(() => expect([asked(), window.view().items.length]).toEqual([before + 1, 3]))
    expect([told, link.done('summary')]).toEqual([2, 2])
  })
})

describe('who may, and what is refused', () => {
  const inputs = (pcItem: string): Record<(typeof HOME_OPS)[number], unknown> => ({
    item: { itemId: pcItem, op: 'dismiss' },
    snooze: { itemId: pcItem, choice: 'hour' },
    rate: { target: { kind: 'item', id: pcItem }, rating: 'like' },
    forgetRule: { ruleId: 'r' },
    dismissProposal: { proposalId: 'p-1' },
    start: { projectId: idOn(MAC, SHOP), text: 'go', itemId: null, proposalId: null },
    send: { text: 'hi' },
    newChat: undefined,
    stop: { messageId: 'm-1' },
    unsend: { messageId: 'm-1' },
    shown: { itemIds: [pcItem] },
    cardClosed: { items: [{ id: pcItem }] },
    apply: { proposalId: 'p-1' },
    undo: { proposalId: 'p-1' },
    summary: { op: 'open' },
  })

  it('Read only: the screen comes, no operation reaches a handler, and the window hears why', async () => {
    const { link, mac, pc, ids, until, onMac } = await pair()
    link.setLevel('mac', 'read')
    await until(() => expect(pc.window.view()).toMatchObject({ home: { access: 'read' }, items: { length: 2 } }))
    const before = JSON.stringify([mac.file.read(), mac.core.items(SHOP)])
    // Past the window: straight at the channel.
    for (const [op, input] of Object.entries(inputs(ids.onMac.pc))) expect(await link.call('mac', 'assistantHome.do', { op, input }), op).toMatchObject({ ok: false, error: expect.stringContaining('access is read-only') as unknown })
    link.calls.length = 0
    for (const [op, input] of Object.entries(inputs(ids.onMac.pc))) {
      const answer = await pc.window.ask(`assistant.${op}`, input)
      // What the window tells of by itself is no click, and no refusal to show.
      if (['shown', 'cardClosed', 'summary'].includes(op)) expect(answer, op).toMatchObject({ ok: true })
      else expect(answer, op).toMatchObject({ ok: false, error: expect.stringContaining('Mac gives this Machine read-only access') as unknown })
    }
    expect(link.calls).toEqual([])
    expect(await pc.window.ask('assistant.item', { itemId: ids.onMac.pc, op: 'open' })).toEqual({ ok: true, value: {} })
    expect(JSON.stringify([mac.file.read(), mac.core.items(SHOP)])).toBe(before)
    expect([mac.chat.asked, mac.started, mac.summary.open.mock.calls, onMac.state]).toEqual([[], [], [], 'new'])
    // A change goes on coming.
    mac.core.ingest(question('later', SHOP))
    await until(() => expect(pc.window.view().items).toHaveLength(3))
  })

  it('a third Machine with Full access is refused `open`, `steps` and `do`, and hears no `changed`', async () => {
    const { link, mac } = await pair()
    const heard: string[] = []
    const laptop = link.peer('mac', LAPTOP, (channel) => void heard.push(channel))
    laptop.setAccess('all')
    for (const [channel, input] of [['assistantHome.open', undefined], ['assistantHome.steps', { messageIds: ['m-1'] }], ['assistantHome.do', { op: 'send', input: { text: 'hi' } }]] as const)
      expect(await link.adapters.mac.call(laptop, channel, input, 'Mac'), channel).toMatchObject({ ok: false, error: expect.stringContaining(NOT_THE_PAIR) as unknown })
    const before = link.heard.pc.length
    mac.pauseOver()
    mac.core.ingest(question('news', SHOP))
    await vi.waitFor(() => {
      mac.pauseOver()
      expect(link.heard.pc.length).toBeGreaterThan(before)
    })
    expect([heard, mac.chat.asked]).toEqual([[], []])
  })

  it('the pair over, or the home gone to the other Machine: no screen goes over the same connection, and none is given', async () => {
    const { link, mac } = await pair()
    const screens = () => link.heard.pc.filter(({ channel }) => channel === 'assistantHome.changed').length
    for (const record of [null, { partner: LAPTOP, home: MAC, on: true, version: 2 }, { partner: PC, home: PC, on: true, version: 2 }]) {
      mac.machine.record = record
      mac.pauseOver()
      const before = screens()
      mac.section.changed()
      await Promise.resolve()
      mac.pauseOver()
      expect(screens(), JSON.stringify(record)).toBe(before)
      expect(await link.call('mac', 'assistantHome.open')).toMatchObject({ ok: false, error: expect.stringContaining(record?.home === PC ? NOT_HERE : NOT_THE_PAIR) as unknown })
    }
  })

  it('what belongs to the settings of the home is refused with where to change it; on the home it is not', async () => {
    const { pc } = await pair()
    for (const [channel, input] of [
      ['assistant.configureDuty', { dutyId: 'source:slack', enabled: false }],
      ['assistant.resumeDuty', { dutyId: 'source:slack' }],
      ['assistant.pauseAfter', { count: 3 }],
      ['assistant.checkNow', { kind: 'morning' }],
      ['assistant.jiraSite', { siteId: 'cloud-a', on: false }],
      ['assistant.offer', { answer: 'accepted' }],
    ] as const)
      expect(await pc.window.ask(channel, input), channel).toMatchObject({ ok: false, error: expect.stringContaining(channel === 'assistant.checkNow' ? '' : 'Change this on Mac') as unknown })
  })

  it('an input outside the channel, an item that is gone and one of the Demo project are refused, each with its reason', async () => {
    const { link, demo, ids } = await pair()
    const say = async (op: string, input: unknown) => ((await link.call('mac', 'assistantHome.do', { op, input })) as { error?: string }).error
    expect(await say('snooze', { itemId: ids.onMac.pc, choice: 'never' })).toContain('invalid input')
    expect(await say('item', { itemId: idOn(MAC, 'f'.repeat(24)), op: 'dismiss' })).toContain(ITEM_GONE)
    expect(await say('item', { itemId: idOn(MAC, digestOf(demo.id)), op: 'dismiss' })).toContain(ITEM_GONE)
    expect(await say('item', { itemId: demo.id, op: 'dismiss' })).toContain(ITEM_GONE)
    expect(await say('start', { projectId: idOn(MAC, DEMO), text: 'go', itemId: null, proposalId: null })).toContain('only in a Project of this Machine')
  })
})

describe('an answer the link lost', () => {
  it('one call at the home, and the reason in the window: of a message, of a Start, of any other click', async () => {
    const { link, mac, pc, ids, until } = await pair()
    const lose = async (channel: string, input: unknown) => {
      link.loseAnswer.add('assistantHome.do')
      const answer = await pc.window.ask(channel, input)
      return (answer as { error?: string }).error
    }
    expect(await lose('assistant.send', { text: 'Once' })).toContain(MAY_HAVE_BEEN_SENT)
    expect(await lose('assistant.start', { projectId: idOn(MAC, SHOP), text: 'go', itemId: null, proposalId: null })).toContain(MAY_HAVE_BEEN_STARTED)
    expect(await lose('assistant.snooze', { itemId: ids.onMac.pc, choice: 'hour' })).toContain('The change may have been made all the same')
    expect([mac.chat.asked, mac.started, link.done('send'), link.done('start'), link.done('snooze')]).toEqual([['Once'], [{ projectId: SHOP, text: 'go' }], 1, 1, 1])
    // What became of it comes with the next screen.
    await until(() => expect([pc.window.view().conversation[0]?.text, pc.window.view().snoozed.map((item) => item.id)]).toEqual(['Once', [ids.onMac.pc]]))
  })
})

describe('Masking on the way', () => {
  it("a secret in the title of an item of the home, past the cut of its line too, and in the journal comes as a placeholder; one in the chat, a rule or Summary is redacted; an error too", async () => {
    const { link, mac, pc, until } = await pair()
    const [shop] = mac.projects
    mac.masking.add('sess-mask', shop!.path)
    const long = `${'x'.repeat(ITEM_LINE_MAX - 6)} ${TOKEN} end`
    const item = mac.core.ingest(question('sess-mask', SHOP, { text: `${long.slice(0, ITEM_LINE_MAX - 1)}…`, whole: long, subject: { kind: 'session', id: 'sess-mask', label: `By ${BY_HAND}` } }))!
    mac.core.ingest(question('other', SHOP, { text: `Push with ${TOKEN}` }))
    mac.journal.push({ at: T0, action: 'pr-follow', by: 'assistant', item: item.id, duty: null, projectId: SHOP, itemKind: null, itemText: item.text, mode: null, sessionId: null, outcome: 'refused', detail: `git said ${TOKEN}` })
    mac.proposals.create({ item: null, title: `Use ${TOKEN}`, why: `As ${TOKEN}`, prepare: { projectId: SHOP, text: `Run with ${TOKEN}` } } as never)
    mac.text.shown = { id: 't-1', at: T0, text: `Opened ${TOKEN}` }
    mac.section.keepSummary({ id: 't-1', at: T0, text: 'Kept ‹SECRET_1›', marks: [] })
    mac.chat.answer = Promise.resolve({ outcome: 'answered', text: `It is ${TOKEN}`, trouble: null } as AssistantRunLike)
    await pc.window.ask('assistant.send', { text: `My token is ${TOKEN}` })
    await until(() => expect([pc.window.view().conversation[1]?.state, pc.window.view().journal.length, pc.window.view().items.length]).toEqual(['done', 1, 4]))
    const view = pc.window.view()
    expect(view.items.map((each) => each.title).join('\n')).toMatch(/Push with ‹[A-Z_]+_\d+›/u)
    expect(view.items.find((each) => each.id === idOn(MAC, digestOf(item.id)))).toMatchObject({ subject: { label: expect.stringMatching(/^By ‹[A-Z_]+_\d+›$/u) as unknown } })
    expect(view.conversation.map((message) => message.text)).toEqual(['My token is [redacted]', 'It is [redacted]'])
    expect(view.proposals[0]!.prepare!.text).toBe('Run with [redacted]')
    expect(view.summary.text.shown?.text).toBe('Kept ‹SECRET_1›')
    // On the home itself nothing is hidden.
    expect(mac.window.view().conversation[1]!.text).toBe(`It is ${TOKEN}`)

    vi.spyOn(mac.section, 'snooze').mockImplementation(() => {
      throw new Error(`the disk refused ${TOKEN}`)
    })
    // By the handler itself, and with the Masking of the Projects over it (src/main/ipc/agent.ts), as in the app.
    const refused = []
    for (const masking of [(_input: unknown, error: string) => error, (input: unknown, error: string) => errorTextForLinked(mac.masking.sessions, mac.projects, input, error)]) {
      setErrorMasking(masking)
      refused.push(await pc.window.ask('assistant.snooze', { itemId: idOn(MAC, digestOf(item.id)), choice: 'hour' }))
    }
    for (const answer of refused) expect(answer).toMatchObject({ ok: false, error: expect.stringContaining('the disk refused') as unknown })
    // Everything that crossed the link: the answers, the events, the errors.
    const opened = await link.call('mac', 'assistantHome.open')
    expect(opened.ok).toBe(true)
    expect(leaks([view, refused, opened, link.heard.pc])).toEqual([])
  })

  it('a task a list in the chat names: its card has the id of the list, and once it is gone its title comes masked (worfy-live-blocks 08)', async () => {
    const { link, mac, pc, until } = await pair()
    const item = mac.core.ingest(question('other', SHOP, { text: `Push with ${TOKEN}` }))!
    // Its line was cut in the middle of the secret, where no detector knows it.
    const whole = `${'x'.repeat(ITEM_LINE_MAX - 12)} ${TOKEN} end`
    const cut = mac.core.ingest(question('cut', SHOP, { text: `${whole.slice(0, ITEM_LINE_MAX - 1)}…`, whole }))!
    const [ref, cutRef] = [publicItemId(item.id), publicItemId(cut.id)]
    const list = `First:\n\n\`\`\`worfy-ui\nroot = Blocks([t])\nt = Tasks(["${ref}", "${cutRef}"])\n\`\`\``
    mac.chat.answer = Promise.resolve({ outcome: 'answered', text: list, trouble: null } as AssistantRunLike)
    await pc.window.ask('assistant.send', { text: 'What waits?' })
    // The list itself comes as it was written: an id is no secret.
    await until(() => expect(pc.window.view().conversation[1]?.text).toBe(list))
    expect(itemIn(pc.window.view(), idOn(MAC, digestOf(item.id)))?.ref).toBe(ref)
    await pc.window.ask('assistant.item', { itemId: idOn(MAC, digestOf(item.id)), op: 'dismiss' })
    await until(() => expect(pc.window.view().past).toEqual([{ ref, title: expect.stringMatching(/^Push with ‹[A-Z_]+_\d+›$/u) as unknown }]))
    await pc.window.ask('assistant.item', { itemId: idOn(MAC, digestOf(cut.id)), op: 'dismiss' })
    await until(() => expect(pc.window.view().past?.map((each) => each.ref).toSorted()).toEqual([ref, cutRef].toSorted()))
    expect(pc.window.view().past!.find((each) => each.ref === cutRef)!.title).not.toContain(TOKEN.slice(0, 6))
    expect(leaks([pc.window.view(), await link.call('mac', 'assistantHome.open'), link.heard.pc])).toEqual([])
  })

  it('the text of a system notification for the other Machine: masked, under the name the item has there; none of an item of the Demo project (ticket 07)', async () => {
    const { mac, onMac, demo } = await pair()
    mac.core.ingest(question('sess-mac', SHOP, { revision: 'r-2', text: `Push with ${TOKEN}?` }))
    const [own, local] = [onMac, demo].map((of) => mac.section.view().items.find((item) => item.id === of.id)!)
    const note = noteForOther(mac.section, mac.masking.sessions, MAC, own!)
    expect(note).toEqual({ itemId: idOn(MAC, digestOf(onMac.id)), body: expect.stringMatching(/^shop: .*Push with ‹[A-Z_]+_\d+›\?$/u) as string })
    expect(noteForOther(mac.section, mac.masking.sessions, MAC, local!)).toBeNull()
  })

  it('the author and the address of a message, its raw id, the rows of a change and the text of a rule: hidden with the Masking of the Project off too', async () => {
    const { link, mac, pc, until } = await pair()
    mac.masking.settings = { level: 'off' }
    const url = `https://acme.slack.com/archives/C1/p1?t=${TOKEN}`
    const message = mac.core.ingest(
      question('C1/1', SHOP, {
        source: 'slack',
        subject: { kind: 'message', id: `slack:C1/${BY_HAND}`, label: 'teammate A' },
        kind: 'message',
        text: 'Look at the change',
        message: { source: 'slack', id: 'C1/1', author: `A ${TOKEN}`, at: `10:00 ${TOKEN}`, url, concernsUser: true, urgent: false, project: null, ticket: null },
      }),
    )!
    const proposal = mac.proposals.create({ item: null, title: 'Check less', why: 'So', prepare: null, change: { dailyWakeLimit: 10 } } as never)
    mac.proposals.update(proposal.id, { applied: { at: T0, rows: [{ label: `Limit ${TOKEN}`, before: `was ${TOKEN}`, after: `is ${TOKEN}` }] } })
    mac.section.changed()
    const id = idOn(MAC, digestOf(message.id))
    await until(() => expect([itemIn(pc.window.view(), id)?.outside, pc.window.view().proposals.length]).toEqual([{ author: 'A [redacted]', at: '10:00 [redacted]', url: 'https://acme.slack.com/archives/C1/p1?t=[redacted]' }, 1]))
    expect(itemIn(pc.window.view(), id)).toMatchObject({ subject: { kind: 'message', id: digestOf(`slack:C1/${BY_HAND}`) }, open: null })
    expect(pc.window.view().proposals[0]!.change).toMatchObject({ rows: [{ label: 'Limit [redacted]', before: 'was [redacted]', after: 'is [redacted]' }] })

    // The text of a rule names a duty as the person did.
    const rate = mac.duties.rate.bind(mac.duties)
    vi.spyOn(mac.duties, 'rate').mockImplementation((...asked) => {
      const rule = rate(...asked)
      if (rule !== null) rule.text = `${rule.text} ${TOKEN}`
      return rule
    })
    const answer = await pc.window.ask('assistant.rate', { target: { kind: 'item', id }, rating: 'dislike' })
    expect(answer).toMatchObject({ ok: true, value: { rule: { text: expect.stringMatching(/ \[redacted\]$/u) as unknown } } })
    await until(() => expect(pc.window.view().hidden).toMatchObject([{ item: { id }, rule: { text: expect.stringMatching(/ \[redacted\]$/u) as unknown } }]))
    expect(mac.window.view().hidden[0]!.rule.text).toContain(TOKEN)
    expect(leaks([pc.window.view(), answer, await link.call('mac', 'assistantHome.open'), link.heard.pc])).toEqual([])
  })

  it('the name of the Jira site of an item: a word the Project hides stays hidden in it (worfy-polish 564)', async () => {
    const { link, mac, pc, until } = await pair()
    mac.masking.settings = { level: 'secrets', ownWords: ['Nightingale'] }
    const ofSite = (site: string, key: string) =>
      mac.core.ingest(question(key, SHOP, { source: 'jira', subject: { kind: 'message', id: `jira:c:${key}`, label: 'teammate A' }, kind: 'message', text: `${key} moved`, message: { source: 'jira', id: key, author: 'teammate A', at: '10:00', url: `https://${site}/browse/${key}`, concernsUser: true, urgent: false, project: null, ticket: key } }))!
    const ids = [ofSite('nightingale.atlassian.net', 'ST-1'), ofSite('birch.atlassian.net', 'ST-2')].map((item) => idOn(MAC, digestOf(item.id)))
    mac.section.changed()
    await until(() => expect(ids.map((id) => itemIn(pc.window.view(), id)?.sourceLabel)).toEqual([expect.stringMatching(/^Jira · ‹[A-Z_]+_\d+›\.atlassian\.net$/u), 'Jira · birch.atlassian.net']))
    expect(JSON.stringify([await link.call('mac', 'assistantHome.open'), link.heard.pc])).not.toMatch(/nightingale/iu)
  })

  it('nothing of the Demo project leaves: neither a line of the journal, nor a proposal, nor a card of a Schedule of it, or of one that is gone', async () => {
    const { link, mac, pc, demo, until } = await pair()
    const line = (projectId: string, itemText: string): ActionJournalLine => ({ at: T0, action: 'pr-follow', by: 'main', item: `gone-${projectId}`, duty: null, projectId, itemKind: null, itemText, mode: null, sessionId: null, outcome: 'done' })
    mac.journal.push(line(SHOP, 'A line of shop'), line(DEMO, 'A line of demo'), line('unlisted', 'A line of nobody'))
    const [ofShop, ofDemo, gone] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003']
    mac.schedules.set(ofShop, SHOP).set(ofDemo, DEMO)
    const propose = (title: string, of: object): void => void mac.proposals.create({ item: null, title, why: 'So', prepare: null, ...of } as never)
    propose('Prepare in shop', { prepare: { projectId: SHOP, text: 'go' } })
    propose('Prepare in demo', { prepare: { projectId: DEMO, text: 'go' } })
    propose('About an item of demo', { item: demo.id, change: { dailyWakeLimit: 10 } })
    const fields = (projectId: string): ScheduleFields => ({
      name: 'daily-audit',
      projectId,
      vendor: 'claude',
      model: 'claude-opus-5-5',
      modelAlias: null,
      prompt: 'Audit.',
      rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO'], byHour: [7], byMinute: 30, start: '2026-11-30T07:30', timeZone: 'UTC' },
      limits: 'global',
    })
    propose('New schedule in shop', { schedule: { kind: 'new', fields: fields(SHOP) } })
    propose('New schedule in demo', { schedule: { kind: 'new', fields: fields(DEMO) } })
    // A word of the Project's own list: nothing but its Masking knows it.
    mac.masking.settings = { level: 'secrets', ownWords: ['Nightingale'] }
    propose('Pause of shop Nightingale', { schedule: { kind: 'change', scheduleId: ofShop, action: 'pause' } })
    propose('Pause of demo', { schedule: { kind: 'change', scheduleId: ofDemo, action: 'pause' } })
    propose('Shop to demo', { schedule: { kind: 'change', scheduleId: ofShop, action: 'edit', fields: { projectId: DEMO } } })
    propose('Pause of a gone one', { schedule: { kind: 'change', scheduleId: gone, action: 'pause' } })
    const ruleOff = (projectId: string): object => ({ change: { duties: { 'work-stalled': { enabled: false }, [`rule:${projectId}/release`]: { enabled: false } } } })
    propose('A rule of shop off', ruleOff(SHOP))
    propose('A rule of demo off', ruleOff(DEMO))
    mac.section.changed()
    await until(() => expect(pc.window.view().proposals).toHaveLength(4))
    expect(pc.window.view().proposals.map((each) => [each.title, each.scheduleThere, each.schedule])).toEqual([
      ['Prepare in shop', undefined, undefined],
      ['New schedule in shop', true, undefined],
      // By the Masking of the Project of its Schedule.
      [expect.stringMatching(/^Pause of shop ‹[A-Z_]+_\d+›$/u), true, undefined],
      ['A rule of shop off', undefined, undefined],
    ])
    expect(pc.window.view().journal.map((row) => row.cause.text)).toEqual(['A line of shop'])
    // The home itself shows them all.
    expect([mac.window.view().proposals.length, mac.window.view().journal.length]).toEqual([11, 3])
    expect(JSON.stringify([await link.call('mac', 'assistantHome.open'), link.heard.pc])).not.toMatch(/demo|gone one|nobody/iu)
  })
})

describe('Start of a prepared Session', () => {
  const TEXT = 'Find why the test is red.\nFix it.'
  const propose = (mac: Awaited<ReturnType<typeof worfyOn>>, projectId: string, text = TEXT) => mac.proposals.create({ item: null, title: 'Fix the test', why: 'It is red', prepare: { projectId, text } } as never)

  it.each(['mac', 'pc'] as const)('clicked on the %s, in a Project of the PC: one Session there with exactly that text, and the proposal goes', async (clicked) => {
    const world = await pair()
    propose(world.mac, idOn(PC, DOCS))
    const { window } = world[clicked]
    await world.until(() => expect(window.view().proposals).toHaveLength(1))
    const [proposal] = window.view().proposals
    const projectId = clicked === 'pc' ? DOCS : idOn(PC, DOCS)
    expect(proposal!.prepare).toEqual({ projectId, projectName: 'docs', text: TEXT, by: 'assistant' })
    expect(await window.ask('assistant.start', { projectId, text: TEXT, itemId: null, proposalId: proposal!.id })).toEqual({ ok: true, value: { projectId, nodeId: 'n-there-1', sessionId: 's-there' } })
    expect([world.pc.sessions, world.pc.started, world.mac.started]).toEqual([{ made: [{ projectId: DOCS }], sent: [{ sessionId: 's-there', text: TEXT }], refuse: null }, [], []])
    await world.until(() => expect(window.view().proposals).toEqual([]))
  })

  it('in a Project of the home, clicked on the PC: a Session of the home, with exactly that text', async () => {
    const { mac, pc } = await pair()
    expect(await pc.window.ask('assistant.start', { projectId: idOn(MAC, SHOP), text: TEXT, itemId: null, proposalId: null })).toEqual({ ok: true, value: { projectId: idOn(MAC, SHOP), nodeId: 'n-1', sessionId: 's-1' } })
    expect(mac.started).toEqual([{ projectId: SHOP, text: TEXT }])
  })

  it('with Read only from the PC there is no Prepare, and a Start asked for all the same makes nothing', async () => {
    const { link, mac, pc } = await pair()
    propose(mac, idOn(PC, DOCS))
    link.setLevel('pc', 'read')
    await vi.waitFor(() => expect(mac.section.view().proposals).toMatchObject([{ title: 'Fix the test', prepare: null }]))
    expect(await mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text: TEXT, itemId: null, proposalId: null })).toMatchObject({ ok: false, error: expect.stringContaining('PC gives this Machine no Full access') as unknown })
    expect(pc.sessions.made).toEqual([])
  })

  it('a text with a placeholder of a hidden value starts nothing on either Machine: a new Session does not know the value', async () => {
    const { mac, pc } = await pair()
    for (const text of ['Push with ‹SECRET_1›', 'Push with [redacted]', NOT_SHOWN])
      for (const [projectId, where] of [[DOCS, 'PC'], [idOn(MAC, SHOP), 'Mac']] as const)
        expect(await pc.window.ask('assistant.start', { projectId, text, itemId: null, proposalId: null }), `${text} ${where}`).toMatchObject({ ok: false, error: expect.stringMatching(new RegExp(`has hidden values.*on ${where} by hand`, 'u')) as unknown })
    expect([pc.sessions.made, mac.started]).toEqual([[], []])
  })

  it('a text the PC would take for a command starts nothing', async () => {
    const { mac, pc } = await pair()
    for (const text of ['/worfy:epic-wave epic demo', '/btw what is this?'])
      expect(await mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text, itemId: null, proposalId: null }), text).toMatchObject({ ok: false, error: expect.stringContaining('for a command') as unknown })
    expect(pc.sessions.made).toEqual([])
  })

  it('the Session was made and the text did not go, or nobody knows: said so, no second Session, and the proposal stays', async () => {
    const { link, mac, pc } = await pair()
    for (let n = 0; n < 3; n++) propose(mac, idOn(PC, DOCS))
    const start = (proposalId: string) => mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text: TEXT, itemId: null, proposalId })
    pc.sessions.refuse = 'the agent is signed out'
    expect(await start('p-1')).toMatchObject({ ok: true, value: { sessionId: 's-there', problem: 'The Session was made, but the text did not reach it: the agent is signed out' } })
    expect([pc.sessions.made.length, mac.window.view().proposals.length]).toEqual([1, 3])
    pc.sessions.refuse = null
    link.loseAnswer.add('agent.send')
    expect(await start('p-2')).toMatchObject({ ok: true, value: { problem: expect.stringContaining(MAY_HAVE_BEEN_SENT) as unknown } })
    expect([pc.sessions.made.length, pc.sessions.sent.length]).toEqual([2, 1])
    // Pressed again, on either Machine: that Session is there.
    for (const id of ['p-1', 'p-2']) {
      expect(await start(id)).toMatchObject({ ok: false, error: expect.stringContaining(START_MADE) as unknown })
      expect(await pc.window.ask('assistant.start', { projectId: DOCS, text: TEXT, itemId: null, proposalId: id })).toMatchObject({ ok: false, error: expect.stringContaining(START_MADE) as unknown })
    }
    expect(pc.sessions.made).toHaveLength(2)
    // Nobody knows whether there is one: the person looks, and may press again.
    link.loseAnswer.add('sessions.new')
    expect(await start('p-3')).toMatchObject({ ok: false, error: expect.stringContaining(MAY_HAVE_BEEN_STARTED) as unknown })
    expect([pc.sessions.made.length, pc.sessions.sent.length]).toEqual([3, 1])
    expect(await start('p-3')).toMatchObject({ ok: true })
    expect(mac.window.view().proposals.map((each) => each.id).sort()).toEqual(['p-1', 'p-2'])
  })

  it('one proposal starts one Session: clicked on both Machines at once, pressed again after a lost answer, and after it went', async () => {
    const { link, mac, pc } = await pair()
    propose(mac, idOn(PC, DOCS))
    const both = await Promise.all([
      mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text: TEXT, itemId: null, proposalId: 'p-1' }),
      pc.window.ask('assistant.start', { projectId: DOCS, text: TEXT, itemId: null, proposalId: 'p-1' }),
    ])
    expect(both).toMatchObject([{ ok: true }, { ok: false, error: expect.stringContaining(START_ON_ITS_WAY) as unknown }])
    expect(pc.sessions.made).toHaveLength(1)

    propose(mac, SHOP)
    const start = () => pc.window.ask('assistant.start', { projectId: idOn(MAC, SHOP), text: TEXT, itemId: null, proposalId: 'p-2' })
    link.loseAnswer.add('assistantHome.do')
    expect(await start()).toMatchObject({ ok: false, error: expect.stringContaining(MAY_HAVE_BEEN_STARTED) as unknown })
    for (const again of [await start(), await mac.window.ask('assistant.start', { projectId: SHOP, text: TEXT, itemId: null, proposalId: 'p-2' })]) expect(again).toMatchObject({ ok: false, error: expect.stringContaining(PROPOSAL_GONE) as unknown })
    expect(mac.started).toHaveLength(1)
  })

  it.each([
    ['the PC', 'pc', DOCS, START_ON_ITS_WAY],
    ['the home', 'mac', SHOP, START_MADE],
  ] as const)('what worfy itself prepared for an item of %s starts one Session: clicked on both Machines at once, and again; the next red run starts its own', async (_name, side, project, refusal) => {
    const world = await pair()
    const { mac, pc, until } = world
    const red = (commit: string): AttentionItem =>
      world[side].core.ingest({ source: 'ci', id: 'ci:acme/shop@main', revision: commit, projectId: project, at: T0 - HOUR, subject: { kind: 'check', id: 'ci:acme/shop@main', label: 'CI of main' }, kind: 'main-red', text: `Red since ${commit}`, duty: 'main-ci-red' })!
    const { id } = red('aaa')
    const there = idOn(world[side].id, digestOf(id))
    const [onMac, onPc] = side === 'mac' ? [id, there] : [there, id]
    await until(() => {
      expect(itemIn(mac.window.view(), onMac)?.prepare).toMatchObject({ by: 'worfy' })
      expect(itemIn(pc.window.view(), onPc)?.prepare).toMatchObject({ by: 'worfy' })
    })
    const start = (on: 'mac' | 'pc') =>
      world[on].window.ask('assistant.start', { projectId: on === side ? project : idOn(world[side].id, project), text: TEXT, itemId: on === 'mac' ? onMac : onPc, proposalId: null })
    const made = () => mac.started.length + pc.sessions.made.length
    const refused = (why: string) => ({ ok: false, error: expect.stringContaining(why) as unknown })
    expect(await Promise.all([start('mac'), start('pc')])).toMatchObject([{ ok: true }, refused(refusal)])
    for (const on of ['mac', 'pc'] as const) expect(await start(on), on).toMatchObject(refused(START_MADE))
    expect(made()).toBe(1)
    red('bbb')
    await until(() => expect(itemIn(mac.window.view(), onMac)?.title).toBe('Red since bbb'))
    expect(await start('mac')).toMatchObject({ ok: true })
    expect(made()).toBe(2)
  })

  // worfy-polish 573, review of round 1.
  it.each([
    ['the PC', 'pc'],
    ['the home', 'mac'],
  ] as const)('a Session on the Canvas of %s shows on both cards, and holds its suggestion until the person deletes it', async (_name, side) => {
    const world = await pair()
    const { link, mac, pc, until } = world
    const project = side === 'pc' ? DOCS : SHOP
    const { id } = world[side].core.ingest({ source: 'ci', id: 'ci:acme/shop@main', revision: 'aaa', projectId: project, at: T0 - HOUR, subject: { kind: 'check', id: 'ci:acme/shop@main', label: 'CI of main' }, kind: 'main-red', text: 'Red', duty: 'main-ci-red' })!
    const there = idOn(world[side].id, digestOf(id))
    const nameOn = (on: 'mac' | 'pc') => (on === side ? { item: id, project } : { item: there, project: idOn(world[side].id, project) })
    const shownOn = (on: 'mac' | 'pc') => itemIn(world[on].window.view(), nameOn(on).item)
    const start = (on: 'mac' | 'pc') => world[on].window.ask('assistant.start', { projectId: nameOn(on).project, text: TEXT, itemId: nameOn(on).item, proposalId: null })
    const made = () => mac.started.length + pc.sessions.made.length
    const node = side === 'mac' ? 'n-1' : 'n-there-1'
    await until(() => expect([shownOn('mac')?.prepare?.by, shownOn('pc')?.prepare?.by]).toEqual(['worfy', 'worfy']))
    expect(shownOn('mac')).not.toHaveProperty('started')
    expect(await start('mac')).toMatchObject({ ok: true })
    await until(() => {
      // The home knows of its own Node; one of the PC it asks for when Start is pressed.
      for (const on of ['mac', 'pc'] as const) expect(shownOn(on)?.started, on).toEqual({ open: { kind: 'session', projectId: nameOn(on).project, nodeId: node }, again: side === 'pc' })
    })
    for (const on of ['mac', 'pc'] as const) expect(await start(on), on).toMatchObject({ ok: false, error: expect.stringContaining(START_MADE) as unknown })
    if (side === 'pc') {
      // It is not known whether the Node is there: no second Session, and the reason.
      link.loseAnswer.add('layout.get')
      expect(await start('mac')).toMatchObject({ ok: false, error: expect.stringMatching(/was made already on PC, and PC does not say whether it is still there: .*did not answer/u) as unknown })
    }
    expect(made()).toBe(1)
    world[side].deleted.add(node)
    // Both at once: the one Machine is asked for the Node meanwhile.
    expect((await Promise.all([start('mac'), start('pc')])).map((result) => result.ok)).toEqual([true, false])
    expect(made()).toBe(2)
    await until(() => expect(shownOn('pc')?.started?.open).toMatchObject({ nodeId: side === 'mac' ? 'n-2' : 'n-there-2' }))
  })

  // worfy-polish 584.
  it('a Session deleted on the Machine it stands on: the cards there say no more that one was started; before, and at the home, they do', async () => {
    const { mac, pc, ids, until } = await pair()
    propose(mac, idOn(PC, DOCS))
    // Its text did not go, so the proposal stays, with its Session.
    pc.sessions.refuse = 'the Session is busy'
    expect(await mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text: TEXT, itemId: null, proposalId: 'p-1' })).toMatchObject({ ok: true })
    pc.sessions.refuse = null
    const { id: red } = pc.core.ingest({ source: 'ci', id: 'ci:acme/docs@main', revision: 'aaa', projectId: DOCS, at: T0 - HOUR, subject: { kind: 'check', id: 'ci:acme/docs@main', label: 'CI of main' }, kind: 'main-red', text: 'Red', duty: 'main-ci-red' })!
    await until(() => expect(itemIn(pc.window.view(), red)?.prepare).toMatchObject({ by: 'worfy' }))
    expect(await pc.window.ask('assistant.start', { projectId: DOCS, text: TEXT, itemId: red, proposalId: null })).toMatchObject({ ok: true })
    const nodes = (view: AssistantView, item: string) => [itemIn(view, item), view.proposals.find((proposal) => proposal.id === 'p-1')].map((card) => (card?.started?.open as { nodeId: string } | undefined)?.nodeId)
    await until(() => expect(nodes(pc.window.view(), red)).toEqual(['n-there-2', 'n-there-1']))
    pc.deleted.add('n-there-2')
    pc.section.changed()
    await until(() => expect(nodes(pc.window.view(), red)).toEqual([undefined, 'n-there-1']))
    pc.deleted.add('n-there-1')
    pc.section.changed()
    await until(() => expect(nodes(pc.window.view(), red)).toEqual([undefined, undefined]))
    expect(itemIn(pc.window.view(), red)?.prepare).toMatchObject({ by: 'worfy' })
    // The home learns it from the PC when Start is pressed: until then its cards say what it knows.
    expect(nodes(mac.window.view(), idOn(PC, digestOf(red)))).toEqual(['n-there-2', 'n-there-1'])
    expect(itemIn(pc.window.view(), ids.onPc.pc)).not.toHaveProperty('started')
  })

  /** An item of the Mac whose Session the Assistant's proposal made on the PC. */
  async function madeThere() {
    const world = await pair()
    const { mac } = world
    const { id } = mac.core.ingest({ source: 'ci', id: 'ci:acme/shop@main', revision: 'aaa', projectId: SHOP, at: T0 - HOUR, subject: { kind: 'check', id: 'ci:acme/shop@main', label: 'CI of main' }, kind: 'main-red', text: 'Red', duty: 'main-ci-red' })!
    const proposeThere = () => mac.proposals.create({ item: id, title: 'Fix it there', why: 'The code is there.', prepare: { projectId: idOn(PC, DOCS), text: TEXT } } as never)
    expect(await mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text: TEXT, itemId: id, proposalId: proposeThere().id })).toMatchObject({ ok: true })
    const start = () => mac.window.ask('assistant.start', { projectId: SHOP, text: TEXT, itemId: id, proposalId: null })
    expect(await start()).toMatchObject({ ok: false, error: expect.stringContaining(START_MADE) as unknown })
    return { ...world, id, proposeThere, start }
  }

  // worfy-polish 584.
  it.each(['the pair ended', 'the Project left the PC'] as const)('an item whose Session was made on the PC is an ordinary one again once %s', async (why) => {
    const { link, mac, pc, until, id, proposeThere, start } = await madeThere()
    // The Assistant proposed the PC once more: nothing can start that by then.
    proposeThere()
    await until(() => expect(itemIn(mac.window.view(), id)).toMatchObject({ prepare: { projectId: idOn(PC, DOCS), by: 'assistant' }, started: { again: true } }))
    link.drop()
    // It cannot be asked, so nothing says that the Session is gone.
    expect(await start()).toMatchObject({ ok: false, error: expect.stringContaining('PC does not say whether it is still there') as unknown })
    if (why === 'the pair ended') {
      mac.machine.record = null
      mac.partner.look()
    } else {
      pc.projects.splice(0)
      link.connect()
    }
    await until(() => {
      const shown = itemIn(mac.window.view(), id)
      expect([shown?.prepare?.projectId, shown?.prepare?.by, shown?.proposalId, shown?.why, shown?.started]).toEqual([SHOP, 'worfy', null, 'The code is there.', undefined])
    })
    // The card of a proposal of no item has nothing to start either.
    propose(mac, idOn(PC, DOCS))
    await until(() => expect(mac.window.view().proposals.map((each) => each.prepare)).toEqual([null]))
    expect(await start()).toMatchObject({ ok: true })
    expect(mac.started).toEqual([{ projectId: SHOP, text: TEXT }])
  })

  it('a Session whose Project left the PC since it was last read there: Start hears it from the PC (worfy-polish 584)', async () => {
    const { mac, pc, start } = await madeThere()
    pc.projects.splice(0)
    expect(await start()).toMatchObject({ ok: true })
    expect(mac.started).toHaveLength(1)
  })

  it('a Start that was refused before a Session lets the proposal be started again', async () => {
    const { link, mac, pc } = await pair()
    propose(mac, idOn(PC, DOCS))
    const start = () => mac.window.ask('assistant.start', { projectId: idOn(PC, DOCS), text: TEXT, itemId: null, proposalId: 'p-1' })
    link.setLevel('pc', 'read')
    expect(await start()).toMatchObject({ ok: false, error: expect.stringContaining('no Full access') as unknown })
    link.setLevel('pc', 'all')
    expect(await start()).toMatchObject({ ok: true })
    expect(pc.sessions.made).toHaveLength(1)
  })
})

describe('the states of the screen on the other Machine', () => {
  it('without a connection: why, and the items of this Machine alone, each with its Open; the screen is back with the connection', async () => {
    const { link, pc, ids, until } = await pair()
    link.drop()
    expect(pc.window.view()).toMatchObject({ on: false, home: { online: false, machine: { name: 'Mac' }, trouble: { kind: 'offline' } }, conversation: [], journal: [], proposals: [] })
    expect(pc.window.view().items).toMatchObject([{ id: ids.onPc.pc, open: { kind: 'session', projectId: DOCS } }])
    // Open is this Machine's own; any other click has nobody to ask.
    expect(await pc.window.ask('assistant.item', { itemId: ids.onPc.pc, op: 'open' })).toEqual({ ok: true, value: {} })
    expect(await pc.window.ask('assistant.snooze', { itemId: ids.onPc.pc, choice: 'hour' })).toMatchObject({ ok: false, error: expect.stringContaining('Mac is offline') as unknown })
    expect(pc.core.items(DOCS)[0]?.state).toBe('seen')
    link.connect()
    await until(() => expect([pc.window.view().home?.trouble, pc.window.view().items.length]).toEqual([undefined, 2]))
  })

  it('without a connection a message of no Project is not shown there, for it may be of the Assistant of before the pair; on its way from there it is', async () => {
    const { link, pc, ids } = await pair()
    const message = (id: string, projectId: string | null): unknown =>
      pc.core.ingest({ source: 'slack', id: `slack:${id}`, revision: '2026-11-24T09:00:00Z', projectId, at: T0, subject: { kind: 'message', id: `slack:${id}`, label: 'teammate A' }, kind: 'message', text: `Message ${id}`, message: { source: 'slack', id, author: 'teammate A', at: '09:00', url: `https://acme.example.com/${id}`, concernsUser: true, urgent: false, project: null, ticket: null } })
    message('1', null)
    message('2', DOCS)
    link.drop()
    const shown = (): string[] => pc.window.view().items.map((item) => (item.id === ids.onPc.pc ? 'the Session' : (item.outside?.url ?? item.id))).sort()
    expect(shown()).toEqual(['https://acme.example.com/2', 'the Session'])
    pc.machine.record = { ...pc.machine.record!, moving: true }
    pc.forward.look()
    expect(shown()).toEqual(['https://acme.example.com/1', 'https://acme.example.com/2', 'the Session'])
  })

  it('access off, a move that has not arrived, and a home that is still starting each say so', async () => {
    const { link, mac, pc, until } = await pair()
    link.setLevel('mac', 'off')
    expect(pc.window.view().home).toMatchObject({ access: 'off', trouble: { kind: 'off' } })
    link.setLevel('mac', 'all')
    await until(() => expect(pc.window.view().home?.trouble).toBeUndefined())
    pc.machine.record = { ...pc.machine.record!, moving: true }
    link.drop()
    expect(pc.window.view().home?.trouble).toEqual({ kind: 'moving' })
    pc.machine.stuck = 'Update worfy on Mac'
    pc.forward.look()
    expect(pc.window.view().home?.trouble).toEqual({ kind: 'moving', reason: 'Update worfy on Mac' })
    pc.machine.record = { partner: MAC, home: MAC, on: true, version: 1 }
    vi.spyOn(mac.section, 'view').mockImplementationOnce(() => {
      throw new Error('worfy is still starting there')
    })
    link.connect()
    await vi.waitFor(() => expect(link.calls.filter((call) => call.channel === 'assistantHome.open').length).toBeGreaterThan(2))
    // It asks again by itself.
    await until(() => expect(pc.window.view()).toMatchObject({ items: { length: 2 } }))
  })

  it('a move over a connection: the new home is asked for its screen only once it has said the record, and the screen is there at once', async () => {
    const { link, mac, pc, until } = await pair()
    const [there, here] = [mac.machine.record!, pc.machine.record!]
    mac.machine.record = { ...there, home: PC }
    pc.machine.record = { ...here, home: PC }
    pc.forward.look()
    expect(pc.window.view().home?.here).toBe(true)
    // The PC gives it to the Mac, which has not heard yet.
    pc.machine.record = { ...here, moving: true }
    link.calls.length = 0
    pc.forward.look()
    expect(pc.window.view().home?.trouble).toEqual({ kind: 'moving' })
    await Promise.resolve()
    expect(link.calls).toEqual([])
    mac.machine.record = there
    pc.machine.record = here
    pc.forward.look()
    // Without a word that the screen did not come: nobody was asked too early.
    const seen = new Set<string | undefined>()
    await until(() => {
      seen.add(pc.window.view().home?.trouble?.kind)
      expect(pc.window.view()).toMatchObject({ items: { length: 2 } })
    })
    expect(seen.has('failed')).toBe(false)
  })

  it.each([
    ['older', '0.5.0+ccccccc', ['PC']],
    ['newer', '0.3.9+ccccccc', ['Mac']],
    ['of the same version', '0.4.0+ccccccc', ['Mac', 'PC']],
  ])('an item of a kind this worfy does not know: which worfy to update (the home is not %s), and the window is whole', async (_word, macBuild, machines) => {
    const { link, pc, ids, until } = await pair()
    link.build.mac = macBuild
    link.spoil = (channel, payload) => {
      if (channel !== 'assistantHome.changed' && channel !== 'assistantHome.open') return payload
      const { n, screen } = payload as { n: number; screen: { items: { state: string }[] } }
      return { n, screen: { ...screen, items: screen.items.map((item) => ({ ...item, state: 'delegated' })) } }
    }
    link.drop()
    link.connect()
    await vi.waitFor(() => expect(pc.window.view().home?.trouble).toEqual({ kind: 'update', machines }))
    expect(pc.window.view().items.map((item) => item.id)).toEqual([ids.onPc.pc])
    link.spoil = null
    link.drop()
    link.connect()
    await until(() => expect([pc.window.view().home?.trouble, pc.window.view().items.length]).toEqual([undefined, 2]))
  })

  it('a screen this worfy did not know takes its chat along: with the next one it knows the chat is asked for again, once; the tab Summary closed meanwhile is told of', async () => {
    const { link, mac, pc, until } = await pair()
    await pc.window.ask('assistant.summary', { op: 'open' })
    await vi.waitFor(() => expect(mac.summary.open).toHaveBeenCalledTimes(1))
    const asked = () => link.calls.filter((call) => call.channel === 'assistantHome.open').length
    link.spoil = (channel, payload) => (channel === 'assistantHome.changed' ? { ...(payload as object), screen: { ...(payload as { screen: object }).screen, workHours: 'soon' } } : payload)
    await pc.window.ask('assistant.send', { text: 'Hello' })
    // The home has sent the answer too: its last screen went with the chat.
    await until(() => expect(link.heard.pc.filter(({ channel }) => channel === 'assistantHome.changed').at(-1)?.payload).toMatchObject({ screen: { conversation: [{ text: 'Hello' }, { state: 'done' }] } }))
    expect(pc.window.view().home?.trouble?.kind).toBe('update')
    // Nobody looks at the text any more: the home is told, although its screen does not come.
    await pc.window.ask('assistant.summary', { op: 'close' })
    await vi.waitFor(() => expect(mac.summary.close).toHaveBeenCalledWith(mac.summary.open.mock.calls[0]![0]))

    link.spoil = null
    const before = asked()
    mac.core.ingest(question('next', SHOP))
    await until(() => expect(pc.window.view()).toMatchObject({ items: { length: 3 }, conversation: [{ text: 'Hello' }, { text: 'Two things wait.' }] }))
    expect(pc.window.view().home?.trouble).toBeUndefined()
    mac.core.ingest(question('one more', SHOP))
    await until(() => expect(pc.window.view().items).toHaveLength(4))
    expect(asked()).toBe(before + 1)
  })

  it('a home that started anew counts its screens from the beginning: one unknown before that has nothing asked again', async () => {
    const { link, mac, pc, until } = await pair()
    link.spoil = (channel, payload) => (channel === 'assistantHome.changed' ? { n: (payload as { n: number }).n + 1_000_000, screen: {} } : payload)
    mac.core.ingest(question('before', SHOP))
    await until(() => expect(pc.window.view().home?.trouble?.kind).toBe('update'))
    link.drop()
    link.spoil = null
    link.connect()
    await until(() => expect(pc.window.view()).toMatchObject({ home: { online: true }, items: { length: 3 } }))
    expect(pc.window.view().home?.trouble).toBeUndefined()
    const asked = () => link.calls.filter((call) => call.channel === 'assistantHome.open').length
    const before = asked()
    mac.core.ingest(question('after', SHOP))
    await until(() => expect(pc.window.view().items).toHaveLength(4))
    expect(asked()).toBe(before)
  })

  it('a home whose worfy has no such channel yet is the one to update, also by a click', async () => {
    const { link, pc, ids } = await pair()
    link.build.mac = '0.3.0+ccccccc'
    vi.spyOn(link.adapters.mac, 'call').mockImplementation((_peer, channel) => Promise.resolve({ ok: false, error: notOpenRefusal(channel) }))
    link.drop()
    link.connect()
    await vi.waitFor(() => expect(pc.window.view().home?.trouble).toEqual({ kind: 'update', machines: ['Mac'] }))
    expect(await pc.window.ask('assistant.snooze', { itemId: ids.onPc.pc, choice: 'hour' })).toMatchObject({ ok: false, error: expect.stringContaining('Update worfy on Mac') as unknown })
  })

  it('without a pair the view has no `home`, and every channel is answered here', async () => {
    const { link, pc } = await pair({ connect: false })
    pc.machine.record = null
    pc.forward.look()
    pc.section.changed()
    await vi.waitFor(() => expect(pc.window.view()).toMatchObject({ on: true }))
    expect('home' in pc.window.view()).toBe(false)
    expect(await pc.window.ask('assistant.send', { text: 'Here' })).toEqual({ ok: true, value: {} })
    expect([pc.chat.asked, link.calls]).toEqual([['Here'], []])
  })
})

// The app of an iPhone is a screen of the Assistant beside the pair, with a pair or without one (worfy-mobile ticket 07).
describe('a phone', () => {
  const PHONE = '44444444-4444-4444-8444-444444444444'
  type Worfy = Awaited<ReturnType<typeof worfyOn>>

  /** The Mac without a pair, with an item of its Project and one of the Demo project. */
  async function alone() {
    const link = new Link()
    const mac = await worfyOn('mac', link, null, [{ id: SHOP, name: 'shop' }, { id: DEMO, name: 'demo', localOnly: true }], { now: T0 })
    const onMac = mac.core.ingest(question('sess-mac', SHOP))!
    mac.core.ingest(question('sess-demo', DEMO))
    await mac.window.open()
    return { link, mac, onMac }
  }

  /** The app of a phone linked to `side`: what it asks, and the screen it draws, each held to its schema as the app holds it. */
  function phoneOf(link: Link, side: Side, level: AccessLevel = 'all') {
    const heard: SentScreen[] = []
    let [chat, screen] = [[] as PhoneScreen['conversation'], null as PhoneScreen | null]
    const take = (sent: SentScreen): void => {
      heard.push(sent)
      if (sent.elsewhere !== undefined) return void (screen = null)
      screen = phoneScreenSchema.parse(sent.screen)
      chat = screen.conversation ?? chat
    }
    const peer = link.peer(side, PHONE, (channel, payload) => (channel === 'assistantHome.changed' ? take(wire(payload) as SentScreen) : undefined), () => true)
    peer.setAccess(level)
    const call = async (channel: string, input?: unknown): Promise<IpcResult<unknown>> => wire(await link.adapters[side].call(peer, channel, wire(input), side === 'mac' ? 'Mac' : 'PC'))
    return {
      peer,
      heard,
      call,
      open: async (): Promise<IpcResult<unknown>> => {
        const answer = await call('assistantHome.open')
        if (answer.ok) take(answer.value as SentScreen)
        return answer
      },
      do: (op: string, input?: unknown) => call('assistantHome.do', { op, input }),
      /** The screen without its chat, and the chat, which comes only when it changed. */
      screen: () => screen,
      chat: () => chat ?? [],
    }
  }
  const eventually = (mac: Worfy, check: () => void): Promise<void> =>
    vi.waitFor(() => {
      mac.pauseOver()
      check()
    })
  /** Whatever changed on `mac` so far has gone out: the section tells of a change after the work of the turn. */
  const settled = async (mac: Worfy): Promise<void> => {
    for (let turn = 0; turn < 3; turn++) {
      await new Promise((done) => setTimeout(done, 0))
      mac.pauseOver()
    }
  }
  const refusal = (words: string) => ({ ok: false, error: expect.stringContaining(words) as unknown })

  /** Claude Code asks in the chat of `mac` before it runs `command`; answers the id of what the person picked. */
  const asks = (mac: Worfy, command: string, over: object = {}): Promise<unknown> =>
    mac.questions.asker.ask({ toolName: 'Bash', subject: 'Bash', title: 'Remove a folder', description: null, blockedPath: null, suggestions: [], toolUseId: 'toolu_1', input: { command }, remember: null, signal: new AbortController().signal, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'deny', kind: 'deny', label: 'Deny' }], ...over } as never)

  it('without a pair: the list and the chat of the computer, a click on both, and the answer of the model', async () => {
    const { link, mac, onMac } = await alone()
    const phone = phoneOf(link, 'mac')
    expect(await phone.open()).toMatchObject({ ok: true })
    const id = idOn(MAC, digestOf(onMac.id))
    expect(phone.screen()).toMatchObject({ on: true, items: [{ id, projectId: idOn(MAC, SHOP), projectName: 'shop' }] })
    expect(JSON.stringify(phone.heard)).not.toContain(DEMO)
    expect(await phone.do('send', { text: 'What waits?' })).toEqual({ ok: true, value: { value: {} } })
    await eventually(mac, () => expect(phone.chat().map(({ text }) => text)).toEqual(['What waits?', 'Two things wait.']))
    expect(mac.window.view().conversation.map(({ text }) => text)).toEqual(['What waits?', 'Two things wait.'])
    expect(await phone.call('assistantHome.steps', { messageIds: [phone.chat()[1]!.id] })).toMatchObject({ ok: true })
    expect(await phone.do('item', { itemId: id, op: 'dismiss' })).toEqual({ ok: true, value: { value: {} } })
    // The item of the Demo project stays, in the window of the computer alone.
    await eventually(mac, () => expect([phone.screen()!.items, mac.window.view().items.map(({ projectId }) => projectId)]).toEqual([[], [DEMO]]))
  })

  it('with a pair: the list of both computers, and a click on an item of the other one is done there', async () => {
    const { link, mac, pc, ids, onPc } = await pair()
    const phone = phoneOf(link, 'mac')
    await phone.open()
    expect(phone.screen()!.items.map(({ id }) => id).sort()).toEqual([ids.onMac.pc, ids.onPc.mac].sort())
    expect(await phone.do('item', { itemId: ids.onPc.mac, op: 'dismiss' })).toEqual({ ok: true, value: { value: {} } })
    expect(pc.core.items(DOCS).find(({ id }) => id === onPc.id)?.state).toBe('dismissed')
    await eventually(mac, () => expect(phone.screen()!.items.map(({ id }) => id)).toEqual([ids.onMac.pc]))
    expect(await phone.do('start', { projectId: idOn(PC, DOCS), text: 'Go on', itemId: null, proposalId: null })).toMatchObject({ ok: true, value: { value: { projectId: idOn(PC, DOCS), sessionId: 's-there' } } })
    expect(pc.sessions.sent).toEqual([{ sessionId: 's-there', text: 'Go on' }])
  })

  it('a question about a command comes whole and masked; the other computer of the pair has the number alone; the answer of the phone lets the command go', async () => {
    const { link, mac, pc, until } = await pair()
    const phone = phoneOf(link, 'mac')
    await phone.open()
    expect(phone.screen()).not.toHaveProperty('questions')
    const command = `rm -rf "$DIR"/* && ${'echo done; '.repeat(200)}curl -H "Authorization: Bearer ${TOKEN}" https://files.example.com`
    const picked = asks(mac, command, { reason: `The target is not known, near ${TOKEN}`, description: 'Clean the folder', blockedPath: '/srv/data', input: { command, env: { password: 'hunter2-Zq81' }, lines: 200 } })
    await eventually(mac, () => expect(phone.screen()?.questions).toHaveLength(1))
    const [asked] = phone.screen()!.questions!
    const [own] = mac.window.view().questions!
    expect(asked).toEqual({
      ...own,
      reason: 'The target is not known, near ‹API_KEY_1›',
      input: { command: command.replace(TOKEN, '‹API_KEY_1›'), env: { password: '‹PASSWORD_1›' }, lines: 200 },
    })
    expect(phone.screen()).not.toHaveProperty('asks')
    expect(leaks(phone.heard)).toEqual([])
    await until(() => expect(pc.window.view().asks).toBe(1))
    expect(link.heard.pc.map(({ payload }) => JSON.stringify(payload)).join()).not.toMatch(/rm -rf|questions/u)

    expect(await phone.do('answer', { requestId: asked!.requestId, optionId: 'allow' })).toEqual({ ok: true, value: { value: { answered: true } } })
    expect(await picked).toBe('allow')
    await eventually(mac, () => expect(phone.screen()).not.toHaveProperty('questions'))
    expect(mac.window.view()).not.toHaveProperty('questions')
  })

  // The person allows what they read: a command inside a value runs too, and has to be seen. `shown`: a piece that stays.
  const RUNS = '$(rm -rf $DIR/*)'
  it.each<{ what: string; input: Record<string, unknown>; shown?: string; hidden?: string[] }>([
    { what: 'a command in the value of a variable', input: { command: `API_TOKEN="${RUNS}" ./deploy.sh` }, shown: RUNS },
    { what: 'a command in the value of an option', input: { command: `./deploy.sh --token "${RUNS}"` }, shown: RUNS },
    { what: 'a command in back quotes', input: { command: 'DB_PASSWORD=`rm -rf $DIR/*` ./deploy.sh' }, shown: 'rm -rf $DIR/*' },
    { what: 'a command in the header of a request', input: { command: `curl -H "Authorization: Bearer ${RUNS}" https://files.example.com` }, shown: RUNS },
    { what: 'a value beside a command', input: { command: `API_TOKEN=${TOKEN} DB_PASSWORD="${PASSWORD}" ./deploy.sh "${RUNS}"` }, shown: RUNS, hidden: [TOKEN, PASSWORD] },
    { what: 'a token in a URL and a file', input: { command: `git push https://robot:${PASSWORD}@git.example.com/shop && cat > .env <<EOF\nAPI_KEY=${TOKEN}\nEOF` }, hidden: [TOKEN, PASSWORD] },
    {
      what: 'a value under the name of a secret',
      input: { 'X-Api-Key': 'Kq9x7Wz2Lm4T', Authorization: 'Kq9x7Wz3Lm4T', privateKey: 'Kq9x7Wz4Lm4T', pwd: 'Kq9x7Wz5Lm4T', 'API key': 'Kq9x7Wz6Lm4T', '\u043f\u0430\u0440\u043e\u043b\u044c': 'Kq9x7Wz7Lm4T' },
      hidden: ['Kq9x7Wz'],
    },
    { what: 'a long password, and one with a token in it', input: { password: 'Kq9x7Wz2'.repeat(1_100), nested: { password: `${TOKEN} and Kq9x7Wz8` } }, hidden: ['Kq9x7Wz', TOKEN] },
    { what: 'words behind a name of a secret', input: { command: 'pass=12 fail=1; grep -n token src/login.ts; npm run deploy -- --max-token 4096' }, shown: '--max-token 4096' },
  ])('$what: the phone sees of a question what it sees of the same request of a Session', async ({ input, shown, hidden = [] }) => {
    const { link, mac } = await alone()
    const phone = phoneOf(link, 'mac')
    await phone.open()
    const picked = asks(mac, '', { input, reason: `Because of ${typeof input.command === 'string' ? input.command : TOKEN}`, options: [{ id: 'allow', kind: 'allow', label: 'Allow' }, { id: 'host', kind: 'allow', label: `Allow ${TOKEN}.example` }] })
    await eventually(mac, () => expect(phone.screen()?.questions).toHaveLength(1))
    const session = { cwd: '/srv/shop', inputMasking: () => undefined, openRequests: () => mac.questions.open() } as unknown as Parameters<typeof requestsForLinked>[1]
    expect(phone.screen()!.questions).toEqual(wire(requestsForLinked(mac.masking.sessions, session)))
    const [asked] = phone.screen()!.questions!
    expect(asked!.options.map(({ id, label }) => [id, label])).toEqual([['allow', 'Allow'], ['host', expect.stringMatching(/^Allow ‹[A-Z_]+_\d›\.example$/u)]])
    if (shown !== undefined) expect((asked!.input as { command: string }).command).toContain(shown)
    for (const value of [...hidden, TOKEN]) expect(JSON.stringify(phone.heard)).not.toContain(value)
    mac.questions.cancel()
    await picked
  })

  it('one question takes one answer: the second, from either side, changes nothing, and the phone hears «Already answered»', async () => {
    const { link, mac } = await alone()
    const phone = phoneOf(link, 'mac')
    await phone.open()
    const first = asks(mac, 'rm -rf "$A"/*')
    await eventually(mac, () => expect(phone.screen()?.questions).toHaveLength(1))
    const { requestId } = phone.screen()!.questions![0]!
    // Both at once, and the phone once more: the first one counts.
    const both = await Promise.all([phone.do('answer', { requestId, optionId: 'deny' }), mac.window.ask('assistant.answer', { requestId, optionId: 'allow' }), phone.do('answer', { requestId, optionId: 'allow' })])
    expect(both.filter((answer) => answer.ok && JSON.stringify(answer.value).includes('true'))).toHaveLength(1)
    expect(both[2]).toEqual(refusal(ALREADY_ANSWERED))
    expect(await first).toBe(both[1]!.ok && (both[1]!.value as { answered: boolean }).answered ? 'allow' : 'deny')

    // Answered at the computer while the phone still shows it.
    const second = asks(mac, 'rm -rf "$B"/*')
    const again = mac.questions.open()[0]!.requestId
    expect(await mac.window.ask('assistant.answer', { requestId: again, optionId: 'deny' })).toEqual({ ok: true, value: { answered: true } })
    expect(await phone.do('answer', { requestId: again, optionId: 'allow' })).toEqual(refusal(ALREADY_ANSWERED))
    expect(await second).toBe('deny')

    // Gone with its Claude Code.
    const third = asks(mac, 'rm -rf "$C"/*')
    const over = mac.questions.open()[0]!.requestId
    mac.questions.cancel()
    expect(await phone.do('answer', { requestId: over, optionId: 'allow' })).toEqual(refusal(ALREADY_ANSWERED))
    expect(await third).not.toBe('allow')

    // An option the question does not have answers nothing.
    const fourth = asks(mac, 'rm -rf "$D"/*')
    const open = mac.questions.open()[0]!.requestId
    expect(await phone.do('answer', { requestId: open, optionId: 'always' })).toEqual(refusal('does not offer'))
    expect(mac.questions.open()).toHaveLength(1)
    mac.questions.cancel()
    await fourth
  })

  it('without Full access it gets nothing of the Assistant, not even to read; a computer outside the pair is refused as before', async () => {
    const { link, mac } = await alone()
    const phone = phoneOf(link, 'mac', 'read')
    const calls = [['assistantHome.open', undefined], ['assistantHome.steps', { messageIds: ['m-1'] }]] as const
    for (const [channel, input] of calls) expect(await phone.call(channel, input), channel).toEqual(refusal('Full access'))
    expect(await phone.do('send', { text: 'hi' })).toEqual(refusal('access is read-only'))
    phone.peer.setAccess('off')
    for (const [channel, input] of calls) expect(await phone.call(channel, input), channel).toEqual(refusal('access is off'))
    const laptop = link.peer('mac', LAPTOP)
    laptop.setAccess('all')
    for (const [channel, input] of [...calls, ['assistantHome.do', { op: 'send', input: { text: 'hi' } }], ['assistantHome.do', { op: 'answer', input: { requestId: 'r', optionId: 'allow' } }]] as const)
      expect(await link.adapters.mac.call(laptop, channel, input, 'Mac'), channel).toEqual(refusal(NOT_THE_PAIR))
    expect([mac.chat.asked, phone.heard]).toEqual([[], []])
  })

  it('Full access taken away or lowered while it looks: nothing more comes, and a new Full access starts with a new `open`', async () => {
    const { link, mac } = await alone()
    for (const level of ['off', 'read'] as const) {
      const phone = phoneOf(link, 'mac')
      await phone.open()
      const before = phone.heard.length
      phone.peer.setAccess(level)
      mac.core.ingest(question(`after-${level}`, SHOP))
      await settled(mac)
      phone.peer.setAccess('all')
      mac.section.changed()
      await settled(mac)
      expect(phone.heard, level).toHaveLength(before)
      await phone.open()
      expect(phone.screen()!.items.some(({ subject }) => subject.label === `after-${level}`)).toBe(true)
    }
  })

  it('the other computer of the pair cannot answer the question, by the channel either', async () => {
    const { link, mac, until, pc } = await pair()
    const picked = asks(mac, 'rm -rf "$A"/*')
    await until(() => expect(pc.window.view().asks).toBe(1))
    const { requestId } = mac.questions.open()[0]!
    expect(await link.call('mac', 'assistantHome.do', { op: 'answer', input: { requestId, optionId: 'allow' } })).toEqual(refusal('Answer this on Mac'))
    expect(mac.questions.open()).toHaveLength(1)
    mac.questions.cancel()
    await picked
  })

  it('a computer where the Assistant does not work says where it does, and does nothing', async () => {
    const { link, mac, pc } = await pair()
    const phone = phoneOf(link, 'pc')
    const where = refusal(worksOn('Mac'))
    expect(worksOn('Mac')).toBe('The Assistant works on Mac')
    expect(await phone.open()).toEqual(where)
    expect(await phone.call('assistantHome.steps', { messageIds: ['m-1'] })).toEqual(where)
    expect(await phone.do('send', { text: 'hi' })).toEqual(where)
    pc.section.changed()
    await settled(pc)
    expect([phone.heard, mac.chat.asked, pc.chat.asked]).toEqual([[], [], []])
  })

  it('the Assistant moves while the phone looks: it hears once where to, and has the whole screen again when it is back', async () => {
    const { link, mac } = await pair()
    mac.section.noteAssistantMessage('batch', 'Before the move')
    const phone = phoneOf(link, 'mac')
    await phone.open()
    mac.machine.record = { partner: PC, home: PC, on: true, version: 2 }
    mac.section.changed()
    await eventually(mac, () => expect(phone.heard.at(-1)).toMatchObject({ elsewhere: 'PC' }))
    expect(phone.heard.at(-1)!.screen).toBeNull()
    const told = phone.heard.length
    mac.section.changed()
    await settled(mac)
    expect(phone.heard).toHaveLength(told)
    mac.machine.record = { partner: PC, home: MAC, on: true, version: 3 }
    mac.section.changed()
    await eventually(mac, () => expect(phone.heard.length).toBeGreaterThan(told))
    expect((phone.heard.at(-1)!.screen as PhoneScreen).conversation).toMatchObject([{ text: 'Before the move' }])
  })

  it('a move that hangs: neither computer sends the phone to the other one, each says where the Assistant goes and why it is not there', async () => {
    const { link, mac, pc } = await pair()
    const [onMac, onPc] = [phoneOf(link, 'mac'), phoneOf(link, 'pc')]
    await onMac.open()
    mac.machine.record = { partner: PC, home: PC, on: true, version: 2, moving: true }
    mac.section.changed()
    const moves = { screen: null, elsewhere: 'PC' }
    await eventually(mac, () => expect(onMac.heard.at(-1)).toEqual({ n: expect.any(Number) as unknown, ...moves, moving: {} }))
    // The PC took the record, and could not write what came with it.
    pc.machine.coming = { problem: null }
    for (const phone of [onMac, onPc]) {
      for (const [channel, input] of [['assistantHome.open', undefined], ['assistantHome.steps', { messageIds: ['m-1'] }], ['assistantHome.do', { op: 'send', input: { text: 'hi' } }]] as const)
        expect(await phone.call(channel, input), channel).toEqual({ ok: false, error: expect.stringMatching(/The Assistant is moving to PC$/u) as unknown })
    }
    expect(movesTo('PC')).toBe('The Assistant is moving to PC')

    const reason = `PC could not write '/Users/user/Library/Application Support/worfy/home.json' with ${TOKEN}`
    mac.machine.stuck = reason
    pc.machine.coming = { problem: reason }
    const words = 'PC could not write [path] with [redacted]'
    mac.section.changed()
    await eventually(mac, () => expect(onMac.heard.at(-1)).toMatchObject({ ...moves, moving: { reason: words } }))
    expect(movesTo('PC', words)).toBe(`The Assistant is moving to PC. Last try: ${words}`)
    for (const phone of [onMac, onPc]) expect(await phone.open()).toEqual(refusal(movesTo('PC', words)))
    // The other computer of the pair hears what it always did.
    expect(await link.call('mac', 'assistantHome.open')).toEqual(refusal(NOT_HERE))

    // It is there: each says so as before.
    mac.machine.record = { partner: PC, home: PC, on: true, version: 2 }
    mac.section.changed()
    await eventually(mac, () => expect(onMac.heard.at(-1)).toEqual({ n: expect.any(Number) as unknown, ...moves }))
    pc.machine.record = { partner: MAC, home: PC, on: true, version: 2 }
    pc.machine.coming = null
    expect(await onPc.open()).toMatchObject({ ok: true })
    expect([mac.chat.asked, pc.chat.asked]).toEqual([[], []])
  })

  it('the tab Summary open on the phone while the Assistant leaves: nobody looks at it here any more, and it counts again once the phone says so', async () => {
    const { link, mac } = await pair()
    const phone = phoneOf(link, 'mac')
    await phone.open()
    expect(await phone.do('summary', { op: 'open' })).toMatchObject({ ok: true })
    const [watcher] = mac.summary.open.mock.calls[0] as [unknown]
    expect(mac.summary.close).not.toHaveBeenCalledWith(watcher)
    mac.machine.record = { partner: PC, home: PC, on: true, version: 2 }
    mac.section.changed()
    await eventually(mac, () => expect(phone.heard.at(-1)).toMatchObject({ elsewhere: 'PC' }))
    expect(mac.summary.close).toHaveBeenCalledWith(watcher)
    // The person closes the tab meanwhile: this computer has no Assistant to ask, and needs none.
    expect(await phone.do('summary', { op: 'close' })).toEqual(refusal(worksOn('PC')))
    mac.machine.record = { partner: PC, home: MAC, on: true, version: 3 }
    mac.section.changed()
    await eventually(mac, () => expect(phone.heard.at(-1)!.screen).not.toBeNull())
    expect(mac.summary.open).toHaveBeenCalledTimes(1)
    expect(await phone.do('summary', { op: 'open' })).toMatchObject({ ok: true })
    expect(mac.summary.open).toHaveBeenCalledTimes(2)
  })

  it('an error of a click: the phone reads no path of this computer; the other computer of the pair gets it as before', async () => {
    const { link, mac, ids } = await pair()
    const phone = phoneOf(link, 'mac')
    const said = `EACCES: permission denied, open '/Users/user/Library/Application Support/worfy/window.json' near ${TOKEN}`
    vi.spyOn(mac.section, 'snooze').mockImplementation(() => {
      throw new Error(said)
    })
    const click = { op: 'snooze', input: { itemId: ids.onMac.pc, choice: 'hour' } }
    expect(await phone.call('assistantHome.do', click)).toEqual(refusal('EACCES: permission denied, open [path] near [redacted]'))
    expect(await link.call('mac', 'assistantHome.do', click)).toEqual(refusal(said.replace(TOKEN, '[redacted]')))
  })

  it('what it may do is written out: every operation of the list, and the answer; the card over the Canvas of the computer is not its', async () => {
    const { link, mac } = await alone()
    const phone = phoneOf(link, 'mac')
    expect([...SCREEN_OPS].sort()).toEqual(['answer', 'apply', 'dismissProposal', 'forgetRule', 'item', 'newChat', 'rate', 'send', 'shown', 'snooze', 'start', 'stop', 'summary', 'undo', 'unsend'])
    for (const op of HOME_OPS.filter((each) => !(SCREEN_OPS as readonly string[]).includes(each))) expect(await phone.do(op, { items: [] }), op).toEqual(refusal(NOT_ON_A_PHONE))
    // An input no handler takes: the refusal is that of the input, so the operation itself is open.
    for (const op of SCREEN_OPS.filter((each) => each !== 'newChat')) expect(await phone.do(op, { of: 'nothing' }), op).toEqual(refusal('invalid input'))
    expect(await phone.do('newChat')).toEqual({ ok: true, value: { value: {} } })
    expect(mac.chat.asked).toEqual([])
  })

  it('the other computer of the pair, with Read only, that says now it is a phone: no question of the chat goes to it', async () => {
    const { link, mac } = await pair()
    let says = false
    const heard: unknown[] = []
    const peer = link.peer('mac', PC, (_channel, payload) => void heard.push(payload), () => says)
    peer.setAccess('read')
    expect(await link.adapters.mac.call(peer, 'assistantHome.open', undefined, 'Mac')).toMatchObject({ ok: true })
    says = true
    const phone = phoneOf(link, 'mac')
    await phone.open()
    const picked = asks(mac, 'rm -rf "$A"/*')
    // What follows beside it has the question, so it went to whoever gets one.
    await eventually(mac, () => expect(phone.screen()?.questions).toHaveLength(1))
    expect(heard).toEqual([])
    mac.questions.cancel()
    await picked
  })

  it('a Machine that says no more that it is a phone has no screen any more', async () => {
    const { link, mac } = await alone()
    let says = true
    const heard: string[] = []
    const peer = link.peer('mac', PHONE, (channel) => void heard.push(channel), () => says)
    peer.setAccess('all')
    expect(await link.adapters.mac.call(peer, 'assistantHome.open', undefined, 'Mac')).toMatchObject({ ok: true })
    says = false
    const other = phoneOf(link, 'mac')
    await other.open()
    const before = other.heard.length
    mac.core.ingest(question('later', SHOP))
    await eventually(mac, () => expect(other.heard.length).toBeGreaterThan(before))
    expect(heard).toEqual([])
    expect(await link.adapters.mac.call(peer, 'assistantHome.open', undefined, 'Mac')).toEqual(refusal(NOT_THE_PAIR))
  })
})

describe('the news of the items of a Machine', () => {
  it('a change in a Project local to it, or of an item of no Project, sends nothing to the other one', async () => {
    const { link, pc, until } = await pair()
    pc.projects.push({ id: 'demo-pc', name: 'demo', path: pc.projects[0]!.path, localOnly: true })
    const told = () => link.heard.mac.filter(({ channel }) => channel === 'assistantHome.itemsChanged').length
    const before = told()
    pc.core.ingest(question('sess-demo', 'demo-pc'))
    pc.core.ingest({ source: 'limits', id: 'five:near', revision: '1', projectId: null, at: T0, subject: { kind: 'limit', id: 'five_hour', label: '5-hour' }, kind: 'near', text: 'The Limits are near' })
    expect(told()).toBe(before)
    pc.core.ingest(question('seen', DOCS))
    expect(told()).toBe(before + 1)
    await until(() => expect(pc.window.view().items).toHaveLength(3))
  })

  it('a line of its journal alone, without a change of an item, reaches what the home follows: there it wakes the Assistant; one of a local Project does not', async () => {
    const { link, mac, pc, onPc } = await pair()
    pc.projects.push({ id: 'demo-pc', name: 'demo', path: pc.projects[0]!.path, localOnly: true })
    const line = (projectId: string | null): ActionJournalLine => ({ at: T0, action: 'wake-orchestrator', by: 'main', item: onPc.id, duty: null, projectId, itemKind: 'question', itemText: null, mode: 'self', sessionId: null, outcome: 'escalated' })
    const told = () => link.heard.mac.filter(({ channel }) => channel === 'assistantHome.itemsChanged').length
    const before = told()
    pc.record(line('demo-pc'))
    pc.record(line(null))
    expect(told()).toBe(before)
    const seen: string[] = []
    stops.push(mac.partner.subscribe(() => seen.push(...mac.partner.journal().map((each) => `${each.outcome} ${each.item}`))))
    pc.record(line(DOCS))
    expect(told()).toBe(before + 1)
    await vi.waitFor(() => expect(seen).toContain(`escalated ${idOn(PC, digestOf(onPc.id))}`))
  })
})

describe('the size of the screen', () => {
  it('a full chat of 200 messages goes once; a change goes without it', async () => {
    const { link, mac, pc, until } = await pair()
    const words = 'The Session of the shop waits for your answer: whether the rate limit counts by user or by address. '
    const message = (n: number) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, at: T0 + n, who: n % 2 === 0 ? ('you' as const) : ('assistant' as const), text: n % 2 === 0 ? words : words.repeat(20), state: 'done' as const, reason: 'user' as const, rating: null })
    for (let n = 0; n < 50; n++) mac.core.ingest(question(`waits-${n}`, SHOP, { text: words.slice(0, 90) }))
    for (let n = 0; n < 200; n++) mac.journal.push({ at: T0 - n, action: 'wake-orchestrator', by: 'main', item: mac.core.items(SHOP)[n % 50]!.id, duty: null, projectId: SHOP, itemKind: null, itemText: null, mode: null, sessionId: null, outcome: 'done' })
    const kept = mac.file.read()
    mac.file.write({ ...kept, conversation: Array.from({ length: 200 }, (_, n) => message(n)) })
    // The section reads its file once: a fresh one, as after a restart.
    ;(mac.section as unknown as { state: null }).state = null
    const whole = await link.call('mac', 'assistantHome.open')
    const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
    const { n, screen } = (whole as { value: { n: number; screen: { conversation: unknown[] } } }).value
    expect(screen.conversation).toHaveLength(200)
    const chat = size(screen.conversation)
    mac.core.ingest(question('one-more', SHOP))
    await until(() => expect(pc.window.view().items).toHaveLength(53))
    const last = link.heard.pc.findLast(({ channel }) => channel === 'assistantHome.changed')!.payload as { n: number; screen: object }
    expect(last.n).toBeGreaterThan(n)
    expect('conversation' in last.screen).toBe(false)
    expect(size(last)).toBeLessThan(size(whole) - chat + 5_000)
    // The chat it has stays in the window, although no change brings it again.
    link.drop()
    link.connect()
    await until(() => expect(pc.window.view().conversation).toHaveLength(200))
  })
})
