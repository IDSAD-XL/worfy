import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { needYouCount } from '../../shared/asks/asks'
import { PROJECT_PANEL_WIDTH_DEFAULT, PROJECT_PANEL_WIDTH_MIN, projectPanelOf, type AppSettingsPatch } from '../../shared/settings/app-settings'
import { useFocusState } from '../focus/focus-state'
import { useNavigation } from '../session/navigation'
import type { RailBlock, RailBlockProps } from '../session/rail/index'
import { SessionRail } from '../session/SessionRail'
import { setAppSettings, useAppSettings } from '../settings/useAppSettings'
import { Divider } from '../theme/kit/Divider'
import { fittingInset, rightInset } from '../toast/placement'
import { useAsks } from './asks-store'
import { ContextTab } from './ContextTab'
import { PanelPlus, PinChooser } from './PanelPlus'
import { PinnedCardTab } from './PinnedCardTab'
import { usePinnedCard } from './pinned-card'
import { PROJECT_PANEL_KEY_STEP, PROJECT_PANEL_STRIP, panelPlace, panelWidthMax, type PanelPlace } from './place'
import './project-panel.css'
import { chooseTab, shownTabs, type ProjectPanelTab } from './tab'
import { WORK_SECTIONS, type WorkDetail, type WorkSection } from './work-sections'
import { useShowWork } from './work-shown'

// The Project panel (worfy-project-panel ticket 03, ADR-0119 point 2): beside the conversation of the Orchestrator,
// in place of the rail, and nowhere else (SessionView.tsx puts it there by the Layout). Three tabs: Work — the
// sections Needs you and In work, which tickets 07 and 05 build, with the details of a row in place of the
// sections and «← Work» back — Context, the Instructions of the Project and its Claude memory (ContextTab.tsx,
// ticket 06) — and Session, the blocks of the rail as they were (SessionRail.tsx). A hidden tab is not drawn. While
// the Project pins a Card, a fourth tab, Pinned Card, shows it live (PinnedCardTab.tsx, worfy-results ticket 09); «+»
// in the head opens the Schedules view or lists the Project's Cards to pin one (PanelPlus.tsx).
//
// Its place (place.ts): 320 px wide (PROJECT_PANEL_WIDTH_DEFAULT), its left edge dragged from 320 to 640 px, the width kept in the app settings
// of the Machine (`projectPanel.width`) once a gesture ends, as the sidebar's (shell/sidebar-width.ts). The
// conversation keeps at least 360 px of the Session's body, which the panel measures: short of room the panel
// narrows, then folds into a strip of 40 px, whose click opens it over the conversation until Esc. «Collapse»
// folds it by choice, kept on the Machine too (`projectPanel.collapsed`); a click on the strip in a window with
// room unfolds it again. While the Session view is shown, the toasts and Getting started stand left of whatever the panel
// takes at the window's right edge, the panel opened over the conversation included (toast/placement.ts, rightInset).

type Tab = ProjectPanelTab
const TABS: readonly { tab: Tab; label: string }[] = [
  { tab: 'work', label: 'Work' },
  { tab: 'context', label: 'Context' },
  { tab: 'session', label: 'Session' },
]
/** The tab of the Pinned Card (worfy-results ticket 09): last, and only while the Project pins a Card. */
const PINNED_TAB: { tab: Tab; label: string } = { tab: 'pinned', label: 'Pinned Card' }

export interface ProjectPanelProps extends RailBlockProps {
  /** The blocks of the tab Session: the rail's (rail/index.ts). */
  blocks: readonly RailBlock[]
  workSections?: readonly WorkSection[] | undefined
}

/**
 * A ref callback that reports the width of the element's parent, the Session's body, each time it changes. A
 * zero width (not laid out) is not reported; without a ResizeObserver (a test of another component) nothing is.
 */
