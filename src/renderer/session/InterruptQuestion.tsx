// The window that asks before an Interrupt, or a Restart, that ends what works in the background of the Session
// (worfy-polish ticket 561). When it opens and what its answers do: useInterruptQuestion.tsx.
import { useId, useRef, type CSSProperties } from 'react'
import { interruptText, interruptTitle, type InterruptAction, workNames, workOf } from '../../shared/agent/background-work'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import { useOrchestratorViews } from '../canvas/nodes/orchestrator-view'
import { useVendorSubagentsAtWork } from '../claude-home/subagents'
import { windowMachine } from '../ipc'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { useSessionNodeViews } from './node-sessions'
import { useTasksOf, useTurnOf } from './store'

const styles = {
  dialog: {
    width: 460,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'calc(100vh - 32px)',
    overflowY: 'auto',
    boxSizing: 'border-box',
    padding: 'var(--space-4)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-3)',
    borderRadius: 'var(--radius-popover)',
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: 'var(--shadow-node)',
    fontSize: 'var(--text-13)',
    lineHeight: '18px',
    outline: 'none',
  },
  title: { margin: 0, fontSize: 'var(--text-15)', lineHeight: '20px', fontWeight: 600 },
  text: { margin: 0 },
  list: { margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' },
  name: { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  more: { listStyle: 'none', color: 'var(--text-secondary)' },
  footer: { display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 'var(--space-2)' },
} satisfies Record<string, CSSProperties>

/** `silent`: main has not answered what works now, and the window says so. */
export function InterruptQuestion({ sessionId, action, silent, onKeep, onConfirm }: { sessionId: string; action: InterruptAction; silent: boolean; onKeep: () => void; onConfirm: (endTasks: number) => void }) {
  const titleId = useId()
  const textId = useId()
  const keep = useRef<HTMLButtonElement>(null)
  const views = [...Object.values(useOrchestratorViews()), ...Object.values(useSessionNodeViews())]
  // None of a Session whose Project this window never opened (a warning of the memory names it): its Vendor is not known here.
  const view = views.find((each) => each.sessionId === sessionId)
  const work = workOf(useTasksOf(sessionId), useVendorSubagentsAtWork(sessionId), view === undefined ? null : (view.vendor ?? UNNAMED_VENDOR))
  const turn = useTurnOf(sessionId)
  const { items } = work
  const { names, more } = workNames(work)
  const quiet = silent ? (windowMachine() === null ? 'worfy' : 'The Linked machine') : ''
  return (
    <Dialog
      open
      onClose={onKeep}
      labelledBy={titleId}
      aria-describedby={textId}
      className=""
      style={styles.dialog}
      // The second click of a double click on the button lands here: it answers nothing.
      closeOnBackdrop={false}
      initialFocus={() => keep.current}
      data-testid="interrupt-question"
      // Drawn from a Node of the Canvas too: a double click opens no Session behind the window, an arrow key moves no Node.
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <h2 id={titleId} style={styles.title}>
        {interruptTitle(action, turn, work)}
      </h2>
      <p id={textId} role="status" style={styles.text} data-testid="interrupt-question-text">
        {interruptText(action, turn, work, quiet)}
      </p>
      {items.length === 0 ? null : (
        <ul style={styles.list} data-testid="interrupt-question-list">
          {names.map(({ id, name }) => (
            <li key={id}>
              <span style={styles.name} title={name}>
                {name}
              </span>
            </li>
          ))}
          {more > 0 ? <li style={styles.more}>{`and ${more} more`}</li> : null}
        </ul>
      )}
      <div style={styles.footer}>
        <Button ref={keep} data-testid="interrupt-question-keep" onClick={onKeep}>
          Keep working
        </Button>
        {/* Not by the second click of a double click on the button that asked, which may stand right under this one. */}
        <Button variant="danger" data-testid="interrupt-question-confirm" onClick={(event) => (event.detail > 1 ? undefined : onConfirm(work.tasks))}>
          {action}
        </Button>
      </div>
    </Dialog>
  )
}
