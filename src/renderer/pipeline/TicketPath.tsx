// The popover «path» of a Ticket (worfy-ticket-path ticket 05; point 3 of the spec's solution; variant A of
// docs/product/affectui/prototype-ticket-path.html, without the tab Graph): a press on the Stepper's `↺N` on the Card —
// a click or a key — opens it, a popover of the kit in the Node, as «N sessions» (canvas/session-history.tsx).
//
// - The Stages in a row with arcs (flight-recorder/StageRow.tsx, the view of Run history): each with its time and
//   attempts, CI with its runs and red ones; one arc per pair «from → to» with its count, the reasons under the arcs.
// - Under the row the attempts by time; the return that ended an attempt stands under it with its reason, «new commit ·
//   reason unknown» where no reason is seen. A time that is a commit's or a merge's has «≈».
// - The path comes from main's reader of Tickets' lives (`ticketPath.get`, src/main/flight-recorder/ticket-path-reader.ts):
//   a Ticket in work is polled there and answered at once; a Ticket in Done is read when asked, and «Reading …» shows
//   until its path comes as `ticketPath.changed`. Both channels are `project` and `read`, so a window on a Linked
//   machine asks its Machine the same way (renderer/ipc.ts routes them).
// - Only the names of Stages and reasons: no text of a verdict, no tool or its arguments. No model call, nothing written.
import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { StageRow } from '../../shared/flight-recorder/ticket-path'
import type { TicketPathStateWire } from '../../shared/ipc/ticket-path'
import { StageRowView } from '../flight-recorder/StageRow'
import { formatDuration } from '../flight-recorder/store'
import { invoke, readableReason, subscribe } from '../ipc'
import { Popover } from '../theme/kit/Popover'
import { useTicketReturns } from './useTicketReturns'
import './ticket-path.css'

/** The Ticket whose path the popover shows. */
export interface TicketPathRef {
  projectId: string
  epic: string
  num: number
  /** The Ticket's title, for the popover's heading. */
  title: string
}

/** A Ticket's path as the channel carries it (the model's TicketPath, without a part of a Journal). */
type TicketPath = Extract<TicketPathStateWire, { state: 'read' }>['path']
type PathAttempt = TicketPath['attempts'][number]
type PathReturn = TicketPath['returns'][number]

type View = { kind: 'reading' } | { kind: 'read'; path: TicketPath; problems: readonly string[] } | { kind: 'failed'; reason: string }

/** `<epic>/<NN>`, as the reader names a Ticket. */
const nameOf = (ref: Pick<TicketPathRef, 'epic' | 'num'>): string => `${ref.epic}/${String(ref.num).padStart(2, '0')}`

const viewOf = (state: Exclude<TicketPathStateWire, { state: 'reading' }>): View => (state.state === 'read' ? { kind: 'read', path: state.path, problems: state.problems } : { kind: 'failed', reason: state.reason })

/**
 * The path of the Ticket, asked of main when the popover's content is drawn — at each opening, since a closed popover
 * draws none: a path main sends of it later (a Ticket read on demand) takes the place of «Reading …». An answer
 * «reading» never hides a path that came before it.
 */
