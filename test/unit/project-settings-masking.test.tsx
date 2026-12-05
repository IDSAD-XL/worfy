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

async function open(props: { machine?: string | null } = {}): Promise<{ onClose: () => void }> {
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

  it('on a Linked machine the word list is not asked for: it is edited on the Machine of the Project', async () => {
    await open({ machine: 'machine-b' })
    expect(main.calls.some((call) => call.channel === 'projects.masking.words.get')).toBe(false)
    expect(within(masking()).queryByRole('textbox', { name: 'Own words' })).toBeNull()
    expect(within(masking()).getByText(/edited on the Machine of the Project/)).toBeTruthy()
  })
})
