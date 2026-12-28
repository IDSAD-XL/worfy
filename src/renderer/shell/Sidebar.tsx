import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { worstLevel, type HealthLevel } from '../../shared/health/severity'
import { uncheckedText, type Check, type FirstRunReport } from '../../shared/ipc/first-run'
import { SHORTCUTS } from '../../shared/shortcuts'
import { useFocusState } from '../focus/focus-state'
import { hasPreloadBridge, invoke, showSubscribeError, subscribe } from '../ipc'
import { openHealthCheck, openSettings } from '../settings/settings-window'
import { label } from '../shortcuts/match'
import { GearIcon } from '../theme/GearIcon'
import { KIT_DIALOG_ATTRIBUTE } from '../theme/kit/Dialog'
import { Tooltip } from '../theme/kit/Tooltip'
import { KIT_POPUP_ATTRIBUTE } from '../theme/open-layers'
import { ErrorBoundary } from './ErrorBoundary'
import { useFirstRun } from './first-run-store'
import { ProjectSwitcher } from './ProjectSwitcher'
import { collectExtensions, type ShellExtension } from './registry'
import { pickSection, showSidebarSection, useRailBadge, useSidebarScope } from './sidebar-scope'
import { SidebarResizeHandle } from './SidebarResizeHandle'
import { SidebarToggle } from './sidebar-visibility'
import { ViewZone, type ViewSwitch } from './ViewZone'

// Each sidebar section is its own file, src/renderer/shell/sidebar/<Name>Section.tsx, with a
// default-exported component, `export const order = <number>` and, for its rail button, `railTitle`,
// `RailIcon` and `railEnd` (registry.ts). This file never changes when a section is added.
//
// The layout is variant C of the sidebar prototype (worfy-polish ticket 94): a strip as high as the
// toolbar with the room for the traffic lights, the button that collapses the sidebar and the Project
// switcher; under it a rail with a button per section and the panel, which shows one section at a
// time. Every section stays mounted while another one is shown — it keeps what it read, and its badge
// on the rail stays current — and the ones not chosen are only hidden.
//
// Collapsed (worfy-polish ticket 554), the rail is all that is left of it, under the toolbar: the strip,
// the switcher and the edge go, and the panel is hidden with every section still mounted, for the same
// two reasons. No icon is the chosen one then; a press on one opens the sidebar on its section.
const sections = collectExtensions(import.meta.glob('./sidebar/*Section.tsx', { eager: true }))

export interface SidebarViewProps {
  sections: readonly ShellExtension[]
  /** Collapses or opens the sidebar: the button in the strip at the top, and the icons of the rail; without it (a unit test) there is no button. */
  onToggle?: () => void
  /** Only the rail is on screen. */
  collapsed?: boolean
  /** The edge that changes the sidebar's width (worfy-polish ticket 158); without it (a unit test) there is none. */
  resizable?: boolean
  /** The View buttons of the Sidebar zone, under the sections of the top (worfy-layout ticket 04); without it there are none. */
  views?: ViewSwitch
}

/** The name of a section on the rail: its own, or the file name without "Section". */
const railTitle = (section: ShellExtension): string => section.rail?.title ?? section.id.replace(/Section$/, '')

function PlainIcon(): ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
    </svg>
  )
}

function RailBadgeMark({ id }: { id: string }) {
  const badge = useRailBadge(id)
  if (badge === undefined) return null
  return badge.count === undefined ? (
    <span className="w-sidebar__rail-dot" data-tone={badge.tone} data-testid="sidebar-rail-badge" aria-hidden="true" />
  ) : (
    <span className="w-sidebar__rail-count w-mono" data-tone={badge.tone} data-testid="sidebar-rail-badge" aria-hidden="true">
      {badge.count > 99 ? '99+' : badge.count}
    </span>
  )
}

interface RailTabProps {
  section: ShellExtension
  /** Its section is on screen, in the panel. */
  selected: boolean
  /** The one Tab stop of the rail. */
  tabStop: boolean
  /** The first of the sections at the foot of the rail (`railEnd`). */
  first: boolean
  tabId: string
  panelId: string
  onSelect: () => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
}

