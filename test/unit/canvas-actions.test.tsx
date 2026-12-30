// The action buttons on the Canvas (ticket 23): "Ship ticket" on a Ticket, "Run wave" on an Epic
// frame and "Open PR" on a Ticket with a PR (src/renderer/canvas/actions/*.tsx). Each one decides
// from the workflow model, the Project's action templates and the checks snapshot whether it is
// active, and says why not; a click goes to main (`actions.*`, `shell.openExternal`).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { launchedHint } from '../../src/shared/actions/render-template'
import type { LimitsState, LimitWindow } from '../../src/shared/agent/limits'
import type { LaunchesSnapshot } from '../../src/shared/ipc/actions'
import { autopilotStatusLine, type AutopilotState } from '../../src/shared/ipc/autopilot'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { ChecksSnapshot, ProjectRepos } from '../../src/shared/ipc/checks'
import type { PrInboxRow, PrInboxSnapshot } from '../../src/shared/ipc/pr-inbox'
import { AUTOPILOT_TEMPLATE_HINT, DEFAULT_ACTION_TEMPLATES, LEGACY_RUN_WAVE_TEMPLATE, PLUGIN_HARNESS_TEMPLATES, type ActionTemplates } from '../../src/shared/projects/action-templates'
import { defaultAppSettings, type AppSettings } from '../../src/shared/settings/app-settings'
import type { Epic, Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { ms } from '../time-scale'

const ROOT = '/Users/test/projects/demo'
const PROJECT = 'demo-0000000d'

const ticket = (num: number, state: Ticket['state'], blockedNums: number[] = []): Ticket => ({
  epic: 'demo',
  num,
  slug: `ticket-${num}`,
  title: `Ticket ${num}`,
  statusRaw: state,
  state,
  blockedRaw: blockedNums.length ? blockedNums.join(', ') : null,
  blockedNums,
  blockedParsed: true,
  files: [`src/f${num}.ts`],
  filesListed: true,
  fromBranch: null,
})

const EPIC: Epic = { epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }
let tickets: Ticket[]
let templates: ActionTemplates
let snapshot: ChecksSnapshot
/** What checks.get answers for a repository folder, by its path; any other folder gets `snapshot`. */
let snapshotsByRoot: Record<string, ChecksSnapshot>
/** What checks.repos answers; null: no answer of that shape, one repository is assumed. */
let reposAnswer: ProjectRepos | null
let calls: { channel: string; input: unknown }[]
let listeners: Map<string, (payload: unknown) => void>
let launches: LaunchesSnapshot
let shipAnswer: IpcResult<unknown>
let autopilot: AutopilotState
/** What autopilot.start answers; null answers the bridge's default. */
let startAnswer: IpcResult<unknown> | null
/** What autopilot.stop answers; null answers the stopping state at once. */
let stopAnswer: Promise<IpcResult<unknown>> | null
/** What autopilot.forceStop answers; null answers the stopped state at once. */
let forceStopAnswer: Promise<IpcResult<unknown>> | null
/** What autopilot.estimate answers; null answers the bridge's default, which is no estimate answer. */
let estimateAnswer: unknown
/** What appSettings.get answers; null answers the bridge's default, which the renderer does not take. */
let appSettings: AppSettings | null
/** What prInbox.get answers (worfy-pr-follow ticket 05); null answers the bridge's default, which the renderer does not take. */
let prInbox: PrInboxSnapshot | null
/** What actions.prFollow answers. */
let prFollowAnswer: IpcResult<unknown>
/** An answer of actions.prFollow that is still coming; null answers prFollowAnswer at once. */
let prFollowPending: Promise<IpcResult<unknown>> | null
/** Claude's part of what limits.open answers: the live Limits of the toolbar (useLimits). */
let limitsState: LimitsState
/** The other Vendors' part of what limits.open answers (worfy-multi-vendor ticket 38). */
let vendorsState: Record<string, LimitWindow[]>

beforeEach(() => {
  vi.resetModules()
  calls = []
  autopilot = { projectId: PROJECT, epic: null, status: 'stopped', wave: 0, backgroundTasks: 0, resumesAt: null, reason: null, message: null, resumable: [], stopping: false, ticketsInWork: 0, harnessBehind: null, revision: 1 }
  startAnswer = null
  stopAnswer = null
  forceStopAnswer = null
  estimateAnswer = null
  appSettings = null
  prInbox = null
  prFollowPending = null
  prFollowAnswer = { ok: true, value: { nodeId: 'n2', sessionId: 'pending-2', text: '/worfy:pr-fix conflicts', delivery: 'new' } }
  limitsState = { windows: {} }
  vendorsState = {}
  listeners = new Map()
  // 07 done; 08 open, blocked by 07 (done) → ready; 09 open; 10 open, blocked by 09 (open); 11 claimed.
  tickets = [ticket(7, 'done'), ticket(8, 'open', [7]), ticket(9, 'open'), ticket(10, 'open', [9]), ticket(11, 'work')]
  templates = { ...DEFAULT_ACTION_TEMPLATES }
  snapshot = { root: ROOT, worktrees: [], pulls: [], gh: { available: true, error: null, intervalMs: 60_000 } }
  snapshotsByRoot = {}
  reposAnswer = null
  launches = { projectId: PROJECT, revision: 0, tickets: [] }
  shipAnswer = { ok: true, value: { nodeId: 'n1', sessionId: 'pending-1', text: '/ship-ticket demo 08' } }
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      const model: WorkflowModel = { root: ROOT, epics: [EPIC], tickets, error: null, branchErrors: [] }
      switch (channel) {
        case 'workflow.open':
          return Promise.resolve({ ok: true, value: model })
        case 'projects.list':
          return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'demo', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 } })
        case 'projects.settings.get':
          return Promise.resolve({ ok: true, value: { actionTemplates: templates } })
        case 'checks.get':
          return Promise.resolve({ ok: true, value: snapshotsByRoot[(input as { root: string }).root] ?? snapshot })
        case 'checks.repos':
          return Promise.resolve({ ok: true, value: reposAnswer ?? { closed: true } })
        case 'actions.shipTicket':
          return Promise.resolve(shipAnswer)
        case 'actions.launches':
          return Promise.resolve({ ok: true, value: launches })
        case 'actions.runWave':
          return Promise.resolve({ ok: true, value: { sessionId: 'o1', text: '/epic-wave Ticket-ы 08, 09 эпика demo', delivery: 'sent' } })
        case 'autopilot.state':
          return Promise.resolve({ ok: true, value: autopilot })
        case 'autopilot.start':
          return Promise.resolve(startAnswer ?? { ok: true, value: { closed: true } })
        case 'autopilot.stop':
          return stopAnswer ?? Promise.resolve({ ok: true, value: { ...autopilot, stopping: true, revision: autopilot.revision + 1 } })
        case 'autopilot.forceStop':
          return forceStopAnswer ?? Promise.resolve({ ok: true, value: { ...autopilot, status: 'stopped', reason: 'user-force-stop', stopping: false, revision: autopilot.revision + 1 } })
        case 'autopilot.estimate':
          if (estimateAnswer !== null) return Promise.resolve({ ok: true, value: estimateAnswer })
          return Promise.resolve({ ok: true, value: { closed: true } })
        case 'limits.open':
          return Promise.resolve({ ok: true, value: { claude: limitsState, vendors: vendorsState } })
        case 'appSettings.get':
          if (appSettings !== null) return Promise.resolve({ ok: true, value: appSettings })
          return Promise.resolve({ ok: true, value: { closed: true } })
        case 'prInbox.get':
          if (prInbox !== null) return Promise.resolve({ ok: true, value: prInbox })
          return Promise.resolve({ ok: true, value: { closed: true } })
        case 'actions.prFollow':
          return prFollowPending ?? Promise.resolve(prFollowAnswer)
        case 'shell.openExternal':
          return Promise.resolve({ ok: true, value: { url: (input as { url: string }).url } })
        default:
          return Promise.resolve({ ok: true, value: { closed: true } })
      }
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      listeners.set(channel, handler)
      return listeners.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** Opens "⋯" of the Autopilot action, reads its items, and closes it again. */
function menuItems(): string[] {
  fireEvent.click(screen.getByTestId('action-autopilot-more'))
  const items = screen.getAllByRole('menuitem').map((item) => item.textContent ?? '')
  fireEvent.click(screen.getByTestId('action-autopilot-more'))
  return items
}

const ticketSubject = (num: number) => ({ kind: 'ticket' as const, projectId: PROJECT, root: ROOT, ticket: tickets.find((each) => each.num === num)! })
const epicSubject = () => ({ kind: 'epic' as const, projectId: PROJECT, root: ROOT, epic: EPIC, tickets })

async function shipButton(num: number): Promise<HTMLElement> {
  const { default: TicketActions } = await import('../../src/renderer/canvas/actions/TicketActions')
  render(<TicketActions subject={ticketSubject(num)} />)
  return screen.findByRole('button', { name: 'Ship ticket' })
}

