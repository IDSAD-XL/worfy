// The sidebar under «All Projects» (worfy-polish ticket 99): the Sessions and the ADRs of every Project of the
// window's Machine, each Project under its name, the open one first; a click on another Project's row opens
// that Project first, then the Session or the ADR. The Projects section's cards say each Project's live state
// («N busy · N need you»: the Asks of its Needs you, worfy-project-panel ticket 09), and the Sessions rail button counts
// the busy Sessions. The live state comes from one answer of main (projectPulse.get), the Asks from main's hub of Asks
// (asks.get, as the Project panel reads them), the other Projects' ADRs from one read each (docs.adrs); here main is a
// stand-in bridge. The real sections are checked against the built app (test/e2e/sidebar-rail.spec.ts).
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ask, AskList } from '../../src/shared/asks/asks'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProjectPulseState } from '../../src/shared/ipc/project-pulse'
import type { ProjectsState } from '../../src/shared/ipc/projects'

const ALPHA = { id: 'alpha-0000000a', name: 'alpha', path: '/projects/alpha', branch: 'main' }
const BETA = { id: 'beta-0000000b', name: 'beta', path: '/projects/beta', branch: 'next' }
const GAMMA = { id: 'gamma-0000000c', name: 'gamma', path: '/projects/gamma', branch: 'main' }
const LIST: ProjectsState = { projects: [ALPHA, BETA, GAMMA], activeId: ALPHA.id, revision: 1 }

const live = (pid: number, sessionId: string, cwd: string, status: 'idle' | 'busy', name?: string) => ({
  pid,
  sessionId,
  cwd,
  status,
  entrypoint: 'cli',
  ...(name === undefined ? {} : { name }),
})
const ALPHA_LIVE = [live(11, 'alpha-live-1', ALPHA.path, 'busy', 'Fix the build')]
const BETA_LIVE = [live(21, 'beta-live-1', BETA.path, 'busy', 'Write the docs'), live(22, 'beta-live-2', `${BETA.path}/.claude/worktrees/07`, 'idle')]
const PULSE: ProjectPulseState = {
  projects: [
    { projectId: ALPHA.id, live: ALPHA_LIVE, busy: 1 },
    { projectId: BETA.id, live: BETA_LIVE, busy: 1 },
    // No live Session: no group of its own in the Sessions section.
    { projectId: GAMMA.id, live: [], busy: 0 },
  ],
}

// The Asks of each Project, as main's hub of Asks answers `asks.get` (worfy-project-panel ticket 09): alpha owes two —
// a question and the pull requests — and has an answer to a Ticket Sent, which is not counted; beta owes one; gamma none.
const ask = (id: string, kind: Ask['kind'], verb: Ask['verb'], text: string, over: Partial<Ask> = {}): Ask => ({
  id,
  kind,
  verb,
  title: id,
  text,
  since: null,
  target: { kind: 'session', sessionId: `${id}-session` },
  answerHere: true,
  sent: null,
  ...over,
})
const ASKS: Record<string, Ask[]> = {
  [ALPHA.id]: [
    ask('question', 'session-question', 'Answer', 'Which branch?'),
    ask('ticket', 'ticket', 'Answer', 'Which API key?', { target: { kind: 'ticket', epic: 'alpha-epic', num: 2 }, sent: { at: 1, state: 'sent' } }),
    ask('pull-requests', 'pull-requests', 'Review', '2 PRs need you', { target: { kind: 'view', view: 'pull-requests' }, answerHere: false }),
  ],
  [BETA.id]: [ask('permission', 'permission', 'Allow', 'Bash: pnpm test')],
  [GAMMA.id]: [],
}
const asksOf = (projectId: string): AskList => ({ projectId, revision: 1, asks: ASKS[projectId] ?? [] })
const adr = (number: string, title: string) => ({ path: `docs/adr/${number}-x.md`, number, title, status: 'accepted', version: `v${number}` })
const ADRS: Record<string, ReturnType<typeof adr>[]> = { [ALPHA.id]: [adr('0001', 'Alpha first')], [BETA.id]: [adr('0001', 'Beta first'), adr('0002', 'Beta second')], [GAMMA.id]: [] }

