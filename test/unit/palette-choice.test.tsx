// What the Command palette runs, and what it says afterwards (worfy-polish ticket 458). The selection is
// the command, not its place: the list is built again with every change of the Tickets, an Update, the PR
// inbox or the gate queue. And a command outlives the palette it was picked in: its refusal still reaches
// the person, its success closes no other palette, and it does not start twice.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProjectsState } from '../../src/shared/ipc/projects'
import { updateSnapshotSchema } from '../../src/shared/ipc/update'
import { CommandPalette, PaletteBody } from '../../src/renderer/palette/CommandPalette'
import type { PaletteCommand } from '../../src/renderer/palette/commands'
import { acceptProjectsState } from '../../src/renderer/projects/useProjects'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { useUpdateStore } from '../../src/renderer/update/store'

const globals = globalThis as { worfy?: WorfyBridge }

const option = (id: string) => document.querySelector<HTMLElement>(`[data-testid="palette-option"][data-command="${id}"]`)
const active = () => document.querySelector<HTMLElement>('[data-testid="palette-option"][data-active="true"]')?.dataset['command'] ?? null
const field = () => screen.getByTestId('palette-input')
const enter = () => fireEvent.keyDown(field(), { key: 'Enter' })
const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

beforeEach(() => {
  document.documentElement.dataset.platform = 'mac'
  resetToasts()
  // jsdom has no scrollIntoView; the palette calls it for the active row.
  Element.prototype.scrollIntoView = () => undefined
})

