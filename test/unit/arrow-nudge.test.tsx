// The arrow keys on the Canvas (src/renderer/canvas/arrow-nudge.ts, worfy-polish ticket 536), on the real Canvas in jsdom
// over a fake main: a series of presses is one recorded move, lands clear of the other Nodes and survives a Layout that
// arrives meanwhile; a locked, a pinned Node and the controls inside a Node are left alone.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NUDGE_REST_MS } from '../../src/renderer/canvas/arrow-nudge'
import { historyOf } from '../../src/renderer/canvas/history'
import { isMac } from '../../src/renderer/platform'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LayoutState } from '../../src/shared/layout/types'

vi.mock('elkjs/lib/elk-worker.min.js?url&no-inline', () => ({ default: 'elk-worker.js' }))
vi.mock('../../src/renderer/canvas/elk/client', () => ({
  useElkAnswers: Object.assign((pick: (state: object) => unknown) => pick({}), { getState: () => ({}), setState: () => undefined, subscribe: () => () => undefined }),
  useElkRequests: Object.assign((pick: (state: object) => unknown) => pick({}), { getState: () => ({}), setState: () => undefined, subscribe: () => () => undefined }),
  elkEngine: () => null,
  setElkEngine: () => undefined,
  elkKey: () => '',
  requestEpicLayout: () => undefined,
}))

// The Canvas and all it draws, transformed once here, outside any test's time limit.
await import('../../src/renderer/canvas/Canvas')

const layoutState = (revision: number, nodes: LayoutState['layout']['nodes'], projectId = 'demo-00000000', viewport = { x: 0, y: 0, zoom: 1 }): LayoutState => ({
  projectId,
  revision,
  layout: { nodes, viewport },
})

const node = (id: string, kind: string, x: number, data: Record<string, unknown> = {}) => ({
  id,
  kind,
  x,
  y: 0,
  w: 200,
  h: 100,
  hidden: false,
  locked: false,
  pinned: false,
  tags: [],
  data,
})
type LayoutNodeInput = ReturnType<typeof node>

/**
 * The Canvas over a fake main: `layout.apply` answers with the Layout the operation makes, corrected
 * the way main corrects it (src/main/layout/store.ts: the shared freePlace and stopResize, ADR-0038).
 * Returns every operation the renderer sent; `refuse(op)` makes main refuse every later operation of that kind.
 * `answers` holds what main answers on other channels; `calls` every call on them.
 */
