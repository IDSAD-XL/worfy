// Settings → Vendors with several Vendor accounts (src/renderer/settings/VendorsSection.tsx, worfy-accounts ticket 04)
// over the real renderer IPC client and a fake preload: the list of a Vendor's accounts — label, e-mail, organisation,
// plan, state of the sign-in — with Sign in again, Rename and Remove; and the Add account flow, which has no button
// until worfy-accounts ticket 08 and opens here through the hook an e2e test also uses. The Terminal of a sign-in is a
// stand-in (vi.mock): what main hands its pty is checked in test/contract/vendors-accounts-ipc.test.ts. With one
// account per Vendor the view is as before: test/unit/settings-vendors.test.tsx. Made-up accounts of example.com only.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { AccountSignInState, VendorConnection, VendorEntry } from '../../src/shared/ipc/vendors'
import type { VendorAccount } from '../../src/shared/vendors/account'
import { isTicked } from './own-fields'

const opened = vi.hoisted(() => [] as string[])
vi.mock('../../src/renderer/settings/sign-in-terminal', () => ({
  openAccountSignInTerminal: (accountId: string) => {
    opened.push(accountId)
    return Promise.resolve(undefined)
  },
}))

const WORK_SIGN_IN = { email: 'dana.rivers@example.com', organization: 'Example Org' }
const PERSONAL_SIGN_IN = { email: 'dana@example.com', organization: null }
const PERSONAL: VendorAccount = { id: 'claude-first', vendor: 'claude', label: 'Personal', folder: null, signIn: PERSONAL_SIGN_IN, addedAt: null }
const WORK: VendorAccount = { id: 'a1b2c3d4e5f60708', vendor: 'claude', label: 'Work', folder: '/home/someone/.claude-work', signIn: WORK_SIGN_IN, addedAt: '2026-12-08T10:00:00.000Z' }
const CODEX_FIRST: VendorAccount = { id: 'codex-first', vendor: 'codex', label: null, folder: null, signIn: null, addedAt: null }
const CLAUDE_ONLY: VendorAccount = { id: 'claude-first', vendor: 'claude', label: null, folder: null, signIn: null, addedAt: null }

const BOTH: VendorEntry[] = [
  { vendor: 'claude', inBuild: true, required: true },
  { vendor: 'codex', inBuild: true, required: false },
]
const CODEX_PLUS: VendorConnection = { provider: 'openai', signedIn: true, email: 'user@example.com', plan: 'plus' }
const CLAUDE_MAX: VendorConnection = { provider: 'anthropic', signedIn: true, email: 'dana@example.com', plan: 'Claude Max' }

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const ok = (value: unknown): Answer => ({ ok: true, value })

interface FakeMain {
  calls: { channel: string; input: unknown }[]
  accounts: VendorAccount[]
  /** What `vendors.accountSignIn` answers by account id. */
  signIn: Record<string, AccountSignInState>
  /** What `vendors.removeAccount` answers. */
  remove: (input: { accountId: string; confirmed: boolean }) => Answer
}

function preload(accounts: VendorAccount[], signIn: Record<string, AccountSignInState>): FakeMain {
  const main: FakeMain = { calls: [], accounts, signIn, remove: () => ok({ removed: true, projects: [] }) }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      main.calls.push({ channel, input })
      const answer = ((): Answer => {
        switch (channel) {
          case 'vendors.list':
            return ok({ vendors: BOTH })
          case 'vendors.account':
            return ok({ connections: [(input as { vendor: string }).vendor === 'codex' ? CODEX_PLUS : CLAUDE_MAX] })
          case 'vendors.accounts':
            return ok({ accounts: main.accounts })
          case 'vendors.accountSignIn': {
            const state = main.signIn[(input as { accountId: string }).accountId]
            return state === undefined ? { ok: false, error: 'Claude Code did not answer' } : ok(state)
          }
          case 'vendors.renameAccount': {
            const { accountId, label } = input as { accountId: string; label: string }
            main.accounts = main.accounts.map((account) => (account.id === accountId ? { ...account, label } : account))
            return ok({ account: main.accounts.find((account) => account.id === accountId) })
          }
          case 'vendors.removeAccount': {
            const request = input as { accountId: string; confirmed: boolean }
            const answer = main.remove(request)
            if (answer.ok && (answer.value as { removed: boolean }).removed) main.accounts = main.accounts.filter((account) => account.id !== request.accountId)
            return answer
          }
          case 'vendors.newAccountFolder':
            return ok({ folder: '/home/someone/.claude-work' })
          case 'vendors.addAccount': {
            const added: VendorAccount = { ...WORK, signIn: null }
            main.accounts = [{ ...CLAUDE_ONLY, label: 'Default' }, added, CODEX_FIRST]
            return ok({ account: added, copied: ['CLAUDE.md'] })
          }
          case 'vendors.confirmSignIn': {
            const { accountId, signIn: confirmed } = input as { accountId: string; signIn: VendorAccount['signIn'] }
            main.accounts = main.accounts.map((account) => (account.id === accountId ? { ...account, signIn: confirmed } : account))
            return ok({ account: main.accounts.find((account) => account.id === accountId) })
          }
          default:
            return { ok: false, error: `no ${channel} here` }
        }
      })()
      return Promise.resolve(answer as never)
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return main
}

