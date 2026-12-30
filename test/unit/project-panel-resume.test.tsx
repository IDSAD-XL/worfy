// The Resume Asks and a Product Session's Answer in Needs you of the Project panel (worfy-project-panel ticket 08; the
// spec's table of Asks, Q44, Q51, Q52). A Run a restart cut off: Resume and Discard by the channels of its line on the
// Canvas. A Run that ended in a failure: the reason in words, «Start again…» opens the Start Autopilot window, Dismiss
// keeps the hub's record and the Ask goes; a Run a person stopped gives no Ask. A Session in `error` takes the message
// that continues it; a Session a restart cut off takes Continue. «Checked, include» gives a Ticket left over unknown
// side effects back to the Run. A Schedule paused after three failed runs and one that needs Accept lead to the
// Schedules view. A Product Session that ended its turn asks for an answer, and none while its Subagent works.
//
// The lists are what main's hub would send: asksOf (src/shared/asks/asks.ts) over a snapshot of the sources. Against
// a fake bridge: `asks.get` answers the list a test sets, `asks.changed` is emitted by hand.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asksOf, type AskList, type AskSources, type AskSourceSession, type ProductTurn } from '../../src/shared/asks/asks'
import type { AutopilotStopReason } from '../../src/shared/autopilot/cycle'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { defaultAppSettings, type AppSettings } from '../../src/shared/settings/app-settings'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'

const screenState = vi.hoisted(() => ({ readOnly: null as string | null }))

const PROJECTS = { projects: [{ id: 'alpha', name: 'alpha', path: '/repos/alpha' }], activeId: 'alpha', revision: 1 }

vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => screenState.readOnly,
  useProjects: () => PROJECTS,
  projectsNow: () => PROJECTS,
}))
vi.mock('../../src/renderer/projects/read-only-now', () => ({ readOnlyNow: () => screenState.readOnly, answerReadOnly: () => undefined }))
vi.mock('../../src/renderer/settings/useAppSettings', () => ({
  useAppSettings: (select?: (settings: AppSettings) => unknown) => {
    const settings: AppSettings = { ...defaultAppSettings(), projectPanel: { collapsed: false } }
    return select ? select(settings) : settings
  },
  setAppSettings: () => Promise.resolve(undefined),
}))
vi.mock('../../src/renderer/workflow/useWorkflow', async (original) => ({
  ...(await original<typeof import('../../src/renderer/workflow/useWorkflow')>()),
  useWorkflow: () => ({ model: { root: '/repos/alpha', epics: [], tickets: [] } as unknown as WorkflowModel, error: undefined }),
}))

const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
const { NeedsYou } = await import('../../src/renderer/project-panel/NeedsYou')
const { useAskLists } = await import('../../src/renderer/project-panel/asks-store')
const { useAskDrafts } = await import('../../src/renderer/project-panel/ask-drafts')
const { shownTabs } = await import('../../src/renderer/project-panel/tab')
const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
const { useNavigation } = await import('../../src/renderer/session/navigation')
const { useAskedSchedule } = await import('../../src/renderer/schedules/open')
const { useStartModal } = await import('../../src/renderer/autopilot/start-modal')
const { toasts } = await import('../../src/renderer/toast/toasts')

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

const NOW = Date.parse('2026-12-05T12:00:00Z')
const HOUR = 3_600_000
const EPIC = 'worfy-memory'
const ORCHESTRATOR = 'orch-live'
const READ_ONLY = 'Studio gives this Machine read-only access'

const none = (): AskSources => ({ now: NOW, sessions: [], autopilot: null, dismissedRuns: [], tickets: [], ticketAnswers: [], pullRequests: null, readyToCheck: [], schedules: [] })

/** The list main's hub would send over these sources. */
const asksFrom = (sources: Partial<AskSources>) => asksOf({ ...none(), ...sources })

const session = (id: string, extra: Partial<AskSourceSession>): AskSourceSession => ({ id, title: id, requests: [], error: null, restart: null, product: null, poll: null, ...extra })

