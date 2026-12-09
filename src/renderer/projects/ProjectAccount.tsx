// The Vendor account of a Project in the interface (worfy-accounts ticket 05; the spec's part on the interface).
//
// AddProjectAccounts: the account step of "Add project" when a Vendor has two accounts or more on the Machine of the
// Project (owner's decision 14) — one choice per such Vendor, nothing chosen beforehand. With one account of each Vendor
// the step is not shown (owner's decision 5).
//
// ProjectAccountField: the account of each such Vendor in Project settings. A change goes to main at once, not with
// Save, as the Integrations tab does: main answers with the Project's running Sessions it would stop, and the field
// names them and asks (owner's decision 7); while an Autopilot run goes on it offers to stop the run first (advisor's
// decision 9). A Linked machine with Full access changes it as here; with Read only the field shows and cannot change.
import { useEffect, useId, useState, type CSSProperties } from 'react'
import type { AccountChange, RunningSession } from '../../shared/ipc/projects'
import { DEFAULT_FIRST_ACCOUNT_LABEL, firstVendorAccountId } from '../../shared/vendors/account'
import { vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import { invoke, invokeOn } from '../ipc'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { Select } from '../theme/Select'
import { accountsToChoose, type AccountChoice } from './add-project'

/** «Claude account», «Codex account». */
const accountTitle = (vendor: VendorId): string => `${vendorLabel(vendor, 'short')} account`

/** What an account is called: its label; a first account without one is «Default». */
const accountName = (account: { label: string | null }): string => account.label ?? DEFAULT_FIRST_ACCOUNT_LABEL

const styles = {
  dialog: {
    width: 440,
    maxWidth: 'calc(100vw - 32px)',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    borderRadius: 'var(--radius-popover)',
    border: '1px solid var(--border)',
    background: 'var(--surface)',
    color: 'var(--text)',
    boxShadow: 'var(--shadow-node)',
    fontSize: 'var(--text-13)',
    outline: 'none',
  },
  header: { padding: 'var(--space-4) var(--space-4) var(--space-3)', borderBottom: '1px solid var(--border)' },
  title: { margin: '0 0 var(--space-1)', fontSize: 'var(--text-20)', fontWeight: 600 },
  hint: { margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  body: { display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', padding: 'var(--space-3) var(--space-4)' },
  group: { margin: 0, padding: 0, border: 'none', display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' },
  legend: { padding: 0, marginBottom: 'var(--space-1)', fontWeight: 600 },
  radio: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' },
  footer: { display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)', padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--border)' },
  field: { display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', marginBottom: 'var(--space-3)' },
  label: { fontWeight: 600 },
  row: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)' },
  input: {
    flex: 1,
    height: 'var(--row-height)',
    padding: '0 var(--space-2)',
    borderRadius: 'var(--radius-button)',
    border: '1px solid var(--border-strong)',
    background: 'var(--bg)',
    color: 'var(--text)',
    fontSize: 'var(--text-12)',
  },
  muted: { color: 'var(--text-muted)', fontSize: 'var(--text-12)' },
  error: { color: 'var(--blocked-text)', fontSize: 'var(--text-12)' },
  confirm: {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-2)',
    padding: 'var(--space-2) var(--space-3)',
    borderRadius: 'var(--radius-button)',
    border: '1px solid var(--border-strong)',
    background: 'var(--surface-raised)',
  },
  sessions: { margin: 0, paddingLeft: 'var(--space-4)' },
} satisfies Record<string, CSSProperties>

export interface AddProjectAccountsProps {
  /** The Vendors to ask about: those with two accounts or more (accountsToChoose). */
  vendors: readonly AccountChoice[]
  onChoose: (chosen: Partial<Record<VendorId, string>>) => void
  onCancel: () => void
}

/** The account step of "Add project". A modal window of the kit (theme/kit/Dialog.tsx). */
export function AddProjectAccounts({ vendors, onChoose, onCancel }: AddProjectAccountsProps) {
  const titleId = useId()
  const name = useId()
  const [chosen, setChosen] = useState<Partial<Record<VendorId, string>>>({})
  const complete = vendors.every((each) => chosen[each.vendor] !== undefined)
  return (
    <Dialog open onClose={onCancel} labelledBy={titleId} className="" style={styles.dialog} data-testid="add-project-accounts">
      <div style={styles.header}>
        <h2 id={titleId} style={styles.title}>
          Add project
        </h2>
        <p style={styles.hint}>Choose the account the Sessions of the new Project run on. It can be changed later in Project settings.</p>
      </div>
      <div style={styles.body}>
        {vendors.map((each) => (
          <fieldset key={each.vendor} style={styles.group} role="radiogroup" aria-label={accountTitle(each.vendor)} data-testid="add-project-account" data-vendor={each.vendor}>
            <legend style={styles.legend}>{accountTitle(each.vendor)}</legend>
            {each.accounts.map((account) => (
              <label key={account.id} style={styles.radio}>
                <input
                  type="radio"
                  name={`${name}-${each.vendor}`}
                  value={account.id}
                  checked={chosen[each.vendor] === account.id}
                  onChange={() => setChosen({ ...chosen, [each.vendor]: account.id })}
                />
                {accountName(account)}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <div style={styles.footer}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" disabled={!complete} onClick={() => complete && onChoose(chosen)}>
          Continue
        </Button>
      </div>
    </Dialog>
  )
}

export interface ProjectAccountFieldProps {
  project: { id: string; name: string }
  /** The Machine of the Project: null — this Machine, an id — a Linked machine. Left out: the Machine the window shows. */
  machine?: string | null
  /**
   * The accounts the Project names, as its settings were loaded; absent — the first account of each Vendor. Read once,
   * as the field is made: the window shows it only once the settings are loaded, and its changes it keeps itself.
   */
  vendorAccounts: Partial<Record<VendorId, string>> | undefined
  /** A Project of a Linked machine shared read-only: the accounts show, and cannot be changed. */
  readOnly: boolean
}

/** What the field shows below a Vendor's account after a call. */
type Step =
  | { kind: 'confirm'; vendor: VendorId; accountId: string; sessions: readonly RunningSession[] }
  | { kind: 'autopilot'; vendor: VendorId }
  | { kind: 'stopping'; vendor: VendorId }
  | { kind: 'changed'; vendor: VendorId; accountId: string }
  | { kind: 'failed'; vendor: VendorId; reason: string }

/** The Vendor account of each Vendor with two accounts or more, in Project settings. */
export function ProjectAccountField({ project, machine, vendorAccounts, readOnly }: ProjectAccountFieldProps) {
  const call: typeof invoke = machine === undefined ? invoke : (channel, ...args) => invokeOn(machine, channel, ...args)
  const [vendors, setVendors] = useState<readonly AccountChoice[]>([])
  // The account each Vendor uses, as loaded and then as main last said; and the one picked in the field.
  const [current, setCurrent] = useState<Partial<Record<VendorId, string>>>(vendorAccounts ?? {})
  const [picked, setPicked] = useState<Partial<Record<VendorId, string>>>(vendorAccounts ?? {})
  const [step, setStep] = useState<Step>()
  const [busy, setBusy] = useState(false)
  const fieldId = useId()

  useEffect(() => {
    let active = true
    void (machine === undefined ? invoke('projects.accounts.choices') : invokeOn(machine, 'projects.accounts.choices')).then((result) => {
      // No answer — a Machine on a build from before the field — shows nothing.
      if (active && result.ok) setVendors(accountsToChoose(result.value))
    })
    return () => {
      active = false
    }
  }, [machine])

  const using = (vendor: VendorId): string => current[vendor] ?? firstVendorAccountId(vendor)
  const chosen = (vendor: VendorId): string => picked[vendor] ?? using(vendor)
  const nameOf = (choice: AccountChoice, id: string): string => accountName(choice.accounts.find((account) => account.id === id) ?? { label: id })

  const answered = (vendor: VendorId, accountId: string, answer: AccountChange): void => {
    if (answer.status === 'confirm') return setStep({ kind: 'confirm', vendor, accountId, sessions: answer.sessions })
    if (answer.status === 'autopilot') return setStep({ kind: 'autopilot', vendor })
    const saved = answer.settings.vendorAccounts ?? {}
    setCurrent(saved)
    setPicked(saved)
    setStep({ kind: 'changed', vendor, accountId })
  }

  const change = async (vendor: VendorId, accountId: string, stop?: readonly string[]): Promise<void> => {
    setBusy(true)
    const result = await call('projects.accounts.set', { id: project.id, vendor, accountId, ...(stop === undefined ? {} : { stop: [...stop] }) })
    setBusy(false)
    if (result.ok) answered(vendor, accountId, result.value)
    else setStep({ kind: 'failed', vendor, reason: result.error })
  }

  const stopRun = async (vendor: VendorId): Promise<void> => {
    setBusy(true)
    const result = await call('autopilot.stop', { projectId: project.id })
    setBusy(false)
    setStep(result.ok ? { kind: 'stopping', vendor } : { kind: 'failed', vendor, reason: result.error })
  }

  const cancel = (vendor: VendorId): void => {
    setPicked({ ...picked, [vendor]: using(vendor) })
    setStep(undefined)
  }

  return (
    <>
      {vendors.map((choice) => {
        const { vendor } = choice
        const id = `${fieldId}-${vendor}`
        const shown = step?.vendor === vendor ? step : undefined
        const pending = chosen(vendor) !== using(vendor)
        return (
          <div key={vendor} style={styles.field}>
            <label htmlFor={id} style={styles.label}>
              {accountTitle(vendor)}
            </label>
            <div style={styles.row}>
              {/* Named by the label above; Esc on its open list closes the list alone, not the window. */}
              <Select<string>
                id={id}
                style={styles.input}
                value={chosen(vendor)}
                options={choice.accounts.map((account) => ({ value: account.id, label: accountName(account) }))}
                disabled={readOnly || busy || shown?.kind === 'confirm'}
                onChange={(value) => {
                  setPicked({ ...picked, [vendor]: value })
                  setStep(undefined)
                }}
                data-testid={`project-account-${vendor}`}
              />
              {pending && shown?.kind !== 'confirm' ? (
                <Button disabled={readOnly || busy} onClick={() => void change(vendor, chosen(vendor))}>
                  Change account
                </Button>
              ) : null}
            </div>
            <span style={styles.muted}>Every Session of this Project on {vendorLabel(vendor)} runs on this account. A change stops its running Sessions first.</span>
            {shown?.kind === 'confirm' ? (
              <div style={styles.confirm} role="group" aria-label="Confirm the account change" data-testid="project-account-confirm">
                <span>
                  Moving {project.name} to the {accountTitle(vendor)} &quot;{nameOf(choice, shown.accountId)}&quot; stops its running Sessions:
                </span>
                <ul style={styles.sessions}>
                  {shown.sessions.map((session) => (
                    <li key={session.sessionId} data-testid="project-account-session">
                      {session.name}
                    </li>
                  ))}
                </ul>
                <span style={styles.muted}>They can be read afterwards; new Sessions start on the new account.</span>
                <div style={styles.row}>
                  <Button variant="danger" disabled={busy} onClick={() => void change(vendor, shown.accountId, shown.sessions.map((session) => session.sessionId))}>
                    Stop Sessions and change
                  </Button>
                  <Button disabled={busy} onClick={() => cancel(vendor)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
            {shown?.kind === 'autopilot' ? (
              <div style={styles.confirm} data-testid="project-account-autopilot">
                <span role="alert">An Autopilot run is going on in {project.name}. Stop the run first, then change the account.</span>
                <div style={styles.row}>
                  <Button disabled={readOnly || busy} onClick={() => void stopRun(vendor)}>
                    Stop run
                  </Button>
                  <Button disabled={busy} onClick={() => cancel(vendor)}>
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
            {shown?.kind === 'stopping' ? (
              <span style={styles.muted} data-testid="project-account-notice">
                The run is stopping: its Tickets in work finish first. Change the account once it has stopped.
              </span>
            ) : null}
            {shown?.kind === 'changed' ? (
              <span style={styles.muted} data-testid="project-account-notice">
                {project.name} now runs on the {accountTitle(vendor)} &quot;{nameOf(choice, shown.accountId)}&quot;.
              </span>
            ) : null}
            {shown?.kind === 'failed' ? (
              <span role="alert" style={styles.error}>
                {shown.reason}
              </span>
            ) : null}
          </div>
        )
      })}
    </>
  )
}
