// The registry of the views (worfy-layout ticket 01, src/renderer/shell/views.tsx): one list gives the toolbar's eight
// View buttons — their label, tooltip, why one is inactive, the Acceptance count and what a press opens — and the View
// rows of the Command palette, a row for each of the eight, Pipeline board among them.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { openRunHistory, readyCount } = vi.hoisted(() => ({ openRunHistory: vi.fn(() => Promise.resolve()), readyCount: { value: 0 } }))
vi.mock('../../src/renderer/flight-recorder/open', () => ({ openRunHistory }))
// The Acceptance count is the Ask «N checks are ready» of main's hub of Asks (worfy-project-panel ticket 09); which
// Projects are counted is test/unit/view-zones.test.tsx's.
vi.mock('../../src/renderer/project-panel/asks-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/project-panel/asks-store')>()),
  useAsksOf: () => [
    {
      projectId: 'auberge-00000001',
      revision: 1,
      asks:
        readyCount.value === 0
          ? []
          : [{ id: 'acceptance', kind: 'checks', verb: 'Accept', title: 'Acceptance', text: `${readyCount.value} checks are ready`, since: null, target: { kind: 'view', view: 'acceptance' }, answerHere: false, sent: null }],
    },
  ],
}))

import { buildCommands, type CommandContext } from '../../src/renderer/palette/commands'
import { useNavigation } from '../../src/renderer/session/navigation'
import { ToolbarView, type ShellView } from '../../src/renderer/shell/Toolbar'
import { VIEWS } from '../../src/renderer/shell/views'
import { RECIPE_VIEWS } from '../../src/shared/acceptance/recipe'
import { VIEW_BUTTON_IDS } from '../../src/shared/layout/view-buttons'
// The registry's eight buttons all in the header (worfy-layout ticket 04 puts them in three zones; test/unit/view-zones.test.tsx).
const ALL_IN_HEADER = { header: [...VIEW_BUTTON_IDS], rail: [], footer: [] }

const PROJECT = { id: 'auberge-00000001', name: 'auberge', branch: 'main' }

function renderToolbar(props: { project?: typeof PROJECT; view?: ShellView; onViewChange?: (view: ShellView) => void }) {
  render(<ToolbarView items={[]} view="canvas" onViewChange={() => {}} sidebarVisible onToggleSidebar={() => {}} layout={ALL_IN_HEADER} {...props} />)
  return within(screen.getByRole('group', { name: 'View' }))
}

function context(over: Partial<CommandContext> = {}): CommandContext {
  const project = { id: PROJECT.id, name: PROJECT.name, path: '/repo/auberge', branch: 'main' }
  return { project, projects: [project], view: 'canvas', model: undefined, layoutNodes: [], history: [], adrs: [], tagFilter: null, createItems: [], ...over }
}

const viewRows = (ctx: CommandContext) => buildCommands(ctx).filter((command) => command.group === 'View' && !command.id.startsWith('tag:'))

afterEach(() => {
  cleanup()
  openRunHistory.mockClear()
  readyCount.value = 0
  useNavigation.setState({ view: 'canvas' })
})

describe('the registry', () => {
  it('names the main area of each of the twelve views; only eight of them have a View button of the layout', () => {
    expect(VIEWS.map((view) => [view.id, view.area])).toEqual([
      ['canvas', 'Canvas'],
      ['session', 'Session'],
      ['pipeline', 'Pipeline'],
      ['history', 'Run history'],
      ['pull-requests', 'Pull requests'],
      ['jira', 'Jira'],
      ['acceptance', 'Acceptance'],
      ['schedules', 'Schedules'],
      ['story', 'Code story'],
      ['changes', 'Changes'],
      ['epic-overview', 'Epic overview'],
      ['week', 'Weekly analytics'],
    ])
    expect(VIEWS.filter((view) => view.button !== undefined).map((view) => view.id)).toEqual(['canvas', 'session', 'pipeline', 'history', 'pull-requests', 'jira', 'acceptance', 'schedules'])
  })

  it('is what a Check recipe may open: each view but those of one Epic, which the made-up Project does not have, and the Settings', () => {
    const ofAnEpic = ['story', 'changes', 'epic-overview']
    expect([...RECIPE_VIEWS]).toEqual([...VIEWS.map((view) => view.id).filter((id) => !ofAnEpic.includes(id)), 'settings'])
  })
})

