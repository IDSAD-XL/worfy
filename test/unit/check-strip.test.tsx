// The strip of a Check copy (worfy-guided-acceptance ticket 06, src/renderer/check-copy/): what it opens, when it says that the view stands,
// and the three answers. main is a fake preload bridge; the views of the shell are places of the test with the marks the
// real ones have (shell/AppShell.tsx, theme/kit/Skeleton.tsx). Every text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acceptLayoutState } from '../../src/renderer/canvas/useLayout'
import { CheckStrip } from '../../src/renderer/check-copy/CheckStrip'
import { acceptProjectsState } from '../../src/renderer/projects/useProjects'
import { useNavigation } from '../../src/renderer/session/navigation'
import { closeSettings, useSettingsWindow } from '../../src/renderer/settings/settings-window'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { CheckAnswer, CheckAsk } from '../../src/shared/ipc/check-copy'
import { ms } from '../time-scale'

const PROJECT = 'sample-0000000a'
const askOf = (n: number, over: Partial<CheckAsk> = {}): CheckAsk => ({
  n,
  title: `The list opens ${n}`,
  ref: 'Shop \u00b7 demo 03 \u00b7 1',
  at: n,
  of: 5,
  open: { view: 'schedules', node: null },
  look: [{ do: 'Open the menu', see: 'Three rows' }, { do: 'Press Esc', see: 'It closes' }],
  notReal: 'No model answers here.',
  refused: null,
  ...over,
})

let calls: { channel: string; input: unknown }[]
let ask: CheckAsk | null
let look: IpcResult<boolean>
let emit: (payload: CheckAsk) => void
const said = (): CheckAnswer[] => calls.filter(({ channel }) => channel === 'checkCopy.say').map(({ input }) => (input as { answer: CheckAnswer }).answer)
/** What main asks for next. */
const next = (now: CheckAsk): void => act(() => emit(now))

/** The place of a view in the shell. */
function place(view: string): HTMLElement {
  const element = document.createElement('div')
  element.className = 'w-shell__view'
  element.dataset['view'] = view
  document.body.append(element)
  return element
}
const click = (testId: string): void => void fireEvent.click(screen.getByTestId(testId))
const inactive = (testId: string): boolean => screen.getByTestId(testId).getAttribute('aria-disabled') === 'true'
const until = (check: () => void) => waitFor(check, { timeout: ms(10_000) })

beforeEach(() => {
  // jsdom lays nothing out.
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    disconnect(): void {}
  })
  calls = []
  look = { ok: true, value: true }
  ask = askOf(1)
  let id = 0
  const handlers = new Map<number, (payload: unknown) => void>()
  emit = (payload) => handlers.forEach((handler) => handler(payload))
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      return (channel === 'checkCopy.ask' ? { ok: true, value: ask } : channel === 'checkCopy.look' ? look : { ok: true, value: undefined }) as never
    },
    on: (channel, handler) => {
      id += 1
      if (channel === 'checkCopy.asked') handlers.set(id, handler as (payload: unknown) => void)
      return id
    },
    off: (each) => void handlers.delete(each),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
})

