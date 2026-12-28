import type { CSSProperties } from 'react'
import { tasksWouldEnd } from '../../shared/agent/background-tasks'

// The question before an action that ends a Session's process, and its live background tasks with it: Close of a Session
// Node and "New Orchestrator Session" of the Orchestrator's (worfy-polish ticket 539). It says how many would end; the
// second button ends them, so a task that hangs never keeps a Session from closing. Main asks the same (closeRefusal,
// src/main/agent/resume.ts) and refuses when more live by then than the number said here.

const styles = {
  root: { flex: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--space-1)', minWidth: 0, fontSize: 'var(--text-11)', color: 'var(--text-secondary)', whiteSpace: 'nowrap' },
  text: { flexBasis: '100%', whiteSpace: 'normal' },
  button: { padding: '0 4px', border: 0, borderRadius: 'var(--radius-button)', background: 'transparent', color: 'var(--text-muted)', font: 'inherit', fontSize: 'var(--text-11)' },
} satisfies Record<string, CSSProperties>

export function EndTasksQuestion({ count, what, confirm, onConfirm, onCancel, style }: { count: number; what: string; confirm: string; onConfirm: () => void; onCancel: () => void; style?: CSSProperties }) {
  return (
    <div className="nodrag" style={{ ...styles.root, ...style }} role="alertdialog" aria-label={confirm} data-testid="end-tasks-question">
      <span style={styles.text}>{tasksWouldEnd(count, what)}</span>
      <button type="button" style={styles.button} data-testid="end-tasks-cancel" onClick={onCancel}>
        Cancel
      </button>
      <button type="button" style={{ ...styles.button, color: 'var(--text)' }} data-testid="end-tasks-confirm" onClick={onConfirm}>
        {confirm}
      </button>
    </div>
  )
}
