// "Remove from list" of a Project whose Canvas cannot be written to the disk (worfy-polish ticket 464): main refuses it,
// and this window says why and what a removal would lose. "Remove project…" asks the same in its own dialog
// (RemoveProject.tsx). Without a way out here a full or read-only disk would keep the Project in the list for good.
import { useRef } from 'react'
import { MachineDialogFrame } from '../machines/ChangeAddressDialog'
import { dialogStyles } from '../machines/machine-dialogs'
import { Button } from '../theme/Button'

/**
 * What a removal loses while the Canvas cannot be written. It promises the removal only while projects.json can be written:
 * on a disk that refuses every file of worfy, main refuses the removal too.
 */
export const CANVAS_LOSS =
  'You can remove the Project all the same, as long as worfy can write its list of Projects. Then everything changed on its Canvas since the last save is lost: the text of notes, new Nodes and where they stand. Added again, the Project opens with the Canvas as it was last saved.'

/** The button that takes the loss. */
export const REMOVE_AND_LOSE = 'Remove and lose the changes'

export interface RemoveUnsavedProps {
  name: string
  /** Why main refused, in its words. */
  reason: string
  onCancel: () => void
  onRemove: () => void
}

export function RemoveUnsaved({ name, reason, onCancel, onRemove }: RemoveUnsavedProps) {
  const cancel = useRef<HTMLButtonElement>(null)
  return (
    // Cancel first: Enter right after opening loses nothing.
    <MachineDialogFrame title={`Remove ${name} without saving its Canvas?`} testId="remove-unsaved" onClose={onCancel} initialFocus={() => cancel.current}>
      <p role="alert" style={{ ...dialogStyles.error, margin: '0 0 var(--space-3)' }}>
        {reason}
      </p>
      <p style={dialogStyles.text}>{CANVAS_LOSS}</p>
      <div style={dialogStyles.actions}>
        <span style={{ flex: 1 }} />
        <Button ref={cancel} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" onClick={onRemove}>
          {REMOVE_AND_LOSE}
        </Button>
      </div>
    </MachineDialogFrame>
  )
}
