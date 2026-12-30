import { Component, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { DEFAULT_VIEW_BUTTONS } from '../../shared/layout/view-buttons'
import { AcceptanceView } from '../acceptance/AcceptanceView'
import { AssistantSpeech } from '../assistant/AssistantSpeech'
import { StartAutopilotModal } from '../autopilot/StartAutopilotModal'
import { ChangesScreen } from '../changes/ChangesView'
import { EpicOverviewScreen } from '../epic-overview/EpicOverview'
import { setFocusSlot } from '../focus/focus-state'
import { GettingStartedPanel } from '../getting-started/GettingStartedPanel'
import { GuideHost } from '../guide/GuideHost'
import { useWeekly } from '../insights/week/store'
import { WeekView } from '../insights/week/WeekView'
import { JiraView } from '../jira/JiraView'
import { MachineDialogs } from '../machines/MachineDialogs'
import { PullRequestsView } from '../pr-inbox/PrInboxView'
import { forgetAddProject } from '../projects/connect-progress'
import { LeaveQuestion } from '../projects/LeaveQuestion'
import { LibraryHost } from '../results/Library'
import { useLibraryMenu } from '../results/library-store'
import { SchedulesWithEditor } from '../schedules/ScheduleEditor'
import { useInterfaceScale } from '../settings/interface-scale'
import { useAppSettings } from '../settings/useAppSettings'
import { SettingsDialog } from '../settings/SettingsDialog'
import { ShortcutsOverlay } from '../shortcuts/ShortcutsOverlay'
import { StoryScreen } from '../stories/StoryView'
import { ErrorBoundary } from './ErrorBoundary'
import { FirstRun } from './FirstRun'
import { Footer } from './footer/Footer'
import { Sidebar } from './Sidebar'
import { ProjectWindows } from './sidebar/ProjectsSection'
import { KIT_POPUP_ATTRIBUTE } from '../theme/open-layers'
import { focusRailTab, focusSidebarToggle, followSidebarCommand, outOfSight, SIDEBAR_TOGGLE_SELECTOR, useSidebarVisibility, type SidebarState } from './sidebar-visibility'
import { useSidebarWidthVariable } from './sidebar-width'
import { Toolbar, type ShellView, type ToolbarProject } from './Toolbar'
import type { ViewSwitch } from './ViewZone'
import { areaOf } from './views'
import './shell.css'

export interface AppShellProps {
  project?: ToolbarProject
  /** Content of the Canvas view (ticket 05). */
  canvas?: ReactNode
  /** Content of the Session view (ticket 33). */
  session?: ReactNode
  /** Content of the Pipeline view: the board of the active Project (worfy-pipeline ticket 04). */
  pipeline?: ReactNode
  /** Content of the Run history view: the timeline of an Autopilot Run (worfy-flight-recorder ticket 18). */
  history?: ReactNode
  /**
   * The view on screen, when the caller decides it (main.tsx: a double click on a Session's Node
   * opens the Session view). Without it the shell keeps the view itself.
   */
  view?: ShellView
  onViewChange?: (view: ShellView) => void
  /**
   * Whether the Canvas has been laid out once (worfy-project-panel ticket 11, session/navigation.ts); true when left out.
   * While it has not and another view is on screen, the Canvas view is not display:none but laid out unseen — opacity
   * 0, inert, hidden from assistive technology — so React Flow, a Terminal and a Browser page take their first measure
   * of a real box, as in a window that starts on the Canvas. Once laid out it is hidden as any other view.
   */
  canvasLaidOut?: boolean
}

/** The Canvas view while it is laid out unseen: drawn into the layout, never seen and never hit. */
const UNSHOWN: CSSProperties = { opacity: 0, pointerEvents: 'none' }

/**
 * Keeps the keyboard focus when the sidebar opens, collapses or goes with the focus on something that
 * goes away with it: the browser would leave it on <body>, where Tab starts from the top of the page.
 * - The sidebar collapses to its rail with the focus in what it folds away — a row of the panel, the
 *   Project switcher, the edge: the focus goes to the icon of the section that was open (worfy-polish
 *   ticket 554). A focus on the rail stays: the rail is the same elements in both states.
 * - The button that switched it goes away with the press, as the strip has one while the sidebar is
 *   open and the toolbar one while it is collapsed (ticket 94): the focus goes to the other.
 * - Focus mode hides the sidebar whole, rail and all: the focus goes to the button of the focus mode
 *   bar (the toolbar is inert or hidden then).
 *
 * A class, for getSnapshotBeforeUpdate: the one place React lets a component read the DOM after
 * the render and before the sidebar, or the toolbar's button, is taken out of it.
 */
class SidebarFocusKeeper extends Component<{ sidebar: SidebarState; shell: RefObject<HTMLElement | null> }, object, Element | null> {
  override getSnapshotBeforeUpdate(previous: { sidebar: SidebarState }): Element | null {
    if (previous.sidebar === this.props.sidebar) return null
    const focused = document.activeElement
    if (focused == null) return null
    if (focused.matches(SIDEBAR_TOGGLE_SELECTOR) || this.props.shell.current?.querySelector('.w-sidebar')?.contains(focused) === true) return focused
    // The menu of the Project switcher is drawn on <body> and goes with the switcher: its item, or the menu itself, had the focus.
    return focused.closest(`[${KIT_POPUP_ATTRIBUTE}]`)?.querySelector('[data-project-picker]') != null ? focused : null
  }

  override componentDidUpdate(_props: unknown, _state: unknown, focused: Element | null): void {
    // Only a focus that went away with its element is moved: one that is still on screen stays.
    const shell = this.props.shell.current
    if (focused == null || shell === null || !outOfSight(focused)) return
    if (this.props.sidebar === 'collapsed' && !focused.matches(SIDEBAR_TOGGLE_SELECTOR)) focusRailTab(shell)
    // A layout effect: focus mode has made the toolbar inert — or hidden, while a tile is
    // see-through — or taken that off, before this runs.
    else focusSidebarToggle(shell)
  }

  override render(): ReactNode {
    return null
  }
}

/** The window of design F: sidebar, unified toolbar and the main area under it, and the footer across the bottom. */
export function AppShell({ project, canvas, session, pipeline, history, view: controlledView, onViewChange, canvasLaidOut = true }: AppShellProps) {
  const [ownView, setOwnView] = useState<ShellView>('canvas')
  const view = controlledView ?? ownView
  const setView = (next: ShellView) => {
    setOwnView(next)
    onViewChange?.(next)
  }
  // Apart for the normal view and focus mode, and kept in the app settings (sidebar-visibility.ts).
  const { visible: sidebarVisible, state: sidebar, toggle: toggleSidebar } = useSidebarVisibility()
  // View ▸ Toggle Sidebar (Cmd/Ctrl+B). One subscription for the life of the shell, the switch of the
  // last render — set in a layout effect, so no command finds the one of the render before.
  const latestToggle = useRef(toggleSidebar)
  useLayoutEffect(() => {
    latestToggle.current = toggleSidebar
  })
  useEffect(() => { return followSidebarCommand(() => latestToggle.current()) }, [])
  // View ▸ Library (⇧⌘L, Ctrl+Shift+L): Library of the Project this window shows.
  useLibraryMenu(project?.id)
  // The strips under the window buttons keep their size in pixels of the window at any interface scale.
  useInterfaceScale()
  // The width the person dragged the sidebar's edge to, kept while the sidebar is collapsed too (sidebar-width.ts).
  useSidebarWidthVariable()
  const shell = useRef<HTMLDivElement>(null)
  // The View buttons of the three zones, where the layout of this Machine puts them (ViewZone.tsx, worfy-layout ticket 04):
  // the one the person made, else the default — viewButtonsOf of the app settings, without a fresh copy per render.
  const layout = useAppSettings((settings) => settings.viewButtons) ?? DEFAULT_VIEW_BUTTONS
  const views: ViewSwitch = { layout, view, project, onViewChange: setView }
  const canvasUnshown = view !== 'canvas' && !canvasLaidOut
  // The weekly analytics, for who has the key of worfy's developer (worfy-insights ticket 12): without it there is no such view.
  const weekly = useWeekly()
  const leaveWeek = useEffectEvent(() => setView('canvas'))
  useEffect(() => {
    if (!weekly && view === 'week') leaveWeek()
  }, [weekly, view])

  return (
    <div ref={shell} className="w-shell" data-testid="app-shell" data-sidebar={sidebar}>
      {/* The window is a column (worfy-layout ticket 03): the row of the sidebar and the main area, and the footer under it. */}
      <div className="w-shell__body">
        {/* The button that collapses it is in its own strip at the top; while it is collapsed, the toolbar has the button that opens
            it. The one element open and collapsed, so its sections keep what they read and their badges; focus mode alone takes it away. */}
        {sidebar === 'hidden' ? null : <Sidebar collapsed={sidebar === 'collapsed'} onToggle={toggleSidebar} views={views} />}
        {/* Focus mode draws its layer in the main area (focus/focus-state.ts): over the toolbar and the
            view, next to the sidebar. */}
        <div ref={setFocusSlot} className="w-shell__main">
          <Toolbar project={project} view={view} onViewChange={setView} sidebarVisible={sidebarVisible} railVisible={sidebar === 'collapsed'} onToggleSidebar={toggleSidebar} layout={views.layout} />
          <main className={`w-shell__content w-shell__content--${view}`} aria-label={areaOf(view)}>
            {/* Both views stay mounted and the inactive one is only hidden: switching must not
                destroy what a view keeps in memory (the React Flow instance, xterm terminals). A throw
                inside one view stays in it: the sidebar and the toolbar keep working (worfy-polish 163). */}
            {/* Before its first layout an inactive Canvas stays in the layout, unseen and out of reach (canvasLaidOut). */}
            <div
              className="w-shell__view"
              data-view="canvas"
              hidden={view !== 'canvas' && !canvasUnshown}
              data-unshown={canvasUnshown ? 'true' : undefined}
              inert={canvasUnshown}
              aria-hidden={canvasUnshown ? true : undefined}
              style={canvasUnshown ? UNSHOWN : undefined}
            >
              <ErrorBoundary scope="view" name="canvas">
                {canvas}
              </ErrorBoundary>
            </div>
            <div className="w-shell__view" data-view="session" hidden={view !== 'session'}>
              <ErrorBoundary scope="view" name="session">
                {session}
              </ErrorBoundary>
            </div>
            <div className="w-shell__view" data-view="pipeline" hidden={view !== 'pipeline'}>
              <ErrorBoundary scope="view" name="pipeline">
                {pipeline}
              </ErrorBoundary>
            </div>
            <div className="w-shell__view" data-view="history" hidden={view !== 'history'}>
              <ErrorBoundary scope="view" name="history">
                {history}
              </ErrorBoundary>
            </div>
            {/* The PR inbox of the active Project (worfy-pr-inbox ticket 03): the view finds the Project itself. */}
            <div className="w-shell__view" data-view="pull-requests" hidden={view !== 'pull-requests'}>
              <ErrorBoundary scope="view" name="pull-requests">
                <PullRequestsView />
              </ErrorBoundary>
            </div>
            {/* The Jira epics of the active Project (worfy-jira ticket 01): the view finds the Project itself. */}
            <div className="w-shell__view" data-view="jira" hidden={view !== 'jira'}>
              <ErrorBoundary scope="view" name="jira">
                <JiraView shown={view === 'jira'} />
              </ErrorBoundary>
            </div>
            {/* The checks that wait for the owner in every Project (worfy-acceptance ticket 05): no Project needed. */}
            <div className="w-shell__view" data-view="acceptance" hidden={view !== 'acceptance'}>
              <ErrorBoundary scope="view" name="acceptance">
                <AcceptanceView />
              </ErrorBoundary>
            </div>
            {/* The Schedules of every Project (worfy-schedules ticket 07) and their editor (ticket 08): no Project needed. */}
            <div className="w-shell__view" data-view="schedules" hidden={view !== 'schedules'}>
              <ErrorBoundary scope="view" name="schedules">
                <SchedulesWithEditor />
              </ErrorBoundary>
            </div>
            {/* A Code story (worfy-code-stories ticket 09): openStory (stories/open.ts) opens it, Esc leaves it. */}
            <div className="w-shell__view" data-view="story" hidden={view !== 'story'}>
              <ErrorBoundary scope="view" name="story">
                <StoryScreen activeProjectId={project?.id} />
              </ErrorBoundary>
            </div>
            {/* The Changes of a Ticket (worfy-changes-view ticket 08): openChanges (changes/open.ts) opens it, «← Canvas» and Esc leave it. */}
            <div className="w-shell__view" data-view="changes" hidden={view !== 'changes'}>
              <ErrorBoundary scope="view" name="changes">
                <ChangesScreen activeProjectId={project?.id} />
              </ErrorBoundary>
            </div>
            {/* One Epic (worfy-epic-overview ticket 05): openEpicOverview (epic-overview/open.ts) opens it, «Back» and Esc leave it. */}
            <div className="w-shell__view" data-view="epic-overview" hidden={view !== 'epic-overview'}>
              <ErrorBoundary scope="view" name="epic-overview">
                <EpicOverviewScreen activeProjectId={project?.id} />
              </ErrorBoundary>
            </div>
            {weekly ? (
              <div className="w-shell__view" data-view="week" hidden={view !== 'week'}>
                <ErrorBoundary scope="view" name="week">
                  <WeekView shown={view === 'week'} />
                </ErrorBoundary>
              </div>
            ) : null}
          </main>
        </div>
      </div>
      {/* Across the whole window, outside focus mode's layer: it stays on screen in focus mode, and its version chip keeps working. */}
      <Footer views={views} />
      <SidebarFocusKeeper sidebar={sidebar} shell={shell} />
      {/* The Assistant's speech card at its rail icon, its badge and Prepare (worfy-assistant ticket 14); mounted while the sidebar is hidden too. */}
      <AssistantSpeech sidebar={sidebar} />
      {/* Getting started (worfy-onboarding ticket 13): a panel in the top right corner while shown, above the window and below its dialogs;
          in the Session view under the Session's header (owner's decision Q22). */}
      <GettingStartedPanel sessionView={view === 'session'} />
      {/* The first-run screen (worfy-harness ticket 19): over the window when open; it asks main at start whether to open. */}
      <FirstRun />
      {/* The Settings window (worfy-ui ticket 2): over everything when open; the menu's "Settings…" and the palette open it. */}
      <SettingsDialog />
      {/* The Keyboard shortcuts window (worfy-ui ticket 11): Cmd/Ctrl+/, "?", the palette; in the layer of Settings. */}
      <ShortcutsOverlay />
      {/* The worfy Guide (worfy-guide ticket 03): Help ▸ worfy Guide and the palette open it; its window is a chunk loaded on the first opening. */}
      <GuideHost />
      {/* Library (worfy-results ticket 06): every Result of a Project over any view; «View all» and the line of Code stories of Results and the palette open it. */}
      <LibraryHost />
      {/* "Link a machine…" and the windows of a Linked machine: they outlive a hidden sidebar and First run (machines/machine-dialogs.ts). */}
      <ErrorBoundary scope="section" name="MachineDialogs">
        <MachineDialogs />
      </ErrorBoundary>
      {/* Project settings and the steps of Add project: the Projects section opens them, and they outlive a hidden sidebar (worfy-polish ticket 400).
          An "Add project" that failed to render is not brought back: it would fail again at each Reload (ticket 467). */}
      <ErrorBoundary scope="section" name="ProjectWindows" onError={forgetAddProject}>
        <ProjectWindows />
      </ErrorBoundary>
      {/* Before a change closes the pages of the Project's Browsers while one has unsaved changes (projects/leave-question.ts). */}
      <ErrorBoundary scope="section" name="LeaveQuestion">
        <LeaveQuestion />
      </ErrorBoundary>
      {/* The Start Autopilot window (worfy-autopilot-queue ticket 09): the Autopilot button of an Epic frame opens it; over everything, Settings included. */}
      <StartAutopilotModal />
    </div>
  )
}