afterEach(() => {
  cleanup()
  delete globals.worfy
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

describe('the selected command when the list is built again', () => {
  const ship = (num: string): PaletteCommand & { run: ReturnType<typeof vi.fn> } => ({
    id: `ship-ticket:e/${num}`,
    group: 'Action',
    title: `Ship ticket e/${num}`,
    run: vi.fn(() => undefined),
  })
  const [four, five, six] = [ship('04'), ship('05'), ship('06')]
  const body = (...commands: PaletteCommand[]) => <PaletteBody commands={commands} empty="Nothing matches" onClose={() => undefined} />

  beforeEach(() => {
    for (const each of [four, five, six]) each.run.mockClear()
  })

  it('stays on the command when a new one comes above it: Enter runs the command selected', () => {
    const view = render(body(five, six))
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(active()).toBe(six.id)
    view.rerender(body(four, five, six))
    expect(active()).toBe(six.id)
    enter()
    expect(six.run).toHaveBeenCalledTimes(1)
    expect(five.run).not.toHaveBeenCalled()
  })

  it('stays on the command when the one above it goes away', () => {
    const view = render(body(four, five, six))
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    view.rerender(body(five, six))
    enter()
    expect(five.run).toHaveBeenCalledTimes(1)
    expect(six.run).not.toHaveBeenCalled()
  })

  it('the first row, selected by opening the palette, is kept the same way', () => {
    const view = render(body(five, six))
    expect(active()).toBe(five.id)
    view.rerender(body(four, five, six))
    enter()
    expect(five.run).toHaveBeenCalledTimes(1)
    expect(four.run).not.toHaveBeenCalled()
  })

  it('a command that is gone leaves nothing selected and says so: Enter runs nothing until another row is selected', () => {
    const view = render(body(four, five, six))
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    view.rerender(body(four, six))
    expect(active()).toBeNull()
    expect(field().hasAttribute('aria-activedescendant')).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('“Ship ticket e/05” is no longer in the list. Select another command.')
    enter()
    for (const each of [four, five, six]) expect(each.run).not.toHaveBeenCalled()

    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    expect(active()).toBe(four.id)
    expect(screen.queryByRole('status')).toBeNull()
    enter()
    expect(four.run).toHaveBeenCalledTimes(1)
  })

  it('from a command that is gone, ↑ goes to the last row; the pointer and typing select again too', () => {
    const view = render(body(four, five, six))
    view.rerender(body(five, six))
    fireEvent.keyDown(field(), { key: 'ArrowUp' })
    expect(active()).toBe(six.id)
    view.rerender(body(four, five))
    expect(active()).toBeNull()
    fireEvent.mouseMove(option(five.id)!)
    expect(active()).toBe(five.id)
    view.rerender(body(four))
    expect(active()).toBeNull()
    fireEvent.change(field(), { target: { value: 'ship' } })
    expect(active()).toBe(four.id)
  })

  it('↑ and ↓ pass over two rows of one id: a pull request of two Tickets has "Fix checks" twice', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(body(four, { ...five, detail: 'e/05' }, { ...five, detail: 'e/06' }, six))
    const selected = () => [...document.querySelectorAll('[data-testid="palette-option"]')].findIndex((each) => each.getAttribute('data-active') === 'true')
    const walk = (key: string) => {
      fireEvent.keyDown(field(), { key })
      return selected()
    }
    expect([walk('ArrowDown'), walk('ArrowDown'), walk('ArrowDown'), walk('ArrowDown')]).toEqual([1, 2, 3, 0])
    expect([walk('ArrowUp'), walk('ArrowUp'), walk('ArrowUp'), walk('ArrowUp')]).toEqual([3, 2, 1, 0])
    // React keys are the row keys too: a repeated one is an error in the console.
    expect(console.error).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })

  /** The browser sends the click of a press and a release on two rows to what holds them both. */
  const listbox = () => screen.getByRole('listbox', { name: 'Commands' })

  it('a click runs the row that was pressed, when the list moved under the pointer before the release', () => {
    const view = render(body(five, six))
    fireEvent.mouseDown(option(five.id)!, { clientX: 100, clientY: 50 })
    view.rerender(body(four, five, six))
    fireEvent.click(listbox(), { clientX: 101, clientY: 50 })
    expect(five.run).toHaveBeenCalledTimes(1)
    expect(four.run).not.toHaveBeenCalled()
  })

  it('a press and a click on one row run its command once', () => {
    render(body(five, six))
    fireEvent.mouseDown(option(five.id)!, { clientX: 100, clientY: 50 })
    fireEvent.click(option(five.id)!, { clientX: 100, clientY: 50 })
    expect(five.run).toHaveBeenCalledTimes(1)
  })

  it('of two rows of one id the second is selected and the first goes: the command is still in the list and selected', () => {
    const [first, second] = [{ ...five, detail: 'e/05' }, { ...five, detail: 'e/06' }]
    const view = render(body(first, second, six))
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    view.rerender(body(second, six))
    expect(active()).toBe(five.id)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('a press taken away to another row, or on a row that is gone by the release, runs nothing', () => {
    const view = render(body(five, six))
    fireEvent.mouseDown(option(five.id)!, { clientX: 100, clientY: 50 })
    fireEvent.click(listbox(), { clientX: 100, clientY: 80 })
    fireEvent.mouseDown(option(five.id)!, { clientX: 100, clientY: 50 })
    view.rerender(body(six))
    fireEvent.click(listbox(), { clientX: 100, clientY: 50 })
    // The press is over: a click of its own on the list runs nothing either.
    view.rerender(body(five, six))
    fireEvent.click(listbox(), { clientX: 100, clientY: 50 })
    expect(five.run).not.toHaveBeenCalled()
    expect(six.run).not.toHaveBeenCalled()
  })

  it('a row that goes because its own command runs is not called gone', async () => {
    let answer: (failure: string | undefined) => void = () => undefined
    const run = vi.fn(() => new Promise<string | undefined>((resolve) => (answer = resolve)))
    const view = render(body({ ...five, run }, six))
    enter()
    view.rerender(body(six))
    expect(screen.queryByRole('status')).toBeNull()
    // Nor does another command start from this palette until it has ended.
    fireEvent.click(option(six.id)!)
    expect(six.run).not.toHaveBeenCalled()
    await act(async () => answer('The Ticket is taken'))
    expect(screen.getByRole('alert').textContent).toBe('The Ticket is taken')
  })

  it('a command that breaks has ended: the reason is said, and it can run again', async () => {
    const run = vi.fn(() => Promise.reject(new Error('it broke')))
    render(body({ ...five, run }))
    enter()
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('it broke')
    expect(option(five.id)!.getAttribute('aria-disabled')).toBe('false')
    enter()
    await flush()
    expect(run).toHaveBeenCalledTimes(2)
  })
})

describe('a command that still runs when the palette closes', () => {
  const project = (id: string) => ({ id, name: id, path: `/repo/${id}`, branch: 'main' })
  const projects = (activeId: string): ProjectsState => ({ projects: [project('p1'), project('p2')], activeId, revision: 1 })
  /** What `sessions.new`, `projects.select` and the actions of Update were asked, each to be answered by the test. */
  let asked: { channel: string; answer: (result: IpcResult<unknown>) => void }[] = []
  /** Update is on and knows of no newer version: "Update worfy" checks (`update.check`). */
  const UPDATE = updateSnapshotSchema.parse({ enabled: true, checking: false, running: { commit: 'a'.repeat(40), version: '1.4.0+aaaaaaa' } })
  const calls = (channel: string) => asked.filter((each) => each.channel === channel)
  const shownToasts = () => toasts.getState().toasts.filter((each) => each.testId === 'palette-refused').map(({ kind, text }) => ({ kind, text }))

  const open = async (query: string) => {
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
    await flush()
    fireEvent.change(field(), { target: { value: query } })
  }
  const close = async () => {
    fireEvent.keyDown(field(), { key: 'Escape' })
    await flush()
    expect(screen.queryByTestId('command-palette')).toBeNull()
  }

  beforeEach(async () => {
    asked = []
    globals.worfy = {
      invoke: (channel: string) => {
        if (channel === 'projects.list') return Promise.resolve({ ok: true, value: projects('p1') })
        if (!['sessions.new', 'projects.select', 'update.check', 'update.install', 'update.restart'].includes(channel)) return Promise.resolve({ ok: false, error: 'not in this test' })
        return new Promise((answer) => asked.push({ channel, answer }))
      },
      on: () => 0,
      off: () => undefined,
    } as unknown as WorfyBridge
    acceptProjectsState(projects('p1'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<CommandPalette />)
    await flush()
  })

  afterEach(async () => {
    // No command may stay running for the next test.
    await act(async () => {
      for (const each of asked) each.answer({ ok: false, error: 'over' })
    })
    vi.restoreAllMocks()
  })

  it('its refusal comes as a toast, and the palette opened meanwhile stays, with nothing of it', async () => {
    await open('new session')
    expect(active()).toBe('new:session')
    enter()
    await close()
    await open('tidy')
    await act(async () => asked[0]!.answer({ ok: false, error: 'the limit is reached' }))
    expect(shownToasts()).toEqual([{ kind: 'error', text: 'New session: the limit is reached' }])
    expect(field()).toHaveProperty('value', 'tidy')
    expect(screen.queryByTestId('palette-problem')).toBeNull()
  })

  it('its success closes no palette opened after it', async () => {
    await open('new session')
    enter()
    await close()
    await open('tidy')
    await act(async () => asked[0]!.answer({ ok: true, value: { nodeId: 'n1' } }))
    expect(screen.getByTestId('command-palette')).toBeTruthy()
    expect(field()).toHaveProperty('value', 'tidy')
    expect(shownToasts()).toEqual([])
  })

  it('its row says that it runs and starts it no second time; after the answer it can run again', async () => {
    await open('new session')
    enter()
    expect(within(option('new:session')!).getByTestId('palette-option-note').textContent).toBe('Running…')
    await close()
    await open('new session')
    const row = option('new:session')!
    expect(row.getAttribute('aria-disabled')).toBe('true')
    expect(within(row).getByTestId('palette-option-note').textContent).toBe('Running…')
    enter()
    fireEvent.click(row)
    expect(calls('sessions.new')).toHaveLength(1)
    // Another command is not held up by it.
    fireEvent.click(option('new:product-session')!)
    expect(calls('sessions.new')).toHaveLength(2)

    await act(async () => asked[0]!.answer({ ok: false, error: 'no' }))
    expect(option('new:session')!.getAttribute('aria-disabled')).toBe('false')
  })

  it('the same command of another Project is another command', async () => {
    await open('new session')
    enter()
    await close()
    act(() => acceptProjectsState(projects('p2')))
    await open('new session')
    expect(option('new:session')!.getAttribute('aria-disabled')).toBe('false')
  })

  it('"Update worfy" is one command in every Project: it does not start again after a change of Project', async () => {
    act(() => useUpdateStore.setState({ snapshot: UPDATE }))
    await open('update worfy')
    expect(active()).toBe('update-check')
    enter()
    await close()
    act(() => acceptProjectsState(projects('p2')))
    await open('update worfy')
    expect(option('update-check')!.getAttribute('aria-disabled')).toBe('true')
    enter()
    expect(calls('update.check')).toHaveLength(1)
    act(() => useUpdateStore.setState({ snapshot: null }))
  })

  // worfy-polish 473: the row is titled "Update worfy" in every state of an Update, and does another thing in each.
  it('"Update worfy" that became another action is selected no more: Enter for a check restarts nothing', async () => {
    const available = { sha: 'b'.repeat(40), version: '1.5.0+bbbbbbb', quiet: false }
    act(() => useUpdateStore.setState({ snapshot: UPDATE }))
    try {
      await open('update worfy')
      expect(active()).toBe('update-check')
      act(() => useUpdateStore.setState({ snapshot: { ...UPDATE, available } }))
      expect(option('update-install')).not.toBeNull()
      enter()
      act(() => useUpdateStore.setState({ snapshot: { ...UPDATE, available, idle: true, build: { phase: 'ready', sha: available.sha, version: available.version } } }))
      expect(option('update-restart')).not.toBeNull()
      enter()
      expect(asked).toEqual([])
      expect(screen.getByTestId('palette-gone').textContent).toBe('“Update worfy: check for a new version” is no longer in the list. Select another command.')
      fireEvent.keyDown(field(), { key: 'ArrowDown' })
      expect(active()).toBe('update-restart')
    } finally {
      act(() => useUpdateStore.setState({ snapshot: null }))
    }
  })

  it('a refusal while the palette is still open stands in it, with no toast', async () => {
    await open('new session')
    enter()
    await act(async () => asked[0]!.answer({ ok: false, error: 'the limit is reached' }))
    expect(screen.getByTestId('palette-problem').textContent).toBe('the limit is reached')
    expect(option('new:session')!.getAttribute('aria-disabled')).toBe('false')
    expect(shownToasts()).toEqual([])
  })

  it('"Switch to project" closes its palette, although the window shows the other Project before the answer is read', async () => {
    await open('switch to project p2')
    expect(active()).toBe('project:p2')
    enter()
    act(() => acceptProjectsState(projects('p2')))
    await flush()
    await act(async () => asked[0]!.answer({ ok: true, value: projects('p2') }))
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })
})