const failedRun = (reason: AutopilotStopReason, detail: string | null = null): Partial<AskSources> => ({
  autopilot: { last: { id: 'run-7', epic: EPIC, stop: { reason, at: NOW - HOUR, detail } }, cutOff: null, unknownSideEffects: [] },
})

const turn = (extra: Partial<ProductTurn> = {}): ProductTurn => ({
  topic: 'onboarding',
  lastMessage: 'Three questions before the map: 1. Who signs in first? 2. Which plan is the default?',
  turnEndedAt: NOW - HOUR,
  subagents: 0,
  background: 0,
  ownerMessageAt: NOW - 2 * HOUR,
  archived: false,
  ...extra,
})

const TICKET = { epic: EPIC, num: 4, slug: 'index', title: '04: Keep the memory index', state: 'claimed', statusAt: '2026-12-05T10:00Z', blockedReason: null } as unknown as Ticket

const paused = {
  id: 'sch-1',
  name: 'Nightly audit',
  state: 'Paused',
  paused: { kind: 'failures' },
  acceptedAt: NOW - 48 * HOUR,
  lastRun: { plannedAt: NOW - HOUR, endedAt: NOW - HOUR, outcome: { kind: 'error', reason: 'gh: API rate limit exceeded' } },
} as unknown as AskSources['schedules'][number]
const needsAccept = { id: 'sch-2', name: 'Weekly digest', state: 'Needs Accept', paused: null, acceptedAt: NOW - 48 * HOUR, lastRun: null } as unknown as AskSources['schedules'][number]

/** An Autopilot state as main answers it. */
const state = (extra: object = {}) => ({ projectId: 'alpha', revision: 5, epic: null, status: 'stopped', message: null, ...extra })

// ── the fake bridge ─────────────────────────────────────────────────────────────────────────

const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, ((payload: unknown) => void)[]>()
let answers: Record<string, (input: unknown) => unknown>
/** What a channel refuses with, instead of its answer. */
let refusals: Record<string, string>
let list: AskList
let revision = 10
let freshProjects = 0

const listOf = (asks: AskList['asks']): AskList => ({ projectId: 'alpha', revision: (revision += 1), asks })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  asked.length = 0
  refusals = {}
  screenState.readOnly = null
  list = listOf([])
  answers = {
    'asks.get': () => list,
    'asks.dismissRun': () => undefined,
    'agent.send': () => undefined,
    'agent.requests': () => ({ requests: [] }),
    'autopilot.state': () => state(),
    'autopilot.resume': () => state({ status: 'running', epic: EPIC }),
    'autopilot.discard': () => state(),
    'autopilot.include': () => state({ unknownSideEffects: [] }),
    'sessions.start': () => ({ projectId: 'alpha', nodeId: 'node-2', vendor: 'claude', sessionId: 's-2', sdkSessionId: 's-2', state: 'starting', error: null, cwd: '/repos/alpha', model: null, version: 2 }),
    'layout.get': () => ({
      projectId: 'alpha',
      layout: {
        nodes: [
          { id: 'node-2', kind: 'session', x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: 's-2', name: 'Release notes' } },
          // Cut off before Claude Code gave its Session an id: the data names none.
          { id: 'node-9', kind: 'session', x: 400, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { origin: 'worfy', name: 'Fresh start' } },
        ],
        viewport: { x: 0, y: 0, zoom: 1 },
      },
      revision: 1,
    }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      const refused = refusals[channel]
      if (refused !== undefined) return Promise.resolve({ ok: false, error: refused })
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, [...(handlers.get(channel) ?? []), handler])
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  useAskLists.setState({ byProject: {} })
  useAskDrafts.setState({ byProject: {}, picks: {} })
  shownTabs.setState({ byProject: {} })
  useNavigation.setState({ view: 'session', opened: {}, offCanvas: {} })
  useStartModal.setState({ open: null })
  toasts.setState({ toasts: [] })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function settle() {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
  })
}

async function mount(asks: AskList['asks']) {
  list = listOf(asks)
  render(<ProjectPanel blocks={[]} projectId="alpha" nodeId="orch" sessionId={ORCHESTRATOR} claudeSessionId="orch-claude" workSections={[{ id: 'needs-you', Component: NeedsYou }]} />)
  await settle()
}

