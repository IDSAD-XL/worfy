// The "Add project" dialog (worfy-harness ticket 24, src/renderer/projects/ConnectProject.tsx): the
// mode cards keep one border in both states, a field the Harness refused carries the blocked colour,
// and a check that could not run keeps "Connect" unavailable until a check runs again. The GitHub
// account step (worfy-harness ticket 25): the account chosen by default and the one the person
// picks go into the checked draft with their finish, and "Connect" waits for the accounts.
// Attribution: the form shows the value of the draft main gave it — for a Silent draft main sets
// off whatever the Session proposed (test/contract/projects-connect.test.ts), a Full draft carries
// the Session's value — the value the person picks is written as picked, and the mode cannot change
// under a draft. After a load of the window it goes on from what it told of itself (worfy-polish ticket 467).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keptAddProject, type ConnectProgress } from '../../src/renderer/projects/connect-progress'
import type { ConnectFolder, GithubAccountsStep, ProfileDraft } from '../../src/shared/ipc/projects'
import { ms } from '../time-scale'
import { expectKitWindow, expectTabStaysIn, flush } from './kit-window'
import { isTicked } from './own-fields'

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  invokeOn: vi.fn(),
  subscribe: vi.fn(() => () => undefined),
  hasPreloadBridge: () => (globalThis as { worfy?: unknown }).worfy !== undefined,
}))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...ipc, followed: (await importOriginal<typeof import('../../src/renderer/ipc')>()).followed }))

const { CHECK_DELAY_MS, ConnectProject } = await import('../../src/renderer/projects/ConnectProject')
const { GithubAccount } = await import('../../src/renderer/projects/GithubAccount')

const folder: ConnectFolder = { kind: 'git', root: '/repos/shop', repos: [{ name: 'shop', path: '/repos/shop' }], notice: null }
const draft: ProfileDraft = {
  profile: { name: 'shop', mode: 'silent', commands: { test: 'npm test' }, language: { reports: 'en', team: 'en', docs: 'en' }, attribution: 'off', workflow: { finish: 'local-green', folder: null } },
  rules: '# shop\n',
  gate: [{ key: 'shop', match: '/repos/shop', profile: 'shop', root: { fast: ['test'], full: ['test'] } }],
}
/** The draft of the same folder in Full mode, with the value the Session proposed. */
const fullDraft: ProfileDraft = { ...draft, profile: { ...draft.profile, mode: 'full', attribution: 'on' } }

/** Where the dialog last said it stands. */
let progress: ConnectProgress | undefined
const connected = vi.fn()
const open = (saved?: ConnectProgress, vendorAccounts?: { claude: string }) =>
  render(
    <ConnectProject
      folder={folder}
      harnessHome="/h"
      machineName="beta"
      vendorAccounts={vendorAccounts}
      saved={saved}
      onProgress={(next) => (progress = next)}
      onClose={() => undefined}
      onConnected={connected}
      onPickAnother={() => undefined}
      onFirstRun={() => undefined}
    />,
  )

beforeEach(() => {
  ipc.invoke.mockReset()
  connected.mockReset()
  progress = undefined
})

afterEach(cleanup)

describe('the mode cards', () => {
  it('are two card radios of the group «Mode», Silent chosen; a click on the text of the other chooses it', () => {
    open()
    const modes = within(screen.getByRole('radiogroup', { name: 'Mode' })).getAllByRole('radio')
    expect(modes.map((mode) => [mode.closest('[data-testid]')?.getAttribute('data-testid'), mode.classList.contains('w-choice--card')])).toEqual([
      ['connect-mode-silent', true],
      ['connect-mode-full', true],
    ])
    expect(modes.map(isTicked)).toEqual([true, false])
    fireEvent.click(screen.getByText('Full mode'))
    expect(modes.map(isTicked)).toEqual([false, true])
  })
})