function useTicketPath(ref: TicketPathRef): View {
  const { projectId, epic, num } = ref
  const [view, setView] = useState<View>({ kind: 'reading' })
  useEffect(() => {
    let live = true
    const name = nameOf({ epic, num })
    let unsubscribe: () => void = () => undefined
    try {
      unsubscribe = subscribe('ticketPath.changed', (event) => {
        if (live && event.projectId === projectId && event.ticket === name && event.state.state !== 'reading') setView(viewOf(event.state))
      })
    } catch (error) {
      console.error('ticketPath.changed: cannot subscribe', error)
    }
    void invoke('ticketPath.get', { projectId, epic, num }).then((result) => {
      if (!live) return
      // A Linked machine out of reach reads «<Machine> is unreachable», without the channel's name.
      if (!result.ok) setView({ kind: 'failed', reason: readableReason(result.error) })
      else if (result.value.state !== 'reading') setView(viewOf(result.value))
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [projectId, epic, num])
  return view
}

/** The row of the path: its Stages and arcs; the Stage it stands on last, none once it reached Done. */
const rowOf = (path: TicketPath): StageRow => ({
  stages: path.stages,
  arcs: path.arcs,
  returnCount: path.returnCount,
  unknownReturns: path.unknownReturns,
  current: path.done ? null : (path.attempts.at(-1)?.stages.at(-1) ?? null),
})

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`
const ciText = (ci: { runs: number; red: number }): string => `${plural(ci.runs, 'run')}, ${ci.red} red`
const timeText = (from: number, to: number, approx: boolean): string => `${approx ? '≈ ' : ''}${formatDuration(to - from)}`

/**
 * The returns each attempt ended with: a return belongs to the last attempt that started before it. A return is the
 * moment one attempt ends and the next starts, so the attempt it ended is the one before that start.
 */
function returnsByAttempt(attempts: readonly PathAttempt[], returns: readonly PathReturn[]): PathReturn[][] {
  const by = attempts.map((): PathReturn[] => [])
  for (const item of returns) {
    let index = 0
    attempts.forEach((each, at) => {
      if (each.start < item.at) index = at
    })
    by[index]?.push(item)
  }
  return by
}

/** «2 returns, 1 with no known reason · 3h 20m so far · now: Agent review #3». */
function subText(path: TicketPath): string {
  const first = path.attempts[0]
  const last = path.attempts.at(-1)
  const parts = [path.unknownReturns > 0 ? `${plural(path.returnCount, 'return')}, ${path.unknownReturns} with no known reason` : plural(path.returnCount, 'return')]
  if (first !== undefined && last !== undefined) {
    const time = timeText(first.start, last.until, first.startApprox || last.endApprox)
    parts.push(path.done ? time : `${time} so far`)
    parts.push(path.done ? 'done' : `now: ${last.label} #${last.attempt}`)
  }
  return parts.join(' · ')
}

function Attempts({ path }: { path: TicketPath }) {
  const ended = returnsByAttempt(path.attempts, path.returns)
  return (
    <ol className="w-path__attempts" aria-label="Attempts">
      {path.attempts.map((attempt, index) => (
        <li key={`${attempt.start}\u0000${attempt.label}`} className="w-path__attempt" data-testid="path-attempt" data-now={attempt.end === null ? 'true' : undefined}>
          <span className="w-path__name">
            <span className="w-mono w-path__num">#{attempt.attempt}</span> {attempt.label}
            {attempt.ci !== null ? <span className="w-path__ci"> · {ciText(attempt.ci)}</span> : null}
            {attempt.end === null && !path.done ? <span className="w-path__now"> now</span> : null}
          </span>
          <span className="w-path__time w-mono">{timeText(attempt.start, attempt.until, attempt.startApprox || attempt.endApprox)}</span>
          {(ended[index] ?? []).map((item) => (
            <span key={`${item.at}\u0000${item.to}`} className="w-path__return" data-testid="path-return">
              <span aria-hidden="true">↩ </span>back to {item.toLabel} · {item.label}
            </span>
          ))}
        </li>
      ))}
    </ol>
  )
}

function PathBody({ view, name }: { view: View; name: string }) {
  if (view.kind === 'reading') {
    return (
      <div role="status" className="w-path__reading" data-testid="path-reading">
        <span className="w-path__spinner" aria-hidden="true" />
        Reading the path of {name}…
      </div>
    )
  }
  if (view.kind === 'failed') {
    return (
      <p className="w-path__failed" role="alert" data-testid="path-failed">
        The path was not read: {view.reason}
      </p>
    )
  }
  const { path, problems } = view
  return (
    <>
      <div className="w-path__sub w-mono" data-testid="path-sub">
        {subText(path)}
      </div>
      {path.attempts.length === 0 ? (
        <p className="w-path__empty">No Stage of this Ticket is known yet.</p>
      ) : (
        <>
          <StageRowView row={rowOf(path)} label={`Stages of ${name}`} live={!path.done} />
          <Attempts path={path} />
        </>
      )}
      {problems.length > 0 ? (
        <ul className="w-path__problems" aria-label="Not read" data-testid="path-problems">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
    </>
  )
}

/** The popover's content, drawn while it is open: the window watches the Project meanwhile, so a path read on demand reaches it. */
function PathContent({ pathOf }: { pathOf: TicketPathRef }) {
  useTicketReturns(pathOf.projectId)
  const view = useTicketPath(pathOf)
  const name = nameOf(pathOf)
  return (
    <>
      <h3 className="w-path__heading">
        <span className="w-mono">{name}</span> · {pathOf.title}
      </h3>
      <PathBody view={view} name={name} />
    </>
  )
}

/**
 * The flag `↺N` (or `↺`, or «path» on a Ticket in Done) of the Stepper as the trigger of the popover «path»: `flag` is the flag's button, its text,
 * class and words as the Stepper draws them.
 */
export function TicketPathPopover({ pathOf, flag }: { pathOf: TicketPathRef; flag: ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = useState(false)
  const onOpenChange = useCallback((next: boolean) => setOpen(next), [])
  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      label={`Path of ${nameOf(pathOf)}`}
      testId="ticket-path"
      // `nokey`: a key pressed in the popover is not React Flow's — it neither selects the Node nor moves it.
      className="w-path nokey"
      side="bottom"
      align="start"
      inNode
      trigger={flag}
    >
      <PathContent pathOf={pathOf} />
    </Popover>
  )
}