describe('Ship ticket', () => {
  it('is inactive on a Ticket with an open blocker, and names the blocker', async () => {
    const button = await shipButton(10)
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('blocked by 09'))
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(calls.some((call) => call.channel === 'actions.shipTicket')).toBe(false)
  })

  it('is active on an open Ticket whose blockers are done, and asks main to ship it', async () => {
    const button = await shipButton(8)
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    expect(button.getAttribute('title')).toBe('/ship-ticket demo 08')
    fireEvent.click(button)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'actions.shipTicket')).toEqual([{ channel: 'actions.shipTicket', input: { projectId: PROJECT, epic: 'demo', num: 8 } }]))
  })

  it('asks for the Session right of the strip of Epic frames, at its Ticket’s height (worfy-canvas ticket 11)', async () => {
    // Imported after vi.resetModules(), like TicketActions, so both share one React Flow context.
    const { ReactFlowProvider } = await import('@xyflow/react')
    const { default: TicketActions } = await import('../../src/renderer/canvas/actions/TicketActions')
    const frame = (epic: string, x: number, y: number, width: number) => ({
      id: `epic:${epic}`,
      type: 'epic-frame',
      position: { x, y },
      width,
      height: 500,
      data: { node: { data: { epic: { epic }, auto: { x, y } } } },
    })
    const initialNodes = [
      frame('demo', 0, 0, 600),
      // A second column, narrower: the strip ends at its left edge plus the widest frame.
      frame('other', 648, 0, 300),
      { id: 'ticket:demo/8', type: 'ticket', position: { x: 40, y: 240.4 }, width: 220, height: 80, data: { node: { data: { ticket: { epic: 'demo', num: 8 } } } } },
    ]
    render(
      <ReactFlowProvider initialNodes={initialNodes}>
        <TicketActions subject={ticketSubject(8)} />
      </ReactFlowProvider>,
    )
    const button = await screen.findByRole('button', { name: 'Ship ticket' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await vi.waitFor(() =>
      expect(calls.filter((call) => call.channel === 'actions.shipTicket')).toEqual([
        { channel: 'actions.shipTicket', input: { projectId: PROJECT, epic: 'demo', num: 8, near: { x: 648 + 600 + 48, y: 240 } } },
      ]),
    )
  })

  it('with an empty template is inactive and points to Project settings; a template saved later applies at once', async () => {
    templates = { ...templates, shipTicket: '  ' }
    const button = await shipButton(8)
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('Set the Ship ticket template in Project settings'))
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(calls.some((call) => call.channel === 'actions.shipTicket')).toBe(false)
    const changed = listeners.get('projects.settings.changed')
    expect(changed).toBeDefined()
    changed!({ id: PROJECT, settings: { actionTemplates: { ...DEFAULT_ACTION_TEMPLATES, shipTicket: 'ship {epic}/{NN} on {branch}' } } })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('ship demo/08 on main'))
    expect(button.getAttribute('aria-disabled')).toBe('false')
  })

  it('shows main\'s refusal by its reason alone', async () => {
    shipAnswer = { ok: false, error: 'actions.shipTicket failed: blocked by 09' }
    const button = await shipButton(8)
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('blocked by 09'))
    expect(button.getAttribute('data-error')).toBe('blocked by 09')
  })

  it('is inactive while a Session it launched for the Ticket is live, and active again once main says it closed', async () => {
    launches = { projectId: PROJECT, revision: 4, tickets: [{ epic: 'demo', num: 8 }] }
    const button = await shipButton(8)
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe(launchedHint(8)))
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(calls.some((call) => call.channel === 'actions.shipTicket')).toBe(false)
    const changed = listeners.get('actions.launches.changed')
    expect(changed).toBeDefined()
    // An older snapshot (one that crossed the answer) does not roll the list back.
    changed!({ projectId: PROJECT, revision: 3, tickets: [] })
    await new Promise((done) => setTimeout(done, 20))
    expect(button.getAttribute('title')).toBe(launchedHint(8))
    // Another Project's snapshot is not this one's.
    changed!({ projectId: 'other-1', revision: 9, tickets: [] })
    await new Promise((done) => setTimeout(done, 20))
    expect(button.getAttribute('aria-disabled')).toBe('true')
    changed!({ projectId: PROJECT, revision: 5, tickets: [] })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    expect(button.getAttribute('title')).toBe('/ship-ticket demo 08')
  })

  it('turns inactive when main reports the Session it just launched', async () => {
    const button = await shipButton(8)
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    listeners.get('actions.launches.changed')!({ projectId: PROJECT, revision: 1, tickets: [{ epic: 'demo', num: 8 }] })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe(launchedHint(8)))
    expect(button.getAttribute('aria-disabled')).toBe('true')
  })

  it('is not shown on a claimed or a done Ticket', async () => {
    const { default: TicketActions } = await import('../../src/renderer/canvas/actions/TicketActions')
    const { container } = render(
      <>
        <TicketActions subject={ticketSubject(7)} />
        <TicketActions subject={ticketSubject(11)} />
      </>,
    )
    await vi.waitFor(() => expect(calls.some((call) => call.channel === 'projects.settings.get')).toBe(true))
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })
})

describe('Run wave', () => {
  it('sends the rendered template when the ready Wave is not empty', async () => {
    const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
    render(<EpicActions subject={epicSubject()} />)
    const button = await screen.findByRole('button', { name: 'Run wave' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'actions.runWave')).toEqual([{ channel: 'actions.runWave', input: { projectId: PROJECT, epic: 'demo' } }]))
  })

  it('with an empty template is inactive and points to Project settings', async () => {
    templates = { ...templates, runWave: '' }
    const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
    render(<EpicActions subject={epicSubject()} />)
    const button = await screen.findByRole('button', { name: 'Run wave' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('Set the Run wave template in Project settings'))
    fireEvent.click(button)
    expect(calls.some((call) => call.channel === 'actions.runWave')).toBe(false)
  })

  it('is inactive when no Ticket is ready', async () => {
    tickets = [ticket(7, 'done'), ticket(8, 'open', [9]), ticket(9, 'work')]
    const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
    render(<EpicActions subject={epicSubject()} />)
    const button = await screen.findByRole('button', { name: 'Run wave' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('No ready wave'))
    expect(button.getAttribute('aria-disabled')).toBe('true')
  })

  it('is not shown on an Epic whose Tickets are all done', async () => {
    tickets = [ticket(7, 'done'), ticket(8, 'done')]
    const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
    const { container } = render(<EpicActions subject={epicSubject()} />)
    await vi.waitFor(() => expect(calls.some((call) => call.channel === 'projects.settings.get')).toBe(true))
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })

  it('hasRunWave: false only when the Epic has Tickets and every one of its own is done', async () => {
    const { hasRunWave } = await import('../../src/renderer/canvas/actions/gates')
    expect(hasRunWave('demo', [{ epic: 'demo', state: 'done' }, { epic: 'other', state: 'open' }])).toBe(false)
    expect(hasRunWave('demo', [{ epic: 'demo', state: 'done' }, { epic: 'demo', state: 'work' }])).toBe(true)
    expect(hasRunWave('demo', [{ epic: 'other', state: 'done' }])).toBe(true)
    expect(hasRunWave('demo', [])).toBe(true)
  })
})

describe('Autopilot (ticket 30, ADR-0033)', () => {
  it("is inactive with a Run wave template that does not name the Wave's tickets and says why; Run wave stays active", async () => {
    templates = { ...templates, runWave: LEGACY_RUN_WAVE_TEMPLATE }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
    render(
      <>
        <AutopilotAction subject={epicSubject()} />
        <EpicActions subject={epicSubject()} />
      </>,
    )
    const autopilot = await screen.findByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(AUTOPILOT_TEMPLATE_HINT))
    expect(autopilot.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(autopilot)
    expect(calls.some((call) => call.channel === 'autopilot.start')).toBe(false)
    const wave = await screen.findByRole('button', { name: 'Run wave' })
    await vi.waitFor(() => expect(wave.getAttribute('aria-disabled')).toBe('false'))
  })

  it('is active with the default template, and its hint says the display stays on (ticket 32, ADR-0034)', async () => {
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    const autopilot = await screen.findByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(autopilot.getAttribute('aria-disabled')).toBe('false'))
    // No answer of autopilot.estimate here: the hint ends with the Run mode alone.
    expect(autopilot.getAttribute('title')).toBe('Run the Waves of demo one after another, without a person. The display stays on until the run ends. Mode: Fastest (Settings → Autopilot)')
  })
})

