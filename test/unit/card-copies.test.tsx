// One Card open in several copies (worfy-polish ticket 393): the Canvas's Node, the tile of focus mode, the tab Pinned
// Card, another window. `data.set` replaces the whole value, so a copy whose data another copy wrote is loaded again
// before the person works in it, and only then: src/renderer/canvas/card-copies.ts, over the staleness the bridge keeps.
//
// The Card Node, the Pinned Card tab and the overlay with the bridge are the real ones. Stood in for: main (one stored
// value and its `cardApi.dataChanged`), the pages in the iframes, which speak the messages of window.worfy
// (test/contract/card-bridge.test.ts tests it), and layout (jsdom has no checkVisibility).
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOOK_MS } from '../../src/renderer/canvas/card-copies'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import { screenId } from '../../src/renderer/canvas/screen'
import { FocusTileContext } from '../../src/renderer/focus/focus-tile'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const PROJECT = 'alpha-0000000a'
const MACHINE = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'alpha-0000000a', path: '/repo' }], activeId: 'alpha-0000000a' }),
  activeProject: () => ({ id: 'alpha-0000000a', path: '/repo' }),
  readOnlyNow: () => null,
}))

const { default: CardNode } = await import('../../src/renderer/canvas/nodes/CardNode')
const { PinnedCardTab } = await import('../../src/renderer/project-panel/PinnedCardTab')
const { default: CardBridgeOverlay } = await import('../../src/renderer/canvas/overlays/CardBridge')

// ── main ────────────────────────────────────────────────────────────────────────────────────

/** The Card's data on the disk of the Project's Machine. */
let stored: unknown
/** The window main heard the last save from. */
let savedBy: string | undefined
let windowFocused: boolean
const listeners = new Map<string, Set<(payload: unknown) => void>>()
const emit = (channel: string, payload: unknown) => listeners.get(channel)?.forEach((each) => each(payload))
let linked: boolean
/** How long main's answer to a save takes, as over a link. */
let saveTakes: number

const answers: Record<string, (input: never) => unknown> = {
  'cards.get': () => ({ projectId: PROJECT, cardId: 'c1', url: 'worfy-card://c1.0a1b2c3d/index.html', exists: true, title: 'To-do', revision: 1 }),
  'cardApi.dataGet': () => ({ value: stored }),
  'cardApi.dataSet': ({ value, screen }: { value: unknown; screen: string }) => {
    const same = JSON.stringify(stored) === JSON.stringify(value)
    stored = value
    savedBy = screen
    if (!same) changed(screen)
    // An older worfy on the other Machine answers without `changed`.
    return linked ? { bytes: 1 } : { bytes: 1, changed: !same }
  },
}

/** Main tells every window that window `screen` wrote; from a Linked machine the notice comes as its event. */
function changed(screen: string, projectId = PROJECT): void {
  const payload = { projectId, cardId: 'c1', screen }
  if (linked) emit('linked.event', { machine: MACHINE, channel: 'cardApi.dataChanged', payload })
  else emit('cardApi.dataChanged', payload)
}

/** Another window saves the Card with `item` added. */
function addElsewhere(item: string): void {
  stored = [...((stored as string[] | null) ?? []), item]
  changed('another-window')
}

// ── the pages in the frames ─────────────────────────────────────────────────────────────────

/** A to-do Card as an agent writes it: reads the list once, keeps it, saves the whole of it on a change. */
class Page {
  items: string[] = []
  private asked = 0
  private readonly waiting = new Map<string, (data: unknown) => void>()
  /** What worfy sees as the frame's contentWindow: it takes the answers. */
  readonly window = {
    postMessage: (message: { requestId: string; ok: boolean; data?: unknown }) => {
      if (message.ok) this.waiting.get(message.requestId)?.(message.data)
    },
  }

  constructor(private readonly origin: string) {}