let asked: { channel: string; input: unknown }[]
let selectRefusal: string | null
/** Whether the Node of beta's first live Session is hidden on beta's Canvas. */
let betaHidden: boolean
/** The live Sessions of alpha's registry answer (claudeHome.*). */
let alphaRegistry: ReturnType<typeof live>[]
/** main's answer of projectPulse.get. */
let pulse: ProjectPulseState
/** main's answer of projects.list. */
let list: ProjectsState

function bridge(): WorfyBridge {
  return {
    invoke: (channel, input) => {
      asked.push({ channel, input })
      const projectId = (input as { projectId?: string } | undefined)?.projectId
      const answers: Record<string, unknown> = {
        'projects.list': list,
        'projectPulse.get': pulse,
        'claudeHome.sessions': { live: alphaRegistry, history: [] },
        'claudeHome.live': { live: alphaRegistry },
        'sessions.views': { views: [] },
        'docs.open': { projectId, handoff: null, adrs: ADRS[projectId ?? ''] ?? [] },
        'docs.adrs': { adrs: ADRS[projectId ?? ''] ?? [] },
        'asks.get': asksOf(projectId ?? ''),
        // What the panel and the conversation ask for while they stand: the answer is not looked at here.
        'orchestrator.open': { projectId, state: 'idle' },
        // The Canvas of beta has the Node of its first live Session.
        'layout.get': {
          projectId,
          layout: { nodes: projectId === BETA.id ? [{ id: 'node-beta-1', kind: 'session', x: 0, y: 0, w: 320, h: 200, hidden: betaHidden, data: { sessionId: 'beta-live-1' } }] : [], viewport: { x: 0, y: 0, zoom: 1 } },
          revision: 1,
        },
      }
      if (channel === 'projects.select') {
        if (selectRefusal !== null) return Promise.resolve({ ok: false, error: selectRefusal })
        return Promise.resolve({ ok: true, value: { ...LIST, activeId: (input as { id: string }).id, revision: 2 } })
      }
      const value = answers[channel]
      return Promise.resolve(value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value })
    },
    on: () => 1,
    off: () => undefined,
  }
}

beforeEach(() => {
  // The stores of useProjects, sidebar-scope and the live state live in modules: fresh ones for each test.
  vi.resetModules()
  localStorage.clear()
  asked = []
  selectRefusal = null
  betaHidden = false
  alphaRegistry = ALPHA_LIVE
  pulse = PULSE
  list = LIST
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge()
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
})

async function mountSection(file: string): Promise<void> {
  const projects = await import('../../src/renderer/projects/useProjects')
  projects.acceptProjectsState(LIST)
  const { default: Section } = (await import(`../../src/renderer/shell/sidebar/${file}.tsx`)) as { default: () => ReactNode }
  render(<Section />)
}

const groups = (testId: string) => screen.getAllByTestId(testId).map((group) => ({ project: group.getAttribute('data-project'), text: group.textContent }))

