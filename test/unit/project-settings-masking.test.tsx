import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSettings } from '../../src/renderer/shell/ProjectSettings'

// "Masking" in "Project settings…" (worfy-prompt-privacy ticket 05): the level slider, the category switches over the
// level, Detect only and the own word list; a Project that never chose shows «Secrets» (ticket 09). main is replaced:
// what it answers is set by each test, and what it was asked is recorded.

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
const main = vi.hoisted(() => ({
  answers: {} as Record<string, Answer>,
  calls: [] as { machine: string | null | undefined; channel: string; input: unknown }[],
  readOnly: {} as Record<string, string>,
}))
const answer = (machine: string | null | undefined, channel: string, input: unknown): Promise<Answer> => {
  main.calls.push({ machine, channel, input })
  return Promise.resolve(main.answers[channel] ?? { ok: false, error: `no answer for ${channel}` })
}
vi.mock('../../src/renderer/ipc', () => ({
  invoke: (channel: string, input?: unknown) => answer(undefined, channel, input),
  invokeOn: (machine: string | null, channel: string, input?: unknown) => answer(machine, channel, input),
  windowMachine: () => null,
  hasPreloadBridge: () => false,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({
  useReadOnly: (machine: string | null) => main.readOnly[machine ?? ''] ?? null,
}))

const TEMPLATES = { shipTicket: '/ship-ticket {epic} {NN}', runWave: '', gateQueue: '', prReply: '', fixChecks: '', resolveConflicts: '', addressComments: '', ownerCheck: '' }
const PROJECT = { id: 'demo-00000001', name: 'demo' }

async function open(props: { machine?: string | null; project?: { id: string; name: string; path: string } } = {}): Promise<{ onClose: () => void }> {
  const onClose = vi.fn()
  render(<ProjectSettings project={PROJECT} onClose={onClose} {...props} />)
  await act(async () => {})
  return { onClose }
}
const save = async (): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  })
}
const sent = (channel: string): unknown => main.calls.find((call) => call.channel === channel)?.input
const masking = (): HTMLElement => screen.getByRole('region', { name: 'Masking' })
const level = (): HTMLInputElement => within(masking()).getByRole('slider', { name: 'Masking level' })
const category = (name: string): HTMLElement => within(within(masking()).getByRole('group', { name: 'Masking categories' })).getByRole('switch', { name })
const detectOnly = (): HTMLElement => within(masking()).getByRole('switch', { name: 'Detect only' })
const words = (): HTMLTextAreaElement => within(masking()).getByRole('textbox', { name: 'Own words' })

beforeEach(() => {
  main.calls.length = 0
  main.readOnly = {}
  main.answers = {
    'projects.settings.get': { ok: true, value: { actionTemplates: TEMPLATES } },
    'projects.settings.set': { ok: true, value: { actionTemplates: TEMPLATES } },
    'projects.masking.words.get': { ok: true, value: { words: ['Globex'] } },
    'projects.masking.words.set': { ok: true, value: { words: [] } },
    'terminal.shells': { ok: true, value: [] },
    'projects.reviewer.get': { ok: true, value: { status: 'none' } },
  }
})

afterEach(() => {
  cleanup()
})

