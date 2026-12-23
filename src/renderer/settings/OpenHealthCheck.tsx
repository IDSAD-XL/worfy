import type { CSSProperties } from 'react'
import { windowMachine } from '../ipc'
import { useMachineName } from '../machines/useMachines'
import { Button } from '../theme/Button'
import { openHealthCheck } from './settings-window'

// The way out of a GitHub sign-in that `gh` of the Project's Machine refused: the chip "GitHub sign-in" of a Ticket, the
// status line of the Pull requests view and the notice of its search. In a window on a Linked machine the refusal came
// from there, while Settings → Health is of this Machine, where the sign-in may be sound: a line names the Machine to
// go to, in place of the button (worfy-polish ticket 321).

/** A line of its own under the reason, in the reason's colour. */
const elsewhere: CSSProperties = { display: 'block', fontSize: 'var(--text-12)' }

/** `onOpen` runs before Health check opens: a card closes itself. */
export function OpenHealthCheck({ testId, onOpen }: { testId?: string; onOpen?: () => void }) {
  const machine = windowMachine()
  const name = useMachineName(machine)
  if (machine !== null) {
    return (
      <span style={elsewhere} data-testid="health-elsewhere">
        Check the gh sign-in on {name ?? 'the Linked machine'}, in its Health check
      </span>
    )
  }
  return (
    <Button
      variant="link"
      data-testid={testId}
      onClick={() => {
        onOpen?.()
        openHealthCheck()
      }}
    >
      Open Health check
    </Button>
  )
}