async function renderCanvas(projectId: string, nodes: LayoutNodeInput[], zoom = 1, answers: Readonly<Record<string, unknown>> = {}) {
  const { freePlace, obstaclesFor, stopResize } = await import('../../src/shared/layout/free-place')
  const restore: (() => void)[] = []
  // A Node's wrapper measures as the size React Flow gives it in its style, the pane as 1200 × 800.
  // React Flow pans by itself while a drag is near the edge of its pane, which jsdom sizes 0 × 0;
  // the pane gets the window's size, and the Canvas origin sits PANE_ORIGIN pixels in.
  const rect = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this.classList.contains('react-flow') ? new DOMRect(0, 0, 1200, 800) : rect.call(this)
  }
  restore.push(() => {
    HTMLElement.prototype.getBoundingClientRect = rect
  })
  for (const [name, value] of [
    ['offsetWidth', 1200],
    ['offsetHeight', 800],
  ] as const) {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
    const side = name === 'offsetWidth' ? 'width' : 'height'
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('react-flow__node') ? parseFloat(this.style[side]) || 0 : value
      },
    })
    restore.push(() => {
      if (before) Object.defineProperty(HTMLElement.prototype, name, before)
    })
  }
  const globals = globalThis as { ResizeObserver?: unknown; DOMMatrixReadOnly?: unknown; worfy?: WorfyBridge }
  const observer = globals.ResizeObserver
  const matrix = globals.DOMMatrixReadOnly
  // React Flow measures a Node when its observer reports it; this one reports every element once.
  // Measuring reads the zoom from the viewport's CSS transform, which jsdom cannot parse.
  globals.DOMMatrixReadOnly = class {
    readonly m22 = zoom
  }
  globals.ResizeObserver = class {
    constructor(private readonly report: (entries: { target: Element; contentRect: DOMRect }[], observer: unknown) => void) {}
    observe(target: Element): void {
      queueMicrotask(() => this.report([{ target, contentRect: target.getBoundingClientRect() }], this))
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  const viewport = { x: PANE_ORIGIN, y: PANE_ORIGIN, zoom }
  let layout = layoutState(1, nodes, projectId, viewport)
  const sent: Record<string, unknown>[] = []
  const calls: [string, unknown][] = []
  const refused = new Set<string>()
  const settle = (all: LayoutNodeInput[], id: string, before: LayoutNodeInput | undefined, resize: boolean): LayoutNodeInput[] =>
    all.map((each) => {
      if (each.id !== id) return each
      const obstacles = obstaclesFor(all, new Set([id]))
      return resize && before ? { ...each, ...stopResize(before, each, obstacles) } : { ...each, ...freePlace(each, obstacles) }
    })
  globals.worfy = {
    invoke: (channel: string, payload: unknown) => {
      if (channel === 'layout.get') return Promise.resolve({ ok: true, value: layout })
      if (channel !== 'layout.apply') {
        calls.push([channel, payload])
        return Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: 'not in this test' })
      }
      const op = (payload as { op: Record<string, unknown> }).op
      sent.push(op)
      if (refused.has(op.op as string)) return Promise.resolve({ ok: false, error: `main refuses ${String(op.op)} of Node ${String(op.id)}` })
      const all = layout.layout.nodes as LayoutNodeInput[]
      const before = all.find((each) => each.id === op.id)
      let next = all
      if (op.op === 'move') next = settle(all.map((each) => (each.id === op.id ? { ...each, x: op.x as number, y: op.y as number } : each)), op.id as string, before, false)
      if (op.op === 'moveMany') {
        const places = op.moves as { id: string; x: number; y: number }[]
        next = all.map((each) => ({ ...each, ...places.find(({ id }) => id === each.id) }))
      }
      layout = layoutState(layout.revision + 1, next, projectId, viewport)
      return Promise.resolve({ ok: true, value: layout })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
  const view = render(<Canvas projectId={projectId} />)
  await screen.findAllByTestId('note-node')
  return {
    sent,
    calls,
    view,
    layout: () => layout.layout,
    refuse: (op: string) => void refused.add(op),
    cleanup() {
      view.unmount()
      for (const undo of restore) undo()
      if (observer === undefined) delete globals.ResizeObserver
      else globals.ResizeObserver = observer
      if (matrix === undefined) delete globals.DOMMatrixReadOnly
      else globals.DOMMatrixReadOnly = matrix
      delete globals.worfy
    },
  }
}

/** Where the Canvas origin is in the pane, in pixels: far from the edges where React Flow pans by itself. */
const PANE_ORIGIN = 200

/** React Flow's wrapper of a Node: d3-drag listens on it. */
const flowNode = (id: string): HTMLElement => document.querySelector(`.react-flow__node[data-id="${id}"]`) as HTMLElement

/** One arrow (or another key) on a Node's wrapper, as the browser sends it; React Flow handles it in the same task. */
const press = (target: Element, key: string, keys: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...keys }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
const presses = async (id: string, key: string, count: number) => {
  for (let each = 0; each < count; each += 1) await press(flowNode(id), key)
}
const select = async (...ids: string[]) => {
  // The key that adds to a selection, as React Flow picks it for the machine.
  const key = navigator.userAgent.includes('Mac') ? 'Meta' : 'Control'
  for (const id of ids) {
    await act(async () => {
      if (id !== ids[0]) fireEvent.keyDown(document, { key })
    })
    await act(async () => {
      fireEvent.click(flowNode(id))
      fireEvent.keyUp(document, { key })
    })
  }
  for (const id of ids) await waitFor(() => expect(flowNode(id).className).toContain('selected'))
}
const shownAt = (id: string): string => flowNode(id).style.transform
/** Any press of the mouse ends a series at once, as the pause after it does. */
const endSeries = () =>
  act(async () => {
    window.dispatchEvent(new Event('pointerdown'))
    window.dispatchEvent(new Event('pointerup'))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

/**
 * The timers of NUDGE_REST_MS, which end a series after its last press: they run only when the test says so (rest). In
 * real time a loaded machine would end a series between two of its presses.
 */
const rests = new Map<unknown, () => void>()
function holdRests(): void {
  const { setTimeout: set, clearTimeout: clear } = globalThis
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, delay?: number, ...args: unknown[]) => {
    if (delay !== NUDGE_REST_MS) return set(run, delay, ...args)
    const timer = set(() => undefined, 0)
    rests.set(timer, run)
    return timer
  }) as typeof setTimeout)
  vi.spyOn(globalThis, 'clearTimeout').mockImplementation((timer) => {
    rests.delete(timer)
    clear(timer)
  })
}
/** The time after the last press is over. */
const rest = () =>
  act(async () => {
    const due = [...rests.values()]
    rests.clear()
    for (const run of due) run()
  })