describe('Masking in Project settings', () => {
  it('shows «Secrets» for a Project without the field (ticket 09), and a Save that touches nothing of it sends no masking and no words', async () => {
    await open()
    expect(level().value).toBe('1')
    expect(level().getAttribute('aria-valuetext')).toBe('Secrets')
    expect(category('Secrets').getAttribute('aria-checked')).toBe('true')
    expect(category('Contacts').getAttribute('aria-checked')).toBe('false')
    expect(detectOnly().getAttribute('aria-checked')).toBe('false')
    expect(words().value).toBe('Globex')
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES } })
    expect(sent('projects.masking.words.set')).toBeUndefined()
  })

  it('shows a word of any length and one of many lines, each on a line, and a Save adds to them (worfy-polish 532)', async () => {
    const token = 'aB3dE5fG7h'.repeat(60)
    main.answers['projects.masking.words.get'] = { ok: true, value: { words: ['Globex', token, 'BEGIN\nline one\n  END'] } }
    await open()
    expect(words().value).toBe(`Globex\n${token}\nBEGIN line one END`)
    await save()
    expect(sent('projects.masking.words.set')).toBeUndefined()
    fireEvent.change(words(), { target: { value: `${token}\nBEGIN line one END\nInitech` } })
    await save()
    expect(sent('projects.masking.words.set')).toStrictEqual({ id: PROJECT.id, words: [token, 'BEGIN line one END', 'Initech'] })
  })

  it('the level slider turns on the categories of the level and saves the level', async () => {
    await open()
    fireEvent.change(level(), { target: { value: '2' } })
    expect(level().getAttribute('aria-valuetext')).toBe('Secrets + contacts')
    expect(category('Secrets').getAttribute('aria-checked')).toBe('true')
    expect(category('Contacts').getAttribute('aria-checked')).toBe('true')
    expect(category('People').getAttribute('aria-checked')).toBe('false')
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secretsContacts', mode: 'mask' } } })
  })

  it('a category switch turns it on or off over the level and saves only the difference', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, masking: { level: 'secrets', mode: 'mask' } } }
    await open()
    expect(level().value).toBe('1')
    fireEvent.click(category('Finance'))
    fireEvent.click(category('Identifiers'))
    expect(category('Finance').getAttribute('aria-checked')).toBe('false')
    expect(category('Identifiers').getAttribute('aria-checked')).toBe('true')
    // Back to what the level says: no override is kept for it.
    fireEvent.click(category('Identifiers'))
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secrets', categories: { finance: false }, mode: 'mask' } } })
  })

  it('moving the slider drops the category switches made over the previous level', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, masking: { level: 'secrets', categories: { finance: false }, mode: 'mask' } } }
    await open()
    expect(category('Finance').getAttribute('aria-checked')).toBe('false')
    fireEvent.change(level(), { target: { value: '2' } })
    expect(category('Finance').getAttribute('aria-checked')).toBe('true')
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secretsContacts', mode: 'mask' } } })
  })

  it('Detect only turned off goes back to Mask', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, masking: { level: 'secrets', mode: 'detect' } } }
    await open()
    expect(detectOnly().getAttribute('aria-checked')).toBe('true')
    fireEvent.click(detectOnly())
    expect(detectOnly().getAttribute('aria-checked')).toBe('false')
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secrets', mode: 'mask' } } })
  })

  it('Detect only switches the mode', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, masking: { level: 'allPersonal', mode: 'mask' } } }
    await open()
    fireEvent.click(detectOnly())
    expect(detectOnly().getAttribute('aria-checked')).toBe('true')
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, masking: { level: 'allPersonal', mode: 'detect' } } })
  })

  it('the word list, one word per line, goes to its own local channel on Save and never into the settings', async () => {
    const { onClose } = await open()
    fireEvent.change(words(), { target: { value: 'Globex\n  Initech \n\ndb.internal.lan' } })
    await save()
    expect(sent('projects.masking.words.set')).toStrictEqual({ id: PROJECT.id, words: ['Globex', 'Initech', 'db.internal.lan'] })
    expect(JSON.stringify(sent('projects.settings.set'))).not.toContain('Initech')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a refused word list keeps the window open with the reason', async () => {
    main.answers['projects.masking.words.set'] = { ok: false, error: 'the word list cannot be saved' }
    const { onClose } = await open()
    fireEvent.change(words(), { target: { value: 'Initech' } })
    await save()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('the word list cannot be saved')).toBeTruthy()
  })

  it('a word list that cannot be read shows why instead of the field, raises no alert, and Save of the rest works', async () => {
    main.answers['projects.masking.words.get'] = { ok: false, error: 'the own word list is not available' }
    const { onClose } = await open()
    expect(within(masking()).queryByRole('textbox', { name: 'Own words' })).toBeNull()
    expect(within(masking()).getByText(/Own words cannot be read: the own word list is not available/)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(level(), { target: { value: '2' } })
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: TEMPLATES, masking: { level: 'secretsContacts', mode: 'mask' } } })
    expect(sent('projects.masking.words.set')).toBeUndefined()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a word list lost with its file shows an empty field with the reason; Save sends it as it stands (worfy-polish ticket 437)', async () => {
    main.answers['projects.masking.words.get'] = { ok: true, value: { words: [], lost: 'masking/store.json was damaged' } }
    const { onClose } = await open()
    expect(words().value).toBe('')
    expect(within(masking()).getByText(/Own words cannot be read: masking\/store\.json was damaged/)).toBeTruthy()
    await save()
    expect(sent('projects.masking.words.set')).toStrictEqual({ id: PROJECT.id, words: [] })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a lost word list is no edit of the person: Cancel asks nothing (worfy-polish ticket 437)', async () => {
    main.answers['projects.masking.words.get'] = { ok: true, value: { words: [], lost: 'masking/store.json was damaged' } }
    const { onClose } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('on a Linked machine the word list is not asked for: it is edited on the Machine of the Project', async () => {
    await open({ machine: 'machine-b' })
    expect(main.calls.some((call) => call.channel === 'projects.masking.words.get')).toBe(false)
    expect(within(masking()).queryByRole('textbox', { name: 'Own words' })).toBeNull()
    expect(within(masking()).getByText(/edited on the Machine of the Project/)).toBeTruthy()
  })
})

