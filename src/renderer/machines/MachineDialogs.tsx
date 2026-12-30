// The windows of the Linked machines (worfy-link ticket 37): the confirmation of "Remove",
// "Change address…" and "Link a machine…" (worfy-polish ticket 402). The sidebar's Machines section,
// Settings → Machines, the command palette and the checks of First run open them through
// machine-dialogs.ts, without importing a window; the shell (AppShell.tsx) shows the one open, so it
// is there, with what was typed in it, with the sidebar hidden and over Settings too.
//
// "Remove" forgets the Machine on both sides (`link.revoke`: the other side loses the link at once
// when connected, else on its next connection); linking it again takes a new code. Nothing is
// called before the user confirms.
import { useEffect, useRef, useState } from 'react'
import { isPhone } from '../../shared/ipc/link'
import { useFocusAfterWindow } from '../shell/sidebar-visibility'
import { Button } from '../theme/Button'
import { ChangeAddressDialog, MachineDialogFrame } from './ChangeAddressDialog'
import { LinkMachineDialog } from './LinkMachineDialog'
import { closeMachineDialog, dialogStyles, useMachineDialog } from './machine-dialogs'
import { revokeMachine, useMachines } from './useMachines'

export interface RemoveMachineDialogProps {
  machine: { id: string; name: string }
  /** It is a phone (worfy-mobile ticket 02). */
  phone: boolean
  /** It is the only Linked machine: removed, this computer soon stops listening for links (service.ts, REFUSE_REMOVED_MS). */
  last: boolean
  onClose: () => void
}

/** "Remove <name>?": Cancel calls nothing; Remove calls `link.revoke` and shows a refusal in the window. */
export function RemoveMachineDialog({ machine, phone, last, onClose }: RemoveMachineDialogProps) {
  const [error, setError] = useState<string>()
  const [removing, setRemoving] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  const open = useRef(true)

  useEffect(
    () => () => {
      open.current = false
    },
    [],
  )

  const remove = async (): Promise<void> => {
    if (removing) return
    setRemoving(true)
    setError(undefined)
    const refused = await revokeMachine(machine.id)
    if (!open.current) return
    setRemoving(false)
    if (refused === undefined) onClose()
    else setError(refused)
  }

  return (
    <MachineDialogFrame title={`Remove ${machine.name}?`} testId="remove-machine-dialog"
      onClose={onClose}
      // Cancel first: Enter right after opening does not remove.
      initialFocus={() => cancel.current}
    >
      <p style={dialogStyles.text}>
        {phone
          ? `${machine.name} will be forgotten here now. The iPhone learns it the next time worfy is open on it and connects to this computer.`
          : `${machine.name} will be forgotten here now, and on ${machine.name} the next time it connects to this computer.`}
        {!last
          ? ''
          : phone
            ? ' It is the last linked machine, so this computer stops listening for links within two minutes. Open worfy on the iPhone before that, or remove this computer there too.'
            : ` It is the last linked machine, so this computer stops listening for links within two minutes. If ${machine.name} does not connect before that, it shows this computer as Offline until you remove it there too, or open Link a machine here.`}
        {' To link it again, use Link a machine with a new code.'}
      </p>
      {error ? (
        <p role="alert" data-testid="remove-machine-error" style={{ ...dialogStyles.error, margin: '0 0 var(--space-3)' }}>
          {error}
        </p>
      ) : null}
      <div style={dialogStyles.actions}>
        <span style={{ flex: 1 }} />
        <Button ref={cancel} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={removing} onClick={() => void remove()}>
          Remove
        </Button>
      </div>
    </MachineDialogFrame>
  )
}

/** The window of the Linked machines that is open, if any; one about a Machine closes by itself when that Machine is gone. */
export function MachineDialogs() {
  const dialog = useMachineDialog((store) => store.dialog)
  const state = useMachines()
  const about = dialog === undefined || dialog.kind === 'link' ? undefined : dialog
  const machine = about === undefined ? undefined : state?.linked.find((each) => each.id === about.id)

  // Removed meanwhile (here, in another window or by the other side): nothing left to ask about.
  useEffect(() => {
    if (about !== undefined && state !== undefined && machine === undefined) closeMachineDialog()
  }, [about, state, machine])
  useFocusAfterWindow(dialog?.kind === 'link')
  // Gone with the shell, or with a window that failed to render: Reload of the error boundary starts with none open.
  useEffect(() => closeMachineDialog, [])

  if (dialog?.kind === 'link') return <LinkMachineDialog onClose={closeMachineDialog} />
  if (about === undefined || machine === undefined) return null
  const target = { id: machine.id, name: machine.name }
  return about.kind === 'remove' ? (
    <RemoveMachineDialog key={`remove:${machine.id}`} machine={target} phone={isPhone(machine.platform)} last={(state?.linked.length ?? 0) === 1} onClose={closeMachineDialog} />
  ) : (
    <ChangeAddressDialog key={`address:${machine.id}`} machine={target} onClose={closeMachineDialog} />
  )
}