// worfy-windows ticket 61: a folder inside %TEMP% of Windows gets a warning on the Folder step, not an error.
describe('the Folder step', () => {
  const inTemp: ConnectFolder = { ...folder, root: 'C:/Users/someone/AppData/Local/Temp/shop', insideTemp: true }

  it('a folder inside %TEMP% shows the warning with its reason and advice, and the draft can still be written', async () => {
    ipc.invoke.mockImplementation(() => new Promise(() => undefined))
    render(<ConnectProject folder={inTemp} harnessHome="/h" onClose={() => undefined} onConnected={() => undefined} onPickAnother={() => undefined} onFirstRun={() => undefined} />)
    const warning = screen.getByTestId('connect-temp-warning')
    expect(warning.closest('section')?.getAttribute('aria-label')).toBe('Folder')
    expect(warning.textContent).toContain('in %TEMP%')
    expect(warning.textContent).toContain('Storage Sense may delete files from it')
    expect(warning.textContent).toContain('Move the checkout to a folder outside %TEMP%')
    expect(warning.querySelector('[data-status]')?.getAttribute('data-status')).toBe('working')
    expect(screen.queryByTestId('connect-message')).toBeNull()
    const write = screen.getByRole('button', { name: 'Write draft' }) as HTMLButtonElement
    expect(write.disabled).toBe(false)
    fireEvent.click(write)
    await waitFor(() => expect(ipc.invoke.mock.calls.some(([channel, input]) => channel === 'projects.connect.draft' && (input as { root: string }).root === inTemp.root)).toBe(true))
  })

  // worfy-polish ticket 525
  it('a repository git could not read stands apart from the connected ones, with git`s words', () => {
    const atalaya: ConnectFolder = {
      kind: 'multi-repo',
      root: '/repos/atalaya',
      repos: ['a', 'b'].map((name) => ({ name, path: `/repos/atalaya/${name}` })),
      notice: null,
      refused: [{ name: 'theirs', why: 'detected dubious ownership' }],
    }
    render(<ConnectProject folder={atalaya} harnessHome="/h" onClose={() => undefined} onConnected={() => undefined} onPickAnother={() => undefined} onFirstRun={() => undefined} />)
    const names = (label: string) => within(screen.getByRole('list', { name: label })).getAllByRole('listitem').map((item) => item.textContent)
    expect(names('Repositories')).toEqual(['a', 'b'])
    expect(names('Repositories git could not read')).toEqual(['theirs: detected dubious ownership'])
    expect((screen.getByRole('button', { name: 'Write draft' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('a folder outside %TEMP% (no mark) shows no warning', () => {
    open()
    expect(screen.getByTestId('connect-folder').textContent).toBe('/repos/shop')
    expect(screen.queryByTestId('connect-temp-warning')).toBeNull()
  })
})

// worfy-ui-kit ticket 16: the chips of the steps are the Chip of their state.
describe('the chips of the steps', () => {
  const chipOf = (section: string): HTMLElement => screen.getByRole('region', { name: section }).querySelector<HTMLElement>('.w-chip')!

  it('the repository kind is the neutral Chip with a border and no icon', () => {
    open()
    const chip = chipOf('Folder')
    expect(chip.textContent).toBe('Git repository')
    expect(['w-chip--open', 'w-chip--bordered'].every((name) => chip.classList.contains(name))).toBe(true)
    expect(chip.children).toHaveLength(0)
  })

  it('a draft that runs is the working Chip with its icon; one that failed is the blocked Chip in its ring, with its icon', async () => {
    let fail: (value: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string) => (channel === 'projects.connect.draft' ? new Promise((resolve) => (fail = resolve)) : new Promise(() => undefined)))
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }))
    await waitFor(() => expect(chipOf('Draft').textContent).toBe('Running…'))
    expect(chipOf('Draft').classList.contains('w-chip--working')).toBe(true)
    expect(chipOf('Draft').querySelector('svg')).not.toBeNull()
    await act(async () => fail({ ok: false, error: 'the Session stopped' }))
    await waitFor(() => expect(chipOf('Draft').textContent).toBe('Failed'))
    expect(['w-chip--blocked', 'w-chip--bordered'].every((name) => chipOf('Draft').classList.contains(name))).toBe(true)
    expect(chipOf('Draft').querySelector('svg')).not.toBeNull()
  })
})

const NO_ORIGIN: GithubAccountsStep ={ status: 'no-origin', reason: 'No GitHub origin: shop has no origin remote.' }

/**
 * The form's tests run on fake timers: the check's debounce (CHECK_DELAY_MS) is the only timer on the way,
 * and the whole path — the form and the mocked ipc — runs in this process. Testing Library's waitFor and
 * findBy* do not move vitest's fake clock, so these tests wait with vi.waitFor.
 */
function onFakeClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], now: new Date('2026-11-16T09:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

/**
 * Moves the fake clock by `by` ms inside act, then lets every promise the timers started settle (the mocked
 * ipc answers in promises; setImmediate is not faked). What follows checks the DOM at once: vi.waitFor
 * would move the fake clock by itself and hide a debounce that is longer than CHECK_DELAY_MS.
 */
const advance = (by: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(by)
    await new Promise<void>((done) => setImmediate(done))
  })

/** The dialog in its form: the draft, the account step's answer, and the check that answer started. */
async function toForm(issues: { path: string; kind: string; message: string }[], accounts: GithubAccountsStep | Promise<GithubAccountsStep> = NO_ORIGIN, mode: 'silent' | 'full' = 'silent') {
  ipc.invoke.mockImplementation((channel: string, input?: { mode?: string }) =>
    channel === 'projects.connect.draft'
      ? Promise.resolve({ ok: true, value: { status: 'draft', draft: input?.mode === 'full' ? fullDraft : draft, issues } })
      : channel === 'projects.connect.accounts'
        ? Promise.resolve(accounts).then((value) => ({ ok: true, value }))
        : Promise.resolve({ ok: true, value: { issues } }),
  )
  open()
  if (mode === 'full') fireEvent.click(within(screen.getByTestId('connect-mode-full')).getByRole('radio'))
  fireEvent.click(screen.getByRole('button', { name: 'Write draft' }))
  await vi.waitFor(() => screen.getByLabelText('Name'), { timeout: ms(10_000) })
}

/** Waits until the form is there (after a load of the window it is not at once) and the accounts have come, moves the clock past the debounce, and waits for the check of the last edit to come back. */
const checked = async () => {
  await vi.waitFor(
    () => {
      screen.getByRole('button', { name: /Connect/ })
      expect(screen.queryByTestId('connect-github-loading')).toBeNull()
    },
    { timeout: ms(10_000) },
  )
  await advance(CHECK_DELAY_MS)
  expect(screen.getByRole('button', { name: /Connect/ }).closest('[role=dialog]')?.textContent).not.toContain('Checking the draft')
}

/** The drafts the form sent to the check, in order. */
const checkedDrafts = (): ProfileDraft[] => ipc.invoke.mock.calls.filter(([channel]) => channel === 'projects.connect.check').map(([, input]) => (input as { draft: ProfileDraft }).draft)

describe('the form', () => {
  onFakeClock()

  it('an edit is checked once CHECK_DELAY_MS have passed with no other edit: edits closer together give one check, of the last one', async () => {
    await toForm([])
    await checked()
    const before = checkedDrafts().length
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop2' } })
    await advance(CHECK_DELAY_MS - 1)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop3' } })
    await advance(CHECK_DELAY_MS - 1)
    expect(checkedDrafts()).toHaveLength(before)
    await advance(1)
    expect(checkedDrafts()).toHaveLength(before + 1)
    expect(checkedDrafts().at(-1)?.profile.name).toBe('shop3')
  })

  it('a field the Harness refused has the blocked colour on its border; a valid one does not', async () => {
    await toForm([{ path: 'profile.name', kind: 'conflict', message: 'the name is taken' }])
    const name = screen.getByLabelText('Name')
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(name.style.borderColor).toBe('var(--blocked-text)')
    expect(name.className).toContain('w-connect-input')
    const test = screen.getByLabelText('test')
    expect(test.getAttribute('aria-invalid')).toBeNull()
    expect(test.style.borderColor).toBe('var(--border-strong)')
  })

  it('a check that could not run keeps Connect unavailable and says so; the next check that runs clears it', async () => {
    await toForm([])
    await checked()
    const connect = screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement
    expect(connect.disabled).toBe(false)

    ipc.invoke.mockImplementation(() => Promise.resolve({ ok: false, error: 'main is gone' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop2' } })
    await advance(CHECK_DELAY_MS)
    expect(screen.getByTestId('connect-message').textContent).toContain('The draft could not be checked')
    expect(connect.disabled).toBe(true)
    // Clicking it anyway writes nothing.
    await act(async () => {
      fireEvent.click(connect)
      await Promise.resolve()
    })
    expect(ipc.invoke.mock.calls.some(([channel]) => channel === 'projects.connect.write')).toBe(false)

    ipc.invoke.mockImplementation(() => Promise.resolve({ ok: true, value: { issues: [] } }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop3' } })
    await advance(CHECK_DELAY_MS)
    expect(connect.disabled).toBe(false)
    expect(screen.queryByTestId('connect-message')).toBeNull()
  })

  it('a failed write is not shown any more once the draft is edited: the footer then says what the new check says', async () => {
    await toForm([])
    await checked()
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'projects.connect.write' ? { ok: false, error: 'the write broke' } : { ok: false, error: 'main is gone' }))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toContain('the write broke'))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop2' } })
    await advance(CHECK_DELAY_MS)
    expect(screen.getByTestId('connect-message').textContent).toContain('The draft could not be checked')
    expect(screen.getByTestId('connect-message').textContent).not.toContain('the write broke')
  })
})

describe('attribution in the form', () => {
  onFakeClock()
  const attribution = (): HTMLElement => screen.getByLabelText('Attribution')
  /** Chooses `value` in the Attribution field: a click on the field, then on the option. */
  const pickAttribution = (value: string): void => {
    fireEvent.click(attribution())
    const option = screen.getAllByRole('option').find((element) => element.getAttribute('data-value') === value)
    if (option === undefined) throw new Error(`no option ${value}`)
    fireEvent.click(option)
  }
  const draftCalls = (): { mode: string }[] => ipc.invoke.mock.calls.filter(([channel]) => channel === 'projects.connect.draft').map(([, input]) => input as { mode: string })
  const written = (): ProfileDraft | undefined => (ipc.invoke.mock.calls.find(([channel]) => channel === 'projects.connect.write')?.[1] as { draft: ProfileDraft } | undefined)?.draft

  it('a Silent draft shows off and Connect writes off', async () => {
    await toForm([])
    await checked()
    expect(draftCalls()).toMatchObject([{ mode: 'silent' }])
    expect(screen.getByTestId('connect-form-mode').textContent).toBe('silent')
    expect(attribution().getAttribute('data-value')).toBe('off')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(written()?.profile).toMatchObject({ mode: 'silent', attribution: 'off' })
  })

  it('a Full draft shows on and Connect writes on', async () => {
    await toForm([], NO_ORIGIN, 'full')
    await checked()
    expect(draftCalls()).toMatchObject([{ mode: 'full' }])
    expect(screen.getByTestId('connect-form-mode').textContent).toBe('full')
    expect(attribution().getAttribute('data-value')).toBe('on')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(written()?.profile).toMatchObject({ mode: 'full', attribution: 'on' })
  })

  it('the value the person picks is checked and written as picked, against the default of the mode', async () => {
    await toForm([])
    await checked()
    pickAttribution('on')
    await checked()
    expect(attribution().getAttribute('data-value')).toBe('on')
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ mode: 'silent', attribution: 'on' })
    // Another edit of the form leaves the picked value alone.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop2' } })
    await checked()
    expect(attribution().getAttribute('data-value')).toBe('on')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(written()?.profile).toMatchObject({ name: 'shop2', mode: 'silent', attribution: 'on' })
  })

  it('the mode cannot change under a draft: no control of the form sets it, and every check and the write carry the mode of the draft', async () => {
    await toForm([])
    await checked()
    // No mode cards, no way back to them, and nothing a person could operate under the name "Mode".
    expect(screen.queryByRole('radiogroup', { name: 'Mode' })).toBeNull()
    expect(screen.queryByRole('radio', { name: /Silent mode|Full mode/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
    expect(screen.queryByLabelText('Mode')).toBeNull()
    const shown = screen.getByTestId('connect-form-mode')
    expect(shown.textContent).toBe('silent')
    expect(shown.getAttribute('tabindex')).toBeNull()
    expect(shown.getAttribute('role')).toBeNull()
    expect(shown.querySelector('input, select, button, [role], [tabindex], [contenteditable]')).toBeNull()

    // Operating the shown mode does nothing: no check is asked for, and the text stays.
    const before = checkedDrafts().length
    fireEvent.click(shown)
    fireEvent.keyDown(shown, { key: 'Enter' })
    fireEvent.keyDown(shown, { key: ' ' })
    await checked()
    expect(checkedDrafts()).toHaveLength(before)
    expect(screen.getByTestId('connect-form-mode').textContent).toBe('silent')

    // Edits of the other fields after that: each check, and then the write, still carry the draft's mode.
    pickAttribution('on')
    await checked()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'shop2' } })
    await checked()
    expect(checkedDrafts().length).toBeGreaterThanOrEqual(2)
    expect(checkedDrafts().map((sent) => sent.profile.mode)).toEqual(checkedDrafts().map(() => 'silent'))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(written()?.profile).toMatchObject({ mode: 'silent' })
    // One draft was asked for: nothing in the form asked for another one, in another mode.
    expect(draftCalls()).toMatchObject([{ mode: 'silent' }])
    expect(draftCalls()).toHaveLength(1)
  })

  it('a draft that failed, Back, the other mode: the form shows the value of the new draft', async () => {
    let attempt = 0
    ipc.invoke.mockImplementation((channel: string, input?: { mode?: string }) => {
      if (channel === 'projects.connect.draft') {
        attempt += 1
        if (attempt === 1) return Promise.resolve({ ok: true, value: { status: 'failed', reason: 'The draft Session failed: no answer', issues: [] } })
        return Promise.resolve({ ok: true, value: { status: 'draft', draft: input?.mode === 'full' ? fullDraft : draft, issues: [] } })
      }
      return Promise.resolve({ ok: true, value: channel === 'projects.connect.accounts' ? NO_ORIGIN : { issues: [] } })
    })
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }))
    fireEvent.click(await vi.waitFor(() => screen.getByRole('button', { name: 'Back' })))
    // The mode step again: the controls the form of a draft does not have.
    expect(screen.getByRole('radiogroup', { name: 'Mode' })).toBeTruthy()
    expect(screen.getAllByRole('radio', { name: /Silent mode|Full mode/ })).toHaveLength(2)
    fireEvent.click(within(screen.getByTestId('connect-mode-full')).getByRole('radio'))
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }))
    await vi.waitFor(() => screen.getByLabelText('Name'))
    expect(draftCalls()).toMatchObject([{ mode: 'silent' }, { mode: 'full' }])
    expect(screen.getByTestId('connect-form-mode').textContent).toBe('full')
    expect(attribution().getAttribute('data-value')).toBe('on')
  })
})