function RailTab({ section, selected, tabStop, first, tabId, panelId, onSelect, onKeyDown }: RailTabProps) {
  const title = railTitle(section)
  const badge = useRailBadge(section.id)
  const Icon = section.rail?.Icon ?? PlainIcon
  return (
    <Tooltip label={badge === undefined ? title : `${title} — ${badge.label}`} side="right">
      {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props -- aria-description is ARIA 1.3, which Chromium reads; the plugin's list stops at 1.2. */}
      <button
        type="button"
        role="tab"
        id={tabId}
        className="w-sidebar__rail-button"
        aria-selected={selected}
        aria-expanded={selected}
        aria-controls={panelId}
        aria-label={title}
        // A screen reader hears the badge as the description of the tab; its name stays the section's.
        aria-description={badge?.label}
        tabIndex={tabStop ? 0 : -1}
        data-section-tab={section.id}
        // The first of the sections at the foot of the rail: the room above it pushes them down (shell.css).
        data-rail-foot={first ? '' : undefined}
        onClick={onSelect}
        onKeyDown={onKeyDown}
      >
        <Icon />
        <RailBadgeMark id={section.id} />
      </button>
    </Tooltip>
  )
}

/**
 * The Health check report as main keeps it (worfy-auth-check ticket 03): the last one at mount
 * (`firstRun.health`, which checks nothing), then every change main sends. A report heard from the
 * event is newer than the answer to the first call, so that answer is dropped then. Without the
 * preload bridge (a unit test that sets none) there is no report.
 */
function useHealthReport(): FirstRunReport | null {
  const [report, setReport] = useState<FirstRunReport | null>(null)
  useEffect(() => {
    if (!hasPreloadBridge()) return undefined
    let live = true
    let heard = false
    let stop = (): void => undefined
    try {
      stop = subscribe('firstRun.reportChanged', (next) => {
        heard = true
        setReport(next)
      })
    } catch (error) {
      showSubscribeError('firstRun.reportChanged', error)
    }
    void invoke('firstRun.health').then((result) => {
      if (live && !heard && result.ok) setReport(result.value)
    })
    return () => {
      live = false
      stop()
    }
  }, [])
  return report
}

/** A row's name in the tooltip: with its Project, for a row of the Projects group. */
const rowName = (check: Check): string => (check.project === undefined ? check.title : `${check.title} (${check.project.name})`)

/** At most three names, then how many more. */
function names(rows: readonly Check[]): string {
  const shown = rows.slice(0, 3).map(rowName).join(', ')
  return rows.length > 3 ? `${shown} and ${rows.length - 3} more` : shown
}

/**
 * Why the dot of the Health check button is what it is (spec, the icon's colour): the critical rows
 * that are not `ok`, the other rows that are not, and each row that could not be checked as
 * "Couldn't check: <reason>" — such a row never counts as critical (Q2) — or "checking: <names>" while its check runs.
 */
function healthReason(report: FirstRunReport | null, level: HealthLevel, checking: boolean): string {
  if (report === null) return 'not checked yet'
  if (checking) return 'checking…'
  if (level === 'ok') return 'everything works'
  const open = report.checks.filter((check) => check.status !== 'ok' && check.status !== 'unknown')
  const critical = open.filter((check) => check.severity === 'critical')
  const other = open.filter((check) => check.severity !== 'critical')
  const unknown = report.checks.filter((check) => check.status === 'unknown' && check.running !== true)
  const running = report.checks.filter((check) => check.running === true)
  return [
    critical.length > 0 ? `critical: ${names(critical)}` : null,
    other.length > 0 ? `non-critical: ${names(other)}` : null,
    ...unknown.map((check) => `${uncheckedText(check)} (${rowName(check)})`),
    running.length > 0 ? `checking: ${names(running)}` : null,
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

/** The dot of each level, in the look of a rail badge (RailBadgeMark): red, yellow, none, a grey ring. */
const HEALTH_TONE: Record<HealthLevel, string | null> = { critical: 'critical', 'non-critical': 'warning', ok: null, pending: 'pending' }

const healthIcon = (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {/* A heart with a pulse line through it: the health of the Machine, not a section of the sidebar. */}
    <path d="M8 13.5C4.5 11.2 2 8.9 2 6.1A3 3 0 0 1 8 4.6A3 3 0 0 1 14 6.1C14 8.9 11.5 11.2 8 13.5Z" />
    <path d="M3.2 8.2H6L7 6.6L8.6 9.6L9.6 8.2H12.8" />
  </svg>
)

/**
 * The Health check button of the rail (worfy-auth-check ticket 04; spec, the solution, point 3): above
 * the sections of the foot, always there. Not a tab — it shows nothing in the sidebar and opens
 * Settings → Health. Its dot is the worst level of the report of this Machine and every open Project
 * (Q3, Q4): red — a critical row is not `ok`; yellow — only non-critical rows are not; none — every row
 * is; a grey ring — no report yet, "Check again" runs, or a row is still being checked and nothing else is wrong. It runs no check itself and shows no toast (Q9).
 */
export function HealthRailButton() {
  const report = useHealthReport()
  const checking = useFirstRun((state) => state.checking)
  const level = worstLevel(report, checking)
  const reason = healthReason(report, level, checking)
  const tone = HEALTH_TONE[level]
  return (
    <Tooltip label={`Health check — ${reason}`} side="right">
      {/* eslint-disable-next-line jsx-a11y/role-supports-aria-props -- aria-description is ARIA 1.3, which Chromium reads; the plugin's list stops at 1.2. */}
      <button
        type="button"
        className="w-sidebar__rail-button w-sidebar__health"
        aria-label="Health check"
        aria-description={reason}
        data-health={level}
        onClick={openHealthCheck}
      >
        {healthIcon}
        {tone === null ? null : <span className="w-sidebar__rail-dot" data-tone={tone} data-testid="health-rail-dot" aria-hidden="true" />}
      </button>
    </Tooltip>
  )
}

/** Gives the keyboard focus to the icon of the section that is open, or was before the sidebar collapsed. */
export function focusRailTab(within: ParentNode): void {
  within.querySelector<HTMLElement>('[data-section-tab][tabindex="0"]')?.focus({ preventScroll: true })
}

export function SidebarView({ sections, onToggle, collapsed = false, resizable = false, views }: SidebarViewProps) {
  const base = useId()
  const saved = useSidebarScope((state) => state.section)
  // Focus mode has its own button for the sidebar in its bar (focus/FocusMode.tsx); one is enough.
  const focusMode = useFocusState((state) => state.active)
  const ordered = [...sections.filter((section) => !section.rail?.end), ...sections.filter((section) => section.rail?.end)]
  const active = pickSection(
    saved,
    ordered.map((section) => section.id),
    ordered.filter((section) => section.rail?.start !== false).map((section) => section.id),
  )
  const rail = useRef<HTMLDivElement>(null)
  const tabId = (id: string) => `${base}-tab-${id}`
  const panelId = (id: string) => `${base}-panel-${id}`

  // Collapsed, the arrows move the focus alone, so the Tab stop is where they left it, not the section last open.
  const [walkedTo, setWalkedTo] = useState<string | null>(null)
  if (!collapsed && walkedTo !== null) setWalkedTo(null)
  const tabStop = collapsed ? (walkedTo ?? active) : active

  // A menu of a row is drawn on <body> and would stay over the window without its panel: the focus leaves it for the
  // icon of the section, which closes it (theme/kit/ContextMenu.tsx). React hands the panel the focus of its portals too.
  const nav = useRef<HTMLElement>(null)
  const panelFocus = useRef<Element | null>(null)
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (!collapsed || nav.current === null || focused === null || focused !== panelFocus.current) return
    const popup = focused.closest(`[${KIT_POPUP_ATTRIBUTE}]`)
    if (popup !== null && !popup.hasAttribute(KIT_DIALOG_ATTRIBUTE)) focusRailTab(nav.current)
  }, [collapsed])

  // The rail is one tab stop: ↑ and ↓ walk it and wrap round, Home and End go to its ends, and the
  // section under the focus is shown at once (the tabs pattern with automatic activation) — but not
  // while the sidebar is collapsed: walking the icons must not open it, Enter and Space do.
  const onKeyDown = (index: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = ordered.length - 1
    const next = event.key === 'ArrowDown' ? (index === last ? 0 : index + 1) : event.key === 'ArrowUp' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
    if (next === null) return
    event.preventDefault()
    const section = ordered[next]
    if (section === undefined) return
    if (collapsed) setWalkedTo(section.id)
    else showSidebarSection(section.id)
    rail.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  // A press on an icon: its section, in an open sidebar. On the icon of the section already open it collapses the sidebar;
  // not in focus mode, where the rail would go with it (its own button and Cmd/Ctrl+B do that).
  const onSelect = (id: string) => {
    const open = !collapsed && id === active
    showSidebarSection(id)
    if (collapsed || (open && !focusMode)) onToggle?.()
  }

  const top = ordered.filter((section) => !section.rail?.end)
  const tab = (section: ShellExtension, index: number) => (
    <RailTab
      key={section.id}
      section={section}
      selected={!collapsed && section.id === active}
      tabStop={section.id === tabStop}
      first={index === top.length}
      tabId={tabId(section.id)}
      panelId={panelId(section.id)}
      onSelect={() => onSelect(section.id)}
      onKeyDown={onKeyDown(index)}
    />
  )
  return (
    <nav ref={nav} aria-label="Sidebar" className="w-sidebar" data-collapsed={collapsed ? '' : undefined}>
      {collapsed ? null : (
        <>
          {/* Room for the native traffic lights, the wordmark and, at the right edge, the button that collapses the sidebar
              (the owner's layout, 2026-11-10). Dragging here moves the window; the button does not drag. */}
          <div className="w-sidebar__titlebar">
            <span className="w-sidebar__wordmark" data-testid="sidebar-wordmark">
              worfy
            </span>
            <span className="w-sidebar__titlebar-gap" />
            {onToggle !== undefined && !focusMode ? <SidebarToggle className="w-sidebar__icon-button" visible onToggle={onToggle} /> : null}
          </div>
          {/* The Project switcher across the whole sidebar, under the strip: a long Project name has room. */}
          <div className="w-sidebar__switcher">
            <ProjectSwitcher />
          </div>
        </>
      )}
      <div className="w-sidebar__body">
        <div className="w-sidebar__rail">
          {/* Only the tabs are in the tablist: Settings and Health check open a dialog, not a section. The
              tablist lays out no box of its own (shell.css), so Health check, after it here, is drawn
              above the sections of the foot, and the rail stays one tablist with one Tab stop. */}
          <div ref={rail} role="tablist" aria-label="Sidebar sections" aria-orientation="vertical" className="w-sidebar__tabs">
            {ordered.map(tab)}
          </div>
          {/* The View buttons of the Sidebar zone (ViewZone.tsx): a block of their own under a line, after the tabs of
              the top and before Health check — not tabs, as a press switches the main area, not the panel. */}
          {views === undefined ? null : <ViewZone zone="rail" views={views} sectionNames={new Set(ordered.map(railTitle))} />}
          <HealthRailButton />
          <Tooltip label={`Settings (${label(SHORTCUTS.settings)})`} side="right">
            <button type="button" className="w-sidebar__rail-button" aria-label="Settings" onClick={() => openSettings()}>
              <GearIcon size={18} />
            </button>
          </Tooltip>
        </div>
        <div className="w-sidebar__sections" hidden={collapsed} onFocus={(event) => (panelFocus.current = event.target)}>
          {ordered.map(({ id, Component }) => (
            <div key={id} className="w-sidebar__section" data-section={id} role="tabpanel" id={panelId(id)} aria-labelledby={tabId(id)} hidden={id !== active}>
              {/* A throw inside one section stays in it: the rail and the other sections keep working (worfy-polish 163). */}
              <ErrorBoundary scope="section" name={id}>
                <Component />
              </ErrorBoundary>
            </div>
          ))}
        </div>
      </div>
      {/* Last in the sidebar: its right edge, over the border, drawn above the panel. */}
      {resizable && !collapsed ? <SidebarResizeHandle /> : null}
    </nav>
  )
}

export function Sidebar({ onToggle, collapsed, views }: { onToggle?: () => void; collapsed?: boolean; views?: ViewSwitch }) {
  return <SidebarView sections={sections} onToggle={onToggle} collapsed={collapsed} resizable views={views} />
}