afterEach(() => {
  cleanup()
  closeSettings()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the strip', () => {
  it('is nothing in a worfy that is no Check copy', async () => {
    ask = null
    render(<CheckStrip />)
    await until(() => expect(calls).toHaveLength(1))
    expect(screen.queryByTestId('check-strip')).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--check-strip-height')).toBe('')
  })

  it('opens the view, and lets the check be answered once nothing in it is read any more', async () => {
    const schedules = place('schedules')
    schedules.innerHTML = '<div aria-busy="true"></div>'
    render(<CheckStrip />)
    await screen.findByTestId('check-strip')
    expect(screen.getByTestId('check-title').textContent).toBe('The list opens 1')
    expect(document.activeElement).toBe(screen.getByTestId('check-title'))
    expect(screen.getByTestId('check-place').textContent).toBe('Shop \u00b7 demo 03 \u00b7 1 \u00b7 check 1 of 5')
    expect(screen.getByTestId('check-steps').textContent).toBe('1Open the menuThree rows2Press EscIt closes')
    expect(screen.getByTestId('check-not-real').textContent).toBe('This is a second worfy on made-up data. No model answers here.')
    await until(() => expect(useNavigation.getState().view).toBe('schedules'))
    // Longer than two looks at the view.
    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(said()).toEqual([])
    expect([inactive('check-yes'), inactive('check-wrong'), inactive('check-skip')]).toEqual([true, true, false])
    schedules.replaceChildren()
    await until(() => expect(said()).toEqual([{ kind: 'shown' }]))
    await until(() => expect(inactive('check-yes')).toBe(false))
    click('check-yes')
    expect(said()).toEqual([{ kind: 'shown' }, { kind: 'yes' }])
    // Once: the next click finds it given.
    click('check-yes')
    click('check-skip')
    expect(said()).toHaveLength(2)
    expect(screen.getByTestId('check-state').textContent).toBe('Yes. worfy goes on\u2026')
  })

  it('takes the picture before the words cover anything, and sends it only while it is ticked', async () => {
    place('schedules')
    render(<CheckStrip />)
    await until(() => expect(inactive('check-wrong')).toBe(false))
    click('check-wrong')
    expect(screen.queryByTestId('check-words')).toBeNull()
    expect(calls.at(-1)?.channel).toBe('checkCopy.look')
    const words = await screen.findByTestId('check-words')
    expect(document.activeElement).toBe(words)
    expect(inactive('check-save')).toBe(true)
    expect(screen.getByTestId('check-state').textContent).toBe('')
    fireEvent.change(words, { target: { value: 'The third row is cut' } })
    fireEvent.click(screen.getByRole('button', { name: 'Step 2' }))
    expect(screen.getByTestId('check-picture').getAttribute('aria-checked')).toBe('true')
    click('check-save')
    expect(said().at(-1)).toEqual({ kind: 'wrong', words: 'The third row is cut', step: 2, picture: true })
    // Refused by the Sitting: the words stand, with the reason, and can go once more.
    next(askOf(1, { refused: { seq: 2, text: 'The check changed: look at it again' } }))
    expect(screen.getByTestId('check-state').textContent).toBe('The check changed: look at it again')
    expect(screen.getByTestId('check-state').hasAttribute('data-fault')).toBe(true)
    expect((screen.getByTestId('check-words') as HTMLTextAreaElement).value).toBe('The third row is cut')
    click('check-picture')
    click('check-save')
    expect(said().at(-1)).toMatchObject({ kind: 'wrong', picture: false })
  })

  it('offers no picture when the system gave none', async () => {
    look = { ok: true, value: false }
    place('schedules')
    render(<CheckStrip />)
    await until(() => expect(inactive('check-wrong')).toBe(false))
    click('check-wrong')
    fireEvent.change(await screen.findByTestId('check-words'), { target: { value: 'Cut' } })
    expect(screen.queryByTestId('check-picture')).toBeNull()
    click('check-save')
    expect(said().at(-1)).toMatchObject({ picture: false })
  })

  it('goes on with the next check from nothing: its title has the focus, no words are kept, and it is opened anew', async () => {
    place('schedules')
    place('pipeline')
    render(<CheckStrip />)
    await until(() => expect(inactive('check-wrong')).toBe(false))
    click('check-wrong')
    fireEvent.change(await screen.findByTestId('check-words'), { target: { value: 'Cut' } })
    click('check-save')
    next(askOf(2, { open: { view: 'pipeline', node: null } }))
    expect(screen.queryByTestId('check-words')).toBeNull()
    expect(screen.getByTestId('check-title').textContent).toBe('The list opens 2')
    expect(document.activeElement).toBe(screen.getByTestId('check-title'))
    expect(inactive('check-yes')).toBe(true)
    await until(() => expect(said().at(-1)).toEqual({ kind: 'shown' }))
    expect(useNavigation.getState().view).toBe('pipeline')
  })

  it('folds to one row, and shows what is in it again for the words', async () => {
    place('schedules')
    render(<CheckStrip />)
    await until(() => expect(inactive('check-wrong')).toBe(false))
    click('check-fold')
    expect(screen.queryByTestId('check-steps')).toBeNull()
    expect(screen.getByTestId('check-fold').textContent).toBe('Show the steps')
    click('check-wrong')
    expect(await screen.findByTestId('check-words')).toBeTruthy()
  })

  it('is no part of the screen: a press on it reaches no listener of a view and takes no focus, but in the field of the words', async () => {
    place('schedules')
    render(<CheckStrip />)
    await until(() => expect(inactive('check-wrong')).toBe(false))
    const heard = vi.fn()
    for (const type of ['pointerdown', 'mousedown']) document.addEventListener(type, heard, true)
    try {
      fireEvent.pointerDown(screen.getByTestId('check-wrong'))
      // False: the browser does not move the focus.
      expect(fireEvent.mouseDown(screen.getByTestId('check-wrong'))).toBe(false)
      expect(heard).not.toHaveBeenCalled()
      click('check-wrong')
      expect(fireEvent.mouseDown(await screen.findByTestId('check-words'))).toBe(true)
      fireEvent.pointerDown(document.body)
      expect(heard).toHaveBeenCalledOnce()
    } finally {
      for (const type of ['pointerdown', 'mousedown']) document.removeEventListener(type, heard, true)
    }
  })
})

describe('what it opens', () => {
  it('a Session by its Node, as soon as the Project and its Canvas are read', async () => {
    ask = askOf(1, { open: { view: 'session', node: 'session-2' } })
    place('session')
    render(<CheckStrip />)
    await screen.findByTestId('check-strip')
    act(() => {
      acceptProjectsState({ projects: [{ id: PROJECT, name: 'Sample project', path: '/home/user/sample', branch: 'main' }], activeId: PROJECT, revision: 1 } as unknown as Parameters<typeof acceptProjectsState>[0])
      acceptLayoutState({ projectId: PROJECT, revision: 1, layout: { nodes: [{ id: 'session-2', kind: 'session', x: 0, y: 0, w: 360, h: 240, data: { origin: 'worfy', vendor: 'claude', sessionId: 's-2' } }], viewport: { x: 0, y: 0, zoom: 1 } } } as unknown as Parameters<typeof acceptLayoutState>[0])
    })
    await until(() => expect(said()).toEqual([{ kind: 'shown' }]))
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { [PROJECT]: { nodeId: 'session-2', external: { sessionId: 's-2' } } } })
  })

  it('Settings over the view, and closes them for the next check', async () => {
    ask = askOf(1, { open: { view: 'settings', node: null } })
    place('schedules')
    const settings = document.createElement('div')
    settings.dataset['testid'] = 'settings'
    document.body.append(settings)
    render(<CheckStrip />)
    await until(() => expect(said()).toEqual([{ kind: 'shown' }]))
    expect(useSettingsWindow.getState().open).toBe(true)
    next(askOf(2))
    await until(() => expect(said()).toHaveLength(2))
    expect(useSettingsWindow.getState().open).toBe(false)
  })

  it('says of a view that shows one Epic that the made-up Project has none', async () => {
    ask = askOf(1, { open: { view: 'epic-overview', node: null } })
    render(<CheckStrip />)
    await until(() => expect(said()).toEqual([{ kind: 'failed', error: 'The view "epic-overview" shows one Epic, and the made-up Project has none' }]))
    expect(inactive('check-yes')).toBe(true)
  })
})