/** The hub's next list reaches the window. */
async function next(asks: AskList['asks']) {
  act(() => {
    for (const handler of handlers.get('asks.changed') ?? []) handler(listOf(asks))
  })
  await settle()
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element)
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
  })
}

const section = () => screen.queryByTestId('needs-you')
const lines = () => screen.getAllByTestId('needs-you-ask')
/** The body of the Ask standing open. */
const body = () => within(lines().find((each) => each.getAttribute('data-open') === 'true')!)
const sent = (channel: string) => asked.filter((each) => each.channel === channel).map((each) => each.input)
const clock = (at: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)

// ── Runs ───────────────────────────────────────────────────────────────────────────────────

describe('a Run a restart cut off', () => {
  const cutOff: Partial<AskSources> = { autopilot: { last: null, cutOff: { runId: 'run-3', epic: EPIC, at: NOW - HOUR, after: 'update' }, unknownSideEffects: [] } }

  it('says what cut it off and when; Resume and Discard go by the channels of its line on the Canvas', async () => {
    await mount(asksFrom(cutOff))
    expect(lines().map((each) => each.getAttribute('data-kind'))).toEqual(['run-cut-off'])
    expect(body().getByText(`Cut off by an Update · ${clock(NOW - HOUR)}`)).toBeTruthy()

    await click(body().getByRole('button', { name: 'Resume' }))
    // As decideCutOff of canvas/actions/AutopilotAction.tsx: the Project only.
    expect(sent('autopilot.resume')).toEqual([{ projectId: 'alpha' }])

    await click(body().getByRole('button', { name: 'Discard' }))
    expect(sent('autopilot.discard')).toEqual([{ projectId: 'alpha' }])
    expect(screen.queryByRole('alert')).toBeNull()

    // Main continued it: the hub's next list has the Ask no more.
    await next(asksFrom({}))
    expect(section()).toBeNull()
  })

  it("a Resume main refuses stays, with main's words", async () => {
    answers['autopilot.resume'] = () => state({ cutOff: { at: NOW - HOUR, after: 'update' }, message: 'The Orchestrator is busy' })
    await mount(asksFrom(cutOff))
    await click(body().getByRole('button', { name: 'Resume' }))
    expect(screen.getByRole('alert').textContent).toBe('Autopilot did not resume: The Orchestrator is busy')
  })
})

describe('a Run that ended in a failure', () => {
  it('says why in words from its journal; «Start again…» opens the Start Autopilot window over its Epic', async () => {
    await mount(asksFrom(failedRun('no-progress', 'Wave 2 came back twice')))
    expect(lines().map((each) => each.getAttribute('data-kind'))).toEqual(['run-failed'])
    expect(body().getByText('The same Wave came back without progress: Wave 2 came back twice')).toBeTruthy()

    await click(body().getByRole('button', { name: 'Start again…' }))
    expect(useStartModal.getState().open).toMatchObject({ projectId: 'alpha', epics: [EPIC], from: 'canvas' })
    // Nothing starts before the window's own Start.
    expect(sent('autopilot.start')).toEqual([])
  })

  it("Dismiss keeps the hub's record of the Run, and the Ask goes with the next list", async () => {
    await mount(asksFrom(failedRun('main-red')))
    await click(body().getByRole('button', { name: 'Dismiss' }))
    expect(sent('asks.dismissRun')).toEqual([{ projectId: 'alpha', runId: 'run-7' }])
    // What the hub sends after the record: the same sources, the Run dismissed (asks-hub.test.ts: it lives through a restart).
    await next(asksFrom({ ...failedRun('main-red'), dismissedRuns: ['run-7'] }))
    expect(section()).toBeNull()
  })

  it('a refused Dismiss says so and the Ask stays', async () => {
    delete answers['asks.dismissRun']
    await mount(asksFrom(failedRun('turn-error')))
    await click(body().getByRole('button', { name: 'Dismiss' }))
    expect(screen.getByRole('alert').textContent).toBe('Not dismissed: no asks.dismissRun')
  })

  it('a Run a person stopped, or force stopped, gives no Ask', async () => {
    await mount(asksFrom(failedRun('user-stop')))
    expect(section()).toBeNull()
    await next(asksFrom(failedRun('user-force-stop')))
    expect(section()).toBeNull()
    await next(asksFrom(failedRun('tickets-done')))
    expect(section()).toBeNull()
  })
})

