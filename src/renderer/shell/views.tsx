// The registry of the views of the main area (worfy-layout ticket 01): one list for all twelve ShellView values. The
// View buttons of the three zones — header, rail and footer — are drawn from it (ViewZone.tsx, worfy-layout ticket 04),
// and the View rows of the Command palette are built from it (palette/commands.ts), so a view's name, icon, tooltip and
// what opens it are written here once.
// `story` (a Code story) and `changes` (the Changes of a Ticket) have no button: they open from their Ticket; nor has
// `epic-overview`, which opens from its Epic. The button of `week` stands apart (WEEK_ENTRY): it is there only with the key
// of worfy's developer (worfy-insights ticket 12), and neither the layout of the buttons nor a list of them names it.
import type { ComponentType, ReactNode } from 'react'
import { openAcceptance } from '../acceptance/open'
import type { Ask, AskKind, AskList } from '../../shared/asks/asks'
import { waitsForPerson } from '../../shared/ipc/project-pulse'
import { openRunHistory } from '../flight-recorder/open'
import { windowMachine } from '../ipc'
import { inWork } from '../pipeline/board'
import { usePipeline } from '../pipeline/usePipeline'
import { openPrInboxOf } from '../pr-inbox/open'
import { useAsksOf } from '../project-panel/asks-store'
import { activeProject, useProjects } from '../projects/useProjects'
import { setView } from '../session/navigation'
import { setRunsTab } from '../work-track/store'
import type { RailBadge } from './sidebar-scope'
import type { ShellView } from './Toolbar'

/** The Project a View button opens its view for: the one the window shows. */
export interface ViewProject {
  id: string
}

/** What opening a view answers: a reason when it could not (the palette shows it), undefined when it did. */
export type ViewOpened = Promise<string | undefined> | undefined

/** The row of the Command palette that opens the view (group View). */
export interface ViewCommand {
  id: string
  title: string
  /** The row's second line while the view is not shown; while it is, the line says «shown now». */
  detail?: string
  keys?: readonly string[]
  /** What the row does when it does more than the View button: without it, the row opens the view as the button does. */
  open?: (project: ViewProject | undefined) => ViewOpened
}

/** A View button: a button that switches the main area to its view. */
export interface ViewButton {
  /** The text on the button, and its accessible name. */
  label: string
  /** The tooltip of the usable button. */
  title: string
  Icon: ComponentType
  /** Set when the view shows the open Project: the button is inactive without one, and this is its tooltip. */
  needsProject?: string
  /** A count or a dot on the button; `label` is what its tooltip and a screen reader say. */
  useBadge: () => RailBadge | undefined
  /**
   * What a press opens when it is more than the switch of the main area to the view (the switch is the default): Runs
   * opens the Run history at the newest Run. Pull requests and Acceptance switch, as their tabs did; their palette rows
   * ask their views a little more (ViewCommand.open).
   */
  open?: (project: ViewProject | undefined) => ViewOpened
  command: ViewCommand
  testId?: string
}

export interface ViewEntry {
  id: ShellView
  /** The name of the main area while it shows the view (its `aria-label`). */
  area: string
  button?: ViewButton
}

const noBadge = (): RailBadge | undefined => undefined

/** The Machine the window shows, in the words of a tooltip (worfy-polish ticket 491). */
const shownMachine = (): string => (windowMachine() === null ? 'this machine' : 'the Linked machine')

// The badges of Acceptance, Schedules and Pull requests count the Asks of main's hub of Asks (worfy-project-panel ticket
// 09; src/main/asks/hub.ts), the list the Project panel's Needs you and the Project cards of the sidebar read
// (project-panel/asks-store.ts): one count of what waits for the owner, not one per view. The scope is what it was:
// Acceptance and Schedules every Project of the window's Machine, Pull requests the open one. The Pipeline's dot keeps
// its own rule over the board (a Ticket blocked or waiting for anyone but an agent): the Asks hold only the Tickets
// that wait for the owner, and the dot is where a Ticket that waits for the team still shows (the spec's risks). The
// sections' rail badges (useRailBadge) cannot serve: the sections are unmounted while focus mode hides the sidebar.