  private request(op: string, args?: unknown): Promise<unknown> {
    const requestId = `c${++this.asked}`
    const event = new MessageEvent('message', { data: { type: 'worfy.request', requestId, op, args }, origin: this.origin })
    Object.defineProperty(event, 'source', { value: this.window })
    window.dispatchEvent(event)
    return new Promise((resolve) => this.waiting.set(requestId, resolve))
  }

  load = async () => {
    this.items = ((await this.request('data.get')) as string[] | null) ?? []
  }

  add = (item: string) => {
    this.items = [...this.items, item]
    return this.request('data.set', { value: this.items })
  }
}

const pages = new WeakMap<HTMLIFrameElement, Page>()

function pageOf(frame: HTMLIFrameElement): Page {
  let page = pages.get(frame)
  if (page === undefined) {
    page = new Page(frame.src.replace(/\/index\.html$/, ''))
    pages.set(frame, page)
  }
  return page
}

// ── the window ──────────────────────────────────────────────────────────────────────────────

const nodeProps = { id: 'c1', selected: false, data: { node: { id: 'c1', kind: 'card', x: 0, y: 0, w: 300, h: 220, hidden: false, locked: false, pinned: false, tags: [], data: {} } } } as unknown as CanvasNodeProps

/** The Canvas with the Card's Node, and what else shows the Card. `tile`: focus mode is open, and what it covers is inert. */
function Window({ tile = false, pinned = false, canvasHidden = false }: { tile?: boolean; pinned?: boolean; canvasHidden?: boolean }) {
  return (
    <ReactFlowProvider>
      <div data-testid="canvas" hidden={canvasHidden} inert={tile}>
        <CardNode {...nodeProps} />
      </div>
      {tile ? (
        <div data-testid="tile">
          <FocusTileContext.Provider value={true}>
            <CardNode {...nodeProps} />
          </FocusTileContext.Provider>
        </div>
      ) : null}
      {pinned ? (
        <div data-testid="pinned">
          <PinnedCardTab projectId={PROJECT} cardId="c1" />
        </div>
      ) : null}
      <CardBridgeOverlay />
    </ReactFlowProvider>
  )
}

type Place = 'canvas' | 'tile' | 'pinned'
const frameIn = (place: Place) => document.querySelector<HTMLIFrameElement>(`[data-testid="${place}"] iframe`)!
const holderIn = (place: Place) => document.querySelector(`[data-testid="${place}"] [data-card-id]`)!
const pass = (time = 0) => act(() => vi.advanceTimersByTimeAsync(time))

/** The page in a place now, its list read as a page does when it loads. */
async function opened(place: Place): Promise<Page> {
  const page = pageOf(frameIn(place))
  void page.load()
  await pass()
  return page
}

async function add(page: Page, item: string): Promise<void> {
  void page.add(item)
  await pass()
}

/** The pointer goes out of the window. */
const pointAway = () => act(async () => void fireEvent.pointerOut(document.body, { relatedTarget: null }))
const pointTo = (element: Element) => act(async () => void fireEvent.pointerOver(element))

beforeEach(() => {
  vi.useFakeTimers()
  stored = null
  savedBy = undefined
  windowFocused = true
  linked = false
  saveTakes = 0
  listeners.clear()
  let next = 1
  const subscriptions = new Map<number, () => void>()
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (outer: string, outerInput: unknown) => {
      const { channel, input } = outer === 'linked.invoke' ? (outerInput as { channel: string; input: unknown }) : { channel: outer, input: outerInput }
      if (linked && outer !== 'linked.invoke') return Promise.resolve({ ok: false, error: `${outer} is not for this Machine` })
      const answer = answers[channel]
      const result = answer ? { ok: true, value: answer(input as never) } : { ok: false, error: `no ${channel}` }
      const reply = outer === 'linked.invoke' ? { ok: true, value: result } : result
      if (channel === 'cardApi.dataSet' && saveTakes > 0) return new Promise((resolve) => setTimeout(() => resolve(reply), saveTakes))
      return Promise.resolve(reply)
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      const id = next++
      const set = listeners.get(channel) ?? new Set()
      listeners.set(channel, set.add(handler))
      subscriptions.set(id, () => set.delete(handler))
      return id
    },
    off: (id: number) => subscriptions.get(id)?.(),
  } as unknown as WorfyBridge
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockImplementation(function (this: HTMLIFrameElement) {
    return pageOf(this).window as unknown as Window & typeof globalThis
  })
  Element.prototype.checkVisibility = function (this: Element) {
    return this.closest('[hidden]') === null
  }
  vi.spyOn(document, 'hasFocus').mockImplementation(() => windowFocused)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
})