describe('Sessions under «All Projects»', () => {
  it("shows the open Project's Sessions first, then those of every other Project that has one, each under its name; no «… only» line", async () => {
    await mountSection('SessionsSection')
    const section = screen.getByRole('region', { name: 'Sessions' })
    await waitFor(() => expect(within(section).getAllByTestId('sidebar-session')).toHaveLength(3))
    expect(groups('sidebar-sessions-project').map((group) => group.project)).toEqual([ALPHA.id, BETA.id])
    const [alpha, beta] = screen.getAllByTestId('sidebar-sessions-project')
    if (alpha === undefined || beta === undefined) throw new Error('two groups expected')
    expect(alpha.textContent).toContain('alpha')
    expect(alpha.textContent).toContain('Fix the build')
    expect(within(beta).getAllByTestId('sidebar-session-name').map((row) => row.textContent)).toEqual(['Write the docs', 'Session beta-liv'])
    expect(within(beta).getAllByTestId('sidebar-session').map((row) => row.getAttribute('data-project'))).toEqual([BETA.id, BETA.id])
    expect(within(section).getByTestId('sidebar-sessions-live').textContent).toBe('3 live')
    expect(within(section).getByTestId('sidebar-scope-label').textContent).toBe('All Projects')
    expect(screen.queryByTestId('sidebar-scope-note')).toBeNull()
    // The other Projects come from the one answer of main: no Sessions channel is asked for them.
    expect(asked.filter((call) => call.channel.startsWith('claudeHome.')).map((call) => (call.input as { projectRoot: string }).projectRoot)).not.toContain(BETA.path)
    expect(asked.filter((call) => call.channel === 'projectPulse.get')).toHaveLength(1)
  })

  it('under one Project shows the open one alone, with no name above it', async () => {
    await mountSection('SessionsSection')
    await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(3))
    const scope = await import('../../src/renderer/shell/sidebar-scope')
    act(() => scope.setSidebarScope('project'))
    expect(screen.getAllByTestId('sidebar-session')).toHaveLength(1)
    expect(groups('sidebar-sessions-project')).toEqual([{ project: ALPHA.id, text: expect.not.stringContaining('alpha') as unknown as string }])
  })

  it('a click on a Session of another Project opens that Project, then the Session once its Node is known', async () => {
    await mountSection('SessionsSection')
    await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(3))
    const focus = await import('../../src/renderer/claude-home/focus')
    const request = await import('../../src/renderer/shell/session-request')
    const row = screen.getAllByTestId('sidebar-session').find((each) => each.getAttribute('data-session-id') === 'beta-live-1')
    if (row === undefined) throw new Error('no row of beta')
    await act(async () => {
      fireEvent.click(row)
    })
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: BETA.id }])
    // beta is open now; its section finds the Node in beta's Layout and centres it on the Canvas.
    await waitFor(() => expect(focus.useSessionFocus.getState().request).toMatchObject({ projectId: BETA.id, nodeId: 'node-beta-1' }))
    expect(request.useSessionRequest.getState().request).toBeNull()
  })

  it.each([
    ['drops its request when another Project was picked meanwhile, and says nothing', false],
    ['leaves the request of a later click alone', true],
  ])('a click on a Session of another Project %s (worfy-polish ticket 510)', async (_what, later) => {
    let answer: (value: null) => void = () => undefined
    const opened = new Promise<null>((resolve) => (answer = resolve))
    vi.doMock('../../src/renderer/projects/useProjects', async (importOriginal) => ({ ...(await importOriginal<object>()), openProject: () => opened }))
    try {
      await mountSection('SessionsSection')
      await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(3))
      const { requestSession, useSessionRequest } = await import('../../src/renderer/shell/session-request')
      fireEvent.click(screen.getAllByTestId('sidebar-session').find((each) => each.getAttribute('data-session-id') === 'beta-live-1')!)
      expect(useSessionRequest.getState().request).toMatchObject({ projectId: BETA.id, sessionId: 'beta-live-1' })
      if (later) act(() => requestSession(BETA.id, 'beta-live-2'))
      await act(async () => answer(null))
      expect(useSessionRequest.getState().request?.sessionId).toBe(later ? 'beta-live-2' : undefined)
      expect(screen.queryByRole('alert')).toBeNull()
    } finally {
      vi.doUnmock('../../src/renderer/projects/useProjects')
    }
  })

  it('says why when the other Project could not be opened, and drops the request', async () => {
    selectRefusal = 'the Project folder is gone'
    await mountSection('SessionsSection')
    await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(3))
    const request = await import('../../src/renderer/shell/session-request')
    const row = screen.getAllByTestId('sidebar-session').find((each) => each.getAttribute('data-project') === BETA.id)
    if (row === undefined) throw new Error('no row of beta')
    await act(async () => {
      fireEvent.click(row)
    })
    expect((await screen.findByRole('alert')).textContent).toBe('beta could not be opened: the Project folder is gone')
    expect(request.useSessionRequest.getState().request).toBeNull()
  })

  it('on a read-only screen does not bring back the hidden Node of another Project\'s Session, and says why', async () => {
    const READ_ONLY = 'Read-only: the Linked machine gives this Machine read-only access'
    vi.doMock('../../src/renderer/projects/useProjects', async (importOriginal) => ({ ...(await importOriginal<object>()), useReadOnly: () => READ_ONLY }))
    betaHidden = true
    await mountSection('SessionsSection')
    await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(3))
    const focus = await import('../../src/renderer/claude-home/focus')
    const request = await import('../../src/renderer/shell/session-request')
    const row = screen.getAllByTestId('sidebar-session').find((each) => each.getAttribute('data-session-id') === 'beta-live-1')
    if (row === undefined) throw new Error('no row of beta')
    await act(async () => {
      fireEvent.click(row)
    })
    expect((await screen.findByRole('alert')).textContent).toBe(READ_ONLY)
    expect(request.useSessionRequest.getState().request).toBeNull()
    expect(focus.useSessionFocus.getState().request).toBeNull()
    // Nothing is changed on beta's Canvas: only its Layout is read.
    expect(asked.filter((call) => call.channel.startsWith('layout.') && call.channel !== 'layout.get')).toEqual([])
    vi.doUnmock('../../src/renderer/projects/useProjects')
  })

  it('lists and counts a Session of a Project nested in the open one once: under the nested Project', async () => {
    const INNER = { id: 'inner-0000000d', name: 'inner', path: `${ALPHA.path}/inner`, branch: 'main' }
    const nested = live(12, 'inner-live-1', `${INNER.path}/src`, 'busy', 'Inner work')
    // The open Project's registry answer holds every Session under its folder, the nested Project's too.
    alphaRegistry = [...ALPHA_LIVE, nested]
    pulse = { projects: [...PULSE.projects, { projectId: INNER.id, live: [nested], busy: 1 }] }
    list = { ...LIST, projects: [...LIST.projects, INNER] }
    const projects = await import('../../src/renderer/projects/useProjects')
    projects.acceptProjectsState(list)
    const { default: Section } = await import('../../src/renderer/shell/sidebar/SessionsSection')
    render(<Section />)
    await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(4))
    expect(screen.getAllByTestId('sidebar-session').filter((row) => row.getAttribute('data-session-id') === 'inner-live-1')).toHaveLength(1)
    const own = screen.getAllByTestId('sidebar-sessions-project').find((group) => group.getAttribute('data-project') === ALPHA.id)
    expect(own?.textContent).not.toContain('Inner work')
    expect(screen.getByTestId('sidebar-sessions-live').textContent).toBe('4 live')
    // Under one Project the nested one is not shown apart: its Session stays in the open Project's list.
    const scope = await import('../../src/renderer/shell/sidebar-scope')
    act(() => scope.setSidebarScope('project'))
    expect(screen.getAllByTestId('sidebar-session').map((row) => row.getAttribute('data-session-id'))).toEqual(['alpha-live-1', 'inner-live-1'])
  })

  it('a request older than SESSION_REQUEST_MS is not carried out', async () => {
    const request = await import('../../src/renderer/shell/session-request')
    expect(request.requestLive(1000, 1000 + request.SESSION_REQUEST_MS)).toBe(true)
    expect(request.requestLive(1000, 1001 + request.SESSION_REQUEST_MS)).toBe(false)
  })

  it('counts the busy Sessions of the Projects shown on the rail, in the tone of work; one Project counts its own', async () => {
    await mountSection('SessionsSection')
    const scope = await import('../../src/renderer/shell/sidebar-scope')
    const { result } = renderHook(() => scope.useRailBadge('SessionsSection'))
    await waitFor(() => expect(result.current).toEqual({ tone: 'working', count: 2, label: '2 busy' }))
    act(() => scope.setSidebarScope('project'))
    expect(result.current).toEqual({ tone: 'working', count: 1, label: '1 busy' })
  })
})

