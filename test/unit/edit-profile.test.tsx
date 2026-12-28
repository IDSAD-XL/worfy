// "Edit profile" of Project settings (worfy-polish ticket 78, src/renderer/projects/EditProfile.tsx): the
// button opens the form with the values main read for every field of PROFILE_EDIT_FIELDS, `mode` and the
// Workflow folder are shown without an input, an edit is checked by the Harness and its refusal shows
// under the field, Save sends the values with the fingerprint read, a refused fingerprint reads the
// Profile again with "The profile changed since you opened it", and the GitHub account changes through
// the account step of "Add project", where only a pick changes the form. A Project shared read-only or of a
// Linked machine shows the form without Save. main is replaced: what it answers is set by each test, and what
// it was asked is recorded; the check answers as bin/profile-set --check does. Beside the MCP servers list
// stands the status of each name in the newest Session of the Project on this Machine (worfy-mcp-live
// ticket 04): the rows of the `mcp` events this window got. The model and effort of each Harness agent role
// are fields of the form (ticket 182). Unsaved edits are not lost by a press beside the form, Escape or Cancel, and the
// MCP servers list of a Profile without one shows the default servers (ticket 374).
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROFILE_CHANGED, PROFILE_EDIT_FIELDS, PROFILE_PROPOSABLE_FIELDS, type ProfileEditRead } from '../../src/shared/ipc/profile-edit'
import { expectKitWindow, expectTabStaysIn, flush } from './kit-window'
import { isTicked } from './own-fields'

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  /**
   * The answer of each channel; a list is answered in turn, the last one again once it runs out; a function
   * answers from the input, or with a promise the test settles.
   */
  answers: {} as Record<string, Answer | Answer[] | ((input: unknown) => Answer | Promise<Answer>)>,
  calls: [] as { machine: string | null | undefined; channel: string; input: unknown }[],
  /** What useReadOnly says: the reason a Project is shared read-only, or null. */
  readOnly: null as string | null,
  /** What useProjects says: the Projects of this Machine. */
  projects: { projects: [] as { id: string; path: string }[], activeId: null as string | null },
}))
const answer = (machine: string | null | undefined, channel: string, input: unknown): Promise<Answer> => {
  main.calls.push({ machine, channel, input })
  const given = main.answers[channel]
  if (typeof given === 'function') return Promise.resolve(given(input))
  const next = Array.isArray(given) ? (given.length > 1 ? given.shift() : given[0]) : given
  return Promise.resolve(next ?? { ok: false, error: `no answer for ${channel}` })
}
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input?: unknown) => answer(undefined, channel, input),
  invokeOn: (machine: string | null, channel: string, input?: unknown) => answer(machine, channel, input),
  subscribe: () => () => undefined,
  windowMachine: () => null,
  hasPreloadBridge: () => (globalThis as { worfy?: unknown }).worfy !== undefined,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({ useReadOnly: () => main.readOnly, useProjects: () => main.projects }))

const { ProjectSettings } = await import('../../src/renderer/shell/ProjectSettings')
const { CHECK_DELAY_MS } = await import('../../src/renderer/projects/EditProfile')
const { commaItems } = await import('../../src/renderer/projects/profile-fields')
const { acceptAgentEvent, useSessionLogs } = await import('../../src/renderer/session/store')
const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')

const FP = `sha256:${'a'.repeat(64)}`
const FP2 = `sha256:${'b'.repeat(64)}`
const PROJECT = { id: 'shop-00000001', name: 'shop', path: '/repos/shop' }
/** A value for every field: the field's own name for a text field, so each input shows which one it is. */
const VALUES: Record<string, unknown> = Object.fromEntries(PROFILE_EDIT_FIELDS.map((field) => [field, field]))
Object.assign(VALUES, {
  'commands.verify': 'make check',
  'tickets.path': '.scratch/<epic>/issues/NN-*.md',
  'workflow.finish': 'pr-green-ci',
  parallel: 'worktrees',
  'review.lenses': ['correctness', 'tests'],
  'review.ticket_lenses': ['correctness'],
  'mcp.allowed': ['plugin_worfy_qmd'],
  'skills.allowed': null,
  'github.account': 'shop-bot',
  'language.team': 'en',
  'language.docs': 'ru',
  attribution: 'off',
  'agents.implementer.model': 'opus',
  'agents.implementer.effort': 'high',
  'agents.reviewer.model': 'sonnet',
  'agents.reviewer.effort': 'medium',
  'agents.scout.model': null,
  'agents.scout.effort': 'low',
  'agents.verifier.model': null,
  'agents.verifier.effort': null,
})
/**
 * profileEdit.check as `bin/profile-set --check` answers for these fields (test/contract/profile-edit.test.ts runs the
 * real one): an empty verify and a ticket path without NN are refused, null in either is not (it is "none").
 */
function harnessCheck(input: unknown): Answer {
  const values = (input as { values: Record<string, unknown> }).values
  const issues: { path: string; message: string }[] = []
  if (values['commands.verify'] === '') issues.push({ path: 'commands.verify', message: 'must not be empty' })
  const path = values['tickets.path']
  if (typeof path === 'string' && !path.includes('NN')) issues.push({ path: 'tickets.path', message: 'must match the pattern "NN"' })
  return { ok: true, value: issues }
}
/** An answer the test gives when it chooses: what runs meanwhile is what the person sees while main works. */
function later(): { answer: () => Promise<Answer>; settle: (value: Answer) => void } {
  let settle: (value: Answer) => void = () => undefined
  const promise = new Promise<Answer>((resolve) => {
    settle = resolve
  })
  return { answer: () => promise, settle: (value) => settle(value) }
}
const ACCOUNTS = { status: 'accounts', repos: [{ host: 'github.com', slug: 'shop/shop' }], skipped: [] }
const FIXED_FP = `sha256:${'c'.repeat(64)}`
const READ: ProfileEditRead = { available: true, name: 'shop', values: VALUES, fixed: { mode: 'full', 'workflow.folder': null }, fixedFingerprint: FIXED_FP, interrupted: false, severalRepos: false, fingerprint: FP }
const SILENT_READ: ProfileEditRead = { ...READ, fixed: { mode: 'silent', 'workflow.folder': '/work/shop-workflow' }, fixedFingerprint: `sha256:${'d'.repeat(64)}` }

