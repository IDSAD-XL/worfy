// The View buttons in their three zones (worfy-layout ticket 04; spec, the section on one button in three looks, Seam 3): the
// header, the block of the rail under a line and the left of the footer draw the buttons the layout puts there, in its
// order; the button of the view on screen is pressed in any zone; the badges count the Asks of main's hub (worfy-project-panel
// ticket 09) — Acceptance and Schedules of every Project, Pull requests of the open one — and the Pipeline's dot its board; a zone
// without buttons draws nothing; with no rail on screen the rail's buttons stand at the end of the header; in focus
// mode the rail's and the footer's buttons are inert. Ticket 05 moves a button with its menu and keys, ticket 06 with a
// drag: native drag events with a stub of DataTransfer, as test/unit/queue-list.test.tsx sends them.
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { openRunHistory, asks, projectList, asked, tickets } = vi.hoisted(() => ({
  openRunHistory: vi.fn(() => Promise.resolve()),
  /** The Asks of each Project, by Project id, as the window holds main's lists. */
  asks: { value: {} as Record<string, Ask[]> },
  /** The Projects of the window's Machine; none unless a test sets them. */
  projectList: { value: undefined as ProjectsState | undefined },
  /** The Projects whose Asks a badge read. */
  asked: new Set<string>(),
  tickets: { value: [] as { kind: string; blocked: unknown; waits: string | null }[] },
}))
vi.mock('../../src/renderer/flight-recorder/open', () => ({ openRunHistory }))
// The source of the badges of Acceptance, Schedules and Pull requests: the window's lists of Asks.
vi.mock('../../src/renderer/project-panel/asks-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/project-panel/asks-store')>()),
  useAsksOf: (ids: readonly string[]) =>
    ids.map((id) => {
      asked.add(id)
      return { projectId: id, revision: 1, asks: asks.value[id] ?? [] }
    }),
}))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => projectList.value,
}))
// The source the Pipeline view reads: its dot counts from it, not from the section.
vi.mock('../../src/renderer/pipeline/usePipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/pipeline/usePipeline')>()),
  usePipeline: () => ({ snapshot: tickets.value.length === 0 ? undefined : { tickets: tickets.value }, error: undefined }),
}))
// Main as the store answers a patch of the layout (ticket 05): a whole layout is kept, `null` takes the field away; the
// answer comes later, as over IPC.
const { patches, revision, inFocus } = vi.hoisted(() => ({ patches: [] as unknown[], revision: { value: 1_000 }, inFocus: { visible: true } }))
vi.mock('../../src/renderer/settings/useAppSettings', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/renderer/settings/useAppSettings')>()
  const { defaultAppSettings: fresh } = await import('../../src/shared/settings/app-settings')
  return {
    ...real,
    setAppSettings: (patch: { viewButtons?: ViewButtons | null }) => {
      patches.push(patch)
      return Promise.resolve().then(() => {
        revision.value += 1
        const { viewButtons } = patch
        real.acceptAppSettings({ ...fresh(), sidebar: { collapsed: {}, visible: { normal: true, focus: inFocus.visible } }, revision: revision.value, ...(viewButtons === null || viewButtons === undefined ? {} : { viewButtons }) })
        return undefined
      })
    },
  }
})

import type { Ask } from '../../src/shared/asks/asks'
import type { ProjectsState } from '../../src/shared/ipc/projects'
import { VIEW_BUTTON_IDS, type ViewButtons } from '../../src/shared/layout/view-buttons'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import type { Ticket } from '../../src/shared/workflow/types'
import { setFocusActive } from '../../src/renderer/focus/focus-state'
import { acceptAppSettings } from '../../src/renderer/settings/useAppSettings'
import { AppShell } from '../../src/renderer/shell/AppShell'
import { Footer } from '../../src/renderer/shell/footer/Footer'
import { SidebarView } from '../../src/renderer/shell/Sidebar'
import { ToolbarView, type ShellView } from '../../src/renderer/shell/Toolbar'
import type { ViewSwitch } from '../../src/renderer/shell/ViewZone'

const PROJECT = { id: 'auberge-00000001', name: 'auberge', branch: 'main' }
/** A second Project of the Machine, not the open one. */
const OTHER = { id: 'bastide-00000002', name: 'bastide', branch: 'main' }

/** An Ask of a view, as asksOf (src/shared/asks/asks.ts) words it. */
function viewAsk(kind: 'checks' | 'pull-requests' | 'schedule-accept' | 'schedule-paused', text: string, id: string = kind): Ask {
  const view = kind === 'checks' ? 'acceptance' : kind === 'pull-requests' ? 'pull-requests' : 'schedules'
  const verb = kind === 'checks' ? 'Accept' : kind === 'schedule-paused' ? 'Resume' : 'Review'
  return { id, kind, verb, title: id, text, since: null, target: { kind: 'view', view }, answerHere: kind === 'schedule-paused', sent: null }
}

/** The two Projects of the Machine, PROJECT open, and `count` checks Ready to check in PROJECT. */
function ready(count: number): void {
  projectList.value = { projects: [{ ...PROJECT, path: '/repos/auberge' }, { ...OTHER, path: '/repos/bastide' }], activeId: PROJECT.id, revision: 1 }
  asks.value = { ...asks.value, [PROJECT.id]: [viewAsk('checks', `${count} ${count === 1 ? 'check is' : 'checks are'} ready`)] }
}

const names = (group: HTMLElement) => within(group).getAllByRole('button').map((button) => button.getAttribute('aria-label'))
const header = () => within(screen.getByRole('banner')).getByRole('group', { name: 'View' })
const rail = () => within(screen.getByRole('navigation', { name: 'Sidebar' })).getByRole('group', { name: 'Views' })
const footer = () => within(screen.getByRole('contentinfo', { name: 'Footer' })).getByRole('group', { name: 'Views' })
const pressed = () => screen.getAllByRole('button').filter((button) => button.dataset.viewButton !== undefined && button.getAttribute('aria-pressed') === 'true')

function sendSettings(viewButtons?: ViewButtons): void {
  revision.value += 1
  act(() => acceptAppSettings({ ...defaultAppSettings(), sidebar: { collapsed: {}, visible: { normal: true, focus: inFocus.visible } }, revision: revision.value, ...(viewButtons === undefined ? {} : { viewButtons }) }))
}
function useLayout(viewButtons: ViewButtons | undefined): void {
  sendSettings(viewButtons)
}