describe('ADR under «All Projects»', () => {
  it('reads them again when a collapsed sidebar opens on the section, and not while it is collapsed (worfy-polish ticket 554)', async () => {
    await mountSection('AdrSection')
    const { showSidebarSection } = await import('../../src/renderer/shell/sidebar-scope')
    const { acceptAppSettings } = await import('../../src/renderer/settings/useAppSettings')
    const { defaultAppSettings } = await import('../../src/shared/settings/app-settings')
    const sidebar = (revision: number, normal: boolean) => act(async () => acceptAppSettings({ ...defaultAppSettings(), sidebar: { collapsed: {}, visible: { normal, focus: true } }, revision }))
    const reads = () => asked.filter((call) => call.channel === 'docs.adrs').length
    act(() => showSidebarSection('AdrSection'))
    await screen.findByText('Beta second')
    expect(reads()).toBe(2)
    await sidebar(1, false)
    expect(reads()).toBe(2)
    ADRS[BETA.id]!.push(adr('0003', 'Beta third'))
    try {
      await sidebar(2, true)
      expect(await screen.findByText('Beta third')).toBeTruthy()
      expect(reads()).toBe(4)
    } finally {
      ADRS[BETA.id]!.pop()
    }
  })

  it("reads the other Projects' ADRs once each when the section comes into the panel, and lists them after the open Project's", async () => {
    await mountSection('AdrSection')
    await screen.findByText('Alpha first')
    // Not in the panel yet: nothing is read for the other Projects.
    expect(asked.filter((call) => call.channel === 'docs.adrs')).toEqual([])
    const scope = await import('../../src/renderer/shell/sidebar-scope')
    act(() => scope.showSidebarSection('AdrSection'))
    await screen.findByText('Beta second')
    expect(asked.filter((call) => call.channel === 'docs.adrs').map((call) => call.input)).toEqual([{ projectId: BETA.id }, { projectId: GAMMA.id }])
    // Only the open Project is watched (docs.open); gamma has no ADRs and no group.
    expect(asked.filter((call) => call.channel === 'docs.open').map((call) => call.input)).toEqual([{ projectId: ALPHA.id }])
    expect(groups('sidebar-adr-project').map((group) => group.project)).toEqual([ALPHA.id, BETA.id])
    expect(screen.getByTestId('adr-count').textContent).toBe('3')
    expect(screen.getByTestId('sidebar-scope-label').textContent).toBe('All Projects')
  })

  it('a click on an ADR of another Project opens that Project, then the ADR', async () => {
    await mountSection('AdrSection')
    const scope = await import('../../src/renderer/shell/sidebar-scope')
    act(() => scope.showSidebarSection('AdrSection'))
    const row = (await screen.findByText('Beta second')).closest('button')
    if (row === null) throw new Error('no row')
    expect(row.getAttribute('data-project')).toBe(BETA.id)
    await act(async () => {
      fireEvent.click(row)
    })
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: BETA.id }])
    // beta is open now, and its ADR panel shows the one clicked.
    await waitFor(() => expect(screen.getByTestId('adr-panel').getAttribute('data-path')).toBe('docs/adr/0002-x.md'))
  })

  it('under one Project reads nothing for the others', async () => {
    const scope = await import('../../src/renderer/shell/sidebar-scope')
    scope.setSidebarScope('project')
    scope.showSidebarSection('AdrSection')
    await mountSection('AdrSection')
    await screen.findByText('Alpha first')
    expect(asked.filter((call) => call.channel === 'docs.adrs')).toEqual([])
    expect(groups('sidebar-adr-project').map((group) => group.project)).toEqual([ALPHA.id])
  })
})