beforeEach(() => {
  main.calls.length = 0
  main.readOnly = null
  main.projects = { projects: [{ id: PROJECT.id, path: PROJECT.path }], activeId: PROJECT.id }
  main.answers = {
    'projects.settings.get': { ok: true, value: { actionTemplates: { shipTicket: '', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' } } },
    'terminal.shells': { ok: true, value: [] },
    'projects.reviewer.get': { ok: true, value: { status: 'none' } },
    'profileEdit.read': { ok: true, value: READ },
    'profileEdit.check': harnessCheck,
    'profileEdit.write': { ok: true, value: { status: 'saved', fingerprint: FP2, warning: null } },
  }
})
afterEach(() => {
  vi.useRealTimers()
  cleanup()
  useSessionLogs.setState({ logs: {} })
})

/**
 * Project settings, then "Edit profile…", and the Profile read. From then on the clock is fake (unless
 * `realClock`): the check's debounce (CHECK_DELAY_MS) is the only timer an edit starts, and the whole
 * path — the form and the mocked ipc — runs in this process. Testing Library's waitFor and findBy* do not
 * move vitest's fake clock, so the tests wait with vi.waitFor; the kit's flush waits on real timers.
 */
async function openForm(machine?: string, { realClock = false }: { realClock?: boolean } = {}): Promise<HTMLElement> {
  render(<ProjectSettings project={PROJECT} machine={machine} onClose={() => undefined} />)
  await act(async () => {})
  // The focus on the button first, as a press in a browser puts it there: the window gives it back on closing.
  const button = screen.getByRole('button', { name: 'Edit profile…' })
  button.focus()
  fireEvent.click(button)
  const form = await vi.waitFor(() => screen.getByTestId('edit-profile'))
  await vi.waitFor(() => within(form).getByLabelText('Title'))
  if (!realClock) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], now: new Date('2026-11-16T09:00:00Z') })
  return form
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
const input = (form: HTMLElement, label: string): HTMLInputElement => within(form).getByLabelText(label) as HTMLInputElement
/** Opens the select `label` and chooses `value` (null: Escape, nothing chosen); the values it offered. */
function pick(root: HTMLElement, label: string, value: string | null): string[] {
  const select = within(root).getByLabelText(label)
  fireEvent.click(select)
  const options = screen.getAllByRole('option')
  if (value === null) fireEvent.keyDown(select, { key: 'Escape' })
  else fireEvent.click(options.find((option) => option.getAttribute('data-value') === value)!)
  expect(screen.queryByRole('option')).toBeNull()
  return options.map((option) => option.getAttribute('data-value') ?? '')
}
const calls = (channel: string): unknown[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)
/** The values of the last check: what the form would send. */
const lastCheck = (): Record<string, unknown> => (calls('profileEdit.check').at(-1) as { values: Record<string, unknown> }).values
const save = (form: HTMLElement): HTMLButtonElement => within(form).getByRole('button', { name: 'Save' }) as HTMLButtonElement
/** Moves the clock past the debounce; the check of the last edit has come back then. */
const checked = async (form: HTMLElement): Promise<void> => {
  await advance(CHECK_DELAY_MS)
  expect(form.textContent).not.toContain('Checking with the Harness')
}

describe('Edit profile', () => {
  it('opens with the current value of every field, mode and the Workflow folder shown without an input', async () => {
    const form = await openForm()
    expect(calls('profileEdit.read')).toEqual([{ root: '/repos/shop' }])
    expect(input(form, 'Title').value).toBe('title')
    expect(input(form, 'verify').value).toBe('make check')
    expect(input(form, 'test_one').value).toBe('commands.test_one')
    expect(input(form, 'Ticket path').value).toBe('.scratch/<epic>/issues/NN-*.md')
    for (const [label, field] of [
      ['Epic spec', 'tickets.spec'],
      ['Files section', 'tickets.trail_section'],
      ['Done section', 'tickets.done_section'],
      ['Ticket branch', 'tickets.branch'],
      ['ADR folder', 'docs.adr_dir'],
      ['ADR status label', 'docs.adr_status_label'],
      ['Feature pages', 'docs.feature_pages'],
      ['Glossary', 'docs.context.path'],
      ['State file', 'docs.handoff.path'],
      ['Root', 'worktree.root'],
      ['Base', 'worktree.base'],
      ['Implementer command', 'worktree.implementer'],
      ['Reviewer command', 'worktree.reviewer'],
    ] as const) {
      expect(input(form, label).value, label).toBe(field)
    }
    expect(input(form, 'Review lenses').value).toBe('correctness, tests')
    expect(input(form, 'Ticket lenses').value).toBe('correctness')
    expect(input(form, 'MCP servers').value).toBe('plugin_worfy_qmd')
    expect(input(form, 'Skills allowed').value).toBe('')
    expect(within(form).getByLabelText('Finish').getAttribute('data-value')).toBe('pr-green-ci')
    expect(within(form).getByLabelText('Parallel').getAttribute('data-value')).toBe('worktrees')
    expect(within(form).getByLabelText('Documents').getAttribute('data-value')).toBe('ru')
    expect(within(form).getByLabelText('Attribution').getAttribute('data-value')).toBe('off')
    // No Reports field: bin/profile reads the language of reports from the user's user.json only (worfy-neutral 08).
    expect(within(form).queryByLabelText('Reports')).toBeNull()
    expect(PROFILE_EDIT_FIELDS).not.toContain('language.reports')
    expect(within(form).getByTestId('edit-profile-account').textContent).toBe('shop-bot')
    expect(within(form).getByTestId('edit-profile-name').textContent).toBe('shop')
    // mode and workflow.folder: text with the note, no input to change them.
    expect(within(form).getByTestId('edit-profile-mode').textContent).toBe('full')
    expect(within(form).getByTestId('edit-profile-folder').textContent).toBe('none: the files live in the repository')
    expect(within(form).getAllByText('Changed by moving the workflow files')).toHaveLength(2)
    expect(within(form).queryByLabelText('Mode')).toBeNull()
    expect(within(form).queryByLabelText('Workflow folder')).toBeNull()
    // Nothing edited: nothing to save.
    expect(save(form).disabled).toBe(true)
  })

  it('the model and effort of each agent role show with their value, an absent one as the default, and the choices are those of the draft schema (ticket 182)', async () => {
    const form = await openForm()
    const section = within(form).getByRole('region', { name: 'Agent roles' })
    const shown = Object.fromEntries([...section.querySelectorAll<HTMLElement>('[data-field]')].map((field) => [field.dataset.field, field.querySelector('[role="combobox"]')?.getAttribute('data-value')]))
    expect(shown).toEqual({
      'agents.implementer.model': 'opus',
      'agents.implementer.effort': 'high',
      'agents.reviewer.model': 'sonnet',
      'agents.reviewer.effort': 'medium',
      'agents.scout.model': '',
      'agents.scout.effort': 'low',
      'agents.verifier.model': '',
      'agents.verifier.effort': '',
    })
    expect(within(section).getByLabelText('Verifier model').textContent).toContain('default')
    const { properties } = JSON.parse(readFileSync('harness/profiles/draft.schema.json', 'utf8')).properties.profile.properties.agents as { properties: Record<string, { properties: Record<string, { enum: (string | null)[] }> }> }
    for (const role of ['Implementer', 'Reviewer', 'Scout', 'Verifier']) {
      for (const part of ['model', 'effort']) {
        const choices = pick(section, `${role} ${part}`, null)
        expect(choices, `${role} ${part}`).toEqual(['', ...properties[role.toLowerCase()]!.properties[part]!.enum.filter((one) => one !== null)])
      }
    }
    // What Eco mode does to these fields is said where they stand.
    expect(section.textContent).toContain('Eco mode writes these fields too: turning it on sets sonnet and medium for every role, turning it off clears them all.')
    expect(save(form).disabled).toBe(true)
  })

  it('a role\'s model and effort picked are checked and saved at agents.<role>, the other roles as read; a refusal shows under its field (ticket 182)', async () => {
    const form = await openForm()
    pick(form, 'Verifier model', 'sonnet')
    pick(form, 'Scout effort', '')
    const wanted = { ...VALUES, 'agents.verifier.model': 'sonnet', 'agents.scout.effort': null }
    await checked(form)
    expect(lastCheck()).toEqual(wanted)
    expect(save(form).disabled).toBe(false)
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'invalid', reason: 'refused', issues: [{ path: 'agents.verifier.model', message: 'must be one of "sonnet", "opus", null' }] } }
    await act(async () => {
      fireEvent.click(save(form))
    })
    expect(calls('profileEdit.write')).toEqual([{ root: '/repos/shop', values: wanted, expected: FP }])
    const field = form.querySelector('[data-field="agents.verifier.model"]') as HTMLElement
    expect(within(field).getByRole('alert').textContent).toBe('must be one of "sonnet", "opus", null')
    expect(within(form).getByLabelText('Verifier model').getAttribute('aria-invalid')).toBe('true')
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe('The Harness refused a value: see the field.')
  })

  it('an edit is checked by the Harness; a cleared verify is sent empty, its refusal shows under the field and Save waits', async () => {
    const form = await openForm()
    fireEvent.change(input(form, 'verify'), { target: { value: '' } })
    await checked(form)
    // Empty, not null: null is "no check", which the Harness takes and would write.
    expect(calls('profileEdit.check')).toEqual([{ root: '/repos/shop', values: { ...VALUES, 'commands.verify': '' } }])
    const verify = form.querySelector('[data-field="commands.verify"]') as HTMLElement
    expect(within(verify).getByRole('alert').textContent).toBe('must not be empty')
    expect(input(form, 'verify').getAttribute('aria-invalid')).toBe('true')
    expect(input(form, 'verify').getAttribute('aria-describedby')).toBe(within(verify).getByRole('alert').id)
    expect(save(form).disabled).toBe(true)
  })

  it('an edit is checked once CHECK_DELAY_MS have passed with no other edit: edits closer together give one check, of the last one', async () => {
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await advance(CHECK_DELAY_MS - 1)
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop 2' } })
    await advance(CHECK_DELAY_MS - 1)
    expect(calls('profileEdit.check')).toHaveLength(0)
    expect(form.textContent).toContain('Checking with the Harness')
    await advance(1)
    expect(calls('profileEdit.check')).toHaveLength(1)
    expect(lastCheck().title).toBe('Shop 2')
    expect(form.textContent).not.toContain('Checking with the Harness')
  })

  it('Save writes the edited values with the fingerprint read, and Project settings says it was saved', async () => {
    const form = await openForm()
    fireEvent.change(input(form, 'Ticket path'), { target: { value: 'tickets/NN-*.md' } })
    await checked(form)
    expect(save(form).disabled).toBe(false)
    await act(async () => {
      fireEvent.click(save(form))
    })
    expect(calls('profileEdit.write')).toEqual([{ root: '/repos/shop', values: { ...VALUES, 'tickets.path': 'tickets/NN-*.md' }, expected: FP }])
    expect(screen.queryByTestId('edit-profile')).toBeNull()
    expect(screen.getByTestId('project-settings-profile-saved').textContent).toBe('Profile saved.')
  })

  it('a lens with a comma stays one item when another is typed beside it (worfy-polish ticket 546)', async () => {
    const lenses = ['correctness (races, errors)', 'names, comments', 'tests']
    main.answers['profileEdit.read'] = { ok: true, value: { ...READ, values: { ...VALUES, 'review.lenses': lenses } } }
    const form = await openForm()
    const field = input(form, 'Review lenses')
    expect(field.value).toBe('correctness (races, errors), names, comments, tests')
    fireEvent.change(field, { target: { value: `${field.value}, docs (pages, ADRs)` } })
    await checked(form)
    expect(lastCheck()['review.lenses']).toEqual([...lenses, 'docs (pages, ADRs)'])
    fireEvent.change(field, { target: { value: 'names, comments and more, tests' } })
    await checked(form)
    expect(lastCheck()['review.lenses']).toEqual(['names', 'comments and more', 'tests'])
  })

  it.each([
    ['', []],
    [' , a,, b ,', ['a', 'b']],
    ['a (b, c', ['a (b', 'c']],
    ['a, bc', ['a', 'bc']],
    ['x, a, b , y', ['x', 'a, b', 'y']],
  ])('the items of %j, beside a known «a, b»', (typed, items) => {
    expect(commaItems(typed, ['a, b'])).toEqual(items)
  })

  it.each([
    ['cut at a bracket', ['races (reads', 'writes)', 'tests']],
    ['that together read as another one', ['names', 'comments', 'names, comments']],
    ['with the longer one first', ['names, comments', 'names', 'comments']],
    ['twice the same', ['tests', 'docs', 'tests']],
  ])('items %s stay as they were while one is typed at either end', (_name, known) => {
    const shown = known.join(', ')
    expect(commaItems(shown, known)).toEqual(known)
    expect(commaItems(`${shown}, new (a, b)`, known)).toEqual([...known, 'new (a, b)'])
    expect(commaItems(`new, ${shown}`, known)).toEqual(['new', ...known])
  })

  it('a value the write refuses shows its reason under the field, and nothing closes', async () => {
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'invalid', reason: 'workflow.finish: must be one of', issues: [{ path: 'tickets.path', message: 'must match the pattern "NN"' }] } }
    const form = await openForm()
    fireEvent.change(input(form, 'Ticket path'), { target: { value: 'tickets/*.md' } })
    await checked(form)
    await act(async () => {
      fireEvent.click(save(form))
    })
    const path = form.querySelector('[data-field="tickets.path"]') as HTMLElement
    expect(within(path).getByRole('alert').textContent).toBe('must match the pattern "NN"')
    expect(screen.getByTestId('edit-profile')).toBe(form)
  })

  it('a stranger fingerprint is refused with "The profile changed since you opened it", and the form reads the Profile again', async () => {
    const now: ProfileEditRead = { ...READ, values: { ...VALUES, 'commands.verify': 'make verify' }, fingerprint: FP2 }
    main.answers['profileEdit.read'] = [{ ok: true, value: READ }, { ok: true, value: now }]
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'conflict' } }
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    await act(async () => {
      fireEvent.click(save(form))
    })
    expect(within(form).getByTestId('edit-profile-message').textContent).toContain('The profile changed since you opened it')
    await vi.waitFor(() => expect(input(form, 'verify').value).toBe('make verify'))
    expect(input(form, 'Title').value).toBe('title')
    expect(calls('profileEdit.read')).toHaveLength(2)
    // The next Save goes with the fingerprint read again.
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'saved', fingerprint: FP, warning: null } }
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    await act(async () => {
      fireEvent.click(save(form))
    })
    expect((calls('profileEdit.write')[1] as { expected: string }).expected).toBe(FP2)
  })

  it('the GitHub account changes through the account step, which keeps the current account and sets the finish of the one picked', async () => {
    main.answers['projects.connect.accounts'] = {
      ok: true,
      value: {
        status: 'accounts',
        repos: [{ host: 'github.com', slug: 'shop/shop' }],
        skipped: [],
        selected: 'other',
        accounts: [
          { login: 'other', host: 'github.com', active: true, state: 'success', push: false, finish: 'local-green', reason: 'no push access' },
          { login: 'shop-bot', host: 'github.com', active: false, state: 'success', push: true, finish: 'pr-green-ci', reason: null },
        ],
      },
    }
    const form = await openForm()
    expect(calls('projects.connect.accounts')).toEqual([])
    fireEvent.click(within(form).getByRole('button', { name: 'Change account…' }))
    const group = await vi.waitFor(() => within(form).getByRole('radiogroup', { name: 'GitHub account' }))
    expect(calls('projects.connect.accounts')).toEqual([{ root: '/repos/shop' }])
    // The Profile's account stays picked, not the step's default.
    expect(isTicked(within(group).getByRole('radio', { name: /shop-bot/ }))).toBe(true)
    fireEvent.click(within(group).getByRole('radio', { name: /other/ }))
    await checked(form)
    expect(within(form).getByTestId('edit-profile-account').textContent).toBe('other')
    expect(within(form).getByLabelText('Finish').getAttribute('data-value')).toBe('local-green')
  })

  it('Escape closes Edit profile alone, and the focus goes back to its button', async () => {
    const form = await openForm()
    // The window's own Escape handlers (focus mode, the Canvas) listen above React's root: the key stops at the dialog.
    const window = vi.fn()
    document.addEventListener('keydown', window)
    try {
      fireEvent.keyDown(input(form, 'Title'), { key: 'Escape' })
    } finally {
      document.removeEventListener('keydown', window)
    }
    expect(window).not.toHaveBeenCalled()
    expect(screen.queryByTestId('edit-profile')).toBeNull()
    expect(screen.getByTestId('project-settings')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit profile…' }))
  })

  it('a window of the kit over Project settings: the dialog layer, drawn after it so it is on top, Tab stays in it (worfy-ui-kit ticket 05)', async () => {
    const form = await openForm(undefined, { realClock: true })
    await flush()
    expectKitWindow(form)
    // Base UI puts the portal of a window opened from a window into the portal of the first, after its backdrop.
    const settings = screen.getByTestId('project-settings')
    expect(settings.contains(form)).toBe(false)
    expect(settings.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expectTabStaysIn(form)
  })

  it('Edit profile is the top window: an Esc with the focus fallen to the page closes it alone, the next one closes Project settings', async () => {
    const onClose = vi.fn()
    render(<ProjectSettings project={PROJECT} onClose={onClose} />)
    await act(async () => {})
    const button = screen.getByRole('button', { name: 'Edit profile…' })
    button.focus()
    fireEvent.click(button)
    await within(await screen.findByTestId('edit-profile')).findByLabelText('Title')
    await flush()
    act(() => (document.activeElement as HTMLElement).blur())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await flush()
    expect(screen.queryByTestId('edit-profile')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    act(() => (document.activeElement as HTMLElement).blur())
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a cleared ticket path is sent empty and refused at its field; a cleared optional text field is null', async () => {
    const form = await openForm()
    fireEvent.change(input(form, 'Ticket path'), { target: { value: '' } })
    await checked(form)
    expect(lastCheck()['tickets.path']).toBe('')
    const path = form.querySelector('[data-field="tickets.path"]') as HTMLElement
    expect(within(path).getByRole('alert').textContent).toBe('must match the pattern "NN"')
    expect(save(form).disabled).toBe(true)
    fireEvent.change(input(form, 'Ticket path'), { target: { value: 'tickets/NN-*.md' } })
    fireEvent.change(input(form, 'ADR folder'), { target: { value: '' } })
    await checked(form)
    expect(lastCheck()['docs.adr_dir']).toBeNull()
    expect(save(form).disabled).toBe(false)
  })

  it('a list field the Profile does not have stays absent when left empty; one it has is sent as an empty list', async () => {
    const form = await openForm()
    // skills.allowed is absent: [] would be "no skills", absent is "all of them".
    fireEvent.change(input(form, 'Skills allowed'), { target: { value: 'review' } })
    await checked(form)
    expect(lastCheck()['skills.allowed']).toEqual(['review'])
    fireEvent.change(input(form, 'Skills allowed'), { target: { value: ' , ' } })
    await checked(form)
    expect(lastCheck()['skills.allowed']).toBeNull()
    expect(form.textContent).toContain('No changes yet.')
    fireEvent.change(input(form, 'MCP servers'), { target: { value: '' } })
    await checked(form)
    expect(lastCheck()['mcp.allowed']).toEqual([])
  })

  it('Save is off while the write runs: no second write, and neither Escape nor a mousedown closes the form until it ends', async () => {
    const write = later()
    main.answers['profileEdit.write'] = write.answer
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    await act(async () => {
      fireEvent.click(save(form))
    })
    const saving = within(form).getByRole('button', { name: 'Saving…' }) as HTMLButtonElement
    expect(saving.disabled).toBe(true)
    await act(async () => {
      fireEvent.click(saving)
    })
    expect(calls('profileEdit.write')).toHaveLength(1)
    expect(input(form, 'Title').disabled).toBe(true)
    fireEvent.keyDown(input(form, 'Title'), { key: 'Escape' })
    // Neither closed nor asked: the edits are being written.
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.mouseDown(input(form, 'Title'))
    fireEvent.mouseDown(form.parentElement as HTMLElement)
    expect(screen.getByTestId('edit-profile')).toBe(form)
    await act(async () => {
      write.settle({ ok: true, value: { status: 'saved', fingerprint: FP2, warning: null } })
    })
    expect(screen.queryByTestId('edit-profile')).toBeNull()
  })

  it('a mousedown inside the form keeps it open; one on the backdrop closes it', async () => {
    const form = await openForm()
    fireEvent.mouseDown(input(form, 'Title'))
    fireEvent.mouseDown(form)
    expect(screen.getByTestId('edit-profile')).toBe(form)
    fireEvent.mouseDown(form.parentElement as HTMLElement)
    expect(screen.queryByTestId('edit-profile')).toBeNull()
  })

  // worfy-polish ticket 374: what the person typed is not lost by a press or a key.
  describe('closing with unsaved edits', () => {
    const question = (): HTMLElement | null => screen.queryByRole('alertdialog', { name: 'Close without saving your edits?' })
    async function openEdited(): Promise<HTMLElement> {
      const form = await openForm()
      input(form, 'verify').focus()
      fireEvent.change(input(form, 'verify'), { target: { value: 'pnpm verify --all' } })
      await checked(form)
      return form
    }

    it('a press on the backdrop neither closes the form nor asks', async () => {
      const form = await openEdited()
      fireEvent.mouseDown(form.parentElement as HTMLElement)
      expect(screen.getByTestId('edit-profile')).toBe(form)
      expect(question()).toBeNull()
      expect(input(form, 'verify').value).toBe('pnpm verify --all')
      // The edit taken back: nothing to lose, so the press closes it again.
      fireEvent.change(input(form, 'verify'), { target: { value: 'make check' } })
      await checked(form)
      fireEvent.mouseDown(form.parentElement as HTMLElement)
      expect(screen.queryByTestId('edit-profile')).toBeNull()
    })

    it('Escape asks once; "Keep editing", and Escape at the question, go back to the field with the edits', async () => {
      const form = await openEdited()
      for (const back of [() => fireEvent.click(within(form).getByRole('button', { name: 'Keep editing' })), () => fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })]) {
        fireEvent.keyDown(input(form, 'verify'), { key: 'Escape' })
        expect(question()).not.toBeNull()
        expect(document.activeElement).toBe(within(form).getByRole('button', { name: 'Keep editing' }))
        back()
        expect(question()).toBeNull()
        expect(screen.getByTestId('edit-profile')).toBe(form)
        expect(input(form, 'verify').value).toBe('pnpm verify --all')
        expect(document.activeElement).toBe(input(form, 'verify'))
      }
      expect(save(form).disabled).toBe(false)
    })

    it('Cancel asks too, and only "Discard edits" closes the form, with nothing written', async () => {
      const form = await openEdited()
      const cancel = within(form).getByRole('button', { name: 'Cancel' })
      cancel.focus()
      fireEvent.click(cancel)
      expect(question()).not.toBeNull()
      fireEvent.click(within(form).getByRole('button', { name: 'Keep editing' }))
      // The button that asked was drawn again: the focus is on it, not lost to the page.
      expect(document.activeElement).toBe(within(form).getByRole('button', { name: 'Cancel' }))
      fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
      fireEvent.click(within(form).getByRole('button', { name: 'Discard edits' }))
      expect(screen.queryByTestId('edit-profile')).toBeNull()
      expect(calls('profileEdit.write')).toEqual([])
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit profile…' }))
    })

    it('asked with the focus fallen to the page, "Keep editing" leaves the focus on Cancel, in the window', async () => {
      const form = await openEdited()
      act(() => (document.activeElement as HTMLElement).blur())
      fireEvent.keyDown(document.body, { key: 'Escape' })
      fireEvent.click(within(form).getByRole('button', { name: 'Keep editing' }))
      expect(document.activeElement).toBe(within(form).getByRole('button', { name: 'Cancel' }))
    })

    it('an edit made while the question stands is an answer: the form goes on', async () => {
      const form = await openEdited()
      fireEvent.keyDown(input(form, 'verify'), { key: 'Escape' })
      act(() => input(form, 'Title').focus())
      fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
      expect(question()).toBeNull()
      expect(document.activeElement).toBe(input(form, 'Title'))
      await checked(form)
      expect(save(form).disabled).toBe(false)
    })

    it.each([
      ['"Keep editing"', () => fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))],
      ['Escape', () => fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })],
    ])('%s goes back to the form also when a refused Save has the Profile read again meanwhile (worfy-polish 397)', async (_what, back) => {
      const again = later()
      const form = await openEdited()
      main.answers['profileEdit.write'] = { ok: true, value: { status: 'conflict' } }
      main.answers['profileEdit.read'] = again.answer
      await act(async () => {
        fireEvent.click(save(form))
      })
      fireEvent.keyDown(input(form, 'verify'), { key: 'Escape' })
      expect(question()).not.toBeNull()
      // The form shows the Profile as it is now: there are no edits any more.
      await act(async () => {
        again.settle({ ok: true, value: { ...READ, fingerprint: FP2 } })
      })
      expect(input(form, 'verify').value).toBe('make check')
      back()
      expect(question()).toBeNull()
      expect(screen.getByTestId('edit-profile')).toBe(form)
      expect(within(form).getByTestId('edit-profile-message').textContent).toContain('The profile changed since you opened it')
    })

    it('without edits Cancel closes at once', async () => {
      const form = await openForm()
      fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByTestId('edit-profile')).toBeNull()
    })
  })

  // The answer of "Build" comes after the press: Project settings must not close with the form opened meanwhile.
  it('"Build" of the team reviewer that answers while the form is open leaves both windows and the edits', async () => {
    const build = later()
    main.answers['projects.reviewer.build'] = build.answer
    const onClose = vi.fn()
    render(<ProjectSettings project={PROJECT} onClose={onClose} />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Build' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile…' }))
    const form = await vi.waitFor(() => screen.getByTestId('edit-profile'))
    await vi.waitFor(() => within(form).getByLabelText('Title'))
    // The edit's check waits on the fake clock: on the real one it would come during a later test.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop 2' } })
    await act(async () => {
      build.settle({ ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } })
    })
    expect(onClose).not.toHaveBeenCalled()
    expect(input(form, 'Title').value).toBe('Shop 2')
    expect(screen.getByTestId('team-reviewer').textContent).toContain('The Session has started on the Canvas.')
  })

  // worfy-polish ticket 374: a Profile without `mcp.allowed` gives its Sessions the default servers, and the field says so.
  describe('MCP servers and the default list', () => {
    const DEFAULTS = 'plugin_worfy_qmd, worfy-canvas'
    const withServers = (servers: unknown): void => {
      main.answers['profileEdit.read'] = { ok: true, value: { ...READ, values: { ...VALUES, 'mcp.allowed': servers } } }
    }
    const missing = (): HTMLElement | null => screen.queryByTestId('edit-profile-missing-servers')
    const written = (): unknown => (calls('profileEdit.write').at(-1) as { values: Record<string, unknown> }).values['mcp.allowed']
    async function saved(form: HTMLElement): Promise<void> {
      await act(async () => {
        fireEvent.click(save(form))
      })
    }

    it('a Profile with no list shows the default servers; a name typed after them is saved with them', async () => {
      withServers(null)
      const form = await openForm()
      const field = input(form, 'MCP servers')
      expect(field.value).toBe(DEFAULTS)
      expect(missing()).toBeNull()
      expect(form.textContent).toContain('No changes yet.')
      fireEvent.change(field, { target: { value: `${field.value}, claude.ai Slack` } })
      await checked(form)
      await saved(form)
      expect(written()).toEqual(['plugin_worfy_qmd', 'worfy-canvas', 'claude.ai Slack'])
    })

    it('Save of another field leaves an absent list absent, also after the field was typed in and put back', async () => {
      withServers(null)
      const form = await openForm()
      fireEvent.change(input(form, 'MCP servers'), { target: { value: `${DEFAULTS}, x` } })
      fireEvent.change(input(form, 'MCP servers'), { target: { value: DEFAULTS } })
      await checked(form)
      expect(form.textContent).toContain('No changes yet.')
      fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
      await checked(form)
      await saved(form)
      expect(calls('profileEdit.write')).toEqual([{ root: '/repos/shop', values: { ...VALUES, 'mcp.allowed': null, title: 'Shop' }, expected: FP }])
    })

    it('the default servers cleared from the field are "none", not the default again', async () => {
      withServers(null)
      const form = await openForm()
      fireEvent.change(input(form, 'MCP servers'), { target: { value: '' } })
      await checked(form)
      expect(lastCheck()['mcp.allowed']).toEqual([])
      expect(missing()).not.toBeNull()
    })

    it('a saved list without the default servers says what the Sessions lack, and the button puts them into the field only', async () => {
      withServers(['claude.ai Slack'])
      const form = await openForm()
      expect(missing()?.textContent).toContain('Without plugin_worfy_qmd and worfy-canvas new Sessions of this Project have no search of ADRs, lessons and Tickets and no Canvas tools.')
      expect(form.textContent).toContain('No changes yet.')
      const add = within(missing() as HTMLElement).getByRole('button', { name: 'Add to the list' })
      add.focus()
      fireEvent.click(add)
      expect(input(form, 'MCP servers').value).toBe('claude.ai Slack, plugin_worfy_qmd, worfy-canvas')
      expect(document.activeElement).toBe(input(form, 'MCP servers'))
      expect(missing()).toBeNull()
      expect(calls('profileEdit.write')).toEqual([])
      await checked(form)
      await saved(form)
      expect(written()).toEqual(['claude.ai Slack', 'plugin_worfy_qmd', 'worfy-canvas'])
    })

    it('names only the server that is missing; a list with both has no such line', async () => {
      withServers(['worfy-canvas', 'claude.ai Slack'])
      const form = await openForm()
      expect(missing()?.textContent).toContain('Without plugin_worfy_qmd new Sessions of this Project have no search of ADRs, lessons and Tickets.')
      expect(missing()?.textContent).not.toContain('Canvas')
      fireEvent.change(input(form, 'MCP servers'), { target: { value: 'claude.ai Slack, worfy-canvas, plugin_worfy_qmd' } })
      await checked(form)
      expect(missing()).toBeNull()
      cleanup()
      withServers(['claude.ai Slack', 'worfy-canvas', 'plugin_worfy_qmd'])
      vi.useRealTimers()
      await openForm()
      expect(missing()).toBeNull()
    })

    it('a form without Save says what is missing and has no button', async () => {
      main.readOnly = 'Shared read-only'
      withServers(['worfy-canvas'])
      await openForm()
      expect(missing()?.textContent).toContain('Without plugin_worfy_qmd')
      expect(within(missing() as HTMLElement).queryByRole('button')).toBeNull()
    })
  })

  it('a Project shared read-only shows the form without Save, and its fields cannot be changed', async () => {
    main.readOnly = 'shared read-only by pc-1'
    const form = await openForm()
    expect(within(form).queryByRole('button', { name: 'Save' })).toBeNull()
    expect(within(form).getByRole('button', { name: 'Close' })).toBeTruthy()
    expect(within(form).getByTestId('edit-profile-read-only').textContent).toBe('shared read-only by pc-1')
    expect(input(form, 'Title').disabled).toBe(true)
    expect(within(form).queryByRole('button', { name: 'Change account…' })).toBeNull()
  })

  it('a Project of a Linked machine is read from that machine and shown without Save: its Profile is written only there', async () => {
    const form = await openForm('pc-1')
    expect(main.calls.filter((call) => call.channel === 'profileEdit.read').map((call) => call.machine)).toEqual(['pc-1'])
    expect(within(form).queryByRole('button', { name: 'Save' })).toBeNull()
    expect(within(form).getByTestId('edit-profile-read-only').textContent).toContain('Linked machine')
    expect(input(form, 'Title').disabled).toBe(true)
  })

  it('loading the accounts changes nothing: gh signed out keeps the account and the finish, and Save waits while they load', async () => {
    const accounts = later()
    main.answers['projects.connect.accounts'] = accounts.answer
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    expect(save(form).disabled).toBe(false)
    fireEvent.click(within(form).getByRole('button', { name: 'Change account…' }))
    // From the first moment of the read, not from its answer.
    expect(save(form).disabled).toBe(true)
    await act(async () => {
      accounts.settle({ ok: true, value: { ...ACCOUNTS, accounts: [], selected: null } })
    })
    const group = await vi.waitFor(() => within(form).getByRole('radiogroup', { name: 'GitHub account' }))
    // The row marked is the account as written: gh does not list it, so none, not "No account".
    expect(isTicked(within(group).getByRole('radio', { name: /No account/ }))).toBe(false)
    expect(within(form).getByTestId('edit-profile-account').textContent).toBe('shop-bot')
    expect(within(form).getByLabelText('Finish').getAttribute('data-value')).toBe('pr-green-ci')
    expect(calls('profileEdit.check')).toHaveLength(1)
    expect(save(form).disabled).toBe(false)
  })

  it('a refused fingerprint closes the account step, and Save works again on the Profile read again', async () => {
    main.answers['projects.connect.accounts'] = { ok: true, value: { ...ACCOUNTS, accounts: [], selected: null } }
    main.answers['profileEdit.read'] = [{ ok: true, value: READ }, { ok: true, value: { ...READ, fingerprint: FP2 } }]
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'conflict' } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Change account…' }))
    await vi.waitFor(() => within(form).getByRole('radiogroup', { name: 'GitHub account' }))
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    await act(async () => {
      fireEvent.click(save(form))
    })
    await vi.waitFor(() => expect(calls('profileEdit.read')).toHaveLength(2))
    expect(within(form).queryByRole('radiogroup', { name: 'GitHub account' })).toBeNull()
    expect(within(form).getByRole('button', { name: 'Change account…' })).toBeTruthy()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    expect(save(form).disabled).toBe(false)
  })

  it('Move to Silent mode: the confirmation says what moves, the move sends the fingerprint of mode and folder, and the form reads the Profile again', async () => {
    main.answers['profileEdit.read'] = [{ ok: true, value: READ }, { ok: true, value: SILENT_READ }]
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'moved', mode: 'silent', folder: '/work/shop-workflow', files: 12, warning: null, ignored: [], recovered: null, qmd: [] } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('move out of the repository /repos/shop into the default Workflow folder beside the profile')
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('lessons kept in the repository')
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('the Product Session folder')
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('So do a folder behind the main branch and unsaved edits of an Epic.')
    expect(within(form).getByTestId('move-workflow-summary').textContent).not.toContain('nothing is pushed')
    fireEvent.change(within(form).getByTestId('move-workflow-folder'), { target: { value: '/work/shop-workflow' } })
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('into the Workflow folder /work/shop-workflow:')
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(calls('profileEdit.move')).toEqual([{ root: '/repos/shop', to: 'silent', folder: '/work/shop-workflow', expected: FIXED_FP }])
    await vi.waitFor(() => expect(within(form).getByTestId('edit-profile-mode').textContent).toBe('silent'))
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe('Moved to Silent mode: 12 files, committed in the repository and in the Workflow folder.')
    expect(within(form).getByTestId('edit-profile-folder').textContent).toBe('/work/shop-workflow')
    expect(within(form).getByRole('button', { name: 'Move to Full mode…' })).toBeTruthy()
  })

  describe('Move to Silent mode of a Profile that says attribution "on" (worfy-polish ticket 546)', () => {
    const ON: ProfileEditRead = { ...READ, values: { ...VALUES, attribution: 'on' } } as ProfileEditRead
    const moved = (lines?: object): Answer => ({ ok: true, value: { status: 'moved', mode: 'silent', folder: '/h/shop', files: 2, warning: null, ignored: [], recovered: null, qmd: [], ...(lines === undefined ? {} : { attributionLines: lines }) } })
    const open = async (): Promise<HTMLElement> => {
      const form = await openForm()
      fireEvent.click(within(form).getByRole('button', { name: /^Move to/u }))
      return form
    }
    const run = async (form: HTMLElement): Promise<void> => {
      await act(async () => {
        fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
      })
    }

    it('the confirmation says that the lines stay and offers to turn them off; left alone, nothing is asked for and the answer says it again', async () => {
      main.answers['profileEdit.read'] = [{ ok: true, value: ON }]
      main.answers['profileEdit.move'] = moved({ on: true, problem: null })
      const form = await open()
      expect(within(form).getByTestId('move-workflow-attribution').textContent).toContain('This Profile sets Attribution to on, so commits and pull requests go on carrying the Claude attribution lines in Silent mode too.')
      expect(isTicked(within(form).getByRole('checkbox', { name: 'Turn the lines off' }))).toBe(false)
      await run(form)
      expect(calls('profileEdit.move')).toEqual([{ root: '/repos/shop', to: 'silent', folder: null, expected: FIXED_FP }])
      await vi.waitFor(() => expect(within(form).getByTestId('edit-profile-message').textContent).toContain('Commits and pull requests still carry the Claude attribution lines: Attribution of this Profile is on.'))
    })

    it('ticked, the move turns them off', async () => {
      main.answers['profileEdit.read'] = [{ ok: true, value: ON }]
      main.answers['profileEdit.move'] = moved({ on: false, problem: null })
      const form = await open()
      fireEvent.click(within(form).getByRole('checkbox', { name: 'Turn the lines off' }))
      await run(form)
      expect(calls('profileEdit.move')).toEqual([{ root: '/repos/shop', to: 'silent', folder: null, expected: FIXED_FP, attribution: 'off' }])
      await vi.waitFor(() => expect(within(form).getByTestId('edit-profile-message').textContent).toContain('The Claude attribution lines are off now.'))
    })

    it('a write that failed is said with its reason', async () => {
      main.answers['profileEdit.read'] = [{ ok: true, value: ON }]
      main.answers['profileEdit.move'] = moved({ on: true, problem: 'disk full' })
      const form = await open()
      await run(form)
      await vi.waitFor(() => expect(within(form).getByTestId('edit-profile-message').textContent).toContain('The Claude attribution lines could not be turned off (disk full): set Attribution to off in this form.'))
    })

    it('Cancel takes the choice back: the confirmation opens again with the lines left on', async () => {
      main.answers['profileEdit.read'] = [{ ok: true, value: ON }]
      const form = await open()
      const box = (): HTMLElement => within(form).getByRole('checkbox', { name: 'Turn the lines off' })
      fireEvent.click(box())
      expect(isTicked(box())).toBe(true)
      fireEvent.click(within(within(form).getByTestId('move-workflow')).getByRole('button', { name: 'Cancel' }))
      expect(within(form).queryByTestId('move-workflow-attribution')).toBeNull()
      fireEvent.click(within(form).getByRole('button', { name: /^Move to/u }))
      expect(isTicked(box())).toBe(false)
    })

    it.each([
      ['off, to Silent mode', READ],
      ['absent, to Silent mode', { ...READ, values: { ...VALUES, attribution: null } } as ProfileEditRead],
      ['on, to Full mode', { ...ON, fixed: { mode: 'silent', 'workflow.folder': '/w' } } as ProfileEditRead],
    ])('attribution %s: no question', async (_what, value) => {
      main.answers['profileEdit.read'] = [{ ok: true, value }]
      const form = await open()
      expect(within(form).queryByTestId('move-workflow-attribution')).toBeNull()
    })
  })

  it('Move to Full mode: the confirmation says when the Tickets show, and the answer names the main branch that lacks the commit', async () => {
    main.answers['profileEdit.read'] = [{ ok: true, value: SILENT_READ }, { ok: true, value: READ }]
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'moved', mode: 'full', folder: null, files: 12, warning: null, ignored: [], recovered: null, qmd: [], notInMain: { branch: 'dev', main: 'origin/main' } } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Full mode…' }))
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('worfy shows the Tickets once that commit is in the main branch; nothing is pushed for you.')
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    await vi.waitFor(() => expect(within(form).getByTestId('edit-profile-mode').textContent).toBe('full'))
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe(
      'Moved to Full mode: 12 files, committed in the repository and in the Workflow folder. worfy shows the Tickets from origin/main, which does not have this commit yet: it is on the branch dev of the repository. The Tickets appear once it is in origin/main.',
    )
  })

  it('an empty Workflow folder moves to the default one, and a relative one is refused before main is asked', async () => {
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'moved', mode: 'silent', folder: '/h/projects/shop/workflow', files: 1, warning: null, ignored: [], recovered: null, qmd: [] } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    fireEvent.change(within(form).getByTestId('move-workflow-folder'), { target: { value: 'relative/folder' } })
    expect(within(form).getByText('The Workflow folder must be an absolute path.')).toBeTruthy()
    expect((within(form).getByRole('button', { name: 'Move files' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(within(form).getByTestId('move-workflow-folder'), { target: { value: '' } })
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(calls('profileEdit.move')).toEqual([{ root: '/repos/shop', to: 'silent', folder: null, expected: FIXED_FP }])
  })

  it('a refused move shows the reason and leaves the mode as it was', async () => {
    main.answers['profileEdit.read'] = { ok: true, value: SILENT_READ }
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'refused', reason: 'the repository has uncommitted changes: commit or stash them first — nothing moved' } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Full mode…' }))
    expect(within(form).getByTestId('move-workflow-summary').textContent).toContain('from the Workflow folder /work/shop-workflow back into the repository /repos/shop')
    expect(within(form).queryByTestId('move-workflow-folder')).toBeNull()
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(calls('profileEdit.move')).toEqual([{ root: '/repos/shop', to: 'full', folder: null, expected: SILENT_READ.available ? SILENT_READ.fixedFingerprint : '' }])
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe('Not moved: the repository has uncommitted changes: commit or stash them first — nothing moved')
    expect(within(form).getByTestId('edit-profile-mode').textContent).toBe('silent')
    // The move may have put an earlier one back before it was refused.
    expect(calls('profileEdit.read')).toHaveLength(2)
  })

  it('while main moves the form says so and the button waits; a conflict reads the Profile again, busy asks to move again', async () => {
    const answer = later()
    main.answers['profileEdit.move'] = answer.answer as never
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    act(() => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(screen.getByText('Moving the workflow files…')).toBeTruthy()
    expect((within(form).getByRole('button', { name: 'Moving…' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(form, { key: 'Escape' })
    // The last Cancel is the form's own; the one before it is the move's.
    fireEvent.click(within(form).getAllByRole('button', { name: 'Cancel' }).at(-1)!)
    fireEvent.mouseDown(form.parentElement as HTMLElement)
    expect(screen.queryByTestId('edit-profile')).toBe(form)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await act(async () => {
      answer.settle({ ok: true, value: { status: 'conflict' } })
    })
    await vi.waitFor(() => expect(calls('profileEdit.read')).toHaveLength(2))
    expect(screen.queryByText('Moving the workflow files…')).toBeNull()
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe(PROFILE_CHANGED)

    main.answers['profileEdit.move'] = { ok: true, value: { status: 'busy' } }
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe('Another change of this profile is being written. Move again in a moment.')
  })

  it('a failed move whose rollback left something says what is left, and the form reads the Profile again', async () => {
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'failed', reason: 'the commit in the Workflow folder failed', left: ['the repository: git reset --keep 1234567'] } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe(
      'The move failed and was not fully rolled back: the commit in the Workflow folder failed. Put right by hand: the repository: git reset --keep 1234567',
    )
    await vi.waitFor(() => expect(calls('profileEdit.read')).toHaveLength(2))
  })

  it.each([
    ['cut off inside git', false, true, { ok: true, value: { status: 'refused', reason: 'the move was interrupted' } }, 'Not moved: the move was interrupted'],
    ['stopped at its time limit', false, true, { ok: false, error: 'bin/profile-set --move failed (stopped by SIGKILL)' }, 'stopped by SIGKILL'],
    ['refused after it had put an earlier one back', true, false, { ok: true, value: { status: 'refused', reason: 'the project is already in Full mode — nothing moved' } }, 'already in Full mode'],
  ] as const)('a move %s: the form reads the Profile again and says whether one is left half-way', async (_what, before, after, answer, said) => {
    main.answers['profileEdit.read'] = [{ ok: true, value: { ...READ, interrupted: before } }, { ok: true, value: { ...READ, interrupted: after } }]
    main.answers['profileEdit.move'] = answer
    const form = await openForm()
    expect(within(form).queryByTestId('move-workflow-interrupted') !== null).toBe(before)
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    await vi.waitFor(() => expect(within(form).queryByTestId('move-workflow-interrupted') !== null).toBe(after))
    expect(within(form).getByTestId('edit-profile-message').textContent).toContain(said)
  })

  /** What is closed while a move runs or the Profile is read: a field, a choice, a list, and what starts a change. */
  const closed = (form: HTMLElement): Record<string, boolean> => {
    const off = (element: HTMLElement | null): boolean => element === null || (element as HTMLButtonElement).disabled
    return {
      title: input(form, 'Title').disabled,
      finish: input(form, 'Finish').disabled,
      lenses: input(form, 'Review lenses').disabled,
      account: off(within(form).queryByRole('button', { name: 'Change account…' })),
      save: save(form).disabled,
      move: off(within(form).queryByRole('button', { name: /^Move/u })),
    }
  }
  const all = (value: boolean): Record<string, boolean> => ({ title: value, finish: value, lenses: value, account: value, save: value, move: value })

  it.each([
    ['refused', { ok: true, value: { status: 'refused', reason: 'nothing moved' } }],
    ['stopped at its time limit', { ok: false, error: 'stopped by SIGKILL' }],
  ] as const)('after a move %s the fields stay closed until the Profile has been read again (worfy-polish 508)', async (_what, answer) => {
    const again = later()
    let reads = 0
    main.answers['profileEdit.read'] = () => (++reads === 1 ? { ok: true, value: READ } : again.answer())
    main.answers['profileEdit.move'] = answer
    const form = await openForm()
    expect(closed(form)).toEqual({ ...all(false), save: true })
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(reads).toBe(2)
    expect(closed(form)).toEqual(all(true))
    await act(async () => {
      again.settle({ ok: true, value: { ...READ, values: { ...VALUES, title: 'read again' }, fingerprint: FP2 } })
    })
    expect(input(form, 'Title').value).toBe('read again')
    expect(closed(form)).toEqual({ ...all(false), save: true })
  })

  it('after a Save refused for a changed Profile the fields stay closed until it has been read again (worfy-polish 508)', async () => {
    const again = later()
    let reads = 0
    main.answers['profileEdit.read'] = () => (++reads === 1 ? { ok: true, value: READ } : again.answer())
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'conflict' } }
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    await act(async () => {
      fireEvent.click(save(form))
    })
    expect(reads).toBe(2)
    expect(closed(form)).toEqual(all(true))
    await act(async () => {
      again.settle({ ok: true, value: { ...READ, fingerprint: FP2 } })
    })
    expect(closed(form)).toEqual({ ...all(false), save: true })
  })

  it.each([
    ['fails', { ok: false, error: 'the Harness did not answer' }, 'the Harness did not answer'],
    ['finds no Profile to edit', { ok: true, value: { available: false, reason: 'its profile.json is damaged' } }, 'its profile.json is damaged'],
  ] as const)('a second read that %s keeps the form with the reason above it, until a read that succeeds (worfy-polish 508)', async (_what, second, reason) => {
    main.answers['profileEdit.read'] = [{ ok: true, value: READ }, second, { ok: true, value: SILENT_READ }]
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'refused', reason: 'nothing moved' } }
    const form = await openForm()
    expect(within(form).queryByTestId('edit-profile-stale')).toBeNull()
    const move = async (): Promise<void> => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
      await act(async () => {
        fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
      })
    }
    await move()
    const stale = within(form).getByTestId('edit-profile-stale')
    expect(stale.textContent).toBe(`The profile could not be read again, so the form shows what it had read before: ${reason}`)
    expect(stale.getAttribute('role')).toBe('alert')
    expect(stale.compareDocumentPosition(input(form, 'Title')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(form).queryByTestId('edit-profile-failed')).toBeNull()
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe('Not moved: nothing moved')
    expect(input(form, 'Title').value).toBe('title')
    expect(closed(form)).toEqual({ ...all(false), save: true })
    await move()
    expect(within(form).queryByTestId('edit-profile-stale')).toBeNull()
    expect(within(form).getByTestId('edit-profile-mode').textContent).toBe('silent')
  })

  it('a changed Profile that cannot be read again keeps the edits, does not say it is shown, and the next Save reads it (worfy-polish 508)', async () => {
    main.answers['profileEdit.read'] = [{ ok: true, value: READ }, { ok: false, error: 'the Harness did not answer' }, { ok: true, value: { ...READ, fingerprint: FP2 } }]
    main.answers['profileEdit.write'] = { ok: true, value: { status: 'conflict' } }
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    const press = (): Promise<void> =>
      act(async () => {
        fireEvent.click(save(form))
      })
    await press()
    expect(within(form).getByTestId('edit-profile-stale').textContent).toContain('the Harness did not answer')
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe('The profile changed since you opened it.')
    expect(input(form, 'Title').value).toBe('Shop')
    expect(save(form).disabled).toBe(false)
    await press()
    expect(within(form).queryByTestId('edit-profile-stale')).toBeNull()
    expect(within(form).getByTestId('edit-profile-message').textContent).toBe(PROFILE_CHANGED)
    expect(input(form, 'Title').value).toBe('title')
  })

  it('a Product Session opened while the files moved is named, to be opened again', async () => {
    main.answers['profileEdit.move'] = { ok: true, value: { status: 'moved', mode: 'silent', folder: '/work/shop-workflow', files: 2, warning: null, ignored: [], recovered: null, qmd: [], productOpened: true } }
    const form = await openForm()
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    expect(within(form).getByTestId('edit-profile-message').textContent).toContain('A Product Session was opened while the files moved and may still write to the old folder: close it and open it again.')
  })

  it('a move names a rolled-back earlier move, the ignored files and the qmd collections that still index the old place', async () => {
    main.answers['profileEdit.read'] = [{ ok: true, value: { ...READ, interrupted: true } }, { ok: true, value: SILENT_READ }]
    main.answers['profileEdit.move'] = {
      ok: true,
      value: { status: 'moved', mode: 'silent', folder: '/work/shop-workflow', files: 3, warning: null, ignored: ['docs/adr/a.png'], recovered: 'rolled-back', qmd: ['shop-docs', 'shop-tickets'] },
    }
    const form = await openForm()
    expect(within(form).getByTestId('move-workflow-interrupted').textContent).toContain('The next move rolls it back first')
    fireEvent.click(within(form).getByRole('button', { name: 'Move to Silent mode…' }))
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Move files' }))
    })
    const text = within(form).getByTestId('edit-profile-message').textContent ?? ''
    expect(text).toContain('A move stopped half-way before was rolled back first.')
    expect(text).toContain('1 file is ignored by the .gitignore at the new place and committed all the same: docs/adr/a.png.')
    expect(text).toContain('The qmd collections shop-docs, shop-tickets still index the old place')
    await vi.waitFor(() => expect(within(form).queryByTestId('move-workflow-interrupted')).toBeNull())
  })

  it('a Silent Project of several repositories gets no move to Full mode, one of a single repository does', async () => {
    main.answers['profileEdit.read'] = { ok: true, value: { ...SILENT_READ, severalRepos: true } }
    const form = await openForm()
    expect(within(form).queryByRole('button', { name: 'Move to Full mode…' })).toBeNull()
    expect(within(form).getByTestId('move-workflow').textContent).toContain('A Project of several repositories stays in Silent mode')
    cleanup()
    main.answers['profileEdit.read'] = { ok: true, value: SILENT_READ }
    const single = await openForm()
    expect(within(single).getByRole('button', { name: 'Move to Full mode…' })).toBeTruthy()
  })

  it('the move waits while the form has unsaved edits, and a Project of a Linked machine has no move', async () => {
    const form = await openForm()
    fireEvent.change(input(form, 'Title'), { target: { value: 'Shop' } })
    await checked(form)
    expect((within(form).getByRole('button', { name: 'Move to Silent mode…' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(form).getByText('Save or cancel your edits first: the move reads the profile again.')).toBeTruthy()
    cleanup()
    const linked = await openForm('m-2')
    expect(within(linked).queryByTestId('move-workflow')).toBeNull()
  })

  it('a Harness without the general --field shows why, and no form', async () => {
    main.answers['profileEdit.read'] = { ok: true, value: { available: false, reason: "this Harness's bin/profile-set does not write these Profile fields; update the Harness" } }
    render(<ProjectSettings project={PROJECT} onClose={() => undefined} />)
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile…' }))
    expect((await screen.findByTestId('edit-profile-failed')).textContent).toContain('update the Harness')
    expect(screen.queryByLabelText('Title')).toBeNull()
  })

  describe('the fields of the merge condition (worfy-profile-proposal ticket 01)', () => {
    /** What `bin/profile-set --check` says of a `workflow.ci_check` without a visible character (the draft schema's pattern). */
    const CI_CHECK_REFUSED = String.raw`must match the pattern "^[^\\r\\n]*\\S[^\\r\\n]*$"`
    const MERGE_VALUES = {
      'workflow.merge': 'orchestrator',
      'workflow.ci': 'batch',
      'workflow.ci_check': 'ci-ok',
      'workflow.ci_batch_run': 'gh workflow run ci.yml --ref $ref',
      'tickets.root': '.scratch/',
    }
    const READ_MERGE: ProfileEditRead = { ...READ, values: { ...VALUES, ...MERGE_VALUES } }

    it('the Merge section shows its five fields with the values read, CI is a choice of pr, batch and the default, and agents are told off', async () => {
      main.answers['profileEdit.read'] = { ok: true, value: READ_MERGE }
      const form = await openForm()
      const section = within(form).getByRole('region', { name: 'Merge' })
      for (const [label, value] of [
        ['Merged by', 'orchestrator'],
        ['CI check', 'ci-ok'],
        ['Batch CI command', 'gh workflow run ci.yml --ref $ref'],
        ['Tickets root', '.scratch/'],
      ] as const) {
        expect((within(section).getByLabelText(label) as HTMLInputElement).value, label).toBe(value)
      }
      expect(within(section).getByLabelText('CI').getAttribute('data-value')).toBe('batch')
      expect(pick(section, 'CI', null)).toEqual(['', 'pr', 'batch'])
      const shown = [...section.querySelectorAll<HTMLElement>('[data-field]')].map((field) => field.dataset.field)
      expect(shown).toEqual(['workflow.merge', 'workflow.ci', 'workflow.ci_check', 'workflow.ci_batch_run', 'tickets.root'])
      expect(section.textContent).toContain('Agents cannot change these fields.')
      // The base of a worktree stays among the worktree fields.
      expect(within(within(form).getByRole('region', { name: 'Worktrees' })).getByLabelText('Base')).toBeTruthy()
      expect(save(form).disabled).toBe(true)
    })

    it('CI picked and the default are checked and saved as the other fields are; the default is null', async () => {
      main.answers['profileEdit.read'] = { ok: true, value: READ_MERGE }
      const form = await openForm()
      pick(form, 'CI', 'pr')
      await checked(form)
      expect(lastCheck()).toEqual({ ...VALUES, ...MERGE_VALUES, 'workflow.ci': 'pr' })
      pick(form, 'CI', '')
      fireEvent.change(input(form, 'CI check'), { target: { value: 'checks-ok' } })
      await checked(form)
      const wanted = { ...VALUES, ...MERGE_VALUES, 'workflow.ci': null, 'workflow.ci_check': 'checks-ok' }
      expect(lastCheck()).toEqual(wanted)
      await act(async () => {
        fireEvent.click(save(form))
      })
      expect(calls('profileEdit.write')).toEqual([{ root: '/repos/shop', values: wanted, expected: FP }])
    })

    it('a CI check of spaces only is refused under its field, and Save is off', async () => {
      main.answers['profileEdit.read'] = { ok: true, value: READ_MERGE }
      main.answers['profileEdit.check'] = (given) => {
        const answered = harnessCheck(given) as { ok: true; value: { path: string; message: string }[] }
        const value = (given as { values: Record<string, unknown> }).values['workflow.ci_check']
        return typeof value === 'string' && value.trim() === '' ? { ok: true, value: [...answered.value, { path: 'workflow.ci_check', message: CI_CHECK_REFUSED }] } : answered
      }
      const form = await openForm()
      fireEvent.change(input(form, 'CI check'), { target: { value: '   ' } })
      await checked(form)
      expect(lastCheck()['workflow.ci_check']).toBe('   ')
      const field = form.querySelector('[data-field="workflow.ci_check"]') as HTMLElement
      expect(within(field).getByRole('alert').textContent).toBe(CI_CHECK_REFUSED)
      expect(input(form, 'CI check').getAttribute('aria-invalid')).toBe('true')
      expect(save(form).disabled).toBe(true)
    })

    it('the six fields an agent may propose are fields of the form; the Pipeline, mode and the Workflow folder are not among them', () => {
      expect([...PROFILE_PROPOSABLE_FIELDS].sort()).toEqual(['tickets.root', 'workflow.ci', 'workflow.ci_batch_run', 'workflow.ci_check', 'workflow.merge', 'worktree.base'])
      for (const field of PROFILE_PROPOSABLE_FIELDS) expect(PROFILE_EDIT_FIELDS as readonly string[], field).toContain(field)
      for (const field of ['workflow.pipeline', 'mode', 'workflow.folder']) expect(PROFILE_PROPOSABLE_FIELDS as readonly string[], field).not.toContain(field)
    })
  })

  describe('the status beside the MCP servers list', () => {
    /** A row of an MCP server of a Session (src/shared/agent/mcp-status.ts); the names are made up. */
    const row = (name: string, status: 'connected' | 'failed' | 'needs-auth') => ({ name, status, tools: null, error: null, source: 'user' as const, sourceWord: null, actions: [] })
    /** The Project's Orchestrator runs Session `orch-1`, and a Session Node of it runs `node-1`. */
    function sessionsOfTheProject(): void {
      acceptOrchestratorView({ projectId: PROJECT.id, nodeId: 'orch', sessionId: 'orch-1', state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 })
      acceptSessionNodeView({ projectId: PROJECT.id, nodeId: 'node', vendor: 'claude', sessionId: 'node-1', sdkSessionId: null, state: 'idle', error: null, cwd: PROJECT.path, model: null, version: 1 })
    }
    const READ_MCP: ProfileEditRead = { ...READ, values: { ...VALUES, 'mcp.allowed': ['plugin_worfy_qmd', 'example-notes', 'example-tracker'] } }

    it('each name has its status in the newest Session of the Project; a name that Session lacks has none', async () => {
      main.answers['profileEdit.read'] = { ok: true, value: READ_MCP }
      sessionsOfTheProject()
      acceptAgentEvent({ sessionId: 'orch-1', event: { type: 'mcp', servers: [row('plugin_worfy_qmd', 'failed'), row('example-notes', 'failed')], at: 1000 } })
      acceptAgentEvent({ sessionId: 'node-1', event: { type: 'mcp', servers: [row('plugin_worfy_qmd', 'connected'), row('example-notes', 'needs-auth')], at: 2000 } })
      // A Session of another Project of this Machine says nothing here, however new: it has its own view.
      acceptOrchestratorView({ projectId: 'other-00000002', nodeId: 'orch-other', sessionId: 'elsewhere', state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 })
      acceptAgentEvent({ sessionId: 'elsewhere', event: { type: 'mcp', servers: [row('plugin_worfy_qmd', 'failed'), row('example-tracker', 'connected')], at: 3000 } })
      const form = await openForm()
      const list = within(form).getByTestId('profile-mcp-status')
      const items = [...list.querySelectorAll<HTMLElement>('li')].map((item) => [item.dataset.name, item.dataset.status ?? null, item.textContent])
      expect(items).toEqual([
        ['plugin_worfy_qmd', 'connected', 'plugin_worfy_qmdconnected'],
        ['example-notes', 'needs-auth', 'example-notesneeds auth'],
        ['example-tracker', null, 'example-tracker'],
      ])
      // The list follows the field as it is edited.
      fireEvent.change(input(form, 'MCP servers'), { target: { value: 'example-notes' } })
      expect([...within(form).getByTestId('profile-mcp-status').querySelectorAll<HTMLElement>('li')].map((item) => item.dataset.name)).toEqual(['example-notes'])
      // The existing field keeps its label and value.
      expect(input(form, 'MCP servers').value).toBe('example-notes')
    })

    it('the Project is found by its exact path: a Project whose path starts with it is another one', async () => {
      main.answers['profileEdit.read'] = { ok: true, value: READ_MCP }
      main.projects = { projects: [{ id: 'shop-admin-0000003', path: `${PROJECT.path}-admin` }, { id: PROJECT.id, path: PROJECT.path }], activeId: PROJECT.id }
      sessionsOfTheProject()
      acceptOrchestratorView({ projectId: 'shop-admin-0000003', nodeId: 'orch-admin', sessionId: 'admin-1', state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 })
      acceptAgentEvent({ sessionId: 'orch-1', event: { type: 'mcp', servers: [row('example-notes', 'connected')], at: 1000 } })
      acceptAgentEvent({ sessionId: 'admin-1', event: { type: 'mcp', servers: [row('example-notes', 'failed')], at: 2000 } })
      const form = await openForm()
      const notes = within(form).getByTestId('profile-mcp-status').querySelector<HTMLElement>('li[data-name="example-notes"]')
      expect(notes?.dataset.status).toBe('connected')
    })

    it('without a Session of the Project on this Machine there is no status, and a Project of a Linked machine shows none', async () => {
      main.answers['profileEdit.read'] = { ok: true, value: READ_MCP }
      let form = await openForm()
      expect(within(form).queryByTestId('profile-mcp-status')).toBeNull()
      cleanup()

      sessionsOfTheProject()
      acceptAgentEvent({ sessionId: 'orch-1', event: { type: 'mcp', servers: [row('plugin_worfy_qmd', 'connected')], at: 1000 } })
      form = await openForm('pc-1')
      expect(within(form).queryByTestId('profile-mcp-status')).toBeNull()
    })
  })
})
