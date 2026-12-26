import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reviewOfferKey, showReviewOffer } from '../../src/renderer/projects/review-offer'
import { ProjectSettings } from '../../src/renderer/shell/ProjectSettings'
import { isToastShown, resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { expectKitWindow, expectTabStaysIn, flush } from './kit-window'

// The shell of a Project's Terminals in "Project settings…" (worfy-windows ticket 10). The field is
// there only when the Machine of the Project has shells to choose from (terminal.shells): on Windows.
// "Team reviewer" of the same dialog (worfy-human-review ticket 09): its states and buttons.
// main is replaced: what it answers is set by each test, and what it was asked is recorded.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer>,
  calls: [] as { machine: string | null | undefined; channel: string; input: unknown }[],
  /** When set, answers terminal.shells instead of `answers`. */
  shells: undefined as (() => Promise<Answer>) | undefined,
  /** The read-only hint by Machine ('' — this Machine), as useReadOnly() answers it (worfy-link ticket 25). */
  readOnly: {} as Record<string, string>,
  /** The Linked machine the window shows; null — this Machine. */
  window: null as string | null,
}))
const answer = (machine: string | null | undefined, channel: string, input: unknown): Promise<Answer> => {
  main.calls.push({ machine, channel, input })
  if (channel === 'terminal.shells' && main.shells !== undefined) return main.shells()
  return Promise.resolve(main.answers[channel] ?? { ok: false, error: `no answer for ${channel}` })
}
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input?: unknown) => answer(undefined, channel, input),
  invokeOn: (machine: string | null, channel: string, input?: unknown) => answer(machine, channel, input),
  windowMachine: () => main.window,
  subscribe: () => () => undefined,
  showSubscribeError: () => undefined,
  hasPreloadBridge: () => (globalThis as { worfy?: unknown }).worfy !== undefined,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({
  useReadOnly: (machine: string | null) => main.readOnly[machine ?? ''] ?? null,
}))

const TEMPLATES = { shipTicket: '/ship-ticket {epic} {NN}', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }
const WINDOWS_SHELLS = [
  { id: 'powershell', label: 'PowerShell (pwsh)', found: true },
  { id: 'git-bash', label: 'Git Bash', found: true },
]
const PROJECT = { id: 'demo-00000001', name: 'demo' }

async function open(props: { machine?: string | null } = {}) {
  const onClose = vi.fn()
  render(<ProjectSettings project={PROJECT} onClose={onClose} {...props} />)
  // The settings and the shells arrive.
  await act(async () => {})
  return { onClose }
}
const save = async (): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  })
}
const saved = (): unknown => main.calls.find((call) => call.channel === 'projects.settings.set')?.input

// The field is the shared Select: a button named by its label, with the chosen shell in data-value,
// and a listbox that is in the document only while it is open. The open list takes the label's
// name too, so the button is found by its test id.
const shell = (): HTMLElement => screen.getByTestId('project-settings-shell')
const chosen = (): string | null => shell().getAttribute('data-value')
const shellList = (): HTMLElement | null => screen.queryByRole('listbox', { name: 'Terminal shell' })
const shellOptions = (): (string | null)[] => {
  fireEvent.click(shell())
  const rows = within(screen.getByRole('listbox', { name: 'Terminal shell' }))
    .getAllByRole('option')
    .map((option) => option.textContent)
  fireEvent.click(shell())
  return rows
}
const chooseShell = (label: string): void => {
  fireEvent.click(shell())
  fireEvent.click(screen.getByRole('option', { name: label }))
}

beforeEach(() => {
  resetToasts()
  main.calls.length = 0
  main.shells = undefined
  main.readOnly = {}
  main.window = null
  main.answers = {
    'projects.settings.get': { ok: true, value: { actionTemplates: TEMPLATES } },
    'projects.settings.set': { ok: true, value: { actionTemplates: TEMPLATES } },
    'terminal.shells': { ok: true, value: WINDOWS_SHELLS },
    'projects.reviewer.get': { ok: true, value: { status: 'none' } },
  }
})

describe('the templates of Fix checks, Resolve conflicts and Address comments in Project settings (worfy-pr-follow ticket 01)', () => {
  const FOLLOW = { fixChecks: '/worfy:pr-fix checks {repo}#{pr} {sha}', resolveConflicts: '/worfy:pr-fix conflicts {repo}#{pr} {sha}', addressComments: '/worfy:pr-fix comments {repo}#{pr} {sha}', ownerCheck: '/worfy:owner-check {epic} {NN} {item} {verdict} {platform} {copy} {sha}' }

  it('shows the three fields with the saved templates, names {sha} among the placeholders, and saves an edit of one', async () => {
    main.answers['terminal.shells'] = { ok: true, value: [] }
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: { ...TEMPLATES, ...FOLLOW } } }
    await open()
    expect((screen.getByLabelText('Fix checks') as HTMLInputElement).value).toBe(FOLLOW.fixChecks)
    expect((screen.getByLabelText('Resolve conflicts') as HTMLInputElement).value).toBe(FOLLOW.resolveConflicts)
    expect((screen.getByLabelText('Address comments') as HTMLInputElement).value).toBe(FOLLOW.addressComments)
    expect(screen.getByText('{sha}')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Fix checks'), { target: { value: '/worfy:pr-fix checks {repo}#{pr}' } })
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: { ...TEMPLATES, ...FOLLOW, fixChecks: '/worfy:pr-fix checks {repo}#{pr}' } } })
  })

  it('refuses to save a template of theirs with an unknown placeholder', async () => {
    main.answers['terminal.shells'] = { ok: true, value: [] }
    await open()
    fireEvent.change(screen.getByLabelText('Address comments'), { target: { value: '/worfy:pr-fix comments {head}' } })
    await save()
    expect(saved()).toBeUndefined()
  })
})

