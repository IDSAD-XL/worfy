import { memo, useState, type CSSProperties } from 'react'
import type { AgentStatusLine } from '../../shared/chat/agent-status'
import { stepTime } from './format'
import { useWindowClock } from './window-clock'

// The status line of a working Subagent (worfy-agent-activity ticket 04): what it does now (agent-status.ts) and how long
// this step has taken, `· N s`, then `· N min`. One component for its Node, its row of the Subagents rail and its row of
// the transcript; each place says only where it stands and how its test ids begin. The time reads the window's one clock
// (window-clock.ts): a line has no timer of its own. A new step (another `key`) starts the count again. The text is cut
// to the width of its place with an ellipsis, the whole of it in the tooltip; the time is hidden from screen readers so
// they read the step, not every second. Nothing in it moves but the text and the time (reduced motion: nothing to stop).

const styles = {
  line: { display: 'flex', alignItems: 'baseline', gap: 4, minWidth: 0 },
  text: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  time: { flex: 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
} satisfies Record<string, CSSProperties>

interface LineProps {
  line: AgentStatusLine
  /** The line's test id; its text and its time take it with `-text` and `-time`. */
  testId: string
  style?: CSSProperties | undefined
}

function Step({ line, testId, style }: LineProps) {
  const [start] = useState(() => line.since ?? Date.now())
  const now = useWindowClock()
  return (
    <span style={style === undefined ? styles.line : { ...styles.line, ...style }} title={line.text} data-testid={testId}>
      <span style={styles.text} data-testid={`${testId}-text`}>
        {line.text}
      </span>
      <span style={styles.time} aria-hidden="true" data-testid={`${testId}-time`}>
        {stepTime(now - start)}
      </span>
    </span>
  )
}

export const SubagentStatusLine = memo(
  function SubagentStatusLine(props: LineProps) {
    return <Step key={props.line.key} {...props} />
  },
  (before, after) =>
    before.line.key === after.line.key && before.line.text === after.line.text && before.line.since === after.line.since && before.testId === after.testId && before.style === after.style,
)