describe('a copy another copy wrote after is loaded again before the person works in it', () => {
  it('what is added in focus mode is still there after the Canvas copy saves', async () => {
    const view = render(<Window />)
    await pass()
    const canvas = await opened('canvas')
    await add(canvas, 'before')
    view.rerender(<Window tile />)
    await pass()
    const old = frameIn('canvas')
    await add(await opened('tile'), 'typed in focus mode')
    // Under the layer the Canvas copy stays as it is.
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(old)

    view.rerender(<Window />)
    await pass(LOOK_MS)
    expect(frameIn('canvas')).not.toBe(old)
    await add(await opened('canvas'), 'typed on the Canvas')
    expect(stored).toEqual(['before', 'typed in focus mode', 'typed on the Canvas'])
  })

  it('focus mode left before the save in it is answered, the pointer over the Canvas copy: that copy is loaded again all the same', async () => {
    const view = render(<Window />)
    await pass()
    await opened('canvas')
    view.rerender(<Window tile />)
    await pass()
    const tile = await opened('tile')
    const old = frameIn('canvas')
    saveTakes = LOOK_MS * 3
    await add(tile, 'typed in focus mode')
    view.rerender(<Window />)
    await pointTo(holderIn('canvas'))
    expect(frameIn('canvas')).not.toBe(old)
    await pass(LOOK_MS * 5)
    saveTakes = 0
    await add(await opened('canvas'), 'typed on the Canvas')
    expect(stored).toEqual(['typed in focus mode', 'typed on the Canvas'])
  })

  it('the Canvas hidden beside the Pinned Card: its copy is loaded again as the Canvas is shown', async () => {
    const view = render(<Window pinned />)
    await pass()
    await opened('canvas')
    view.rerender(<Window pinned canvasHidden />)
    const old = frameIn('canvas')
    await add(await opened('pinned'), 'typed in the tab')
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(old)

    view.rerender(<Window pinned />)
    await pass(LOOK_MS)
    expect(frameIn('canvas')).not.toBe(old)
  })

  it('two copies side by side: the stale one waits for the pointer, and is new before the pointer is on its page', async () => {
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    await pointTo(holderIn('pinned'))
    const pinned = frameIn('pinned')
    await add(await opened('pinned'), 'typed in the tab')
    const old = frameIn('canvas')
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(old)

    await pointTo(holderIn('canvas'))
    expect(frameIn('canvas')).not.toBe(old)
    await add(await opened('canvas'), 'typed on the Canvas')
    expect(stored).toEqual(['typed in the tab', 'typed on the Canvas'])
    // And back: now the tab's copy is the old one.
    await pointTo(holderIn('pinned'))
    expect(frameIn('pinned')).not.toBe(pinned)
  })

  it('the keyboard focus that gets to a stale copy loads it again and stays in it', async () => {
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    await add(await opened('pinned'), 'typed in the tab')
    const old = frameIn('canvas')
    await act(async () => old.focus())
    await pass(LOOK_MS)
    expect(frameIn('canvas')).not.toBe(old)
    expect(document.activeElement).toBe(frameIn('canvas'))
  })

  it('what the old page saves as it closes is dropped', async () => {
    render(<Window pinned />)
    await pass()
    const canvas = await opened('canvas')
    await add(await opened('pinned'), 'typed in the tab')
    const old = frameIn('canvas')
    await act(async () => {
      holderIn('canvas').dispatchEvent(new Event('pointerover', { bubbles: true }))
      // The old frame is still in the document: React has not drawn the new one yet.
      expect(frameIn('canvas')).toBe(old)
      void canvas.add('saved by a timer just then')
    })
    expect(frameIn('canvas')).not.toBe(old)
    await add(canvas, 'saved on pagehide')
    expect(stored).toEqual(['typed in the tab'])
    // Nothing is stale any more, so nothing is looked at.
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['on this Machine', false],
    ['on a Linked machine', true],
  ])('a Project %s, written in another window: the copy the focus is in is loaded again when its window gets the focus back', async (_name, onLinked) => {
    linked = onLinked
    if (onLinked) window.history.replaceState(null, '', `/?machine=${MACHINE}`)
    render(<Window />)
    await pass()
    const canvas = await opened('canvas')
    const old = frameIn('canvas')
    await act(async () => old.focus())
    await add(canvas, 'typed here')
    windowFocused = false
    await act(async () => addElsewhere('typed there'))
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(old)

    windowFocused = true
    await pass(LOOK_MS)
    expect(frameIn('canvas')).not.toBe(old)
    await add(await opened('canvas'), 'typed here again')
    expect(stored).toEqual(['typed here', 'typed there', 'typed here again'])
  })
})