// worfy-polish ticket 491: the shells and the Profile folder are those of the Project's Machine.
describe('the Machine the words of Project settings speak of', () => {
  it.each([
    ['this Machine, in its own window', null, {}, 'this machine'],
    ['this Machine, in a window on a Linked machine', 'mini-machine', { machine: null }, 'this machine'],
    ['a Linked machine, as the sidebar names it', null, { machine: 'mini-machine' }, 'the Linked machine'],
    ['the Linked machine the window shows', 'mini-machine', {}, 'the Linked machine'],
  ] as const)('a Project of %s', async (_whose, shown, props, words) => {
    main.window = shown
    main.answers['terminal.shells'] = { ok: true, value: [WINDOWS_SHELLS[0], { ...WINDOWS_SHELLS[1], found: false }] }
    await open(props)
    expect(shellOptions()).toEqual(['PowerShell (pwsh)', `Git Bash — not found on ${words}`])
    expect(screen.getByTestId('team-reviewer').textContent).toContain(`Its files stay in the Profile folder on ${words}.`)
  })
})

describe('the shell of the Terminals in Project settings', () => {
  it('is not shown on a Machine with no shells to choose from, and saving sends the templates alone', async () => {
    main.answers['terminal.shells'] = { ok: true, value: [] }
    const { onClose } = await open()
    expect(screen.queryByLabelText('Terminal shell')).toBeNull()
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES } })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('is not shown when the Machine cannot say which shells it has', async () => {
    main.answers['terminal.shells'] = { ok: false, error: 'no handler' }
    await open()
    expect(screen.queryByLabelText('Terminal shell')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows PowerShell chosen when the Project has no choice saved, and saves no choice until the user makes one', async () => {
    await open()
    expect(chosen()).toBe('powershell')
    expect(shell().textContent).toBe('PowerShell (pwsh)')
    expect(shellOptions()).toEqual(['PowerShell (pwsh)', 'Git Bash'])
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES } })
  })

  it('saves Git Bash with the templates once it is chosen', async () => {
    await open()
    chooseShell('Git Bash')
    expect(chosen()).toBe('git-bash')
    expect(shellList()).toBeNull()
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, terminalShell: 'git-bash' } })
  })

  it('is a Select, not a native select element: a button with the test id and the name of its label', async () => {
    await open()
    expect(document.querySelector('select')).toBeNull()
    const field = screen.getByRole('combobox', { name: 'Terminal shell' })
    expect(field).toBe(shell())
    expect(field).toBe(screen.getByLabelText('Terminal shell'))
    expect(field.tagName).toBe('BUTTON')
    // The field has the look of the window's text fields.
    expect(field.style.height).toBe('var(--row-height)')
  })

  it('Esc on the open list of shells closes the list alone; the next Esc closes the window', async () => {
    const { onClose } = await open()
    fireEvent.click(shell())
    expect(shellList()).not.toBeNull()
    fireEvent.keyDown(shell(), { key: 'Escape' })
    expect(shellList()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(shell(), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a press on the open list of shells does not close the window; the list is drawn inside the window', async () => {
    const { onClose } = await open()
    fireEvent.click(shell())
    expect(screen.getByTestId('project-settings').contains(shellList())).toBe(true)
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Git Bash' }))
    fireEvent.click(screen.getByRole('option', { name: 'Git Bash' }))
    expect(onClose).not.toHaveBeenCalled()
    expect(chosen()).toBe('git-bash')
    expect(screen.getByTestId('project-settings')).toBeTruthy()
  })

  it('shows the saved choice, says when that shell is not on the Machine, and sends it back with a changed template', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, terminalShell: 'git-bash' } }
    main.answers['terminal.shells'] = { ok: true, value: [WINDOWS_SHELLS[0], { id: 'git-bash', label: 'Git Bash', found: false }] }
    await open()
    expect(chosen()).toBe('git-bash')
    expect(shell().textContent).toBe('Git Bash — not found on this machine')
    expect(shellOptions()).toEqual(['PowerShell (pwsh)', 'Git Bash — not found on this machine'])
    fireEvent.change(screen.getByLabelText('Run wave'), { target: { value: '/wave {tickets}' } })
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: { ...TEMPLATES, runWave: '/wave {tickets}' }, terminalShell: 'git-bash' } })
  })

  it('keeps a saved choice on a Machine that shows no field', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, terminalShell: 'git-bash' } }
    main.answers['terminal.shells'] = { ok: true, value: [] }
    await open()
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, terminalShell: 'git-bash' } })
  })

  it('Reset to default puts the default templates back and leaves the chosen shell as it is', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: { ...TEMPLATES, shipTicket: 'my own {epic}', runWave: 'mine' }, terminalShell: 'git-bash' } }
    main.answers['projects.settings.defaults'] = { ok: true, value: { actionTemplates: TEMPLATES } }
    await open()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }))
    })
    expect(chosen()).toBe('git-bash')
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, terminalShell: 'git-bash' } })
  })

  it('is not shown while the settings of the Project are not there, though the Machine has shells', async () => {
    main.answers['projects.settings.get'] = { ok: false, error: 'the settings could not be read' }
    await open()
    expect(screen.queryByLabelText('Terminal shell')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('the settings could not be read')
  })

  it('a save that fails keeps the window open with the choice as it was made', async () => {
    main.answers['projects.settings.set'] = { ok: false, error: 'the disk is full' }
    const { onClose } = await open()
    chooseShell('Git Bash')
    await save()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('the disk is full')
    expect(chosen()).toBe('git-bash')
  })

  it('drops the shells of a Project that is no longer the one shown: a late answer for the first does not bring the field back', async () => {
    // The first Project's Machine answers late; the second one's at once, with no shells.
    let late: (answer: Answer) => void = () => undefined
    const first = new Promise<Answer>((resolve) => (late = resolve))
    const shells = vi.fn<() => Promise<Answer>>().mockReturnValueOnce(first).mockResolvedValue({ ok: true, value: [] })
    main.shells = shells
    const onClose = vi.fn()
    const view = render(<ProjectSettings project={PROJECT} onClose={onClose} />)
    await act(async () => {})
    view.rerender(<ProjectSettings project={{ id: 'other-00000002', name: 'other' }} onClose={onClose} />)
    await act(async () => {})
    expect(screen.queryByLabelText('Terminal shell')).toBeNull()
    await act(async () => {
      late({ ok: true, value: WINDOWS_SHELLS })
      await first
    })
    expect(shells).toHaveBeenCalledTimes(2)
    expect(screen.queryByLabelText('Terminal shell')).toBeNull()
  })

  it('asks the Machine of the Project for its shells, not the Machine of the window', async () => {
    await open({ machine: 'machine-m' })
    expect(main.calls.filter((call) => call.channel === 'terminal.shells')).toEqual([{ machine: 'machine-m', channel: 'terminal.shells', input: undefined }])
    expect(screen.getByLabelText('Terminal shell')).toBeTruthy()
  })

  it('Enter in a template field saves, but not the one that ends an input method’s composition (worfy-polish ticket 432)', async () => {
    main.answers['terminal.shells'] = { ok: true, value: [] }
    await open()
    const field = screen.getAllByRole('textbox')[0]!
    const enter = (isComposing: boolean) => act(async () => void fireEvent.keyDown(field, { key: 'Enter', isComposing }))
    await enter(true)
    expect(saved()).toBeUndefined()
    await enter(false)
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES } })
  })

  it('on a Linked machine that shares the Project read-only, shows the settings with the reason and saves nothing (worfy-link ticket 25)', async () => {
    main.readOnly = { 'mini-machine': 'Mini gives this Machine read-only access' }
    main.answers['terminal.shells'] = { ok: true, value: [] }
    await open({ machine: 'mini-machine' })
    expect(screen.getByTestId('project-settings-read-only').textContent).toBe('Mini gives this Machine read-only access')
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
    // Enter in a template field saves as well; not here.
    const field = screen.getAllByRole('textbox')[0]!
    fireEvent.change(field, { target: { value: '/ship-ticket {epic} {NN} now' } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    await save()
    expect(saved()).toBeUndefined()
  })

  it('a Linked machine with Full access saves as before, though another one is read-only', async () => {
    main.readOnly = { 'other-machine': 'Other gives this Machine read-only access' }
    main.answers['terminal.shells'] = { ok: true, value: [] }
    await open({ machine: 'mini-machine' })
    expect(screen.queryByTestId('project-settings-read-only')).toBeNull()
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES } })
  })
})