/**
 * The number an Ask stands for: the one Ask of the pull requests and the one of Ready to check carry theirs at the
 * start of their text, as asksOf words them («3 PRs need you», «2 checks are ready»); every other Ask is one.
 */
export function askCount(ask: Pick<Ask, 'kind' | 'text'>): number {
  if (ask.kind !== 'pull-requests' && ask.kind !== 'checks') return 1
  const count = Number.parseInt(ask.text, 10)
  return Number.isNaN(count) ? 1 : count
}

/** What the Asks of `lists` of the kinds `kinds` stand for, added up. */
function countOf(lists: readonly AskList[], kinds: readonly AskKind[]): number {
  return lists.reduce((sum, list) => sum + list.asks.reduce((own, ask) => own + (kinds.includes(ask.kind) ? askCount(ask) : 0), 0), 0)
}

/** The lists of Asks of every Project of the window's Machine. */
function useEveryProjectAsks(): AskList[] {
  return useAsksOf(useProjects()?.projects.map((project) => project.id) ?? [])
}

/** The list of Asks of the open Project, alone. */
function useOpenProjectAsks(): AskList[] {
  const open = activeProject(useProjects())?.id
  return useAsksOf(open === undefined ? [] : [open])
}

/** Acceptance: the checks Ready to check in every Project — the Ask «N checks are ready» of each. */
function useReadyBadge(): RailBadge | undefined {
  const ready = countOf(useEveryProjectAsks(), ['checks'])
  return ready > 0 ? { tone: 'working', count: ready, label: ready === 1 ? '1 check ready to check' : `${ready} checks ready to check` } : undefined
}

/** Pull requests: the pull requests of the open Project that need you — its Ask «N PRs need you». */
function useNeedYouBadge(): RailBadge | undefined {
  const needYou = countOf(useOpenProjectAsks(), ['pull-requests'])
  return needYou > 0 ? { tone: 'blocked', count: needYou, label: needYou === 1 ? '1 pull request needs you' : `${needYou} pull requests need you` } : undefined
}

/** Pipeline: a dot while a Ticket of the open Project is blocked or waits for a person — the section's rule. */
function useWaitingBadge(): RailBadge | undefined {
  const { snapshot } = usePipeline(activeProject(useProjects())?.path)
  const waits = snapshot?.tickets.filter((ticket) => inWork(ticket) && waitsForPerson(ticket)).length ?? 0
  return waits > 0 ? { tone: 'blocked', label: waits === 1 ? '1 Ticket waits' : `${waits} Tickets wait` } : undefined
}

/** Schedules: those that wait for an Accept, and those paused after failed runs, in every Project — one Ask each. */
function useSchedulesBadge(): RailBadge | undefined {
  const needYou = countOf(useEveryProjectAsks(), ['schedule-accept', 'schedule-paused'])
  return needYou > 0 ? { tone: 'blocked', count: needYou, label: needYou === 1 ? '1 Schedule needs you' : `${needYou} Schedules need you` } : undefined
}

function icon(paths: ReactNode): ComponentType {
  const Icon = () => (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  )
  return Icon
}