describe('Project cards', () => {
  it('says each Project of the window’s Machine in two lines: name and branch, then its live state or «quiet»', async () => {
    await mountSection('ProjectsSection')
    await waitFor(() => expect(screen.getAllByTestId('project-pulse')).toHaveLength(3))
    // alpha's answer to a Ticket is Sent: not counted.
    await waitFor(() => expect(lineOf(ALPHA.id)).toBe('1 busy·2 need you'))
    expect(lineOf(BETA.id)).toBe('1 busy·1 need you')
    expect(lineOf(GAMMA.id)).toBe('quiet')
    // «N PR need you» and «N waits» are gone.
    expect(screen.queryByText(/PR need you|\d waits/)).toBeNull()
    // The open Project's card is the current one.
    const alpha = screen.getAllByTestId('project-row').find((row) => row.getAttribute('data-project-id') === ALPHA.id)
    expect(alpha?.querySelector('button')?.getAttribute('aria-current')).toBe('true')
  })

  it('words the parts as the prototype does, and leaves out what is unknown or zero', async () => {
    const { pulseParts } = await import('../../src/renderer/projects/useProjectPulse')
    expect(pulseParts({ busy: 2 }, 3).map((part) => [part.key, part.text, part.tone])).toEqual([
      ['busy', '2 busy', 'busy'],
      ['need-you', '3 need you', 'needs'],
    ])
    expect(pulseParts({ busy: 0 }, null)).toEqual([])
    expect(pulseParts({ busy: 0 }, 0)).toEqual([])
    expect(pulseParts({ busy: 0 }, 4).map((part) => [part.text, part.tone])).toEqual([['4 need you', 'needs']])
  })

  it('a click on «N need you» opens the conversation of that Project’s Orchestrator with the panel on Work', async () => {
    const tab = await import('../../src/renderer/project-panel/tab')
    const navigation = await import('../../src/renderer/session/navigation')
    tab.chooseTab(BETA.id, 'context')
    navigation.useNavigation.setState({ view: 'canvas', opened: { [BETA.id]: { nodeId: 'node-beta-1', projectId: BETA.id } } })
    await mountSection('ProjectsSection')
    await waitFor(() => expect(lineOf(BETA.id)).toBe('1 busy·1 need you'))
    await act(async () => {
      fireEvent.click(partOf(BETA.id, 'need-you'))
    })
    await waitFor(() => expect(asked.filter((call) => call.channel === 'orchestrator.open').map((call) => call.input)).toEqual([{ projectId: BETA.id }]))
    // beta is opened first, then its Orchestrator: the Session view with no other Session of beta opened.
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: BETA.id }])
    expect(asked.findIndex((call) => call.channel === 'projects.select')).toBeLessThan(asked.findIndex((call) => call.channel === 'orchestrator.open'))
    expect(navigation.useNavigation.getState().view).toBe('session')
    expect(navigation.useNavigation.getState().opened[BETA.id]).toBeUndefined()
    expect(tab.shownTabs.getState().byProject[BETA.id]).toBe('work')
  })

  it('a click on «N need you» of a Project that could not be opened says why and opens no Orchestrator', async () => {
    selectRefusal = 'the Project folder is gone'
    const tab = await import('../../src/renderer/project-panel/tab')
    const navigation = await import('../../src/renderer/session/navigation')
    tab.chooseTab(BETA.id, 'context')
    navigation.useNavigation.setState({ view: 'canvas', opened: {} })
    await mountSection('ProjectsSection')
    await waitFor(() => expect(lineOf(BETA.id)).toBe('1 busy·1 need you'))
    await act(async () => {
      fireEvent.click(partOf(BETA.id, 'need-you'))
    })
    expect((await screen.findByRole('alert')).textContent).toContain('the Project folder is gone')
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: BETA.id }])
    expect(asked.filter((call) => call.channel === 'orchestrator.open')).toEqual([])
    expect(navigation.useNavigation.getState().view).toBe('canvas')
    expect(tab.shownTabs.getState().byProject[BETA.id]).not.toBe('work')
  })

  it('a click on «N need you» opens no conversation and says nothing when another Project was picked meanwhile (worfy-polish ticket 510)', async () => {
    vi.doMock('../../src/renderer/projects/useProjects', async (importOriginal) => ({ ...(await importOriginal<object>()), openProject: () => Promise.resolve(null) }))
    try {
      const navigation = await import('../../src/renderer/session/navigation')
      navigation.useNavigation.setState({ view: 'canvas', opened: {} })
      await mountSection('ProjectsSection')
      await waitFor(() => expect(lineOf(BETA.id)).toBe('1 busy·1 need you'))
      await act(async () => {
        fireEvent.click(partOf(BETA.id, 'need-you'))
      })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(asked.filter((call) => call.channel === 'orchestrator.open')).toEqual([])
      expect(navigation.useNavigation.getState().view).toBe('canvas')
    } finally {
      vi.doUnmock('../../src/renderer/projects/useProjects')
    }
  })

  it('a click elsewhere on the card only opens the Project, as before', async () => {
    const navigation = await import('../../src/renderer/session/navigation')
    navigation.useNavigation.setState({ view: 'canvas' })
    await mountSection('ProjectsSection')
    await waitFor(() => expect(lineOf(BETA.id)).toBe('1 busy·1 need you'))
    await act(async () => {
      fireEvent.click(partOf(BETA.id, 'busy'))
    })
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: BETA.id }])
    expect(asked.filter((call) => call.channel === 'orchestrator.open')).toEqual([])
    expect(navigation.useNavigation.getState().view).toBe('canvas')
  })

  it('shows on the card the number the tab Work of the Project panel shows, for one list of Asks', async () => {
    await mountSection('ProjectsSection')
    const { ProjectPanel } = await import('../../src/renderer/project-panel/ProjectPanel')
    render(<ProjectPanel blocks={[]} projectId={ALPHA.id} nodeId="orchestrator-alpha" sessionId="orchestrator-alpha" claudeSessionId={undefined} workSections={[]} />)
    const work = await screen.findByRole('tab', { name: /^Work, \d+ need you$/ })
    const card = partOf(ALPHA.id, 'need-you').textContent ?? ''
    expect(work.getAttribute('aria-label')).toBe('Work, 2 need you')
    expect(card).toBe('2 need you')
    // A new list of alpha reaches both at once.
    const store = await import('../../src/renderer/project-panel/asks-store')
    act(() => store.acceptAskList({ projectId: ALPHA.id, revision: 2, asks: [ASKS[ALPHA.id]![0]!] }))
    expect(screen.getByRole('tab', { name: 'Work, 1 need you' })).toBeTruthy()
    expect(partOf(ALPHA.id, 'need-you').textContent).toBe('1 need you')
  })
})