describe('the Epic forecast in the hint of Autopilot (worfy-resource-planner ticket 06)', () => {
  const MINUTE = 60_000
  const resetsAt = () => Math.round(Date.now() / 1000) + 2 * 86_400 + 5 * 3600 + 1800
  /**
   * The answer of autopilot.estimate: five past Waves at 2 % of the week per Ticket. Its 7-day window
   * is 40 minutes old and at 10 %: the hint must not read it, the Limits are the live ones.
   */
  const answer = (durations = { p90: null as number | null, samples: 0 }) => ({
    estimate: { perTicket: 0.02, waves: 5 },
    sevenDay: { utilization: 0.1, resetsAt: resetsAt(), receivedAt: Date.now() - 40 * MINUTE },
    samples: [0.02, 0.02, 0.02, 0.02, 0.02],
    durations,
  })
  /** The live Limits (limits.open, limits.changed): the week at `used`, its number `age` ms old; no 5-hour window. */
  const live = (used: number, age = 0): LimitsState => ({ windows: { seven_day: { utilization: used, resetsAt: resetsAt(), status: null, receivedAt: Date.now() - age, source: 'usage' } } })
  /** The app settings with this choice in Settings → Autopilot. */
  const settings = (patch: Partial<Pick<AppSettings, 'autopilotRun' | 'autopilotBudget'>>, revision = 1): AppSettings => ({ ...defaultAppSettings(), ...patch, revision })
  const BASE = 'Run the Waves of demo one after another, without a person. The display stays on until the run ends'
  // Left: Wave 1 of 08 and 09, Wave 2 of 10; 11 is in work and has no Wave. Each Ticket 2 %.
  const FORECAST = 'This Epic: 2 Waves, 3 Tickets left, usually about 6% of the week. 1 Ticket without a Wave is not counted'
  const BUDGET_AWARE = `${BASE}. Mode: Budget-aware (Settings → Autopilot). ${FORECAST}`
  const RECOMMENDED = 'Used now: 80%, resets in 2 d 5 h. Recommended: 1 Wave now, the other 1 after the reset'

  async function hint(): Promise<HTMLElement> {
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    return screen.findByRole('button', { name: 'Autopilot' })
  }

  it('Budget-aware by default: the mode, the forecast of the Waves this frame holds and the recommendation', async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    // 80 % used, 15 % kept: 5 % free; Wave 1 takes 4 %, both 6 %.
    estimateAnswer = answer()
    limitsState = live(0.8)
    const autopilot = await hint()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BUDGET_AWARE}. ${RECOMMENDED}`))
    expect(calls.filter((call) => call.channel === 'autopilot.estimate')).toEqual([{ channel: 'autopilot.estimate', input: { projectId: PROJECT } }])
  })

  it('reads the live Limits, not the 7-day window of the estimate: an answer 40 minutes old and a fresh live number give the recommendation', async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    estimateAnswer = answer()
    limitsState = live(0.8, 2 * MINUTE)
    const autopilot = await hint()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BUDGET_AWARE}. ${RECOMMENDED}`))
  })

  it('a live 7-day number older than 30 minutes gives no recommendation and no warning, whatever the estimate says; the same number younger does', async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    estimateAnswer = { ...answer(), sevenDay: { utilization: 0.8, resetsAt: resetsAt(), receivedAt: Date.now() } }
    limitsState = live(0.8, 31 * MINUTE)
    const stale = await hint()
    await vi.waitFor(() => expect(stale.getAttribute('title')).toBe(`${BUDGET_AWARE}. Used now: unknown`))
    cleanup()
    limitsState = live(0.8, 29 * MINUTE)
    const fresh = await hint()
    await vi.waitFor(() => expect(fresh.getAttribute('title')).toBe(`${BUDGET_AWARE}. ${RECOMMENDED}`))
  })

  it('follows limits.changed without a new estimate: a fresh number arriving later brings the recommendation, a newer share changes it', async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    estimateAnswer = answer()
    limitsState = { windows: {} }
    const autopilot = await hint()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BUDGET_AWARE}. Used now: unknown`))
    act(() => listeners.get('limits.changed')?.({ claude: live(0.8), vendors: {} }))
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BUDGET_AWARE}. ${RECOMMENDED}`))
    // 90 %: 15 % kept leaves nothing free, not even Wave 1 fits.
    act(() => listeners.get('limits.changed')?.({ claude: live(0.9), vendors: {} }))
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BUDGET_AWARE}. Used now: 90%, resets in 2 d 5 h. Recommended: no Wave now, all 2 after the reset`))
    expect(calls.filter((call) => call.channel === 'autopilot.estimate')).toHaveLength(1)
  })

  it("on a Project whose Orchestrator runs on Codex (the estimate names it) the hint reads Codex's live weekly window, not Claude's, and follows limits.changed (worfy-multi-vendor ticket 38)", async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    estimateAnswer = { ...answer(), vendor: 'codex' }
    // Claude's week at 10 % would fit both Waves; Codex's weekly window at 80 % fits one.
    limitsState = live(0.1)
    const codex = (week: number) => [
      { vendor: 'codex', id: 'primary', label: '5h', usedPercent: 10, windowMinutes: 300, resetsAt: resetsAt() - 2 * 86_400, state: 'ok' as const, receivedAt: Date.now(), source: 'read' },
      { vendor: 'codex', id: 'secondary', label: 'weekly', usedPercent: week, windowMinutes: 10_080, resetsAt: resetsAt(), state: 'ok' as const, receivedAt: Date.now(), source: 'read' },
    ]
    vendorsState = { codex: codex(80) }
    const wide = 'The range is wide: this Vendor reports its Limits in whole percents only'
    const autopilot = await hint()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Budget-aware (Settings → Autopilot). This Epic: 2 Waves, 3 Tickets left, usually about 6% of the week. ${wide}. 1 Ticket without a Wave is not counted. ${RECOMMENDED}`,
      ),
    )
    act(() => listeners.get('limits.changed')?.({ claude: live(0.1), vendors: { codex: codex(90) } }))
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Budget-aware (Settings → Autopilot). This Epic: 2 Waves, 3 Tickets left, usually about 6% of the week. ${wide}. 1 Ticket without a Wave is not counted. Used now: 90%, resets in 2 d 5 h. Recommended: no Wave now, all 2 after the reset`,
      ),
    )
  })

  it('a stale number in Fastest gives no warning either', async () => {
    appSettings = settings({ autopilotRun: { mode: 'fastest' } })
    estimateAnswer = answer()
    limitsState = live(0.95, 31 * MINUTE)
    const autopilot = await hint()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BASE}. Mode: Fastest (Settings → Autopilot). ${FORECAST}. Used now: unknown`))
  })

  it('Fastest by default: the warning instead of the recommendation, counted to the full week', async () => {
    appSettings = settings({ autopilotRun: { mode: 'fastest' } })
    // 95 % used: 5 % free, no reserve in Fastest.
    estimateAnswer = answer()
    limitsState = live(0.95)
    const autopilot = await hint()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Fastest (Settings → Autopilot). ${FORECAST}. Used now: 95%, resets in 2 d 5 h. Only 1 of 2 Waves fits before the reset: then the run waits for the Limits`,
      ),
    )
  })

  it('Start window by default: the window line of Settings; the budget off, the warning', async () => {
    appSettings = settings({ autopilotRun: { mode: 'start-window', windowFrom: 22, windowTo: 6 } })
    estimateAnswer = answer({ p90: 100 * MINUTE, samples: 5 })
    limitsState = live(0.95)
    const autopilot = await hint()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Start window (Settings → Autopilot). ${FORECAST}. Used now: 95%, resets in 2 d 5 h. Only 1 of 2 Waves fits before the reset: then the run waits for the Limits. Start window 22:00–06:00: a Wave usually takes up to 1 h 40 min`,
      ),
    )
  })

  it('Start window with the budget on: the recommendation, with the reserve', async () => {
    appSettings = settings({ autopilotRun: { mode: 'start-window' }, autopilotBudget: { enabled: true } })
    estimateAnswer = answer()
    limitsState = live(0.8)
    const autopilot = await hint()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Start window (Settings → Autopilot). ${FORECAST}. ${RECOMMENDED}. Start window 23:00–07:00. Not enough data on Wave duration: every Wave may start inside the window`,
      ),
    )
  })

  it('the mode is the one of Settings, not the one the budget switch alone gives', async () => {
    // The budget switch on would make Budget-aware the default; the mode chosen in Settings wins.
    appSettings = settings({ autopilotRun: { mode: 'fastest' }, autopilotBudget: { enabled: true } })
    estimateAnswer = answer()
    limitsState = live(0.95)
    const autopilot = await hint()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Fastest (Settings → Autopilot). ${FORECAST}. Used now: 95%, resets in 2 d 5 h. Only 1 of 2 Waves fits before the reset: then the run waits for the Limits`,
      ),
    )
  })

  it('a change of the mode in Settings (appSettings.changed) redraws the hint at once', async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    estimateAnswer = answer({ p90: 100 * MINUTE, samples: 5 })
    limitsState = live(0.8)
    const autopilot = await hint()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BUDGET_AWARE}. ${RECOMMENDED}`))
    // The mode alone: Fastest counts to the full week, 20 % free holds both Waves, so no warning.
    act(() => listeners.get('appSettings.changed')?.(settings({ autopilotRun: { mode: 'fastest' } }, 2)))
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BASE}. Mode: Fastest (Settings → Autopilot). ${FORECAST}. Used now: 80%, resets in 2 d 5 h`))
    act(() => listeners.get('appSettings.changed')?.(settings({ autopilotRun: { mode: 'start-window', windowFrom: 21, windowTo: 5 } }, 3)))
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(`${BASE}. Mode: Start window (Settings → Autopilot). ${FORECAST}. Used now: 80%, resets in 2 d 5 h. Start window 21:00–05:00: a Wave usually takes up to 1 h 40 min`),
    )
    // 80 % to the full week leaves 20 %: both Waves fit, no warning. Then the budget on: the recommendation again.
    act(() => listeners.get('appSettings.changed')?.(settings({ autopilotRun: { mode: 'start-window', windowFrom: 21, windowTo: 5 }, autopilotBudget: { enabled: true } }, 4)))
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(`${BASE}. Mode: Start window (Settings → Autopilot). ${FORECAST}. ${RECOMMENDED}. Start window 21:00–05:00: a Wave usually takes up to 1 h 40 min`),
    )
    expect(calls.filter((call) => call.channel === 'autopilot.estimate')).toHaveLength(1)
  })

  it('too few past Waves: the mode and "Not enough data for a forecast…", no recommendation', async () => {
    appSettings = settings({ autopilotRun: { mode: 'budget-aware' } })
    estimateAnswer = { ...answer(), samples: [0.02, 0.02, 0.02, 0.02] }
    limitsState = live(0.8)
    const autopilot = await hint()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(
        `${BASE}. Mode: Budget-aware (Settings → Autopilot). This Epic: 2 Waves, 3 Tickets left. 1 Ticket without a Wave is not counted. Not enough data for a forecast: fewer than 5 past Waves with fresh Limits. Used now: 80%, resets in 2 d 5 h`,
      ),
    )
  })

  it('an answer of the old form, without samples, does not parse: the hint ends with the mode', async () => {
    estimateAnswer = { estimate: null, sevenDay: null }
    limitsState = live(0.8)
    const autopilot = await hint()
    await vi.waitFor(() => expect(calls.some((call) => call.channel === 'autopilot.estimate')).toBe(true))
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BASE}. Mode: Fastest (Settings → Autopilot)`))
  })
})

describe('the Harness in main is newer than the Stable copy (worfy-harness ticket 21)', () => {
  const behind = { harness: '0.1.0+abcdef1', main: 'origin/main', commits: 3 }

  it.each<[string, Partial<AutopilotState>]>([
    ['before any run', {}],
    ['while the run goes on', { epic: 'demo', status: 'running', wave: 1 }],
    ['after the run stopped', { epic: 'demo', status: 'stopped', wave: 1, reason: 'no-ready-wave' }],
  ])('shows the chip %s, its title counting the commits and naming pnpm install:stable', async (_name, state) => {
    autopilot = { ...autopilot, ...state, harnessBehind: behind }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    const chip = await screen.findByTestId('autopilot-harness-behind')
    expect(chip.textContent).toBe('Harness in main is newer than the Stable copy')
    expect(chip.className).toBe('w-chip w-chip--open')
    expect(chip.getAttribute('title')).toBe('origin/main has 3 commits in harness/ that this build (0.1.0+abcdef1) has not. Rebuild the Stable copy with pnpm install:stable between runs')
  })

  it('says "1 commit" for one', async () => {
    autopilot = { ...autopilot, harnessBehind: { ...behind, commits: 1, main: 'main' } }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    expect((await screen.findByTestId('autopilot-harness-behind')).getAttribute('title')).toMatch(/^main has 1 commit in harness\/ /)
  })

  it('has no chip with harnessBehind null, and drops it when a later state says null', async () => {
    autopilot = { ...autopilot, harnessBehind: null }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    await screen.findByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(calls.some((call) => call.channel === 'autopilot.state')).toBe(true))
    expect(screen.queryByTestId('autopilot-harness-behind')).toBeNull()
    // The answer of git comes later, by autopilot.changed.
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, harnessBehind: behind, revision: 7 }))
    await screen.findByTestId('autopilot-harness-behind')
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, harnessBehind: null, revision: 8 }))
    await vi.waitFor(() => expect(screen.queryByTestId('autopilot-harness-behind')).toBeNull())
  })
})

describe('a refused start of Autopilot (worfy-polish ticket 50)', () => {
  /** The button with the shell's Start Autopilot window (worfy-autopilot-queue ticket 09), which the button opens. */
  async function renderWithWindow(): Promise<void> {
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    const { StartAutopilotModal } = await import('../../src/renderer/autopilot/StartAutopilotModal')
    render(
      <>
        <AutopilotAction subject={epicSubject()} />
        <StartAutopilotModal />
      </>,
    )
  }
  /** "Start Autopilot" in the window the button opened. */
  const startInWindow = async (): Promise<void> => {
    fireEvent.click(await screen.findByTestId('start-autopilot-start'))
  }

  it("is an error toast with main's reason, as well as the button's tooltip; a second refusal replaces it", async () => {
    const reason = 'The Orchestrator is in a turn: wait for it to end, or Interrupt it, before starting Autopilot'
    startAnswer = { ok: false, error: `autopilot.start failed: ${reason}` }
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await renderWithWindow()
    const button = await screen.findByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    expect(toasts.getState().toasts).toEqual([])
    fireEvent.click(button)
    await startInWindow()
    await vi.waitFor(() => expect(button.getAttribute('data-error')).toBe(reason))
    expect(button.getAttribute('title')).toBe(reason)
    expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', text: reason, projectId: PROJECT, testId: 'autopilot-start-refused' }])
    // Refused again, for another reason: still one toast, now with that reason.
    const other = "Messages wait in the Orchestrator's queue: send or remove them before starting Autopilot"
    startAnswer = { ok: false, error: `autopilot.start failed: ${other}` }
    fireEvent.click(button)
    await startInWindow()
    await vi.waitFor(() => expect(button.getAttribute('data-error')).toBe(other))
    expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', text: other }])
    expect(toasts.getState().toasts).toHaveLength(1)
  })

  it('a refusal for a run on another Machine is a toast too, with the chip and "Start anyway"; a refused "Start anyway" replaces it', async () => {
    const message = 'Autopilot is already running Epic demo of this repository on Studio'
    startAnswer = { ok: true, value: { runningElsewhere: { epic: 'demo', machine: 'Studio', message } } }
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await renderWithWindow()
    const button = await screen.findByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await startInWindow()
    await vi.waitFor(() => expect(screen.getByTestId('autopilot-elsewhere').textContent).toBe('running on Studio'))
    expect(screen.getByRole('button', { name: 'Autopilot' }).getAttribute('data-error')).toBe(message)
    expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', text: message, projectId: PROJECT, testId: 'autopilot-start-refused' }])
    // "Start anyway" goes with override, and its own refusal is the toast now: still one.
    const reason = 'The Orchestrator is in a turn: wait for it to end, or Interrupt it, before starting Autopilot'
    startAnswer = { ok: false, error: `autopilot.start failed: ${reason}` }
    fireEvent.click(screen.getByTestId('action-autopilot-anyway'))
    await vi.waitFor(() => expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', text: reason }]))
    expect(toasts.getState().toasts).toHaveLength(1)
    expect(calls.filter((call) => call.channel === 'autopilot.start').map((call) => call.input)).toEqual([
      { projectId: PROJECT, epic: 'demo', mode: 'fastest' },
      { projectId: PROJECT, epic: 'demo', override: true },
    ])
  })

  it('a start that goes shows no toast', async () => {
    startAnswer = { ok: true, value: { ...autopilot, epic: 'demo', status: 'running', wave: 1, revision: 2 } }
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await renderWithWindow()
    const button = await screen.findByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await startInWindow()
    await screen.findByRole('button', { name: 'Stop autopilot' })
    expect(toasts.getState().toasts).toEqual([])
  })
})

describe('Force stop interrupts the Orchestrator (worfy-week tickets 17, 18)', () => {
  it('is available again with the Tickets a Force stop interrupted, still in work, though nothing else is ready', async () => {
    // 08 and 09 were the interrupted Wave and stay claimed; 10 waits for 09: nothing is ready on its own.
    tickets = [ticket(7, 'done'), ticket(8, 'work', [7]), ticket(9, 'work'), ticket(10, 'open', [9])]
    autopilot = { ...autopilot, epic: 'demo', status: 'stopped', wave: 1, reason: 'user-force-stop', resumable: [8, 9] }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    // The button is drawn again under the status line once the run's state comes: look it up each time.
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Autopilot' }).getAttribute('aria-disabled')).toBe('false'))
    expect(screen.getByTestId('autopilot-status').textContent).toBe('stopped: user force stop')
  })

  it.each([
    ['a run of another Epic since', { epic: 'other', wave: 1, reason: 'no-ready-wave' as const }],
    ['a restart of worfy since', {}],
  ])('is available with them after %s: the state says what is left on this Epic (worfy-polish ticket 535)', async (_what, since) => {
    tickets = [ticket(7, 'done'), ticket(8, 'work', [7]), ticket(9, 'work'), ticket(10, 'open', [9])]
    autopilot = { ...autopilot, status: 'stopped', ...since, resumable: [], left: [{ epic: 'third', tickets: [1] }, { epic: 'demo', tickets: [8, 9] }] }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Autopilot' }).getAttribute('aria-disabled')).toBe('false'))
    expect(screen.queryByTestId('autopilot-status')).toBeNull()
  })

  it('what is left on another Epic makes no Wave of this one', async () => {
    tickets = [ticket(7, 'done'), ticket(8, 'work', [7]), ticket(9, 'work'), ticket(10, 'open', [9])]
    autopilot = { ...autopilot, epic: 'other', status: 'stopped', wave: 1, reason: 'no-ready-wave', resumable: [8], left: [{ epic: 'third', tickets: [8, 9] }] }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    const button = () => screen.getByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(button().getAttribute('title')).toBe('No ready wave'))
    expect(button().getAttribute('aria-disabled')).toBe('true')
  })

  it('without that list, the same Tickets in work leave no ready Wave', async () => {
    tickets = [ticket(7, 'done'), ticket(8, 'work', [7]), ticket(9, 'work'), ticket(10, 'open', [9])]
    autopilot = { ...autopilot, epic: 'demo', status: 'stopped', wave: 1, reason: 'no-progress', resumable: [] }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    // The button is drawn again under the status line once the run's state comes: look it up each time.
    const button = () => screen.getByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(button().getAttribute('title')).toBe('No ready wave'))
    expect(button().getAttribute('aria-disabled')).toBe('true')
  })

  it('Force stop under "⋯": says what it does, and Stop stays "Stopping…", the item inactive, until autopilot.forceStop answers', async () => {
    autopilot = { ...autopilot, epic: 'demo', status: 'running', wave: 1 }
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    forceStopAnswer = new Promise((done) => (answer = done))
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'More Autopilot actions for demo' }))
    const force = screen.getByRole('menuitem', { name: 'Force stop' })
    expect(force.getAttribute('title')).toBe(
      'Stop Autopilot over demo now: interrupts the Orchestrator and its background tasks; worktrees stay. The next Autopilot takes the interrupted Tickets first',
    )
    fireEvent.click(force)
    // Choosing the item closes the menu and asks main once.
    expect(screen.queryByRole('menu')).toBeNull()
    const stopping = await screen.findByRole('button', { name: 'Stopping…' })
    expect(stopping.getAttribute('aria-disabled')).toBe('true')
    expect(stopping.getAttribute('title')).toBe("Stopping Autopilot: the Orchestrator's turn is being interrupted")
    // While it is on its way, the item is inactive and a click on it or on "Stopping…" asks main nothing more.
    fireEvent.click(screen.getByRole('button', { name: 'More Autopilot actions for demo' }))
    expect(screen.getByRole('menuitem', { name: 'Force stop' }).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Force stop' }))
    fireEvent.click(stopping)
    expect(calls.filter((call) => call.channel === 'autopilot.forceStop')).toEqual([{ channel: 'autopilot.forceStop', input: { projectId: PROJECT } }])
    expect(calls.filter((call) => call.channel === 'autopilot.stop')).toEqual([])
    // The run's stopped state may come by autopilot.changed first: the button still waits for the answer.
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, status: 'stopped', reason: 'user-force-stop', revision: 5 }))
    expect(screen.getByRole('button', { name: 'Stopping…' }).getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      answer({ ok: true, value: { ...autopilot, status: 'stopped', reason: 'user-force-stop', revision: 6 } })
      await Promise.resolve()
    })
    await screen.findByRole('button', { name: 'Autopilot' })
    expect(screen.getByTestId('autopilot-status').textContent).toBe('stopped: user force stop')
    // A stopped run has nothing to force: the menu holds Run all accepted (worfy-autopilot-queue ticket 17)
    // and Run history (worfy-flight-recorder ticket 20). Force stop had the focus and went, so the kit's
    // Menu closed with it (focus out); opened again, it shows the two.
    expect(screen.queryByRole('menu')).toBeNull()
    expect(menuItems()).toEqual(['Run all accepted', 'Run history'])
  })

  it('main\'s refusal of Force stop is the title of "⋯", with the error mark', async () => {
    autopilot = { ...autopilot, epic: 'demo', status: 'running', wave: 1 }
    forceStopAnswer = Promise.resolve({ ok: false, error: 'autopilot.forceStop failed: no run' })
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    const more = await screen.findByRole('button', { name: 'More Autopilot actions for demo' })
    expect(more.getAttribute('title')).toBe('More Autopilot actions')
    fireEvent.click(more)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Force stop' }))
    await vi.waitFor(() => expect(more.getAttribute('data-error')).not.toBeNull())
    expect(more.getAttribute('title')).toBe(more.getAttribute('data-error'))
    expect(more.getAttribute('title')).toContain('no run')
  })
})

describe('the graceful Stop and the "⋯" menu (worfy-week ticket 18)', () => {
  async function running(state: Partial<AutopilotState> = {}) {
    autopilot = { ...autopilot, epic: 'demo', status: 'running', wave: 1, ...state }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    return render(<AutopilotAction subject={epicSubject()} />)
  }

  it('Stop says it takes no new Tickets; a click asks main once, and the stopping run shows "Stopping…" and the Tickets in work', async () => {
    await running()
    const stop = await screen.findByRole('button', { name: 'Stop autopilot' })
    expect(stop.getAttribute('title')).toBe('Stop Autopilot over demo: takes no new Tickets; the Tickets in work finish (merge or blocked)')
    fireEvent.click(stop)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'autopilot.stop')).toEqual([{ channel: 'autopilot.stop', input: { projectId: PROJECT } }]))
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, stopping: true, ticketsInWork: 2, revision: 9 }))
    const stopping = await screen.findByRole('button', { name: 'Stopping…' })
    expect(stopping.getAttribute('aria-disabled')).toBe('true')
    expect(stopping.getAttribute('title')).toBe('Autopilot over demo is stopping: no new Tickets; it waits for the Tickets in work. Force stop is under ⋯')
    expect(screen.getByTestId('autopilot-status').textContent).toBe('stopping · 2 tickets in work')
    fireEvent.click(stopping)
    expect(calls.filter((call) => call.channel === 'autopilot.stop')).toHaveLength(1)
    // Force stop is still there while it stops.
    expect(screen.getByTestId('action-autopilot-more')).toBeTruthy()
  })

  it.each<[string, Partial<AutopilotState>]>([
    ['running', { status: 'running' }],
    ['waiting', { status: 'waiting', resumesAt: Date.UTC(2026, 9, 8, 14, 20) }],
    ['stopping', { status: 'running', stopping: true, ticketsInWork: 1 }],
  ])('"⋯" is there while %s, with its name, popup and title', async (_name, state) => {
    await running(state)
    const more = await screen.findByTestId('action-autopilot-more')
    expect(more.getAttribute('aria-label')).toBe('More Autopilot actions for demo')
    expect(more.getAttribute('aria-haspopup')).toBe('menu')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(more.getAttribute('title')).toBe('More Autopilot actions')
    expect(more.textContent).toBe('⋯')
  })

  it('once the run has stopped, "⋯" has no Force stop: Run all accepted (worfy-autopilot-queue ticket 17) and Run history', async () => {
    await running({ status: 'stopped', reason: 'user-stop' })
    await screen.findByTestId('autopilot-status')
    expect(menuItems()).toEqual(['Run all accepted', 'Run history'])
  })

  it('opens the menu with the focus on Force stop; Esc closes it with preventDefault and gives the focus back to "⋯"', async () => {
    await running()
    const more = await screen.findByTestId('action-autopilot-more')
    more.focus()
    fireEvent.click(more)
    const menu = screen.getByRole('menu', { name: 'Autopilot over demo' })
    // Drawn into document.body, out of the Node, where the Canvas's zoom does not reach it.
    expect(more.parentElement?.contains(menu)).toBe(false)
    expect(document.body.contains(menu)).toBe(true)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    const item = screen.getByRole('menuitem', { name: 'Force stop' })
    expect(item.getAttribute('data-testid')).toBe('action-force-stop-autopilot')
    await vi.waitFor(() => expect(document.activeElement).toBe(item))
    // The arrows move to Run history (worfy-flight-recorder ticket 20) and round again, the kit's
    // Menu moving the focus round on the next frame.
    const history = screen.getByRole('menuitem', { name: 'Run history' })
    fireEvent.keyDown(item, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(history)
    fireEvent.keyDown(history, { key: 'ArrowDown' })
    await vi.waitFor(() => expect(document.activeElement).toBe(item))
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => void item.dispatchEvent(esc))
    expect(esc.defaultPrevented).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(more))
    expect(more.getAttribute('aria-expanded')).toBe('false')
  })

  it('a click outside, the wheel outside and the window losing focus close the menu', async () => {
    await running()
    const more = await screen.findByTestId('action-autopilot-more')
    fireEvent.click(more)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(more)
    fireEvent.wheel(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(more)
    // The wheel over the menu itself keeps it.
    fireEvent.wheel(screen.getByRole('menu'))
    expect(screen.getByRole('menu')).toBeTruthy()
    act(() => void window.dispatchEvent(new Event('blur')))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Force stop while stopping asks main to force, and focus goes back to "⋯"', async () => {
    await running({ stopping: true, ticketsInWork: 1 })
    const more = await screen.findByTestId('action-autopilot-more')
    fireEvent.click(more)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Force stop' }))
    await vi.waitFor(() => expect(document.activeElement).toBe(more))
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'autopilot.forceStop')).toHaveLength(1))
    await screen.findByRole('button', { name: 'Autopilot' })
    expect(screen.getByTestId('autopilot-status').textContent).toBe('stopped: user force stop')
  })

  it('on another Epic\'s frame, Autopilot is inactive and says the run is stopping', async () => {
    autopilot = { ...autopilot, epic: 'other', status: 'running', wave: 1, stopping: true, ticketsInWork: 1 }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    const button = () => screen.getByRole('button', { name: 'Autopilot' })
    await vi.waitFor(() => expect(button().getAttribute('title')).toBe('Autopilot is stopping Epic other'))
    expect(button().getAttribute('aria-disabled')).toBe('true')
    // Force stop is the other Epic's frame's: here "⋯" has Run history only.
    expect(menuItems()).toEqual(['Run history'])
  })

  it('autopilotStatusLine says stopping, with the Tickets in work, and the Force stop reason', () => {
    expect(autopilotStatusLine({ status: 'running', wave: 1, reason: null, stopping: true, ticketsInWork: 2 })).toBe('stopping · 2 tickets in work')
    expect(autopilotStatusLine({ status: 'running', wave: 1, reason: null, stopping: true, ticketsInWork: 1 })).toBe('stopping · 1 ticket in work')
    expect(autopilotStatusLine({ status: 'running', wave: 1, reason: null, stopping: true, ticketsInWork: 0 })).toBe('stopping')
    expect(autopilotStatusLine({ status: 'stopped', wave: 1, reason: 'user-force-stop' })).toBe('stopped: user force stop')
    // While waiting for the Limits the line keeps saying so.
    expect(autopilotStatusLine({ status: 'waiting', wave: 1, reason: null, resumesAt: null, stopping: true, ticketsInWork: 1 })).toBe('waiting for limits')
  })

  it('autopilotStatusLine says what a wait is for: the Limits, today\'s share of the budget, or a full 5-hour window (worfy-throughput ticket 41)', () => {
    const at = Date.UTC(2026, 9, 29, 0, 0)
    const utc = { timeZone: 'UTC' }
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at, waitingFor: 'limits' }, utc)).toBe('waiting for limits · resumes 00:00')
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at, waitingFor: 'daily-share' }, utc)).toBe("today's share used · resumes 00:00")
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at + 2 * 3_600_000 + 12 * 60_000, waitingFor: 'five-hour' }, utc)).toBe('5-hour limits full · resumes 02:12')
    // A passing 429 of the API is no wait for the Limits (worfy-polish ticket 419).
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at + 30 * 60_000, waitingFor: 'limits', rateLimited: true }, utc)).toBe('API error (rate limited) · next try 00:30')
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: null, waitingFor: 'limits', rateLimited: true }, utc)).toBe('API error (rate limited)')
    // A state of an older build, without the field, is a wait for the Limits.
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at }, utc)).toBe('waiting for limits · resumes 00:00')
  })

  it('autopilotStatusLine says a retry after an API error: which of how many, and when (worfy-retry ticket 04)', () => {
    const at = Date.UTC(2026, 10, 6, 14, 20)
    const utc = { timeZone: 'UTC' }
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at, waitingFor: 'retry', retry: { attempt: 2, of: 5 } }, utc)).toBe('API error · retry 2/5 · 14:20')
    expect(autopilotStatusLine({ status: 'waiting', wave: 1, reason: null, resumesAt: at + 9 * 3_600_000, waitingFor: 'retry', retry: { attempt: 5, of: 5 } }, utc)).toBe('API error · retry 5/5 · 23:20')
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: null, waitingFor: 'retry', retry: { attempt: 1, of: 5 } }, utc)).toBe('API error · retry 1/5')
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at, waitingFor: 'retry' }, utc)).toBe('API error · 14:20')
    // A Stop clicked during the wait does not hide what the run waits for.
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at, waitingFor: 'retry', retry: { attempt: 2, of: 5 }, stopping: true, ticketsInWork: 1 }, utc)).toBe('API error · retry 2/5 · 14:20')
  })

  it('autopilotStatusLine says why the Start window holds the next Wave back: outside it, or the Wave too long for it (worfy-resource-planner ticket 05)', () => {
    const at = Date.UTC(2026, 10, 1, 23, 0)
    const utc = { timeZone: 'UTC' }
    expect(autopilotStatusLine({ status: 'waiting', wave: 0, reason: null, resumesAt: at, waitingFor: 'start-window', windowReason: 'outside' }, utc)).toBe('outside start window · resumes 23:00')
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: at, waitingFor: 'start-window', windowReason: 'wave-too-long' }, utc)).toBe('wave too long for window · resumes 23:00')
    expect(autopilotStatusLine({ status: 'waiting', wave: 2, reason: null, resumesAt: null, waitingFor: 'start-window', windowReason: 'outside' }, utc)).toBe('outside start window')
    // A Wave that went without the check of its duration reads as any running Wave; its tooltip says the rest.
    expect(autopilotStatusLine({ status: 'running', wave: 2, reason: null }, utc)).toBe('Wave 2 · running')
  })
})

describe('the entries into Run history on the Epic frame (worfy-flight-recorder ticket 20)', () => {
  const RUN = '2026-10-17T22-29-32-707Z-58e783'
  const ENDED = { at: 1_760_000_000_000, duration: 60_000, done: 1, blocked: 1 }
  let opened: unknown[][]

  // The screen itself is ticket 18's (flight-recorder/open.ts): here only what the entries ask it.
  beforeEach(() => {
    opened = []
    vi.doMock('../../src/renderer/flight-recorder/open', () => ({
      openRunHistory: (...args: unknown[]) => {
        opened.push(args)
        return Promise.resolve()
      },
    }))
  })

  afterEach(() => {
    vi.doUnmock('../../src/renderer/flight-recorder/open')
  })

  async function shown(state: Partial<AutopilotState>) {
    autopilot = { ...autopilot, ...state }
    const { default: AutopilotAction, HISTORY_TITLE } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    return HISTORY_TITLE
  }

  it('"History" right of the status line of this Epic\'s stopped run opens the Run history at that run', async () => {
    const title = await shown({ epic: 'demo', status: 'stopped', wave: 1, reason: 'blocked-tickets', run: RUN, ended: ENDED })
    const history = await screen.findByTestId('autopilot-history')
    expect(history.textContent).toBe('History')
    expect(history.getAttribute('title')).toBe(title)
    expect(screen.getByTestId('autopilot-status').textContent).toBe('stopped: blocked tickets')
    fireEvent.click(history)
    expect(opened).toEqual([[PROJECT, RUN]])
  })

  it('goes with the start of the next run, whose state names its own Journal', async () => {
    await shown({ epic: 'demo', status: 'stopped', wave: 1, reason: 'user-stop', run: RUN, ended: ENDED })
    await screen.findByTestId('autopilot-history')
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, status: 'running', reason: null, run: '2026-10-18T06-00-00-000Z-a1b2c3', ended: undefined, revision: 5 }))
    await screen.findByRole('button', { name: 'Stop autopilot' })
    expect(screen.getByTestId('autopilot-status').textContent).toBe('Wave 1 · running')
    expect(screen.queryByTestId('autopilot-history')).toBeNull()
  })

  it('no "History" for a stop with no Journal, or on another Epic\'s frame', async () => {
    await shown({ epic: 'demo', status: 'stopped', wave: 0, reason: 'session-error', message: 'The Orchestrator has no Session' })
    await screen.findByTestId('autopilot-status')
    expect(screen.queryByTestId('autopilot-history')).toBeNull()
    cleanup()
    vi.resetModules()
    await shown({ epic: 'other', status: 'stopped', wave: 1, reason: 'user-stop', run: RUN, ended: ENDED })
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Autopilot' }).getAttribute('aria-disabled')).toBe('false'))
    expect(screen.queryByTestId('autopilot-status')).toBeNull()
    expect(screen.queryByTestId('autopilot-history')).toBeNull()
  })

  it('an Epic with every Ticket done draws no button, but keeps "⋯" with Run history when it has past Runs', async () => {
    tickets = tickets.map((each) => ({ ...each, state: 'done' as const }))
    const inner = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    let runs: unknown[] = [{ run: RUN, epic: 'demo' }]
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...inner,
      invoke: (channel, input) => (channel === 'runs.list' ? (calls.push({ channel, input }), Promise.resolve({ ok: true, value: { runs } })) : inner.invoke(channel, input)),
    }
    await shown({ epic: 'other', status: 'stopped', wave: 1, reason: 'user-stop', run: RUN, ended: ENDED })
    const more = await screen.findByTestId('action-autopilot-more')
    expect(screen.queryByRole('button', { name: 'Autopilot' })).toBeNull()
    expect(calls.filter((call) => call.channel === 'runs.list').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: 'demo' }])
    fireEvent.click(more)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Run history' }))
    expect(opened).toEqual([[PROJECT, undefined, 'demo']])
    // Without past Runs of the Epic, nothing is drawn.
    cleanup()
    vi.resetModules()
    runs = []
    await shown({ epic: 'other', status: 'stopped', wave: 1, reason: 'user-stop', run: RUN, ended: ENDED })
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'runs.list')).toHaveLength(2))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId('action-autopilot-more')).toBeNull()
  })

  it('a done Epic with no past Runs but with its story.md keeps "⋯" with "Code story" alone (worfy-code-stories/10)', async () => {
    tickets = tickets.map((each) => ({ ...each, state: 'done' as const }))
    const inner = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...inner,
      invoke: (channel, input) => {
        if (channel === 'runs.list') return (calls.push({ channel, input }), Promise.resolve({ ok: true, value: { runs: [] } })) as never
        if (channel === 'stories.read') return (calls.push({ channel, input }), Promise.resolve({ ok: true, value: { ok: false, reason: 'demo/story.md: no section' } })) as never
        return inner.invoke(channel, input)
      },
    }
    autopilot = { ...autopilot, epic: 'other', status: 'stopped', wave: 1, reason: 'user-stop', run: RUN, ended: ENDED }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    const epic: Epic = { ...EPIC, stories: [{ kind: 'epic', path: 'demo/story.md', ticket: null, version: 'v1' }] }
    render(<AutopilotAction subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic, tickets }} />)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'runs.list')).toHaveLength(1))
    const more = await screen.findByTestId('action-autopilot-more')
    expect(screen.queryByRole('button', { name: 'Autopilot' })).toBeNull()
    fireEvent.click(more)
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Code story'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Code story' }))
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'stories.read').map((call) => call.input)).toEqual([{ projectId: PROJECT, path: 'demo/story.md' }]))
  })

  it('"Run history" in "⋯" opens the Run history kept to this Epic, before any run and while one goes on', async () => {
    await shown({})
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Autopilot' }).getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(screen.getByTestId('action-autopilot-more'))
    const item = screen.getByRole('menuitem', { name: 'Run history' })
    expect(item.getAttribute('data-testid')).toBe('action-run-history')
    expect(item.getAttribute('title')).toBe('Show the Autopilot Runs of demo: where the time of each went')
    expect(item.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(item)
    expect(opened).toEqual([[PROJECT, undefined, 'demo']])
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, epic: 'demo', status: 'running', wave: 1, run: RUN, revision: 5 }))
    await screen.findByRole('button', { name: 'Stop autopilot' })
    expect(menuItems()).toEqual(['Force stop', 'Run history'])
  })

  it('"Keep in queue" takes back a removal that waits for the end of the Wave, and "Remove from queue" is there again (worfy-polish ticket 570)', async () => {
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const said = () => toasts.getState().toasts.map((toast) => toast.text)
    const queue = [
      { epic: 'other', status: 'running' as const },
      { epic: 'demo', status: 'next' as const },
      { epic: 'third', status: 'next' as const },
    ]
    // Main during a Wave: the queue stays as it is until the Wave ends.
    const inner = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...inner,
      invoke: (channel, input) => (channel === 'autopilot.queue' ? (calls.push({ channel, input }), Promise.resolve({ ok: true, value: autopilot }) as never) : inner.invoke(channel, input)),
    }
    await shown({ epic: 'other', status: 'running', wave: 1, run: RUN, queue })
    const choose = async (name: string) => {
      fireEvent.click(await screen.findByTestId('action-autopilot-more'))
      fireEvent.click(await screen.findByRole('menuitem', { name }))
    }
    await choose('Remove from queue')
    await vi.waitFor(() => expect(said()).toEqual(['Removed demo from the queue \u00b7 applies after this Wave']))
    expect(menuItems()).toEqual(['Keep in queue', 'Run history'])
    await choose('Keep in queue')
    await vi.waitFor(() => expect(said()).toEqual(['demo stays in the queue']))
    expect(calls.filter((call) => call.channel === 'autopilot.queue').map((call) => call.input)).toEqual([
      { projectId: PROJECT, remove: 'demo' },
      { projectId: PROJECT, add: 'demo' },
    ])
    expect(menuItems()).toEqual(['Remove from queue', 'Run history'])
  })

  it.each(['main refuses the click', 'the Epic starts'])('a removal taken back in another window: the mark leaves this one once %s (worfy-polish ticket 570)', async (how) => {
    const queue = [
      { epic: 'other', status: 'running' as const },
      { epic: 'demo', status: 'next' as const },
    ]
    const inner = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...inner,
      invoke: (channel, input) => {
        if (channel !== 'autopilot.queue') return inner.invoke(channel, input)
        calls.push({ channel, input })
        // The other window took the removal back: main has no edit that waits.
        const refused = (input as { add?: string }).add !== undefined
        return Promise.resolve(refused ? { ok: false, error: 'autopilot.queue failed: Epic demo is in the queue already' } : { ok: true, value: autopilot }) as never
      },
    }
    await shown({ epic: 'other', status: 'running', wave: 1, run: RUN, queue })
    fireEvent.click(await screen.findByTestId('action-autopilot-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove from queue' }))
    expect((await screen.findByTestId('autopilot-queue-chip')).textContent).toBe('Leaves after this Wave')
    if (how === 'main refuses the click') {
      fireEvent.click(screen.getByTestId('action-autopilot-more'))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Keep in queue' }))
      await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'autopilot.queue')).toHaveLength(2), { timeout: ms(10_000) })
      await vi.waitFor(() => expect(screen.getByTestId('autopilot-queue-chip').textContent).toBe('In queue 2/2'), { timeout: ms(10_000) })
      expect(menuItems()).toEqual(['Remove from queue', 'Run history'])
      return
    }
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, epic: 'demo', queue: [{ epic: 'other', status: 'done' }, { epic: 'demo', status: 'running' }], revision: 5 }))
    await screen.findByRole('button', { name: 'Stop autopilot' })
    act(() => listeners.get('autopilot.changed')?.({ ...autopilot, epic: 'other', queue, revision: 6 }))
    await vi.waitFor(() => expect(screen.getByTestId('autopilot-queue-chip').textContent).toBe('In queue 2/2'))
  })
})

describe('Autopilot status line hint (ticket 32, ADR-0034)', () => {
  const DISPLAY = 'The display stays on until the run ends'

  async function statusLine(state: Partial<AutopilotState>): Promise<HTMLElement> {
    autopilot = { ...autopilot, epic: 'demo', ...state }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    return screen.findByTestId('autopilot-status')
  }

  it.each<[string, Partial<AutopilotState>, string]>([
    ['running', { status: 'running', wave: 3 }, 'Wave 3 · running'],
    ['running with background tasks', { status: 'running', wave: 1, backgroundTasks: 2 }, 'Wave 1 · 2 background tasks'],
    // A Wave that continues a stuck Ticket (worfy-stuck-agents ticket 05).
    ['continuing a stuck Ticket', { status: 'running', wave: 4, continuing: { tickets: [5], attempt: 1, of: 2 } }, 'Wave 4 · continuing 05 (1 of 2)'],
    ['waiting with no reset time', { status: 'waiting', wave: 2 }, 'waiting for limits'],
  ])('%s: the line is unchanged, its hint adds that the display stays on', async (_name, state, text) => {
    const status = await statusLine(state)
    expect(status.textContent).toBe(text)
    expect(status.getAttribute('title')).toBe(`${text}. ${DISPLAY}`)
  })

  it('waiting for a reset time: the line is the shared status line, its hint adds the display', async () => {
    const state = { status: 'waiting' as const, wave: 2, reason: null, resumesAt: Date.UTC(2026, 9, 7, 14, 20) }
    const status = await statusLine(state)
    const text = autopilotStatusLine(state)
    expect(text).toMatch(/^waiting for limits · resumes \d\d:\d\d$/)
    expect(status.textContent).toBe(text)
    expect(status.getAttribute('title')).toBe(`${text}. ${DISPLAY}`)
  })

  it("a run's message stays its hint, as before", async () => {
    const status = await statusLine({ status: 'waiting', wave: 2, message: 'The Limits did not say when they reset' })
    expect(status.textContent).toBe('waiting for limits')
    expect(status.getAttribute('title')).toBe('The Limits did not say when they reset')
  })

  it('a stopped run does not claim the display stays on', async () => {
    const status = await statusLine({ status: 'stopped', reason: 'no-ready-wave' })
    expect(status.textContent).toBe('stopped: no ready wave')
    expect(status.getAttribute('title')).toBe('stopped: no ready wave')
  })
})

describe('Open PR', () => {
  it('opens the PR of the Ticket on GitHub in the browser', async () => {
    snapshot = { ...snapshot, pulls: [{ number: 31, url: 'https://github.com/o/r/pull/31', state: 'OPEN', branch: 'demo/08', ci: null, verdict: null }] }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(8)} />)
    const button = await screen.findByRole('button', { name: 'Open PR' })
    fireEvent.click(button)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'shell.openExternal')).toEqual([{ channel: 'shell.openExternal', input: { url: 'https://github.com/o/r/pull/31' } }]))
  })

  it.each([
    'https://evil.example/o/r/pull/31',
    'http://github.com/o/r/pull/31',
    'https://github.com:8443/o/r/pull/31',
    `https://${'u'}@github.com/o/r/pull/31`,
    `https://u:${'p'}@github.com/o/r/pull/31`,
    'https://github.com.evil.example/o/r/pull/31',
    'not a url',
  ])('refuses an address that is not https://github.com/: %s', async (url) => {
    snapshot = { ...snapshot, pulls: [{ number: 31, url, state: 'OPEN', branch: 'demo/08', ci: null, verdict: null }] }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(8)} />)
    const button = await screen.findByRole('button', { name: 'Open PR' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('title')).toBe(`Not a GitHub address: ${url}`)
    fireEvent.click(button)
    expect(calls.some((call) => call.channel === 'shell.openExternal')).toBe(false)
  })

  it('is not shown on a Ticket without a PR', async () => {
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    const { container } = render(<OpenPr subject={ticketSubject(9)} />)
    await vi.waitFor(() => expect(calls.some((call) => call.channel === 'checks.get')).toBe(true))
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })
})

