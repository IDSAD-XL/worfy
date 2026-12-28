import { useEffect, useId, useRef, useState, type Ref, type RefObject } from 'react'
import { archiveSessionNode } from '../canvas/archive-node'
import { archiveAllFinished } from '../canvas/archive-now'
import { screenChannel } from '../canvas/useLayout'
import { writeAction } from '../projects/read-only'
import { Button } from '../theme/Button'
import { hintProps } from '../theme/kit/hint'
import { lastRecordText, STAYS_BECAUSE, type FinishedSession } from './finished-sessions'
import './finished-sessions.css'

// The group «Finished» of the sidebar's section Sessions (worfy-polish ticket 553), under the live ones: a row per
// finished Session with a Node on the Canvas (finished-sessions.ts), each with its own Archive beside it, and «Archive
// all» in the group's heading. Archive does what the button on the Node does, as one step of ⌘Z (canvas/archive-node.ts);
// «Archive all» takes every one that can go in one step, with a toast that undoes it (canvas/archive-now.ts).

/** How many rows show before «Show N more». */
export const FINISHED_SHOWN = 5

export const ARCHIVE_HINT = 'Archive: it leaves the Canvas, nothing is deleted'
const ARCHIVE_ALL_HINT = 'Archive every finished Session but the kept and pinned ones: they leave the Canvas, nothing is deleted'
const NONE_TO_ARCHIVE = 'Every one of them is kept or pinned'

/** A box with a lid: the Archive of the Canvas. */
const ArchiveGlyph = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <rect x="1.8" y="2.8" width="12.4" height="3.4" rx="0.8" />
    <path d="M3 6.2v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-6M6.4 9h3.2" />
  </svg>
)

/** The Archive of one row; `blocked`: why it is inactive. */
function ArchiveButton({ title, blocked, onArchive, ref }: { title: string; blocked: string | null; onArchive: () => void; ref: Ref<HTMLButtonElement> }) {
  return <Button ref={ref} variant="icon" className="w-finished__archive" icon={ArchiveGlyph} aria-label={`Archive ${title}`} data-testid="sidebar-archive" {...hintProps(ARCHIVE_HINT)} {...writeAction(blocked, onArchive)} />
}

function ArchiveAllButton({ blocked, onArchive }: { blocked: string | null; onArchive: () => void }) {
  return (
    <Button variant="link" className="w-finished__all" data-testid="sidebar-archive-all" {...hintProps(ARCHIVE_ALL_HINT)} {...writeAction(blocked, onArchive)}>
      Archive all
    </Button>
  )
}

export interface FinishedSessionsProps {
  projectId: string
  /** finishedSessions(): the latest first. */
  rows: readonly FinishedSession[]
  now: number
  /** Why this screen archives nothing now (a read-only Linked machine, Sessions not read yet); null when it may. */
  readOnly: string | null
  onOpen: (row: FinishedSession) => void
  /** Main's reason to refuse an Archive; null as another one is asked. */
  onProblem: (problem: string | null) => void
  /** Takes the focus when the last row has gone. */
  home: RefObject<HTMLElement | null>
}

export function FinishedSessions({ projectId, rows, now, readOnly, onOpen, onProblem, home }: FinishedSessionsProps) {
  const headingId = useId()
  const [whole, setWhole] = useState(false)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  /** The row an Archive was pressed on, by its Node and its place: the focus goes on from there once it has gone. */
  const pressed = useRef<{ nodeId: string; index: number } | null>(null)
  /** What main has not answered yet, by Node; «Archive all» goes under the first Node it takes. A second press of the same asks nothing. */
  const waiting = useRef(new Set<string>())

  useEffect(() => {
    const from = pressed.current
    if (from === null || rows.some((row) => row.nodeId === from.nodeId)) return
    pressed.current = null
    // Only a focus that went with its row: the person may be somewhere else by now.
    if (document.activeElement !== null && document.activeElement !== document.body) return
    const next = rows[Math.min(from.index, rows.length - 1)]
    const target = (next === undefined ? undefined : buttons.current.get(next.nodeId)) ?? home.current
    target?.focus()
  }, [rows, home])

  const archive = (from: { nodeId: string; index: number }, ask: () => Promise<string | undefined>) => {
    if (waiting.current.has(from.nodeId)) return
    waiting.current.add(from.nodeId)
    pressed.current = from
    onProblem(null)
    void ask()
      .then((problem) => {
        if (problem === undefined) return
        if (pressed.current === from) pressed.current = null
        onProblem(problem)
      })
      .finally(() => {
        waiting.current.delete(from.nodeId)
      })
  }

  if (rows.length === 0) return null
  const free = rows.findIndex((row) => row.blocked === null)
  const archiveAll = () => {
    const first = rows[free]
    if (first !== undefined) archive({ nodeId: first.nodeId, index: free }, () => archiveAllFinished(projectId, rows.map((row) => row.nodeId)))
  }
  const shown = whole ? rows : rows.slice(0, FINISHED_SHOWN)
  const more = rows.length - FINISHED_SHOWN

  return (
    <div className="w-finished" role="group" aria-labelledby={headingId} data-testid="sidebar-finished">
      <div className="w-finished__head">
        <h3 id={headingId} className="w-finished__heading">
          Finished · {rows.length}
        </h3>
        <ArchiveAllButton blocked={readOnly ?? (free === -1 ? NONE_TO_ARCHIVE : null)} onArchive={archiveAll} />
      </div>
      <ul className="w-finished__list">
        {shown.map((row, index) => (
          <li key={row.nodeId} className="w-finished__item">
            <button
              type="button"
              className="w-row w-finished__row"
              data-testid="sidebar-finished-session"
              data-session-id={row.sessionId}
              title={[row.title, ...(row.lastAt === null ? [] : [`Last record ${new Date(row.lastAt).toLocaleString()}`]), ...(row.stays === null ? [] : [STAYS_BECAUSE[row.stays]])].join('\n')}
              onClick={() => onOpen(row)}
            >
              <span className="w-finished__name">{row.title}</span>
              <span className="w-finished__facts">
                {lastRecordText(row.lastAt, now)}
                {row.stays === null ? null : (
                  <>
                    {' · '}
                    <span className="w-finished__stays" data-testid="sidebar-finished-stays">
                      {row.stays}
                    </span>
                  </>
                )}
              </span>
            </button>
            <ArchiveButton
              title={row.title}
              blocked={readOnly ?? row.blocked}
              onArchive={() => archive({ nodeId: row.nodeId, index }, () => archiveSessionNode(projectId, row.nodeId, screenChannel(projectId)))}
              ref={(element) => {
                if (element === null) buttons.current.delete(row.nodeId)
                else buttons.current.set(row.nodeId, element)
              }}
            />
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <Button variant="link" className="w-finished__more" aria-expanded={whole} data-testid="sidebar-finished-more" onClick={() => setWhole(!whole)}>
          {whole ? 'Show fewer' : `Show ${more} more`}
        </Button>
      ) : null}
    </div>
  )
}
