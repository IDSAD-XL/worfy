import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type WheelEvent } from 'react'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import type { LayoutNode } from '../../shared/layout/types'
import { SHORTCUTS } from '../../shared/shortcuts'
import { flattenSubagents } from '../../shared/transcript/subagents'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import { useOrchestratorView, useOrchestratorViews } from '../canvas/nodes/orchestrator-view'
import { useLayout } from '../canvas/useLayout'
import { useSubagentTree } from '../claude-home/subagents'
import { useClaudeHome } from '../claude-home/useClaudeHome'
import { invoke } from '../ipc'
import { useProjects } from '../projects/useProjects'
import { matches } from '../shortcuts/match'
import { HINT_ATTRIBUTE, hintProps } from '../theme/kit/hint'
import { Menu, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../theme/kit/Menu'
import { Tab, TabList, TabPanel, Tabs } from '../theme/kit/Tabs'
import type { Status } from '../theme/primitives'
import { SUBAGENT_CHIPS } from './format'
import { openOrchestrator, openSession, showInstead, useNavigation, type OpenedSession } from './navigation'
import { ensureProject, useSessionNodeViews, useViewsAnswered } from './node-sessions'
import { pickerSessions, type PickerSession } from './session-picker'
import { ORCHESTRATOR_TAB, orchestratorItem, tabItem, type TabInput, type TabItem } from './session-tab-items'
import { canonical, changeTabs, closeTab, neighbour, noteVendors, openedOf, startRow, tabKey, tabOf, tabShowing, tabsNow, useRow, withoutGone } from './session-tabs'
import './session-tabs.css'

// The row of tabs over the Session view (worfy-polish ticket 552), in the place of the drop-down its header had (ticket
// 44): the Orchestrator, then the Sessions the person has open in this Project, as the open files of an IDE. Which they
// are, and how the row is kept, is session-tabs.ts; what each draws is session-tab-items.ts.
//
// - ✕, the middle button and Delete close a tab, never its Session: the process, the Node and the chat stay. The tab
//   right of the one shown shows next, else the one left of it. So it does when the Node of the Session shown leaves the
//   Canvas (removed, archived, hidden), whose tab goes with it.
// - The arrows move the focus alone; Enter or Space shows the Session. ⌃Tab and ⌃⇧Tab go round the tabs from anywhere in
//   the view, the message field too, whose focus moves to the next Session's field; a terminal keeps the keys.
// - A press on the tab shown leaves a transcript open under it («Open in Sequence», the palette) for the Session itself.
// - «All Sessions» at the end lists every Session on the Canvas (session-picker.ts), so a closed tab is not a lost way.
// - The row scrolls sideways by the wheel, with no scrollbar; an edge with tabs behind it fades, and the tab shown is kept
//   in sight until the person scrolls away from it.
//
// This component alone follows the states of the Sessions: the view under it (`children`) is the same element on every
// change of theirs, so React does not draw the chat again.

/** The room kept beside the tab brought into sight, so the faded edge (session-tabs.css, --w-session-tabs-fade) does not cover it. */
const EDGE = 24

/** Asks main for the Orchestrator's view, so its tab has its state while another Session is shown. */
function FollowOrchestrator({ nodeId }: { nodeId: string }) {
  useOrchestratorView(nodeId)
  return null
}

/** The message field of the Session shown (MessageInput.tsx); a Session that does not run has it off, and it takes no focus. */
const FIELD = '.w-composer__field:enabled'

const Dot = ({ status }: { status: Status }) => <span className="w-session-dot" data-status={status} aria-hidden="true" />

interface TabHandlers {
  /** A press on the tab that is shown already, of which the kit's Tabs say nothing. */
  onPressShown: (item: TabItem) => void
  onClose: (key: string) => void
  onKeyDown: (event: ReactKeyboardEvent, key: string) => void
}

/** One tab: the state's dot and the name, and beside them, not inside the tab, its ✕; the Orchestrator's has none.
 *  A tablist holds tabs alone, so the ✕ is for the mouse only: the keyboard and a screen reader have Delete on the tab. */
function SessionTabView({ item, selected, onPressShown, onClose, onKeyDown }: { item: TabItem; selected: boolean } & TabHandlers) {
  const { key, title, chip, running } = item
  const closable = key !== ORCHESTRATOR_TAB
  return (
    <div
      className="w-session-tabs__tab"
      role="presentation"
      data-testid="session-tab"
      data-key={key}
      data-selected={selected ? '' : undefined}
      // The middle button closes; its press would otherwise start the page's own scrolling.
      onMouseDown={(event) => { if (event.button === 1) event.preventDefault() }}
      onAuxClick={(event) => { if (event.button === 1 && closable) onClose(key) }}
    >
      <Tab value={key} className="w-session-tabs__open" {...{ [HINT_ATTRIBUTE]: `${title} · ${chip.label}` }} aria-keyshortcuts={closable ? 'Delete' : undefined} onClick={() => { if (selected) onPressShown(item) }} onKeyDown={(event) => onKeyDown(event, key)}>
        <Dot status={chip.status} />
        <span className="w-session-tabs__title">{title}</span>
        <span className="w-session-tabs__state">, {chip.label}</span>
      </Tab>
      {closable ? (
        <button
          type="button"
          className="w-session-tabs__close"
          tabIndex={-1}
          aria-hidden="true"
          {...hintProps(running ? 'Close tab. The Session goes on' : 'Close tab')}
          data-testid="session-tab-close"
          // The focus stays where it is, in the message field as a rule: the button is gone after the click.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onClose(key)}
        >
          <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      ) : null}
    </div>
  )
}

/** The tab of a Subagent's window: its name and status come from its Session's tree. */
function SubagentTab({ root, item, subagent, ...rest }: { root: string | undefined; item: TabItem; subagent: NonNullable<TabItem['subagent']>; selected: boolean } & TabHandlers) {
  const info = flattenSubagents(useSubagentTree(root, subagent.sessionId)).find((each) => each.agentId === subagent.agentId)
  const named = info === undefined ? item : { ...item, title: `Subagent ${info.name ?? subagentTypeLabel(info.subagentType) ?? subagent.agentId}`, chip: SUBAGENT_CHIPS[info.status], running: info.status === 'running' }
  return <SessionTabView item={named} {...rest} />
}

/** «All Sessions»: the Orchestrator, the Sessions that run, the rest; a choice shows the Session on its tab. */
function AllSessions({ sessions, shown }: { sessions: readonly PickerSession[]; shown: string | null }) {
  const [open, setOpen] = useState(false)
  const group = (entry: PickerSession): number => (entry.orchestrator ? 0 : entry.running ? 1 : 2)
  const trigger = (
    <button type="button" className="w-session-tabs__all" aria-label="All Sessions" {...{ [HINT_ATTRIBUTE]: 'All Sessions' }} data-testid="session-all">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 6.5l4 4 4-4" />
      </svg>
    </button>
  )
  return (
    <Menu open={open} onOpenChange={setOpen} trigger={trigger} label="All Sessions" className="w-session-all" testId="session-all-menu">
      <MenuRadioGroup value={shown} aria-label="All Sessions">
        {sessions.map((entry, index) => {
          const before = sessions[index - 1]
          return [
            before !== undefined && group(before) !== group(entry) ? <MenuSeparator key={`${entry.nodeId}:line`} className="w-session-all__line" /> : null,
            <MenuRadioItem key={entry.nodeId} value={entry.nodeId} className="w-row w-session-all__item" title={entry.title} testId="session-all-item" data-node-id={entry.nodeId} closeOnClick onClick={() => openSession(entry.opens)}>
              <Dot status={entry.chip.status} />
              <span className="w-row__label">{entry.title}</span>
              <span className="w-row__trailing">{entry.chip.label}</span>
            </MenuRadioItem>,
          ]
        })}
      </MenuRadioGroup>
    </Menu>
  )
}

/** The Projects whose saved tabs this window has checked for a transcript that is gone. */
const checked = new Set<string>()

/** Closes the saved tabs whose transcript is gone (Claude Code deletes old ones): asked of main once per Project and window. */
async function dropWithoutTranscript(projectId: string, root: string, input: TabInput): Promise<void> {
  const ofOtherVendor = (nodeId: string): boolean => {
    const vendor = input.nodes.find((node) => node.id === nodeId)?.data.vendor
    return vendor !== undefined && vendor !== UNNAMED_VENDOR
  }
  await Promise.all(
    tabsNow(projectId).map(async (tab) => {
      const item = tabItem(tab, input)
      const read = item.opens?.external
      // Another Vendor's transcript is no file of the Claude home: main may not have its list yet.
      if (read === undefined || item.running || tab.vendor !== undefined || ofOtherVendor(tab.nodeId)) return
      const ask = { projectRoot: root, sessionId: read.sessionId, back: { bytes: 1 } }
      const result = await (read.agentId === undefined ? invoke('claudeHome.transcript', ask) : invoke('claudeHome.subagentTranscript', { ...ask, agentId: read.agentId }))
      const opened = useNavigation.getState().opened[projectId]
      const shown = opened !== undefined && tabKey(tabOf(opened, input.nodes)) === item.key
      if (result.ok && !result.value.found && !shown) closeTab(projectId, item.key)
    }),
  )
}

const NO_NODES: readonly LayoutNode[] = []

export interface SessionTabsProps {
  projectId: string
  /** What the Session view shows; null: the Project's Orchestrator (navigation.ts, useOpenedSession). */
  shown: OpenedSession | null
  /** The view under the row. */
  children: ReactNode
}

export function SessionTabs({ projectId, shown, children }: SessionTabsProps) {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const { live, history, error, unconfirmed } = useClaudeHome(root)
  const nodes = useLayout(projectId).state?.layout.nodes
  const orchestrators = useOrchestratorViews()
  const sessionNodes = useSessionNodeViews()
  useEffect(() => { ensureProject(projectId) }, [projectId])
  const answered = useViewsAnswered(projectId)
  const row = useRow(projectId)
  const lastOpened = useNavigation((store) => store.opened[projectId])
  const list = useRef<HTMLDivElement>(null)
  /** ⌃Tab, a ✕ or a Node that went took the person from the message field: the field of the Session shown next takes the focus. */
  const fieldNext = useRef(false)
  /** The focus is in the message field. React tells no blur of a field a render takes off the page, so this is still so in the effects of that render. */
  const writing = useRef(false)

  const input = useMemo<TabInput>(() => ({ projectId, nodes: nodes ?? NO_NODES, orchestrators, sessionNodes, live, history }), [projectId, nodes, orchestrators, sessionNodes, live, history])
  const sessions = useMemo(() => pickerSessions(input), [input])
  const orchestratorNode = nodes?.find((node) => node.kind === 'orchestrator')
  const shownTab = shown === null ? null : tabOf(shown, nodes)
  const selected = shownTab === null || (shownTab.nodeId === orchestratorNode?.id && shownTab.agentId === undefined) ? ORCHESTRATOR_TAB : tabKey(shownTab)
  const items = useMemo(() => {
    const kept = nodes === undefined ? row.tabs : withoutGone(canonical(row.tabs, nodes), nodes)
    // What is shown has a tab, whichever way it came to be shown.
    const found = shown === null ? null : tabOf(shown, nodes)
    const tabs = found === null || selected === ORCHESTRATOR_TAB || kept.some((tab) => tabKey(tab) === selected) ? kept : [...kept, found]
    return [orchestratorItem(input), ...tabs.map((tab) => tabItem(tab, input))]
  }, [input, nodes, row.tabs, shown, selected])

  // The Layout changed, or the row: tabs take the Nodes their Sessions have, and go with the ones that left the Canvas.
  useLayoutEffect(() => {
    if (nodes === undefined) return
    const before = canonical(tabsNow(projectId), nodes)
    const rest = withoutGone(before, nodes)
    const last = lastOpened === undefined ? undefined : tabShowing(before, lastOpened, nodes)
    if (last !== undefined && !rest.includes(last)) {
      const next = neighbour(before, tabKey(last), rest)
      // Its field left the page with it, or stands under the Orchestrator's name until the neighbour is drawn.
      fieldNext.current ||= writing.current
      showInstead(projectId, next === null ? null : (tabItem(next, input).opens ?? openedOf(next, projectId)))
    }
    changeTabs(projectId, () => rest)
  }, [projectId, nodes, row.tabs, lastOpened, input])

  // The first row of the Project: once the Nodes, what worfy runs and Claude Code's registry are known.
  const known = nodes !== undefined && answered && unconfirmed === undefined && (live !== undefined || error !== undefined)
  useEffect(() => {
    if (!known || row.started) return
    startRow(projectId, sessions.filter((entry) => entry.running && !entry.orchestrator).map((entry) => ({ ...tabOf(entry.opens, input.nodes), placed: true as const })))
  }, [known, row.started, projectId, sessions, input.nodes])
  useEffect(() => { noteVendors(projectId, history) }, [projectId, history, row.tabs])
  useEffect(() => {
    if (!known || !row.started || root === undefined || live === undefined || checked.has(projectId)) return
    checked.add(projectId)
    void dropWithoutTranscript(projectId, root, input)
  }, [known, row.started, projectId, root, live, input])

  const show = (item: TabItem) => {
    if (item.opens === null) void openOrchestrator(projectId)
    else openSession(item.opens)
  }
  /** Under the tab shown may stand a transcript of its Session, read-only: a press on the tab shows the Session itself. */
  const showItself = (item: TabItem) => {
    const read = shown?.external
    if (read !== undefined && (item.opens?.external?.sessionId !== read.sessionId || item.opens.external.agentId !== read.agentId)) show(item)
  }

  /** The person moved along the row by the wheel or the keys: it stays where they left it until another Session is shown. */
  const scrolledAway = useRef(false)
  /** The tab the focus goes to once the row is drawn again: the one after a tab closed by Delete, or the one ⌃Tab came to. */
  const focusNext = useRef<string | null>(null)
  const fieldElement = (): HTMLElement | null => list.current?.closest('.w-session-view')?.querySelector<HTMLElement>(FIELD) ?? null
  const leaveField = () => {
    const field = fieldElement()
    if (field !== null) fieldNext.current = field === document.activeElement
  }
  const tabElement = (key: string): HTMLElement | undefined => [...(list.current?.children ?? [])].find((each): each is HTMLElement => each instanceof HTMLElement && each.dataset['key'] === key)

  /** The tab after `key` once it is closed: the one right of it, else the one left of it. */
  const after = (key: string): TabItem | undefined => {
    const at = items.findIndex((item) => item.key === key)
    return items[at + 1] ?? items[at - 1]
  }
  const close = (key: string) => {
    const next = after(key)
    if (key === selected && next !== undefined) {
      leaveField()
      showInstead(projectId, next.key === ORCHESTRATOR_TAB ? null : next.opens)
    }
    closeTab(projectId, key)
  }

  // ── the keys ──
  const onTabKey = (event: ReactKeyboardEvent, key: string) => {
    // A state that changes meanwhile must not pull the row back to the tab shown.
    scrolledAway.current = true
    if (event.key !== 'Delete' && event.key !== 'Backspace') return
    event.preventDefault()
    if (key === ORCHESTRATOR_TAB || event.repeat) return
    focusNext.current = after(key)?.key ?? null
    close(key)
  }
  const step = useEffectEvent((event: KeyboardEvent) => {
    const back = matches(event, SHORTCUTS.previousTab)
    if (!back && !matches(event, SHORTCUTS.nextTab)) return
    const target = event.target instanceof Element ? event.target : null
    // A dialog over the view keeps its keys; the view under it does not move.
    if (target !== null && target.closest('[role="dialog"], [role="alertdialog"]') !== null) return
    event.preventDefault()
    event.stopPropagation()
    const at = items.findIndex((item) => item.key === selected)
    const next = items[(at + (back ? -1 : 1) + items.length) % items.length]
    if (next === undefined || next.key === selected) return
    leaveField()
    if (target !== null && list.current?.contains(target) === true) focusNext.current = next.key
    show(next)
  })
  const view = useNavigation((store) => store.view)
  useEffect(() => {
    // The view stays mounted under the Canvas: the keys belong to it only while it is shown. Caught before the message
    // field, whose slash menu takes Tab.
    if (view !== 'session') return
    const onKeyDown = (event: KeyboardEvent) => step(event)
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [view])
  useLayoutEffect(() => {
    if (focusNext.current !== null) tabElement(focusNext.current)?.querySelector<HTMLElement>('[role="tab"]')?.focus()
    focusNext.current = null
    // Another Session shows in a moment (the effect of the Layout above): its field is meant, not the one drawn now.
    if (!fieldNext.current || useNavigation.getState().opened[projectId] !== lastOpened) return
    // A Session shown read-only has no field: the next one with a field takes the focus, unless the person took it elsewhere.
    const elsewhere = document.activeElement !== null && document.activeElement !== document.body
    const field = fieldElement()
    if (!elsewhere) field?.focus()
    fieldNext.current = !elsewhere && field === null
  }, [selected, items.length, projectId, lastOpened])

  // ── the row wider than the view ──
  const [edges, setEdges] = useState({ left: false, right: false })
  const place = () => {
    const box = list.current
    if (box === null) return
    const left = box.scrollLeft > 1
    const right = box.scrollLeft + box.clientWidth < box.scrollWidth - 1
    setEdges((now) => (now.left === left && now.right === right ? now : { left, right }))
  }
  /** The tab shown in sight, unless the person scrolled away from it, and the edges as they are now. */
  const settle = () => {
    const box = list.current
    const tab = tabElement(selected)
    if (box !== null && tab !== undefined && !scrolledAway.current) {
      const room = Math.min(EDGE, Math.max(0, (box.clientWidth - tab.offsetWidth) / 2))
      const start = tab.offsetLeft - room
      const end = tab.offsetLeft + tab.offsetWidth + room
      if (start < box.scrollLeft) box.scrollLeft = start
      else if (end > box.scrollLeft + box.clientWidth) box.scrollLeft = end - box.clientWidth
    }
    place()
  }
  const resized = useEffectEvent(settle)
  useLayoutEffect(() => {
    scrolledAway.current = false
    resized()
  }, [selected])
  // A name that came changes the width of its tab.
  useLayoutEffect(() => { resized() }, [items])
  // The row, and the tab shown: the name of a Subagent comes from its Session's tree and widens the tab alone.
  useEffect(() => {
    if (list.current === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => resized())
    observer.observe(list.current)
    const tab = tabElement(selected)
    if (tab !== undefined) observer.observe(tab)
    return () => observer.disconnect()
  }, [selected])
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    scrolledAway.current = true
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY
  }

  return (
    <Tabs
      className="w-session-view"
      value={selected}
      onValueChange={(key) => {
        const item = items.find((each) => each.key === key)
        if (item !== undefined) show(item)
      }}
      onFocus={(event) => { writing.current = event.target.matches(FIELD) }}
      // A window that loses the focus leaves its field the active element: the person writes on when they come back.
      onBlur={(event) => { if (event.target !== document.activeElement) writing.current = false }}
    >
      {orchestratorNode !== undefined ? <FollowOrchestrator nodeId={orchestratorNode.id} /> : null}
      <div className="w-session-tabs" data-testid="session-tabs" data-toast-keep-out="">
        <TabList ref={list} focusOnly aria-label="Open Sessions" className="w-session-tabs__row" data-more-left={edges.left ? '' : undefined} data-more-right={edges.right ? '' : undefined} onScroll={place} onWheel={onWheel}>
          {items.map((item) =>
            item.subagent === undefined ? (
              <SessionTabView key={item.key} item={item} selected={item.key === selected} onPressShown={showItself} onClose={close} onKeyDown={onTabKey} />
            ) : (
              <SubagentTab key={item.key} root={root} item={item} subagent={item.subagent} selected={item.key === selected} onPressShown={showItself} onClose={close} onKeyDown={onTabKey} />
            ),
          )}
        </TabList>
        <AllSessions sessions={sessions} shown={selected === ORCHESTRATOR_TAB ? (orchestratorNode?.id ?? null) : selected} />
      </div>
      {/* No Tab stop of its own: a press on the transcript would put the focus on it. */}
      <TabPanel value={selected} className="w-session-view__panel" tabIndex={undefined}>
        {children}
      </TabPanel>
    </Tabs>
  )
}
