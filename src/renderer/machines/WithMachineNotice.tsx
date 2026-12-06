// The line over a view of a window on a Linked machine that says why its Projects cannot be reached now (worfy-link
// ticket 09): over the Canvas (main.tsx) and, since worfy-project-panel ticket 11, over the Session view
// (session/SessionView.tsx), so a window that starts on the Orchestrator's conversation says it too. The window loads
// again by itself once they can (projects/useProjects.ts, acceptLinkedState).
import type { CSSProperties, ReactNode } from 'react'
import { useShownMachine } from './shown-machine'

const columnStyle: CSSProperties = { display: 'flex', flexDirection: 'column', width: '100%', height: '100%' }
const fillStyle: CSSProperties = { position: 'relative', flex: 1, minHeight: 0 }
const noticeStyle: CSSProperties = {
  flex: 'none',
  padding: '6px 12px',
  borderBottom: '1px solid var(--border)',
  background: 'var(--surface-raised)',
  color: 'var(--blocked-text)',
  fontSize: 'var(--text-12)',
  lineHeight: '16px',
}

/**
 * A view with, over it, the line that says why the Linked machine's Projects cannot be reached; nothing is added in a
 * window on this Machine. The view fills the rest of the height, as it fills the whole without the line.
 */
export function WithMachineNotice({ testId, children }: { testId: string; children: ReactNode }) {
  const shown = useShownMachine()
  if (shown === undefined) return <>{children}</>
  return (
    <div style={columnStyle}>
      {shown.problem !== null ? (
        <div role="status" data-testid={testId} style={noticeStyle}>
          {shown.problem}
        </div>
      ) : null}
      <div style={fillStyle}>{children}</div>
    </div>
  )
}