// worfy-human-review ticket 09: "Team reviewer" shows the state main reads from the Profile's private
// folder (projects.reviewer.get), "Build" or, once built, "Update" (ticket 10), and "Delete" behind a confirmation.
describe('Team reviewer in Project settings', () => {
  const section = (): HTMLElement => screen.getByTestId('team-reviewer')
  const stateText = (): string | null => screen.getByTestId('team-reviewer-state').textContent
  const button = (name: string): HTMLButtonElement => within(section()).getByRole('button', { name }) as HTMLButtonElement
  const press = async (name: string): Promise<void> => {
    await act(async () => {
      fireEvent.click(button(name))
    })
  }
  const asked = (channel: string) => main.calls.filter((call) => call.channel === channel)
  // Noon local time: the date the window shows is that day wherever the test runs.
  const BUILT_AT = new Date(2026, 10, 1, 12).toISOString()

  it('three states: not built, built with its date and pull requests, too little history', async () => {
    await open()
    expect(stateText()).toBe('Not built')
    expect(button('Build').disabled).toBe(false)
    expect(button('Delete').disabled).toBe(true)
    cleanup()

    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: 214 } }
    await open()
    expect(stateText()).toBe('Built 2026-11-01, 214 PRs')
    expect(within(section()).queryByRole('button', { name: 'Build' })).toBeNull()
    expect(button('Update').disabled).toBe(false)
    expect(button('Delete').disabled).toBe(false)
    cleanup()

    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'short', substantive: 12, threshold: 30 } }
    await open()
    expect(stateText()).toBe('Too little history: 12 of 30')
    expect(button('Build').disabled).toBe(false)
    expect(button('Delete').disabled).toBe(false)
  })

  it('a Profile folder that cannot be found says why, without buttons', async () => {
    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'unavailable', reason: 'the folder is in no registered project' } }
    await open()
    expect(stateText()).toBe('Not available: the folder is in no registered project')
    expect(within(section()).queryAllByRole('button')).toEqual([])
  })

  it('"Build" starts the generator\'s Session for the Project and closes the window; a refusal stays on screen', async () => {
    main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
    const { onClose } = await open()
    await press('Build')
    expect(asked('projects.reviewer.build')).toEqual([{ machine: undefined, channel: 'projects.reviewer.build', input: { id: PROJECT.id } }])
    expect(onClose).toHaveBeenCalledOnce()
    cleanup()

    main.answers['projects.reviewer.build'] = { ok: false, error: 'The Project is not in the list' }
    const refused = await open()
    await press('Build')
    expect(refused.onClose).not.toHaveBeenCalled()
    expect(within(section()).getByRole('alert').textContent).toBe('The Project is not in the list')
  })

  // The tab General, and this section with it, goes away under Integrations (worfy-polish ticket 402).
  describe('with the tab Integrations open when the answer comes', () => {
    const tab = (name: string): Promise<void> => act(async () => void fireEvent.click(screen.getByRole('tab', { name })))
    const said = (): string[] => toasts.getState().toasts.map((toast) => `${toast.kind}: ${toast.text}`)
    async function buildThenIntegrations(): Promise<{ onClose: () => void; answer: (value: unknown) => Promise<void> }> {
      let give: (value: unknown) => void = () => undefined
      main.answers['projects.reviewer.build'] = new Promise((resolve) => (give = resolve)) as never
      const { onClose } = await open()
      await press('Build')
      await tab('Integrations')
      return { onClose, answer: (value) => act(async () => give(value)) }
    }

    it('a started Session is said by a toast, the window stays, and General says it too', async () => {
      const { onClose, answer } = await buildThenIntegrations()
      await answer({ ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } })
      expect(onClose).not.toHaveBeenCalled()
      expect(said()).toEqual([`success: The team reviewer's Session has started on the Canvas of ${PROJECT.name}.`])
      await tab('General')
      expect(within(section()).getByRole('status').textContent).toBe('The Session has started on the Canvas. Close this window to see it.')
      fireEvent.change(screen.getByLabelText('Ship ticket'), { target: { value: 'x' } })
      expect(within(section()).getByRole('status').textContent).toBe('The Session has started on the Canvas. Save or Cancel your changes to see it.')
    })

    it('a refusal is said by a toast and on General', async () => {
      const { answer } = await buildThenIntegrations()
      await answer({ ok: false, error: 'The Project is not in the list' })
      expect(said()).toEqual(['error: Team reviewer: The Project is not in the list'])
      await tab('General')
      expect(within(section()).getByRole('alert').textContent).toBe('The Project is not in the list')
      expect(button('Build').disabled).toBe(false)
    })

    it('with General open the section alone says it: no toast', async () => {
      main.answers['projects.reviewer.build'] = { ok: false, error: 'The Project is not in the list' }
      await open()
      await press('Build')
      expect(within(section()).getByRole('alert').textContent).toBe('The Project is not in the list')
      expect(said()).toEqual([])
    })

    it('back on General before the answer, "Build" cannot be pressed again, and the window then closes as before', async () => {
      const { onClose, answer } = await buildThenIntegrations()
      await tab('General')
      expect(button('Build').disabled).toBe(true)
      await answer({ ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } })
      expect(onClose).toHaveBeenCalledOnce()
      expect(said()).toEqual([])
    })

    it('"Delete" answered after the way to Integrations and back: General shows the state after it', async () => {
      main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: 4 } }
      let give: (value: unknown) => void = () => undefined
      main.answers['projects.reviewer.delete'] = new Promise((resolve) => (give = resolve)) as never
      await open()
      await press('Delete')
      await press('Delete')
      await tab('Integrations')
      await tab('General')
      await act(async () => give({ ok: true, value: { status: 'none' } }))
      expect(stateText()).toBe('Not built')
      expect(button('Build').disabled).toBe(false)
    })

    it('the window closed before the answer: nothing is said', async () => {
      const { onClose, answer } = await buildThenIntegrations()
      cleanup()
      await answer({ ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } })
      expect(said()).toEqual([])
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  // worfy-polish ticket 360: the toast's own "Build" would start a second Session.
  describe('with the offer to build it on screen', () => {
    const offered = (): boolean => isToastShown(reviewOfferKey(PROJECT.id))

    it.each([
      ['as the sidebar names this Machine', { machine: null }],
      ['with no Machine named', {}],
    ])('"Build" closes the offer: one Session, and no "Later" recorded (%s)', async (_name, props) => {
      main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
      showReviewOffer(PROJECT.id)
      showReviewOffer('other-2')
      await open(props)
      expect(offered()).toBe(true)
      await press('Build')
      expect(offered()).toBe(false)
      expect(isToastShown(reviewOfferKey('other-2'))).toBe(true)
      expect(asked('projects.reviewer.build')).toHaveLength(1)
      expect(asked('projects.reviewer.later')).toEqual([])
    })

    it('a refused "Build" leaves the offer', async () => {
      main.answers['projects.reviewer.build'] = { ok: false, error: 'The Project is not in the list' }
      showReviewOffer(PROJECT.id)
      await open()
      await press('Build')
      expect(within(section()).getByRole('alert').textContent).toBe('The Project is not in the list')
      expect(offered()).toBe(true)
      expect(asked('projects.reviewer.later')).toEqual([])
    })

    it('"Build" of the same Project id on another Machine leaves the offer of this one', async () => {
      main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
      showReviewOffer(PROJECT.id)
      await open({ machine: 'mini-machine' })
      await press('Build')
      expect(offered()).toBe(true)
    })
  })

  it('"Update" of a built reviewer starts the generator with refresh and closes the window (worfy-human-review ticket 10)', async () => {
    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: 214 } }
    main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
    const { onClose } = await open()
    expect(within(section()).queryByRole('button', { name: 'Rebuild' })).toBeNull()
    await press('Update')
    expect(asked('projects.reviewer.build')).toEqual([{ machine: undefined, channel: 'projects.reviewer.build', input: { id: PROJECT.id, refresh: true } }])
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('"Build" with an edit not saved keeps the window open with the edit, and says where the Session is', async () => {
    main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
    const { onClose } = await open()
    const field = screen.getAllByRole('textbox')[0]!
    fireEvent.change(field, { target: { value: '/ship-ticket {epic} {NN} now' } })
    await press('Build')
    expect(asked('projects.reviewer.build')).toHaveLength(1)
    expect(onClose).not.toHaveBeenCalled()
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('/ship-ticket {epic} {NN} now')
    expect(within(section()).getByRole('status').textContent).toBe('The Session has started on the Canvas. Save or Cancel your changes to see it.')
  })

  it('an edit made after the press of "Build" and before its answer keeps the window open too', async () => {
    main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
    const { onClose } = await open()
    fireEvent.click(button('Build'))
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: '/ship-ticket {epic} {NN} now' } })
    await act(async () => {})
    expect(onClose).not.toHaveBeenCalled()
    expect(within(section()).getByRole('status').textContent).toContain('The Session has started on the Canvas.')
  })

  it('"Build" and "Delete" of a Project on a Linked machine go to that Machine', async () => {
    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: 4 } }
    main.answers['projects.reviewer.build'] = { ok: true, value: { nodeId: 'node-1', sessionId: 'session-1' } }
    main.answers['projects.reviewer.delete'] = { ok: true, value: { status: 'none' } }
    await open({ machine: 'mini-machine' })
    await press('Delete')
    await press('Delete')
    expect(asked('projects.reviewer.delete')).toEqual([{ machine: 'mini-machine', channel: 'projects.reviewer.delete', input: { id: PROJECT.id } }])
    await press('Build')
    expect(asked('projects.reviewer.build')).toEqual([{ machine: 'mini-machine', channel: 'projects.reviewer.build', input: { id: PROJECT.id } }])
  })

  it('a refused "Delete" says why and can be pressed again', async () => {
    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: 4 } }
    main.answers['projects.reviewer.delete'] = { ok: false, error: 'the folder is in use' }
    await open()
    await press('Delete')
    await press('Delete')
    expect(within(section()).getByRole('alert').textContent).toBe('the folder is in use')
    expect(stateText()).toBe('Built 2026-11-01, 4 PRs')
    expect(button('Delete').disabled).toBe(false)
  })

  it('"Delete" asks first: "Keep" deletes nothing, "Delete" erases and shows the state after', async () => {
    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: 214 } }
    main.answers['projects.reviewer.delete'] = { ok: true, value: { status: 'none' } }
    await open()
    await press('Delete')
    const confirm = within(section()).getByRole('group', { name: 'Delete the team reviewer' })
    expect(confirm.textContent).toContain('Delete the team reviewer? Its files in the Profile folder are erased.')
    await press('Keep')
    expect(asked('projects.reviewer.delete')).toEqual([])
    expect(stateText()).toBe('Built 2026-11-01, 214 PRs')

    await press('Delete')
    await press('Delete')
    expect(asked('projects.reviewer.delete')).toEqual([{ machine: undefined, channel: 'projects.reviewer.delete', input: { id: PROJECT.id } }])
    expect(stateText()).toBe('Not built')
    expect(button('Build').disabled).toBe(false)
  })

  it('on a Linked machine asks that Machine; shared read-only, the state shows without buttons', async () => {
    main.answers['projects.reviewer.get'] = { ok: true, value: { status: 'built', builtAt: BUILT_AT, pullRequests: null } }
    await open({ machine: 'mini-machine' })
    expect(asked('projects.reviewer.get')).toEqual([{ machine: 'mini-machine', channel: 'projects.reviewer.get', input: { id: PROJECT.id } }])
    expect(stateText()).toBe('Built 2026-11-01')
    expect(button('Update').disabled).toBe(false)
    cleanup()

    main.readOnly = { 'mini-machine': 'Mini gives this Machine read-only access' }
    await open({ machine: 'mini-machine' })
    expect(stateText()).toBe('Built 2026-11-01')
    expect(within(section()).queryAllByRole('button')).toEqual([])
  })
})

