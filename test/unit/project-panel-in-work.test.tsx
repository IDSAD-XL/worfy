// The section In work of the Project panel's tab Work (worfy-project-panel ticket 05; the spec's adviser decisions on
// In work and on the details; Q27, Q37, Q50). A row is a Ticket — its title and the steps Working → PR → Landing — on a Stage
// with a step, neither blocked nor waiting for the owner; rows are grouped by Epic under «<epic> · N of M done» and the
// chip Autopilot of the Epic a Run drives, with no Wave number. A Session without a Ticket shows only during its turn,
// under «Without a Ticket». At most five rows, the newest first; the rest are «N more in Pipeline». A Project without
// Epics shows «Plan your first epic →». A row opens its details in place of the sections, «← Work» back: a Ticket of a
// Wave leads to its Subagent — the tab Session with its row marked — work in a Session of its own to that Session.
//
// The section reads its facts through one hook (in-work-sources.ts, useInWorkInput); the tests hand it the facts.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { PipelineSnapshot, PipelineTicket } from '../../src/shared/ipc/pipeline'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import type { StageKind } from '../../src/shared/workflow/pipeline'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import type { SubagentInfo } from '../../src/shared/transcript/subagents'
import type { InWorkInput, InWorkSession, InWorkSubagent } from '../../src/renderer/project-panel/in-work'

const state = vi.hoisted(() => ({ input: null as unknown as InWorkInput }))

vi.mock('../../src/renderer/project-panel/in-work-sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/project-panel/in-work-sources')>()),
  useInWorkInput: () => state.input,
}))
vi.mock('../../src/renderer/settings/useAppSettings', () => ({
  useAppSettings: (select?: (settings: ReturnType<typeof defaultAppSettings>) => unknown) => (select ? select(defaultAppSettings()) : defaultAppSettings()),
  setAppSettings: () => Promise.resolve(undefined),
}))

const { IN_WORK_ROWS, inWorkOf, isInWork } = await import('../../src/renderer/project-panel/in-work')
const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
const { SubagentsList } = await import('../../src/renderer/session/rail/SubagentsRail')
const { markedSubagent } = await import('../../src/renderer/session/rail/marked-subagent')
const { shownTabs } = await import('../../src/renderer/project-panel/tab')
const { useNavigation } = await import('../../src/renderer/session/navigation')

// ── fixtures ────────────────────────────────────────────────────────────────────────────────

const NOW = Date.parse('2026-12-04T12:00:00Z')
const at = (hoursAgo: number): string => new Date(NOW - hoursAgo * 3_600_000).toISOString()

interface TicketFixture {
  epic?: string
  num: number
  title?: string
  state?: 'open' | 'work' | 'blocked' | 'done'
  statusAt?: string | null
  pr?: number | null
}

function model(tickets: readonly TicketFixture[], epics = [...new Set(tickets.map((each) => each.epic ?? 'worfy-memory'))]): WorkflowModel {
  return {
    root: '/repos/alpha',
    epics: epics.map((epic) => ({ epic, hasSpec: true, hasMap: false, title: epic })),
    tickets: tickets.map((each) => ({
      epic: each.epic ?? 'worfy-memory',
      num: each.num,
      slug: `t${each.num}`,
      title: each.title ?? `${String(each.num).padStart(2, '0')}: Ticket ${each.num}`,
      statusRaw: null,
      state: each.state ?? 'work',
      statusAt: each.statusAt ?? null,
      pr: each.pr ?? null,
      blockedRaw: null,
      blockedNums: [],
      blockedParsed: true,
    })),
    error: null,
    branchErrors: [],
  } as unknown as WorkflowModel
}

interface StageFixture {
  epic?: string
  num: number
  kind: StageKind
  blocked?: boolean
  waits?: string | null
  enteredAt?: string | null
}

