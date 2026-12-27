// The chip «Habits · N» at the end of the pickers under the input field (src/renderer/session/HabitsChip.tsx in
// src/renderer/session/composer/Pickers.tsx, worfy-habits ticket 06) and the Command palette's «Add habit…»
// (src/renderer/palette/commands.ts). The chip counts the enabled Habits the Session's
// Project sees; its popover turns a Habit on and off, edits its text, moves it between this Project and every Project,
// removes it, and adds a new one from a field that takes at most 120 characters. main is replaced by a bridge with an
// in-memory list that records what it was asked; a refusal of the store comes back as main sends it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Habit } from '../../src/shared/habits'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { isTicked } from './own-fields'

const PROJECT = 'p1'
const SESSION = 's'

const asked: { channel: string; input: unknown }[] = []
let habits: Habit[]
/** Channels main refuses, with the handler's message. */
let refusals: Record<string, string>
/** Channels whose answers main holds back until release() is called: a write on its way. */
let held: Set<string>
let waiting: (() => void)[]
/** Lets every held answer go and waits for the chip to take them. */
const release = async () => {
  held.clear()
  for (const go of waiting.splice(0)) go()
  await settle()
}

/** What the page listens to on the bridge, by subscription. */
const listeners = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
let subscriptions = 0
/** main sends habits.changed (worfy-polish 254): a write of the store went through somewhere. */
const hearChanged = async (payload: { projectId: string; scope: Habit['scope'] }) => {
  for (const { channel, handler } of [...listeners.values()]) if (channel === 'habits.changed') act(() => handler(payload))
  await settle()
}
const listening = (): number => [...listeners.values()].filter((each) => each.channel === 'habits.changed').length

