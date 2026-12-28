// What the window does with the Tickets and the Sessions an earlier visit of a Project left on screen (worfy-polish
// ticket 506, src/renderer/projects/confirmed.ts): an action that starts or writes something by them waits, with the
// reason, until the read of this visit has answered; and no toast, no Node and no question to GitHub comes of them.
// The stores are the real ones: a first visit fills the copy and leaves, and the reads of the second one are held.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { PrInboxRow } from '../../src/shared/ipc/pr-inbox'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import type { Epic, Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import type { ArchivedSession } from '../../src/renderer/canvas/archive-list'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'

const ROOT = '/repos/shop'
const PROJECT = 'shop-0000000a'
const OTHER = 'blog-0000000b'
const SAVED = 'dddddddd-0000-4000-8000-000000000004'
const TICKETS_WAIT = 'Reading the Tickets again…'
const SESSIONS_WAIT = 'Reading the Sessions again…'

const ticket = (num: number, state: Ticket['state'], over: Partial<Ticket> = {}): Ticket => ({
  epic: 'cart',
  num,
  slug: `t${num}`,
  title: `Ticket ${num}`,
  statusRaw: state,
  state,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [`src/f${num}.ts`],
  filesListed: true,
  fromBranch: null,
  ...over,
})
const EPIC: Epic = { epic: 'cart', hasSpec: true, hasMap: false, title: 'Cart' }
const withStory: Epic = { ...EPIC, stories: [{ kind: 'epic', path: 'cart/story.md', ticket: null, version: 'v1' }] }
const modelOf = (epics: Epic[], tickets: Ticket[]): WorkflowModel => ({ root: ROOT, epics, tickets, error: null, branchErrors: [] })
const live = (sessionId: string) => ({ pid: 100, sessionId, cwd: ROOT, status: 'idle', entrypoint: 'cli' })
const past = (sessionId: string, over: Record<string, unknown> = {}) => ({ sessionId, title: `Talk ${sessionId.slice(0, 8)}`, size: 10, modifiedAt: 1, live: false, cwd: ROOT, ...over })
const node = (id: string, kind: string, data: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, w: 300, h: 120, hidden: false, locked: false, pinned: false, tags: [], data, ...over })

let answers: Record<string, unknown>
let calls: { channel: string; input: unknown }[]
/** The reads that are held, each with what lets it go on. */
let held: { channel: string; go: () => void }[]
let holding: boolean