describe('Changes (worfy-changes-view ticket 03)', () => {
  const changesButton = async (num: number) => {
    const { default: Changes } = await import('../../src/renderer/canvas/actions/Changes')
    return render(<Changes subject={ticketSubject(num)} />)
  }

  it('is on a Ticket with a worktree branch, a Branch: line or work on it', async () => {
    tickets = tickets.map((each) => (each.num === 9 ? { ...each, branch: 'feature/cart' } : each.num === 10 ? { ...each, fromBranch: 'demo/10' } : each))
    for (const num of [9, 10, 11]) {
      const { unmount } = await changesButton(num)
      const button = await screen.findByRole('button', { name: 'Changes' })
      expect(button.getAttribute('aria-disabled')).toBe('false')
      expect(button.getAttribute('title')).toBe(`Open the changes of demo/${String(num).padStart(2, '0')}: its diff against the base`)
      unmount()
    }
  })

  it('is not on a Ticket with neither a branch nor work on it, one whose worktree the checks snapshot names included', async () => {
    // The layout gives the second line of actions by the Ticket alone (showsChanges of ticket-card.ts): a done Ticket whose
    // worktree is still there has no room on its card for the button.
    snapshot = { ...snapshot, worktrees: [{ path: `${ROOT}/.claude/worktrees/07`, branch: 'demo/07', gate: { outcome: 'none', source: 'none', at: null } }] }
    for (const num of [7, 8]) {
      const { container, unmount } = await changesButton(num)
      await new Promise((done) => setTimeout(done, 20))
      expect(container.querySelectorAll('button')).toHaveLength(0)
      unmount()
    }
  })

  it('opens the Changes view of the Ticket over the window and sends no operation of the Layout (worfy-changes-view ticket 08)', async () => {
    const { LayoutOpsContext } = await import('../../src/renderer/canvas/useLayout')
    const { useChangesView } = await import('../../src/renderer/changes/open')
    const { setView, useNavigation } = await import('../../src/renderer/session/navigation')
    const { default: Changes } = await import('../../src/renderer/canvas/actions/Changes')
    setView('canvas')
    const applied: unknown[] = []
    const ops = {
      apply: (op: unknown) => {
        applied.push(op)
        return Promise.resolve()
      },
    }
    render(
      <LayoutOpsContext.Provider value={ops}>
        <Changes subject={ticketSubject(11)} />
      </LayoutOpsContext.Provider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Changes' }))
    await vi.waitFor(() => expect(useNavigation.getState().view).toBe('changes'))
    expect(useChangesView.getState()).toMatchObject({ projectId: PROJECT, subject: { epic: 'demo', num: 11 }, back: 'canvas' })
    expect(applied).toEqual([])
    expect(calls.filter((call) => call.channel === 'layout.apply')).toEqual([])
  })
})

describe('Open PR on a Ticket over several repositories (worfy-multi-repo-ticket 06, ADR-0104)', () => {
  const API = `${ROOT}/api`
  const WEB = `${ROOT}/web`
  const pullOn = (number: number, url = `https://github.com/o/r/pull/${number}`): ChecksSnapshot['pulls'][number] => ({ number, url, state: 'OPEN', branch: 'fix/both', ci: null, verdict: null })
  const snap = (root: string, pulls: ChecksSnapshot['pulls']): ChecksSnapshot => ({ root, worktrees: [], pulls, gh: { available: true, error: null, intervalMs: 60_000 } })

  beforeEach(() => {
    reposAnswer = {
      mode: 'silent',
      repos: [
        { name: 'api', path: API },
        { name: 'web', path: WEB },
      ],
    }
    tickets = [...tickets, { ...ticket(12, 'work'), branch: 'fix/both', repo: 'web', repos: ['api', 'web'] }, { ...ticket(13, 'work'), branch: 'fix/both', repo: 'api' }]
  })

  it('offers the PR of each repository, in the order of its Repo: lines, and opens the one chosen', async () => {
    snapshotsByRoot = { [API]: snap(API, [pullOn(41)]), [WEB]: snap(WEB, [pullOn(118)]) }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(12)} />)
    await vi.waitFor(() => expect(screen.getByTestId('action-open-pr').textContent).toBe('Open PR'))
    const button = screen.getByTestId('action-open-pr')
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    fireEvent.click(button)
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['api PR #41', 'web PR #118'])
    fireEvent.click(items[1]!)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'shell.openExternal')).toEqual([{ channel: 'shell.openExternal', input: { url: 'https://github.com/o/r/pull/118' } }]))
  })

  it('the PR of somebody else\'s fork that a PR: line names by the name of the layout is offered', async () => {
    tickets = [...tickets, { ...ticket(14, 'work'), branch: 'fix/other', repo: 'api', prs: [{ repo: 'api', number: 50 }] }]
    snapshotsByRoot = { [API]: snap(API, [{ ...pullOn(50), foreignFork: true }]), [WEB]: snap(WEB, []) }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(14)} />)
    const button = await screen.findByRole('button', { name: 'Open PR' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('https://github.com/o/r/pull/50'))
  })

  it('a PR: line with the name of another repository offers no PR of this one, though GitHub calls this one so (worfy-polish ticket 599)', async () => {
    reposAnswer = { mode: 'silent', repos: [{ name: 'api', path: API }, { name: 'r', path: WEB }] }
    tickets = [...tickets, { ...ticket(14, 'work'), branch: 'fix/other', repo: 'api', prs: [{ repo: 'r', number: 50 }] }]
    snapshotsByRoot = { [API]: snap(API, [{ ...pullOn(50), foreignFork: true }, { ...pullOn(41), branch: 'fix/other' }]), [WEB]: snap(WEB, []) }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(14)} />)
    const button = await screen.findByRole('button', { name: 'Open PR' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('https://github.com/o/r/pull/41'))
  })

  it('an item whose address is not GitHub\'s is inactive and says why', async () => {
    snapshotsByRoot = { [API]: snap(API, [pullOn(41, 'https://evil.example/o/r/pull/41')]), [WEB]: snap(WEB, [pullOn(118)]) }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(12)} />)
    await vi.waitFor(() => expect(screen.getByTestId('action-open-pr').getAttribute('aria-haspopup')).toBe('menu'))
    fireEvent.click(screen.getByTestId('action-open-pr'))
    const [api, web] = screen.getAllByRole('menuitem')
    expect(api!.getAttribute('aria-disabled')).toBe('true')
    expect(api!.getAttribute('title')).toBe('Not a GitHub address: https://evil.example/o/r/pull/41')
    expect(web!.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(api!)
    expect(calls.some((call) => call.channel === 'shell.openExternal')).toBe(false)
  })

  it('with a PR in only one of its repositories, the one button opens it', async () => {
    snapshotsByRoot = { [API]: snap(API, []), [WEB]: snap(WEB, [pullOn(118)]) }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(12)} />)
    const button = await screen.findByRole('button', { name: 'Open PR' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('https://github.com/o/r/pull/118'))
    expect(button.getAttribute('aria-haspopup')).toBeNull()
  })

  it('a Ticket of one repository keeps its one button, with the PR of its own repository', async () => {
    snapshotsByRoot = { [API]: snap(API, [pullOn(41)]), [WEB]: snap(WEB, [pullOn(118)]) }
    const { default: OpenPr } = await import('../../src/renderer/canvas/actions/OpenPr')
    render(<OpenPr subject={ticketSubject(13)} />)
    const button = await screen.findByRole('button', { name: 'Open PR' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('https://github.com/o/r/pull/41'))
    expect(button.getAttribute('aria-haspopup')).toBeNull()
    expect(new Set(calls.filter((call) => call.channel === 'checks.get').map((call) => (call.input as { root: string }).root))).toEqual(new Set([API]))
  })
})