function useBodyWidth(onWidth: (width: number) => void): (element: HTMLElement | null) => void {
  const observer = useRef<ResizeObserver | null>(null)
  return useCallback(
    (element: HTMLElement | null) => {
      observer.current?.disconnect()
      observer.current = null
      const body = element?.parentElement
      if (body == null || typeof ResizeObserver === 'undefined') return
      observer.current = new ResizeObserver((entries) => {
        const box = entries[entries.length - 1]?.borderBoxSize?.[0]
        const width = Math.floor(box?.inlineSize ?? body.offsetWidth)
        if (width > 0) onWidth(width)
      })
      observer.current.observe(body)
    },
    [onWidth],
  )
}

function followResize(changed: () => void): () => void {
  window.addEventListener('resize', changed)
  return () => window.removeEventListener('resize', changed)
}
const windowWidthNow = (): number => window.innerWidth

/** The width and the fold the person keeps, and the width shown while the edge is dragged or a write is under way. */
function useKept() {
  // Two selections, not one object: a fresh object on every read would never settle.
  const keptWidth = useAppSettings((settings) => projectPanelOf(settings).width)
  const keptCollapsed = useAppSettings((settings) => projectPanelOf(settings).collapsed)
  const [moving, setMoving] = useState<number | null>(null)
  // Only the answer to the last write lets go of the width it showed: an earlier one must not show an older width.
  const writes = useRef(0)
  const write = (patch: NonNullable<AppSettingsPatch['projectPanel']>) => {
    const mine = ++writes.current
    void setAppSettings({ projectPanel: patch }).then((refused) => {
      if (refused !== undefined) console.error('appSettings.set failed, the Project panel keeps this in this window only:', refused)
      else if (mine === writes.current) setMoving(null)
    })
  }
  return {
    width: moving ?? keptWidth,
    collapsed: keptCollapsed,
    move: setMoving,
    cancel: () => setMoving(null),
    commit: (width: number) => {
      setMoving(width)
      write({ width: width === PROJECT_PANEL_WIDTH_DEFAULT ? null : width })
    },
    fold: (collapsed: boolean) => write({ collapsed }),
  }
}

