// Settings → Vendors (worfy-multi-vendor ticket 29): one row per Vendor this build runs (`vendors.list`),
// with who is signed in to it (`vendors.account`: the email and the plan, as the first-run sign-in check
// shows Claude Code's) or a button that starts the sign-in (`vendors.startLogin`). Codex signs in in the
// browser, which main opens; the row waits for the end and shows the account. A Vendor that signs in in its
// own terminal (Claude Code) gets the command to run and "Check again". A Vendor this build does not carry
// says so and offers nothing.
//
// Nothing here pops up: a check that fails or a sign-in that fails is a line in its row, never a toast or
// a dialog. The Vendor picker of "New session" asks the same sign-in again each time it opens, so a Vendor
// signed in here can start a Session at once. The rows never look at which Vendor they draw: the labels
// and logos come from src/shared/vendors/vendor.ts, how a sign-in goes from main's answer.
//
// Vendor accounts (worfy-accounts ticket 04): a Vendor with two accounts or more shows a list of them — label, who the
// account was confirmed signed in as, the plan and the state of its folder's sign-in — with Sign in again (the
// Terminal of its sign-in, src/renderer/settings/sign-in-terminal.ts), Rename and Remove, which never deletes the
// folder. With one account the row stays as it was (owner's decision 5). Add account is built and tested but has no
// button until Sessions run in an account's folder (worfy-accounts ticket 08; advisor's decision 10).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { AccountSignInState, VendorConnection, VendorEntry } from '../../shared/ipc/vendors'
import { DEFAULT_FIRST_ACCOUNT_LABEL, firstVendorAccountId, sameAccountLabel, type VendorAccount, type VendorAccountSignIn } from '../../shared/vendors/account'
import { VENDOR_IDS, vendorLabel, type VendorId } from '../../shared/vendors/vendor'
import { invoke, readableReason, windowMachine } from '../ipc'
import { VendorBadge } from '../session/VendorBadge'
import { Checkbox } from '../theme/kit/Checkbox'
import { RadioGroup, RadioOption } from '../theme/kit/RadioGroup'
import { SpinnerWords } from '../theme/kit/Spinner'
import type { SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'
import { useUnsavedEdits } from './settings-window'
import { openAccountSignInTerminal } from './sign-in-terminal'

export const order = 58
export const title = 'Vendors'
export const group: SettingsGroup = 'Agents'
export const icon: SettingsIconName = 'layers'
export const searchWhole = true
export const searchWords = 'agents'
export const searchRows: SettingsRows = Object.fromEntries(VENDOR_IDS.map((id) => [id, { label: vendorLabel(id), words: 'sign in login account email plan' }]))

const styles = {
  lead: { margin: '0 0 var(--space-3)', color: 'var(--text-secondary)', fontSize: 'var(--text-12)' },
  list: { margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' },
  row: {
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-button)',
    padding: 'var(--space-3)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-2)',
    fontSize: 'var(--text-12)',
    color: 'var(--text)',
  },
  head: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', fontSize: 'var(--text-13)', fontWeight: 600 },
  note: { margin: 0, color: 'var(--text-secondary)', fontSize: 'var(--text-12)', overflowWrap: 'anywhere' },
  account: { margin: 0, color: 'var(--text)', fontSize: 'var(--text-12)', overflowWrap: 'anywhere' },
  problem: { margin: 0, color: 'var(--blocked-text)', fontSize: 'var(--text-12)', overflowWrap: 'anywhere' },
  actions: { display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' },
  code: { fontFamily: 'var(--font-mono)', fontSize: 'var(--text-12)' },
  accountRow: {
    borderTop: '1px solid var(--border)',
    paddingTop: 'var(--space-2)',
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--space-1)',
  },
  accountLabel: { fontSize: 'var(--text-12)', fontWeight: 600, color: 'var(--text)' },
  field: { display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', fontSize: 'var(--text-12)', color: 'var(--text-secondary)' },
  choices: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-1) var(--space-4)' },
  input: {
    font: 'inherit',
    fontSize: 'var(--text-12)',
    color: 'var(--text)',
    background: 'var(--bg)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-button)',
    padding: '2px var(--space-2)',
  },
} satisfies Record<string, CSSProperties>

/** A connection as the first-run sign-in check shows one: «email · plan», or «signed in» when it names neither. */
function connectionLine(connection: VendorConnection): string {
  const who = [connection.email, connection.plan].filter((part): part is string => typeof part === 'string' && part !== '')
  return who.length > 0 ? who.join(' · ') : 'signed in'
}

/** What a row knows of its Vendor's sign-in. */
type RowState =
  | { kind: 'checking' }
  | { kind: 'known'; connections: VendorConnection[] }
  | { kind: 'unknown'; reason: string }
  | { kind: 'signing-in' }
  | { kind: 'in-terminal'; command: string }

/** «email · organisation», or the e-mail alone when the Vendor names no organisation. */
function whoLine(signIn: VendorAccountSignIn): string {
  return signIn.organization === null || signIn.organization === '' ? signIn.email : `${signIn.email} · ${signIn.organization}`
}

/** Whether two sign-ins are one: the e-mail without case and the spaces around it, and the organisation. */
function sameSignIn(a: VendorAccountSignIn, b: VendorAccountSignIn): boolean {
  return a.email.trim().toLowerCase() === b.email.trim().toLowerCase() && (a.organization?.trim() ?? '') === (b.organization?.trim() ?? '')
}

/** «a», «a and b», «a, b and c». */
function namesLine(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`
}

/** The label an account shows: its own, or the one the first account is offered while it has none. */
const accountLabel = (account: VendorAccount): string => account.label ?? DEFAULT_FIRST_ACCOUNT_LABEL

/** What an account's row knows of its folder's sign-in. */
type AccountState = { kind: 'checking' } | { kind: 'known'; state: AccountSignInState } | { kind: 'unknown'; reason: string }

/** What an account's row is doing besides showing it. */
type AccountMode =
  | { kind: 'idle' }
  | { kind: 'renaming'; label: string }
  | { kind: 'removing'; projects: string[] | null }
  | { kind: 'signing-in'; hint: string }

/**
 * One Vendor account in the list of a Vendor with two or more (worfy-accounts ticket 04): its label, who it was
 * confirmed signed in as, the plan and the state of its folder's sign-in now; Sign in again, Rename and — for any but
 * the first account — Remove, which never deletes the folder and names the Projects that use the account.
 */
function AccountItem({ account, onChanged }: { account: VendorAccount; onChanged: () => void }) {
  const [state, setState] = useState<AccountState>({ kind: 'checking' })
  const [mode, setMode] = useState<AccountMode>({ kind: 'idle' })
  const [problem, setProblem] = useState<string | null>(null)
  const generation = useRef(0)
  const label = accountLabel(account)
  const first = account.id === firstVendorAccountId(account.vendor)
  // A label typed and not saved: the Settings window asks before it is lost.
  useUnsavedEdits(mode.kind === 'renaming' && mode.label !== label ? mode : null)

  // The row starts as «checking»; a later ask sets it so itself (checkAgain).
  const ask = useCallback(() => {
    const asked = ++generation.current
    void invoke('vendors.accountSignIn', { accountId: account.id }).then((result) => {
      if (asked !== generation.current) return
      setState(result.ok ? { kind: 'known', state: result.value } : { kind: 'unknown', reason: readableReason(result.error) })
    })
  }, [account.id])

  useEffect(() => {
    ask()
    return () => {
      generation.current += 1
    }
  }, [ask])

  const fail = (error: string): void => setProblem(readableReason(error))

  const signInAgain = (): void => {
    setProblem(null)
    void openAccountSignInTerminal(account.id).then((failure) => setMode({ kind: 'signing-in', hint: failure ?? 'Sign in in the Terminal on the Canvas, then check again.' }))
  }

  const checkAgain = (): void => {
    setMode({ kind: 'idle' })
    setState({ kind: 'checking' })
    ask()
  }

  const rename = (to: string): void => {
    void invoke('vendors.renameAccount', { accountId: account.id, label: to }).then((result) => {
      if (!result.ok) return fail(result.error)
      setProblem(null)
      setMode({ kind: 'idle' })
      onChanged()
    })
  }

  const remove = (confirmed: boolean): void => {
    void invoke('vendors.removeAccount', { accountId: account.id, confirmed }).then((result) => {
      if (!result.ok) return fail(result.error)
      setProblem(null)
      if (result.value.removed) onChanged()
      else setMode({ kind: 'removing', projects: result.value.projects })
    })
  }

  const confirm = (signIn: VendorAccountSignIn): void => {
    void invoke('vendors.confirmSignIn', { accountId: account.id, signIn }).then((result) => (result.ok ? onChanged() : fail(result.error)))
  }

  const live = state.kind === 'known' ? state.state : null
  const other = live?.signIn != null && account.signIn !== null && !sameSignIn(live.signIn, account.signIn) ? live.signIn : null
  const unconfirmed = live?.signIn != null && account.signIn === null ? live.signIn : null
  const dataState =
    state.kind !== 'known' ? state.kind : !state.state.signedIn ? 'signed-out' : other !== null ? 'other-account' : unconfirmed !== null ? 'unconfirmed' : 'signed-in'
  const stateLine =
    state.kind === 'checking'
      ? 'Checking the sign-in…'
      : state.kind === 'unknown'
        ? `Could not check the sign-in: ${state.reason}`
        : !state.state.signedIn
          ? 'Not signed in'
          : other !== null
            ? `Signed in as another account: ${whoLine(other)}`
            : `Signed in${state.state.plan === null ? '' : ` · ${state.state.plan}`}`

  return (
    <li style={styles.accountRow} data-testid="vendor-account-row" data-account-id={account.id} data-state={dataState}>
      <div style={styles.actions}>
        <span style={styles.accountLabel} data-testid="vendor-account-label">
          {label}
        </span>
        <span style={styles.note} data-testid="vendor-account-who">
          {account.signIn === null ? 'No sign-in confirmed yet' : whoLine(account.signIn)}
        </span>
      </div>
      <p style={other !== null ? styles.problem : styles.note} data-testid="vendor-account-state">
        {stateLine}
      </p>
      {unconfirmed !== null ? (
        <div style={styles.actions}>
          <span style={styles.account} data-testid="vendor-account-confirm">
            {label}: {whoLine(unconfirmed)}
          </span>
          <button type="button" className="w-action w-action--primary" onClick={() => confirm(unconfirmed)}>
            Confirm
          </button>
        </div>
      ) : null}
      {mode.kind === 'renaming' ? (
        <div style={styles.actions}>
          <input
            aria-label="Label"
            value={mode.label}
            maxLength={40}
            onChange={(event) => setMode({ kind: 'renaming', label: event.target.value })}
            style={styles.input}
          />
          <button type="button" className="w-action w-action--primary" disabled={mode.label.trim() === ''} onClick={() => rename(mode.label)}>
            Save
          </button>
          <button type="button" className="w-action" onClick={() => setMode({ kind: 'idle' })}>
            Cancel
          </button>
        </div>
      ) : mode.kind === 'removing' ? (
        <div style={styles.actions}>
          <span style={styles.note} data-testid="vendor-account-remove-question">
            {mode.projects === null
              ? `Remove "${label}" from worfy? Its folder stays as it is${account.folder === null ? '.' : `: ${account.folder}`}`
              : `${namesLine(mode.projects)} use${mode.projects.length === 1 ? 's' : ''} "${label}". Remove it anyway?`}
          </span>
          <button type="button" className="w-action" onClick={() => remove(mode.projects !== null)}>
            {mode.projects === null ? `Remove "${label}"` : 'Remove anyway'}
          </button>
          <button type="button" className="w-action" onClick={() => setMode({ kind: 'idle' })}>
            Cancel
          </button>
        </div>
      ) : (
        <div style={styles.actions}>
          <button type="button" className="w-action" onClick={signInAgain}>
            Sign in again
          </button>
          <button type="button" className="w-action" onClick={() => setMode({ kind: 'renaming', label })}>
            Rename
          </button>
          {first ? null : (
            <button type="button" className="w-action" onClick={() => setMode({ kind: 'removing', projects: null })}>
              Remove
            </button>
          )}
        </div>
      )}
      {mode.kind === 'signing-in' ? (
        <div style={styles.actions}>
          <span style={styles.note} data-testid="vendor-account-hint">
            {mode.hint}
          </span>
          <button type="button" className="w-action" onClick={checkAgain}>
            Check again
          </button>
        </div>
      ) : null}
      {problem !== null ? (
        <p style={styles.problem} data-testid="vendor-account-problem">
          {problem}
        </p>
      ) : null}
    </li>
  )
}

/** The steps of Add account. */
type AddStep =
  | { kind: 'label' }
  | { kind: 'folder' }
  | { kind: 'sign-in'; account: VendorAccount; hint: string | null }
  | { kind: 'confirm'; account: VendorAccount; signIn: VendorAccountSignIn }

/**
 * Add account (worfy-accounts ticket 04; owner's decisions 13 and 19): the label — and the label of the account there
 * is now, while it has none (advisor's decision 7) — then New folder (`~/.claude-<label>`, with «Copy settings from …» on
 * by default) or Use existing folder, then the Terminal of the sign-in, and «Work: e-mail · organisation» to confirm.
 * No button opens it until worfy-accounts ticket 08 (advisor's decision 10): Settings → Vendors opens it through the
 * hook `__worfyAddAccount`, which only a test defines.
 */
export function AddAccountFlow({ vendor, accounts, onChanged, onClose }: { vendor: VendorId; accounts: readonly VendorAccount[]; onChanged: () => void; onClose: () => void }) {
  const first = accounts.find((account) => account.id === firstVendorAccountId(vendor))
  const firstNeedsLabel = first === undefined || first.label === null
  const [label, setLabel] = useState('')
  const [offered] = useState(first?.label ?? DEFAULT_FIRST_ACCOUNT_LABEL)
  const [firstLabel, setFirstLabel] = useState(offered)
  const [folderKind, setFolderKind] = useState<'new' | 'existing'>('new')
  const [newFolder, setNewFolder] = useState<string | null>(null)
  const [path, setPath] = useState('')
  const [copySettings, setCopySettings] = useState(true)
  const [step, setStep] = useState<AddStep>({ kind: 'label' })
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = vendorLabel(vendor)
  // Typed and not added yet: the Settings window asks before it is lost. An account added is kept, signed in or not.
  const adding = step.kind === 'label' || step.kind === 'folder'
  useUnsavedEdits(useMemo(() => (adding && (label.trim() !== '' || firstLabel !== offered || path.trim() !== '') ? { label, firstLabel, path } : null), [adding, label, firstLabel, offered, path]))

  const next = (): void => {
    const given = label.trim()
    const firstGiven = firstNeedsLabel ? firstLabel.trim() : (first?.label ?? '')
    if (given === '' || firstGiven === '') return setProblem('Name the account.')
    if (sameAccountLabel(given, firstGiven)) return setProblem('The two accounts need different labels.')
    if (accounts.some((account) => account.label !== null && sameAccountLabel(account.label, given))) return setProblem('Another account already has this label.')
    setProblem(null)
    setStep({ kind: 'folder' })
    void invoke('vendors.newAccountFolder', { vendor, label: given }).then((result) => setNewFolder(result.ok ? result.value.folder : null))
  }

  const add = (): void => {
    setBusy(true)
    const folder = folderKind === 'new' ? { kind: 'new' as const } : { kind: 'existing' as const, path: path.trim() }
    void invoke('vendors.addAccount', {
      vendor,
      label: label.trim(),
      ...(firstNeedsLabel ? { firstLabel: firstLabel.trim() } : {}),
      folder,
      copySettings: folderKind === 'new' && copySettings,
    }).then((result) => {
      setBusy(false)
      if (!result.ok) return setProblem(readableReason(result.error))
      setProblem(null)
      setStep({ kind: 'sign-in', account: result.value.account, hint: null })
      onChanged()
    })
  }

  const openTerminal = (account: VendorAccount): void => {
    void openAccountSignInTerminal(account.id).then((failure) =>
      setStep({ kind: 'sign-in', account, hint: failure ?? `Sign in to ${name} in the Terminal on the Canvas, then check.` }),
    )
  }

  const check = (account: VendorAccount): void => {
    setBusy(true)
    void invoke('vendors.accountSignIn', { accountId: account.id }).then((result) => {
      setBusy(false)
      if (!result.ok) return setProblem(`Could not check the sign-in: ${readableReason(result.error)}`)
      if (result.value.signIn === null) return setProblem('Not signed in yet: sign in in the Terminal, then check again.')
      setProblem(null)
      setStep({ kind: 'confirm', account, signIn: result.value.signIn })
    })
  }

  const confirm = (account: VendorAccount, signIn: VendorAccountSignIn): void => {
    void invoke('vendors.confirmSignIn', { accountId: account.id, signIn }).then((result) => {
      if (!result.ok) return setProblem(readableReason(result.error))
      onChanged()
      onClose()
    })
  }

  return (
    <section style={styles.row} data-testid="vendor-add-account" aria-label={`Add a ${name} account`}>
      <div style={styles.head}>Add a {name} account</div>
      {step.kind === 'label' ? (
        <>
          <label style={styles.field}>
            Label
            <input aria-label="Label" value={label} maxLength={40} placeholder="Work" onChange={(event) => setLabel(event.target.value)} style={styles.input} />
          </label>
          {firstNeedsLabel ? (
            <label style={styles.field}>
              Label of the account you have now
              <input aria-label="Label of the account you have now" value={firstLabel} maxLength={40} onChange={(event) => setFirstLabel(event.target.value)} style={styles.input} />
            </label>
          ) : null}
          <div style={styles.actions}>
            <button type="button" className="w-action w-action--primary" onClick={next}>
              Next
            </button>
            <button type="button" className="w-action" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : step.kind === 'folder' ? (
        <>
          <RadioGroup aria-label="Folder of the account" style={styles.choices} value={folderKind} onValueChange={setFolderKind}>
            <RadioOption value="new">New folder</RadioOption>
            <RadioOption value="existing">Use existing folder</RadioOption>
          </RadioGroup>
          {folderKind === 'new' ? (
            <>
              <p style={styles.note} data-testid="vendor-add-account-new-folder">
                New folder: {newFolder ?? '…'}
              </p>
              <Checkbox checked={copySettings} onCheckedChange={setCopySettings}>
                Copy settings from "{firstNeedsLabel ? firstLabel.trim() : (first?.label ?? '')}"
              </Checkbox>
              <p style={styles.note}>
                {vendor === 'codex' ? 'AGENTS.md, prompts and skills' : 'CLAUDE.md, settings without the status line, skills, agents, commands and plugins'}, once. Never MCP servers,
                the sign-in, transcripts, history or memory.
              </p>
            </>
          ) : null}
          {folderKind === 'existing' ? (
            <label style={styles.field}>
              Folder
              <input aria-label="Folder" value={path} placeholder="The absolute path of the folder" onChange={(event) => setPath(event.target.value)} style={styles.input} />
            </label>
          ) : null}
          <div style={styles.actions}>
            <button type="button" className="w-action w-action--primary" disabled={busy || (folderKind === 'existing' && path.trim() === '')} onClick={add}>
              Add
            </button>
            <button type="button" className="w-action" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      ) : step.kind === 'sign-in' ? (
        <>
          <p style={styles.note}>
            Sign in to {name} as "{accountLabel(step.account)}" in a Terminal: worfy opens one on the Canvas for this account's folder and types{' '}
            <code style={styles.code}>{vendor === 'codex' ? 'codex login' : 'claude'}</code>. You sign in there; worfy does not see your password.
          </p>
          {step.hint !== null ? (
            <p style={styles.note} data-testid="vendor-add-account-hint">
              {step.hint}
            </p>
          ) : null}
          <div style={styles.actions}>
            <button type="button" className="w-action w-action--primary" onClick={() => openTerminal(step.account)}>
              Open the Terminal
            </button>
            <button type="button" className="w-action" disabled={busy} onClick={() => check(step.account)}>
              Check
            </button>
            <button type="button" className="w-action" onClick={onClose}>
              Later
            </button>
          </div>
        </>
      ) : (
        <>
          <p style={styles.account} data-testid="vendor-add-account-who">
            {accountLabel(step.account)}: {whoLine(step.signIn)}
          </p>
          <div style={styles.actions}>
            <button type="button" className="w-action w-action--primary" onClick={() => confirm(step.account, step.signIn)}>
              Confirm
            </button>
            <button type="button" className="w-action" onClick={() => check(step.account)}>
              Check again
            </button>
          </div>
        </>
      )}
      {problem !== null ? (
        <p style={styles.problem} data-testid="vendor-add-account-problem">
          {problem}
        </p>
      ) : null}
    </section>
  )
}

/** One Vendor's row. */
export function VendorRow({ entry, accounts = [], onAccountsChanged = () => undefined }: { entry: VendorEntry; accounts?: readonly VendorAccount[]; onAccountsChanged?: () => void }) {
  const { vendor } = entry
  const label = vendorLabel(vendor)
  // Two accounts or more: a list of them. One: the row as before (owner's decision 5).
  const several = entry.inBuild && accounts.length > 1
  const [state, setState] = useState<RowState>({ kind: 'checking' })
  const [failure, setFailure] = useState<string | null>(null)
  // Answers that come after the row is gone, or after a newer ask, are dropped.
  const generation = useRef(0)
  const cancelled = useRef(false)

  /** Asks main who is signed in; the answer replaces the row's state. */
  const askAccount = useCallback(() => {
    const ask = ++generation.current
    void invoke('vendors.account', { vendor }).then((result) => {
      if (ask !== generation.current) return
      setState(result.ok ? { kind: 'known', connections: result.value.connections } : { kind: 'unknown', reason: readableReason(result.error) })
    })
  }, [vendor])

  const check = (): void => {
    setState({ kind: 'checking' })
    askAccount()
  }

  // The row starts as «checking»: the first ask needs no state of its own.
  useEffect(() => {
    if (entry.inBuild && !several) askAccount()
    return () => {
      generation.current += 1
    }
  }, [entry.inBuild, several, askAccount])

  const signIn = (): void => {
    const ask = ++generation.current
    cancelled.current = false
    setFailure(null)
    setState({ kind: 'signing-in' })
    void invoke('vendors.startLogin', { vendor }).then((result) => {
      if (ask !== generation.current) return
      if (!result.ok) {
        if (!cancelled.current) setFailure(readableReason(result.error))
        check()
        return
      }
      const { connections, command } = result.value
      if (command !== null) setState({ kind: 'in-terminal', command })
      else if (connections !== null) setState({ kind: 'known', connections })
      else check()
    })
  }

  const cancel = (): void => {
    cancelled.current = true
    void invoke('vendors.cancelLogin', { vendor })
  }

  const signedIn = state.kind === 'known' ? state.connections.filter((connection) => connection.signedIn) : []
  const signInButton = (
    <button type="button" className="w-action w-action--primary" onClick={signIn} data-testid="vendor-sign-in">
      Sign in to {label}
    </button>
  )

  return (
    <li style={styles.row} data-testid="vendor-row" data-vendor={vendor} data-state={!entry.inBuild ? 'absent' : several ? 'accounts' : signedIn.length > 0 ? 'signed-in' : state.kind}>
      <div style={styles.head}>
        <VendorBadge vendor={vendor} testId="vendor-row-badge" />
        {entry.required ? <span style={{ ...styles.note, fontWeight: 400 }}>· required</span> : <span style={{ ...styles.note, fontWeight: 400 }}>· optional</span>}
      </div>
      {several ? (
        <ul style={styles.list} aria-label={`${label} accounts`}>
          {accounts.map((account) => (
            <AccountItem key={account.id} account={account} onChanged={onAccountsChanged} />
          ))}
        </ul>
      ) : !entry.inBuild ? (
        <p style={styles.note} data-testid="vendor-absent">
          {label} is not part of this build of worfy.
        </p>
      ) : state.kind === 'checking' ? (
        <p style={styles.note}>
          <SpinnerWords>Checking the sign-in…</SpinnerWords>
        </p>
      ) : state.kind === 'signing-in' ? (
        <div style={styles.actions}>
          <span style={styles.note} role="status" data-testid="vendor-signing-in">
            Finish the sign-in in your browser…
          </span>
          <button type="button" className="w-action" onClick={cancel} data-testid="vendor-cancel-sign-in">
            Cancel
          </button>
        </div>
      ) : state.kind === 'in-terminal' ? (
        <>
          <p style={styles.note} data-testid="vendor-terminal-hint">
            Run <code style={styles.code}>{state.command}</code> in a terminal, your own or a Terminal Node{windowMachine() === null ? '' : ' of a Project of this Machine'}, and sign in there, then check
            again. If the terminal does not know <code style={styles.code}>{state.command}</code>, install Claude Code first: claude.com/claude-code.
          </p>
          <div style={styles.actions}>
            <button type="button" className="w-action" onClick={check} data-testid="vendor-check-again">
              Check again
            </button>
          </div>
        </>
      ) : state.kind === 'unknown' ? (
        <>
          <p style={styles.note} data-testid="vendor-unknown">
            Could not check the sign-in: {state.reason}
          </p>
          <div style={styles.actions}>
            <button type="button" className="w-action" onClick={check} data-testid="vendor-check-again">
              Check again
            </button>
          </div>
        </>
      ) : signedIn.length > 0 ? (
        signedIn.map((connection) => (
          <p key={connection.provider} style={styles.account} data-testid="vendor-account">
            Signed in: {connectionLine(connection)}
          </p>
        ))
      ) : (
        <>
          <p style={styles.note} data-testid="vendor-signed-out">
            Not signed in. {entry.required ? `worfy needs ${label} for its Sessions.` : `Sign in to start Sessions on ${label} too.`}
          </p>
          <div style={styles.actions}>{signInButton}</div>
        </>
      )}
      {failure !== null ? (
        <p style={styles.problem} data-testid="vendor-sign-in-failed">
          The sign-in did not finish: {failure}
        </p>
      ) : null}
    </li>
  )
}

/** What a test defines to open Add account while it has no button (worfy-accounts ticket 08 shows one). */
interface AddAccountHook {
  open?: (vendor: VendorId) => void
}

/** The section: a row per Vendor, with the list of its accounts when it has two or more. */
export default function VendorsSection() {
  const [entries, setEntries] = useState<VendorEntry[] | { error: string }>()
  // The Machine's Vendor accounts; none known (an older main, a failed read) leaves every row as it was.
  const [accounts, setAccounts] = useState<VendorAccount[]>([])
  const [adding, setAdding] = useState<VendorId | null>(null)
  const accountsAsk = useRef(0)

  const readAccounts = useCallback(() => {
    const asked = ++accountsAsk.current
    void invoke('vendors.accounts').then((result) => {
      if (asked === accountsAsk.current) setAccounts(result.ok ? result.value.accounts : [])
    })
  }, [])

  useEffect(() => {
    let active = true
    void invoke('vendors.list').then((result) => {
      if (active) setEntries(result.ok ? result.value.vendors : { error: readableReason(result.error) })
    })
    readAccounts()
    return () => {
      active = false
      accountsAsk.current += 1
    }
  }, [readAccounts])

  // Add account has no button until Sessions run in an account's folder (advisor's decision 10): only a test that
  // defined `__worfyAddAccount` before the app's scripts ran opens it; the app never defines it.
  useEffect(() => {
    const hook = (globalThis as { __worfyAddAccount?: AddAccountHook }).__worfyAddAccount
    if (hook === undefined) return
    hook.open = (vendor) => setAdding(vendor)
    return () => {
      delete hook.open
    }
  }, [])

  return (
    <>
      <p style={styles.lead}>The agents worfy runs Sessions on. Each keeps its sign-in in its own home folder; worfy keeps no tokens.</p>
      {adding !== null ? (
        <AddAccountFlow vendor={adding} accounts={accounts} onChanged={readAccounts} onClose={() => setAdding(null)} />
      ) : null}
      {entries === undefined ? (
        <p style={styles.note}>
          <SpinnerWords>Reading the Vendors…</SpinnerWords>
        </p>
      ) : 'error' in entries ? (
        <p style={styles.problem} data-testid="vendors-failed">
          Could not read the Vendors: {entries.error}
        </p>
      ) : (
        <ul style={styles.list} aria-label="Vendors">
          {entries.map((entry) => (
            <VendorRow key={entry.vendor} entry={entry} accounts={accounts.filter((account) => account.vendor === entry.vendor)} onAccountsChanged={readAccounts} />
          ))}
        </ul>
      )}
    </>
  )
}
