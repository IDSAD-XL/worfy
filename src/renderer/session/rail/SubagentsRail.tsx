import { useEffect, useId, useMemo, useSyncExternalStore, type CSSProperties } from 'react'
import { subagentTypeLabel } from '../../../shared/agent/subagent-type'
import type { AgentStatusLine } from '../../../shared/chat/agent-status'
import { flattenSubagents, subagentQuietLabel, type SubagentInfo } from '../../../shared/transcript/subagents'
import {
  finishedIds,
  folds,
  hiddenIdsOf,
  hideSubagents,
  INTERRUPTED_TOOLTIP,
  showHiddenSubagents,
  statusLabel,
  subagentLineKey,
  useHiddenSubagents,
  useSubagentLines,
  useSubagentTree,
  useTick,
  withoutHidden,
} from '../../claude-home/subagents'
import { useProjects, useReadOnly } from '../../projects/useProjects'
import { StatusChip, type Status } from '../../theme/primitives'
import { openSession } from '../navigation'
import { SubagentStatusLine } from '../SubagentStatusLine'
import type { RailBlockProps } from './index'
import { markedSubagent } from './marked-subagent'

// The Subagent tree in the Session rail (ticket 15): the same tree as the Subagent Nodes on the
// Canvas (canvas/sources/subagents.ts), as a list — each Subagent indented under the one that
// started it, with its status, how long it has run and a reviewer's verdict; a running one whose file
// has not changed for 10 minutes gets `quiet N min` on a line of its own under its name
// (worfy-stuck-agents ticket 04): next to the time it would leave the name no room. A running one of a live Session
// gets its status line — what it does now and for how long — on a line of its own under the name too
// (worfy-agent-activity ticket 04, claude-home/subagents.ts, useSubagentLines). A click on a row
// opens the Subagent's transcript, read-only. The row the Project panel marked (marked-subagent.ts, worfy-project-panel
// ticket 05) has the selection colour and comes into view; a mark in the «Done (N)» group opens it.
//
// The rail orders the list itself, newest first on every level (the shared tree is oldest first,
// and the Canvas places its Nodes by that order). A Subagent of the Session that is done or
// interrupted goes, with everything it started, into one "Done (N)" group under the running and
// failed ones; the group is closed until opened, and stays open for that Session while the window
// runs (not saved to disk). The Canvas folds them by its own rule, under each parent.
//
// "Hide" on a row hides that entry, of any status; "Hide" by the group ("Hide finished") hides
// every entry of the Session that has ended — done, error, interrupted. main keeps the hidden entries in the
// Project's data folder, and «Show hidden Subagents» under the list brings them back (ADR-0085).
// A read-only screen shows none of the three: they write.

// After the Binding (ticket 16), last in the rail.
export const order = 20

const CHIP: Record<SubagentInfo['status'], Status> = { running: 'working', done: 'done', error: 'blocked', interrupted: 'stopped' }

const styles = {
  heading: { margin: 0, fontSize: 'var(--text-11)', lineHeight: '14px', fontWeight: 600, color: 'var(--text-muted)' },
  card: { marginTop: 6, padding: '4px 0', border: '1px solid var(--border)', borderRadius: 'var(--radius-node)', background: 'var(--surface)' },
  empty: { display: 'block', padding: '6px 10px', fontSize: 'var(--text-12)', color: 'var(--text-muted)' },
  list: { margin: 0, padding: 0, listStyle: 'none' },
  row: {
    width: '100%',
    minHeight: 'var(--row-height)',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '2px 10px',
    border: 0,
    background: 'transparent',
    color: 'var(--text)',
    font: 'inherit',
    fontSize: 'var(--text-12)',
    textAlign: 'left',
  },
  branch: { flex: 'none', color: 'var(--text-muted)' },
  // A quiet row wraps: the mark takes a whole second line, under the name (worfy-stuck-agents ticket 04).
  wrap: { flexWrap: 'wrap', rowGap: 0 },
  quiet: { flexBasis: '100%', display: 'flex', gap: 6, fontSize: 'var(--text-11)', lineHeight: '14px', fontWeight: 600, color: 'var(--working-text)' },
  // The status line of a working Subagent: a line of its own under the name too (worfy-agent-activity ticket 04).
  step: { flexBasis: '100%', minWidth: 0, display: 'flex', gap: 6, fontSize: 'var(--text-11)', lineHeight: '14px', color: 'var(--text-secondary)' },
  stepText: { flex: 1 },
  name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  group: { color: 'var(--text-muted)' },
  chevron: { flex: 'none' },
  line: { display: 'flex', alignItems: 'center' },
  // The row the Project panel marked (markedSubagent): the selection colour and the accent at its left edge.
  marked: { background: 'var(--selected)', boxShadow: 'inset 2px 0 0 var(--accent)' },
  hide: {
    flex: 'none',
    marginRight: 6,
    padding: '0 6px',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-button)',
    background: 'transparent',
    color: 'var(--text-secondary)',
    font: 'inherit',
    fontSize: 'var(--text-11)',
    lineHeight: '16px',
  },
} satisfies Record<string, CSSProperties>