// «Product Session may also write here» of Project settings (worfy-polish ticket 82): one row per folder
// «Always allow in <folder>» added, each with «Remove»; a removal goes out with Save, and a Save without
// one does not send the list, so a folder added meanwhile stays.
describe('the folders a Product Session may also write in, in Project settings', () => {
  const FOLDERS = ['/repo/context/strong', '/repo/notes']
  const list = (): HTMLElement => screen.getByTestId('product-write-folders')
  const rows = (): (string | null)[] => within(list()).queryAllByTestId('product-write-folder').map((row) => row.querySelector('code')?.textContent ?? null)

  it('says there are none when the list is empty or absent', async () => {
    await open()
    expect(within(list()).getByTestId('product-write-folders-empty').textContent).toBe('No folders yet.')
    expect(rows()).toEqual([])
  })

  it('lists each folder with Remove; Save after a removal sends the folder removed, not the list left, and closes', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, productWriteFolders: FOLDERS } }
    const { onClose } = await open()
    expect(rows()).toEqual(FOLDERS)
    fireEvent.click(within(list()).getByRole('button', { name: `Remove ${FOLDERS[0]}` }))
    expect(rows()).toEqual([FOLDERS[1]])
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, productWriteFoldersRemoved: [FOLDERS[0]] } })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('the hint names "Always allow in" in plain quotes, and a long path wraps rather than losing its end', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, productWriteFolders: FOLDERS } }
    await open()
    expect(list().textContent).toContain('"Always allow in"')
    expect(list().textContent).not.toMatch(/[«»]/)
    const path = within(list()).getAllByTestId('product-write-folder')[0]?.querySelector('code')
    expect(path?.style.overflowWrap).toBe('anywhere')
    expect(path?.style.textOverflow).toBe('')
  })

  it('a Save without a removal does not send the list', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, productWriteFolders: FOLDERS } }
    await open()
    await save()
    expect(saved()).toEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES } })
  })

  it('a removal not saved counts as an edit: "Build" of the team reviewer then keeps the window open', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, productWriteFolders: FOLDERS } }
    main.answers['projects.reviewer.build'] = { ok: true, value: null }
    const { onClose } = await open()
    fireEvent.click(within(list()).getByRole('button', { name: `Remove ${FOLDERS[1]}` }))
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('team-reviewer')).getByRole('button', { name: 'Build' }))
    })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shared read-only, the rows show and Remove is off', async () => {
    main.readOnly = { 'mini-machine': 'Read-only' }
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, productWriteFolders: FOLDERS } }
    await open({ machine: 'mini-machine' })
    expect(rows()).toEqual(FOLDERS)
    expect((within(list()).getByRole('button', { name: `Remove ${FOLDERS[0]}` }) as HTMLButtonElement).disabled).toBe(true)
  })
})