/** Counts the Canvases of this file: useLayout.ts and history.ts keep a Project's state for the next test, and for a repeat of the same one. */
let opened = 0

describe('the arrow keys on a selected Node of the Canvas (worfy-polish ticket 536)', () => {
  let canvas: Awaited<ReturnType<typeof renderCanvas>> | undefined
  beforeEach(holdRests)
  afterEach(() => {
    canvas?.cleanup()
    canvas = undefined
    rests.clear()
    vi.restoreAllMocks()
  })
  const open = async (nodes: LayoutNodeInput[]) => {
    opened += 1
    const projectId = `arrows-${String(opened).padStart(8, '0')}`
    canvas = await renderCanvas(projectId, nodes)
    return { ...canvas, projectId }
  }

  it('a series of presses is one move, sent by itself a moment after the last press; ⌘Z takes all of it back', async () => {
    const { sent, layout, projectId } = await open([node('n', 'note', 0, { text: '' })])
    await select('n')
    await presses('n', 'ArrowRight', 3)
    await press(flowNode('n'), 'ArrowDown', { shiftKey: true })
    // On the screen at once; nothing is sent while the series goes on.
    expect(shownAt('n')).toBe('translate(15px,20px)')
    expect(sent).toEqual([])
    // Each press starts the time again.
    expect(rests.size).toBe(1)
    await rest()
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 15, y: 20 }])
    expect(shownAt('n')).toBe('translate(15px,20px)')
    expect(historyOf(projectId).size).toBe(1)
    await act(async () => void (await historyOf(projectId).undo()))
    expect(layout().nodes[0]).toMatchObject({ x: 0, y: 0 })
    expect(shownAt('n')).toBe('translate(0px,0px)')
  })

  it('any other key but Shift ends the series at once: ⌘Z right after the arrows undoes them', async () => {
    const { sent, projectId } = await open([node('n', 'note', 0, { text: '' })])
    await select('n')
    await presses('n', 'ArrowRight', 2)
    await press(flowNode('n'), 'Shift')
    expect(sent).toEqual([])
    // The ⌘ of ⌘Z comes first, as from a keyboard: by the Z the step is in the history.
    await press(flowNode('n'), isMac() ? 'Meta' : 'Control')
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 10, y: 0 }])
    expect(historyOf(projectId).size).toBe(1)
    await act(async () => void (await historyOf(projectId).undo()))
    expect(sent).toHaveLength(2)
    expect(shownAt('n')).toBe('translate(0px,0px)')
  })

  it('a press of the mouse, the window losing the focus and the Canvas going away save it at once', async () => {
    const { sent, view } = await open([node('n', 'note', 0, { text: '' })])
    await select('n')
    await presses('n', 'ArrowRight', 1)
    await endSeries()
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 5, y: 0 }])
    await presses('n', 'ArrowRight', 1)
    await act(async () => void window.dispatchEvent(new Event('blur')))
    expect(sent.at(-1)).toEqual({ op: 'move', id: 'n', x: 10, y: 0 })
    await presses('n', 'ArrowRight', 1)
    view.unmount()
    expect(sent.at(-1)).toEqual({ op: 'move', id: 'n', x: 15, y: 0 })
    expect(sent).toHaveLength(3)
  })

  it('lands clear of a neighbour, on the screen and in the Layout alike', async () => {
    const { sent, layout, projectId } = await open([node('n', 'note', 0, { text: '' }), node('m', 'note', 240, { text: '' })])
    await select('n')
    await presses('n', 'ArrowRight', 10)
    await endSeries()
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 24, y: 0 }])
    expect(shownAt('n')).toBe('translate(24px,0px)')
    // Against the neighbour a press moves nothing: no operation and no step that undoes nothing.
    await presses('n', 'ArrowRight', 1)
    await endSeries()
    expect(shownAt('n')).toBe('translate(24px,0px)')
    // There and back again.
    await presses('n', 'ArrowLeft', 2)
    await presses('n', 'ArrowRight', 2)
    await endSeries()
    expect(sent).toHaveLength(1)
    expect(historyOf(projectId).size).toBe(1)
    expect(layout().nodes[0]).toMatchObject({ x: 24, y: 0 })
  })

  it('keeps its place while a Layout arrives in the middle of a series', async () => {
    const { sent, projectId } = await open([node('n', 'note', 0, { text: '' }), node('m', 'note', 900, { text: '' })])
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    await select('n')
    await presses('n', 'ArrowRight', 4)
    // An agent moves the other Note.
    act(() => acceptLayoutState(layoutState(9, [node('n', 'note', 0, { text: '' }), node('m', 'note', 1200, { text: '' })], projectId)))
    await waitFor(() => expect(shownAt('m')).toBe('translate(1200px,0px)'))
    expect(shownAt('n')).toBe('translate(20px,0px)')
    await presses('n', 'ArrowRight', 1)
    await endSeries()
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 25, y: 0 }])
  })

  it('a Node taken off the plane in the middle of a series is not moved', async () => {
    const { sent, projectId } = await open([node('n', 'note', 0, { text: '' }), node('m', 'note', 900, { text: '' })])
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    await select('n')
    await presses('n', 'ArrowRight', 4)
    act(() => acceptLayoutState(layoutState(9, [{ ...node('n', 'note', 40, { text: '' }), locked: true }, node('m', 'note', 900, { text: '' })], projectId)))
    await endSeries()
    expect(sent).toEqual([])
    expect(shownAt('n')).toBe('translate(40px,0px)')
  })

  it('moves a whole selection as one step; a locked and a pinned Node of it stay', async () => {
    const pinned = { ...node('p', 'note', 600, { text: '' }), y: 300, pinned: true }
    const { sent, layout, projectId } = await open([node('n', 'note', 0, { text: '' }), node('m', 'note', 400, { text: '' }), { ...node('l', 'note', 800, { text: '' }), locked: true }, pinned])
    await select('n', 'm', 'l', 'p')
    const before = { l: shownAt('l'), p: shownAt('p') }
    await presses('n', 'ArrowDown', 2)
    expect(shownAt('n')).toBe('translate(0px,10px)')
    expect({ l: shownAt('l'), p: shownAt('p') }).toEqual(before)
    await presses('n', 'ArrowDown', 1)
    await endSeries()
    expect(sent).toEqual([{ op: 'moveMany', moves: [{ id: 'n', x: 0, y: 15 }, { id: 'm', x: 400, y: 15 }] }])
    expect(historyOf(projectId).size).toBe(1)
    expect({ l: shownAt('l'), p: shownAt('p') }).toEqual(before)
    expect(layout().nodes.find((each) => each.id === 'l')).toMatchObject({ x: 800, y: 0 })
  })

  it('an arrow pressed in a control inside the Node belongs to the control', async () => {
    const { sent } = await open([node('n', 'note', 0, { text: '' })])
    await select('n')
    // Selected and not active: the Canvas draws an active Node anew at every change, whatever else happens.
    await endSeries()
    const button = document.createElement('button')
    flowNode('n').append(button)
    await press(button, 'ArrowRight')
    expect(shownAt('n')).toBe('translate(0px,0px)')
    // React Flow counts from its own copy of the place: the next arrow of the Node starts where the Node is.
    await press(flowNode('n'), 'ArrowRight')
    expect(shownAt('n')).toBe('translate(5px,0px)')
    await endSeries()
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 5, y: 0 }])
  })

  it('an arrow pressed while the mouse drags the Node moves nothing: the Node is saved once, where it was dropped', async () => {
    const { sent } = await open([node('n', 'note', 0, { text: '' })])
    await select('n')
    const mouse = (type: string, at: number, target: EventTarget = window) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: PANE_ORIGIN + at, clientY: PANE_ORIGIN + 5 })
      // d3-drag reads the window of the event, which jsdom does not take from the init.
      Object.defineProperty(event, 'view', { value: window })
      return act(async () => void target.dispatchEvent(event))
    }
    await act(async () => void flowNode('n').dispatchEvent(new Event('pointerdown', { bubbles: true })))
    await mouse('mousedown', 5, flowNode('n'))
    await mouse('mousemove', 7)
    await mouse('mousemove', 87)
    await presses('n', 'ArrowDown', 2)
    await mouse('mousemove', 327)
    expect(sent).toEqual([])
    await act(async () => void window.dispatchEvent(new Event('pointerup')))
    await mouse('mouseup', 327)
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 320, y: 0 }])
    await rest()
    expect(sent).toHaveLength(1)
    expect(shownAt('n')).toBe('translate(320px,0px)')
    // The button is up: the keys move the Node again, from there.
    await presses('n', 'ArrowDown', 1)
    await endSeries()
    expect(sent.at(-1)).toEqual({ op: 'move', id: 'n', x: 320, y: 5 })
  })

  it.each([
    ['the release goes to another program', () => new Event('blur')],
    ['the system takes the pointer away', () => new Event('pointercancel')],
    ['a page of a Browser hears the release', () => Object.defineProperty(new Event('pointermove'), 'buttons', { value: 0 })],
  ])('a button whose release the window did not hear does not keep the arrows off: %s', async (_name, over) => {
    const { sent } = await open([node('n', 'note', 0, { text: '' })])
    await select('n')
    await act(async () => void window.dispatchEvent(new Event('pointerdown')))
    await presses('n', 'ArrowRight', 1)
    expect(shownAt('n')).toBe('translate(0px,0px)')
    await act(async () => void window.dispatchEvent(over()))
    await presses('n', 'ArrowRight', 1)
    await endSeries()
    expect(sent).toEqual([{ op: 'move', id: 'n', x: 5, y: 0 }])
  })

  it('an arrow pressed on the rectangle around a selection moves the whole selection', async () => {
    const { sent } = await open([node('n', 'note', 0, { text: '' }), node('m', 'note', 400, { text: '' })])
    // A rectangle drawn over both Notes, from the empty plane: React Flow then puts its box around the selection.
    const pane = document.querySelector('.react-flow__pane')!
    const pointer = (type: string, at: { x: number; y: number }) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: at.x, clientY: at.y })
      return act(async () => void pane.dispatchEvent(Object.assign(event, { pointerType: 'mouse', isPrimary: true, pointerId: 1 })))
    }
    await pointer('pointerdown', { x: 150, y: 150 })
    await pointer('pointermove', { x: 500, y: 300 })
    await pointer('pointermove', { x: 900, y: 400 })
    await pointer('pointerup', { x: 900, y: 400 })
    const rect = document.querySelector('.react-flow__nodesselection-rect')
    expect(rect).not.toBeNull()
    await press(rect!, 'ArrowDown')
    await endSeries()
    expect(sent).toEqual([{ op: 'moveMany', moves: [{ id: 'n', x: 0, y: 5 }, { id: 'm', x: 400, y: 5 }] }])
  })

  it("a move main refuses puts the Node back at main's place", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { sent, refuse } = await open([node('n', 'note', 0, { text: '' })])
    refuse('move')
    await select('n')
    await presses('n', 'ArrowRight', 2)
    await endSeries()
    expect(sent).toHaveLength(1)
    await waitFor(() => expect(shownAt('n')).toBe('translate(0px,0px)'))
  })
})