const COLUMNS: Record<string, string> = { implementing: 'Implementing', ci: 'CI', 'agent-review': 'Agent review', 'gate-merge': 'Gate and merge', closing: 'Closing' }

function snapshot(stages: readonly StageFixture[]): PipelineSnapshot {
  return {
    root: '/repos/alpha',
    pipeline: Object.entries(COLUMNS).map(([id, title]) => ({ id, kind: id, title })),
    tickets: stages.map(
      (each): PipelineTicket => ({
        epic: each.epic ?? 'worfy-memory',
        num: each.num,
        stage: each.kind,
        index: 0,
        kind: each.kind,
        passed: [],
        skipped: [],
        blocked: each.blocked === true ? { reason: 'waits for a decision' } : null,
        rework: false,
        sub: null,
        waits: each.waits ?? 'agent',
        enteredAt: each.enteredAt ?? null,
      }),
    ),
    error: null,
  } as unknown as PipelineSnapshot
}

function input(overrides: Partial<InWorkInput> = {}): InWorkInput {
  return { model: model([]), snapshot: snapshot([]), autopilotEpic: null, subagents: [], sessions: [], ...overrides }
}

const session = (overrides: Partial<InWorkSession> = {}): InWorkSession => ({ sessionId: 's-1', title: 'Fix the toolbar', busy: true, ticket: null, ...overrides })

function subagentInfo(agentId: string, name: string, status: SubagentInfo['status'] = 'running'): SubagentInfo {
  return {
    id: `call-${agentId}`,
    agentId,
    toolUseId: `call-${agentId}`,
    parentAgentId: null,
    name,
    subagentType: 'worfy:implementer',
    model: null,
    description: name,
    status,
    background: true,
    startedAt: NOW - 600_000,
    durationMs: status === 'running' ? null : 60_000,
    summary: null,
    verdict: null,
    depth: 1,
    transcript: true,
    children: [],
  }
}

// ── the rule of a row ───────────────────────────────────────────────────────────────────────

describe('In work: which Tickets are rows', () => {
  it.each([
    ['queued', null],
    ['implementing', 'working'],
    ['ci', 'pr'],
    ['agent-review', 'pr'],
    ['human-review', 'pr'],
    ['check', 'pr'],
    ['release', 'pr'],
    ['gate-merge', 'landing'],
    ['awaiting-merge', 'landing'],
    ['deploy', 'landing'],
    ['closing', 'landing'],
    ['done', null],
  ] as const)('a Ticket on %s: %s', (kind, step) => {
    const view = inWorkOf(input({ model: model([{ num: 1 }]), snapshot: snapshot([{ num: 1, kind }]) }))!
    const rows = view.groups.flatMap((group) => group.rows)
    expect(rows.map((row) => row.step)).toEqual(step === null ? [] : [step])
  })

  it('a blocked Ticket and one that waits for the owner give no row; one waiting for the team or a Machine does', () => {
    expect(isInWork({ kind: 'ci', blocked: { reason: null }, waits: 'agent' })).toBe(false)
    expect(isInWork({ kind: 'implementing', blocked: null, waits: 'owner' })).toBe(false)
    expect(isInWork({ kind: 'implementing', blocked: null, waits: ' Owner ' })).toBe(false)
    expect(isInWork({ kind: 'human-review', blocked: null, waits: 'team' })).toBe(true)
    expect(isInWork({ kind: 'implementing', blocked: null, waits: 'pc' })).toBe(true)
    expect(isInWork({ kind: 'implementing', blocked: null, waits: null })).toBe(true)
  })

  it('a row has the Ticket title without its number, the Stage and the PR', () => {
    const view = inWorkOf(input({ model: model([{ num: 4, title: '04: The hub of Asks', pr: 2619 }]), snapshot: snapshot([{ num: 4, kind: 'ci', enteredAt: at(3) }]) }))!
    expect(view.groups[0]!.rows[0]).toMatchObject({ title: 'The hub of Asks', step: 'pr', stageTitle: 'CI', pr: 2619, enteredAt: at(3) })
  })
})

