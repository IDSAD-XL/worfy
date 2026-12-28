// The one question before Auto-approval All (worfy-polish ticket 497): what worfy will allow without asking, in which
// Sessions, and that it cannot undo it. The Modes menu (composer/Modes.tsx) opens it; "Allow everything" writes the mode,
// Cancel, Esc and a click outside leave the mode as it was. The frame is the one of the other small questions
// (machines/ChangeAddressDialog.tsx). Its words are shared with the card of the Assistant's chat (auto-approval-words.ts).
import { useRef } from 'react'
import { APPROVE_ALL_ALLOWS, APPROVE_ALL_SAYS, APPROVE_ALL_STAYS, approveAllCovers } from '../../../shared/autopilot/auto-approval-words'
import { MachineDialogFrame } from '../../machines/ChangeAddressDialog'
import { dialogStyles } from '../../machines/machine-dialogs'
import { Button } from '../../theme/Button'

export interface ApproveAllDialogProps {
  /** The name of the Linked machine the Project lives on; null — this Machine. */
  machine: string | null
  onCancel: () => void
  onConfirm: () => void
}

export function ApproveAllDialog({ machine, onCancel, onConfirm }: ApproveAllDialogProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    // Cancel first: Enter right after opening allows nothing.
    <MachineDialogFrame title="Allow everything in this Project?" testId="approve-all" onClose={onCancel} initialFocus={() => cancel.current}>
      <p style={{ ...dialogStyles.text, margin: '0 0 var(--space-1)' }}>{APPROVE_ALL_SAYS}</p>
      <ul style={{ ...dialogStyles.text, margin: '0 0 var(--space-3)', paddingLeft: 18 }} data-testid="approve-all-list">
        {APPROVE_ALL_ALLOWS.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p style={{ ...dialogStyles.text, margin: '0 0 var(--space-3)' }}>{approveAllCovers(machine)}</p>
      <p style={dialogStyles.text}>{APPROVE_ALL_STAYS} You can switch to another mode at any time.</p>
      <div style={dialogStyles.actions}>
        <span style={{ flex: 1 }} />
        <Button ref={cancel} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" onClick={onConfirm}>
          Allow everything
        </Button>
      </div>
    </MachineDialogFrame>
  )
}