/** The twelve views, the eight with a button of the layout in the order of the toolbar. */
export const VIEWS: readonly ViewEntry[] = [
  {
    id: 'canvas',
    area: 'Canvas',
    button: {
      label: 'Canvas',
      title: 'Canvas',
      Icon: icon(
        <>
          <rect x="2" y="2" width="5" height="5" rx="1" />
          <rect x="9" y="2" width="5" height="5" rx="1" />
          <rect x="2" y="9" width="5" height="5" rx="1" />
          <rect x="9" y="9" width="5" height="5" rx="1" />
        </>,
      ),
      useBadge: noBadge,
      command: { id: 'view:canvas', title: 'Switch to Canvas' },
    },
  },
  {
    id: 'session',
    area: 'Session',
    button: {
      label: 'Session',
      title: 'Session view',
      Icon: icon(<path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5z" />),
      useBadge: noBadge,
      command: { id: 'view:session', title: 'Switch to Session' },
    },
  },
  {
    // The board of the active Project: a column per Stage of its Pipeline (pipeline/PipelineBoard.tsx).
    id: 'pipeline',
    area: 'Pipeline',
    button: {
      label: 'Pipeline',
      title: 'Pipeline board',
      Icon: icon(
        <>
          <rect x="2" y="2.5" width="3.2" height="11" rx="1" />
          <rect x="6.4" y="2.5" width="3.2" height="7.5" rx="1" />
          <rect x="10.8" y="2.5" width="3.2" height="4.5" rx="1" />
        </>,
      ),
      useBadge: useWaitingBadge,
      command: { id: 'view:pipeline', title: 'Pipeline board', keys: ['pipeline', 'pipeline board', 'board', 'stages'] },
    },
  },
  {
    // The Run history of the active Project (flight-recorder/RunHistoryView.tsx): a clock face. The button opens it at
    // the newest Run and keeps the Project's choice of the Runs tab (Run history or Work track, worfy-work-track
    // ticket 13); the palette row always shows Run history.
    id: 'history',
    area: 'Run history',
    button: {
      label: 'Runs',
      title: 'Run history',
      Icon: icon(
        <>
          <circle cx="8" cy="8" r="5.75" />
          <path d="M8 4.75V8l2.25 1.5" />
        </>,
      ),
      needsProject: 'Open a Project to see its Runs',
      useBadge: noBadge,
      open: (project) => {
        if (project !== undefined) void openRunHistory(project.id)
        return undefined
      },
      command: {
        id: 'open-run-history',
        title: 'Open Run history',
        detail: 'Autopilot Runs',
        keys: ['run history', 'autopilot runs', 'flight recorder', 'timeline'],
        open: (project) => {
          if (project === undefined) return undefined
          setRunsTab(project.id, 'history')
          // From the palette, outside the views: Esc goes to the Canvas, as before (worfy-project-panel ticket 10).
          void openRunHistory(project.id, undefined, undefined, 'outside')
          return undefined
        },
      },
    },
  },
  {
    // The PR inbox of the active Project (pr-inbox/PrInboxView.tsx, worfy-pr-inbox ticket 03): a pull request's two
    // branches. It only reads GitHub, so a read-only screen has it too.
    id: 'pull-requests',
    area: 'Pull requests',
    button: {
      label: 'Pull requests',
      title: 'Pull requests of the open Project',
      Icon: icon(
        <>
          <circle cx="4" cy="3.5" r="1.5" />
          <circle cx="4" cy="12.5" r="1.5" />
          <circle cx="12" cy="12.5" r="1.5" />
          <path d="M4 5v6M12 11V6.5a2 2 0 0 0-2-2H7.5M9 3l-1.5 1.5L9 6" />
        </>,
      ),
      needsProject: 'Open a Project to see its pull requests',
      useBadge: useNeedYouBadge,
      command: {
        id: 'view:pull-requests',
        title: 'Pull requests',
        detail: 'Open PRs and review requests',
        keys: ['pull requests', 'prs', 'pr inbox', 'review requests', 'reviews', 'github'],
        open: (project) => (project === undefined ? undefined : openPrInboxOf(project.id, project.id)),
      },
    },
  },
  {
    // The Jira epics of the active Project (jira/JiraView.tsx, worfy-jira ticket 01): an epic and the issues under it.
    // It only reads Jira.
    id: 'jira',
    area: 'Jira',
    button: {
      label: 'Jira',
      title: 'Jira epics of the open Project',
      Icon: icon(<path d="M3 3.5h10M6.5 8H13M6.5 12.5H13M3.75 3.5v8a1 1 0 0 0 1 1h1.75M3.75 8H6.5" />),
      needsProject: 'Open a Project to see its Jira epics',
      useBadge: noBadge,
      command: { id: 'view:jira', title: 'Jira', detail: 'Epics of the open Project', keys: ['jira', 'epic', 'story', 'issue', 'atlassian'] },
    },
  },
  {
    // The checks that wait for the owner in every Project (acceptance/AcceptanceView.tsx, worfy-acceptance ticket 05):
    // a checked box, with the count of Ready to check. It needs no open Project.
    id: 'acceptance',
    area: 'Acceptance',
    button: {
      label: 'Acceptance',
      title: 'Checks that wait for you',
      Icon: icon(
        <>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
          <path d="M5.5 8.2l1.8 1.8 3.4-3.8" />
        </>,
      ),
      useBadge: useReadyBadge,
      command: {
        id: 'view:acceptance',
        title: 'Acceptance',
        detail: 'Checks that wait for you',
        keys: ['acceptance', 'owner checks', 'manual checks', 'checks that wait for you', 'pass', 'fail'],
        open: () => {
          openAcceptance()
          return undefined
        },
      },
      testId: 'acceptance-tab',
    },
  },
  {
    // The Schedules of every Project (schedules/SchedulesView.tsx, worfy-schedules ticket 07): a calendar page with a
    // clock's hands. It needs no open Project.
    id: 'schedules',
    area: 'Schedules',
    button: {
      label: 'Schedules',
      // Read when it is drawn, as `detail` below: the words name the Machine whose Schedules the window shows.
      get title() {
        return `Schedules — sessions that start by time on ${shownMachine()}`
      },
      Icon: icon(
        <>
          <rect x="2.5" y="3" width="11" height="10.5" rx="1.5" />
          <path d="M5.5 1.75v2.5M10.5 1.75v2.5M8 6.5V9l1.75 1" />
        </>,
      ),
      useBadge: useSchedulesBadge,
      command: {
        id: 'view:schedules',
        title: 'Schedules',
        get detail() {
          return `Sessions that start by time on ${shownMachine()}`
        },
        keys: ['schedules', 'scheduled sessions', 'scheduled runs', 'cron', 'timer'],
      },
    },
  },
  { id: 'story', area: 'Code story' },
  { id: 'changes', area: 'Changes' },
  // One Epic over the whole main area (worfy-epic-overview ticket 05, epic-overview/open.ts): it opens from its Epic.
  { id: 'epic-overview', area: 'Epic overview' },
  { id: 'week', area: 'Weekly analytics' },
]

/** A view with a View button. */
export type ViewButtonEntry = ViewEntry & { button: ViewButton }

/** The eight views with a View button, in the order of the registry: the order of the palette rows. Where each button sits is the layout (ViewZone.tsx). */
export const VIEW_BUTTONS = VIEWS.filter((entry): entry is ViewButtonEntry => entry.button !== undefined)

/** The View button of view `id`; undefined for a view without one. */
export function viewButtonOf(id: ShellView): ViewButtonEntry | undefined {
  return VIEW_BUTTONS.find((entry) => entry.id === id)
}

/** The weekly analytics (insights/week/WeekView.tsx): its button and its row of the palette, for who has the key (insights/week/store.ts). */
export const WEEK_ENTRY: ViewButtonEntry = {
  id: 'week',
  area: 'Weekly analytics',
  button: {
    label: 'Analytics',
    title: 'Weekly analytics: what breaks, and what is used',
    Icon: icon(<path d="M2.5 13.5h11M4.5 11V8M8 11V3.5M11.5 11V6" />),
    useBadge: noBadge,
    command: {
      id: 'view:week',
      title: 'Show weekly analytics',
      detail: 'What breaks, and what is used',
      keys: ['analytics', 'weekly analytics', 'insights', 'statistics', 'promises'],
    },
  },
}

/** The name of the main area while it shows `view` (its `aria-label`). */
export function areaOf(view: ShellView): string {
  return VIEWS.find((entry) => entry.id === view)?.area ?? view
}

/**
 * Opens the view of a View button for the open Project. A button without an `open` of its own switches the main area
 * through `switchTo` — the shell's switch in the toolbar, the window's view (session/navigation.ts) elsewhere.
 */
export function openView(entry: ViewButtonEntry, project: ViewProject | undefined, switchTo: (view: ShellView) => void = setView): ViewOpened {
  if (entry.button.needsProject !== undefined && project === undefined) return undefined
  if (entry.button.open !== undefined) return entry.button.open(project)
  switchTo(entry.id)
  return undefined
}