describe('In work: Epics, Autopilot, five rows, Sessions', () => {
  it('rows group by Epic under «<epic> · N of M done», with Autopilot on the Epic a Run drives and no Wave number', () => {
    const view = inWorkOf(
      input({
        model: model([
          { num: 1, state: 'done' },
          { num: 2, state: 'done' },
          { num: 3, statusAt: at(1) },
          { num: 4, state: 'open' },
          { epic: 'worfy-results', num: 1, statusAt: at(2) },
        ]),
        snapshot: snapshot([
          { num: 1, kind: 'done' },
          { num: 2, kind: 'done' },
          { num: 3, kind: 'implementing' },
          { num: 4, kind: 'queued' },
          { epic: 'worfy-results', num: 1, kind: 'gate-merge' },
        ]),
        autopilotEpic: 'worfy-memory',
      }),
    )!
    expect(view.groups.map((group) => ({ epic: group.epic, done: group.done, total: group.total, autopilot: group.autopilot }))).toEqual([
      { epic: 'worfy-memory', done: 2, total: 4, autopilot: true },
      { epic: 'worfy-results', done: 0, total: 1, autopilot: false },
    ])
  })

  it('at most five rows, the newest first; the sixth goes into «1 more in Pipeline»', () => {
    const nums = [1, 2, 3, 4, 5, 6]
    const view = inWorkOf(
      input({
        // Ticket 6 was taken last, Ticket 1 first.
        model: model(nums.map((num) => ({ num, statusAt: at(10 - num) }))),
        snapshot: snapshot(nums.map((num) => ({ num, kind: 'implementing' as const }))),
      }),
    )!
    expect(IN_WORK_ROWS).toBe(5)
    expect(view.groups.flatMap((group) => group.rows).map((row) => row.num)).toEqual([6, 5, 4, 3, 2])
    expect(view.more).toBe(1)
  })

  it('a Session without a Ticket only during its turn; one bound to a Ticket is that row\'s worker', () => {
    const view = inWorkOf(
      input({
        model: model([{ num: 7 }]),
        snapshot: snapshot([{ num: 7, kind: 'implementing' }]),
        sessions: [session({ sessionId: 'busy', busy: true }), session({ sessionId: 'idle', busy: false }), session({ sessionId: 'bound', title: 'Ticket 07', busy: false, ticket: { epic: 'worfy-memory', num: 7 } })],
      }),
    )!
    expect(view.sessions.map((each) => each.sessionId)).toEqual(['busy'])
    expect(view.groups[0]!.rows[0]!.worker).toEqual({ kind: 'session', sessionId: 'bound', title: 'Ticket 07', busy: false })
  })

  it('a Ticket of a Wave: its worker is the running Subagent of the Orchestrator bound to it', () => {
    const subagents: InWorkSubagent[] = [
      { agentId: 'old', name: 'pp-05 first try', ticket: { epic: 'worfy-memory', num: 5 }, running: false },
      { agentId: 'now', name: 'pp-05', ticket: { epic: 'worfy-memory', num: 5 }, running: true },
      { agentId: 'other', name: 'pp-06', ticket: { epic: 'worfy-memory', num: 6 }, running: true },
    ]
    const view = inWorkOf(input({ model: model([{ num: 5 }]), snapshot: snapshot([{ num: 5, kind: 'implementing' }]), subagents }))!
    expect(view.groups[0]!.rows[0]!.worker).toEqual({ kind: 'subagent', agentId: 'now', name: 'pp-05', running: true })
  })

  it('a Ticket with its own live Session and a Subagent bound to it: the Session wins, whatever other Subagents there are', () => {
    const subagents: InWorkSubagent[] = [
      { agentId: 'bound-9', name: 'pp-09', ticket: { epic: 'worfy-memory', num: 9 }, running: true },
      { agentId: 'unrelated', name: 'scout', ticket: { epic: 'worfy-memory', num: 3 }, running: true },
    ]
    const view = inWorkOf(
      input({
        model: model([{ num: 9 }]),
        snapshot: snapshot([{ num: 9, kind: 'implementing' }]),
        subagents,
        sessions: [session({ sessionId: 'own-9', title: 'Ticket 9 by hand', busy: true, ticket: { epic: 'worfy-memory', num: 9 } })],
      }),
    )!
    expect(view.groups[0]!.rows[0]!.worker).toEqual({ kind: 'session', sessionId: 'own-9', title: 'Ticket 9 by hand', busy: true })
  })

  it('a Project without Epics: «Plan your first epic →»; a workflow not read yet: nothing', () => {
    expect(inWorkOf(input({ model: model([], []) }))).toMatchObject({ firstEpic: true, groups: [] })
    expect(inWorkOf(input({ model: undefined }))).toBeNull()
  })

  it('a workflow read with an error has no Epics, but is not an empty Project: no «Plan your first epic →»', () => {
    const failed = { ...model([], []), error: { kind: 'epic-status', message: 'epic-status failed' } } as unknown as WorkflowModel
    expect(inWorkOf(input({ model: failed }))).toMatchObject({ firstEpic: false, groups: [] })
  })
})

