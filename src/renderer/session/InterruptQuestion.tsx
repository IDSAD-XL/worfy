// The window that asks before an Interrupt, or a Restart, that ends what works in the background of the Session
// (worfy-polish ticket 561). When it opens and what its answers do: useInterruptQuestion.tsx.
import { useId, useRef, type CSSProperties } from 'react'
import { useVendorSubagentsAtWork } from '../claude-home/subagents'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { counted, workOf } from './background-work'
import { useTasksOf } from './store'

/** How many names the window lists; the others are "and N more". */
const NAMES_SHOWN = 5

export type InterruptAction = 'Interrupt' | 'Restart'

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

export function InterruptQuestion({ sessionId, action, onKeep, onConfirm }: { sessionId: string; action: InterruptAction; onKeep: () => void; onConfirm: (endTasks: number) => void }) {
  const titleId = useId()
  const textId = useId()
  const keep = useRef<HTMLButtonElement>(null)
  const { items, sure } = workOf(useTasksOf(sessionId), useVendorSubagentsAtWork(sessionId))
  const it = items.length === 1 ? 'it' : 'them'
  const more = items.length - NAMES_SHOWN
  const what = action === 'Restart' ? 'A Restart' : 'Interrupt'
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
        {action === 'Restart' ? 'Restart the agent?' : 'Interrupt the turn?'}
      </h2>
      <p id={textId} role="status" style={styles.text} data-testid="interrupt-question-text">
        {items.length === 0
          ? `The work in the background has ended. ${what} now stops only the turn.`
          : `${counted(items)} ${items.length === 1 ? 'works' : 'work'} in the background. ${what} ${sure ? 'stops' : 'may stop'} ${it} too:`}
      </p>
      {items.length === 0 ? null : (
        <ul style={styles.list} data-testid="interrupt-question-list">
          {items.slice(0, NAMES_SHOWN).map(({ id, kind, name }) => (
            <li key={id}>
              <span style={styles.name} title={name ?? undefined}>
                {name ?? `${kind} without a name`}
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
        <Button variant="danger" data-testid="interrupt-question-confirm" onClick={(event) => (event.detail > 1 ? undefined : onConfirm(sure ? items.length : 0))}>
          {action}
        </Button>
      </div>
    </Dialog>
  )
}
