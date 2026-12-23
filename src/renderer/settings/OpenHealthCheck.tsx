import type { CSSProperties, ReactNode } from 'react'
import { windowMachine } from '../ipc'
import { useMachineName } from '../machines/useMachines'
import { Button } from '../theme/Button'
import { openHealthCheck } from './settings-window'

// The way to Health check from a failure on the Project's Machine. In a window on a Linked machine the failure came from
// there, while Settings → Health is of this Machine, where all may be well: a line names the Machine to go to, in place
// of the button. HealthHere is the rule. OpenHealthCheck is the button of a GitHub sign-in `gh` refused: the chip "GitHub
// sign-in" of a Ticket, the status line of the Pull requests view and the notice of its search (worfy-polish ticket 321).
// The links under a Session's notices (session/Transcript.tsx) bring their own buttons (ticket 324).

/** A line of its own under the reason, in the reason's colour. */
const elsewhere: CSSProperties = { display: 'block', fontSize: 'var(--text-12)' }

/** `children`, a button to Health check, in a window on this Machine; `signIn`: the failure is the gh sign-in, and the line says so. */
export function HealthHere({ signIn = false, children }: { signIn?: boolean; children: ReactNode }) {
  const machine = windowMachine()
  const name = useMachineName(machine) ?? 'the Linked machine'
  if (machine === null) return children
  return (
    <span style={elsewhere} data-testid="health-elsewhere">
      {signIn ? `Check the gh sign-in on ${name}, in its Health check` : `Open Health check on ${name}`}
    </span>
  )
}

/** `onOpen` runs before Health check opens: a card closes itself. */
export function OpenHealthCheck({ testId, onOpen }: { testId?: string; onOpen?: () => void }) {
  return (
    <HealthHere signIn>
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
    </HealthHere>
  )
}