describe('the GitHub account step', () => {
  onFakeClock()
  const ACCOUNTS: GithubAccountsStep = {
    status: 'accounts',
    repos: [{ name: 'shop', host: 'github.com', slug: 'acme/shop' }],
    skipped: [],
    accounts: [
      { login: 'alice', host: 'github.com', active: true, state: 'success', push: true, finish: 'pr-green-ci', reason: null },
      { login: 'bob', host: 'github.com', active: false, state: 'success', push: false, finish: 'local-green', reason: 'bob has no write access to acme/shop: Tickets will close with the local finish.' },
    ],
    selected: 'alice',
  }

  it('the default account goes into the checked draft with its finish; picking another puts that one and its finish', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    const rows = screen.getAllByTestId('connect-github-account')
    expect(rows.map((row) => row.dataset.login)).toEqual(['alice', 'bob'])
    expect(isTicked(within(rows[0]!).getByRole('radio'))).toBe(true)
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: 'alice' }, workflow: { finish: 'pr-green-ci', folder: null } })
    expect(screen.getByTestId('connect-github-reason').textContent).toBe('bob has no write access to acme/shop: Tickets will close with the local finish.')

    fireEvent.click(within(rows[1]!).getByRole('radio'))
    await checked()
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: 'bob' }, workflow: { finish: 'local-green' } })
    const none = within(screen.getByTestId('connect-github-none')).getByRole('radio')
    fireEvent.click(none)
    expect(isTicked(none)).toBe(true)
    await checked()
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
    // Connect writes the draft with the last choice.
    await vi.waitFor(() => expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    const write = ipc.invoke.mock.calls.find(([channel]) => channel === 'projects.connect.write')
    expect((write?.[1] as { draft: ProfileDraft }).draft.profile).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
  })

  it('where only a person picks, no account is ticked before the pick', async () => {
    ipc.invoke.mockResolvedValue({ ok: true, value: ACCOUNTS })
    render(<GithubAccount root="/repos/shop" disabled={false} pickOnly onChoose={() => undefined} onBusy={() => undefined} onFirstRun={() => undefined} />)
    const radios = await vi.waitFor(() => within(screen.getByRole('radiogroup', { name: 'GitHub account' })).getAllByRole('radio'))
    expect(radios.map(isTicked)).toEqual([false, false, false])
  })

  // worfy-polish ticket 448: "Edit profile" keeps the account and the finish as written, whatever the read of gh gave.
  it.each<[string, unknown]>([
    ['main refused the read', { ok: false, error: 'gh timed out' }],
    ['gh failed', { ok: true, value: { status: 'failed', reason: 'gh timed out' } }],
    ['gh is missing', { ok: true, value: { status: 'no-gh', reason: 'gh was not found' } }],
    ['no origin is on GitHub', { ok: true, value: NO_ORIGIN }],
  ])('where only a person picks, %s: it says that nothing changes, not that the Project gets no account', async (_name, answer) => {
    ipc.invoke.mockResolvedValue(answer)
    const onChoose = vi.fn()
    render(<GithubAccount root="/repos/shop" disabled={false} pickOnly onChoose={onChoose} onBusy={() => undefined} onFirstRun={() => undefined} />)
    const step = screen.getByTestId('connect-github')
    await vi.waitFor(() => expect(within(step).queryByTestId('connect-github-loading')).toBeNull())
    expect(step.textContent).toContain('Nothing changes: the GitHub account and the finish stay as they are.')
    expect(step.textContent).not.toMatch(/local finish/u)
    expect(onChoose).not.toHaveBeenCalled()
  })

  it('Connect waits for the accounts', async () => {
    let answer: (step: GithubAccountsStep) => void = () => undefined
    await toForm([], new Promise<GithubAccountsStep>((resolve) => (answer = resolve)))
    expect(screen.getByTestId('connect-github-loading')).toBeTruthy()
    // Past the check's debounce, the accounts still out: Connect still waits.
    await advance(CHECK_DELAY_MS)
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => {
      answer(ACCOUNTS)
      await Promise.resolve()
    })
    await advance(CHECK_DELAY_MS)
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(false)
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: 'alice' } })
  })

  it('no gh: the reason, the first-run screen, and no account with the local finish', async () => {
    await toForm([], { status: 'no-gh', reason: 'gh not found (gh): install it with brew install gh; the first-run screen checks it.' })
    await checked()
    expect(screen.getByTestId('connect-github-no-gh').textContent).toContain('gh not found')
    expect(screen.getByTestId('connect-github').textContent).toContain('The Project can be connected without an account, with the local finish.')
    expect(screen.getByRole('button', { name: 'First-run checks…' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sign in with gh' })).toBeNull()
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
  })
})

// The window on the kit's Dialog (worfy-ui-kit ticket 05), and FolderBrowser opened from it.
describe('Add project is a window of the kit', () => {
  /** A page with a button that opens the window; `machine` — a Linked machine. */
  function Page({ machine, onClose }: { machine?: string; onClose: () => void }) {
    const [shown, setShown] = useState(false)
    const close = (): void => {
      onClose()
      setShown(false)
    }
    return (
      <>
        <button type="button" onClick={() => setShown(true)}>
          Add…
        </button>
        {shown ? (
          <ConnectProject folder={folder} machine={machine} machineName="Mini" harnessHome="/h" onClose={close} onConnected={() => undefined} onPickAnother={() => undefined} onFirstRun={() => undefined} />
        ) : null}
      </>
    )
  }

  async function openFromButton(machine?: string) {
    const onClose = vi.fn()
    render(<Page machine={machine} onClose={onClose} />)
    const opener = screen.getByRole('button', { name: 'Add…' })
    opener.focus()
    fireEvent.click(opener)
    await flush()
    return { onClose, opener, window: screen.getByRole('dialog', { name: 'Add project' }) }
  }

  beforeEach(() => {
    ipc.invokeOn.mockReset()
    ipc.invokeOn.mockImplementation((_machine: string, channel: string) =>
      Promise.resolve(channel === 'projects.browse' ? { ok: true, value: { ok: true, path: '/home/someone', parent: null, truncated: false, folders: [] } } : { ok: false, error: `unexpected ${channel}` }),
    )
  })

  afterEach(flush)

  it('a modal dialog named by its title, on the dialog layer, that takes the focus; Tab does not leave it', async () => {
    const { window } = await openFromButton()
    expectKitWindow(window)
    expect(document.activeElement).toBe(window)
    await expectTabStaysIn(window)
  })

  it('Esc closes it, and the focus goes back to the button that opened it', async () => {
    const { onClose, opener } = await openFromButton()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await flush()
    expect(onClose).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('connect-project')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('a press on the backdrop closes it on the first step only', async () => {
    ipc.invoke.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'projects.connect.draft' ? { ok: true, value: { status: 'draft', draft, issues: [] } } : channel === 'projects.connect.accounts' ? { ok: true, value: NO_ORIGIN } : { ok: true, value: { issues: [] } }),
    )
    const first = await openFromButton()
    fireEvent.mouseDown(first.window.parentElement!)
    await flush()
    expect(first.onClose).toHaveBeenCalledOnce()
    cleanup()
    const later = await openFromButton()
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }))
    await screen.findByLabelText('Name')
    // Real timers here (flush waits on them). The account step's answer starts a check: wait until it was
    // sent past its debounce and came back, so no check timer outlives the test.
    await waitFor(() => expect(checkedDrafts()).not.toHaveLength(0), { timeout: ms(2000) })
    await waitFor(() => expect(later.window.textContent).not.toContain('Checking the draft'))
    fireEvent.mouseDown(later.window.parentElement!)
    await flush()
    expect(later.onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('connect-project')).toBe(later.window)
  })

  it('FolderBrowser of a Linked machine opens over it: Esc there closes it alone and the focus goes back to Choose…; the next Esc closes Add project', async () => {
    const { onClose, window } = await openFromButton('mini-machine')
    const choose = screen.getByRole('button', { name: 'Choose…' })
    choose.focus()
    fireEvent.click(choose)
    const browser = await screen.findByTestId('folder-browser')
    await waitFor(() => expect(browser.getAttribute('data-loading')).toBe('no'))
    await flush()
    expectKitWindow(browser)
    expect(document.activeElement).toBe(browser)
    await expectTabStaysIn(browser)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await flush()
    expect(screen.queryByTestId('folder-browser')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(choose)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await flush()
    expect(onClose).toHaveBeenCalledOnce()
    expect(window.isConnected).toBe(false)
  })

  it('with FolderBrowser open, an Esc with the focus fallen to the page closes FolderBrowser alone', async () => {
    const { onClose } = await openFromButton('mini-machine')
    fireEvent.click(screen.getByRole('button', { name: 'Choose…' }))
    await screen.findByTestId('folder-browser')
    await flush()
    act(() => (document.activeElement as HTMLElement).blur())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await flush()
    expect(screen.queryByTestId('folder-browser')).toBeNull()
    expect(screen.getByTestId('connect-project')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('closing Add project with edits (worfy-polish 400)', () => {
  const ACCOUNTS: GithubAccountsStep = {
    status: 'accounts',
    repos: [{ name: 'shop', host: 'github.com', slug: 'acme/shop' }],
    skipped: [],
    accounts: [
      { login: 'alice', host: 'github.com', active: true, state: 'success', push: true, finish: 'pr-green-ci', reason: null },
      { login: 'bob', host: 'github.com', active: false, state: 'success', push: false, finish: 'local-green', reason: 'no write access' },
      // Its finish is alice's: only the account says that it was picked.
      { login: 'carol', host: 'github.com', active: false, state: 'success', push: true, finish: 'pr-green-ci', reason: null },
    ],
    selected: 'alice',
  }
  const RULES = '# shop\n\nRun the migrations by hand.\n'
  const onClose = vi.fn()
  const question = (): HTMLElement | null => screen.queryByRole('alertdialog', { name: 'Close without saving your edits?' })
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  const escape = (): void => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  const pressBeside = (): void => void fireEvent.mouseDown(screen.getByTestId('connect-project').parentElement!)
  const rules = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'rules.md' })
  const type = (label: string, value: string): void => void fireEvent.change(screen.getByRole('textbox', { name: label }), { target: { value } })
  const calls = (channel: string): unknown[] => ipc.invoke.mock.calls.filter(([each]) => each === channel)

  /** Answers of main; `draftAnswer` stands for the draft Session, `write` for Connect. */
  function answers({ draftAnswer = { status: 'draft', draft, issues: [] }, accounts = ACCOUNTS, write = { status: 'failed', reason: 'the write broke' } }: { draftAnswer?: unknown; accounts?: GithubAccountsStep | Promise<GithubAccountsStep>; write?: unknown } = {}): void {
    ipc.invoke.mockImplementation(async (channel: string) => {
      if (channel === 'projects.connect.draft') return { ok: true, value: await draftAnswer }
      if (channel === 'projects.connect.accounts') return { ok: true, value: await accounts }
      if (channel === 'projects.connect.write') return { ok: true, value: await write }
      return { ok: true, value: { issues: [] } }
    })
  }
  const onPickAnother = vi.fn()
  const onFirstRun = vi.fn()
  /** The question over a draft nobody changed: its words are about the draft (worfy-polish 402). */
  const draftQuestion = (): HTMLElement | null => screen.queryByRole('alertdialog', { name: 'Close without connecting? The draft Claude wrote will be lost.' })
  const start = (): void => void render(<ConnectProject folder={folder} harnessHome="/h" onClose={onClose} onConnected={onClose} onPickAnother={onPickAnother} onFirstRun={onFirstRun} />)
  async function form(options: Parameters<typeof answers>[0] = {}): Promise<void> {
    answers(options)
    start()
    fireEvent.click(button('Write draft'))
    await advance(0)
    await advance(CHECK_DELAY_MS)
    expect(screen.getByLabelText('Name')).toBeTruthy()
  }

  onFakeClock()
  beforeEach(() => {
    onClose.mockReset()
    onPickAnother.mockReset()
    onFirstRun.mockReset()
  })

  it('Esc over edited rules asks; "Keep editing", and Esc at the question, go back to them as they were typed', async () => {
    await form()
    act(() => rules().focus())
    type('rules.md', RULES)
    for (const back of [() => fireEvent.click(button('Keep editing')), escape]) {
      escape()
      expect(question()).not.toBeNull()
      expect(document.activeElement).toBe(button('Keep editing'))
      // Nothing to press by mistake while the question stands.
      expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
      back()
      expect(question()).toBeNull()
      expect(rules().value).toBe(RULES)
      expect(document.activeElement).toBe(rules())
    }
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Cancel asks too, a press beside the window does not close it, and only "Discard edits" does, with nothing written', async () => {
    await form()
    type('rules.md', RULES)
    pressBeside()
    expect(question()).toBeNull()
    act(() => button('Cancel').focus())
    fireEvent.click(button('Cancel'))
    expect(question()).not.toBeNull()
    fireEvent.click(button('Keep editing'))
    expect(document.activeElement).toBe(button('Cancel'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(calls('projects.connect.write')).toEqual([])
  })

  const choose = (label: string, option: string): void => {
    fireEvent.click(screen.getByLabelText(label))
    fireEvent.click(screen.getByRole('option', { name: option }))
  }
  it.each([
    ['a command', () => type('test', 'npm run test:all'), () => type('test', 'npm test')],
    // A field the draft left out: emptied again it says what it said.
    ['a command that was empty', () => type('lint', 'npm run lint'), () => type('lint', '')],
    ['a list that was empty', () => type('Review lenses', 'tests, docs'), () => type('Review lenses', '')],
    ['a gate command', () => type('Gate full', 'test lint'), () => type('Gate full', 'test')],
    ['the attribution', () => choose('Attribution', 'on'), () => choose('Attribution', 'off')],
    ['the account', () => fireEvent.click(screen.getByRole('radio', { name: /carol/ })), () => fireEvent.click(screen.getByRole('radio', { name: /alice/ }))],
    ['rules.md', () => type('rules.md', RULES), () => type('rules.md', '# shop\n')],
  ])('%s changed asks, and a further edit answers; taken back, the question is about the draft', async (_what, edit, takeBack) => {
    await form()
    edit()
    escape()
    expect(question()).not.toBeNull()
    takeBack()
    expect(question()).toBeNull()
    escape()
    expect(draftQuestion()).not.toBeNull()
    fireEvent.click(button('Discard draft'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a draft nobody changed asks in words of its own; the account the step chooses by itself is no edit, however late it comes', async () => {
    let answer: (step: GithubAccountsStep) => void = () => undefined
    await form({ accounts: new Promise<GithubAccountsStep>((resolve) => (answer = resolve)) })
    // Typed and taken back before the accounts come.
    type('Review lenses', 'tests')
    type('Review lenses', '')
    await act(async () => answer(ACCOUNTS))
    await advance(CHECK_DELAY_MS)
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: 'alice' } })
    act(() => rules().focus())
    escape()
    expect(question()).toBeNull()
    expect(draftQuestion()).not.toBeNull()
    expect(document.activeElement).toBe(button('Keep draft'))
    fireEvent.click(button('Keep draft'))
    expect(draftQuestion()).toBeNull()
    expect(document.activeElement).toBe(rules())
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Discard draft'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('"Choose another folder…" asks over a changed answer, and goes there on "Discard edits"; without one it goes at once', async () => {
    answers()
    start()
    fireEvent.click(button('Choose another folder…'))
    expect(onPickAnother).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    act(() => button('Choose another folder…').focus())
    fireEvent.click(button('Choose another folder…'))
    expect(question()).not.toBeNull()
    expect(onPickAnother).toHaveBeenCalledOnce()
    fireEvent.click(button('Keep editing'))
    expect(isTicked(screen.getByRole('radio', { name: /Full mode/ }))).toBe(true)
    // The next question is of Cancel: the way out is the one asked last.
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Discard edits'))
    expect(onPickAnother).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
    fireEvent.click(button('Keep editing'))
    fireEvent.click(button('Choose another folder…'))
    fireEvent.click(button('Discard edits'))
    expect(onPickAnother).toHaveBeenCalledTimes(2)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('"First-run checks…" of the Harness step asks over a changed answer; without one it goes at once', async () => {
    answers({ draftAnswer: { status: 'harness', reason: 'the Harness is not installed' } })
    start()
    fireEvent.click(button('Write draft'))
    await advance(0)
    fireEvent.click(button('First-run checks…'))
    expect(onFirstRun).toHaveBeenCalledOnce()
    fireEvent.click(button('Back'))
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    fireEvent.click(button('Write draft'))
    await advance(0)
    fireEvent.click(button('First-run checks…'))
    expect(question()).not.toBeNull()
    expect(onFirstRun).toHaveBeenCalledOnce()
    fireEvent.click(button('Discard edits'))
    expect(onFirstRun).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('"First-run checks…" of the GitHub step asks about the draft, also in place of Cancel; not while Connect writes', async () => {
    await form({ accounts: { status: 'no-gh', reason: 'gh not found' }, write: new Promise(() => undefined) })
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('First-run checks…'))
    expect(draftQuestion()).not.toBeNull()
    expect(onFirstRun).not.toHaveBeenCalled()
    fireEvent.click(button('Discard draft'))
    expect(onFirstRun).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(button('Keep draft'))
    fireEvent.click(button('Connect'))
    fireEvent.click(button('First-run checks…'))
    expect(draftQuestion()).toBeNull()
    expect(onFirstRun).toHaveBeenCalledOnce()
  })

  it('accounts that come while the question stands leave it, and the focus with it', async () => {
    let answer: (step: GithubAccountsStep) => void = () => undefined
    await form({ accounts: new Promise<GithubAccountsStep>((resolve) => (answer = resolve)) })
    type('rules.md', RULES)
    escape()
    await act(async () => answer(ACCOUNTS))
    expect(question()).not.toBeNull()
    expect(document.activeElement).toBe(button('Keep editing'))
  })

  it('an account the person picked stays an edit after "Check again"', async () => {
    await form()
    fireEvent.click(screen.getByRole('radio', { name: /bob/ }))
    fireEvent.click(button('Check again'))
    await advance(CHECK_DELAY_MS)
    escape()
    expect(question()).not.toBeNull()
  })

  it('the answers of the first step are edits too: the mode and the Workflow folder', async () => {
    answers()
    ipc.invokeOn.mockReset()
    ipc.invokeOn.mockResolvedValue({ ok: true, value: { path: '/work/shop' } })
    start()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    pressBeside()
    expect(question()).toBeNull()
    escape()
    expect(question()).not.toBeNull()
    // Another answer takes the question back; here it is the first one again.
    fireEvent.click(screen.getByRole('radio', { name: /Silent mode/ }))
    expect(question()).toBeNull()
    await act(async () => void fireEvent.click(button('Choose…')))
    expect(screen.getByTestId('connect-workflow-folder').textContent).toBe('/work/shop')
    act(() => button('Cancel').focus())
    fireEvent.click(button('Cancel'))
    expect(question()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(button('Use default'))
    expect(question()).toBeNull()
    escape()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a draft that runs: Esc stops it and closes; with an answer changed it asks first, and "Discard edits" stops it', async () => {
    answers({ draftAnswer: new Promise(() => undefined) })
    start()
    fireEvent.click(button('Write draft'))
    escape()
    expect(onClose).toHaveBeenCalledOnce()
    expect(calls('projects.connect.stop')).toHaveLength(1)
    cleanup()
    start()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    fireEvent.click(button('Write draft'))
    act(() => button('Stop').focus())
    escape()
    expect(question()).not.toBeNull()
    expect(calls('projects.connect.stop')).toHaveLength(1)
    fireEvent.click(button('Keep editing'))
    expect(document.activeElement).toBe(button('Stop'))
    escape()
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(calls('projects.connect.stop')).toHaveLength(2)
  })

  it('a draft that comes while the question stands leaves it; "Keep editing" shows the form', async () => {
    let answer: (value: unknown) => void = () => undefined
    answers({ draftAnswer: new Promise((resolve) => (answer = resolve)) })
    start()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    fireEvent.click(button('Write draft'))
    act(() => button('Stop').focus())
    escape()
    await act(async () => answer({ status: 'draft', draft: fullDraft, issues: [] }))
    // The draft is what would be lost now.
    expect(draftQuestion()).not.toBeNull()
    fireEvent.click(button('Keep draft'))
    expect(rules()).toBeTruthy()
    expect(document.activeElement).toBe(button('Cancel'))
    await advance(CHECK_DELAY_MS)
  })

  it.each([
    ['failed', { status: 'failed', reason: 'no draft', issues: [] }],
    ['stopped by the Harness', { status: 'harness', reason: 'the Harness is too old' }],
  ])('a draft %s, with an answer changed: Esc asks, and the focus comes back to Back', async (_what, draftAnswer) => {
    answers({ draftAnswer })
    start()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    fireEvent.click(button('Write draft'))
    await advance(0)
    act(() => button('Back').focus())
    escape()
    expect(question()).not.toBeNull()
    fireEvent.click(button('Keep editing'))
    expect(document.activeElement).toBe(button('Back'))
  })

  it('while Connect writes it neither closes nor asks and writes once; connected, it goes without a question', async () => {
    let answer: (value: unknown) => void = () => undefined
    await form({ write: new Promise((resolve) => (answer = resolve)) })
    type('rules.md', RULES)
    await advance(CHECK_DELAY_MS)
    fireEvent.click(button('Connect'))
    escape()
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Connecting…'))
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => answer({ status: 'added', project: {}, notice: null, state: {} }))
    expect(question()).toBeNull()
    // onConnected of this page: the window's owner takes it away.
    expect(onClose).toHaveBeenCalledOnce()
    expect(calls('projects.connect.write')).toHaveLength(1)
  })

  it.each([
    ['a write that failed', { status: 'failed', reason: 'the write broke' }],
    ['a draft main refused', { status: 'refused', issues: [{ path: 'profile.commands', message: 'the test command is not there' }] }],
  ])('%s keeps the window with its edits, and it can be closed again', async (_what, write) => {
    await form({ write })
    type('rules.md', RULES)
    await advance(CHECK_DELAY_MS)
    await act(async () => void fireEvent.click(button('Connect')))
    expect(calls('projects.connect.write')).toHaveLength(1)
    expect(rules().value).toBe(RULES)
    act(() => rules().focus())
    escape()
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a Connect that never reached main keeps the window too, and it can be closed again', async () => {
    await form()
    const before = ipc.invoke.getMockImplementation()!
    ipc.invoke.mockImplementation(async (channel: string) => (channel === 'projects.connect.write' ? { ok: false, error: 'no main' } : before(channel)))
    fireEvent.click(button('Connect'))
    await advance(0)
    expect(screen.getByTestId('connect-message')).toBeTruthy()
    escape()
    fireEvent.click(button('Discard draft'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('another Workflow folder answers the question, chosen in the system picker or among the folders of a Linked machine', async () => {
    answers()
    ipc.invokeOn.mockReset()
    ipc.invokeOn.mockImplementation(async (_machine: string | null, channel: string) =>
      channel === 'projects.pickFolder' ? { ok: true, value: { path: '/work/shop' } } : { ok: true, value: { ok: true, path: '/Users/someone', parent: null, truncated: false, folders: [] } },
    )
    start()
    fireEvent.click(screen.getByRole('radio', { name: /Full mode/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Silent mode/ }))
    await act(async () => void fireEvent.click(button('Choose…')))
    escape()
    expect(question()).not.toBeNull()
    await act(async () => void fireEvent.click(button('Choose…')))
    expect(question()).toBeNull()
    cleanup()
    render(<ConnectProject folder={folder} machine="mini" machineName="Mini" harnessHome="/h" onClose={onClose} onConnected={onClose} onPickAnother={() => undefined} onFirstRun={() => undefined} />)
    const browse = async (): Promise<void> => {
      await act(async () => void fireEvent.click(button('Choose…')))
      await act(async () => void fireEvent.click(within(screen.getByTestId('folder-browser')).getByRole('button', { name: 'Choose' })))
    }
    await browse()
    expect(screen.getByTestId('connect-workflow-folder').textContent).toBe('/Users/someone')
    escape()
    expect(question()).not.toBeNull()
    await browse()
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the dialog after a load of the window (worfy-polish 467)', () => {
  onFakeClock()
  const ACCOUNTS: GithubAccountsStep = {
    status: 'accounts',
    repos: [{ name: 'shop', host: 'github.com', slug: 'acme/shop' }],
    skipped: [],
    accounts: [
      { login: 'alice', host: 'github.com', active: true, state: 'success', push: true, finish: 'pr-green-ci', reason: null },
      { login: 'bob', host: 'github.com', active: false, state: 'success', push: true, finish: 'pr-green-ci', reason: null },
    ],
    selected: 'alice',
  }
  /** The window loads: the dialog opens over what it told last, as session storage gives it back. */
  const reload = (over: Partial<ConnectProgress> = {}, vendorAccounts?: { claude: string }): void => {
    const saved = JSON.parse(JSON.stringify({ ...progress, ...over })) as ConnectProgress
    cleanup()
    ipc.invoke.mockClear()
    open(saved, vendorAccounts)
  }
  /** What the next reads of the accounts answer; every check finds nothing. */
  const accountsAnswer = (answer: unknown): void => {
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve(channel === 'projects.connect.accounts' ? answer : { ok: true, value: { issues: [] } }))
  }
  const LOST = { ok: false, error: 'projects.connect.accounts: beta is unreachable' }
  const last = () => checkedDrafts().at(-1)?.profile
  const pick = (login: string): void => void fireEvent.click(within(screen.getAllByTestId('connect-github-account').find((row) => row.dataset.login === login)!).getByRole('radio'))
  const finish = async (value: string): Promise<void> => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Finish' }))
    await vi.waitFor(() => screen.getByRole('option', { name: value }))
    fireEvent.click(screen.getByRole('option', { name: value }))
  }
  const calls = (channel: string): unknown[] => ipc.invoke.mock.calls.filter(([name]) => name === channel).map(([, input]) => input as unknown)

  it('the account and the finish the person chose stay, and the first read of the accounts only checks the draft', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    pick('bob')
    await finish('local-green')
    await checked()
    reload()
    await checked()
    expect(checkedDrafts()).toHaveLength(1)
    expect(checkedDrafts()[0]?.profile).toMatchObject({ github: { account: 'bob' }, workflow: { finish: 'local-green' } })
    // A read of the accounts keeps the finish chosen for bob; another account brings its own.
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await checked()
    expect(last()).toMatchObject({ github: { account: 'bob' }, workflow: { finish: 'local-green' } })
    pick('alice')
    await checked()
    expect(last()).toMatchObject({ github: { account: 'alice' }, workflow: { finish: 'pr-green-ci' } })
    pick('bob')
    await checked()
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await checked()
    expect(last()).toMatchObject({ github: { account: 'bob' }, workflow: { finish: 'pr-green-ci' } })
  })

  it('gh gives no answer after one load and answers after the next: the account and the finish of the person are back', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    pick('bob')
    await finish('local-green')
    await checked()
    accountsAnswer(LOST)
    reload()
    await checked()
    expect(screen.getByTestId('connect-github-error').textContent).toContain('beta is unreachable')
    expect(last()).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
    accountsAnswer({ ok: true, value: ACCOUNTS })
    reload()
    await checked()
    expect(last()).toMatchObject({ github: { account: 'bob' }, workflow: { finish: 'local-green' } })
    expect(isTicked(within(screen.getAllByTestId('connect-github-account')[1]!).getByRole('radio'))).toBe(true)
  })

  it('«Check again» that got no answer, then a load: the account of the person is back with the finish it allows', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    pick('bob')
    await checked()
    accountsAnswer(LOST)
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await checked()
    expect(last()).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
    accountsAnswer({ ok: true, value: ACCOUNTS })
    reload()
    await checked()
    expect(last()).toMatchObject({ github: { account: 'bob' }, workflow: { finish: 'pr-green-ci' } })
    expect(isTicked(within(screen.getAllByTestId('connect-github-account')[1]!).getByRole('radio'))).toBe(true)
  })

  it('a finish chosen for the account the step chose is back too after a read without an answer', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    await finish('local-green')
    await checked()
    accountsAnswer(LOST)
    reload()
    await checked()
    accountsAnswer({ ok: true, value: ACCOUNTS })
    reload()
    await checked()
    expect(last()).toMatchObject({ github: { account: 'alice' }, workflow: { finish: 'local-green' } })
  })

  it('«No account» picked by the person stays', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    fireEvent.click(within(screen.getByTestId('connect-github-none')).getByRole('radio'))
    await checked()
    reload()
    await checked()
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
    expect(isTicked(within(screen.getByTestId('connect-github-none')).getByRole('radio'))).toBe(true)
  })

  it('an account gh does not list any more gives way to the default one', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    pick('bob')
    await checked()
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'projects.connect.accounts' ? { ...ACCOUNTS, accounts: [ACCOUNTS.accounts[0]] } : { issues: [] } }))
    reload()
    await checked()
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: 'alice' }, workflow: { finish: 'pr-green-ci' } })
  })

  it('a load before the accounts came: they choose as on the first opening', async () => {
    await toForm([], new Promise<GithubAccountsStep>(() => undefined))
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'projects.connect.accounts' ? { status: 'no-gh', reason: 'gh not found' } : { issues: [] } }))
    // The draft names no account, as the step then does: its finish still follows.
    reload({ draft: { ...draft, profile: { ...draft.profile, workflow: { finish: 'pr-green-ci' } } } })
    await checked()
    expect(checkedDrafts().at(-1)?.profile).toMatchObject({ github: { account: null }, workflow: { finish: 'local-green' } })
  })

  it('a draft nobody changed is no edit after the load either', async () => {
    await toForm([], ACCOUNTS)
    await checked()
    reload()
    await checked()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: 'Discard edits' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Discard draft' })).toBeTruthy()
  })

  it('a Stop pressed before the load is asked for again', async () => {
    ipc.invoke.mockImplementation(() => new Promise(() => undefined))
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Write draft' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    reload()
    await advance(0)
    const [followed] = calls('projects.connect.draft') as { draftId: string }[]
    expect(followed).toMatchObject({ follow: true })
    expect(calls('projects.connect.stop')).toEqual([{ draftId: followed?.draftId }])
  })

  it('a load in the middle of a write, with no connection lost: the same write is waited for, and its Project opened', async () => {
    await toForm([])
    await checked()
    const answers = ipc.invoke.getMockImplementation()!
    let end: (answer: unknown) => void = () => undefined
    ipc.invoke.mockImplementation((channel: string, input?: unknown) => (channel === 'projects.connect.write' ? new Promise((resolve) => (end = resolve)) : (answers(channel, input) as unknown)))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await advance(0)
    const [written] = calls('projects.connect.write') as { writeId: string }[]
    reload()
    await checked()
    expect(calls('projects.connect.write')).toEqual([{ writeId: written?.writeId, follow: true }])
    expect((screen.getByRole('button', { name: 'Connecting…' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => end({ ok: true, value: { status: 'added', project: { id: 'shop-1', name: 'shop' }, notice: 'qmd was skipped.', state: {} } }))
    expect(connected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ notice: 'shop was connected while this window loaded again. qmd was skipped.' }))
  })

  /** worfy there does not know the write, and its Harness knows the folder; the accounts answer `accounts`. */
  const writtenThere = (inspected: unknown, accounts: unknown = { ok: true, value: NO_ORIGIN }): void => {
    ipc.invoke.mockImplementation((channel: string) =>
      Promise.resolve(
        channel === 'projects.connect.write' ? { ok: true, value: { status: 'unknown' } } : channel === 'projects.connect.inspect' ? { ok: true, value: inspected } : channel === 'projects.connect.accounts' ? accounts : { ok: true, value: { issues: [] } },
      ),
    )
  }
  const ADDED = { status: 'added', project: { id: 'shop-1', name: 'shop' }, notice: null, state: {} }

  it('Connect after a connection lost without a load asks the Harness for a write worfy does not know, and writes nothing twice', async () => {
    await toForm([])
    await checked()
    const answers = ipc.invoke.getMockImplementation()!
    ipc.invoke.mockImplementation((channel: string, input?: unknown) => (channel === 'projects.connect.write' ? Promise.resolve({ ok: false, error: 'projects.connect.write: beta is unreachable' }) : (answers(channel, input) as unknown)))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toContain('"Connect" asks how it ended.'))
    const [written] = calls('projects.connect.write') as { writeId: string }[]
    writtenThere(ADDED)
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(calls('projects.connect.inspect')).toEqual([{ path: '/repos/shop' }])
    expect(calls('projects.connect.write').slice(1)).toEqual([{ writeId: written?.writeId, follow: true }])
  })

  /** A Connect whose answer the connection lost, over a form with `accounts`. */
  const loseTheWrite = async (accounts: GithubAccountsStep = NO_ORIGIN): Promise<void> => {
    await toForm([], accounts)
    await checked()
    const answers = ipc.invoke.getMockImplementation()!
    ipc.invoke.mockImplementation((channel: string, input?: unknown) => (channel === 'projects.connect.write' ? Promise.resolve({ ok: false, error: 'projects.connect.write: beta is unreachable' }) : (answers(channel, input) as unknown)))
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toContain('"Connect" asks how it ended.'))
  }
  /** The link is back, and worfy there tells that the write ended as `end`; every check finds nothing. */
  const endedAs = (end: unknown, accounts: GithubAccountsStep = NO_ORIGIN): void => {
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'projects.connect.write' ? end : channel === 'projects.connect.accounts' ? accounts : { issues: [] } }))
  }
  const type = (label: string, value: string): void => void fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const LATE_EDITS = 'shop has the form as it was before the connection was lost. Later changes are not in it: make them in "Edit profile…".'
  const REFUSED = { status: 'refused', issues: [{ path: 'profile.name', kind: 'conflict', message: 'the name is taken' }] }

  it.each<[string, boolean, () => void]>([
    ['a command changed after the connection was lost', true, () => type('test', 'pnpm test')],
    ['another account picked after it', true, () => pick('bob')],
    ['a gate command changed after it', true, () => type('Gate fast', 'lint test')],
    ['no change after it', false, () => undefined],
    [
      'a change taken back',
      false,
      () => {
        type('test', 'pnpm test')
        type('test', 'npm test')
      },
    ],
  ])('the write ended there, %s: the notice tells of later changes: %s', async (_name, late, change) => {
    await loseTheWrite(ACCOUNTS)
    endedAs({ ...ADDED, notice: 'qmd was skipped.' }, ACCOUNTS)
    change()
    await checked()
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: late ? `${LATE_EDITS} qmd was skipped.` : 'qmd was skipped.' }))
    // The Profile is not written a second time.
    expect(calls('projects.connect.write').filter((input) => (input as { follow?: boolean }).follow !== true)).toHaveLength(1)
  })

  it('a change made after the connection was lost is told of after a load of the window too', async () => {
    await loseTheWrite()
    type('test', 'pnpm test')
    await checked()
    endedAs(ADDED)
    reload()
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: `shop was connected while this window loaded again. ${LATE_EDITS}` }))
  })

  it('a write that was refused there: its problems are not put on a form changed since, which is checked itself', async () => {
    await loseTheWrite()
    endedAs(REFUSED)
    type('Name', 'shop2')
    await checked()
    const before = checkedDrafts().length
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toContain('was refused there, and nothing was written'))
    expect(screen.queryByText('the name is taken')).toBeNull()
    await checked()
    expect(checkedDrafts()).toHaveLength(before + 1)
    expect(checkedDrafts().at(-1)?.profile.name).toBe('shop2')
    // Connect writes this form now, and it is the one the Project has.
    endedAs(ADDED)
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(calls('projects.connect.write').at(-1)).toMatchObject({ draft: { profile: { name: 'shop2' } } })
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: null }))
  })

  it('nothing is checked before the end of a lost write is known, and the message about it comes back after an edit', async () => {
    await loseTheWrite(ACCOUNTS)
    const lost = screen.getByTestId('connect-message').textContent
    const before = checkedDrafts().length
    // What the Harness says of any draft once that write went through.
    ipc.invoke.mockImplementation((channel: string) => Promise.resolve({ ok: true, value: channel === 'projects.connect.accounts' ? ACCOUNTS : REFUSED }))
    for (const change of [() => type('test', 'pnpm test'), () => type('Gate fast', 'lint'), () => pick('bob'), () => fireEvent.click(screen.getByRole('button', { name: 'Check again' }))]) {
      change()
      await checked()
      expect(screen.getByTestId('connect-message').textContent).toBe(lost)
      expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(false)
    }
    expect(checkedDrafts()).toHaveLength(before)
  })

  /** «Check again», whose read answers `accounts`. */
  const readAgain = async (accounts: unknown): Promise<void> => {
    accountsAnswer(accounts)
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await checked()
  }
  const FOUND = { ok: true, value: ACCOUNTS }
  const NO_GH: GithubAccountsStep = { status: 'no-gh', reason: 'gh is not installed' }

  it.each<[string, GithubAccountsStep, boolean, () => Promise<void>]>([
    ['went to "No account"', ACCOUNTS, false, () => readAgain(LOST)],
    ['found an account', NO_GH, false, () => readAgain(FOUND)],
    [
      'went to "No account", and the person picked the account of that write back',
      ACCOUNTS,
      false,
      async () => {
        await readAgain({ ok: true, value: { ...ACCOUNTS, selected: null } })
        pick('alice')
      },
    ],
    [
      'went to "No account" and found the account again',
      ACCOUNTS,
      false,
      async () => {
        await readAgain(LOST)
        await readAgain(FOUND)
      },
    ],
    [
      'went to "No account" over a changed command',
      ACCOUNTS,
      true,
      async () => {
        type('test', 'pnpm test')
        await readAgain(LOST)
      },
    ],
    [
      'went to "No account" after the person had picked another one',
      ACCOUNTS,
      true,
      async () => {
        pick('bob')
        await readAgain(LOST)
      },
    ],
    [
      'read them again after the person had changed the finish',
      ACCOUNTS,
      true,
      async () => {
        await finish('local-green')
        await readAgain(FOUND)
      },
    ],
  ])('the reading of the accounts after a lost write %s: the notice tells of later changes only for an edit', async (_name, accounts, late, change) => {
    await loseTheWrite(accounts)
    await change()
    endedAs(ADDED, accounts)
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: late ? LATE_EDITS : null }))
  })

  it('an account the step chose by itself is no later change after a load of the window either', async () => {
    await loseTheWrite(ACCOUNTS)
    await readAgain(LOST)
    endedAs(ADDED, ACCOUNTS)
    reload()
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: 'shop was connected while this window loaded again.' }))
  })

  it('a write refused there with an account the step has changed since: the form shown is checked', async () => {
    await loseTheWrite(ACCOUNTS)
    await readAgain(LOST)
    const before = checkedDrafts().length
    endedAs(REFUSED, ACCOUNTS)
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toContain('was refused there'))
    await checked()
    expect(screen.queryByText('the name is taken')).toBeNull()
    expect(checkedDrafts().slice(before).map((each) => each.profile.github)).toEqual([expect.objectContaining({ account: null })])
  })

  it('a form changed over a lost write that could not be written there is checked', async () => {
    await loseTheWrite()
    type('test', 'pnpm test')
    await checked()
    const before = checkedDrafts().length
    endedAs({ status: 'refused', issues: [{ path: '', kind: 'write', message: 'the disk is full' }] })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toBe('the disk is full'))
    await checked()
    expect(checkedDrafts().slice(before).map((each) => (each.profile.commands as { test: string }).test)).toEqual(['pnpm test'])
  })

  it.each<[string, { path: string; kind: string; message: string }[], string[], boolean]>([
    ['problems of a field beside one of the write', [{ path: '', kind: 'write', message: 'the disk is full' }, ...REFUSED.issues], ['draft: the disk is full', 'the name is taken'], true],
    ['no problem named', [], [], false],
  ])('a refused write with %s: the footer says nothing of it, the form does', async (_name, issues, shown, disabled) => {
    await toForm([])
    await checked()
    endedAs({ status: 'refused', issues })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy())
    expect(screen.queryByTestId('connect-message')).toBeNull()
    for (const text of shown) expect(screen.getByText(text)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(disabled)
  })

  it('a dialog kept by a worfy that did not keep the form of the write goes on after the load', async () => {
    await loseTheWrite()
    const older: Partial<ConnectProgress> = { ...progress! }
    delete older.sent
    window.sessionStorage.setItem('worfy.addProject', JSON.stringify({ window: null, machine: 'm-2', machineName: 'beta', folder, harnessHome: '/h', progress: older }))
    const kept = keptAddProject(null)
    window.sessionStorage.clear()
    expect(kept?.progress).toMatchObject({ step: { kind: 'form' }, writeId: progress?.writeId })
    endedAs(ADDED)
    cleanup()
    open(kept?.progress)
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: 'shop was connected while this window loaded again.' }))
  })

  it('a write that waited for another one in vain: the dialog says so, and Connect can be pressed again', async () => {
    await toForm([])
    await checked()
    const busy = 'another project-connect is writing the gate registry: nothing was changed, try again'
    endedAs({ status: 'refused', issues: [{ path: '', kind: 'write', message: busy }] })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(busy))
    expect(screen.queryByTestId('connect-issue')).toBeNull()
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('nothing was written there: Connect writes the form as it is now, and no later change is told of', async () => {
    await loseTheWrite()
    type('test', 'pnpm test')
    await checked()
    ipc.invoke.mockImplementation((channel: string, input?: { follow?: boolean }) =>
      Promise.resolve({ ok: true, value: channel === 'projects.connect.write' ? (input?.follow === true ? { status: 'unknown' } : ADDED) : { status: 'new', folder, harnessHome: '/h' } }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(calls('projects.connect.write').at(-1)).toMatchObject({ draft: { profile: { commands: { test: 'pnpm test' } } } })
    expect(connected).toHaveBeenCalledWith(expect.objectContaining({ notice: null }))
  })

  it('nothing was written there, and the form as it is now is refused: its problems stay on the form', async () => {
    await loseTheWrite()
    type('test', 'pnpm test')
    await checked()
    const before = checkedDrafts().length
    ipc.invoke.mockImplementation((channel: string, input?: { follow?: boolean }) =>
      Promise.resolve({ ok: true, value: channel === 'projects.connect.write' ? (input?.follow === true ? { status: 'unknown' } : REFUSED) : channel === 'projects.connect.check' ? { issues: [] } : { status: 'new', folder, harnessHome: '/h' } }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByText('the name is taken')).toBeTruthy())
    await checked()
    expect(screen.getByText('the name is taken')).toBeTruthy()
    expect(checkedDrafts()).toHaveLength(before)
  })

  it('a write that was refused there with the form as it is: its problems are on the form', async () => {
    await loseTheWrite()
    endedAs(REFUSED)
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await vi.waitFor(() => expect(screen.getByText('the name is taken')).toBeTruthy())
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('the accounts chosen for the Project go with that question to the Harness', async () => {
    await toForm([])
    await checked()
    writtenThere(ADDED)
    reload({ writeId: 'w-1' }, { claude: 'claude-2' })
    await vi.waitFor(() => expect(connected).toHaveBeenCalledTimes(1))
    expect(calls('projects.connect.inspect')).toEqual([{ path: '/repos/shop', vendorAccounts: { claude: 'claude-2' } }])
  })

  it.each<[string, GithubAccountsStep, unknown]>([
    ['gives no answer', ACCOUNTS, LOST],
    ['gives another account', NO_ORIGIN, { ok: true, value: ACCOUNTS }],
  ])('«Nothing was written» stays when gh %s after it, and goes with «Check again»', async (_name, before, accounts) => {
    await toForm([], before)
    await checked()
    let answer: (accounts: unknown) => void = () => undefined
    writtenThere({ status: 'new', folder, harnessHome: '/h' }, new Promise((resolve) => (answer = resolve)))
    reload({ writeId: 'w-1' })
    await vi.waitFor(() => expect(screen.getByTestId('connect-message').textContent).toContain('Nothing was written'))
    await act(async () => answer(accounts))
    await checked()
    expect(screen.getByTestId('connect-message').textContent).toContain('Nothing was written')
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await checked()
    expect(screen.queryByTestId('connect-message')).toBeNull()
  })

  it.each<[string, unknown, string, boolean]>([
    ['cannot be asked', { ok: false, error: 'projects.connect.inspect: beta is unreachable' }, 'The connection to beta was lost: the Project may have been connected there all the same.', true],
    ['gives no answer', { ok: false, error: 'projects.connect.inspect: beta did not answer in time' }, 'whether the Project was connected is not known', false],
    ['cannot tell', { ok: true, value: { status: 'rejected', reason: 'The Harness could not tell.' } }, 'The Harness could not tell.', false],
  ])('a write worfy does not know any more, and the Harness %s: the dialog says so and writes nothing by itself', async (_name, inspected, said, asksAgain) => {
    await toForm([])
    await checked()
    ipc.invoke.mockImplementation((channel: string) =>
      Promise.resolve(channel === 'projects.connect.write' ? { ok: true, value: { status: 'unknown' } } : channel === 'projects.connect.inspect' ? inspected : { ok: true, value: channel === 'projects.connect.accounts' ? NO_ORIGIN : { issues: [] } }),
    )
    reload({ writeId: 'w-1' })
    await checked()
    expect(screen.getByTestId('connect-message').textContent).toContain(said)
    expect(calls('projects.connect.write')).toEqual([{ writeId: 'w-1', follow: true }])
    // Connect asks for the same write again only while its end may still be told.
    expect(progress?.writeId).toBe(asksAgain ? 'w-1' : null)
    expect(connected).not.toHaveBeenCalled()
  })
})