describe('on the screen of a Linked machine that shares its Projects read-only (worfy-link ticket 25)', () => {
  const MINI = '22222222-2222-4222-8222-222222222222'
  const HINT = 'Mini gives this Machine read-only access'
  let readOnly: boolean

  // The window shows Mini: its `project` channels go through this Machine's main as `linked.invoke`
  // (src/renderer/ipc.ts) and answer as above; main says Mini's level in `linked.state`.
  beforeEach(() => {
    readOnly = true
    window.history.replaceState(null, '', `/?machine=${MINI}`)
    const inner = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      ...inner,
      invoke: (channel, input) => {
        if (channel === 'linked.invoke') {
          const call = input as { channel: string; input: unknown }
          return inner.invoke(call.channel, call.input).then((value) => ({ ok: true, value }))
        }
        if (channel === 'linked.state') return Promise.resolve({ ok: true, value: { revision: 1, machines: [{ id: MINI, online: true, sharing: 'yes', readOnly, epoch: 1 }] } })
        if (channel === 'link.state') return Promise.resolve({ ok: true, value: { revision: 1, machine: null, linked: [{ id: MINI, name: 'Mini', state: 'online', certificateChanged: false, access: 'all' }] } })
        return inner.invoke(channel, input)
      },
    }
  })

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('Ship ticket, Run wave and Autopilot are inactive and say why; a click sends nothing', async () => {
    const { default: TicketActions } = await import('../../src/renderer/canvas/actions/TicketActions')
    const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(
      <>
        <TicketActions subject={ticketSubject(8)} />
        <EpicActions subject={epicSubject()} />
        <AutopilotAction subject={epicSubject()} />
      </>,
    )
    for (const name of ['Ship ticket', 'Run wave', 'Autopilot']) {
      const button = await screen.findByRole('button', { name })
      await vi.waitFor(() => expect(button.getAttribute('title')).toBe(HINT))
      expect(button.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(button)
    }
    expect(calls.filter((call) => ['actions.shipTicket', 'actions.runWave', 'autopilot.start'].includes(call.channel))).toEqual([])
  })

  it('a running Autopilot shows, and Stop and Force stop are inactive', async () => {
    autopilot = { ...autopilot, epic: 'demo', status: 'running', wave: 1 }
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={epicSubject()} />)
    const stop = await screen.findByRole('button', { name: 'Stop autopilot' })
    await vi.waitFor(() => expect(stop.getAttribute('title')).toBe(HINT))
    expect(stop.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(stop)
    fireEvent.click(screen.getByTestId('action-autopilot-more'))
    const force = await screen.findByRole('menuitem', { name: 'Force stop' })
    expect(force.getAttribute('aria-disabled')).toBe('true')
    expect(force.getAttribute('title')).toBe(HINT)
    // Reading the Runs changes nothing: Run history stays active (worfy-flight-recorder ticket 20).
    expect(screen.getByRole('menuitem', { name: 'Run history' }).getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(force)
    expect(calls.filter((call) => call.channel === 'autopilot.stop' || call.channel === 'autopilot.forceStop')).toEqual([])
  })

  it('Changes is active: the view only reads git (worfy-changes-view ticket 08)', async () => {
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { default: Changes } = await import('../../src/renderer/canvas/actions/Changes')
    const { default: TicketActions } = await import('../../src/renderer/canvas/actions/TicketActions')
    render(
      <>
        <TicketActions subject={ticketSubject(8)} />
        <Changes subject={ticketSubject(11)} />
      </>,
    )
    // The screen is read-only once Ship ticket says so; Changes stays active then.
    const ship = await screen.findByRole('button', { name: 'Ship ticket' })
    await vi.waitFor(() => expect(ship.getAttribute('title')).toBe(HINT))
    const button = screen.getByRole('button', { name: 'Changes' })
    expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(button.getAttribute('title')).toBe('Open the changes of demo/11: its diff against the base')
    fireEvent.click(button)
    await vi.waitFor(() => expect(useNavigation.getState().view).toBe('changes'))
  })

  it('with Full access the same buttons are active and Ship ticket goes to the Machine', async () => {
    readOnly = false
    const button = await shipButton(8)
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    expect(button.getAttribute('title')).toBe('/ship-ticket demo 08')
    fireEvent.click(button)
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'actions.shipTicket')).toHaveLength(1))
  })
})