describe('the person comes back to a copy the focus never left', () => {
  it('from another window, by a click straight on the Card: it is loaded again before the click', async () => {
    render(<Window />)
    await pass()
    await opened('canvas')
    const old = frameIn('canvas')
    await pointTo(holderIn('canvas'))
    await act(async () => old.focus())
    await pointAway()
    windowFocused = false
    await act(async () => addElsewhere('typed there'))
    await pass(LOOK_MS)

    // The pointer is on the Card and the click follows at once: no look in between.
    await pointTo(holderIn('canvas'))
    windowFocused = true
    expect(frameIn('canvas')).not.toBe(old)
    await add(await opened('canvas'), 'typed here')
    expect(stored).toEqual(['typed there', 'typed here'])
  })

  it('in a window that was not in front, after a copy of the same window saved by a timer', async () => {
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    const pinned = await opened('pinned')
    const old = frameIn('canvas')
    await act(async () => old.focus())
    windowFocused = false
    await add(pinned, 'saved by a timer')
    await pointTo(holderIn('canvas'))
    expect(frameIn('canvas')).not.toBe(old)
  })

  it('from another Machine: this window never lost its focus, and the pointer that comes back loads the copy again', async () => {
    linked = true
    window.history.replaceState(null, '', `/?machine=${MACHINE}`)
    render(<Window />)
    await pass()
    await opened('canvas')
    const old = frameIn('canvas')
    await pointTo(holderIn('canvas'))
    await act(async () => old.focus())
    // A pointer that stays on the copy does not load it again.
    await act(async () => addElsewhere('typed there'))
    await pass(LOOK_MS * 5)
    await pointTo(old)
    expect(frameIn('canvas')).toBe(old)

    await pointAway()
    await pointTo(holderIn('canvas'))
    expect(frameIn('canvas')).not.toBe(old)
    await add(await opened('canvas'), 'typed here')
    expect(stored).toEqual(['typed there', 'typed here'])
  })
})

describe('a copy is loaded again', () => {
  it('when a Linked machine with an older worfy does not say whether the save changed the data', async () => {
    linked = true
    window.history.replaceState(null, '', `/?machine=${MACHINE}`)
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    const old = frameIn('canvas')
    await add(await opened('pinned'), 'typed in the tab')
    await pointTo(holderIn('canvas'))
    expect(frameIn('canvas')).not.toBe(old)
  })

  it('when its window is no longer hidden', async () => {
    const shown = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    render(<Window />)
    await pass()
    await opened('canvas')
    const old = frameIn('canvas')
    await act(async () => addElsewhere('typed there'))
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(old)
    shown.mockReturnValue('visible')
    await pass(LOOK_MS)
    expect(frameIn('canvas')).not.toBe(old)
  })

  it('when the pointer comes back to it from outside the window', async () => {
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    const pinned = await opened('pinned')
    const old = frameIn('canvas')
    await pointTo(holderIn('canvas'))
    await pointAway()
    await add(pinned, 'saved by a timer')
    await pointTo(holderIn('canvas'))
    expect(frameIn('canvas')).not.toBe(old)
  })
})