const SIGNED_IN_WORK: AccountSignInState = { signedIn: true, signIn: WORK_SIGN_IN, plan: 'Claude Team' }
const SIGNED_IN_PERSONAL: AccountSignInState = { signedIn: true, signIn: PERSONAL_SIGN_IN, plan: 'Claude Max' }

async function renderSection() {
  const module = await import('../../src/renderer/settings/VendorsSection')
  render(<module.default />)
  await screen.findAllByTestId('vendor-row')
  return module
}

/** The row of account `id`, once it is there. */
const accountRow = (id: string): Promise<HTMLElement> =>
  waitFor(() => {
    const found = screen.queryAllByTestId('vendor-account-row').find((each) => each.dataset.accountId === id)
    if (found === undefined) throw new Error(`no row of account ${id}`)
    return found
  })

const callsOf = (main: FakeMain, channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)

beforeEach(() => {
  vi.resetModules()
  opened.splice(0)
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  delete (globalThis as { __worfyAddAccount?: unknown }).__worfyAddAccount
})

describe('a Vendor with two accounts', () => {
  it('lists each account: label, e-mail · organisation, plan and the state of its sign-in; the one-account Vendor stays as it was', async () => {
    preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: { signedIn: false, signIn: null, plan: null } })
    await renderSection()
    const personal = await accountRow('claude-first')
    const work = await accountRow(WORK.id)
    expect(within(personal).getByTestId('vendor-account-label').textContent).toBe('Personal')
    expect(within(personal).getByTestId('vendor-account-who').textContent).toBe('dana@example.com')
    await waitFor(() => expect(within(personal).getByTestId('vendor-account-state').textContent).toBe('Signed in · Claude Max'))
    expect(within(work).getByTestId('vendor-account-who').textContent).toBe('dana.rivers@example.com · Example Org')
    await waitFor(() => expect(within(work).getByTestId('vendor-account-state').textContent).toBe('Not signed in'))
    expect(work.dataset.state).toBe('signed-out')
    // The first account always exists: it can be renamed, never removed.
    expect(within(personal).queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(within(work).getByRole('button', { name: 'Remove' })).toBeTruthy()
    // Codex has one account: its row is the one of before, with no list.
    const codex = screen.getAllByTestId('vendor-row').find((each) => each.dataset.vendor === 'codex')
    expect(codex === undefined ? null : within(codex).queryAllByTestId('vendor-account-row')).toEqual([])
    await waitFor(() => expect(codex === undefined ? '' : within(codex).getByTestId('vendor-account').textContent).toBe('Signed in: user@example.com · plus'))
  })

  it('a folder signed in as someone else than the account is said so', async () => {
    preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: { signedIn: true, signIn: { email: 'other@example.com', organization: 'Example Labs' }, plan: 'Claude Pro' } })
    await renderSection()
    const work = await accountRow(WORK.id)
    await waitFor(() => expect(within(work).getByTestId('vendor-account-state').textContent).toBe('Signed in as another account: other@example.com · Example Labs'))
    expect(work.dataset.state).toBe('other-account')
  })

  it('the same e-mail in another organisation is another account; case and spaces around the e-mail are not', async () => {
    const main = preload([PERSONAL, WORK, CODEX_FIRST], {
      'claude-first': SIGNED_IN_PERSONAL,
      [WORK.id]: { signedIn: true, signIn: { email: 'dana.rivers@example.com', organization: 'Example Labs' }, plan: 'Claude Pro' },
    })
    await renderSection()
    const work = await accountRow(WORK.id)
    await waitFor(() => expect(within(work).getByTestId('vendor-account-state').textContent).toBe('Signed in as another account: dana.rivers@example.com · Example Labs'))
    expect(work.dataset.state).toBe('other-account')
    cleanup()

    // Control: the confirmed organisation with the e-mail in another case and with spaces is the same sign-in.
    main.signIn[WORK.id] = { signedIn: true, signIn: { email: ' Dana.Rivers@example.com ', organization: 'Example Org' }, plan: 'Claude Pro' }
    await renderSection()
    const same = await accountRow(WORK.id)
    await waitFor(() => expect(within(same).getByTestId('vendor-account-state').textContent).toBe('Signed in · Claude Pro'))
    expect(same.dataset.state).toBe('signed-in')
  })

  it('another e-mail in the same organisation is another account', async () => {
    preload([PERSONAL, WORK, CODEX_FIRST], {
      'claude-first': SIGNED_IN_PERSONAL,
      [WORK.id]: { signedIn: true, signIn: { email: 'other@example.com', organization: 'Example Org' }, plan: 'Claude Team' },
    })
    await renderSection()
    const work = await accountRow(WORK.id)
    await waitFor(() => expect(within(work).getByTestId('vendor-account-state').textContent).toBe('Signed in as another account: other@example.com · Example Org'))
    expect(work.dataset.state).toBe('other-account')
  })

  it('has no Add account button', async () => {
    preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: SIGNED_IN_WORK })
    await renderSection()
    await accountRow(WORK.id)
    expect(screen.queryByRole('button', { name: /add account/iu })).toBeNull()
    expect(document.body.textContent ?? '').not.toMatch(/add account/iu)
  })

  it('Rename: a new label, sent to main, and the list read again', async () => {
    const main = preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: SIGNED_IN_WORK })
    await renderSection()
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Rename' }))
    const input = within(await accountRow(WORK.id)).getByRole('textbox', { name: 'Label' })
    expect((input as HTMLInputElement).value).toBe('Work')
    fireEvent.change(input, { target: { value: 'Clients' } })
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(within(await accountRow(WORK.id)).getByTestId('vendor-account-label').textContent).toBe('Clients'))
    expect(callsOf(main, 'vendors.renameAccount')).toEqual([{ accountId: WORK.id, label: 'Clients' }])
  })

  it('a label typed and not saved is not lost: leaving the section asks, for each row by itself (worfy-polish ticket 574)', async () => {
    preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: SIGNED_IN_WORK })
    const { closeSettings, openSettings, useSettingsUnsaved } = await import('../../src/renderer/settings/settings-window')
    const { SettingsDialogView } = await import('../../src/renderer/settings/SettingsDialog')
    const section = await import('../../src/renderer/settings/VendorsSection')
    const { collectSections } = await import('../../src/renderer/settings/sections')
    render(<SettingsDialogView sections={collectSections({ './VendorsSection.tsx': section })} />)
    act(() => openSettings('VendorsSection'))
    const edit = async (id: string, label: string) => {
      const row = await accountRow(id)
      fireEvent.click(within(row).getByRole('button', { name: 'Rename' }))
      fireEvent.change(within(row).getByLabelText('Label'), { target: { value: label } })
      return row
    }
    // The label as it was is no edit.
    const work = await edit(WORK.id, 'Work')
    expect(useSettingsUnsaved.getState().edits).toBeNull()
    fireEvent.change(within(work).getByLabelText('Label'), { target: { value: 'Office' } })
    const personal = await edit('claude-first', 'Home')
    act(() => closeSettings())
    expect(screen.getByRole('alertdialog').textContent).toContain('Close without saving your edits?')
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(within(work).getByLabelText<HTMLInputElement>('Label').value).toBe('Office')
    // One row given up, the other still holds its text.
    fireEvent.click(within(personal).getByRole('button', { name: 'Cancel' }))
    act(() => closeSettings())
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    fireEvent.click(within(work).getByRole('button', { name: 'Cancel' }))
    act(() => closeSettings())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Remove asks first, says the folder stays, and removes', async () => {
    const main = preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: SIGNED_IN_WORK })
    await renderSection()
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Remove' }))
    expect(within(await accountRow(WORK.id)).getByTestId('vendor-account-remove-question').textContent).toBe(
      'Remove "Work" from worfy? Its folder stays as it is: /home/someone/.claude-work',
    )
    expect(callsOf(main, 'vendors.removeAccount')).toEqual([])
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Remove "Work"' }))
    await waitFor(() => expect(screen.queryAllByTestId('vendor-account-row')).toHaveLength(0))
    expect(callsOf(main, 'vendors.removeAccount')).toEqual([{ accountId: WORK.id, confirmed: false }])
  })

  it('Remove of an account Projects use names them and removes only on «Remove anyway»', async () => {
    const main = preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: SIGNED_IN_WORK })
    main.remove = ({ confirmed }) => ok({ removed: confirmed, projects: ['Client portal', 'Billing'] })
    await renderSection()
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Remove "Work"' }))
    await waitFor(async () =>
      expect(within(await accountRow(WORK.id)).getByTestId('vendor-account-remove-question').textContent).toBe('Client portal and Billing use "Work". Remove it anyway?'),
    )
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Remove anyway' }))
    await waitFor(() => expect(screen.queryAllByTestId('vendor-account-row')).toHaveLength(0))
    expect(callsOf(main, 'vendors.removeAccount')).toEqual([
      { accountId: WORK.id, confirmed: false },
      { accountId: WORK.id, confirmed: true },
    ])
  })

  it('Sign in again opens the Terminal of the account, then Check again reads its sign-in', async () => {
    const main = preload([PERSONAL, WORK, CODEX_FIRST], { 'claude-first': SIGNED_IN_PERSONAL, [WORK.id]: { signedIn: false, signIn: null, plan: null } })
    await renderSection()
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Sign in again' }))
    await waitFor(() => expect(opened).toEqual([WORK.id]))
    expect(within(await accountRow(WORK.id)).getByTestId('vendor-account-hint').textContent).toBe('Sign in in the Terminal on the Canvas, then check again.')
    main.signIn[WORK.id] = SIGNED_IN_WORK
    fireEvent.click(within(await accountRow(WORK.id)).getByRole('button', { name: 'Check again' }))
    await waitFor(async () => expect(within(await accountRow(WORK.id)).getByTestId('vendor-account-state').textContent).toBe('Signed in · Claude Team'))
  })
})