const LIST = {
  projects: [
    { id: PROJECT, name: 'shop', path: ROOT, branch: 'main' },
    { id: OTHER, name: 'blog', path: '/repos/blog', branch: 'main' },
  ],
  activeId: PROJECT,
  revision: 1,
}

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  calls = []
  held = []
  holding = false
  answers = {
    'projects.list': LIST,
    'projects.settings.get': { actionTemplates: { ...DEFAULT_ACTION_TEMPLATES, fixChecks: '/worfy:pr-fix checks {repo}#{pr}' } },
    'appSettings.get': { ...defaultAppSettings(), revision: 1 },
    'workflow.open': modelOf([EPIC], [ticket(1, 'done'), ticket(2, 'open')]),
    'claudeHome.sessions': { live: [], history: [past(SAVED)] },
    'claudeHome.live': { live: [] },
    'claudeHome.watchLive': { version: 1, result: { ok: true, value: { live: [] } } },
    'layout.get': { projectId: PROJECT, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 },
    'checks.repos': { mode: 'full', repos: [{ name: 'shop', path: ROOT }] },
    'checks.watch': { version: 1, result: { ok: true, value: { root: ROOT, worktrees: [], pulls: [], gh: { available: true, error: null, intervalMs: 60_000 } } } },
    'sessions.views': { views: [] },
    'agent.list': [],
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      calls.push({ channel, input })
      const answer = () => (channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel} here` })
      if (holding && (channel === 'workflow.open' || channel === 'claudeHome.sessions')) return new Promise((resolve) => held.push({ channel, go: () => resolve(answer()) }))
      return Promise.resolve(answer())
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    for (let round = 0; round < 20; round += 1) await Promise.resolve()
  })
const asked = (channel: string) => calls.filter((call) => call.channel === channel)

/** Shows the Project once and leaves it; from then on the reads of its Tickets and Sessions are held. */
async function visitAndLeave(): Promise<void> {
  const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
  const { useWorkflow } = await import('../../src/renderer/workflow/useWorkflow')
  const { useClaudeHome } = await import('../../src/renderer/claude-home/useClaudeHome')
  act(() => acceptProjectsState(LIST as never))
  const first = renderHook(() => ({ tickets: useWorkflow(ROOT), sessions: useClaudeHome(ROOT) }))
  await waitFor(() => {
    expect(first.result.current.tickets.model).toBeDefined()
    expect(first.result.current.sessions.live).toBeDefined()
  })
  first.unmount()
  calls = []
  holding = true
}

/** The read of the Tickets answers; that of the Sessions is held on. */
async function confirmTickets(): Promise<void> {
  const reads = held.filter(({ channel }) => channel === 'workflow.open')
  held = held.filter(({ channel }) => channel !== 'workflow.open')
  await act(async () => reads.forEach(({ go }) => go()))
  await settle()
}

/** The reads of this visit answer, with what `answers` has now. */
async function confirm(): Promise<void> {
  holding = false
  const waiting = held
  held = []
  await act(async () => {
    for (const { go } of waiting) go()
    for (let round = 0; round < 20; round += 1) await Promise.resolve()
  })
}

const tooltip = (element: HTMLElement): string | null => element.getAttribute('data-kit-hint') ?? element.getAttribute('title')
const inactive = (element: HTMLElement): boolean => element.getAttribute('aria-disabled') === 'true' || (element as HTMLButtonElement).disabled === true

const TICKETS = [ticket(1, 'done'), ticket(2, 'open')]
const inFlow = (children: ReactNode) => (
  <div style={{ width: 800, height: 600 }}>
    <ReactFlowProvider>
      <ReactFlow nodes={[]} edges={[]}>
        {children}
      </ReactFlow>
    </ReactFlowProvider>
  </div>
)

interface Action {
  name: string
  waits: string
  /** What main holds beside the defaults. */
  main?: Record<string, unknown>
  draw: () => Promise<void>
  find: () => HTMLElement
  /** The call the action makes. */
  channel: string
}

/** main's Autopilot, stopped on the Epic `cart` by a Force stop unless a test says otherwise. */
const autopilotState = (over: Record<string, unknown>) => ({
  projectId: PROJECT,
  epic: 'cart',
  status: 'stopped',
  wave: 2,
  backgroundTasks: 0,
  resumesAt: null,
  reason: 'user-force-stop',
  message: null,
  resumable: [],
  stopping: false,
  ticketsInWork: 0,
  harnessBehind: null,
  run: '2026-11-18T09-00-00-000Z-a1b2c3',
  revision: 2,
  ...over,
})

/** Opens "⋯" of the Epic frame, reads whether the item `label` is inactive and why, clicks it when it is, and closes the menu. */
function menuItem(label: string): [boolean, string | null] {
  fireEvent.click(screen.getByTestId('action-autopilot-more'))
  const item = screen.getAllByRole('menuitem').find((each) => each.textContent === label)!
  const seen: [boolean, string | null] = [inactive(item), tooltip(item)]
  if (seen[0]) fireEvent.click(item)
  if (screen.queryAllByRole('menuitem').length > 0) fireEvent.click(screen.getByTestId('action-autopilot-more'))
  return seen
}

const epicActions = async () => {
  const { default: EpicActions } = await import('../../src/renderer/canvas/actions/EpicActions')
  render(<EpicActions subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic: EPIC, tickets: TICKETS }} />)
}
const sessionNode = async (data: Record<string, unknown>) => {
  const { default: SessionNode } = await import('../../src/renderer/canvas/nodes/SessionNode')
  render(
    <ReactFlowProvider>
      <SessionNode {...({ id: 'node-1', data: { node: node('node-1', 'session', data) }, selected: false } as unknown as CanvasNodeProps)} />
    </ReactFlowProvider>,
  )
}
/** A pull request of the user's with red checks. */
const PULL = { repo: 'example/shop', number: 41, title: 'Cart', url: 'https://github.com/example/shop/pull/41', isDraft: false, author: 'me', headRefName: 'cart/02', headRefOid: 'a'.repeat(40), ci: 'failing', mergeStateStatus: 'CLEAN', unresolvedThreads: 0, threads: [], comments: [] } as unknown as PrInboxRow
const autopilot = async (tickets = TICKETS) => {
  const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
  render(<AutopilotAction subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic: EPIC, tickets }} />)
}
const ACTIONS: Action[] = [
  {
    name: 'Ship ticket',
    waits: TICKETS_WAIT,
    draw: async () => {
      const { default: TicketActions } = await import('../../src/renderer/canvas/actions/TicketActions')
      render(<TicketActions subject={{ kind: 'ticket', projectId: PROJECT, root: ROOT, ticket: TICKETS[1]! }} />)
    },
    find: () => screen.getByRole('button', { name: 'Ship ticket' }),
    channel: 'actions.shipTicket',
  },
  { name: 'Run wave', waits: TICKETS_WAIT, draw: epicActions, find: () => screen.getByRole('button', { name: 'Run wave' }), channel: 'actions.runWave' },
  {
    name: 'the build of the Code story of a Ticket',
    waits: TICKETS_WAIT,
    draw: async () => {
      const { default: TicketStory } = await import('../../src/renderer/canvas/actions/TicketStory')
      render(<TicketStory subject={{ kind: 'ticket', projectId: PROJECT, root: ROOT, ticket: ticket(1, 'done', { pr: 41 }) }} />)
    },
    find: () => screen.getByTestId('action-ticket-story'),
    channel: 'stories.make',
  },
  {
    name: 'the build of the Code story of an Epic',
    waits: TICKETS_WAIT,
    draw: async () => {
      const { default: EpicStory } = await import('../../src/renderer/canvas/actions/EpicStory')
      render(<EpicStory subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic: EPIC, tickets: TICKETS }} />)
    },
    find: () => screen.getByTestId('action-epic-story'),
    channel: 'stories.make',
  },
  {
    name: '«Remove binding» of the Session rail',
    waits: TICKETS_WAIT,
    main: { 'bindings.get': { projectId: PROJECT, bindings: [{ sessionId: 's1', agentId: null, target: { kind: 'epic', epic: 'cart' } }] } },
    draw: async () => {
      const { default: BindingRail } = await import('../../src/renderer/session/rail/BindingRail')
      render(<BindingRail projectId={PROJECT} nodeId="node-1" sessionId="s1" claudeSessionId="s1" />)
    },
    find: () => screen.getByTestId('binding-remove'),
    channel: 'bindings.remove',
  },
  {
    name: 'Show in the history of a Ticket',
    waits: TICKETS_WAIT,
    main: {
      'layout.get': {
        projectId: PROJECT,
        layout: { nodes: [node(`session:${SAVED}`, 'session', { sessionId: SAVED, origin: 'external', source: 'terminal', cwd: ROOT }, { archived: { at: 1, rule: 'idle', batch: 'b1' } })], viewport: { x: 0, y: 0, zoom: 1 } },
        revision: 1,
      },
    },
    draw: async () => {
      const { SessionHistoryButton } = await import('../../src/renderer/canvas/session-history')
      const { LayoutOpsContext, applyLayoutOp, useLayout } = await import('../../src/renderer/canvas/useLayout')
      const ops = { apply: (op: Parameters<typeof applyLayoutOp>[1]) => applyLayoutOp(PROJECT, op) }
      const session = { nodeId: `session:${SAVED}`, title: 'Old spike', endedAt: 1, archivedAt: 1, binding: null } as unknown as ArchivedSession
      const History = () => {
        useLayout(PROJECT)
        return <SessionHistoryButton projectId={PROJECT} sessions={[session]} heading="Sessions" label="of the Ticket" className="w-link" testId="ticket-history" />
      }
      render(
        <LayoutOpsContext.Provider value={ops}>
          <History />
        </LayoutOpsContext.Provider>,
      )
      fireEvent.click(screen.getByTestId('ticket-history-button'))
    },
    find: () => screen.getByRole('button', { name: 'Show Old spike' }),
    channel: 'layout.apply',
  },
  {
    name: 'Resume in the History',
    waits: SESSIONS_WAIT,
    main: { 'sessions.resumable': { verdicts: { [SAVED]: { resumable: true, cwd: ROOT } } } },
    draw: async () => {
      const { HistoryPopover } = await import('../../src/renderer/session/HistoryPopover')
      render(<HistoryPopover project={{ id: PROJECT, name: 'shop', path: ROOT, branch: 'main' }} onClose={() => undefined} />)
    },
    find: () => screen.getByTestId('history-resume'),
    channel: 'sessions.resume',
  },
  {
    name: 'Resume over the transcript of a Session',
    waits: SESSIONS_WAIT,
    main: {
      'layout.get': { projectId: PROJECT, layout: { nodes: [node('node-1', 'session', { origin: 'worfy', vendor: 'claude', sessionId: SAVED })], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 },
      'claudeHome.transcript': { found: true, events: [], reset: false, more: false, cursor: { offset: 0, fileId: null } },
    },
    draw: async () => {
      const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
      render(<ExternalSessionPanel projectId={PROJECT} nodeId="node-1" sessionId={SAVED} />)
    },
    find: () => screen.getByRole('button', { name: 'Resume' }),
    channel: 'sessions.resume',
  },
  {
    name: 'Archive on the Node of a Session started outside worfy',
    waits: SESSIONS_WAIT,
    main: { 'layout.get': { projectId: PROJECT, layout: { nodes: [node('node-1', 'session', { origin: 'external', source: 'terminal', cwd: ROOT, sessionId: SAVED })], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 } },
    draw: () => sessionNode({ origin: 'external', source: 'terminal', cwd: ROOT, sessionId: SAVED }),
    find: () => screen.getByTestId('session-node-archive'),
    channel: 'layout.apply',
  },
  {
    name: '«Fix checks» on a pull request',
    waits: TICKETS_WAIT,
    main: { 'prInbox.get': { projectId: PROJECT, enabled: true, viewer: 'me', groups: [], readAt: null, nextSearchAt: null, error: null } },
    draw: async () => {
      const { PrFollowButton } = await import('../../src/renderer/pr-inbox/PrFollowButton')
      render(<PrFollowButton projectId={PROJECT} row={PULL} action="fixChecks" ticket={undefined} />)
    },
    find: () => screen.getByTestId('pr-inbox-follow'),
    channel: 'actions.prFollow',
  },
  {
    name: 'Resume on the Node of a Session started outside worfy',
    waits: SESSIONS_WAIT,
    main: { 'claudeHome.sessions': { live: [], history: [past(SAVED, { origin: 'worfy', vendor: 'codex' })] } },
    draw: () => sessionNode({ origin: 'external', source: 'terminal', vendor: 'codex', cwd: ROOT, sessionId: SAVED }),
    find: () => screen.getByTestId('session-node-resume'),
    channel: 'sessions.resume',
  },
]

describe('an action over what an earlier visit of the Project left', () => {
  it.each(ACTIONS)('$name waits for the read of this visit and calls main only after it', async ({ waits, main, draw, find, channel }) => {
    Object.assign(answers, main)
    await visitAndLeave()
    await draw()
    await settle()
    expect(inactive(find())).toBe(true)
    expect(tooltip(find())).toBe(waits)
    await act(async () => void fireEvent.click(find()))
    expect(asked(channel)).toEqual([])

    await confirm()
    await waitFor(() => expect(inactive(find())).toBe(false))
    expect(tooltip(find())).not.toBe(waits)
    await act(async () => void fireEvent.click(find()))
    await waitFor(() => expect(asked(channel)).toHaveLength(1))
  })

  it('goes by what the read of this visit says: a Ticket taken meanwhile is not shipped', async () => {
    await visitAndLeave()
    await epicActions()
    await settle()
    answers['workflow.open'] = modelOf([EPIC], [ticket(1, 'done'), ticket(2, 'open', { blockedNums: [3], blockedRaw: '3' }), ticket(3, 'work')])
    await confirm()
    const { runWaveState } = await gates()
    expect(runWaveState()).toMatchObject({ enabled: false })
    expect(runWaveState().reason).not.toBe(TICKETS_WAIT)
  })

  it('Autopilot does not start and picks no accepted Epics before it', async () => {
    await visitAndLeave()
    await autopilot()
    await settle()
    const start = () => screen.getByTestId('action-autopilot')
    expect([inactive(start()), tooltip(start())]).toEqual([true, TICKETS_WAIT])
    fireEvent.click(start())
    expect(menuItem('Run all accepted')).toEqual([true, TICKETS_WAIT])
    expect(asked('autopilot.start')).toEqual([])
    await confirm()
    await waitFor(() => expect(inactive(start())).toBe(false))
    expect(menuItem('Run all accepted')[0]).toBe(false)
  })

  it('no Epic joins the queue of a running Autopilot before it', async () => {
    answers['autopilot.state'] = autopilotState({ epic: 'blog', status: 'running', reason: null, queue: [{ epic: 'blog', status: 'running' }] })
    await visitAndLeave()
    await autopilot()
    await settle()
    expect(menuItem('Add to queue')).toEqual([true, TICKETS_WAIT])
    expect(asked('autopilot.queue')).toEqual([])
    await confirm()
    expect(menuItem('Add to queue')[0]).toBe(false)
  })

  it('the commands of the palette that write wait; those that only show something do not', async () => {
    Element.prototype.scrollIntoView = () => undefined
    try {
      await visitAndLeave()
      const { CommandPalette } = await import('../../src/renderer/palette/CommandPalette')
      render(<CommandPalette />)
      fireEvent.click(screen.getByTestId('palette-trigger'))
      await settle()
      const row = (id: string) => document.querySelector<HTMLElement>(`[data-command="${id}"]`)!
      for (const id of ['ship-ticket:cart/02', 'run-wave:cart', 'tidy-up']) expect([id, inactive(row(id)), row(id).getAttribute('title')]).toEqual([id, true, TICKETS_WAIT])
      fireEvent.click(row('ship-ticket:cart/02'))
      expect(asked('actions.shipTicket')).toEqual([])
      expect(inactive(row('view:session'))).toBe(false)
      await confirm()
      await waitFor(() => expect(inactive(row('ship-ticket:cart/02'))).toBe(false))
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('Restore of the Archive waits for the Tickets and for the Sessions', async () => {
    answers['layout.get'] = {
      projectId: PROJECT,
      layout: { nodes: [node(`session:${SAVED}`, 'session', { sessionId: SAVED, origin: 'external', source: 'terminal', cwd: ROOT, name: 'Old spike' }, { archived: { at: Date.now(), rule: 'idle', batch: 'b1' } })], viewport: { x: 0, y: 0, zoom: 1 } },
      revision: 1,
    }
    answers['bindings.get'] = { projectId: PROJECT, bindings: [] }
    answers['bindings.signals'] = { signals: { claim: null, cwd: null, gitBranch: null, skill: null, task: null } }
    await visitAndLeave()
    const { default: ArchivePopover } = await import('../../src/renderer/canvas/overlays/ArchivePopover')
    render(inFlow(<ArchivePopover />))
    await settle()
    fireEvent.click(screen.getByTestId('archive-button'))
    const restore = () => screen.getByRole('button', { name: `Restore Talk ${SAVED.slice(0, 8)}` })
    expect([inactive(restore()), tooltip(restore())]).toEqual([true, TICKETS_WAIT])
    fireEvent.click(restore())
    await confirmTickets()
    expect([inactive(restore()), tooltip(restore())]).toEqual([true, SESSIONS_WAIT])
    fireEvent.click(restore())
    expect(asked('layout.apply')).toEqual([])
    await confirm()
    await waitFor(() => expect(inactive(restore())).toBe(false))
  })

  it('Archive in Finished of the sidebar waits for the Sessions; New session, which goes by none of them, does not', async () => {
    answers['layout.get'] = { projectId: PROJECT, layout: { nodes: [node('n1', 'session', { origin: 'external', sessionId: SAVED })], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }
    await visitAndLeave()
    const { default: SessionsSection } = await import('../../src/renderer/shell/sidebar/SessionsSection')
    render(<SessionsSection />)
    await settle()
    const inactive = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true'
    const archive = () => screen.getByRole('button', { name: /^Archive Talk/ })
    expect(inactive(archive())).toBe(true)
    expect(archive().outerHTML).toContain(SESSIONS_WAIT)
    expect(inactive(screen.getByTestId('sidebar-new-session'))).toBe(false)
    await confirm()
    expect(inactive(archive())).toBe(false)
  })

  it('Show in the history of a Ticket waits for the Sessions too', async () => {
    const { main, draw, find } = ACTIONS.find(({ name }) => name === 'Show in the history of a Ticket')!
    Object.assign(answers, main)
    await visitAndLeave()
    await draw()
    await confirmTickets()
    expect([inactive(find()), tooltip(find())]).toEqual([true, SESSIONS_WAIT])
    await act(async () => void fireEvent.click(find()))
    expect(asked('layout.apply')).toEqual([])
    await confirm()
    await waitFor(() => expect(inactive(find())).toBe(false))
  })
})

/** What the shared rule of Run wave says now (canvas/actions/gates.ts). */
async function gates() {
  const { useRunWaveState } = await import('../../src/renderer/canvas/actions/gates')
  const { useWorkflow } = await import('../../src/renderer/workflow/useWorkflow')
  const hook = renderHook(() => useRunWaveState(PROJECT, 'cart', useWorkflow(ROOT).model?.tickets ?? []))
  await settle()
  return { runWaveState: () => hook.result.current as { enabled: boolean; reason?: string } }
}

describe('what an earlier visit left is no news', () => {
  it('no toast of an Epic story comes of the difference between the old copy and the fresh one', async () => {
    await visitAndLeave()
    const { useStoryToasts } = await import('../../src/renderer/stories/use-story-toasts')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    renderHook(() => useStoryToasts({ id: PROJECT, path: ROOT }))
    await settle()
    // The story was written while the window showed another Project: the first model this visit reads has it.
    answers['workflow.open'] = modelOf([withStory], TICKETS)
    await confirm()
    expect(toasts.getState().toasts).toEqual([])
  })

  it('no toast of Unknown side effects comes of a Ticket the old copy still has in work', async () => {
    const claimed = [ticket(1, 'work')]
    answers['workflow.open'] = modelOf([EPIC], claimed)
    answers['autopilot.state'] = autopilotState({ unknownSideEffects: [{ epic: 'cart', ticket: 1, actions: ['gh pr merge 41'] }] })
    await visitAndLeave()
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await autopilot(claimed)
    await settle()
    expect(asked('autopilot.state').length).toBeGreaterThan(0)
    expect(toasts.getState().toasts).toEqual([])
    await confirm()
    await waitFor(() => expect(toasts.getState().toasts).toHaveLength(1))
  })

  it('GitHub is asked about the branches of the Tickets this visit reads', async () => {
    answers['workflow.open'] = modelOf([EPIC], [ticket(1, 'work', { branch: 'cart/old' })])
    await visitAndLeave()
    const { useChecks } = await import('../../src/renderer/canvas/badges/use-checks')
    renderHook(() => useChecks(ROOT))
    await settle()
    expect(JSON.stringify(asked('checks.watch'))).not.toContain('cart/old')
    answers['workflow.open'] = modelOf([EPIC], [ticket(1, 'work', { branch: 'cart/new' })])
    await confirm()
    await waitFor(() => expect(JSON.stringify(asked('checks.watch'))).toContain('cart/new'))
    expect(JSON.stringify(asked('checks.watch'))).not.toContain('cart/old')
  })

  it('a Session that ended meanwhile gets no Node on the Canvas; one that runs does, once it is read', async () => {
    const [ended, running] = ['eeeeeeee-0000-4000-8000-000000000005', 'ffffffff-0000-4000-8000-000000000006']
    answers['claudeHome.sessions'] = { live: [live(ended)], history: [] }
    answers['claudeHome.watchLive'] = { version: 1, result: { ok: true, value: { live: [live(ended)] } } }
    await visitAndLeave()
    // The pushed live list is held off too: this Machine's main pushes none here.
    delete answers['claudeHome.watchLive']
    delete answers['claudeHome.live']
    const { useClaudeHome } = await import('../../src/renderer/claude-home/useClaudeHome')
    const copy = renderHook(() => useClaudeHome(ROOT))
    expect(copy.result.current.live?.map((session) => session.sessionId), 'the copy has it as running').toEqual([ended])
    const { default: SessionNodes } = await import('../../src/renderer/canvas/overlays/SessionNodes')
    render(inFlow(<SessionNodes />))
    await settle()
    // Main is asked which Sessions are worfy's once there is a Node to make.
    expect(asked('agent.list')).toEqual([])
    expect(asked('layout.apply')).toEqual([])
    answers['claudeHome.sessions'] = { live: [live(running)], history: [] }
    await confirm()
    await waitFor(() => expect(asked('layout.apply').length).toBeGreaterThan(0))
    const ops = JSON.stringify(asked('layout.apply'))
    expect(ops).toContain(running)
    expect(ops).not.toContain(ended)
  })
})