// "Code stories for PRs" of Project settings (worfy-code-stories ticket 03): the Profile field
// `code_stories.pr`, read and written through main (codeStoriesSetting.*, which runs bin/profile-set with
// --expect). A click writes at once, not with Save; a refusal stays on screen; read-only, the switch is off.
describe('Code stories for PRs in Project settings', () => {
  const ROOT = '/repo/demo'
  const WITH_PATH = { ...PROJECT, path: ROOT }
  const READ = `sha256:${'a'.repeat(64)}`
  const AFTER = `sha256:${'b'.repeat(64)}`
  const section = (): HTMLElement => screen.getByTestId('project-settings-code-stories')
  const storySwitch = (): HTMLButtonElement => within(section()).getByRole('switch', { name: 'Code stories for PRs' })
  const sets = (): unknown[] => main.calls.filter((call) => call.channel === 'codeStoriesSetting.set').map((call) => call.input)
  async function openWithPath(props: { machine?: string | null } = {}) {
    const onClose = vi.fn()
    render(<ProjectSettings project={WITH_PATH} onClose={onClose} {...props} />)
    await act(async () => {})
    return { onClose }
  }
  const click = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(storySwitch())
    })
  }

  beforeEach(() => {
    main.answers['codeStoriesSetting.read'] = { ok: true, value: { available: true, on: true, fingerprint: READ } }
    main.answers['codeStoriesSetting.set'] = { ok: true, value: { status: 'saved', on: false, fingerprint: AFTER, warning: null } }
  })

  it('shows the value of the Profile: on, or off', async () => {
    await openWithPath()
    expect(main.calls.find((call) => call.channel === 'codeStoriesSetting.read')?.input).toEqual({ root: ROOT })
    expect(storySwitch().getAttribute('aria-checked')).toBe('true')
    expect(storySwitch().disabled).toBe(false)
    cleanup()
    main.answers['codeStoriesSetting.read'] = { ok: true, value: { available: true, on: false, fingerprint: READ } }
    await openWithPath()
    expect(storySwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('a click sends off with the fingerprint read, at once and without Save, and shows the value written', async () => {
    const { onClose } = await openWithPath()
    await click()
    expect(sets()).toEqual([{ root: ROOT, on: false, expected: READ }])
    expect(storySwitch().getAttribute('aria-checked')).toBe('false')
    expect(main.calls.some((call) => call.channel === 'projects.settings.set')).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
    // The next click goes with the fingerprint of the write.
    main.answers['codeStoriesSetting.set'] = { ok: true, value: { status: 'saved', on: true, fingerprint: READ, warning: null } }
    await click()
    expect(sets()).toEqual([
      { root: ROOT, on: false, expected: READ },
      { root: ROOT, on: true, expected: AFTER },
    ])
    expect(storySwitch().getAttribute('aria-checked')).toBe('true')
  })

  it('a refusal of profile-set is shown in the window, and the switch shows the Profile as it is', async () => {
    main.answers['codeStoriesSetting.set'] = { ok: true, value: { status: 'invalid', reason: 'code_stories.pr: must be one of on, off' } }
    await openWithPath()
    await click()
    expect(within(section()).getByRole('alert').textContent).toBe('Code stories were not turned off: code_stories.pr: must be one of on, off')
    expect(storySwitch().getAttribute('aria-checked')).toBe('true')
  })

  it('a Harness too old for profile-set: the window sends the user to the version chip in the footer', async () => {
    main.answers['codeStoriesSetting.set'] = { ok: true, value: { status: 'too-old' } }
    await openWithPath()
    await click()
    expect(within(section()).getByRole('alert').textContent).toBe('Code stories were not turned off: the Harness is too old. Update it from the version chip in the footer.')
  })

  it('a failed call is shown too; a Profile changed outside worfy is read again and said so', async () => {
    main.answers['codeStoriesSetting.set'] = { ok: false, error: 'bin/profile-set --set failed (exit 9): boom' }
    await openWithPath()
    await click()
    expect(within(section()).getByRole('alert').textContent).toBe('Code stories were not turned off: bin/profile-set --set failed (exit 9): boom')
    main.answers['codeStoriesSetting.set'] = { ok: true, value: { status: 'conflict' } }
    main.answers['codeStoriesSetting.read'] = { ok: true, value: { available: true, on: false, fingerprint: AFTER } }
    await click()
    expect(within(section()).getByRole('alert').textContent).toBe('The Profile changed outside worfy: the switch shows what it says now. Nothing was written.')
    expect(storySwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('a Profile that cannot be read says why, and the switch is off-limits', async () => {
    main.answers['codeStoriesSetting.read'] = { ok: true, value: { available: false, reason: 'this Harness has no bin/profile-set --field' } }
    await openWithPath()
    expect(storySwitch().disabled).toBe(true)
    expect(section().textContent).toContain('Not available: this Harness has no bin/profile-set --field')
  })

  it('asks the Machine of the Project; on a Linked machine shared read-only the switch shows the value and is disabled', async () => {
    main.readOnly = { 'mini-machine': 'Mini gives this Machine read-only access' }
    await openWithPath({ machine: 'mini-machine' })
    expect(main.calls.find((call) => call.channel === 'codeStoriesSetting.read')?.machine).toBe('mini-machine')
    expect(storySwitch().getAttribute('aria-checked')).toBe('true')
    expect(storySwitch().disabled).toBe(true)
    expect(storySwitch().title).toBe('Mini gives this Machine read-only access')
    fireEvent.click(storySwitch())
    expect(sets()).toEqual([])
  })

  it('a Project without its path shows no switch and reads nothing', async () => {
    await open()
    expect(screen.queryByTestId('project-settings-code-stories')).toBeNull()
    expect(main.calls.some((call) => call.channel === 'codeStoriesSetting.read')).toBe(false)
  })
})

// The window on the kit's Dialog (worfy-ui-kit ticket 05): the trap of the focus, the focus back on
// what opened it, the dialog layer of the scale.
describe('Project settings is a window of the kit', () => {
  function Page() {
    const [shown, setShown] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setShown(true)}>
          Open settings
        </button>
        {shown ? <ProjectSettings project={PROJECT} onClose={() => setShown(false)} /> : null}
      </>
    )
  }

  async function openFromButton(): Promise<{ opener: HTMLElement; window: HTMLElement }> {
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Open settings' })
    opener.focus()
    fireEvent.click(opener)
    await act(async () => {})
    await flush()
    return { opener, window: screen.getByRole('dialog', { name: 'Project settings' }) }
  }

  afterEach(async () => {
    cleanup()
    await flush()
  })

  it('a modal dialog named by its title, on the dialog layer, with the first field focused once the settings are there', async () => {
    const { window } = await openFromButton()
    expectKitWindow(window)
    expect(document.activeElement).toBe(within(window).getAllByRole('textbox')[0])
  })

  it('Tab does not leave the window', async () => {
    const { window } = await openFromButton()
    await expectTabStaysIn(window)
  })

  it('Esc and Cancel close it, and the focus goes back to the button that opened it', async () => {
    const { opener } = await openFromButton()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await flush()
    expect(screen.queryByRole('dialog', { name: 'Project settings' })).toBeNull()
    expect(document.activeElement).toBe(opener)

    fireEvent.click(opener)
    await act(async () => {})
    await flush()
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Project settings' })).getByRole('button', { name: 'Cancel' }))
    await flush()
    expect(screen.queryByRole('dialog', { name: 'Project settings' })).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('a press on the backdrop closes it, a press inside does not', async () => {
    const { window } = await openFromButton()
    fireEvent.mouseDown(window)
    expect(screen.getByRole('dialog', { name: 'Project settings' })).toBe(window)
    fireEvent.mouseDown(window.parentElement!)
    await flush()
    expect(screen.queryByRole('dialog', { name: 'Project settings' })).toBeNull()
  })
})

describe('Integrations in Project settings and in Settings (worfy-integrations ticket 08)', () => {
  const jira = {
    id: 'aaaa0001',
    service: 'atlassian',
    label: 'Jira — client A',
    transport: { kind: 'http', url: 'https://mcp.atlassian.com/v2/mcp' },
    auth: 'basic',
    headerName: null,
    signIn: { account: 'person@example.com', site: null, at: '2026-11-21T00:00:00.000Z' },
  }
  const notes = { ...jira, id: 'bbbb0002', service: 'notion', label: 'Notion — client B', transport: { kind: 'http', url: 'https://mcp.notion.com/mcp' }, auth: 'bearer', signIn: null }

  it('opens the Integrations tab with the Project’s Integrations, and General keeps Save', async () => {
    main.answers['integrations.list'] = { ok: true, value: { items: [{ integration: jira, project: { id: jira.id, enabled: true, tools: 'all', autopilot: false } }] } }
    main.answers['integrations.status'] = { ok: true, value: { statuses: [{ id: jira.id, status: { state: 'signed-in' } }] } }
    main.answers['integrations.machine'] = { ok: true, value: { items: [], dangling: [] } }
    main.answers['integrations.tools'] = { ok: true, value: { status: { state: 'signed-in' }, tools: [{ name: 'getJiraIssue', readOnly: true, size: 98 }], hidden: [] } }
    await open()
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
    // Nothing of the Integrations is read before the tab opens.
    expect(main.calls.some((call) => call.channel.startsWith('integrations.'))).toBe(false)
    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }))
    await flush()
    const section = screen.getByTestId('integrations-section')
    expect(within(section).getByTestId('integration-row').dataset.status).toBe('signed-in')
    expect(within(section).getByTestId('integration-cost').textContent).toBe('1 tool · ~25 tokens')
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
  })

  it('Settings → Integrations lists every Integration of the Machine and where it is used, an unused one too', async () => {
    const { default: MachineIntegrations, title } = await import('../../src/renderer/settings/IntegrationsSection')
    expect(title).toBe('Integrations')
    main.answers['integrations.machine'] = {
      ok: true,
      value: {
        items: [
          {
            integration: jira,
            status: { state: 'signed-in' },
            projects: [
              { id: 'p1', name: 'client-a-app', enabled: true },
              { id: 'p2', name: 'client-a-web', enabled: false },
            ],
          },
          { integration: notes, status: { state: 'needs-sign-in' }, projects: [] },
        ],
        dangling: [{ projectId: 'p3', name: 'client-b-app', count: 2 }],
      },
    }
    main.answers['integrations.cleanUp'] = { ok: true, value: { removed: 2 } }
    render(<MachineIntegrations />)
    await flush()
    const rows = screen.getAllByTestId('settings-integration')
    expect(rows.map((row) => within(row).getByTestId('settings-integration-used').textContent)).toEqual(['client-a-appOff in client-a-web', 'Not used in any Project'])
    expect(rows.map((row) => within(row).getByTestId('settings-integration-status').textContent)).toEqual(['Signed in', 'Sign-in needed'])
    expect(screen.getByTestId('settings-integrations-dangling').textContent).toContain('client-b-app (2)')
    fireEvent.click(screen.getByRole('button', { name: 'Clean up' }))
    await flush()
    expect(main.calls.filter((call) => call.channel === 'integrations.cleanUp')).toHaveLength(1)
    main.answers['integrations.remove'] = { ok: true, value: { status: 'confirm', projects: ['client-a-app'] } }
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Remove' }))
    await flush()
    expect(screen.getByTestId('settings-integration-confirm').textContent).toContain('enabled in client-a-app')
    expect(main.calls.filter((call) => call.channel === 'integrations.remove').map((call) => call.input)).toEqual([{ id: jira.id, confirmed: false }])
  })
})