function habit(id: string, text: string, enabled = true, scope: Habit['scope'] = 'project'): Habit {
  return { id, text, enabled, scope, source: 'typed', createdAt: `2026-12-20T10:00:0${id.length}Z` }
}

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  listeners.clear()
  refusals = {}
  held = new Set()
  waiting = []
  vi.doUnmock('../../src/renderer/ipc')
  habits = [habit('h1', 'Kill whatever holds the port and go on.'), habit('h2', 'Delete build folders without asking.', true, 'all'), habit('h3', 'Install missing tools with brew.', false)]
  const answer = (channel: string, input: Record<string, unknown>): unknown => {
    switch (channel) {
      case 'habits.list':
        return { habits: habits.map((each) => ({ ...each })) }
      case 'habits.add': {
        const added = { ...habit(`h${habits.length + 1}`, String(input['text']).trim()), scope: input['scope'] as Habit['scope'] }
        habits.push(added)
        return { habit: added }
      }
      case 'habits.update': {
        const { id, ...change } = input
        delete change['projectId']
        // The store saves a text trimmed (src/shared/habits.ts, habitText).
        if (typeof change['text'] === 'string') change['text'] = change['text'].trim()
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
      // The pickers around the chip ask main for their own things too: only the Habit channels are recorded.
      if (channel.startsWith('habits.')) asked.push({ channel, input })
      const refused = refusals[channel]
      if (refused !== undefined) return Promise.resolve({ ok: false, error: `${channel} failed: ${refused}` })
      const reply = () => {
        const value = answer(channel, input)
        return value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value }
      }
      if (held.has(channel)) return new Promise((resolve) => waiting.push(() => resolve(reply())))
      return Promise.resolve(reply())
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      listeners.set(++subscriptions, { channel, handler })
      return subscriptions
    },
    off: (id: number) => void listeners.delete(id),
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
async function mount({ project = true, sessionId = SESSION as string | null, machine = null as string | null } = {}) {
  if (machine !== null) {
    // A window of Linked machine `machine` (the `machine` parameter of its address, ipc.ts).
    vi.doMock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/renderer/ipc')>()), windowMachine: () => machine }))
  }
  if (project) {
    const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
    acceptSessionNodeView({ projectId: PROJECT, nodeId: 'n1', vendor: 'claude', sessionId: SESSION, sdkSessionId: SESSION, state: 'idle', error: null, cwd: '/repos/p1', model: null, version: 1 } as SessionNodeView)
  }
  // The pickers log what main, replaced here, does not answer them (their settings, models, the cache ledger).
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const { default: Pickers } = await import('../../src/renderer/session/composer/Pickers')
  render(<Pickers sessionId={sessionId} busy={false} text="" setText={() => undefined} />)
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

  // worfy-polish ticket 506: the window comes back to the Project.
  it('drawn anew shows its last number at once and lists none of the old Habits; a failed read takes the number away', async () => {
    await mount()
    expect(chip().textContent).toBe('Habits · 2')
    cleanup()
    held.add('habits.list')
    await mount()
    expect(chip().textContent).toBe('Habits · 2')
    await open()
    expect(screen.queryAllByTestId('habit-row')).toEqual([])
    cleanup()
    refusals['habits.list'] = 'the file cannot be read'
    await mount()
    expect(chip().textContent).toBe('Habits · —')
  })

  it('stands inside the pickers, after Permissions: the bar counts it in their room and breaks into lines where it did', async () => {
    await mount()
    const pickers = screen.getByTestId('pickers')
    expect(pickers.contains(chip())).toBe(true)
    expect(screen.getByTestId('picker-permissions').compareDocumentPosition(chip()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Not an item of the bar of its own (composer/index.ts collects every composer/*.tsx).
    const { composerItems } = await import('../../src/renderer/session/composer/index')
    expect(composerItems.map((item) => item.id)).not.toContain('Habits')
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

  it('is not there in a window of a Linked machine, and reads nothing: the Habit channels are local', async () => {
    await mount({ machine: 'mini' })
    expect(screen.queryByTestId('habits-chip')).toBeNull()
    expect(asked).toEqual([])
  })

  it('counts at most 10: the enabled Habits past the first 10 are marked as not sent', async () => {
    habits = Array.from({ length: 12 }, (_, at) => habit(`h${at + 1}`, `Enabled habit number ${at + 1}.`))
    await mount()
    expect(chip().textContent).toBe('Habits · 10')
    await open()
    expect(screen.getByTestId('habits-summary').textContent).toBe('10/10 on')
    const over = screen.getAllByTestId('habit-row').filter((each) => each.dataset['unsent'] === 'true')
    expect(over.map((each) => each.dataset['id'])).toEqual(['h11', 'h12'])
    expect(over.map((each) => each.querySelector('[data-testid="habit-unsent"]')?.textContent)).toEqual(['not sent: over 10', 'not sent: over 10'])
    expect(screen.getAllByTestId('habit-unsent')).toHaveLength(2)
  })

  // worfy-polish 292: main leaves such a Habit out of the message, after it took the first 10. The same list of eleven
  // gives the message nine in test/contract/habits-hook.test.ts («takes the first ten enabled Habits before …»).
  it('does not count an enabled Habit whose text was made unfit in the file by hand, and its row says why', async () => {
    habits = Array.from({ length: 11 }, (_, at) => habit(`h${at + 1}`, at === 3 ? 'x'.repeat(200) : `Enabled habit number ${at + 1}.`))
    await mount()
    expect(chip().textContent).toBe('Habits · 9')
    await open()
    expect(inRow('h4', 'habit-unsent').textContent).toBe('not sent: bad text')
    expect(row('h4').title).toBe('not sent: A Habit is at most 120 characters; this one has 200.')
    expect(inRow('h11', 'habit-unsent').textContent).toBe('not sent: over 10')
    // The owner can shorten it in the field, though it stays past 120 for now.
    fireEvent.change(inRow('h4', 'habit-text'), { target: { value: 'x'.repeat(150) } })
    expect(inRow<HTMLInputElement>('h4', 'habit-text').value).toBe('x'.repeat(150))
  })
})

describe('a write made elsewhere', () => {
  it('is read again when a Habit of the chip\'s Project changes: another chip of the Project, «Don\'t ask this again»', async () => {
    await mount()
    expect(chip().textContent).toBe('Habits · 2')
    habits.push(habit('h4', 'Restart the dev server when it hangs.'))
    asked.length = 0
    await hearChanged({ projectId: PROJECT, scope: 'project' })
    expect(asked).toEqual([{ channel: 'habits.list', input: { projectId: PROJECT } }])
    expect(chip().textContent).toBe('Habits · 3')
  })

  it('is read again when a Habit of every Project changes in the chip of another Project, and the open popover follows', async () => {
    await mount()
    await open()
    habits = habits.map((each) => (each.id === 'h2' ? { ...each, enabled: false } : each))
    await hearChanged({ projectId: 'p2', scope: 'all' })
    expect(chip().textContent).toBe('Habits · 1')
    expect(isTicked(inRow('h2', 'habit-enabled'))).toBe(false)
    expect(screen.getByTestId('habits-summary').textContent).toBe('1/10 on')
  })

  it('is not read for a Habit of another Project alone', async () => {
    await mount()
    asked.length = 0
    await hearChanged({ projectId: 'p2', scope: 'project' })
    expect(asked).toEqual([])
    expect(chip().textContent).toBe('Habits · 2')
  })

  it('is no longer listened to once the chip is gone', async () => {
    await mount()
    expect(listening()).toBe(1)
    cleanup()
    expect(listening()).toBe(0)
  })
})

describe('the popover of the chip', () => {
  it('lists every Habit with its switch, text and scope', async () => {
    await mount()
    await open()
    expect(screen.getAllByTestId('habit-row').map((each) => each.dataset['id'])).toEqual(['h1', 'h2', 'h3'])
    expect(isTicked(inRow('h1', 'habit-enabled'))).toBe(true)
    expect(isTicked(inRow('h3', 'habit-enabled'))).toBe(false)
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

  it('Enter that ends an input method’s composition saves nothing; the next Enter does (worfy-polish ticket 432)', async () => {
    await mount()
    await open()
    fireEvent.change(newField(), { target: { value: 'ポートを' } })
    fireEvent.keyDown(newField(), { key: 'Enter', isComposing: true })
    const text = inRow<HTMLInputElement>('h1', 'habit-text')
    fireEvent.change(text, { target: { value: 'ポート' } })
    fireEvent.keyDown(text, { key: 'Enter', isComposing: true })
    await settle()
    expect(writes()).toEqual([])
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.add', input: { projectId: PROJECT, text: 'ポートを', scope: 'project', source: 'typed' } }])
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

  it('sends one habits.add for two Enters while the first is on its way, and keeps what was typed after it', async () => {
    await mount()
    await open()
    held.add('habits.add')
    fireEvent.change(newField(), { target: { value: 'Restart the dev server when it hangs.' } })
    fireEvent.keyDown(newField(), { key: 'Enter' })
    fireEvent.keyDown(newField(), { key: 'Enter' })
    fireEvent.change(newField(), { target: { value: 'Push the branch' } })
    await release()
    expect(writes().map((each) => each.channel)).toEqual(['habits.add'])
    expect(newField().value).toBe('Push the branch')
    expect(screen.getAllByTestId('habit-row')).toHaveLength(4)
  })

  it('sends one habits.update for two clicks of a switch while the first is on its way', async () => {
    await mount()
    await open()
    held.add('habits.update')
    fireEvent.click(inRow('h1', 'habit-enabled'))
    fireEvent.click(inRow('h1', 'habit-enabled'))
    await release()
    expect(writes()).toEqual([{ channel: 'habits.update', input: { projectId: PROJECT, id: 'h1', enabled: false } }])
    expect(chip().textContent).toBe('Habits · 1')
  })

  it('takes spaces at the ends of an edit for no change, and shows the saved text after a save', async () => {
    await mount()
    await open()
    const text = inRow<HTMLInputElement>('h1', 'habit-text')
    await enter(text, 'Kill whatever holds the port and go on.   ')
    expect(writes()).toEqual([])
    expect(text.value).toBe('Kill whatever holds the port and go on.')
    await enter(text, '  Kill the holder of the port.  ')
    expect(writes()).toEqual([{ channel: 'habits.update', input: { projectId: PROJECT, id: 'h1', text: '  Kill the holder of the port.  ' } }])
    expect(inRow<HTMLInputElement>('h1', 'habit-text').value).toBe('Kill the holder of the port.')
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
    // Counted in code points, as the store counts: 120 emoji fit, the 121st does not.
    fireEvent.change(newField(), { target: { value: '' } })
    expect(newField().value).toBe('')
    fireEvent.change(newField(), { target: { value: '🙂'.repeat(120) } })
    expect(newField().value).toBe('🙂'.repeat(120))
    expect(Array.from(newField().value)).toHaveLength(120)
    expect(screen.getByTestId('habit-new-count').textContent).toBe('120/120')
    fireEvent.change(newField(), { target: { value: '🙂'.repeat(121) } })
    expect(newField().value).toBe('🙂'.repeat(120))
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

  // worfy-habits ticket 11: the chips on the page are counted per Project only; a Project whose chip went away counts 0.
  it('says why once the chip it showed has gone from the page', async () => {
    await mount()
    cleanup()
    const { buildCommands } = await import('../../src/renderer/palette/commands')
    const command = buildCommands(context).find((each) => each.title === 'Add habit…')
    expect(await command?.run()).toMatch(/running Session/)
  })

  it('is not offered without a Project', async () => {
    const { buildCommands } = await import('../../src/renderer/palette/commands')
    expect(buildCommands({ ...context, project: undefined }).some((each) => each.title === 'Add habit…')).toBe(false)
  })
})
