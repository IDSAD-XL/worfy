// The question before an Interrupt that would end hours of work (worfy-polish ticket 561, the owner's word of 2026-12-28):
// Claude Code ends the Session's background agents and commands with the turn it interrupts (ADR-0050). Every button that
// interrupts goes through `ask`: the Session view's header and input field, a Session Node, and both buttons of a quiet
// turn. Force stop of Autopilot has a window of its own.
//
// - Nothing works in the background: the action goes at once, as it always did.
// - Something does: a window says how much and names it. "Keep working" has the focus, and Esc is "Keep working".
// - The list is current while the window is open: the store's (store.ts), or the Subagent tree of a Codex Session, which
//   names no background tasks. What Codex does with its Subagents at an Interrupt is not known: "may stop".
// - The window closes when the turn ends by itself: there is nothing left to interrupt.
//
// Main is asked at each press (`agent.controls`), so a window that has just loaded knows the tasks too. An older worfy on a
// Linked machine does not list them there: what its events told counts, and without any the action goes at once.
import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { BackgroundTask } from '../../shared/agent/background-tasks'
import { subagentTypeLabel } from '../../shared/agent/subagent-type'
import type { SubagentInfo } from '../../shared/transcript/subagents'
import { useVendorSubagentsAtWork, vendorSubagentsAtWork } from '../claude-home/subagents'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { loadControls, tasksOf, useTasksOf } from './store'

/** How many names the window lists; the others are "and N more". */
export const NAMES_SHOWN = 5

type Kind = 'agent' | 'command' | 'workflow' | 'other task'
const KINDS: readonly Kind[] = ['agent', 'command', 'workflow', 'other task']
const KIND_OF_TASK: Readonly<Record<string, Kind>> = { local_agent: 'agent', local_bash: 'command', local_workflow: 'workflow' }

interface Work {
  id: string
  kind: Kind
  name: string | null
}

/** What works in the background of a Session; `sure`: an Interrupt ends it. */
interface BackgroundWork {
  items: readonly Work[]
  sure: boolean
}

function workOf(tasks: readonly BackgroundTask[] | undefined, subagents: readonly SubagentInfo[]): BackgroundWork {
  if (tasks !== undefined && tasks.length > 0) {
    return { sure: true, items: tasks.map((task) => ({ id: task.taskId, kind: KIND_OF_TASK[task.taskType ?? ''] ?? 'other task', name: task.description })) }
  }
  return { sure: false, items: subagents.map((info) => ({ id: info.id, kind: 'agent', name: info.description ?? info.name ?? subagentTypeLabel(info.subagentType) })) }
}

/** `2 agents, 1 command and 1 workflow`. */
function counted(items: readonly Work[]): string {
  const parts = KINDS.flatMap((kind) => {
    const count = items.filter((item) => item.kind === kind).length
    return count === 0 ? [] : [`${count} ${kind}${count === 1 ? '' : 's'}`]
  })
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`
}

export type InterruptAction = 'Interrupt' | 'Restart'

/** Does the action on the Session `sessionId`; `endTasks`: how many background tasks the person agreed to end. */
type Act = (sessionId: string, endTasks: number) => void

/** Does `act`, at once or after the person's yes. */
export type AskToInterrupt = (action: InterruptAction, act: Act) => void

interface Asked {
  sessionId: string
  action: InterruptAction
  act: Act
}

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

function Question({ sessionId, action, onKeep, onConfirm }: { sessionId: string; action: InterruptAction; onKeep: () => void; onConfirm: (endTasks: number) => void }) {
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

/**
 * The question of the Session `sessionId`; `turn`: its turn runs or waits for an answer. `ask` does an action at once or
 * opens the window; `question` is that window, for the caller to draw where it stays mounted while the turn runs.
 */
export function useInterruptQuestion(sessionId: string | null, turn: boolean): { ask: AskToInterrupt; question: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null)
  const asking = useRef(false)
  if (asked !== null && (!turn || asked.sessionId !== sessionId)) setAsked(null)

  const ask: AskToInterrupt = (action, act) => {
    if (sessionId === null || asking.current) return
    asking.current = true
    // An ask that failed leaves what the events told; the action itself says what is wrong with the Session.
    void loadControls(sessionId).then(() => {
      asking.current = false
      if (workOf(tasksOf(sessionId), vendorSubagentsAtWork(sessionId)).items.length === 0) act(sessionId, 0)
      else setAsked({ sessionId, action, act })
    })
  }

  const question =
    asked === null ? null : (
      <Question
        sessionId={asked.sessionId}
        action={asked.action}
        onKeep={() => setAsked(null)}
        onConfirm={(endTasks) => {
          setAsked(null)
          asked.act(asked.sessionId, endTasks)
        }}
      />
    )
  return { ask, question }
}