/**
 * A level of the tree newest first, each Subagent followed by its own Subagents, newest first too.
 * One without a start time goes last on its level; equal times keep the tree's order.
 */
function newestFirst(level: readonly SubagentInfo[]): SubagentInfo[] {
  const sorted = [...level].sort((a, b) => (b.startedAt ?? Number.NEGATIVE_INFINITY) - (a.startedAt ?? Number.NEGATIVE_INFINITY))
  return sorted.flatMap((info) => [info, ...newestFirst(info.children)])
}

/** Brings the marked row into view when it is drawn; jsdom has no scrollIntoView. */
function scrollToMark(element: HTMLElement | null): void {
  if (element !== null && typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' })
}

// Which Sessions have their "Done (N)" group open: for as long as the window runs, never on disk.
const openGroups = new Set<string>()
// The mark (an agentId) each Session's «Done (N)» group was last opened for: a mark opens it once.
const openedForMark = new Map<string, string>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
function toggleGroup(key: string): void {
  if (!openGroups.delete(key)) openGroups.add(key)
  for (const listener of listeners) listener()
}

const chevron = (open: boolean) => (
  <svg style={styles.chevron} width="8" height="8" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {/* Right while closed, down while open. */}
    <path d={open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'} />
  </svg>
)

export interface SubagentsListProps {
  tree: readonly SubagentInfo[]
  now: number
  onOpen: (info: SubagentInfo) => void
  /** The Session the list belongs to: whether its "Done (N)" group is open is kept per Session. */
  sessionKey: string
  /** Hides entries by id; without it (a read-only screen) no Hide button shows. */
  onHide?: ((ids: string[]) => void) | undefined
  /** How many entries of the Session are hidden, and how to show them again. */
  hiddenCount?: number
  onShowHidden?: (() => void) | undefined
  /** The status lines of the working Subagents, by subagentLineKey (worfy-agent-activity ticket 04); none by default. */
  lines?: ReadonlyMap<string, AgentStatusLine> | undefined
}

const NO_LINES: ReadonlyMap<string, AgentStatusLine> = new Map()

/** The list for a tree at `now`; exported for tests, which pass their own tree. */
export function SubagentsList({ tree, now, onOpen, sessionKey, onHide, hiddenCount = 0, onShowHidden, lines = NO_LINES }: SubagentsListProps) {
  const groupId = useId()
  const marked = markedSubagent((state) => state.agentId)
  const done = tree.filter(folds)
  // A row marked in the «Done (N)» group shows: the mark opens the group once, which the person may close again; the
  // tab Session drawn again (a remount) does not reopen it for the same mark.
  const holdsMark = marked !== null && flattenSubagents(done).some((info) => info.agentId === marked)
  useEffect(() => {
    if (!holdsMark || marked === null || openedForMark.get(sessionKey) === marked) return
    openedForMark.set(sessionKey, marked)
    if (!openGroups.has(sessionKey)) toggleGroup(sessionKey)
  }, [marked, holdsMark, sessionKey])
  const open = useSyncExternalStore(subscribe, () => openGroups.has(sessionKey))
  const active = newestFirst(tree.filter((info) => !folds(info)))
  const finished = finishedIds(tree)
  const interrupted = done.filter((info) => info.status === 'interrupted').length
  const row = (info: SubagentInfo) => {
    const canOpen = info.agentId !== null && info.transcript
    const quiet = subagentQuietLabel(info, now)
    const key = info.status === 'running' ? subagentLineKey(info) : null
    const step = key === null ? undefined : lines.get(key)
    const branch = info.depth > 1 ? '└' : '•'
    const isMarked = marked !== null && info.agentId === marked
    return (
      <li key={info.id} style={{ ...styles.line, ...(isMarked ? styles.marked : {}) }}>
        <button
          ref={isMarked ? scrollToMark : undefined}
          type="button"
          style={{ ...styles.row, ...(quiet === null && step === undefined ? {} : styles.wrap), flex: 1, minWidth: 0, paddingLeft: 10 + (info.depth - 1) * 14 }}
          disabled={!canOpen}
          title={info.summary ?? info.description ?? undefined}
          aria-current={isMarked ? 'true' : undefined}
          data-testid="subagents-rail-row"
          data-subagent-id={info.agentId ?? undefined}
          data-marked={isMarked ? 'true' : undefined}
          data-status={info.status}
          onClick={() => onOpen(info)}
        >
          <span className="w-mono" style={styles.branch} aria-hidden="true">
            {branch}
          </span>
          <span className="w-mono" style={styles.name} title={info.subagentType ?? undefined} data-testid="subagents-rail-name">
            {info.name ?? subagentTypeLabel(info.subagentType) ?? 'Subagent'}
            {info.name !== null && info.subagentType !== null ? <span style={{ color: 'var(--text-muted)' }}> · {subagentTypeLabel(info.subagentType)}</span> : null}
          </span>
          {info.verdict !== null ? <StatusChip status={info.verdict === 'VERIFIED' ? 'done' : 'blocked'} label={info.verdict} /> : null}
          <span title={info.status === 'interrupted' ? INTERRUPTED_TOOLTIP : undefined} data-testid="subagents-rail-status">
            <StatusChip status={CHIP[info.status]} label={statusLabel(info, now)} />
          </span>
          {quiet !== null ? (
            <span style={styles.quiet} data-testid="subagents-rail-quiet-line">
              {/* An invisible branch mark lines the mark up under the name. */}
              <span className="w-mono" style={{ ...styles.branch, visibility: 'hidden' }} aria-hidden="true">
                {branch}
              </span>
              <span data-testid="subagents-rail-quiet">{quiet}</span>
            </span>
          ) : null}
          {step !== undefined ? (
            <span style={styles.step} data-testid="subagents-rail-line">
              <span className="w-mono" style={{ ...styles.branch, visibility: 'hidden' }} aria-hidden="true">
                {branch}
              </span>
              <SubagentStatusLine line={step} testId="subagents-rail-step" style={styles.stepText} />
            </span>
          ) : null}
        </button>
        {onHide ? (
          <button type="button" style={styles.hide} title="Hide this Subagent from the rail and the Canvas" data-testid="subagents-rail-hide" onClick={() => onHide([info.id])}>
            Hide
          </button>
        ) : null}
      </li>
    )
  }
  return (
    <div data-testid="subagents-rail">
      <h2 style={styles.heading}>Subagents</h2>
      <div style={styles.card}>
        {tree.length === 0 ? (
          <span style={styles.empty}>{hiddenCount > 0 ? 'Every Subagent is hidden' : 'No Subagents yet'}</span>
        ) : (
          <>
            {active.length > 0 ? <ul style={styles.list}>{active.map(row)}</ul> : null}
            {done.length > 0 ? (
              <>
                <div style={styles.line}>
                  <button
                    type="button"
                    style={{ ...styles.row, ...styles.group, flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden' }}
                    aria-expanded={open}
                    aria-controls={groupId}
                    data-testid="subagents-rail-done"
                    onClick={() => toggleGroup(sessionKey)}
                  >
                    {chevron(open)}
                    Done <span className="w-mono">({done.length})</span>
                    {interrupted > 0 ? <span className="w-mono"> · {interrupted} interrupted</span> : null}
                  </button>
                  {onHide ? (
                    <button
                      type="button"
                      style={styles.hide}
                      title="Hide finished: every Subagent of this Session that has ended — done, error and interrupted; running ones stay"
                      data-testid="subagents-rail-hide-finished"
                      onClick={() => onHide(finished)}
                    >
                      Hide
                    </button>
                  ) : null}
                </div>
                <ul id={groupId} style={styles.list} hidden={!open}>
                  {open ? newestFirst(done).map(row) : null}
                </ul>
              </>
            ) : null}
          </>
        )}
        {hiddenCount > 0 && onShowHidden ? (
          <button type="button" style={{ ...styles.row, ...styles.group }} data-testid="subagents-rail-show-hidden" onClick={onShowHidden}>
            Show hidden Subagents <span className="w-mono">({hiddenCount})</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}

export default function SubagentsRail({ projectId, nodeId, sessionId, claudeSessionId }: RailBlockProps) {
  const root = useProjects()?.projects.find((project) => project.id === projectId)?.path
  const session = claudeSessionId ?? sessionId
  const all = useSubagentTree(root, session)
  const hidden = useHiddenSubagents(projectId)
  const hiddenIds = useMemo(() => hiddenIdsOf(hidden, session), [hidden, session])
  const tree = useMemo(() => withoutHidden(all, hiddenIds), [all, hiddenIds])
  const lines = useSubagentLines(session)
  const readOnly = useReadOnly()
  const now = useTick(flattenSubagents(tree).some((info) => info.status === 'running'))
  const open = (info: SubagentInfo) => {
    if (session === null || info.agentId === null) return
    openSession({ nodeId, projectId, external: { sessionId: session, agentId: info.agentId } })
  }
  const writes = readOnly === null && session !== null
  return (
    <SubagentsList
      tree={tree}
      now={now}
      onOpen={open}
      sessionKey={`${projectId}/${session ?? nodeId}`}
      onHide={writes ? (ids) => void hideSubagents(projectId, session, ids) : undefined}
      hiddenCount={hiddenIds.size}
      onShowHidden={writes ? () => void showHiddenSubagents(projectId, session) : undefined}
      lines={lines}
    />
  )
}
