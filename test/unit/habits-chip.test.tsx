// The chip «Habits · N» under the input field (src/renderer/session/composer/Habits.tsx, worfy-habits ticket 06) and the
// Command palette's «Add habit…» (src/renderer/palette/commands.ts). The chip counts the enabled Habits the Session's
// Project sees; its popover turns a Habit on and off, edits its text, moves it between this Project and every Project,
// removes it, and adds a new one from a field that takes at most 120 characters. main is replaced by a bridge with an
// in-memory list that records what it was asked; a refusal of the store comes back as main sends it.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Habit } from '../../src/shared/habits'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'

const PROJECT = 'p1'
const SESSION = 's'

const asked: { channel: string; input: unknown }[] = []
let habits: Habit[]
/** Channels main refuses, with the handler's message. */
let refusals: Record<string, string>

function habit(id: string, text: string, enabled = true, scope: Habit['scope'] = 'project'): Habit {
  return { id, text, enabled, scope, source: 'typed', createdAt: `2026-12-20T10:00:0${id.length}Z` }
}

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  refusals = {}
  habits = [habit('h1', 'Kill whatever holds the port and go on.'), habit('h2', 'Delete build folders without asking.', true, 'all'), habit('h3', 'Install missing tools with brew.', false)]
  const answer = (channel: string, input: Record<string, unknown>): unknown => {
    switch (channel) {
      case 'habits.list':
        return { habits: habits.map((each) => ({ ...each })), maxEnabled: 10 }
      case 'habits.add': {
        const added = { ...habit(`h${habits.length + 1}`, String(input['text']).trim()), scope: input['scope'] as Habit['scope'] }
        habits.push(added)
        return { habit: added }
      }
      case 'habits.update': {
        const { id, ...change } = input
        delete change['projectId']
        habits = habits.map((each) => (each.id === id ? { ...each, ...change } : each))
        return { habit: habits.find((each) => each.id === id) }
      }
      case 'habits.remove':
        habits = habits.filter((each) => each.id !== input['id'])
        return {}
      default:
        return undefined
    }
  }
  const bridge = {
    invoke: (channel: string, input: Record<string, unknown>) => {
      asked.push({ channel, input })
      const refused = refusals[channel]
      if (refused !== undefined) return Promise.resolve({ ok: false, error: `${channel} failed: ${refused}` })
      const value = answer(channel, input)
      return Promise.resolve(value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** Lets main's answers and Base UI's own effects and timers finish. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

/** The writes the chip asked main for, in order. */
const writes = (): { channel: string; input: unknown }[] => asked.filter((each) => each.channel !== 'habits.list')

/** Session `s` runs on a Session Node of Project p1 unless `project` is false; renders the chip of `sessionId`. */
async function mount({ project = true, sessionId = SESSION as string | null } = {}) {
  if (project) {
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    acceptSessionNodeView({ projectId: PROJECT, nodeId: 'n1', vendor: 'claude', sessionId: SESSION, sdkSessionId: SESSION, state: 'idle', error: null, cwd: '/repos/p1', model: null, version: 1 } as SessionNodeView)
  }
  const { default: Habits } = await import('../../src/renderer/session/composer/Habits')
  render(<Habits sessionId={sessionId} busy={false} text="" setText={() => undefined} />)
  await settle()
}

const chip = (): HTMLButtonElement => screen.getByTestId<HTMLButtonElement>('habits-chip')
const popover = (): HTMLElement | null => screen.queryByTestId('habits-popover')
const row = (id: string): HTMLElement => screen.getAllByTestId('habit-row').find((each) => each.dataset['id'] === id) as HTMLElement
const inRow = <T extends HTMLElement>(id: string, testId: string): T => row(id).querySelector(`[data-testid="${testId}"]`) as T
const newField = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>('habit-new')

async function open() {
  fireEvent.click(chip())
  await settle()
  expect(popover()).not.toBeNull()
}

async function enter(input: HTMLInputElement, value: string) {
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await settle()
}

describe('the chip «Habits · N»', () => {
  it('counts the enabled Habits of the Session\'s Project, those of every Project too, and not the disabled ones', async () => {
    await mount()
    expect(asked[0]).toEqual({ channel: 'habits.list', input: { projectId: PROJECT } })
    expect(chip().textContent).toBe('Habits · 2')
  })

  it('is not there for a Session without a Project, and reads nothing', async () => {
    await mount({ project: false })
    expect(screen.queryByTestId('habits-chip')).toBeNull()
    expect(asked).toEqual([])
  })

  it('is not there while no Session runs', async () => {
    await mount({ sessionId: null })
    expect(screen.queryByTestId('habits-chip')).toBeNull()
  })
})

describe('the popover of the chip', () => {
  it('lists every Habit with its switch, text and scope', async () => {
    await mount()
    await open()
    expect(screen.getAllByTestId('habit-row').map((each) => each.dataset['id'])).toEqual(['h1', 'h2', 'h3'])
    expect(inRow<HTMLInputElement>('h1', 'habit-enabled').checked).toBe(true)
    expect(inRow<HTMLInputElement>('h3', 'habit-enabled').checked).toBe(false)
    expect(inRow<HTMLInputElement>('h2', 'habit-text').value).toBe('Delete build folders without asking.')
    expect(inRow('h2', 'habit-scope-all').getAttribute('aria-pressed')).toBe('true')
    expect(inRow('h1', 'habit-scope-project').getAttribute('aria-pressed')).toBe('true')
  })

  it('adds a Habit of this Project typed in the field with Enter, and the count follows', async () => {
    await mount()
    await open()
    await enter(newField(), 'Restart the dev server when it hangs.')
    expect(writes()).toEqual([{ channel: 'habits.add', input: { projectId: PROJECT, text: 'Restart the dev server when it hangs.', scope: 'project', source: 'typed' } }])
    expect(newField().value).toBe('')
    expect(chip().textContent).toBe('Habits · 3')
    expect(screen.getAllByTestId('habit-row')).toHaveLength(4)
  })

  it('sends nothing for an empty field', async () => {
    await mount()
    await open()
    await enter(newField(), '   ')
    expect(writes()).toEqual([])
  })

  it('turns a Habit off and on with its switch', async () => {
    await mount()
    await open()
    fireEvent.click(inRow('h1', 'habit-enabled'))
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.update', input: { projectId: PROJECT, id: 'h1', enabled: false } }])
    expect(chip().textContent).toBe('Habits · 1')
    fireEvent.click(inRow('h3', 'habit-enabled'))
    await settle()
    expect(writes()[1]).toEqual({ channel: 'habits.update', input: { projectId: PROJECT, id: 'h3', enabled: true } })
    expect(chip().textContent).toBe('Habits · 2')
  })

  it('saves an edited text with Enter, and not before', async () => {
    await mount()
    await open()
    const text = inRow<HTMLInputElement>('h1', 'habit-text')
    fireEvent.change(text, { target: { value: 'Kill the process on the port and go on.' } })
    await settle()
    expect(writes()).toEqual([])
    fireEvent.keyDown(text, { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.update', input: { projectId: PROJECT, id: 'h1', text: 'Kill the process on the port and go on.' } }])
  })

  it('moves a Habit between this Project and every Project', async () => {
    await mount()
    await open()
    fireEvent.click(inRow('h1', 'habit-scope-all'))
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.update', input: { projectId: PROJECT, id: 'h1', scope: 'all' } }])
    expect(inRow('h1', 'habit-scope-all').getAttribute('aria-pressed')).toBe('true')
  })

  it('removes a Habit', async () => {
    await mount()
    await open()
    fireEvent.click(inRow('h2', 'habit-remove'))
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.remove', input: { projectId: PROJECT, id: 'h2' } }])
    expect(chip().textContent).toBe('Habits · 1')
    expect(screen.getAllByTestId('habit-row').map((each) => each.dataset['id'])).toEqual(['h1', 'h3'])
  })

  it('counts the characters up to 120 and does not take the 121st, in the new field and in a Habit\'s text', async () => {
    await mount()
    await open()
    expect(screen.getByTestId('habit-new-count').textContent).toBe('0/120')
    fireEvent.change(newField(), { target: { value: 'a'.repeat(120) } })
    expect(newField().value).toHaveLength(120)
    expect(screen.getByTestId('habit-new-count').textContent).toBe('120/120')
    fireEvent.change(newField(), { target: { value: 'a'.repeat(121) } })
    expect(newField().value).toHaveLength(120)
    // An emoji is one character, as the store counts it.
    fireEvent.change(newField(), { target: { value: '🙂'.repeat(120) } })
    expect(screen.getByTestId('habit-new-count').textContent).toBe('120/120')
    const text = inRow<HTMLInputElement>('h1', 'habit-text')
    fireEvent.change(text, { target: { value: 'b'.repeat(121) } })
    expect(text.value).toBe('Kill whatever holds the port and go on.')
  })

  it('shows the store\'s refusal as text in the popover, and the field keeps what was typed', async () => {
    await mount()
    await open()
    refusals['habits.add'] = 'A Session takes at most 10 enabled Habits (its Project\'s and those of every Project): turn one off or remove it first.'
    await enter(newField(), 'Push the branch without asking.')
    expect(screen.getByTestId('habits-error').textContent).toBe(refusals['habits.add'])
    expect(newField().value).toBe('Push the branch without asking.')
    delete refusals['habits.add']
    refusals['habits.update'] = 'A Habit needs at least 3 characters.'
    await enter(inRow<HTMLInputElement>('h1', 'habit-text'), 'ab')
    expect(screen.getByTestId('habits-error').textContent).toBe('A Habit needs at least 3 characters.')
  })

  it('closes on Esc', async () => {
    await mount()
    await open()
    fireEvent.keyDown(newField(), { key: 'Escape' })
    await settle()
    expect(popover()).toBeNull()
  })
})

describe('«Add habit…» of the Command palette', () => {
  const context = {
    project: { id: PROJECT, name: 'one', path: '/repos/p1', branch: 'main' },
    projects: [],
    view: 'canvas' as const,
    model: undefined,
    layoutNodes: [],
    history: [],
    adrs: [],
    tagFilter: null,
    createItems: [],
    linked: [],
    update: null,
  }

  it('shows the Session view and opens the popover with the focus in the new Habit\'s field', async () => {
    await mount()
    const { buildCommands } = await import('../../src/renderer/palette/commands')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const command = buildCommands(context).find((each) => each.title === 'Add habit…')
    expect(command).toBeDefined()
    let result: string | undefined
    await act(async () => {
      result = await command?.run()
    })
    await settle()
    expect(result).toBeUndefined()
    expect(useNavigation.getState().view).toBe('session')
    expect(popover()).not.toBeNull()
    // Base UI moves the focus into the popup on a frame of its own.
    await waitFor(() => expect(document.activeElement).toBe(newField()))
  })

  it('says why when no Session of the Project shows the chip', async () => {
    await mount({ project: false })
    const { buildCommands } = await import('../../src/renderer/palette/commands')
    const command = buildCommands(context).find((each) => each.title === 'Add habit…')
    expect(await command?.run()).toMatch(/running Session/)
    expect(popover()).toBeNull()
  })

  it('is not offered without a Project', async () => {
    const { buildCommands } = await import('../../src/renderer/palette/commands')
    expect(buildCommands({ ...context, project: undefined }).some((each) => each.title === 'Add habit…')).toBe(false)
  })
})