// worfy-polish ticket 510: a click on a row of the Project on screen, while main is still asked for another one, picks
// the one on screen again; otherwise the other would take the screen a moment later.
describe('a row of the open Project while another Project is on its way', () => {
  it('a Session opens in its own Project, which is picked again', async () => {
    await mountSection('SessionsSection')
    await waitFor(() => expect(screen.getAllByTestId('sidebar-session')).toHaveLength(3))
    const { startPick } = await import('../../src/renderer/projects/switch-hold')
    const { useSessionRequest } = await import('../../src/renderer/shell/session-request')
    const row = () => screen.getAllByTestId('sidebar-session').find((each) => each.getAttribute('data-session-id') === 'alpha-live-1')!
    await act(async () => void fireEvent.click(row()))
    expect(asked.some((call) => call.channel === 'projects.select')).toBe(false)
    expect(useSessionRequest.getState().request).toBeNull()
    startPick(BETA.id, new Promise(() => undefined))
    act(() => void fireEvent.click(row()))
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: ALPHA.id }])
    expect(useSessionRequest.getState().request).toMatchObject({ projectId: ALPHA.id, sessionId: 'alpha-live-1' })
  })

  it('an ADR opens in its own Project, which is picked again', async () => {
    await mountSection('AdrSection')
    const row = await waitFor(() => screen.getByText('Alpha first'))
    const { startPick } = await import('../../src/renderer/projects/switch-hold')
    startPick(BETA.id, new Promise(() => undefined))
    await act(async () => void fireEvent.click(row))
    expect(asked.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: ALPHA.id }])
    expect(await screen.findByTestId('adr-panel')).toBeTruthy()
  })
})

function cardOf(id: string): HTMLElement {
  const row = screen.getAllByTestId('project-row').find((each) => each.getAttribute('data-project-id') === id)
  if (row === undefined) throw new Error(`no card of ${id}`)
  return row
}

const lineOf = (id: string): string | null | undefined => cardOf(id).querySelector('[data-testid="project-pulse"]')?.textContent

function partOf(id: string, key: string): HTMLElement {
  const part = cardOf(id).querySelector<HTMLElement>(`[data-pulse="${key}"]`)
  if (part === null) throw new Error(`no part ${key} on the card of ${id}`)
  return part
}
