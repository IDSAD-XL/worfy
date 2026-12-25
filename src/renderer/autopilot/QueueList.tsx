// The queue of Epics in the Start Autopilot window (worfy-autopilot-queue ticket 16; prototype Card
// card-918c77d9, view "Queue"; the owner's decision 16 of the spec): one row per Epic with a tick, its
// place among the ticked, the Epic, its Waves left and the day the owner accepted it. Before the start
// the queue is the person's to change: untick to drop an Epic, drag a row with the mouse, or ⌥↑/⌥↓ on
// its grip to move it a place (the focus stays on that grip). The window (StartAutopilotModal.tsx) keeps
// the rows and starts with the ticked Epics in their order: "Run all accepted" of the Command palette and
// an agent's ask with a list of Epics (ticket 15) alike.
import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { KIND } from '../canvas/kind-colours'
import { isMac } from '../platform'
import { Checkbox } from '../theme/kit/Checkbox'

/** One Epic of the queue, ticked or not. */
export interface QueueRow {
  epic: string
  on: boolean
}

/** What main said of an Epic (`autopilot.prepare`): its Waves left and the day its spec was accepted. */
export interface QueueFacts {
  waves: number
  accepted: string | null
}

/** `rows` with the row at `from` moved to `to`; the same order when either is out of range. */
function moveRow<T>(rows: readonly T[], from: number, to: number): T[] {
  const next = [...rows]
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return next
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row as T)
  return next
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** A YYYY-MM-DD date as the prototype writes it ("Nov 4"); any other text as it is. */
function acceptedText(date: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})$/u.exec(date)
  const month = match === null ? undefined : MONTHS[Number(match[1]) - 1]
  return match === null || month === undefined ? date : `${month} ${Number(match[2])}`
}

const wavesText = (waves: number): string => `${waves} ${waves === 1 ? 'Wave' : 'Waves'}`

export function QueueList({
  rows,
  facts,
  onChange,
  off,
}: {
  rows: readonly QueueRow[]
  /** By Epic; an Epic main has not answered for yet shows `…` for its Waves. */
  facts: Readonly<Record<string, QueueFacts>>
  onChange(rows: QueueRow[]): void
  /** The window starts or its time is up: nothing changes any more. */
  off: boolean
}) {
  const list = useRef<HTMLUListElement>(null)
  const dragged = useRef<number | null>(null)
  // Where a dragged row lands: the gap above the row of that index, or `rows.length` for the end of the
  // list, under the lower half of the last row.
  const [over, setOver] = useState<number | null>(null)
  // The grip a key moved: it keeps the focus after the rows are drawn again.
  const focusEpic = useRef<string | null>(null)

  useLayoutEffect(() => {
    const epic = focusEpic.current
    if (epic === null) return
    focusEpic.current = null
    const grip = [...(list.current?.querySelectorAll<HTMLButtonElement>('[data-grip]') ?? [])].find((each) => each.dataset['grip'] === epic)
    if (grip !== undefined && document.activeElement !== grip) grip.focus()
  }, [rows])

  const toggle = (index: number): void => onChange(rows.map((row, at) => (at === index ? { ...row, on: !row.on } : row)))
  const onGripKey = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    const to = index + (event.key === 'ArrowUp' ? -1 : 1)
    if (to < 0 || to >= rows.length) return
    focusEpic.current = rows[index]?.epic ?? null
    onChange(moveRow(rows, index, to))
  }
  /** The gap the pointer is over on the row at `index`: above it, or the end of the list under the lower half of the last row. */
  const gapAt = (event: DragEvent<HTMLLIElement>, index: number): number => {
    if (index !== rows.length - 1) return index
    const box = event.currentTarget.getBoundingClientRect()
    return event.clientY > box.top + box.height / 2 ? rows.length : index
  }
  const drop = (event: DragEvent<HTMLLIElement>, index: number): void => {
    event.preventDefault()
    setOver(null)
    const from = dragged.current
    dragged.current = null
    // The line is drawn at the gap dropped on; a row dragged down leaves a gap above it, so it goes one
    // place up from that gap to land on the line.
    const gap = gapAt(event, index)
    if (from !== null && !off) onChange(moveRow(rows, from, from < gap ? gap - 1 : gap))
  }

  const ticked = rows.filter((row) => row.on)
  return (
    <ul ref={list} className="w-apstart__queue" data-testid="start-autopilot-queue">
      {rows.map((row, index) => {
        const fact = facts[row.epic]
        const last = index === rows.length - 1
        const classes = [
          'w-apstart__queue-row',
          ...(row.on ? [] : ['w-apstart__queue-row--off']),
          ...(over === index ? ['w-apstart__queue-row--over'] : []),
          ...(last && over === rows.length ? ['w-apstart__queue-row--over-end'] : []),
        ]
        return (
          <li
            key={row.epic}
            className={classes.join(' ')}
            data-testid="start-autopilot-queue-row"
            data-epic={row.epic}
            data-on={String(row.on)}
            draggable={!off}
            onDragStart={(event) => {
              if (off) return
              dragged.current = index
              event.dataTransfer?.setData('text/plain', row.epic)
              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => {
              dragged.current = null
              setOver(null)
            }}
            onDragOver={(event) => {
              if (dragged.current === null) return
              event.preventDefault()
              setOver(gapAt(event, index))
            }}
            onDragLeave={() => setOver((now) => (now === index || (last && now === rows.length) ? null : now))}
            onDrop={(event) => drop(event, index)}
          >
            <button
              type="button"
              className="w-apstart__grip"
              title={`Drag to reorder (or ${isMac() ? '⌥' : 'Alt+'}↑/↓)`}
              aria-label={`Reorder ${row.epic}`}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              data-grip={row.epic}
              disabled={off}
              onKeyDown={(event) => onGripKey(event, index)}
            >
              ⋮⋮
            </button>
            <Checkbox checked={row.on} aria-label={`Include ${row.epic}`} disabled={off} onCheckedChange={() => toggle(index)} />
            <span className="w-apstart__queue-n w-mono">{row.on ? ticked.indexOf(row) + 1 : '–'}</span>
            <span className="w-apstart__queue-epic" style={{ background: KIND.epic.band }} aria-hidden="true" />
            <span className="w-apstart__queue-name w-mono">{row.epic}</span>
            <span className="w-apstart__queue-waves w-apstart__muted">{fact === undefined ? '…' : wavesText(fact.waves)}</span>
            {fact === undefined || fact.accepted === null ? null : (
              <span className="w-apstart__muted" title={`The owner accepted the spec on ${fact.accepted}`}>
                accepted {acceptedText(fact.accepted)}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