describe('the View buttons of the toolbar', () => {
  it('are the eight views in their order, each with its tooltip', () => {
    const tabs = renderToolbar({ project: PROJECT })
    const buttons = tabs.getAllByRole('button') as HTMLButtonElement[]
    expect(buttons.map((tab) => [tab.getAttribute('aria-label'), tab.title])).toEqual([
      ['Canvas', 'Canvas'],
      ['Session', 'Session view'],
      ['Pipeline', 'Pipeline board'],
      ['Runs', 'Run history'],
      ['Pull requests', 'Pull requests of the open Project'],
      ['Jira', 'Jira epics of the open Project'],
      ['Acceptance', 'Checks that wait for you'],
      ['Schedules', 'Schedules — sessions that start by time on this machine'],
    ])
    expect(buttons.every((button) => button.getAttribute('aria-disabled') === null)).toBe(true)
  })

  it('in a window on a Linked machine the tooltip and the palette row of Schedules speak of that Machine (worfy-polish ticket 491)', () => {
    const detail = () => viewRows(context()).find((row) => row.id === 'view:schedules')?.detail
    expect(detail()).toBe('Sessions that start by time on this machine')
    window.history.replaceState(null, '', '/?machine=studio')
    try {
      expect(renderToolbar({ project: PROJECT }).getByRole('button', { name: 'Schedules' }).title).toBe('Schedules — sessions that start by time on the Linked machine')
      expect(detail()).toBe('Sessions that start by time on the Linked machine')
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('without a Project, Runs, Pull requests and Jira are inactive and their tooltip says why; the others stay usable', () => {
    const tabs = renderToolbar({})
    // Inactive is `aria-disabled`, not native `disabled`, so that it can be dragged (worfy-layout ticket 06).
    const inactive = (tabs.getAllByRole('button') as HTMLButtonElement[]).filter((button) => button.getAttribute('aria-disabled') === 'true')
    expect(inactive.map((button) => [button.getAttribute('aria-label'), button.title])).toEqual([
      ['Runs', 'Open a Project to see its Runs'],
      ['Pull requests', 'Open a Project to see its pull requests'],
      ['Jira', 'Open a Project to see its Jira epics'],
    ])
  })

  it('Runs opens the Run history of the open Project', () => {
    const onViewChange = vi.fn()
    const tabs = renderToolbar({ project: PROJECT, onViewChange })
    fireEvent.click(tabs.getByRole('button', { name: 'Runs' }))
    expect(openRunHistory).toHaveBeenCalledWith(PROJECT.id)
    expect(onViewChange).not.toHaveBeenCalled()
  })

  it('the other seven switch the shell view, as the tabs did', () => {
    const onViewChange = vi.fn()
    const tabs = renderToolbar({ project: PROJECT, onViewChange })
    for (const name of ['Canvas', 'Session', 'Pipeline', 'Pull requests', 'Jira', 'Acceptance', 'Schedules']) fireEvent.click(tabs.getByRole('button', { name }))
    expect(onViewChange.mock.calls).toEqual([['canvas'], ['session'], ['pipeline'], ['pull-requests'], ['jira'], ['acceptance'], ['schedules']])
    expect(openRunHistory).not.toHaveBeenCalled()
  })

  it('Acceptance carries the count of Ready to check, and none at zero', () => {
    readyCount.value = 3
    renderToolbar({})
    expect(within(screen.getByTestId('acceptance-tab')).getByTestId('acceptance-tab-count').textContent).toBe('3')
    cleanup()
    readyCount.value = 0
    renderToolbar({})
    expect(screen.queryByTestId('acceptance-tab-count')).toBeNull()
  })
})

describe('the View rows of the Command palette', () => {
  it('has a row for each of the eight views, with the texts they had; Pipeline board is new', () => {
    expect(viewRows(context()).filter((row) => VIEW_ROW_IDS.includes(row.id)).map((row) => [row.id, row.title])).toEqual([
      ['view:canvas', 'Switch to Canvas'],
      ['view:session', 'Switch to Session'],
      ['view:pipeline', 'Pipeline board'],
      ['open-run-history', 'Open Run history'],
      ['view:pull-requests', 'Pull requests'],
      ['view:jira', 'Jira'],
      ['view:acceptance', 'Acceptance'],
      ['view:schedules', 'Schedules'],
    ])
  })

  it('without a Project keeps the rows of the views that need none', () => {
    expect(viewRows(context({ project: undefined })).filter((row) => VIEW_ROW_IDS.includes(row.id)).map((row) => row.id)).toEqual(['view:canvas', 'view:session', 'view:pipeline', 'view:acceptance', 'view:schedules'])
  })

  it('Pipeline board opens the Pipeline board, and says so while it is shown', async () => {
    const row = viewRows(context()).find((each) => each.id === 'view:pipeline')
    expect(row?.detail).toBeUndefined()
    expect(await row!.run()).toBeUndefined()
    expect(useNavigation.getState().view).toBe('pipeline')
    expect(viewRows(context({ view: 'pipeline' })).find((each) => each.id === 'view:pipeline')?.detail).toBe('shown now')
  })
})

const VIEW_ROW_IDS = ['view:canvas', 'view:session', 'view:pipeline', 'open-run-history', 'view:pull-requests', 'view:jira', 'view:acceptance', 'view:schedules']
