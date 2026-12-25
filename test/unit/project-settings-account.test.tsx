import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSettings } from '../../src/renderer/shell/ProjectSettings'
import { flush } from './kit-window'

// The Vendor account field of "Project settings…" (worfy-accounts ticket 05) while the rest of the dialog still loads.
// The window that opens it re-renders on every change of the Projects (a running Orchestrator brings many), and the
// dialog's other sections answer one by one after the field is shown. The field asks main for the accounts once, and
// its open list stays open through both: a list made anew on each of them closes under the pointer (the e2e test of
// the change, test/e2e/project-accounts.spec.ts). main is replaced; the late answers are held until the list is open.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer>,
  held: new Map<string, () => void>(),
  calls: [] as string[],
}))
const LATE = new Set(['terminal.shells', 'projects.reviewer.get', 'projects.masking.words.get'])
const answer = (channel: string): Promise<Answer> => {
  main.calls.push(channel)
  const value = main.answers[channel] ?? { ok: false, error: `no answer for ${channel}` }
  if (!LATE.has(channel)) return Promise.resolve(value)
  return new Promise((resolve) => main.held.set(channel, () => resolve(value)))
}
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string) => answer(channel),
  invokeOn: (_machine: string | null, channel: string) => answer(channel),
  windowMachine: () => null,
  hasPreloadBridge: () => false,
  readableReason: (error: string) => error,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({ useReadOnly: () => null }))

const TEMPLATES = { shipTicket: '', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }
const WORK = 'a1b2c3d4e5f60718'

beforeEach(() => {
  main.calls.length = 0
  main.held.clear()
  main.answers = {
    'projects.settings.get': { ok: true, value: { actionTemplates: TEMPLATES, vendorAccounts: { claude: WORK } } },
    'projects.accounts.choices': {
      ok: true,
      value: {
        vendors: [
          { vendor: 'claude', accounts: [{ id: 'claude-first', label: 'Personal' }, { id: WORK, label: 'Work' }] },
          { vendor: 'codex', accounts: [{ id: 'codex-first', label: null }] },
        ],
      },
    },
    'terminal.shells': { ok: true, value: [{ id: 'zsh', label: 'zsh', found: true }] },
    'projects.reviewer.get': { ok: true, value: { status: 'none' } },
    'projects.masking.words.get': { ok: true, value: { words: ['example'] } },
  }
})

afterEach(() => {
  cleanup()
})

/** The dialog as the sidebar renders it: a new Project object and a new onClose on every change of the Projects. */
const dialog = () => <ProjectSettings project={{ id: 'alpha-0000000a', name: 'alpha' }} machine={null} onClose={() => undefined} />

it('asks for the accounts once, and its open list stays open while the dialog loads and its window re-renders', async () => {
  const { rerender } = render(dialog())
  await flush()
  const field = screen.getByTestId('project-account-claude')
  expect(field.getAttribute('data-value')).toBe(WORK)
  fireEvent.click(field)
  const list = screen.getByRole('listbox', { name: 'Claude account' })
  const personal = screen.getByRole('option', { name: 'Personal' })

  // The rest of the dialog answers, and the window re-renders with every change of the Projects.
  for (const release of [...main.held.values()]) {
    release()
    await flush()
  }
  for (let count = 0; count < 5; count += 1) {
    rerender(dialog())
    await flush()
  }

  expect(main.calls.filter((channel) => channel === 'projects.accounts.choices')).toHaveLength(1)
  expect(screen.getByRole('listbox', { name: 'Claude account' })).toBe(list)
  expect(screen.getByRole('option', { name: 'Personal' })).toBe(personal)
  fireEvent.click(personal)
  expect(screen.getByTestId('project-account-claude').getAttribute('data-value')).toBe('claude-first')
})

describe('an account picked and not changed (worfy-polish ticket 448)', () => {
  const LEFT = 'The rest is saved. Claude account did not change: press “Change account” next to it, or pick the account in use again.'
  const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
  const account = () => screen.getByTestId('project-account-claude').getAttribute('data-value')
  const pick = (label: string) => {
    fireEvent.click(screen.getByTestId('project-account-claude'))
    fireEvent.click(screen.getByRole('option', { name: label }))
  }
  async function opened() {
    const onClose = vi.fn()
    render(<ProjectSettings project={{ id: 'alpha-0000000a', name: 'alpha' }} machine={null} onClose={onClose} />)
    await flush()
    for (const release of [...main.held.values()]) release()
    await flush()
    return onClose
  }
  beforeEach(() => {
    main.answers['projects.settings.set'] = { ok: true, value: { actionTemplates: TEMPLATES } }
    main.answers['projects.accounts.set'] = { ok: true, value: { status: 'changed', settings: { actionTemplates: TEMPLATES, vendorAccounts: { claude: 'claude-first' } } } }
  })

  it('Save saves the rest, keeps the window and says what to press; "Change account" then lets it close', async () => {
    const onClose = await opened()
    pick('Personal')
    expect(screen.queryByTestId('project-settings-account-left')).toBeNull()
    await press('Save')
    expect(main.calls).toContain('projects.settings.set')
    expect(main.calls).not.toContain('projects.accounts.set')
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByTestId('project-settings-account-left').textContent).toBe(LEFT)
    await press('Change account')
    expect(screen.queryByTestId('project-settings-account-left')).toBeNull()
    await press('Save')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('the account in use picked again leaves nothing to say, and Cancel closes', async () => {
    const onClose = await opened()
    pick('Personal')
    await press('Save')
    pick('Work')
    expect(screen.queryByTestId('project-settings-account-left')).toBeNull()
    await press('Cancel')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a Project that names no account uses the first one: picked again, it is no edit', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES } }
    const onClose = await opened()
    pick('Work')
    pick('Personal')
    await press('Cancel')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('an account changed while Save goes on lets the window close', async () => {
    LATE.add('projects.settings.set')
    try {
      const onClose = await opened()
      pick('Personal')
      await press('Save')
      await press('Change account')
      expect(onClose).not.toHaveBeenCalled()
      main.held.get('projects.settings.set')!()
      await flush()
      expect(screen.queryByTestId('project-settings-account-left')).toBeNull()
      expect(onClose).toHaveBeenCalledOnce()
    } finally {
      LATE.delete('projects.settings.set')
    }
  })

  it('Esc and Cancel ask first, a press beside the window leaves it, and the choice stays through the Integrations tab', async () => {
    const onClose = await opened()
    pick('Personal')
    fireEvent.keyDown(screen.getByTestId('project-settings'), { key: 'Escape' })
    expect(screen.getByRole('alertdialog').textContent).toContain('Close without saving your edits?')
    await press('Keep editing')
    fireEvent.mouseDown(screen.getByTestId('project-settings').parentElement!)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('project-settings-tab-integrations'))
    fireEvent.click(screen.getByTestId('project-settings-tab-general'))
    await flush()
    expect(account()).toBe('claude-first')
    await press('Cancel')
    await press('Discard edits')
    expect(onClose).toHaveBeenCalledOnce()
    expect(main.calls).not.toContain('projects.accounts.set')
  })

  it('a changed account shows as the one in use after the Integrations tab', async () => {
    await opened()
    pick('Personal')
    await press('Change account')
    fireEvent.click(screen.getByTestId('project-settings-tab-integrations'))
    fireEvent.click(screen.getByTestId('project-settings-tab-general'))
    await flush()
    expect(account()).toBe('claude-first')
    expect(screen.queryByRole('button', { name: 'Change account' })).toBeNull()
  })
})
