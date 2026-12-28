import type { CSSProperties } from 'react'
import { tasksWouldEnd } from '../../shared/agent/background-tasks'
import { personsQueued } from '../../shared/agent/events'
import { useSessionControls } from './store'

// The question before an action that ends a Session's process, and its live background tasks with it: Close of a Session
// Node and "New Orchestrator Session" of the Orchestrator's (worfy-polish ticket 539). It says how many would end; the
// second button ends them, so a task that hangs never keeps a Session from closing. Main asks the same (closeRefusal,
// src/main/agent/resume.ts) and refuses when more live by then than the number said here. It also says how many messages of
// the person wait in the queue and what becomes of them (ticket 568); the first sentence is shorter then, so that both are
// read without scrolling on the smallest Node (240x140, the Orchestrator's 240x120).
//
// It stands alone in the Node's body: the text scrolls, the buttons are always in view.
// While the answer is on its way (`busy`) neither button takes another press.

const styles = {
  root: { flex: '1 1 auto', minHeight: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', minWidth: 0, fontSize: 'var(--text-11)', color: 'var(--text-secondary)' },
  text: { flex: '0 1 auto', minHeight: 0, overflow: 'auto', overflowWrap: 'anywhere' },
  buttons: { flex: 'none', display: 'flex', gap: 'var(--space-1)', whiteSpace: 'nowrap' },
  button: { padding: '0 4px', border: 0, borderRadius: 'var(--radius-button)', background: 'transparent', color: 'var(--text-muted)', font: 'inherit', fontSize: 'var(--text-11)' },
} satisfies Record<string, CSSProperties>

export interface EndTasksQuestionProps {
  sessionId: string | null
  count: number
  what: string
  /** What becomes of the `count` messages of the queue, as the words after their number. */
  queued: (count: number) => string
  confirm: string
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
  style?: CSSProperties
}

export function EndTasksQuestion({ sessionId, count, what, queued, confirm, busy, onConfirm, onCancel, style }: EndTasksQuestionProps) {
  const { queue } = useSessionControls(sessionId)
  const waiting = personsQueued(queue).length
  return (
    <div className="nodrag nowheel" style={{ ...styles.root, ...style }} role="alertdialog" aria-label={confirm} aria-busy={busy || undefined} data-testid="end-tasks-question">
      <div style={styles.text} data-testid="end-tasks-text">
        {waiting === 0 ? tasksWouldEnd(count, what) : `${count === 1 ? '1 running background task' : `${count} running background tasks`} would end.`}
        {waiting === 0 ? null : <div data-testid="end-tasks-queue">{`${waiting === 1 ? '1 queued message' : `${waiting} queued messages`} ${queued(waiting)}`}</div>}
      </div>
      <div style={styles.buttons}>
        <button type="button" style={styles.button} data-testid="end-tasks-cancel" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" style={{ ...styles.button, color: 'var(--text)' }} data-testid="end-tasks-confirm" disabled={busy} onClick={onConfirm}>
          {confirm}
        </button>
      </div>
    </div>
  )
}