// ── the section in the panel ────────────────────────────────────────────────────────────────

const asked: { channel: string; input: unknown }[] = []

beforeEach(() => {
  asked.length = 0
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, payload: unknown) => {
      asked.push({ channel, input: payload })
      return Promise.resolve({ ok: false, error: `no ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  shownTabs.setState({ byProject: {} })
  markedSubagent.setState({ agentId: null })
  useNavigation.setState({ view: 'session', opened: {}, offCanvas: {} })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const TREE = [subagentInfo('agent-pp05', 'pp-05'), subagentInfo('agent-pp06', 'pp-06')]
const BLOCKS = [{ id: 'SubagentsRail', order: 20, Component: () => <SubagentsList tree={TREE} now={NOW} onOpen={() => undefined} sessionKey="alpha/orch" /> }]

function mount(facts: InWorkInput) {
  state.input = facts
  return render(<ProjectPanel blocks={BLOCKS} projectId="alpha" nodeId="orch" sessionId="orch-session" />)
}

const work = () => screen.getByTestId('in-work')

describe('In work in the Project panel', () => {
  it('rows show the Ticket title and its step; Queued, Done, blocked and owner-waiting Tickets give none', () => {
    mount(
      input({
        model: model([{ num: 1, title: '01: Working one' }, { num: 2, title: '02: PR one' }, { num: 3, title: '03: Landing one' }, { num: 4 }, { num: 5, state: 'done' }, { num: 6 }, { num: 7 }]),
        snapshot: snapshot([
          { num: 1, kind: 'implementing', enteredAt: at(3) },
          { num: 2, kind: 'agent-review', enteredAt: at(2) },
          { num: 3, kind: 'gate-merge', enteredAt: at(1) },
          { num: 4, kind: 'queued' },
          { num: 5, kind: 'done' },
          { num: 6, kind: 'ci', blocked: true },
          { num: 7, kind: 'human-review', waits: 'owner' },
        ]),
      }),
    )
    const rows = within(work()).getAllByTestId('in-work-row')
    expect(rows.map((row) => row.getAttribute('data-ticket'))).toEqual(['worfy-memory/3', 'worfy-memory/2', 'worfy-memory/1'])
    expect(rows.map((row) => row.querySelector('.w-in-work__title')!.textContent)).toEqual(['Landing one', 'PR one', 'Working one'])
    expect(rows.map((row) => within(row).getByRole('list').getAttribute('aria-label'))).toEqual(['Step: Landing', 'Step: PR', 'Step: Working'])
    // A screen reader hears the title and the step of a row.
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Landing one, step Landing', 'PR one, step PR', 'Working one, step Working'])
    // The step the Ticket is on is the current one of the three.
    const steps = within(rows[1]!).getAllByRole('listitem')
    expect(steps.map((step) => [step.textContent, step.getAttribute('data-state')])).toEqual([
      ['Working', 'passed'],
      ['PR', 'current'],
      ['Landing', 'ahead'],
    ])
  })

  it('the Epic head: «worfy-memory · 2 of 3 done» and the chip Autopilot of the Epic a Run drives; no Wave number', () => {
    mount(
      input({
        model: model([{ num: 1, state: 'done' }, { num: 2, state: 'done' }, { num: 3 }, { epic: 'worfy-results', num: 1 }]),
        snapshot: snapshot([{ num: 3, kind: 'ci' }, { epic: 'worfy-results', num: 1, kind: 'implementing' }]),
        autopilotEpic: 'worfy-memory',
      }),
    )
    const epics = within(work()).getAllByTestId('in-work-epic')
    expect(epics.map((epic) => within(epic).getByTestId('in-work-epic-head').textContent)).toEqual(['worfy-memory · 2 of 3 done', 'worfy-results · 0 of 1 done'])
    expect(within(epics[0]!).queryByText('Autopilot')).not.toBeNull()
    expect(within(epics[1]!).queryByText('Autopilot')).toBeNull()
    expect(work().textContent).not.toMatch(/Wave/u)
  })

  it('the sixth row goes into «1 more in Pipeline», which opens the Pipeline', async () => {
    const nums = [1, 2, 3, 4, 5, 6]
    mount(input({ model: model(nums.map((num) => ({ num, statusAt: at(10 - num) }))), snapshot: snapshot(nums.map((num) => ({ num, kind: 'implementing' as const }))) }))
    // The oldest, Ticket 1, is the one left out.
    expect(within(work()).getAllByTestId('in-work-row').map((row) => row.getAttribute('data-ticket'))).toEqual(['worfy-memory/6', 'worfy-memory/5', 'worfy-memory/4', 'worfy-memory/3', 'worfy-memory/2'])
    const projects = await import('../../src/renderer/projects/useProjects')
    vi.spyOn(projects, 'projectsNow').mockReturnValue({ activeId: 'alpha' } as ReturnType<typeof projects.projectsNow>)
    fireEvent.click(within(work()).getByRole('button', { name: '1 more in Pipeline' }))
    await act(async () => undefined)
    expect(useNavigation.getState().view).toBe('pipeline')
  })

  it('a Session without a Ticket shows under «Without a Ticket» only during its turn', () => {
    const facts = input({ model: model([{ num: 1 }]), snapshot: snapshot([{ num: 1, kind: 'implementing' }]), sessions: [session({ busy: true })] })
    const { rerender } = mount(facts)
    const group = within(work()).getByTestId('in-work-sessions')
    expect(within(group).getByText('Without a Ticket')).toBeTruthy()
    expect(within(group).getAllByTestId('in-work-session').map((row) => row.querySelector('.w-in-work__title')!.textContent)).toEqual(['Fix the toolbar'])
    // The turn ended: the row goes.
    state.input = { ...facts, sessions: [session({ busy: false })] }
    rerender(<ProjectPanel blocks={BLOCKS} projectId="alpha" nodeId="orch" sessionId="orch-session" />)
    expect(within(work()).queryByTestId('in-work-sessions')).toBeNull()
  })

  it('a Ticket of a Wave: the details, then «Open in the Orchestrator» opens the tab Session with its Subagent marked', () => {
    mount(
      input({
        model: model([{ num: 5, title: '05: In work', pr: 2630 }]),
        snapshot: snapshot([{ num: 5, kind: 'ci', enteredAt: at(2) }]),
        subagents: [{ agentId: 'agent-pp05', name: 'pp-05', ticket: { epic: 'worfy-memory', num: 5 }, running: true }],
      }),
    )
    fireEvent.click(within(work()).getByTestId('in-work-row'))
    const detail = screen.getByTestId('in-work-detail')
    expect(screen.getByRole('heading', { name: 'In work' })).toBeTruthy()
    expect(within(detail).getByText('#2630')).toBeTruthy()
    expect(within(detail).getByText('pp-05, a Subagent of the Orchestrator')).toBeTruthy()
    expect(within(detail).getByText('on CI for 2 h')).toBeTruthy()
    expect(within(detail).getByRole('list', { name: 'Step: PR' })).toBeTruthy()
    expect(within(detail).queryByRole('button', { name: 'Open Session' })).toBeNull()
    expect(within(detail).getByRole('button', { name: 'Open Ticket' })).toBeTruthy()
    // Text links (worfy-polish ticket 221): an underline under the pointer, not the veil's rectangle.
    for (const name of ['Open Ticket', 'Open in the Orchestrator']) expect(within(detail).getByRole('button', { name }).classList.contains('w-link'), name).toBe(true)

    fireEvent.click(within(detail).getByRole('button', { name: 'Open in the Orchestrator' }))
    expect(screen.getByRole('tab', { name: 'Session' }).getAttribute('aria-selected')).toBe('true')
    const rows = screen.getAllByTestId('subagents-rail-row')
    expect(rows.map((row) => [row.getAttribute('data-subagent-id'), row.getAttribute('data-marked')])).toEqual([
      ['agent-pp05', 'true'],
      ['agent-pp06', null],
    ])
    expect(rows[0]!.getAttribute('aria-current')).toBe('true')
  })

  it('a marked Subagent that has finished: the mark opens its «Done (N)» group, which closes again on a click', () => {
    markedSubagent.setState({ agentId: 'agent-done' })
    render(<SubagentsList tree={[subagentInfo('agent-live', 'pp-07'), subagentInfo('agent-done', 'pp-05', 'done')]} now={NOW} onOpen={() => undefined} sessionKey="alpha/orch-done" />)
    const group = screen.getByTestId('subagents-rail-done')
    expect(group.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByTestId('subagents-rail-row').find((row) => row.getAttribute('data-marked') === 'true')?.getAttribute('data-subagent-id')).toBe('agent-done')
    fireEvent.click(group)
    expect(group.getAttribute('aria-expanded')).toBe('false')
  })

  it('the tab Session drawn again does not reopen the «Done (N)» group the person closed after the same mark', () => {
    markedSubagent.setState({ agentId: 'agent-old' })
    const tree = [subagentInfo('agent-live', 'pp-07'), subagentInfo('agent-old', 'pp-05', 'done')]
    const list = () => <SubagentsList tree={tree} now={NOW} onOpen={() => undefined} sessionKey="alpha/orch-remount" />
    const first = render(list())
    fireEvent.click(screen.getByTestId('subagents-rail-done'))
    expect(screen.getByTestId('subagents-rail-done').getAttribute('aria-expanded')).toBe('false')
    first.unmount()
    render(list())
    expect(screen.getByTestId('subagents-rail-done').getAttribute('aria-expanded')).toBe('false')
  })

  it('work in its own Session: «Open Session» opens that Session', () => {
    mount(
      input({
        model: model([{ num: 8, title: '08: Own work' }]),
        snapshot: snapshot([{ num: 8, kind: 'implementing' }]),
        sessions: [session({ sessionId: 'own-8', title: 'Own work session', busy: true, ticket: { epic: 'worfy-memory', num: 8 } })],
      }),
    )
    // A Session bound to a Ticket is that Ticket's row, not a row «Without a Ticket».
    expect(within(work()).queryByTestId('in-work-sessions')).toBeNull()
    fireEvent.click(within(work()).getByTestId('in-work-row'))
    const detail = screen.getByTestId('in-work-detail')
    expect(within(detail).getByText('Own work session, its own Session (in a turn)')).toBeTruthy()
    expect(within(detail).queryByRole('button', { name: 'Open in the Orchestrator' })).toBeNull()
    expect(within(detail).getByRole('button', { name: 'Open Session' }).classList.contains('w-link')).toBe(true)
    fireEvent.click(within(detail).getByRole('button', { name: 'Open Session' }))
    const { view, opened } = useNavigation.getState()
    expect(view).toBe('session')
    expect(opened.alpha).toEqual({ nodeId: 'session:own-8', projectId: 'alpha', external: { sessionId: 'own-8' } })
  })

  it('a Ticket with its own Session and a Subagent of a Wave, beside an unrelated Subagent: «Open Session»', () => {
    mount(
      input({
        model: model([{ num: 9, title: '09: Both' }]),
        snapshot: snapshot([{ num: 9, kind: 'ci' }]),
        subagents: [
          { agentId: 'agent-pp05', name: 'pp-05', ticket: { epic: 'worfy-memory', num: 9 }, running: true },
          { agentId: 'agent-pp06', name: 'pp-06', ticket: { epic: 'worfy-memory', num: 4 }, running: true },
        ],
        sessions: [session({ sessionId: 'own-9', title: 'Own session of 09', busy: true, ticket: { epic: 'worfy-memory', num: 9 } })],
      }),
    )
    fireEvent.click(within(work()).getByTestId('in-work-row'))
    const detail = screen.getByTestId('in-work-detail')
    expect(within(detail).getByText('Own session of 09, its own Session (in a turn)')).toBeTruthy()
    expect(within(detail).getByRole('button', { name: 'Open Session' })).toBeTruthy()
    expect(within(detail).queryByRole('button', { name: 'Open in the Orchestrator' })).toBeNull()
  })

  it('a Ticket without a known Subagent: «Open in the Orchestrator» clears the mark another Ticket left', () => {
    markedSubagent.setState({ agentId: 'agent-pp06' })
    mount(input({ model: model([{ num: 3 }]), snapshot: snapshot([{ num: 3, kind: 'implementing' }]) }))
    fireEvent.click(within(work()).getByTestId('in-work-row'))
    expect(within(screen.getByTestId('in-work-detail')).getByText('No agent seen on it')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open in the Orchestrator' }))
    expect(screen.getByRole('tab', { name: 'Session' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByTestId('subagents-rail-row').filter((row) => row.getAttribute('data-marked') === 'true')).toEqual([])
  })

  it('«← Work» brings the sections back from the details', () => {
    mount(input({ model: model([{ num: 2 }]), snapshot: snapshot([{ num: 2, kind: 'closing' }]) }))
    fireEvent.click(within(work()).getByTestId('in-work-row'))
    expect(screen.queryByTestId('in-work')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to Work' }))
    expect(screen.queryByTestId('in-work-detail')).toBeNull()
    expect(within(work()).getAllByTestId('in-work-row')).toHaveLength(1)
  })

  it('a Project without Epics: «Plan your first epic →» opens the Orchestrator and sends it nothing', async () => {
    mount(input({ model: model([], []), snapshot: snapshot([]) }))
    const button = within(work()).getByRole('button', { name: 'Plan your first epic →' })
    expect(within(work()).queryByTestId('in-work-row')).toBeNull()
    fireEvent.click(button)
    await act(async () => undefined)
    expect(asked.filter((each) => each.channel === 'orchestrator.open')).toEqual([{ channel: 'orchestrator.open', input: { projectId: 'alpha' } }])
    expect(asked.some((each) => each.channel.startsWith('agent.send'))).toBe(false)
  })

  it('a Project with Epics and nothing in work: no section', () => {
    mount(input({ model: model([{ num: 1, state: 'open' }]), snapshot: snapshot([{ num: 1, kind: 'queued' }]) }))
    expect(screen.queryByTestId('in-work')).toBeNull()
  })
})