describe('closing Project settings with edits not saved (worfy-polish 400)', () => {
  const OWN = 'Globex\nInitech\ndb.internal.lan'
  const question = (): HTMLElement | null => screen.queryByRole('alertdialog', { name: 'Close without saving your edits?' })
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  const template = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>('Ship ticket')
  const escape = (): void => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  const pressBeside = (): void => void fireEvent.mouseDown(screen.getByTestId('project-settings').parentElement!)
  const type = (field: HTMLElement, value: string): void => void fireEvent.change(field, { target: { value } })
  /** Waits for main to answer one channel later, when the test says so. */
  function hold(channel: string): (value: Answer) => Promise<void> {
    let settle: (value: Answer) => void = () => undefined
    main.answers[channel] = new Promise<Answer>((resolve) => (settle = resolve)) as unknown as Answer
    return (value) => act(async () => settle(value))
  }

  it.each([
    ['own words', words, OWN],
    ['a template of an action', template, '/ship-ticket {epic} {NN} carefully'],
  ])('Esc over %s asks; "Keep editing", and Esc at the question, go back to them as they were typed', async (_what, field, typed) => {
    const { onClose } = await open()
    act(() => field().focus())
    type(field(), typed)
    for (const back of [() => fireEvent.click(button('Keep editing')), escape]) {
      escape()
      expect(question()).not.toBeNull()
      expect(document.activeElement).toBe(button('Keep editing'))
      // Nothing to press by mistake while the question stands.
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
      back()
      expect(question()).toBeNull()
      expect(field().value).toBe(typed)
      expect(document.activeElement).toBe(field())
    }
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Cancel asks too, a press beside the window does not close it, and only "Discard edits" does, with nothing saved', async () => {
    const { onClose } = await open()
    type(words(), OWN)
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
    expect(sent('projects.settings.set')).toBeUndefined()
    expect(sent('projects.masking.words.set')).toBeUndefined()
  })

  const choose = (id: string, option: string): void => {
    fireEvent.click(screen.getByTestId(id))
    fireEvent.click(screen.getByRole('option', { name: option }))
  }
  const flip = (name: string) => (): void => void fireEvent.click(screen.getByRole('switch', { name }))
  it.each([
    ['a template', () => type(template(), 'x'), () => type(template(), TEMPLATES.shipTicket)],
    ['the own words', () => type(words(), OWN), () => type(words(), 'Globex\n')],
    // No shell saved shows PowerShell: chosen by hand it says the same.
    ['the shell', () => choose('project-settings-shell', 'Git Bash'), () => choose('project-settings-shell', 'PowerShell (pwsh)')],
    ['the Default vendor', () => choose('project-settings-vendor', 'Codex'), () => choose('project-settings-vendor', 'None (Claude Code)')],
    ['the PR inbox', flip('Read pull requests from GitHub'), flip('Read pull requests from GitHub')],
    ['the Masking level', () => type(level(), '3'), () => type(level(), '1')],
    ['a Masking category', flip('Contacts'), flip('Contacts')],
  ])('%s changed asks, and a further edit answers; taken back, the window closes at once', async (_what, edit, takeBack) => {
    main.answers['terminal.shells'] = {
      ok: true,
      value: [
        { id: 'powershell', label: 'PowerShell (pwsh)', found: true },
        { id: 'git-bash', label: 'Git Bash', found: true },
      ],
    }
    const { onClose } = await open()
    edit()
    escape()
    expect(question()).not.toBeNull()
    takeBack()
    expect(question()).toBeNull()
    escape()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a folder taken off the list, and the default templates put back, are edits too', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: { ...TEMPLATES, runWave: 'mine' }, productWriteFolders: ['/work/notes', '/work/drafts'] } }
    main.answers['projects.settings.defaults'] = { ok: true, value: { actionTemplates: TEMPLATES } }
    const { onClose } = await open()
    fireEvent.click(button('Remove /work/notes'))
    escape()
    expect(question()).not.toBeNull()
    fireEvent.click(button('Remove /work/drafts'))
    expect(question()).toBeNull()
    cleanup()
    const reset = await open()
    await act(async () => void fireEvent.click(button('Reset to default')))
    escape()
    expect(question()).not.toBeNull()
    fireEvent.click(button('Keep editing'))
    type(screen.getByLabelText('Run wave'), 'mine')
    escape()
    expect(onClose).not.toHaveBeenCalled()
    expect(reset.onClose).toHaveBeenCalledOnce()
    cleanup()
    // Defaults that are what was there say the same, in whatever order main names the actions.
    main.answers['projects.settings.defaults'] = { ok: true, value: { actionTemplates: Object.fromEntries(Object.entries({ ...TEMPLATES, runWave: 'mine' }).reverse()) } }
    const same = await open()
    await act(async () => void fireEvent.click(button('Reset to default')))
    escape()
    expect(same.onClose).toHaveBeenCalledOnce()
  })

  it('on the Integrations tab Esc and Close ask about the edits of General; another tab takes the question back', async () => {
    main.answers['integrations.list'] = { ok: true, value: { items: [] } }
    const { onClose } = await open()
    type(words(), OWN)
    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }))
    await act(async () => {})
    act(() => button('Close').focus())
    fireEvent.click(button('Close'))
    expect(question()).not.toBeNull()
    fireEvent.click(button('Keep editing'))
    expect(document.activeElement).toBe(button('Close'))
    escape()
    expect(question()).not.toBeNull()
    act(() => screen.getByRole('tab', { name: 'General' }).focus())
    fireEvent.click(screen.getByRole('tab', { name: 'General' }))
    expect(question()).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'General' }))
    expect(words().value).toBe(OWN)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('while a Save runs it neither closes nor asks, and saves once; saved, it closes without a question', async () => {
    const answer = hold('projects.settings.set')
    const { onClose } = await open()
    type(template(), 'x')
    act(() => template().focus())
    // Enter in a field is a Save, and it answers the question.
    escape()
    fireEvent.keyDown(template(), { key: 'Enter' })
    expect(question()).toBeNull()
    fireEvent.keyDown(template(), { key: 'Enter' })
    act(() => template().focus())
    escape()
    pressBeside()
    fireEvent.click(button('Cancel'))
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await answer({ ok: true, value: { actionTemplates: TEMPLATES } })
    expect(question()).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
    expect(main.calls.filter((call) => call.channel === 'projects.settings.set')).toHaveLength(1)
  })

  it('a refused word list after the rest was saved: only the words are still unsaved', async () => {
    main.answers['projects.settings.get'] = { ok: true, value: { actionTemplates: TEMPLATES, productWriteFolders: ['/work/notes'] } }
    main.answers['projects.masking.words.set'] = { ok: false, error: 'the word list cannot be saved' }
    const { onClose } = await open()
    type(template(), 'x')
    flip('Read pull requests from GitHub')()
    type(level(), '3')
    choose('project-settings-vendor', 'Codex')
    fireEvent.click(button('Remove /work/notes'))
    type(words(), OWN)
    await save()
    escape()
    expect(question()).not.toBeNull()
    type(words(), 'Globex')
    // What is turned back is a change of what was saved a moment ago, and is sent; the removed folder is not sent again.
    flip('Read pull requests from GitHub')()
    type(level(), '1')
    choose('project-settings-vendor', 'None (Claude Code)')
    main.calls.length = 0
    await save()
    expect(sent('projects.settings.set')).toStrictEqual({ id: PROJECT.id, settings: { actionTemplates: { ...TEMPLATES, shipTicket: 'x' }, defaultVendor: null, prInbox: true, masking: { level: 'secrets', mode: 'mask' } } })
    expect(onClose).toHaveBeenCalledOnce()
    cleanup()
    const again = await open()
    type(template(), 'x')
    type(words(), OWN)
    await save()
    type(words(), 'Globex')
    escape()
    expect(question()).toBeNull()
    expect(again.onClose).toHaveBeenCalledOnce()
  })

  it('a refused Save keeps the window with its edits, and it can be closed and saved again', async () => {
    main.answers['projects.settings.set'] = { ok: false, error: 'the settings cannot be saved' }
    const { onClose } = await open()
    type(template(), 'x')
    await save()
    await save()
    expect(main.calls.filter((call) => call.channel === 'projects.settings.set')).toHaveLength(2)
    act(() => template().focus())
    escape()
    expect(question()).not.toBeNull()
    expect(template().value).toBe('x')
    fireEvent.click(button('Discard edits'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('own words saved under "Edit profile…" are no edit any more (worfy-polish 402)', async () => {
    const answer = hold('projects.masking.words.set')
    const { onClose } = await open({ project: { ...PROJECT, path: '/repos/demo' } })
    type(words(), `${OWN}\n\n`)
    fireEvent.click(button('Save'))
    await act(async () => void fireEvent.click(button('Edit profile…')))
    await answer({ ok: true, value: { words: OWN.split('\n') } })
    escape()
    expect(onClose).not.toHaveBeenCalled()
    act(() => template().focus())
    escape()
    expect(question()).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('"Edit profile…" opened while a Save runs stays when it is saved; the settings under it then close without a question', async () => {
    const profile = (): HTMLElement | null => screen.queryByRole('dialog', { name: /^Edit profile/ })
    const answer = hold('projects.settings.set')
    const { onClose } = await open({ project: { ...PROJECT, path: '/repos/demo' } })
    type(template(), 'x')
    fireEvent.click(button('Save'))
    await act(async () => void fireEvent.click(button('Edit profile…')))
    expect(profile()).not.toBeNull()
    await answer({ ok: true, value: { actionTemplates: TEMPLATES } })
    expect(profile()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    escape()
    expect(profile()).toBeNull()
    act(() => template().focus())
    escape()
    expect(question()).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each(['projects.settings.set', 'projects.masking.words.set'])('a Save that went through under "Edit profile…" takes the reason of the refused one before it (%s) away', async (refused) => {
    const saved = main.answers[refused]!
    main.answers[refused] = { ok: false, error: 'the disk is full' }
    const { onClose } = await open({ project: { ...PROJECT, path: '/repos/demo' } })
    type(words(), OWN)
    await save()
    const reason = (): HTMLElement | null => screen.queryByText('the disk is full')
    expect(reason()).not.toBeNull()
    main.answers[refused] = saved
    const answer = hold('projects.settings.set')
    fireEvent.click(button('Save'))
    // Not known yet whether this one goes through.
    expect(reason()).not.toBeNull()
    await act(async () => void fireEvent.click(button('Edit profile…')))
    await answer({ ok: true, value: { actionTemplates: TEMPLATES } })
    expect(onClose).not.toHaveBeenCalled()
    expect(reason()).toBeNull()
  })

  it('a refused word list says its reason in place of the one before it', async () => {
    main.answers['projects.settings.set'] = { ok: false, error: 'the disk is full' }
    await open()
    type(words(), OWN)
    await save()
    main.answers['projects.settings.set'] = { ok: true, value: { actionTemplates: TEMPLATES } }
    main.answers['projects.masking.words.set'] = { ok: false, error: 'the word list cannot be saved' }
    await save()
    expect(screen.getByRole('alert').textContent).toBe('the word list cannot be saved')
  })
})