// ── Sessions ───────────────────────────────────────────────────────────────────────────────

describe('a Session in error and one a restart cut off', () => {
  it('a Session in error: the error and a field whose message goes into that Session', async () => {
    await mount(asksFrom({ sessions: [session('s-2', { error: { text: 'The process exited with code 1', at: NOW - HOUR } })] }))
    expect(lines()[0]!.textContent).toContain('Release notes')
    expect(body().getByText('The process exited with code 1')).toBeTruthy()
    const send = body().getByRole('button', { name: 'Send' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)

    fireEvent.change(body().getByLabelText('Continue the conversation'), { target: { value: 'Try again with the smaller model' } })
    await click(send)
    expect(sent('agent.send')).toEqual([{ sessionId: 's-2', text: 'Try again with the smaller model', attachments: [] }])
    expect((body().getByLabelText('Continue the conversation') as HTMLTextAreaElement).value).toBe('')
  })

  // worfy-polish ticket 319.
  it.each([
    ['the link lost the answer', 'agent.send: Mini is unreachable', 'May have been sent: check the transcript before sending again'],
    ['the answer came too late', 'agent.send: Mini did not answer in time', 'May have been sent: check the transcript before sending again'],
    ['main refused it', 'agent.send failed: The Session is closed', 'The message did not go: The Session is closed'],
  ])('a message to a Session in error, %s: the words stay, and the line says what is known', async (_name, error, line) => {
    refusals['agent.send'] = error
    await mount(asksFrom({ sessions: [session('s-2', { error: { text: 'The process exited with code 1', at: NOW - HOUR } })] }))
    fireEvent.change(body().getByLabelText('Continue the conversation'), { target: { value: 'Try again' } })
    await click(body().getByRole('button', { name: 'Send' }))
    expect(body().getByRole('alert').textContent).toBe(line)
    expect((body().getByLabelText('Continue the conversation') as HTMLTextAreaElement).value).toBe('Try again')
  })

  // worfy-polish ticket 459.
  it('a message to a Session in error that Masking could not check has «Send as is», which sends the words unmasked', async () => {
    const refused = 'Not sent: worfy could not read the Masking settings of the Project: settings.json was damaged'
    refusals['agent.send'] = refused
    await mount(asksFrom({ sessions: [session('s-2', { error: { text: 'The process exited with code 1', at: NOW - HOUR } })] }))
    fireEvent.change(body().getByLabelText('Continue the conversation'), { target: { value: 'Try again' } })
    await click(body().getByRole('button', { name: 'Send' }))
    expect(body().getByRole('alert').textContent).toBe(`The message did not go: ${refused} Send as is`)
    delete refusals['agent.send']
    await click(body().getByRole('button', { name: 'Send as is' }))
    const message = { sessionId: 's-2', text: 'Try again', attachments: [] }
    expect(sent('agent.send')).toEqual([message, { ...message, masking: { override: { level: 'off', mode: 'mask' } } }])
    expect(body().queryByRole('alert')).toBeNull()
    expect((body().getByLabelText('Continue the conversation') as HTMLTextAreaElement).value).toBe('')
  })

  // worfy-polish ticket 428.
  it('a message to a Session in error stays while another Ask comes and stands open, each Session its own, and goes with its Ask', async () => {
    const failed = (...ids: string[]) => asksFrom({ sessions: ids.map((id) => session(id, { error: { text: `${id} exited`, at: NOW - HOUR } })) })
    const words = () => (body().getByLabelText('Continue the conversation') as HTMLTextAreaElement).value
    const lineOf = (id: string) => within(lines().find((each) => each.getAttribute('data-ask') === `session:${id}:error`)!).getAllByRole('button')[0]!
    await mount(failed('s-2'))
    fireEvent.change(body().getByLabelText('Continue the conversation'), { target: { value: 'Try again' } })
    await next(failed('s-1', 's-2'))
    expect(words()).toBe('Try again')
    await click(lineOf('s-1'))
    expect(words()).toBe('')
    await click(lineOf('s-2'))
    expect(words()).toBe('Try again')
    // Another tab of the panel takes the whole list away.
    await click(screen.getByRole('tab', { name: 'Context' }))
    await click(screen.getByRole('tab', { name: 'Work, 2 need you' }))
    expect(words()).toBe('Try again')
    await next(failed('s-1'))
    await next(failed('s-1', 's-2'))
    await click(lineOf('s-2'))
    expect(words()).toBe('')
  })

  // worfy-polish ticket 461.
  it('«May have been sent» of a message to a Session in error stays with its words while another Ask stands open', async () => {
    const lineOf = (id: string) => within(lines().find((each) => each.getAttribute('data-ask') === `session:${id}:error`)!).getAllByRole('button')[0]!
    refusals['agent.send'] = 'agent.send: Mini is unreachable'
    await mount(asksFrom({ sessions: ['s-1', 's-2'].map((id) => session(id, { error: { text: `${id} exited`, at: NOW - HOUR } })) }))
    await click(lineOf('s-2'))
    fireEvent.change(body().getByLabelText('Continue the conversation'), { target: { value: 'Try again' } })
    await click(body().getByRole('button', { name: 'Send' }))
    await click(lineOf('s-1'))
    expect(body().queryByRole('alert')).toBeNull()
    await click(lineOf('s-2'))
    expect((body().getByLabelText('Continue the conversation') as HTMLTextAreaElement).value).toBe('Try again')
    expect(body().getByRole('alert').textContent).toBe('May have been sent: check the transcript before sending again')
  })

  it('a message on its way when the tab is changed: back at it, Send waits and one message goes', async () => {
    let finish = () => {}
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const plain = bridge.invoke
    bridge.invoke = (channel, input) => (channel !== 'agent.send' ? plain(channel, input) : (asked.push({ channel, input }), new Promise((resolve) => (finish = () => resolve({ ok: true, value: undefined })))))
    await mount(asksFrom({ sessions: [session('s-2', { error: { text: 'exited', at: NOW - HOUR } })] }))
    fireEvent.change(body().getByLabelText('Continue the conversation'), { target: { value: 'Try again' } })
    await click(body().getByRole('button', { name: 'Send' }))
    await click(screen.getByRole('tab', { name: 'Context' }))
    await click(screen.getByRole('tab', { name: 'Work, 1 need you' }))
    expect((body().getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true)
    await click(body().getByRole('button', { name: 'Send' }))
    expect(sent('agent.send')).toHaveLength(1)
    finish()
    await settle()
    const area = body().getByLabelText('Continue the conversation') as HTMLTextAreaElement
    expect([area.value, area.disabled]).toEqual(['', false])
  })

  it('a Session a restart cut off: why worfy did not continue it, and Continue starts its Node', async () => {
    await mount(asksFrom({ sessions: [session('s-2', { restart: { reason: 'Cut off more than an hour before the start', at: NOW - HOUR } })] }))
    expect(lines().map((each) => each.getAttribute('data-kind'))).toEqual(['session-cut-off'])
    expect(body().getByText('Cut off more than an hour before the start')).toBeTruthy()
    await click(body().getByRole('button', { name: 'Continue' }))
    // As Continue of the Node on the Canvas (canvas/nodes/SessionNode.tsx): Resume, then the message main kept.
    expect(sent('sessions.start')).toEqual([{ projectId: 'alpha', nodeId: 'node-2' }])
  })

  // main's view names such a Session by a placeholder, and the Ask with it (src/main/agent/node-sessions.ts, interrupted).
  it('a Session cut off before it had an id: its Node by main\'s view, for its name, Continue and Open Session', async () => {
    const restart = { reason: 'Cut off more than an hour before the start', at: NOW - HOUR }
    const view = { projectId: 'alpha', nodeId: 'node-9', vendor: 'claude', sessionId: 'starting-node-9', sdkSessionId: null, state: 'closed', error: null, cwd: '/repos/alpha', model: null, version: 1, restart }
    act(() => {
      acceptSessionNodeView(view as never)
      // A Node of another Project never answers for this one.
      acceptSessionNodeView({ ...view, projectId: 'beta', nodeId: 'node-b', sessionId: 'starting-node-b' } as never)
    })
    await mount(asksFrom({ sessions: [session('starting-node-9', { restart })] }))
    expect(lines()[0]!.textContent).toContain('Fresh start')
    await click(body().getByRole('button', { name: 'Continue' }))
    expect(sent('sessions.start')).toEqual([{ projectId: 'alpha', nodeId: 'node-9' }])
    await click(body().getByRole('button', { name: 'Open Session' }))
    expect(useNavigation.getState().opened.alpha).toEqual({ projectId: 'alpha', nodeId: 'node-9' })

    await next(asksFrom({ sessions: [session('starting-node-b', { restart })] }))
    await click(body().getByRole('button', { name: 'Continue' }))
    expect(sent('sessions.start')).toHaveLength(2)
    expect(sent('sessions.start')[1]).toEqual({ projectId: 'alpha', nodeId: 'session:starting-node-b' })
  })

  it("a window that knows no view yet asks main for them: with the answer the line gets its Node's name and Continue its Node", async () => {
    // A Project of its own each time: the window asks for the views of a Project once.
    const projectId = `fresh-${(freshProjects += 1)}`
    const node = { id: `${projectId}-node`, kind: 'session', x: 0, y: 0, w: 300, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { origin: 'worfy', name: 'Fresh start' } }
    answers['layout.get'] = () => ({ projectId, layout: { nodes: [node], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
    const restart = { reason: 'Cut off more than an hour before the start', at: NOW - HOUR }
    const sessionId = `starting-${node.id}`
    const view = { projectId, nodeId: node.id, vendor: 'claude', sessionId, sdkSessionId: null, state: 'closed', error: null, cwd: '/repos/fresh', model: null, version: 1, restart }
    // main answers `sessions.views` only when the test lets it.
    let answerViews = (): void => undefined
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const invokeNow = bridge.invoke
    bridge.invoke = (channel, input) => {
      if (channel !== 'sessions.views') return invokeNow(channel, input)
      asked.push({ channel, input })
      return new Promise((resolve) => {
        answerViews = () => resolve({ ok: true, value: { views: [view] } })
      })
    }

    list = { ...listOf(asksFrom({ sessions: [session(sessionId, { restart })] })), projectId }
    render(<ProjectPanel blocks={[]} projectId={projectId} nodeId="orch" sessionId={ORCHESTRATOR} claudeSessionId="orch-claude" workSections={[{ id: 'needs-you', Component: NeedsYou }]} />)
    await settle()
    expect(sent('sessions.views')).toEqual([{ projectId }])
    expect(lines()[0]!.textContent).not.toContain('Fresh start')

    answerViews()
    await settle()
    expect(lines()[0]!.textContent).toContain('Fresh start')
    await click(body().getByRole('button', { name: 'Continue' }))
    expect(sent('sessions.start')).toEqual([{ projectId, nodeId: node.id }])
  })

  it('a refused Continue says why', async () => {
    delete answers['sessions.start']
    await mount(asksFrom({ sessions: [session('s-2', { restart: { reason: 'Paused', at: NOW - HOUR } })] }))
    await click(body().getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('alert').textContent).toBe('Not continued: no sessions.start')
  })
})

// ── unknown side effects ───────────────────────────────────────────────────────────────────

describe('a Ticket left over unknown side effects', () => {
  it('names the calls without a result; «Checked, include» gives the Ticket back to the Run', async () => {
    await mount(asksFrom({ tickets: [TICKET], autopilot: { last: null, cutOff: null, unknownSideEffects: [{ epic: EPIC, ticket: 4, actions: ['gh pr merge 41'], at: null }] } }))
    expect(lines()[0]!.textContent).toContain('04: Keep the memory index')
    expect(body().getByText('Calls without a result: gh pr merge 41')).toBeTruthy()
    await click(body().getByRole('button', { name: 'Checked, include' }))
    expect(sent('autopilot.include')).toEqual([{ projectId: 'alpha', epic: EPIC, ticket: 4 }])
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

// ── Schedules ──────────────────────────────────────────────────────────────────────────────

describe('Schedules', () => {
  it('a Schedule paused after three failed runs shows its last error; Resume leads to the Schedules view', async () => {
    await mount(asksFrom({ schedules: [paused] }))
    expect(lines()[0]!.textContent).toContain('Nightly audit')
    expect(body().getByText('gh: API rate limit exceeded')).toBeTruthy()
    await click(body().getByRole('button', { name: 'Resume' }))
    expect(useNavigation.getState().view).toBe('schedules')
    // On its own card (worfy-polish ticket 543; test/unit/schedules-view.test.tsx).
    expect(useAskedSchedule.getState()).toEqual({ id: 'sch-1', waits: true })
  })

  it('a Schedule that needs Accept is a line Review that leads to the Schedules view', async () => {
    await mount(asksFrom({ schedules: [needsAccept] }))
    expect(lines().map((each) => each.getAttribute('data-kind'))).toEqual(['schedule-accept'])
    await click(within(lines()[0]!).getByRole('button', { name: /^Review: Weekly digest\. Changed since the last Accept/ }))
    expect(useNavigation.getState().view).toBe('schedules')
    expect(useAskedSchedule.getState()).toEqual({ id: 'sch-2', waits: true })
  })
})

// ── a Product Session ──────────────────────────────────────────────────────────────────────

describe('a Product Session', () => {
  it('that ended its turn and waits: an Answer with its topic and the first lines of its last message, which opens it', async () => {
    useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
    await mount(asksFrom({ sessions: [session('s-2', { product: turn() })] }))
    const line = within(lines()[0]!).getByRole('button', { name: /^Answer: Release notes\. onboarding: Three questions before the map/ })
    expect(line.getAttribute('aria-expanded')).toBeNull()
    await click(line)
    expect(useNavigation.getState().view).toBe('session')
    expect(useNavigation.getState().opened.alpha?.nodeId).toBe('node-2')
  })

  it('while its Subagent or a background task works, or after the owner wrote, or once its Node is archived: no Ask', async () => {
    await mount(asksFrom({ sessions: [session('s-2', { product: turn({ subagents: 1 }) })] }))
    expect(section()).toBeNull()
    await next(asksFrom({ sessions: [session('s-2', { product: turn({ background: 1 }) })] }))
    expect(section()).toBeNull()
    await next(asksFrom({ sessions: [session('s-2', { product: turn({ ownerMessageAt: NOW }) })] }))
    expect(section()).toBeNull()
    await next(asksFrom({ sessions: [session('s-2', { product: turn({ archived: true }) })] }))
    expect(section()).toBeNull()
    // Its Subagent done: the Ask comes.
    await next(asksFrom({ sessions: [session('s-2', { product: turn() })] }))
    expect(lines().map((each) => [each.getAttribute('data-kind'), within(each).getAllByRole('button')[0]!.textContent?.startsWith('Answer')])).toEqual([['product-session', true]])
  })
})

// ── a read-only screen ─────────────────────────────────────────────────────────────────────

describe('a read-only screen of a Linked machine', () => {
  it('sees the Resume Asks; their answers are inactive and say why, and nothing goes', async () => {
    screenState.readOnly = READ_ONLY
    await mount(asksFrom({ autopilot: { last: { id: 'run-7', epic: EPIC, stop: { reason: 'main-red', at: NOW - HOUR, detail: null } }, cutOff: { runId: 'run-3', epic: EPIC, at: NOW - HOUR, after: 'quit' }, unknownSideEffects: [] } }))
    expect(lines().map((each) => each.getAttribute('data-kind'))).toEqual(['run-cut-off', 'run-failed'])
    const resume = body().getByRole('button', { name: 'Resume' })
    expect(resume.getAttribute('aria-disabled')).toBe('true')
    await click(resume)
    await click(body().getByRole('button', { name: 'Discard' }))
    expect(sent('autopilot.resume')).toEqual([])
    expect(sent('autopilot.discard')).toEqual([])
  })
})