export function ProjectPanel({ blocks, workSections = WORK_SECTIONS, ...rail }: ProjectPanelProps) {
  const kept = useKept()
  const [room, setRoom] = useState<number | null>(null)
  const measure = useBodyWidth(setRoom)
  // The panel and the strip carry that width as `data-room` (worfy-polish ticket 211): the place follows the body a
  // render after the page is laid out at a new width, and an e2e waits until the two agree before it measures.
  // Before the body is measured the panel stands as kept: the usual window has room for it.
  const place: PanelPlace = room === null ? (kept.collapsed ? { kind: 'strip' } : { kind: 'panel', width: kept.width }) : panelPlace(room, kept.width, kept.collapsed)
  const [over, setOver] = useState(false)
  // The tab left last in this Project's panel (tab.ts): back from a Subagent's window the panel is where it was.
  const chosen = shownTabs((state) => state.byProject[rail.projectId] ?? 'work')
  // The Pinned Card's tab stands while the Project pins a Card; unpinned, the panel shows Work (worfy-results ticket 09).
  const pinned = usePinnedCard(rail.projectId)
  const shownTabList = pinned === null ? TABS : [...TABS, PINNED_TAB]
  const tab: Tab = chosen === 'pinned' && pinned === null ? 'work' : chosen
  // «+» → Pin a Card: the Project's Cards to choose from, in place of the open tab until one is chosen or Back.
  const [choosing, setChoosing] = useState(false)
  const id = useId()
  const tabs = useRef(new Map<Tab, HTMLButtonElement>())
  const strip = useRef<HTMLButtonElement>(null)

  // The panel standing beside the conversation again (a wider window) is no longer over it: a narrower window later
  // shows the strip closed. Set while rendering, as React advises for state that follows other state.
  if (over && place.kind === 'panel') setOver(false)
  // Opened over the conversation: the focus goes onto its open tab.
  const shownOver = over && place.kind === 'strip'
  // Opened over the conversation it is as wide as kept, but leaves the strip uncovered.
  const overWidth = room === null ? kept.width : Math.max(0, Math.min(kept.width, room - PROJECT_PANEL_STRIP))

  // What the panel takes at the window's right edge, for the toasts and Getting started: the panel, the strip, or the
  // strip and the panel opened over the conversation. Nothing while another view is shown: the shell keeps the
  // Session view mounted but hidden (shell/AppShell.tsx), and the toasts of the Canvas stand at the window's edge. Nor
  // while focus mode covers the views with its layer (focus/focus-state.ts). Never more than leaves a whole toast
  // inside the window (toast/placement.ts, fittingInset).
  const sessionShown = useNavigation((state) => state.view === 'session')
  const focusMode = useFocusState((state) => state.active)
  const shown = sessionShown && !focusMode
  const windowWidth = useSyncExternalStore(followResize, windowWidthNow)
  const inset = !shown ? 0 : fittingInset(place.kind === 'panel' ? place.width : PROJECT_PANEL_STRIP + (shownOver ? overWidth : 0), windowWidth)
  // The number of Asks the owner owes (ticket 07): on the tab Work and on the strip. While the panel stands open on
  // Work its Project's questions show in Needs you, so their toast does not (session/question-toast.ts, work-shown.ts).
  const asks = useAsks(rail.projectId)
  const needYou = asks === null ? 0 : needYouCount(asks.asks)
  useShowWork(shown && tab === 'work' && (place.kind === 'panel' || shownOver) ? rail.projectId : null)
  useLayoutEffect(() => {
    rightInset.setState({ inset })
  }, [inset])
  useLayoutEffect(
    () => () => {
      rightInset.setState({ inset: 0 })
    },
    [],
  )
  useEffect(() => {
    if (shownOver) tabs.current.get(tab)?.focus()
    // Only when it opens: a change of tab moves the focus itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownOver])

  const choose = (next: Tab, focus: boolean) => {
    setChoosing(false)
    chooseTab(rail.projectId, next)
    if (focus) tabs.current.get(next)?.focus()
  }
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = shownTabList.findIndex((each) => each.tab === tab)
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const next = event.key === 'Home' ? shownTabList[0] : event.key === 'End' ? shownTabList[shownTabList.length - 1] : step === 0 ? undefined : shownTabList[(at + step + shownTabList.length) % shownTabList.length]
    if (next === undefined) return
    event.preventDefault()
    choose(next.tab, true)
  }
  // Esc closes the panel opened over the conversation, and the focus goes back to the strip. A control inside
  // that used Esc itself (a menu closing) prevented its default: the panel stays.
  const onOverKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    setOver(false)
    strip.current?.focus()
  }
  const onStrip = () => {
    // Folded by choice in a window with room for it: unfolded in place. Else opened over the conversation.
    if (kept.collapsed && (room === null || panelPlace(room, kept.width, false).kind === 'panel')) kept.fold(false)
    else setOver((open) => !open)
  }

  const tabId = (each: Tab) => `${id}-tab-${each}`
  const contents = (
    <>
      <div className="w-project-panel__head">
        {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- the tabs inside take the focus; the arrows move between them (WAI-ARIA tabs). */}
        <div className="w-project-panel__tabs" role="tablist" aria-label="Project panel" onKeyDown={onTabKey}>
          {shownTabList.map((each) => {
            const selected = each.tab === tab
            const counted = each.tab === 'work' && needYou > 0
            return (
              <button
                key={each.tab}
                ref={(element) => {
                  if (element === null) tabs.current.delete(each.tab)
                  else tabs.current.set(each.tab, element)
                }}
                type="button"
                role="tab"
                className="w-hover-block"
                id={tabId(each.tab)}
                aria-selected={selected}
                aria-controls={selected ? `${id}-panel` : undefined}
                tabIndex={selected ? 0 : -1}
                data-tab={each.tab}
                aria-label={counted ? `${each.label}, ${needYou} need you` : undefined}
                onClick={() => choose(each.tab, false)}
              >
                {each.label}
                {counted ? (
                  <span className="w-project-panel__count" data-testid="project-panel-need-you" aria-hidden="true">
                    {needYou}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <PanelPlus onPinACard={() => setChoosing(true)} />
        {shownOver ? null : (
          <button type="button" className="w-project-panel__collapse" aria-label="Collapse the Project panel" title="Collapse the Project panel" onClick={() => kept.fold(true)}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 4l4 4-4 4" />
            </svg>
          </button>
        )}
      </div>
      <div className="w-project-panel__body" role="tabpanel" id={`${id}-panel`} aria-labelledby={tabId(tab)}>
        {choosing ? (
          <PinChooser projectId={rail.projectId} onDone={() => setChoosing(false)} />
        ) : tab === 'work' ? (
          <WorkTab rail={rail} sections={workSections} />
        ) : tab === 'context' ? (
          <ContextTab projectId={rail.projectId} />
        ) : tab === 'pinned' && pinned !== null ? (
          <PinnedCardTab projectId={rail.projectId} cardId={pinned} />
        ) : (
          <SessionRail blocks={blocks} {...rail} />
        )}
      </div>
    </>
  )

  if (place.kind === 'panel') {
    return (
      <aside ref={measure} className="w-project-panel" aria-label="Project panel" data-testid="project-panel" data-room={room ?? undefined} style={{ width: `${place.width}px` }}>
        <Divider
          className="w-project-panel__resize"
          value={place.width}
          min={PROJECT_PANEL_WIDTH_MIN}
          max={room === null ? panelWidthMax(Number.POSITIVE_INFINITY) : panelWidthMax(room)}
          step={PROJECT_PANEL_KEY_STEP}
          reset={PROJECT_PANEL_WIDTH_DEFAULT}
          perPixel={() => 1}
          round={Math.round}
          growsLeft
          onMove={kept.move}
          onCommit={kept.commit}
          onCancel={kept.cancel}
          label="Resize the Project panel"
          title={`Drag to resize. Double-click: ${PROJECT_PANEL_WIDTH_DEFAULT} px`}
          testId="project-panel-resize"
        />
        {contents}
      </aside>
    )
  }
  return (
    <>
      <div ref={measure} className="w-project-panel-strip" data-testid="project-panel-strip" data-room={room ?? undefined}>
        <button
          ref={strip}
          type="button"
          className="w-project-panel-strip__button"
          aria-label="Show the Project panel"
          title="Show the Project panel"
          aria-expanded={shownOver}
          aria-controls={shownOver ? `${id}-over` : undefined}
          aria-description={needYou > 0 ? `${needYou} need you` : undefined}
          onClick={onStrip}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="2" />
            <path d="M10 2.5v11" />
          </svg>
        </button>
        {needYou > 0 ? (
          <span className="w-project-panel__count" data-testid="project-panel-strip-need-you" aria-hidden="true">
            {needYou}
          </span>
        ) : null}
      </div>
      {shownOver ? (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc closes the panel: the keys come up from its tabs and controls; it is not a control itself.
        <aside id={`${id}-over`} className="w-project-panel w-project-panel--over" aria-label="Project panel" data-testid="project-panel" data-over="true" style={{ width: `${overWidth}px` }} onKeyDown={onOverKey}>
          {contents}
        </aside>
      ) : null}
    </>
  )
}

/** The tab Work: its sections, or the details one of them opened, with «← Work» back. */
function WorkTab({ rail, sections }: { rail: RailBlockProps; sections: readonly WorkSection[] }) {
  const [detail, setDetail] = useState<WorkDetail | null>(null)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (detail !== null) back.current?.focus()
  }, [detail])
  if (detail !== null) {
    return (
      <div className="w-project-panel__detail" data-testid="project-panel-detail">
        <button ref={back} type="button" className="w-link w-project-panel__back" aria-label="Back to Work" onClick={() => setDetail(null)}>
          <span aria-hidden="true">←</span> Work
        </button>
        <h2 className="w-project-panel__detail-title">{detail.title}</h2>
        {detail.body}
      </div>
    )
  }
  return (
    <div className="w-project-panel__work" data-testid="project-panel-work">
      {sections.map(({ id, Component }) => (
        <Component key={id} projectId={rail.projectId} nodeId={rail.nodeId} sessionId={rail.sessionId} claudeSessionId={rail.claudeSessionId} openDetail={setDetail} />
      ))}
    </div>
  )
}