// ── worfy-pr-follow ticket 05: "Resolve conflicts", "Fix checks" and "Address comments" on a Ticket ──────────────────

describe('the pull request actions on a Ticket (worfy-pr-follow ticket 05)', () => {
  const SHA = '3f2a9c1d4e5b6a7980123456789abcdef0123456'
  const OTHER = 'abcdef0123456789abcdef0123456789abcdef01'

  /** A PR of Ticket 11 by its branch, demo/11, the user's own. */
  const pull = (over: Partial<PrInboxRow> = {}): PrInboxRow => ({
    repo: 'example-org/demo',
    number: 31,
    title: 'Export the report',
    url: 'https://github.com/example-org/demo/pull/31',
    isDraft: false,
    isCrossRepository: false,
    author: 'dev-me',
    headRefName: 'demo/11',
    headRefOid: SHA,
    createdAt: '2026-11-17T10:00:00Z',
    updatedAt: '2026-11-18T10:00:00Z',
    ci: 'passing',
    reviewDecision: null,
    mergeStateStatus: 'CLEAN',
    additions: null,
    deletions: null,
    viaTeam: false,
    unresolvedThreads: 0,
    newSinceSeen: 0,
    lastActivityAt: '2026-11-18T10:00:00Z',
    threads: [],
    comments: [],
    ...over,
  })
  const inbox = (rows: PrInboxRow[], enabled = true): PrInboxSnapshot => ({
    projectId: PROJECT,
    enabled,
    viewer: 'dev-me',
    groups: [{ group: 'needs-fix', rows }],
    readAt: '2026-11-18T10:00:00Z',
    nextSearchAt: null,
    error: null,
    notice: null,
  })

  beforeEach(() => {
    templates = { ...templates, fixChecks: PLUGIN_HARNESS_TEMPLATES.fixChecks, resolveConflicts: PLUGIN_HARNESS_TEMPLATES.resolveConflicts, addressComments: PLUGIN_HARNESS_TEMPLATES.addressComments }
  })

  async function mount(num = 11): Promise<void> {
    const { default: PrFollow } = await import('../../src/renderer/canvas/actions/PrFollow')
    render(<PrFollow subject={ticketSubject(num)} />)
    // The PR inbox and the workflow model have answered: whatever the slot draws, it draws now.
    await vi.waitFor(() => expect(calls.map((call) => call.channel)).toEqual(expect.arrayContaining(['prInbox.get', 'workflow.open'])))
    await act(async () => undefined)
  }

  /** Opens «▾», reads its items as [label, title, inactive], and closes it again. */
  function moreItems(): [string, string | null, boolean][] {
    fireEvent.click(screen.getByTestId('action-pr-follow-more'))
    const items = screen.getAllByRole('menuitem').map((item): [string, string | null, boolean] => [item.textContent ?? '', item.getAttribute('title'), item.getAttribute('aria-disabled') === 'true'])
    fireEvent.click(screen.getByTestId('action-pr-follow-more'))
    return items
  }

  it('a PR in conflict with red CI: Resolve conflicts on the button, Fix checks in «▾»; each click asks main for its action', async () => {
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY', ci: 'failing' })])
    await mount()
    const button = await screen.findByRole('button', { name: 'Resolve conflicts' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    expect(button.getAttribute('title')).toBe(`/worfy:pr-fix conflicts example-org/demo#31 ${SHA}`)
    expect(moreItems()).toEqual([['Fix checks', `/worfy:pr-fix checks example-org/demo#31 ${SHA}`, false]])

    fireEvent.click(button)
    await vi.waitFor(() =>
      expect(calls.filter((call) => call.channel === 'actions.prFollow')).toEqual([{ channel: 'actions.prFollow', input: { projectId: PROJECT, repo: 'example-org/demo', pr: 31, action: 'resolveConflicts' } }]),
    )
    fireEvent.click(screen.getByTestId('action-pr-follow-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Fix checks' }))
    await vi.waitFor(() => expect(calls.filter((call) => call.channel === 'actions.prFollow').map((call) => (call.input as { action: string }).action)).toEqual(['resolveConflicts', 'fixChecks']))
  })

  it('a PR with nothing to fix has no button, nor a Ticket whose PR the inbox does not hold', async () => {
    prInbox = inbox([pull(), pull({ number: 32, headRefName: 'demo/09', ci: 'failing' })])
    await mount(11)
    expect(screen.queryByTestId('action-pr-follow')).toBeNull()
    cleanup()
    await mount(8)
    expect(screen.queryByTestId('action-pr-follow')).toBeNull()
  })

  it('a Project with the PR inbox off ("prInbox": false) has no button, whatever its PRs need', async () => {
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY', ci: 'failing' })], false)
    await mount()
    expect(screen.queryByTestId('action-pr-follow')).toBeNull()
    expect(screen.queryByTestId('action-pr-follow-more')).toBeNull()
  })

  it('one reason: the button alone, no «▾»', async () => {
    prInbox = inbox([pull({ reviewDecision: 'CHANGES_REQUESTED' })])
    await mount()
    const button = await screen.findByRole('button', { name: 'Address comments' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe(`/worfy:pr-fix comments example-org/demo#31 ${SHA}`))
    expect(screen.queryByTestId('action-pr-follow-more')).toBeNull()
  })

  it('inactive with the reason of usePrFollowState: someone else\'s PR, an empty template', async () => {
    templates = { ...templates, fixChecks: '' }
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY', ci: 'failing', author: 'dev-peer' })])
    await mount()
    const button = await screen.findByRole('button', { name: 'Resolve conflicts' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe('example-org/demo#31 is not your pull request'))
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(calls.some((call) => call.channel === 'actions.prFollow')).toBe(false)
    cleanup()
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY', ci: 'failing' })])
    await mount()
    await vi.waitFor(() => expect(moreItems()).toEqual([['Fix checks', 'Set the Fix checks template in Project settings', true]]))
  })

  it('main\'s refusal shows in the tooltip: on the button, and on «▾» for an item', async () => {
    const refusal = 'Resolve conflicts is already starting for example-org/demo#31: wait for its Session, or close its Node to start again'
    prFollowAnswer = { ok: false, error: `actions.prFollow failed: ${refusal}` }
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY', ci: 'failing' })])
    await mount()
    const button = await screen.findByRole('button', { name: 'Resolve conflicts' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe(refusal))
    expect(button.getAttribute('data-error')).toBe(refusal)
    fireEvent.click(screen.getByTestId('action-pr-follow-more'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Fix checks' }))
    await vi.waitFor(() => expect(screen.getByTestId('action-pr-follow-more').getAttribute('title')).toBe(refusal))
  })

  /** main's PR inbox changes: the snapshot it answers now, and the event the renderer reads it again on. */
  async function inboxChanges(rows: PrInboxRow[]): Promise<void> {
    prInbox = inbox(rows)
    await act(async () => listeners.get('prInbox.changed')!({ projectId: PROJECT }))
  }

  it('a refusal stays with its action and PR when a new snapshot changes which action is on the button, or how many there are', async () => {
    const refusal = 'Resolve conflicts is already starting for example-org/demo#31: wait for its Session, or close its Node to start again'
    prFollowAnswer = { ok: false, error: `actions.prFollow failed: ${refusal}` }
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY' })])
    await mount()
    const button = () => screen.getByTestId('action-pr-follow')
    await vi.waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button())
    await vi.waitFor(() => expect(button().getAttribute('title')).toBe(refusal))
    // One more reason: the chain of states is one longer, and the refusal is still Resolve conflicts'.
    await inboxChanges([pull({ mergeStateStatus: 'DIRTY', ci: 'failing' })])
    await vi.waitFor(() => expect(screen.queryByTestId('action-pr-follow-more')).not.toBeNull())
    expect([button().textContent, button().getAttribute('title')]).toEqual(['Resolve conflicts', refusal])
    expect(moreItems()).toEqual([['Fix checks', `/worfy:pr-fix checks example-org/demo#31 ${SHA}`, false]])
    // The conflict is gone: Fix checks takes the button, with its own text, not the refusal of another action.
    await inboxChanges([pull({ ci: 'failing' })])
    await vi.waitFor(() => expect(button().textContent).toBe('Fix checks'))
    expect(button().getAttribute('title')).toBe(`/worfy:pr-fix checks example-org/demo#31 ${SHA}`)
    expect(button().getAttribute('data-error')).toBeNull()
  })

  it('a click in flight stays inactive when a new snapshot changes the number of actions', async () => {
    let answer: (result: IpcResult<unknown>) => void = () => undefined
    prFollowPending = new Promise((resolve) => (answer = resolve))
    prInbox = inbox([pull({ mergeStateStatus: 'DIRTY' })])
    await mount()
    const button = () => screen.getByTestId('action-pr-follow')
    await vi.waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button())
    await vi.waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('true'))
    await inboxChanges([pull({ mergeStateStatus: 'DIRTY', ci: 'failing' })])
    await vi.waitFor(() => expect(screen.queryByTestId('action-pr-follow-more')).not.toBeNull())
    expect(button().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button())
    expect(calls.filter((call) => call.channel === 'actions.prFollow')).toHaveLength(1)
    await act(async () => answer({ ok: true, value: { nodeId: 'n2', sessionId: 'pending-2', text: '/worfy:pr-fix conflicts', delivery: 'new' } }))
    await vi.waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('false'))
  })

  it('a Ticket with a PR in two repositories (ADR-0104): the first PR\'s first reason on the button, an item per PR and reason naming its PR', async () => {
    prInbox = inbox([pull({ ci: 'failing' }), pull({ repo: 'example-org/api', number: 7, headRefOid: OTHER, mergeStateStatus: 'DIRTY', reviewDecision: 'CHANGES_REQUESTED' })])
    await mount()
    const button = await screen.findByRole('button', { name: 'Fix checks example-org/demo#31' })
    await vi.waitFor(() => expect(button.getAttribute('title')).toBe(`/worfy:pr-fix checks example-org/demo#31 ${SHA}`))
    expect(moreItems()).toEqual([
      ['Resolve conflicts example-org/api#7', `/worfy:pr-fix conflicts example-org/api#7 ${OTHER}`, false],
      ['Address comments example-org/api#7', `/worfy:pr-fix comments example-org/api#7 ${OTHER}`, false],
    ])
  })

  it('asks for the new Session right of the strip of Epic frames, at its Ticket\'s height, as Ship ticket does', async () => {
    prInbox = inbox([pull({ ci: 'failing' })])
    const { ReactFlowProvider } = await import('@xyflow/react')
    const { default: PrFollow } = await import('../../src/renderer/canvas/actions/PrFollow')
    const initialNodes = [
      { id: 'epic:demo', type: 'epic-frame', position: { x: 0, y: 0 }, width: 600, height: 500, data: { node: { data: { epic: { epic: 'demo' }, auto: { x: 0, y: 0 } } } } },
      { id: 'ticket:demo/11', type: 'ticket', position: { x: 40, y: 240.4 }, width: 220, height: 80, data: { node: { data: { ticket: { epic: 'demo', num: 11 } } } } },
    ]
    render(
      <ReactFlowProvider initialNodes={initialNodes}>
        <PrFollow subject={ticketSubject(11)} />
      </ReactFlowProvider>,
    )
    const button = await screen.findByRole('button', { name: 'Fix checks' })
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
    fireEvent.click(button)
    await vi.waitFor(() =>
      expect(calls.filter((call) => call.channel === 'actions.prFollow')).toEqual([
        { channel: 'actions.prFollow', input: { projectId: PROJECT, repo: 'example-org/demo', pr: 31, action: 'fixChecks', near: { x: 600 + 48, y: 240 } } },
      ]),
    )
  })
})