function views(over: Partial<ViewSwitch> = {}): ViewSwitch {
  return { layout: { header: ['canvas', 'session'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'history', 'schedules'] }, view: 'canvas', project: PROJECT, onViewChange: () => {}, ...over }
}

/** Focus mode with the sidebar hidden whole: the one place without a rail (worfy-polish ticket 554). */
function hideWhole(): void {
  inFocus.visible = false
  sendSettings()
  act(() => setFocusActive(true))
  expect(screen.queryByRole('navigation', { name: 'Sidebar' })).toBeNull()
}

beforeEach(() => {
  inFocus.visible = true
  useLayout(undefined)
})

afterEach(() => {
  cleanup()
  act(() => setFocusActive(false))
  asks.value = {}
  projectList.value = undefined
  asked.clear()
  tickets.value = []
  openRunHistory.mockClear()
  patches.length = 0
})

describe('the default layout', () => {
  it('puts Canvas and Session in the header, Pull requests and Acceptance on the rail, Pipeline, Runs and Schedules in the footer', () => {
    render(<AppShell />)
    expect(names(header())).toEqual(['Canvas', 'Session'])
    expect(names(rail())).toEqual(['Pull requests', 'Jira', 'Acceptance'])
    expect(names(footer())).toEqual(['Pipeline', 'Runs', 'Schedules'])
  })

  it('draws the rail block outside the tablist of the sections, after it: a press switches the main area, not the panel', () => {
    render(<AppShell />)
    const tablist = screen.getByRole('tablist', { name: 'Sidebar sections' })
    expect(tablist.contains(rail())).toBe(false)
    expect(tablist.compareDocumentPosition(rail()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(within(rail()).getByRole('button', { name: 'Acceptance' }))
    expect(screen.getByRole('main', { name: 'Acceptance' })).toBeTruthy()
  })
})

describe('a layout the person made', () => {
  it('draws each zone in the order the layout says, and follows a change of it', () => {
    useLayout({ header: ['history', 'canvas'], rail: ['session'], footer: ['acceptance', 'pull-requests', 'pipeline'] })
    render(<AppShell project={PROJECT} />)
    expect(names(header())).toEqual(['Runs', 'Canvas'])
    expect(names(rail())).toEqual(['Session'])
    expect(names(footer())).toEqual(['Acceptance', 'Pull requests', 'Pipeline'])
    useLayout({ header: ['canvas'], rail: ['session', 'history'], footer: ['acceptance', 'pull-requests', 'pipeline'] })
    expect(names(header())).toEqual(['Canvas'])
    expect(names(rail())).toEqual(['Session', 'Runs'])
  })

  it('draws no group for an empty zone: the header keeps the Project title', () => {
    useLayout({ header: [], rail: [], footer: ['canvas', 'session', 'pipeline', 'history', 'pull-requests', 'acceptance'] })
    render(<AppShell project={PROJECT} />)
    expect(within(screen.getByRole('banner')).queryByRole('group', { name: 'View' })).toBeNull()
    expect(within(screen.getByRole('banner')).getByText('auberge')).toBeTruthy()
    expect(within(screen.getByRole('navigation', { name: 'Sidebar' })).queryByRole('group', { name: 'Views' })).toBeNull()
    expect(names(footer())).toHaveLength(6)
    useLayout({ header: ['canvas', 'session', 'pipeline', 'history', 'pull-requests', 'acceptance'], rail: [], footer: [] })
    expect(within(screen.getByRole('contentinfo', { name: 'Footer' })).queryByRole('group', { name: 'Views' })).toBeNull()
  })

  // Every count there can be: a button added later never falls out of the rule.
  it.each(VIEW_BUTTON_IDS.map((_, n) => n + 1))('marks the header that holds four buttons or more, whose labels give way at 1400 px (shell.css): %i', (count) => {
    useLayout({ header: VIEW_BUTTON_IDS.slice(0, count), rail: [], footer: VIEW_BUTTON_IDS.slice(count) })
    render(<AppShell project={PROJECT} />)
    expect(header().dataset.many).toBe(count >= 4 ? 'true' : undefined)
  })

  it('the rule of the stylesheet goes by that mark, not by a list of counts', () => {
    const css = readFileSync(join(__dirname, '../../src/renderer/shell/shell.css'), 'utf8')
    expect(css).toContain(".w-view-zone--header[data-many='true'] .w-segmented__label")
    expect(css).not.toContain('data-count')
  })
})

describe('the pressed button', () => {
  it.each<[ShellView, string]>([
    ['session', 'Session'],
    ['acceptance', 'Acceptance'],
    ['schedules', 'Schedules'],
    ['history', 'Runs'],
  ])('is the one of the view on screen, %s, in whatever zone it stands', (view, name) => {
    render(<AppShell project={PROJECT} view={view} />)
    expect(pressed().map((button) => button.getAttribute('aria-label'))).toEqual([name])
  })

  it('is none on a view without a button (a Code story)', () => {
    render(<AppShell project={PROJECT} view="story" />)
    expect(pressed()).toEqual([])
  })

  it('opens its view from any zone: Runs in the footer opens the Run history of the open Project', () => {
    const onViewChange = vi.fn()
    render(<AppShell project={PROJECT} onViewChange={onViewChange} />)
    fireEvent.click(within(footer()).getByRole('button', { name: 'Runs' }))
    expect(openRunHistory).toHaveBeenCalledWith(PROJECT.id)
    fireEvent.click(within(footer()).getByRole('button', { name: 'Pipeline' }))
    expect(onViewChange).toHaveBeenLastCalledWith('pipeline')
  })
})

describe('the three looks', () => {
  it('the header shows icon and label, the footer icon and label, the rail the icon alone with the «window» mark', () => {
    render(<AppShell project={PROJECT} />)
    const session = within(header()).getByRole('button', { name: 'Session' })
    expect(session.textContent).toBe('Session')
    expect(session.querySelector('svg')).not.toBeNull()
    expect(within(session).queryByTestId('view-button-window')).toBeNull()
    const runs = within(footer()).getByRole('button', { name: 'Runs' })
    expect(runs.textContent).toBe('Runs')
    expect(runs.title).toBe('Run history')
    expect(within(runs).queryByTestId('view-button-window')).toBeNull()
    const acceptance = within(rail()).getByRole('button', { name: 'Acceptance' })
    expect(acceptance.textContent).toBe('')
    expect(within(acceptance).getByTestId('view-button-window')).toBeTruthy()
    // The rail's tooltip is the kit's, on the right: a screen reader hears it as the description.
    expect(acceptance.getAttribute('aria-description')).toBe('Checks that wait for you')
  })

  it('an inactive button (no Project) is inactive in every zone, its tooltip says why, and a press opens nothing', () => {
    useLayout({ header: ['canvas', 'history'], rail: ['pull-requests'], footer: ['session', 'pipeline', 'acceptance'] })
    const onViewChange = vi.fn()
    render(<AppShell onViewChange={onViewChange} />)
    // `aria-disabled`, not native `disabled`: Chromium starts no drag on a disabled button (ticket 06).
    const runs = within(header()).getByRole('button', { name: 'Runs' }) as HTMLButtonElement
    expect(runs.getAttribute('aria-disabled')).toBe('true')
    expect(runs.disabled).toBe(false)
    expect(runs.title).toBe('Open a Project to see its Runs')
    fireEvent.click(runs)
    expect(openRunHistory).not.toHaveBeenCalled()
    const pulls = within(rail()).getByRole('button', { name: 'Pull requests' }) as HTMLButtonElement
    expect(pulls.getAttribute('aria-disabled')).toBe('true')
    expect(pulls.title).toBe('Open a Project to see its pull requests')
    fireEvent.click(pulls)
    expect(onViewChange).not.toHaveBeenCalled()
    expect(runs.getAttribute('aria-pressed')).toBe('false')
    useLayout({ header: ['canvas'], rail: ['pull-requests'], footer: ['session', 'pipeline', 'acceptance', 'history'] })
    const inFooter = within(footer()).getByRole('button', { name: 'Runs' }) as HTMLButtonElement
    expect(inFooter.getAttribute('aria-disabled')).toBe('true')
    expect(inFooter.title).toBe('Open a Project to see its Runs')
    expect(within(header()).getByRole('button', { name: 'Canvas' }).getAttribute('aria-disabled')).toBeNull()
  })
})

describe('the badges', () => {
  it('Acceptance carries its count in the header and in the footer', () => {
    ready(2)
    useLayout({ header: ['canvas', 'acceptance'], rail: [], footer: ['session', 'pipeline', 'history', 'pull-requests'] })
    render(<AppShell project={PROJECT} />)
    expect(within(header()).getByTestId('acceptance-tab-count').textContent).toBe('2')
    useLayout({ header: ['canvas'], rail: [], footer: ['session', 'pipeline', 'history', 'pull-requests', 'acceptance'] })
    expect(within(footer()).getByTestId('acceptance-tab-count').textContent).toBe('2')
    expect(within(footer()).getByRole('button', { name: 'Acceptance' }).getAttribute('aria-description')).toBe('2 checks ready to check')
  })

  it('reads the number of the Ask of the pull requests and of Ready to check in asksOf’s own words; any other Ask is one', async () => {
    const { asksOf } = await import('../../src/shared/asks/asks')
    const { askCount } = await import('../../src/renderer/shell/views')
    const made = asksOf({
      now: 0,
      sessions: [],
      autopilot: null,
      dismissedRuns: [],
      tickets: [],
      ticketAnswers: [],
      pullRequests: [{ group: 'needs-review', rows: [{}, {}] }, { group: 'needs-fix', rows: [{}, {}, {}] }],
      readyToCheck: Array.from({ length: 12 }, () => ({ kind: 'ticket' }) as never),
      schedules: [],
    })
    expect(made.map((each) => [each.kind, askCount(each)])).toEqual([
      ['pull-requests', 5],
      ['checks', 12],
    ])
    expect(askCount(viewAsk('schedule-accept', 'Not accepted yet'))).toBe(1)
  })

  it('Acceptance counts the check of a Ticket that asks a question too, not the question (worfy-polish ticket 565)', async () => {
    const { acceptanceQueue } = await import('../../src/shared/acceptance/queue')
    const { asksOf, needYouCount } = await import('../../src/shared/asks/asks')
    const check = { index: 1, text: 'The list opens', checked: false, manual: true, needs: null, evidence: [], errors: [], line: 9, state: 'not-verified', reason: 'no evidence' }
    const both = { epic: 'shop', num: 4, slug: 't', title: 'T', statusRaw: 'blocked', state: 'blocked', statusAt: null, waits: 'owner', blockedReason: null, question: 'Which store?', pr: null, evidence: [check] } as unknown as Ticket
    const readyToCheck = acceptanceQueue([{ projectId: PROJECT.id, name: 'p', model: { tickets: [both] } }], { now: 0 }).find(({ group }) => group === 'ready')!.rows
    const made = asksOf({ now: 0, sessions: [], autopilot: null, dismissedRuns: [], tickets: [both], ticketAnswers: [], pullRequests: null, readyToCheck, schedules: [] })
    expect(needYouCount(made)).toBe(2)
    ready(1)
    asks.value = { [PROJECT.id]: made }
    useLayout({ header: ['canvas', 'acceptance'], rail: [], footer: ['session', 'pipeline', 'history', 'pull-requests'] })
    render(<AppShell project={PROJECT} />)
    expect(within(header()).getByTestId('acceptance-tab-count').textContent).toBe('1')
  })

  it('Acceptance and Schedules count the Asks of every Project, Pull requests those of the open one', () => {
    ready(2)
    asks.value = {
      [PROJECT.id]: [viewAsk('pull-requests', '3 PRs need you'), viewAsk('schedule-accept', 'Not accepted yet', 'schedule:a:accept'), viewAsk('checks', '2 checks are ready')],
      [OTHER.id]: [viewAsk('pull-requests', '5 PRs need you'), viewAsk('schedule-paused', 'Paused after 3 failed runs', 'schedule:b:paused'), viewAsk('schedule-accept', 'Changed since the last Accept', 'schedule:c:accept'), viewAsk('checks', '1 check is ready')],
    }
    useLayout({ header: ['canvas', 'acceptance', 'schedules', 'pull-requests'], rail: [], footer: ['session', 'pipeline', 'history'] })
    render(<AppShell project={PROJECT} />)
    expect(within(header()).getByTestId('acceptance-tab-count').textContent).toBe('3')
    expect(within(header()).getByRole('button', { name: 'Acceptance' }).getAttribute('aria-description')).toBe('3 checks ready to check')
    const schedules = within(header()).getByRole('button', { name: 'Schedules' })
    expect(within(schedules).getByTestId('view-button-badge').textContent).toBe('3')
    expect(schedules.getAttribute('aria-description')).toBe('3 Schedules need you')
    const pulls = within(header()).getByRole('button', { name: 'Pull requests' })
    expect(within(pulls).getByTestId('view-button-badge').textContent).toBe('3')
    expect(pulls.getAttribute('aria-description')).toBe('3 pull requests need you')
    expect([...asked].sort()).toEqual([OTHER.id, PROJECT.id].sort())
    // Another Project opened: Pull requests counts its own, the others stay.
    projectList.value = { ...projectList.value!, activeId: OTHER.id }
    useLayout({ header: ['canvas', 'acceptance', 'schedules', 'pull-requests'], rail: [], footer: ['session', 'pipeline', 'history'] })
    expect(within(within(header()).getByRole('button', { name: 'Pull requests' })).getByTestId('view-button-badge').textContent).toBe('5')
    expect(within(header()).getByTestId('acceptance-tab-count').textContent).toBe('3')
    // No Ask of a kind: no badge.
    asks.value = { [PROJECT.id]: [viewAsk('checks', '1 check is ready')] }
    useLayout({ header: ['canvas', 'acceptance', 'schedules', 'pull-requests'], rail: [], footer: ['session', 'pipeline', 'history'] })
    expect(within(within(header()).getByRole('button', { name: 'Schedules' })).queryByTestId('view-button-badge')).toBeNull()
    expect(within(within(header()).getByRole('button', { name: 'Pull requests' })).queryByTestId('view-button-badge')).toBeNull()
    expect(within(header()).getByTestId('acceptance-tab-count').textContent).toBe('1')
  })

  it('Pull requests counts the pull requests that need you, Pipeline has a dot while a Ticket waits for a person, in the footer and in the header', () => {
    ready(0)
    asks.value = { [PROJECT.id]: [viewAsk('pull-requests', '3 PRs need you')] }
    tickets.value = [
      { kind: 'implementing', blocked: null, waits: 'owner' },
      { kind: 'done', blocked: { reason: 'old' }, waits: null },
    ]
    useLayout({ header: ['canvas', 'pull-requests'], rail: [], footer: ['session', 'pipeline', 'history', 'acceptance'] })
    render(<AppShell project={PROJECT} />)
    const pulls = within(header()).getByRole('button', { name: 'Pull requests' })
    expect(within(pulls).getByTestId('view-button-badge').textContent).toBe('3')
    expect(pulls.getAttribute('aria-description')).toBe('3 pull requests need you')
    const pipeline = within(footer()).getByRole('button', { name: 'Pipeline' })
    expect(within(pipeline).getByTestId('view-button-badge').textContent).toBe('')
    expect(pipeline.getAttribute('aria-description')).toBe('1 Ticket waits')
    // An agent's Ticket calls nobody: no dot.
    tickets.value = [{ kind: 'implementing', blocked: null, waits: 'agent' }]
    useLayout({ header: ['canvas', 'pipeline'], rail: [], footer: ['session', 'pull-requests', 'history', 'acceptance'] })
    expect(within(within(header()).getByRole('button', { name: 'Pipeline' })).queryByTestId('view-button-badge')).toBeNull()
    expect(within(within(footer()).getByRole('button', { name: 'Pull requests' })).getByTestId('view-button-badge').textContent).toBe('3')
  })

  it('on the rail a View button has no badge while its namesake section stands there with its own', () => {
    ready(2)
    render(<SidebarView sections={[{ id: 'AcceptanceSection', order: 15, Component: () => null, rail: { title: 'Acceptance', end: false, start: true } }]} views={views()} />)
    expect(within(rail()).queryByTestId('acceptance-tab-count')).toBeNull()
  })

  it('on the rail a View button without a namesake section shows its badge, in the look of the rail', () => {
    ready(3)
    render(<SidebarView sections={[]} views={views()} />)
    const count = within(rail()).getByTestId('acceptance-tab-count')
    expect(count.textContent).toBe('3')
    expect(count.classList.contains('w-sidebar__rail-count')).toBe(true)
  })

  it('collapsed, the sidebar keeps the View buttons on its rail; the header has no copy of them (worfy-polish ticket 554)', () => {
    render(<AppShell project={PROJECT} />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(names(rail())).toEqual(['Pull requests', 'Jira', 'Acceptance'])
    expect(names(header())).toEqual(['Canvas', 'Session'])
    expect(header().querySelector('.w-view-zone__line')).toBeNull()
    expect(document.querySelectorAll('[data-view-button="acceptance"]')).toHaveLength(1)
    fireEvent.click(within(rail()).getByRole('button', { name: 'Acceptance' }))
    expect(pressed().map((button) => button.dataset.viewButton)).toEqual(['acceptance'])
    // The choice is kept for the next case (sidebar-visibility.ts): back as it was.
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
  })

  it('with the sidebar hidden whole, the rail buttons stand at the end of the header after a line, with their badges', () => {
    ready(1)
    render(<AppShell project={PROJECT} />)
    hideWhole()
    expect(names(header())).toEqual(['Canvas', 'Session', 'Pull requests', 'Jira', 'Acceptance'])
    expect(header().querySelector('.w-view-zone__line')).not.toBeNull()
    expect(within(header()).getByTestId('acceptance-tab-count').textContent).toBe('1')
    expect(within(header()).queryByTestId('view-button-window')).toBeNull()
    act(() => setFocusActive(false))
    expect(names(rail())).toEqual(['Pull requests', 'Jira', 'Acceptance'])
  })
})

describe('focus mode', () => {
  it('makes the View buttons of the rail and the footer inert, and only them: the rest of the footer stays usable', () => {
    render(<AppShell project={PROJECT} />)
    expect(rail().closest('[inert]')).toBeNull()
    expect(footer().closest('[inert]')).toBeNull()
    act(() => setFocusActive(true))
    // Focus mode keeps a sidebar choice of its own (sidebar-visibility.ts): shown, its rail block is inert.
    expect(rail().hasAttribute('inert')).toBe(true)
    expect(footer().hasAttribute('inert')).toBe(true)
    // The version chip stands next to the group, not in it (footer/Footer.tsx).
    expect(screen.getByRole('contentinfo', { name: 'Footer' }).closest('[inert]')).toBeNull()
    act(() => setFocusActive(false))
    expect(footer().hasAttribute('inert')).toBe(false)
  })
})

describe('the menu of a View button (ticket 05)', () => {
  const menu = () => screen.getByRole('menu', { name: /View button$/ })
  const item = (name: string) => within(menu()).getByRole('menuitemradio', { name })
  const reset = () => within(menu()).getByRole('menuitem', { name: 'Reset layout' })
  const viewButton = (id: string) => document.querySelector<HTMLButtonElement>(`[data-view-button="${id}"]`)
  const answered = () => act(async () => {})

  it('opens on a right click: Move to Header, Sidebar or Footer with the current zone checked and inactive, a line, Reset layout inactive at the default', () => {
    render(<AppShell project={PROJECT} />)
    fireEvent.contextMenu(within(footer()).getByRole('button', { name: 'Runs' }), { clientX: 40, clientY: 700 })
    expect(menu().getAttribute('aria-label')).toBe('Runs View button')
    expect(within(menu()).getByRole('group', { name: 'Move to' })).toBeTruthy()
    expect(within(menu()).getAllByRole('menuitemradio').map((each) => each.textContent)).toEqual(['Header', 'Sidebar', 'Footer'])
    expect(item('Footer').getAttribute('aria-checked')).toBe('true')
    expect(item('Footer').getAttribute('aria-disabled')).toBe('true')
    expect(item('Header').getAttribute('aria-disabled')).toBeNull()
    expect(within(menu()).getByRole('separator')).toBeTruthy()
    expect(reset().getAttribute('aria-disabled')).toBe('true')
  })

  it('Move to puts the button at the end of that zone with one settings patch, and the focus goes to it there', async () => {
    render(<AppShell project={PROJECT} />)
    fireEvent.contextMenu(within(footer()).getByRole('button', { name: 'Runs' }), { clientX: 40, clientY: 700 })
    fireEvent.click(item('Header'))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(patches).toEqual([{ viewButtons: { header: ['canvas', 'session', 'history'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'schedules'] } }])
    await answered()
    expect(names(header())).toEqual(['Canvas', 'Session', 'Runs'])
    expect(names(footer())).toEqual(['Pipeline', 'Schedules'])
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'Runs' }))
  })

  it('opens with Shift+F10 on the focused button; Reset layout takes the field away, and every zone is the default again', async () => {
    useLayout({ header: ['canvas'], rail: ['session', 'pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'history', 'schedules'] })
    render(<AppShell project={PROJECT} />)
    const session = within(rail()).getByRole('button', { name: 'Session' })
    session.focus()
    fireEvent.keyDown(session, { key: 'F10', shiftKey: true })
    expect(item('Sidebar').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement?.getAttribute('role')).toBe('menuitemradio')
    expect(reset().getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(reset())
    expect(patches).toEqual([{ viewButtons: null }])
    await answered()
    expect(names(header())).toEqual(['Canvas', 'Session'])
    expect(names(rail())).toEqual(['Pull requests', 'Jira', 'Acceptance'])
    expect(document.activeElement).toBe(viewButton('session'))
  })

  it('in a collapsed sidebar Move to Sidebar puts the button at the end of the rail, where it stands at once, focused; its menu moves it back (worfy-polish ticket 554)', async () => {
    render(<AppShell project={PROJECT} />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    fireEvent.contextMenu(within(header()).getByRole('button', { name: 'Canvas' }), { clientX: 80, clientY: 20 })
    fireEvent.click(item('Sidebar'))
    await answered()
    expect(names(rail())).toEqual(['Pull requests', 'Jira', 'Acceptance', 'Canvas'])
    expect(names(header())).toEqual(['Session'])
    expect(document.activeElement).toBe(within(rail()).getByRole('button', { name: 'Canvas' }))
    fireEvent.contextMenu(viewButton('canvas')!, { clientX: 20, clientY: 300 })
    fireEvent.click(item('Header'))
    await answered()
    expect(names(header())).toEqual(['Session', 'Canvas'])
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
  })

  it('with the sidebar hidden whole, Move to Sidebar puts the button at the end of the rail: it shows in the header after the line, focused', async () => {
    render(<AppShell project={PROJECT} />)
    hideWhole()
    fireEvent.contextMenu(within(header()).getByRole('button', { name: 'Canvas' }), { clientX: 80, clientY: 20 })
    fireEvent.click(item('Sidebar'))
    expect(patches).toEqual([{ viewButtons: { header: ['session'], rail: ['pull-requests', 'jira', 'acceptance', 'canvas'], footer: ['pipeline', 'history', 'schedules'] } }])
    await answered()
    expect(names(header())).toEqual(['Session', 'Pull requests', 'Jira', 'Acceptance', 'Canvas'])
    expect(viewButton('canvas')?.dataset.zone).toBe('rail')
    expect(document.activeElement).toBe(viewButton('canvas'))
    // The rail's buttons drawn in the header have the menu too: their zone is the rail.
    fireEvent.contextMenu(viewButton('canvas')!, { clientX: 300, clientY: 20 })
    expect(item('Sidebar').getAttribute('aria-checked')).toBe('true')
  })
})

describe('the keys that move a View button within its zone (ticket 05)', () => {
  const answered = () => act(async () => {})

  it('⌥→ and ⌥← in the header move the focused button, and the focus stays on it', async () => {
    render(<AppShell project={PROJECT} />)
    const canvas = within(header()).getByRole('button', { name: 'Canvas' })
    canvas.focus()
    fireEvent.keyDown(canvas, { key: 'ArrowRight', altKey: true })
    expect(patches).toEqual([{ viewButtons: { header: ['session', 'canvas'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'history', 'schedules'] } }])
    await answered()
    expect(names(header())).toEqual(['Session', 'Canvas'])
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'Canvas' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft', altKey: true })
    await answered()
    expect(names(header())).toEqual(['Canvas', 'Session'])
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'Canvas' }))
  })

  it('at the edge of a zone nothing happens: only the menu moves a button to another zone', async () => {
    render(<AppShell project={PROJECT} />)
    const session = within(header()).getByRole('button', { name: 'Session' })
    session.focus()
    fireEvent.keyDown(session, { key: 'ArrowRight', altKey: true })
    const last = within(footer()).getByRole('button', { name: 'Schedules' })
    last.focus()
    fireEvent.keyDown(last, { key: 'ArrowRight', altKey: true })
    await answered()
    expect(patches).toEqual([])
    expect(document.activeElement).toBe(last)
  })

  it('⌥↓ and ⌥↑ on the rail, ⌥← in the footer; the other axis does nothing there', async () => {
    render(<AppShell project={PROJECT} />)
    const pulls = within(rail()).getByRole('button', { name: 'Pull requests' })
    pulls.focus()
    fireEvent.keyDown(pulls, { key: 'ArrowRight', altKey: true })
    expect(patches).toEqual([])
    fireEvent.keyDown(pulls, { key: 'ArrowDown', altKey: true })
    await answered()
    expect(names(rail())).toEqual(['Jira', 'Pull requests', 'Acceptance'])
    expect(document.activeElement).toBe(within(rail()).getByRole('button', { name: 'Pull requests' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp', altKey: true })
    await answered()
    expect(names(rail())).toEqual(['Pull requests', 'Jira', 'Acceptance'])
    const runs = within(footer()).getByRole('button', { name: 'Runs' })
    runs.focus()
    fireEvent.keyDown(runs, { key: 'ArrowLeft', altKey: true })
    await answered()
    expect(names(footer())).toEqual(['Runs', 'Pipeline', 'Schedules'])
    expect(document.activeElement).toBe(within(footer()).getByRole('button', { name: 'Runs' }))
  })

  it('the rail buttons drawn in the header move within the rail with ⌥← and ⌥→, and never past the line into the header', async () => {
    render(<AppShell project={PROJECT} />)
    hideWhole()
    const acceptance = within(header()).getByRole('button', { name: 'Acceptance' })
    acceptance.focus()
    fireEvent.keyDown(acceptance, { key: 'ArrowLeft', altKey: true })
    expect(patches).toEqual([{ viewButtons: { header: ['canvas', 'session'], rail: ['pull-requests', 'acceptance', 'jira'], footer: ['pipeline', 'history', 'schedules'] } }])
    await answered()
    expect(names(header())).toEqual(['Canvas', 'Session', 'Pull requests', 'Acceptance', 'Jira'])
    expect(document.activeElement).toBe(within(header()).getByRole('button', { name: 'Acceptance' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft', altKey: true })
    await answered()
    expect(names(header())).toEqual(['Canvas', 'Session', 'Acceptance', 'Pull requests', 'Jira'])
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft', altKey: true })
    await answered()
    expect(patches).toHaveLength(2)
  })
})

describe('the parts without a shell', () => {
  it('ToolbarView takes the layout it is given; Footer and SidebarView draw no View buttons without one', () => {
    render(<ToolbarView items={[]} view="canvas" onViewChange={() => {}} sidebarVisible onToggleSidebar={() => {}} layout={{ header: ['pipeline'], rail: [], footer: [] }} />)
    expect(names(header())).toEqual(['Pipeline'])
    cleanup()
    render(<Footer />)
    expect(screen.queryByRole('group', { name: 'Views' })).toBeNull()
  })
})

describe('a drag of a View button (ticket 06)', () => {
  const answered = () => act(async () => {})
  // As Chromium has it during a drag: the types of the data, not the data (read only on drop).
  const transfer = (types: string[] = ['application/x-worfy-view-button']) => ({ setData: vi.fn(), types, effectAllowed: 'all', dropEffect: 'none' })
  const shell = () => screen.getByTestId('app-shell')
  const zoneOf = (zone: string) => document.querySelector<HTMLElement>(`.w-view-zone[data-zone="${zone}"]`)
  const viewButton = (id: string) => document.querySelector<HTMLButtonElement>(`[data-view-button="${id}"]`)!
  /**
   * jsdom lays nothing out: the buttons of a zone, and the line before the rail's in the header, are given boxes side by
   * side, 80 px wide (the rail's one above the other, 34 px high), in the order they are drawn.
   */
  function layOut(zone: string): void {
    const buttons = [...zoneOf(zone)!.querySelectorAll<HTMLElement>('[data-view-button], .w-view-zone__line')]
    buttons.forEach((button, at) => {
      const box = zone === 'rail' ? { left: 0, width: 34, top: at * 34, height: 34 } : { left: at * 80, width: 80, top: 0, height: 24 }
      vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => ({}) })
    })
  }
  /** A drag event at a point (jsdom has no DragEvent, so the coordinates are set on the plain event). */
  function dragAt(make: typeof createEvent.dragOver, target: HTMLElement, data: object, at: { x?: number; y?: number }): void {
    const event = make(target, { dataTransfer: data })
    Object.defineProperty(event, 'clientX', { value: at.x ?? 0 })
    Object.defineProperty(event, 'clientY', { value: at.y ?? 0 })
    fireEvent(target, event)
  }

  it('Runs dragged from the footer onto the left half of Session lands between Canvas and Session; while it goes every zone is lit and the marker stands before Session', async () => {
    render(<AppShell project={PROJECT} />)
    layOut('header')
    const data = transfer()
    fireEvent.dragStart(viewButton('history'), { dataTransfer: data })
    expect(data.setData).toHaveBeenCalledWith('application/x-worfy-view-button', 'history')
    expect(data.effectAllowed).toBe('move')
    expect(shell().dataset.viewDrag).toBe('history')
    expect(['header', 'rail', 'footer'].map((zone) => zoneOf(zone)?.dataset.dropZone)).toEqual(['on', 'on', 'on'])
    dragAt(createEvent.dragOver, viewButton('session'), data, { x: 100 })
    expect(['header', 'rail', 'footer'].map((zone) => zoneOf(zone)?.dataset.dropZone)).toEqual(['over', 'on', 'on'])
    expect(viewButton('session').dataset.dropMarker).toBe('before')
    expect(viewButton('canvas').dataset.dropMarker).toBeUndefined()
    dragAt(createEvent.drop, viewButton('session'), data, { x: 100 })
    fireEvent.dragEnd(viewButton('history'), { dataTransfer: data })
    expect(patches).toEqual([{ viewButtons: { header: ['canvas', 'history', 'session'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'schedules'] } }])
    expect(shell().dataset.viewDrag).toBeUndefined()
    expect(document.querySelector('[data-drop-zone]')).toBeNull()
    expect(document.querySelector('[data-drop-marker]')).toBeNull()
    await answered()
    expect(names(header())).toEqual(['Canvas', 'Runs', 'Session'])
    expect(names(footer())).toEqual(['Pipeline', 'Schedules'])
  })

  it('a drag that ends without a drop (Esc, or let go outside a zone) changes nothing and puts the zones out', async () => {
    render(<AppShell project={PROJECT} />)
    layOut('header')
    const data = transfer()
    fireEvent.dragStart(viewButton('pipeline'), { dataTransfer: data })
    dragAt(createEvent.dragOver, viewButton('canvas'), data, { x: 10 })
    expect(viewButton('canvas').dataset.dropMarker).toBe('before')
    dragAt(createEvent.dragLeave, zoneOf('header')!, data, { x: 500, y: 300 })
    expect(zoneOf('header')?.dataset.dropZone).toBe('on')
    expect(document.querySelector('[data-drop-marker]')).toBeNull()
    fireEvent.dragEnd(viewButton('pipeline'), { dataTransfer: data })
    await answered()
    expect(patches).toEqual([])
    expect(shell().dataset.viewDrag).toBeUndefined()
    expect(document.querySelector('[data-drop-zone]')).toBeNull()
    expect(names(footer())).toEqual(['Pipeline', 'Runs', 'Schedules'])
  })

  it('within a zone: Canvas over the right half of Session goes after it, under the marker after Session; dropped where it stands nothing is sent', async () => {
    render(<AppShell project={PROJECT} />)
    layOut('header')
    const data = transfer()
    fireEvent.dragStart(viewButton('canvas'), { dataTransfer: data })
    dragAt(createEvent.dragOver, viewButton('session'), data, { x: 150 })
    expect(viewButton('session').dataset.dropMarker).toBe('after')
    dragAt(createEvent.drop, viewButton('session'), data, { x: 150 })
    fireEvent.dragEnd(viewButton('canvas'), { dataTransfer: data })
    expect(patches).toEqual([{ viewButtons: { header: ['session', 'canvas'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'history', 'schedules'] } }])
    await answered()
    expect(names(header())).toEqual(['Session', 'Canvas'])
    layOut('header')
    fireEvent.dragStart(viewButton('canvas'), { dataTransfer: data })
    dragAt(createEvent.drop, viewButton('canvas'), data, { x: 100 })
    fireEvent.dragEnd(viewButton('canvas'), { dataTransfer: data })
    await answered()
    expect(patches).toHaveLength(1)
  })

  it('on the rail the gap is counted along the column: Acceptance over the upper half of Pull requests goes first', async () => {
    render(<AppShell project={PROJECT} />)
    layOut('rail')
    const data = transfer()
    fireEvent.dragStart(viewButton('acceptance'), { dataTransfer: data })
    dragAt(createEvent.dragOver, viewButton('pull-requests'), data, { x: 30, y: 10 })
    expect(viewButton('pull-requests').dataset.dropMarker).toBe('before')
    dragAt(createEvent.drop, viewButton('pull-requests'), data, { x: 30, y: 10 })
    fireEvent.dragEnd(viewButton('acceptance'), { dataTransfer: data })
    await answered()
    expect(names(rail())).toEqual(['Acceptance', 'Pull requests', 'Jira'])
  })

  it('an empty zone shows a «Drop here» place only while a drag goes, and takes the button dropped there', async () => {
    useLayout({ header: ['canvas', 'session', 'history', 'schedules'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline'] })
    render(<AppShell project={PROJECT} />)
    const data = transfer()
    fireEvent.dragStart(viewButton('pipeline'), { dataTransfer: data })
    dragAt(createEvent.drop, viewButton('canvas'), data, { x: 10 })
    fireEvent.dragEnd(viewButton('pipeline'), { dataTransfer: data })
    await answered()
    expect(within(screen.getByRole('contentinfo', { name: 'Footer' })).queryByRole('group', { name: 'Views' })).toBeNull()
    expect(screen.queryByText('Drop here')).toBeNull()
    fireEvent.dragStart(viewButton('session'), { dataTransfer: data })
    const place = within(screen.getByRole('contentinfo', { name: 'Footer' })).getByText('Drop here')
    expect(zoneOf('footer')?.dataset.dropZone).toBe('on')
    dragAt(createEvent.dragOver, place, data, { x: 10 })
    expect(zoneOf('footer')?.dataset.dropZone).toBe('over')
    dragAt(createEvent.drop, place, data, { x: 10 })
    fireEvent.dragEnd(viewButton('session'), { dataTransfer: data })
    await answered()
    expect(names(footer())).toEqual(['Session'])
    expect(screen.queryByText('Drop here')).toBeNull()
  })

  it('an inactive button (no Project) is dragged too: the layout does not depend on the Project', async () => {
    render(<AppShell />)
    layOut('header')
    expect(viewButton('history').getAttribute('aria-disabled')).toBe('true')
    expect(viewButton('history').disabled).toBe(false)
    expect(viewButton('history').draggable).toBe(true)
    const data = transfer()
    fireEvent.dragStart(viewButton('history'), { dataTransfer: data })
    dragAt(createEvent.drop, viewButton('canvas'), data, { x: 10 })
    fireEvent.dragEnd(viewButton('history'), { dataTransfer: data })
    await answered()
    expect(names(header())).toEqual(['Runs', 'Canvas', 'Session'])
  })

  it('a drag that began elsewhere (another window, a file) is no drop: the zone does not take it', async () => {
    render(<AppShell project={PROJECT} />)
    const data = transfer()
    const over = createEvent.dragOver(viewButton('canvas'), { dataTransfer: data })
    fireEvent(viewButton('canvas'), over)
    expect(over.defaultPrevented).toBe(false)
    fireEvent.drop(viewButton('canvas'), { dataTransfer: data })
    await answered()
    expect(patches).toEqual([])
    expect(document.querySelector('[data-drop-zone]')).toBeNull()
  })

  it('a drag takes a button to the rail of a collapsed sidebar, at the gap under the pointer (worfy-polish ticket 554)', async () => {
    render(<AppShell project={PROJECT} />)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    layOut('rail')
    const data = transfer()
    fireEvent.dragStart(viewButton('canvas'), { dataTransfer: data })
    expect(zoneOf('rail')?.dataset.dropZone).toBe('on')
    dragAt(createEvent.dragOver, viewButton('pull-requests'), data, { y: 1 })
    dragAt(createEvent.drop, viewButton('pull-requests'), data, { y: 1 })
    fireEvent.dragEnd(viewButton('canvas'), { dataTransfer: data })
    await answered()
    expect(names(rail())).toEqual(['Canvas', 'Pull requests', 'Jira', 'Acceptance'])
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
  })

  it('with the sidebar hidden whole the rail buttons after the line at the end of the header are no drop place (owner\'s decision A): a drop there is refused', async () => {
    render(<AppShell project={PROJECT} />)
    hideWhole()
    // Canvas 0–80, Session 80–160, the line 160–240, Pull requests 240–320, Jira 320–400, Acceptance 400–480.
    layOut('header')
    const data = transfer()
    fireEvent.dragStart(viewButton('pipeline'), { dataTransfer: data })
    expect(zoneOf('rail')).toBeNull()
    dragAt(createEvent.dragOver, viewButton('session'), data, { x: 100 })
    expect(viewButton('session').dataset.dropMarker).toBe('before')
    const over = createEvent.dragOver(viewButton('acceptance'), { dataTransfer: data })
    Object.defineProperty(over, 'clientX', { value: 430 })
    fireEvent(viewButton('acceptance'), over)
    expect(over.defaultPrevented).toBe(false)
    expect(zoneOf('header')?.dataset.dropZone).toBe('on')
    expect(document.querySelector('[data-drop-marker]')).toBeNull()
    dragAt(createEvent.drop, viewButton('acceptance'), data, { x: 430 })
    fireEvent.dragEnd(viewButton('pipeline'), { dataTransfer: data })
    // A rail button drawn there and dropped on itself stays on the rail, as after Esc.
    fireEvent.dragStart(viewButton('acceptance'), { dataTransfer: data })
    dragAt(createEvent.drop, viewButton('acceptance'), data, { x: 430 })
    fireEvent.dragEnd(viewButton('acceptance'), { dataTransfer: data })
    await answered()
    expect(patches).toEqual([])
    // Over the header's own part the drop is taken.
    fireEvent.dragStart(viewButton('pipeline'), { dataTransfer: data })
    dragAt(createEvent.dragOver, viewButton('session'), data, { x: 150 })
    dragAt(createEvent.drop, viewButton('session'), data, { x: 150 })
    fireEvent.dragEnd(viewButton('pipeline'), { dataTransfer: data })
    expect(patches).toEqual([{ viewButtons: { header: ['canvas', 'session', 'pipeline'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['history', 'schedules'] } }])
    await answered()
  })

  it('within a zone of three: Canvas over the right half of Session lands between Session and Pipeline, where the marker stood', async () => {
    useLayout({ header: ['canvas', 'session', 'pipeline'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['history', 'schedules'] })
    render(<AppShell project={PROJECT} />)
    layOut('header')
    const data = transfer()
    fireEvent.dragStart(viewButton('canvas'), { dataTransfer: data })
    dragAt(createEvent.dragOver, viewButton('session'), data, { x: 150 })
    expect(viewButton('pipeline').dataset.dropMarker).toBe('before')
    dragAt(createEvent.drop, viewButton('session'), data, { x: 150 })
    fireEvent.dragEnd(viewButton('canvas'), { dataTransfer: data })
    expect(patches).toEqual([{ viewButtons: { header: ['session', 'canvas', 'pipeline'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['history', 'schedules'] } }])
  })

  it('a drag whose button goes away before dragend (another window moved it) ends: the zones go out, and a file dropped later moves nothing', async () => {
    render(<AppShell project={PROJECT} />)
    const data = transfer()
    fireEvent.dragStart(viewButton('history'), { dataTransfer: data })
    expect(shell().dataset.viewDrag).toBe('history')
    // Another window of this Machine moves Runs to the header: the button that began the drag is gone.
    useLayout({ header: ['canvas', 'session', 'history'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['pipeline', 'schedules'] })
    expect(shell().dataset.viewDrag).toBeUndefined()
    expect(document.querySelector('[data-drop-zone]')).toBeNull()
    const file = transfer(['Files'])
    const over = createEvent.dragOver(viewButton('canvas'), { dataTransfer: file })
    fireEvent(viewButton('canvas'), over)
    expect(over.defaultPrevented).toBe(false)
    fireEvent.drop(viewButton('canvas'), { dataTransfer: file })
    await answered()
    expect(patches).toEqual([])
  })

  it('a drag of this window that carries no View button (a file dragged in while the drag state stands) is no drop', async () => {
    render(<AppShell project={PROJECT} />)
    layOut('header')
    fireEvent.dragStart(viewButton('history'), { dataTransfer: transfer() })
    const file = transfer(['Files'])
    const over = createEvent.dragOver(viewButton('canvas'), { dataTransfer: file })
    fireEvent(viewButton('canvas'), over)
    expect(over.defaultPrevented).toBe(false)
    dragAt(createEvent.drop, viewButton('canvas'), file, { x: 10 })
    await answered()
    expect(patches).toEqual([])
    fireEvent.dragEnd(viewButton('history'), { dataTransfer: transfer() })
  })
})

describe('two key presses before main answers (ticket 05, review)', () => {
  it('the second ⌥→ steps on from the layout the first asked for, not from the one still drawn', async () => {
    useLayout({ header: ['canvas', 'session', 'pipeline'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['history', 'schedules'] })
    render(<AppShell project={PROJECT} />)
    const canvas = within(header()).getByRole('button', { name: 'Canvas' })
    canvas.focus()
    fireEvent.keyDown(canvas, { key: 'ArrowRight', altKey: true })
    fireEvent.keyDown(canvas, { key: 'ArrowRight', altKey: true })
    expect(patches.at(-1)).toEqual({ viewButtons: { header: ['session', 'pipeline', 'canvas'], rail: ['pull-requests', 'jira', 'acceptance'], footer: ['history', 'schedules'] } })
    await act(async () => {})
    expect(names(header())).toEqual(['Session', 'Pipeline', 'Canvas'])
  })
})