it('the looks at a stale copy end with the overlay', async () => {
  const view = render(<Window pinned />)
  await pass()
  await opened('canvas')
  await add(await opened('pinned'), 'typed in the tab')
  expect(vi.getTimerCount()).toBe(1)
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

describe('a copy is not loaded again', () => {
  it('by a page that saves at load what it read, however the pointer goes between the copies', async () => {
    render(<Window pinned />)
    await pass()
    stored = ['one']
    const places = ['canvas', 'pinned'] as const
    const frames = places.map(frameIn)
    for (const place of places) {
      const page = await opened(place)
      page.items = []
      await add(page, 'one')
    }
    for (const place of places) await pointTo(holderIn(place))
    expect(places.map(frameIn).map((frame, index) => frame === frames[index])).toEqual([true, true])
  })

  it('while the person is in it: the focus in it, the pointer going out and back', async () => {
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    const pinned = await opened('pinned')
    const here = frameIn('canvas')
    await pointTo(holderIn('canvas'))
    await act(async () => here.focus())
    await add(pinned, 'saved by a timer')
    await pointTo(document.body)
    await add(pinned, 'saved by a timer again')
    await pointTo(holderIn('canvas'))
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(here)
  })

  it('by a click in it: the pointer was on it already when the other copy wrote', async () => {
    render(<Window pinned />)
    await pass()
    await opened('canvas')
    const pinned = await opened('pinned')
    const here = frameIn('canvas')
    await pointTo(holderIn('canvas'))
    await add(pinned, 'saved by a timer')
    await act(async () => here.focus())
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(here)
  })

  it('by the other of two visible copies that both save by a timer, the pointer on one of them', async () => {
    render(<Window pinned />)
    await pass()
    const copies = [await opened('canvas'), await opened('pinned')] as const
    const frames = [frameIn('canvas'), frameIn('pinned')]
    await pointTo(holderIn('pinned'))
    const timers = copies.map((page, index) => setInterval(() => void page.add(`tick of ${index}`), 70 + index * 30))
    await pass(LOOK_MS * 25)
    timers.forEach((each) => clearInterval(each))
    expect(copies.map((page) => page.items.length > 20)).toEqual([true, true])
    expect(frameIn('canvas')).toBe(frames[0])
    expect(frameIn('pinned')).toBe(frames[1])

    // The person goes to the other one: that one is loaded once, and the timers still reload nothing.
    await pointTo(holderIn('canvas'))
    const canvas = frameIn('canvas')
    expect(canvas).not.toBe(frames[0])
    const again = [await opened('canvas'), copies[1]].map((page) => setInterval(() => void page.add('tick'), 70))
    await pass(LOOK_MS * 25)
    again.forEach((each) => clearInterval(each))
    expect(frameIn('canvas')).toBe(canvas)
    expect(frameIn('pinned')).toBe(frames[1])
  })

  it('when it is the only one: its own writes, the notice of them and the pointer change nothing', async () => {
    render(<Window />)
    await pass()
    const canvas = await opened('canvas')
    const only = frameIn('canvas')
    await add(canvas, 'one')
    expect(savedBy).toBe(screenId())
    changed(screenId())
    changed('another-window', 'beta-0000000b')
    await pointTo(holderIn('canvas'))
    await add(canvas, 'two')
    await pointTo(document.body)
    await pointTo(holderIn('canvas'))
    await pass(LOOK_MS * 5)
    expect(frameIn('canvas')).toBe(only)
    // Nothing is stale, so nothing is looked at.
    expect(vi.getTimerCount()).toBe(0)
  })
})