describe('Add account, opened through its hook', () => {
  /** Renders the section with the hook on, as an e2e init script sets it, and opens the flow for Claude Code. */
  async function openFlow(main: FakeMain) {
    ;(globalThis as { __worfyAddAccount?: object }).__worfyAddAccount = {}
    await renderSection()
    const hook = (globalThis as { __worfyAddAccount?: { open?: (vendor: string) => void } }).__worfyAddAccount
    await waitFor(() => expect(typeof hook?.open).toBe('function'))
    hook?.open?.('claude')
    const flow = await screen.findByTestId('vendor-add-account')
    return { flow, main }
  }

  it('label, the first account\'s label, New folder with Copy settings on, the Terminal, then «Work: e-mail · organisation» to confirm', async () => {
    const main = preload([CLAUDE_ONLY, CODEX_FIRST], { [WORK.id]: SIGNED_IN_WORK })
    const { flow } = await openFlow(main)
    fireEvent.change(within(flow).getByRole('textbox', { name: 'Label' }), { target: { value: 'Work' } })
    const firstLabel = within(flow).getByRole('textbox', { name: 'Label of the account you have now' })
    expect((firstLabel as HTMLInputElement).value).toBe('Default')
    fireEvent.click(within(flow).getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(within(flow).getByTestId('vendor-add-account-new-folder').textContent).toBe('New folder: /home/someone/.claude-work'))
    expect(isTicked(within(flow).getByRole('radio', { name: 'New folder' }))).toBe(true)
    const copy = within(flow).getByRole('checkbox', { name: 'Copy settings from "Default"' })
    expect(isTicked(copy)).toBe(true)
    fireEvent.click(within(flow).getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(callsOf(main, 'vendors.addAccount')).toEqual([{ vendor: 'claude', label: 'Work', firstLabel: 'Default', folder: { kind: 'new' }, copySettings: true }]))
    fireEvent.click(await within(flow).findByRole('button', { name: 'Open the Terminal' }))
    await waitFor(() => expect(opened).toEqual([WORK.id]))
    fireEvent.click(await within(flow).findByRole('button', { name: 'Check' }))
    expect((await within(flow).findByTestId('vendor-add-account-who')).textContent).toBe('Work: dana.rivers@example.com · Example Org')
    fireEvent.click(within(flow).getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(screen.queryByTestId('vendor-add-account')).toBeNull())
    expect(callsOf(main, 'vendors.confirmSignIn')).toEqual([{ accountId: WORK.id, signIn: WORK_SIGN_IN }])
    // The list is read again: Claude Code now has two accounts.
    await accountRow(WORK.id)
  })

  it('Use existing folder: the path as typed, and no Copy settings', async () => {
    const main = preload([CLAUDE_ONLY, CODEX_FIRST], { [WORK.id]: SIGNED_IN_WORK })
    const { flow } = await openFlow(main)
    fireEvent.change(within(flow).getByRole('textbox', { name: 'Label' }), { target: { value: 'Work' } })
    fireEvent.click(within(flow).getByRole('button', { name: 'Next' }))
    fireEvent.click(await within(flow).findByRole('radio', { name: 'Use existing folder' }))
    expect(within(flow).queryByRole('checkbox')).toBeNull()
    fireEvent.change(within(flow).getByRole('textbox', { name: 'Folder' }), { target: { value: '/home/someone/claude-work' } })
    fireEvent.click(within(flow).getByRole('button', { name: 'Add' }))
    await waitFor(() =>
      expect(callsOf(main, 'vendors.addAccount')).toEqual([{ vendor: 'claude', label: 'Work', firstLabel: 'Default', folder: { kind: 'existing', path: '/home/someone/claude-work' }, copySettings: false }]),
    )
  })

  it('what is typed and not added yet is not lost: leaving the section asks, until the account is added (worfy-polish ticket 595)', async () => {
    const main = preload([CLAUDE_ONLY, CODEX_FIRST], { [WORK.id]: SIGNED_IN_WORK })
    const { closeSettings, openSettings, useSettingsUnsaved, useSettingsWindow } = await import('../../src/renderer/settings/settings-window')
    const { SettingsDialogView } = await import('../../src/renderer/settings/SettingsDialog')
    const section = await import('../../src/renderer/settings/VendorsSection')
    const { collectSections } = await import('../../src/renderer/settings/sections')
    const hook: { open?: (vendor: string) => void } = {}
    ;(globalThis as { __worfyAddAccount?: object }).__worfyAddAccount = hook
    render(<SettingsDialogView sections={collectSections({ './VendorsSection.tsx': section })} />)
    act(() => openSettings('VendorsSection'))
    await screen.findAllByTestId('vendor-row')
    act(() => hook.open?.('claude'))
    const flow = await screen.findByTestId('vendor-add-account')
    const unsaved = () => useSettingsUnsaved.getState().edits !== null
    const type = (name: string, value: string) => fireEvent.change(within(flow).getByRole('textbox', { name }), { target: { value } })
    const asks = () => {
      act(() => closeSettings())
      expect(screen.getByRole('alertdialog').textContent).toContain('Close without saving your edits?')
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
      return useSettingsWindow.getState().open
    }
    // Opened and left as it was: nothing to lose.
    expect(unsaved()).toBe(false)
    type('Label of the account you have now', 'Personal')
    expect(unsaved()).toBe(true)
    type('Label of the account you have now', 'Default')
    expect(unsaved()).toBe(false)
    type('Label', 'Work')
    expect(asks()).toBe(true)
    expect(within(flow).getByRole<HTMLInputElement>('textbox', { name: 'Label' }).value).toBe('Work')
    fireEvent.click(within(flow).getByRole('button', { name: 'Next' }))
    fireEvent.click(await within(flow).findByRole('radio', { name: 'Use existing folder' }))
    type('Folder', '/home/someone/claude-work')
    expect(asks()).toBe(true)
    expect(within(flow).getByRole<HTMLInputElement>('textbox', { name: 'Folder' }).value).toBe('/home/someone/claude-work')
    // Added: the account is in worfy, and its sign-in can wait.
    fireEvent.click(within(flow).getByRole('button', { name: 'Add' }))
    await within(flow).findByRole('button', { name: 'Open the Terminal' })
    expect(callsOf(main, 'vendors.addAccount')).toHaveLength(1)
    await waitFor(() => expect(unsaved()).toBe(false))
    act(() => closeSettings())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('a refused account is a line in the flow, and it stays open', async () => {
    const main = preload([CLAUDE_ONLY, CODEX_FIRST], {})
    const { flow } = await openFlow(main)
    fireEvent.change(within(flow).getByRole('textbox', { name: 'Label' }), { target: { value: 'Default' } })
    fireEvent.click(within(flow).getByRole('button', { name: 'Next' }))
    expect(within(flow).getByTestId('vendor-add-account-problem').textContent).toBe('The two accounts need different labels.')
    expect(callsOf(main, 'vendors.addAccount')).toEqual([])
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
