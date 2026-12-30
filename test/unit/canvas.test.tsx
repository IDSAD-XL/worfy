// The Canvas's extension points and its copy of the Layout (src/renderer/canvas/).
//
// The discovery test copies the Node type registry, src/renderer/canvas/nodes/index.ts, unedited,
// into a temporary mirror of the repository whose nodes/ holds the real Node type files plus one
// probe type (./glob-probe.tsx, ADR-0036). In this file the registry's import path leads to that
// copy, so the real Canvas.tsx, rendered over a fake bridge, draws a Node of the new kind with
// the new file, with no edit of nodes/index.ts or Canvas.tsx, and a Node of a kind nobody declares
// as the placeholder while the rest of the Canvas still renders. Nothing is written into src/,
// and which test file Vite transforms the real registry for first does not matter.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState, type ComponentType } from 'react'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LayoutState } from '../../src/shared/layout/types'
import { ms } from '../time-scale'
import { globProbe } from './glob-probe'

const registryCopy = vi.hoisted(() => ({ path: '', remove: () => {} }))

// The factory runs when something first imports the registry, which this file does once the copy
// is built.
vi.mock('../../src/renderer/canvas/nodes/index', () => {
  if (registryCopy.path === '') throw new Error('the Node type registry was imported before its copy was built')
  return import(/* @vite-ignore */ registryCopy.path)
})

const probeSource = `export const kind = 'zz-vitest-probe'
export default function ZzVitestProbeNode() {
  return <span>Node type probe from a file</span>
}
`

// Built while the file is collected, as its static imports are, and the registry imported once
// right after: that first import transforms every Node type file, which took more than the 5 s of
// a test on the loaded macOS runner (CI run 40614114327, 2026-10-28) when the first test did it.
const probe = await globProbe({
  module: 'src/renderer/canvas/nodes/index.ts',
  globDir: 'src/renderer/canvas/nodes',
  probes: { 'ZzVitestProbeNode.tsx': probeSource },
})
registryCopy.path = probe.modulePath
registryCopy.remove = probe.remove
await import('../../src/renderer/canvas/nodes/index')

afterAll(() => {
  registryCopy.remove()
})

const Dummy = () => null

describe('collectNodeTypes', () => {
  it('maps each kind to its component, with the default size when the module gives none', async () => {
    const { collectNodeTypes } = await import('../../src/renderer/canvas/nodes/index')
    const types = collectNodeTypes({
      './NoteNode.tsx': { kind: 'note', default: Dummy, defaultWidth: 220, defaultHeight: 120 },
      './EpicFrameNode.tsx': { kind: 'epic-frame', default: Dummy },
    })
    expect(types.get('note')).toEqual({ kind: 'note', Component: Dummy, defaultWidth: 220, defaultHeight: 120 })
    expect(types.get('epic-frame')).toEqual({ kind: 'epic-frame', Component: Dummy, defaultWidth: 240, defaultHeight: 140 })
  })

  it('names a React Flow wrapper by the name its node source gave, else by its kind in words (review of PR #657)', async () => {
    const { flowNodeLabel } = await import('../../src/renderer/canvas/nodes/index')
    expect(flowNodeLabel('ticket', true, 'Ticket 05')).toBe('Ticket 05')
    expect(flowNodeLabel('done-shelf', true)).toBe('Done shelf')
    expect(flowNodeLabel('from-the-future', false)).toBe('Unknown node: from-the-future')
  })

  it('takes a type\'s minimap colour from its file, and leaves it undefined when the file declares none (ticket 29)', async () => {
    const { collectNodeTypes } = await import('../../src/renderer/canvas/nodes/index')
    const types = collectNodeTypes({
      './NoteNode.tsx': { kind: 'note', default: Dummy, minimapColor: 'var(--border-strong)' },
      './EpicFrameNode.tsx': { kind: 'epic-frame', default: Dummy },
    })
    expect(types.get('note')?.minimapColor).toBe('var(--border-strong)')
    expect(types.get('epic-frame')?.minimapColor).toBeUndefined()
  })

  it.each([
    ['no component', { './ANode.tsx': { kind: 'a' } }, /ANode.tsx must default-export/],
    ['no kind', { './ANode.tsx': { default: Dummy } }, /ANode.tsx must export a `kind`/],
    ['a kind with capitals', { './ANode.tsx': { kind: 'Note', default: Dummy } }, /must export a `kind`/],
    ['the placeholder type name as kind', { './ANode.tsx': { kind: 'worfy:unknown', default: Dummy } }, /must export a `kind`/],
    ['a zero width', { './ANode.tsx': { kind: 'a', default: Dummy, defaultWidth: 0 } }, /`defaultWidth` must be a positive number/],
    ['a minimap colour that is a number', { './ANode.tsx': { kind: 'a', default: Dummy, minimapColor: 42 } }, /ANode.tsx: `minimapColor` must be a CSS colour/],
    ['a blank minimap colour', { './ANode.tsx': { kind: 'a', default: Dummy, minimapColor: '  ' } }, /ANode.tsx: `minimapColor` must be a CSS colour/],
    ['two files with one kind', { './ANode.tsx': { kind: 'a', default: Dummy }, './BNode.tsx': { kind: 'a', default: Dummy } }, /ANode.tsx and .\/BNode.tsx both declare kind 'a'/],
  ])('throws on %s', async (_name, modules, message) => {
    const { collectNodeTypes } = await import('../../src/renderer/canvas/nodes/index')
    expect(() => collectNodeTypes(modules)).toThrow(message)
  })
})

describe('node sources', () => {
  it('needs owns, useNodes and moved in the default export', async () => {
    const { collectNodeSources } = await import('../../src/renderer/canvas/extensions')
    const useNodes = () => []
    const moved = () => undefined
    expect(() => collectNodeSources({ './x.ts': { default: { owns: [], useNodes } } })).toThrow(/x.ts must default-export a NodeSource/)
    expect(() => collectNodeSources({ './x.ts': { default: { owns: 'a', useNodes, moved } } })).toThrow(/x.ts must default-export a NodeSource/)
    expect(() => collectNodeSources({ './x.ts': {} })).toThrow(/x.ts must default-export a NodeSource/)
    const good = { owns: ['k'], useNodes, moved }
    expect(collectNodeSources({ './b.ts': { default: good }, './a.ts': { default: good } }).map((entry) => entry.id)).toEqual(['a', 'b'])
  })
})

describe('edge sources', () => {
  it('needs a default function, and a source that throws is skipped', async () => {
    const { collectEdgeSources, edgesOf } = await import('../../src/renderer/canvas/extensions')
    expect(() => collectEdgeSources({ './tree.ts': { default: 1 } })).toThrow(/tree.ts must default-export a function/)

    const sources = collectEdgeSources({
      './b.ts': { default: () => [{ id: 'b', source: 'n1', target: 'n2' }] },
      './a.ts': {
        default: () => {
          throw new Error('broken source')
        },
      },
    })
    expect(sources.map((source) => source.id)).toEqual(['a', 'b'])
    const error = console.error
    console.error = () => undefined
    try {
      expect(edgesOf(sources, [])).toEqual([{ id: 'b', source: 'n1', target: 'n2' }])
    } finally {
      console.error = error
    }
  })
})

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

describe('the renderer copy of a Layout', () => {
  it('keeps the highest revision of each Project', async () => {
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    const { renderHook } = await import('@testing-library/react')
    const { useLayout } = await import('../../src/renderer/canvas/useLayout')
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: () => new Promise(() => undefined),
      on: () => 1,
      off: () => undefined,
    }
    try {
      const hook = renderHook(() => useLayout('demo-00000000'))
      act(() => acceptLayoutState(layoutState(5, [node('a', 'note', 5)])))
      act(() => acceptLayoutState(layoutState(3, [node('a', 'note', 3)])))
      expect(hook.result.current.state?.layout.nodes[0]?.x).toBe(5)
      act(() => acceptLayoutState(layoutState(6, [node('a', 'note', 6)])))
      expect(hook.result.current.state?.layout.nodes[0]?.x).toBe(6)
    } finally {
      delete (globalThis as { worfy?: WorfyBridge }).worfy
    }
  })
})

describe('Canvas', () => {
  it('draws a Node type added as one file, and a placeholder for an unknown kind', async () => {
    // React Flow measures its pane and Nodes; jsdom lays nothing out, so give it a size.
    const restore: (() => void)[] = []
    for (const [name, value] of [
      ['offsetWidth', 1200],
      ['offsetHeight', 800],
    ] as const) {
      const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value })
      restore.push(() => {
        if (before) Object.defineProperty(HTMLElement.prototype, name, before)
      })
    }
    const globals = globalThis as { ResizeObserver?: unknown; worfy?: WorfyBridge }
    const hadObserver = 'ResizeObserver' in globals
    globals.ResizeObserver ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globals.worfy = {
      invoke: (channel: string) =>
        Promise.resolve(
          channel === 'layout.get'
            ? {
                ok: true,
                value: layoutState(1, [
                  node('p', 'zz-vitest-probe', 0),
                  node('u', 'from-the-future', 300),
                  node('n', 'note', 600, { text: 'a note' }),
                  // A Ticket is drawn by the Epic source only; a stray Layout Node of that kind
                  // carries no Ticket and must not take the Canvas down.
                  node('t', 'ticket', 900),
                ], 'canvas-00000000'),
              }
            : { ok: false, error: 'not in this test' },
        ),
      on: () => 1,
      off: () => undefined,
    }
    try {
      const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
      // Its own Project id: the copy of the Layout above is shared within this file.
      render(<Canvas projectId="canvas-00000000" />)
      expect(await screen.findByText('Node type probe from a file')).toBeTruthy()
      expect(screen.getByTestId('unknown-node').textContent).toBe('Unknown node: from-the-future')
      expect((screen.getByRole('textbox', { name: 'Note text' }) as HTMLTextAreaElement).value).toBe('a note')
      expect(screen.queryByTestId('ticket-node')).toBeNull()
      // Tab moves the focus to a Node's React Flow wrapper: it is named by the Node's kind, not a bare "node".
      const wrapperName = (id: string) => screen.getByTestId(`rf__node-${id}`).getAttribute('aria-label')
      expect(wrapperName('p')).toBe('Zz vitest probe')
      expect(wrapperName('n')).toBe('Note')
      expect(wrapperName('u')).toBe('Unknown node: from-the-future')
    } finally {
      for (const undo of restore) undo()
      if (!hadObserver) delete globals.ResizeObserver
      delete globals.worfy
    }
  })

  it('does not draw an archived Node, and draws one whose archive was undone (worfy-canvas ticket 07, ADR-0076)', async () => {
    const restore: (() => void)[] = []
    for (const [name, value] of [
      ['offsetWidth', 1200],
      ['offsetHeight', 800],
    ] as const) {
      const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value })
      restore.push(() => {
        if (before) Object.defineProperty(HTMLElement.prototype, name, before)
      })
    }
    const globals = globalThis as { ResizeObserver?: unknown; worfy?: WorfyBridge }
    const hadObserver = 'ResizeObserver' in globals
    globals.ResizeObserver ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globals.worfy = {
      invoke: (channel: string) =>
        Promise.resolve(
          channel === 'layout.get'
            ? {
                ok: true,
                value: layoutState(
                  1,
                  [
                    { ...node('gone', 'note', 0, { text: 'archived note' }), archived: { at: 1, rule: 'idle', batch: 'b1' } },
                    { ...node('back', 'note', 300, { text: 'restored note' }), archived: null },
                  ],
                  'archive-00000000',
                ),
              }
            : { ok: false, error: 'not in this test' },
        ),
      on: () => 1,
      off: () => undefined,
    }
    try {
      const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
      render(<Canvas projectId="archive-00000000" />)
      await waitFor(() => expect(screen.getAllByRole('textbox', { name: 'Note text' })).toHaveLength(1))
      expect((screen.getByRole('textbox', { name: 'Note text' }) as HTMLTextAreaElement).value).toBe('restored note')
    } finally {
      for (const undo of restore) undo()
      if (!hadObserver) delete globals.ResizeObserver
      delete globals.worfy
    }
  })

  it('a drag of several Layout Nodes sends one moveMany with every dropped place; a drag of one sends a move (ADR-0038)', async () => {
    const { dropOperation } = await import('../../src/renderer/canvas/history')
    const dragged = [
      { id: 'a', position: { x: 100, y: 0 } },
      { id: 'b', position: { x: 340, y: 0 } },
    ]
    expect(dropOperation(dragged)).toEqual({ op: 'moveMany', moves: [{ id: 'a', x: 100, y: 0 }, { id: 'b', x: 340, y: 0 }] })
    expect(dropOperation(dragged.slice(0, 1))).toEqual({ op: 'move', id: 'a', x: 100, y: 0 })
    expect(dropOperation([])).toBeUndefined()
  })

  it("asks this machine for the camera of a Linked machine's Project under that Machine (worfy-link ticket 09)", async () => {
    const machine = '0b7c4a52-3c1e-4f6e-9a4b-6d2f0c1e8a11'
    const calls: [string, unknown][] = []
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        calls.push([channel, input])
        return new Promise(() => undefined)
      },
      on: () => 1,
      off: () => undefined,
    }
    window.history.replaceState(null, '', `/?machine=${machine}&project=camera-00000000`)
    try {
      const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
      render(<Canvas projectId="camera-00000000" />)
      // The camera is this machine's (`local`), kept under the Machine of the Project.
      await waitFor(() => expect(calls).toContainEqual(['viewport.get', { projectId: 'camera-00000000', machine }]))
      // The Layout itself is M's.
      expect(calls).toContainEqual(['linked.invoke', { machine, channel: 'layout.get', input: { projectId: 'camera-00000000' } }])
    } finally {
      window.history.replaceState(null, '', '/')
      delete (globalThis as { worfy?: WorfyBridge }).worfy
    }
  })

  it('a double click inside a Note creates nothing; a double click on the empty plane creates one Note (mutation-2026-12-13-r14 ticket 10)', async () => {
    const canvas = await renderCanvas('double-click-0000', [node('n1', 'note', 0, { text: 'hello' })])
    try {
      fireEvent.doubleClick(screen.getByDisplayValue('hello'))
      const pane = document.querySelector('.react-flow__pane') as HTMLElement
      expect(pane).not.toBeNull()
      fireEvent.doubleClick(pane, { clientX: 700, clientY: 500 })
      // The Note's double click went out first: had it created a Note, there would be two creates.
      await waitFor(() => expect(canvas.sent.filter((op) => op.op === 'create')).toHaveLength(1))
      // The pane's point (700, 500) is (500, 300) on a Canvas whose origin sits PANE_ORIGIN pixels in.
      expect(canvas.sent.filter((op) => op.op === 'create')).toEqual([
        { op: 'create', node: expect.objectContaining({ kind: 'note', x: 700 - PANE_ORIGIN, y: 500 - PANE_ORIGIN }) },
      ])
    } finally {
      canvas.cleanup()
    }
  })

  it('a Note main refuses to create: a toast says why (worfy-polish ticket 536)', async () => {
    const canvas = await renderCanvas('double-click-0001', [node('n1', 'note', 0, { text: 'hello' })])
    try {
      const { toasts } = await import('../../src/renderer/toast/toasts')
      canvas.refuse('create')
      fireEvent.doubleClick(document.querySelector('.react-flow__pane') as HTMLElement, { clientX: 700, clientY: 500 })
      await waitFor(() => expect(toasts.getState().toasts).toContainEqual(expect.objectContaining({ kind: 'error', projectId: 'double-click-0001', text: expect.stringMatching(/^Could not create the Note: main refuses create/) })))
    } finally {
      canvas.cleanup()
    }
  })

  it('shows a hint instead of a Canvas when there is no active Project', async () => {
    const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
    render(<Canvas projectId={undefined} />)
    expect(screen.getByText('Add a project to see its canvas.')).toBeTruthy()
  })
})

// ── dragging and resizing through the real Canvas (worfy-week ticket 06) ─────

type LayoutNodeInput = ReturnType<typeof node>

/**
 * The Canvas over a fake main: `layout.apply` answers with the Layout the operation makes, corrected
 * the way main corrects it (src/main/layout/store.ts: the shared freePlace and stopResize, ADR-0038).
 * Returns every operation the renderer sent; `refuse(op)` makes main refuse every later operation of that kind, `take(op)` do them again.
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
      if (op.op === 'resize') {
        const sized = all.map((each) => (each.id === op.id ? { ...each, x: op.x as number, y: op.y as number, w: op.w as number, h: op.h as number } : each))
        next = settle(sized, op.id as string, before, true)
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
    take: (op: string) => void refused.delete(op),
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

/**
 * Drags a Node with the mouse from where it is (`at`) so that its corner ends at `to`, as d3-drag
 * sees it: a press on the Node, moves on the window, a release. React Flow starts the drag on the
 * first move past its 1 px threshold and measures from there, so that first move is a small one.
 * `at` and `to` are in canvas units; the pane shows the Canvas at PANE_ORIGIN and `zoom`.
 */
async function drag(id: string, at: { x: number; y: number }, to: { x: number; y: number }, keys: { metaKey?: boolean; ctrlKey?: boolean } = {}, during?: () => void, zoom = 1) {
  // d3-drag listens for the moves on `event.view`; jsdom refuses vitest's window as the init's
  // `view`, so it is set on the event afterwards.
  const view = window
  const mouse = (type: string, point: { x: number; y: number }) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: point.x, clientY: point.y, ...keys })
    Object.defineProperty(event, 'view', { value: view })
    return event
  }
  const press = { x: PANE_ORIGIN + at.x * zoom + 5, y: PANE_ORIGIN + at.y * zoom + 5 }
  const start = { x: press.x + 2, y: press.y + 2 }
  const end = { x: start.x + (to.x - at.x) * zoom, y: start.y + (to.y - at.y) * zoom }
  await act(async () => {
    flowNode(id).dispatchEvent(mouse('mousedown', press))
    view.dispatchEvent(mouse('mousemove', start))
    view.dispatchEvent(mouse('mousemove', { x: (start.x + end.x) / 2 + 0.25, y: (start.y + end.y) / 2 + 0.25 }))
    view.dispatchEvent(mouse('mousemove', end))
  })
  during?.()
  await act(async () => {
    view.dispatchEvent(mouse('mouseup', end))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe('dragging a Node on the Canvas (worfy-week ticket 06)', () => {
  it('a Note dropped at (13, 21) with no neighbour near goes to the grid: the renderer sends a move to (16, 24)', async () => {
    const canvas = await renderCanvas('snap-grid-0000', [node('n', 'note', 0, { text: '' })])
    try {
      await drag('n', { x: 0, y: 0 }, { x: 13, y: 21 })
      expect(canvas.sent).toEqual([{ op: 'move', id: 'n', x: 16, y: 24 }])
    } finally {
      canvas.cleanup()
    }
  })

  it('with ⌘ held the Note dropped at (13, 21) stays at (13, 21), and no guide is drawn', async () => {
    const canvas = await renderCanvas('snap-meta-0000', [node('n', 'note', 0, { text: '' }), { ...node('m', 'note', 300, { text: '' }), y: 0 }])
    try {
      let guides = -1
      // Without ⌘ the grid would take it to (16, 24); with ⌘ nothing snaps and nothing is drawn.
      await drag('n', { x: 0, y: 0 }, { x: 13, y: 21 }, { metaKey: true }, () => {
        guides = document.querySelectorAll('[data-testid="snap-guide"]').length
      })
      expect(guides).toBe(0)
      expect(canvas.sent).toEqual([{ op: 'move', id: 'n', x: 13, y: 21 }])
    } finally {
      canvas.cleanup()
    }
  })

  it('shows a guide while a Node lines up with a neighbour, and none after the drop', async () => {
    const canvas = await renderCanvas('snap-guide-0000', [node('n', 'note', 0, { text: '' }), { ...node('m', 'note', 0, { text: '' }), y: 400 }])
    try {
      let during: string[] = []
      await drag('n', { x: 0, y: 0 }, { x: 5, y: 101 }, {}, () => {
        during = [...document.querySelectorAll('[data-testid="snap-guide"]')].map((line) => `${line.getAttribute('data-axis')}${line.getAttribute('data-at')}`)
      })
      expect(during).toContain('x0')
      expect(document.querySelectorAll('[data-testid="snap-guide"]')).toHaveLength(0)
      expect(canvas.sent).toEqual([{ op: 'move', id: 'n', x: 0, y: 104 }])
    } finally {
      canvas.cleanup()
    }
  })

  it('on the fixture of ticket 04 the outline is where main\'s correction puts the Note, and the drop sends that place', async () => {
    // test/unit/free-place.test.ts and test/contract/layout-store.test.ts: a Note dropped onto a
    // Card at (40, 40) goes to (40, 216).
    const card = { ...node('card', 'note', 0, { text: '' }), w: 300, h: 200 }
    const note = { ...node('note', 'note', 600, { text: '' }), w: 220, h: 120 }
    const canvas = await renderCanvas('snap-outline-0000', [card, note])
    try {
      let outline: (string | null)[] = []
      await drag('note', { x: 600, y: 0 }, { x: 40, y: 40 }, {}, () => {
        outline = [...document.querySelectorAll('[data-testid="snap-outline"]')].flatMap((rect) => [rect.getAttribute('data-x'), rect.getAttribute('data-y')])
      })
      expect(outline).toEqual(['40', '216'])
      expect(canvas.sent).toEqual([{ op: 'move', id: 'note', x: 40, y: 216 }])
      // The fake main corrects the move with main's functions and keeps the place.
      expect(canvas.layout().nodes.find((each) => each.id === 'note')).toMatchObject({ x: 40, y: 216 })
      expect(document.querySelectorAll('[data-testid="snap-outline"]')).toHaveLength(0)
      expect(flowNode('note').style.transform).toBe('translate(40px,216px)')
    } finally {
      canvas.cleanup()
    }
  })

  it("a move main refuses puts the Node back at main's place, through the Canvas's first gesture", async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    // Its own each time: the window keeps the layout of a Project, and the last move here stays.
    const project = `snap-refused-${crypto.randomUUID()}`
    const canvas = await renderCanvas(project, [node('n', 'note', 0, { text: '' })])
    try {
      canvas.refuse('move')
      await drag('n', { x: 0, y: 0 }, { x: 13, y: 21 })
      expect(canvas.sent).toEqual([{ op: 'move', id: 'n', x: 16, y: 24 }])
      expect(canvas.layout().nodes.find((each) => each.id === 'n')).toMatchObject({ x: 0, y: 0 })
      await waitFor(() => expect(flowNode('n').style.transform).toBe('translate(0px,0px)'))
      // And says why (worfy-polish ticket 542).
      const { toasts } = await import('../../src/renderer/toast/toasts')
      await waitFor(() => expect(toasts.getState().toasts.filter(({ projectId }) => projectId === project).map(({ kind, text }) => [kind, text])).toEqual([['error', 'Could not move the Node: main refuses move of “Note”']]))
      // Until the same Node is moved, wherever to (ticket 605).
      canvas.take('move')
      await drag('n', { x: 0, y: 0 }, { x: 45, y: 21 })
      await waitFor(() => expect(toasts.getState().toasts.filter(({ projectId }) => projectId === project)).toEqual([]), { timeout: ms(10_000) })
    } finally {
      canvas.cleanup()
      quiet.mockRestore()
    }
  })

  it('a drag stays one ⌘Z step: undo sends the Note back with one move', async () => {
    const { historyOf } = await import('../../src/renderer/canvas/history')
    const canvas = await renderCanvas('snap-undo-0000', [node('n', 'note', 0, { text: '' })])
    try {
      await drag('n', { x: 0, y: 0 }, { x: 13, y: 21 })
      expect(historyOf('snap-undo-0000').size).toBe(1)
      await act(async () => {
        await historyOf('snap-undo-0000').undo()
      })
      expect(canvas.sent).toEqual([
        { op: 'move', id: 'n', x: 16, y: 24 },
        { op: 'move', id: 'n', x: 0, y: 0 },
      ])
    } finally {
      canvas.cleanup()
    }
  })
})

describe('resizing a Node on the Canvas (worfy-week ticket 06)', () => {
  it('stops the edge 16 short of the neighbour while the mouse is down, sends that size, and stays one ⌘Z step', async () => {
    const { historyOf } = await import('../../src/renderer/canvas/history')
    const canvas = await renderCanvas('snap-resize-0000', [node('n', 'note', 0, { text: '' }), node('m', 'note', 300, { text: '' })])
    try {
      // Select the Note so that its resizer shows, then drag its right edge 200 to the right.
      await act(async () => {
        flowNode('n').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const handle = flowNode('n').querySelector('.react-flow__resize-control.line.right') as HTMLElement
      expect(handle).toBeTruthy()
      const mouse = (type: string, x: number, y: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })
        Object.defineProperty(event, 'view', { value: window })
        return event
      }
      const y = PANE_ORIGIN + 50
      let during = ''
      await act(async () => {
        handle.dispatchEvent(mouse('mousedown', PANE_ORIGIN + 200, y))
        window.dispatchEvent(mouse('mousemove', PANE_ORIGIN + 250, y))
        window.dispatchEvent(mouse('mousemove', PANE_ORIGIN + 400, y))
      })
      during = flowNode('n').style.width
      await act(async () => {
        window.dispatchEvent(mouse('mouseup', PANE_ORIGIN + 400, y))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      expect(during).toBe('284px')
      expect(canvas.sent).toEqual([{ op: 'resize', id: 'n', x: 0, y: 0, w: 284, h: 100 }])
      expect(historyOf('snap-resize-0000').size).toBe(1)
    } finally {
      canvas.cleanup()
    }
  })
})

/** jsdom lays nothing out: offsetParent is always null, and the Canvas takes itself for hidden. */
function onScreen(): () => void {
  const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => document.body })
  return () => {
    if (before) Object.defineProperty(HTMLElement.prototype, 'offsetParent', before)
  }
}

async function press(init: KeyboardEventInit, target: EventTarget = document.body): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  await act(async () => {
    target.dispatchEvent(event)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return event
}

/**
 * Makes `projectId` the active Project of the window: the search and the selection toolbar belong
 * to the active Project and are not mounted without one.
 */
let revision = 1000
async function activate(projectId: string | null, path = '/repo/keys'): Promise<void> {
  const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
  revision += 1
  const projects = projectId === null ? [] : [{ id: projectId, name: 'keys', path, branch: 'main' }]
  await act(async () => {
    acceptProjectsState({ projects, activeId: projectId, revision })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

// worfy-windows ticket 11: the primary modifier is ⌘ on macOS and Ctrl on Windows; the system is
// what <html data-platform> says (src/renderer/platform.ts; test/setup-dom.ts sets macOS).
describe('the keys of the Canvas by system', () => {
  type Modifier = 'metaKey' | 'ctrlKey'
  const SYSTEMS = [
    ['windows', 'ctrlKey', 'metaKey'],
    ['mac', 'metaKey', 'ctrlKey'],
  ] as const satisfies readonly (readonly [string, Modifier, Modifier])[]

  /** An element inside a Terminal Node, as xterm builds it. */
  function terminalField(): HTMLElement {
    const terminal = document.createElement('div')
    terminal.className = 'xterm'
    const field = document.createElement('div')
    terminal.append(field)
    document.body.append(terminal)
    return field
  }

  const viewport = (): HTMLElement => document.querySelector('.react-flow__viewport') as HTMLElement
  const scale = (): number => Number(/scale\(([\d.]+)\)/.exec(viewport().style.transform)?.[1])

  it.each(SYSTEMS)('on %s a Note dragged with %s held does not snap, and with %s held it does', async (system, primary, other) => {
    document.documentElement.dataset.platform = system
    // A neighbour 400 below: a Note dragged to (5, 101) lines up with it and snaps to x = 0.
    const canvas = await renderCanvas(`keys-drag-${system}`, [node('n', 'note', 0, { text: '' }), { ...node('m', 'note', 0, { text: '' }), y: 400 }])
    const guides = (): number => document.querySelectorAll('[data-testid="snap-guide"]').length
    try {
      let during = -1
      // The other modifier is not the one that frees the drag: a guide shows, and the Note snaps.
      await drag('n', { x: 0, y: 0 }, { x: 5, y: 101 }, { [other]: true }, () => {
        during = guides()
      })
      expect(during).toBeGreaterThan(0)
      expect(canvas.sent).toEqual([{ op: 'move', id: 'n', x: 0, y: 104 }])
      // The primary one: no guide while it is held, and the Note stays where it was let go.
      await drag('n', { x: 0, y: 104 }, { x: 5, y: 205 }, { [primary]: true }, () => {
        during = guides()
      })
      expect(during).toBe(0)
      expect(canvas.sent.slice(1)).toEqual([{ op: 'move', id: 'n', x: 5, y: 205 }])
    } finally {
      await activate(null)
      canvas.cleanup()
    }
  })

  it.each(SYSTEMS)('on %s %s+Z undoes a drag and with Shift redoes it; %s+Z does nothing', async (system, primary, other) => {
    document.documentElement.dataset.platform = system
    const restore = onScreen()
    const canvas = await renderCanvas(`keys-undo-${system}`, [node('n', 'note', 0, { text: '' })])
    await activate(`keys-undo-${system}`)
    try {
      await drag('n', { x: 0, y: 0 }, { x: 13, y: 21 })
      const moved = { op: 'move', id: 'n', x: 16, y: 24 }
      const back = { op: 'move', id: 'n', x: 0, y: 0 }
      expect((await press({ key: 'z', [other]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: 'z', [primary]: true, [other]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: 'z', [primary]: true, altKey: true })).defaultPrevented).toBe(false)
      expect(canvas.sent).toEqual([moved])
      expect((await press({ key: 'z', [primary]: true })).defaultPrevented).toBe(true)
      expect(canvas.sent).toEqual([moved, back])
      await press({ key: 'Z', [primary]: true, shiftKey: true })
      expect(canvas.sent).toEqual([moved, back, moved])
      // With a Russian layout the Z key gives the Cyrillic ya: the place of the key decides.
      expect((await press({ key: 'я', code: 'KeyZ', [primary]: true })).defaultPrevented).toBe(true)
      expect(canvas.sent).toEqual([moved, back, moved, back])
      await press({ key: 'Я', code: 'KeyZ', [primary]: true, shiftKey: true })
      expect(canvas.sent).toEqual([moved, back, moved, back, moved])
      expect((await press({ key: 'н', code: 'KeyY', [primary]: true })).defaultPrevented).toBe(false)
      // Dvorak has ; where QWERTY has Z, and BÉPO has à: neither undoes.
      expect((await press({ key: ';', code: 'KeyZ', [primary]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: ':', code: 'KeyZ', [primary]: true, shiftKey: true })).defaultPrevented).toBe(false)
      expect((await press({ key: 'à', code: 'KeyZ', [primary]: true })).defaultPrevented).toBe(false)
      expect(canvas.sent).toEqual([moved, back, moved, back, moved])
    } finally {
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it.each(SYSTEMS)('on %s Backspace with %s or %s held leaves the selection alone; alone it deletes it', async (system, primary, other) => {
    document.documentElement.dataset.platform = system
    const restore = onScreen()
    const canvas = await renderCanvas(`keys-delete-${system}`, [node('n', 'note', 0, { text: '' })])
    await activate(`keys-delete-${system}`)
    try {
      await act(async () => {
        flowNode('n').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await waitFor(() => expect(document.querySelector('[data-testid="selection-toolbar"]')).not.toBeNull())
      expect((await press({ key: 'Backspace', [primary]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: 'Backspace', [other]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: 'Delete', [other]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: 'Backspace', altKey: true })).defaultPrevented).toBe(false)
      // The press alone is the Canvas's: it takes the key and sends the selection to the trash.
      expect((await press({ key: 'Backspace' })).defaultPrevented).toBe(true)
    } finally {
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it.each(SYSTEMS)('on %s %s+F opens the search over the Canvas; %s+F does not', async (system, primary, other) => {
    const { useCanvasRequests, closeFind } = await import('../../src/renderer/find/canvas-requests')
    document.documentElement.dataset.platform = system
    const restore = onScreen()
    const canvas = await renderCanvas(`keys-find-${system}`, [node('n', 'note', 0, { text: '' })])
    await activate(`keys-find-${system}`)
    try {
      await press({ key: 'f', [other]: true })
      await press({ key: 'f', [primary]: true, altKey: true })
      await press({ key: 'f', [primary]: true, shiftKey: true })
      expect(useCanvasRequests.getState().findOpen).toBe(false)
      // With a Node selected the bar says what it searches, and names the keys of the system.
      await act(async () => {
        flowNode('n').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      await waitFor(() => expect(document.querySelector('[data-testid="selection-toolbar"]')).not.toBeNull())
      expect((await press({ key: 'f', [primary]: true })).defaultPrevented).toBe(true)
      expect(useCanvasRequests.getState().findOpen).toBe(true)
      const scope = await screen.findByTestId('find-scope')
      expect(scope.getAttribute('title')).toBe(`Only the Nodes selected at the last ${system === 'mac' ? '⌘F' : 'Ctrl+F'}`)
      expect(screen.getByLabelText('Previous match').getAttribute('title')).toBe(`Previous match (${system === 'mac' ? '⇧Enter' : 'Shift+Enter'})`)
      // With a Russian layout the F key gives the Cyrillic a: the place of the key decides.
      await act(async () => closeFind())
      expect((await press({ key: 'а', code: 'KeyF', [primary]: true })).defaultPrevented).toBe(true)
      expect(useCanvasRequests.getState().findOpen).toBe(true)
    } finally {
      await act(async () => closeFind())
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it('on Windows Ctrl+F pressed inside a Terminal Node stays with the shell; on macOS ⌘F opens the search from there', async () => {
    const { useCanvasRequests, closeFind } = await import('../../src/renderer/find/canvas-requests')
    const restore = onScreen()
    const canvas = await renderCanvas('keys-find-terminal', [node('n', 'note', 0, { text: '' })])
    await activate('keys-find-terminal')
    const field = terminalField()
    try {
      document.documentElement.dataset.platform = 'windows'
      expect((await press({ key: 'f', ctrlKey: true }, field)).defaultPrevented).toBe(false)
      expect(useCanvasRequests.getState().findOpen).toBe(false)
      document.documentElement.dataset.platform = 'mac'
      await press({ key: 'f', metaKey: true }, field)
      expect(useCanvasRequests.getState().findOpen).toBe(true)
    } finally {
      await act(async () => closeFind())
      field.parentElement?.remove()
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it.each(SYSTEMS)('on %s %s+= and - zoom the Canvas; with %s they do not', async (system, primary, other) => {
    document.documentElement.dataset.platform = system
    const restore = onScreen()
    const canvas = await renderCanvas(`keys-zoom-${system}`, [node('n', 'note', 0, { text: '' })])
    await activate(`keys-zoom-${system}`)
    try {
      expect(scale()).toBe(1)
      expect((await press({ key: '=', [other]: true })).defaultPrevented).toBe(false)
      expect((await press({ key: '=', [primary]: true, altKey: true })).defaultPrevented).toBe(false)
      expect(scale()).toBe(1)
      expect((await press({ key: '=', [primary]: true })).defaultPrevented).toBe(true)
      await waitFor(() => expect(scale()).toBeGreaterThan(1))
      // `+` is how Shift+= arrives on a US keyboard, and a key of its own on a German one: it zooms in too.
      const once = scale()
      expect((await press({ key: '+', [primary]: true, shiftKey: true })).defaultPrevented).toBe(true)
      await waitFor(() => expect(scale()).toBeGreaterThan(once))
      const zoomed = scale()
      expect((await press({ key: '-', [primary]: true })).defaultPrevented).toBe(true)
      await waitFor(() => expect(scale()).toBeLessThan(zoomed))
      // Inside a Terminal Node the zoom keys still zoom the Canvas, on both systems. Only
      // Ctrl+_ on Windows does not: it is the shell's undo (readline). ⌘_ on macOS zooms out.
      const field = terminalField()
      try {
        const start = scale()
        expect((await press({ key: '=', [primary]: true }, field)).defaultPrevented).toBe(true)
        await waitFor(() => expect(scale()).toBeGreaterThan(start))
        const inside = scale()
        expect((await press({ key: '-', [primary]: true }, field)).defaultPrevented).toBe(true)
        await waitFor(() => expect(scale()).toBeLessThan(inside))
        const before = scale()
        const undo = await press({ key: '_', [primary]: true, shiftKey: true }, field)
        if (system === 'mac') {
          expect(undo.defaultPrevented).toBe(true)
          await waitFor(() => expect(scale()).toBeLessThan(before))
        } else {
          expect(undo.defaultPrevented).toBe(false)
          await new Promise((resolve) => setTimeout(resolve, 20))
          expect(scale()).toBe(before)
        }
      } finally {
        field.parentElement?.remove()
      }
    } finally {
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  // React Flow zooms on the wheel while its zoom key is held (zoomActivationKeyCode) and pans
  // otherwise. The key is the primary modifier of the system: on Windows the Windows key held over
  // the wheel must not zoom.
  it.each(SYSTEMS)('on %s the wheel zooms the Canvas while %s is held, and pans it while %s is', async (system, primary, other) => {
    document.documentElement.dataset.platform = system
    const restore = onScreen()
    const canvas = await renderCanvas(`keys-wheel-${system}`, [node('n', 'note', 0, { text: '' })])
    const KEY = { metaKey: 'Meta', ctrlKey: 'Control' } as const
    const pane = document.querySelector('.react-flow__pane') as HTMLElement
    /** Holds a modifier, turns the wheel over the empty plane, lets the modifier go. */
    const wheel = async (modifier: Modifier) => {
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: KEY[modifier], code: `${KEY[modifier]}Left`, bubbles: true }))
      })
      await act(async () => {
        // React Flow takes a wheel with ctrlKey for a pinch and zooms whatever key is held; the
        // event carries no modifier flag, so only the held key decides.
        pane.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: 600, clientY: 400 }))
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      await act(async () => {
        document.dispatchEvent(new KeyboardEvent('keyup', { key: KEY[modifier], code: `${KEY[modifier]}Left`, bubbles: true }))
      })
    }
    try {
      expect(scale()).toBe(1)
      const before = viewport().style.transform
      await wheel(other)
      expect(scale()).toBe(1)
      expect(viewport().style.transform).not.toBe(before)
      await wheel(primary)
      expect(scale()).toBeGreaterThan(1)
    } finally {
      canvas.cleanup()
      restore()
    }
  })

  it.each(SYSTEMS)('on %s %s+Enter opens focus mode over the selection; %s+Enter does not', async (system, primary, other) => {
    document.documentElement.dataset.platform = system
    const restore = onScreen()
    const canvas = await renderCanvas(`keys-focus-${system}`, [node('n', 'note', 0, { text: '' })])
    await activate(`keys-focus-${system}`)
    try {
      await act(async () => {
        flowNode('n').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      const button = await waitFor(() => {
        const found = document.querySelector('.w-focus-entry')
        if (found === null) throw new Error('no Focus button yet')
        return found
      })
      // The button names the keys of the system.
      expect(button.querySelector('kbd')?.textContent).toBe(system === 'mac' ? '⌘↩' : 'Ctrl+Enter')
      expect(button.getAttribute('aria-keyshortcuts')).toBe(system === 'mac' ? 'Meta+Enter' : 'Control+Enter')
      await press({ key: 'Enter', [other]: true })
      await press({ key: 'Enter', [primary]: true, altKey: true })
      await press({ key: 'Enter', [primary]: true, shiftKey: true })
      expect(screen.queryByTestId('focus-mode')).toBeNull()
      expect((await press({ key: 'Enter', [primary]: true })).defaultPrevented).toBe(true)
      expect(await screen.findByTestId('focus-mode')).toBeTruthy()
      // Focus mode covers the Canvas: the zoom keys reach neither the Canvas nor the page.
      expect((await press({ key: '=', [primary]: true })).defaultPrevented).toBe(true)
      expect(scale()).toBe(1)
      expect((await press({ key: '0', [other]: true })).defaultPrevented).toBe(false)
      // Ctrl+_ is undo in a shell (readline): on Windows a Terminal tile keeps it. On macOS the
      // shell's keys are on Ctrl, and ⌘_ is the Canvas zoom, swallowed like the rest.
      const field = terminalField()
      // What the terminal itself gets: xterm listens for keydown on its own element, and the guard
      // of focus mode sits before it, on the window in the capture phase.
      const reached: string[] = []
      field.addEventListener('keydown', (event) => reached.push((event as KeyboardEvent).key))
      try {
        expect((await press({ key: '_', [primary]: true, shiftKey: true }, field)).defaultPrevented).toBe(system === 'mac')
        expect(reached).toEqual(system === 'mac' ? [] : ['_'])
        // Every other zoom key pressed in the Terminal tile is swallowed like anywhere else: it
        // does not reach the terminal either.
        for (const key of ['-', '=', '+', '0']) expect((await press({ key, [primary]: true }, field)).defaultPrevented, key).toBe(true)
        expect(reached).toEqual(system === 'mac' ? [] : ['_'])
        expect((await press({ key: '_', [primary]: true, shiftKey: true })).defaultPrevented).toBe(true)
        // And none of these presses zoomed the Canvas under focus mode.
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(scale()).toBe(1)
      } finally {
        field.parentElement?.remove()
      }
    } finally {
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })
})

// ── no semantic zoom (worfy-canvas ticket 20) ────────────────────────────────

describe('the Canvas draws every Node whole at any zoom (worfy-canvas ticket 20)', () => {
  it.each([0.2, 0.45])('at zoom %f the React Flow root carries no zoom level and no zoom variable', async (zoom) => {
    const canvas = await renderCanvas(`zoom-whole-${zoom * 100}`, [node('n', 'note', 0, { text: 'a body' })], zoom)
    try {
      const root = document.querySelector('.react-flow') as HTMLElement
      await waitFor(() => expect(document.querySelector('.react-flow__viewport')?.getAttribute('style')).toContain(`scale(${zoom})`))
      expect(root.hasAttribute('data-zoom-level')).toBe(false)
      expect(root.style.getPropertyValue('--w-zoom')).toBe('')
    } finally {
      canvas.cleanup()
    }
  })
})

describe('the active Node and a popup of a Node (worfy-ui-kit ticket 03)', () => {
  it('a press inside a kit popup of a Node leaves the Node active; a press elsewhere ends the activity', async () => {
    const { useKitLayer } = await import('../../src/renderer/theme/kit/layer')
    // A popup of the Node as a kit wrapper draws it: in a portal, outside the Node's element.
    function NodePopup() {
      const layer = useKitLayer({ open: true, close: () => {}, inNode: true })
      return (
        <div {...layer.popup} role="menu" aria-label="Node menu">
          <button type="button">Item</button>
        </div>
      )
    }
    const canvas = await renderCanvas('kit-popup-0000', [node('n', 'note', 0, { text: '' })])
    const popup = render(<NodePopup />)
    try {
      const active = () => flowNode('n').classList.contains('w-node--active')
      await act(async () => {
        fireEvent.click(flowNode('n'))
      })
      await waitFor(() => expect(active()).toBe(true))
      await act(async () => {
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Item' }))
      })
      expect(active()).toBe(true)
      await act(async () => {
        fireEvent.pointerDown(document.body)
      })
      expect(active()).toBe(false)
    } finally {
      popup.unmount()
      canvas.cleanup()
    }
  })

  it('the first click inside a kit Popover of a Node does its action and leaves the Node active (worfy-ui-kit ticket 09)', async () => {
    const { Popover } = await import('../../src/renderer/theme/kit/Popover')
    const restore = vi.fn()
    // Opened, as the history of a Ticket is after a click on its «N sessions»; drawn on <body>.
    function NodePopover() {
      const [open, setOpen] = useState(true)
      return (
        <Popover open={open} onOpenChange={setOpen} label="Archived sessions" inNode trigger={<button type="button">1 session</button>}>
          <button type="button" onClick={restore}>
            Show
          </button>
        </Popover>
      )
    }
    const canvas = await renderCanvas('kit-popover-000', [node('n', 'note', 0, { text: '' })])
    let popover: ReturnType<typeof render> | undefined
    try {
      const active = () => flowNode('n').classList.contains('w-node--active')
      await act(async () => {
        fireEvent.click(flowNode('n'))
      })
      await waitFor(() => expect(active()).toBe(true))
      // Opened after the click on the Node: that click is a press outside a popover open before it.
      popover = render(<NodePopover />)
      const show = await screen.findByRole('button', { name: 'Show' })
      await act(async () => {
        fireEvent.pointerDown(show, { button: 0, pointerType: 'mouse' })
        fireEvent.mouseDown(show, { button: 0 })
        fireEvent.pointerUp(show, { button: 0, pointerType: 'mouse' })
        fireEvent.mouseUp(show, { button: 0 })
        fireEvent.click(show, { button: 0 })
      })
      expect(restore).toHaveBeenCalledTimes(1)
      expect(active()).toBe(true)
    } finally {
      popover?.unmount()
      canvas.cleanup()
    }
  })
})

// ── the first layout of the Canvas (worfy-project-panel ticket 11) ─────

describe('the first layout of the Canvas (worfy-project-panel ticket 11)', () => {
  it('tells the shell once React Flow has measured its pane, not while the view is display:none', async () => {
    const navigation = await import('../../src/renderer/session/navigation')
    navigation.useCanvasLaidOut.setState({ laidOut: false })
    // checkVisibility() is false under display:none: React Flow then takes no size, and the Canvas is not laid out.
    const visible = { now: false }
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'checkVisibility')
    Object.defineProperty(HTMLElement.prototype, 'checkVisibility', { configurable: true, value: () => visible.now })
    const canvas = await renderCanvas('first-layout-0000', [node('n', 'note', 0, { text: '' })])
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
      })
      expect(navigation.useCanvasLaidOut.getState().laidOut).toBe(false)
      // Shown: React Flow measures its pane again on the resize, and two frames later the shell hears of it.
      visible.now = true
      act(() => {
        window.dispatchEvent(new Event('resize'))
      })
      await waitFor(() => expect(navigation.useCanvasLaidOut.getState().laidOut).toBe(true))
    } finally {
      canvas.cleanup()
      if (before === undefined) delete (HTMLElement.prototype as { checkVisibility?: unknown }).checkVisibility
      else Object.defineProperty(HTMLElement.prototype, 'checkVisibility', before)
    }
  })
})

// ── the Canvas acts on what is shown (worfy-polish ticket 451) ─────

/** Clicks a Node; `add` holds React Flow's multi-selection key meanwhile (jsdom's browser is not a Mac to it: Control). */
const clickNode = async (id: string, add = false): Promise<void> => {
  const key = (type: string) => act(async () => void window.dispatchEvent(new KeyboardEvent(type, { key: 'Control', code: 'ControlLeft', ctrlKey: type === 'keydown', bubbles: true })))
  if (add) await key('keydown')
  await act(async () => {
    flowNode(id).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: add }))
  })
  if (add) await key('keyup')
}
const selectedIds = (): string[] => [...document.querySelectorAll('.react-flow__node.selected')].map((each) => each.getAttribute('data-id') ?? '').sort()
/** `kept` carries the tag `x` and `gone` does not: "Show only tag x" hides `gone`. */
const taggedNotes = () => [{ ...node('kept', 'note', 0, { text: '' }), tags: ['x'] }, node('gone', 'note', 300, { text: '' })] as LayoutNodeInput[]
async function showOnlyTag(projectId: string, tag: string | null): Promise<void> {
  const { setTagFilter } = await import('../../src/renderer/find/canvas-requests')
  await act(async () => {
    setTagFilter(tag === null ? null : { projectId, tag })
  })
}

/** Drags a selection rectangle over the empty plane, from one point of the pane to another. */
async function selectArea(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const pane = document.querySelector('.react-flow__pane') as HTMLElement & { setPointerCapture?: unknown }
  const pointer = (type: string, at: { x: number; y: number }) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: at.x, clientY: at.y })
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } })
    return event
  }
  pane.setPointerCapture = () => undefined
  ;(pane as unknown as { releasePointerCapture: () => void }).releasePointerCapture = () => undefined
  await act(async () => {
    pane.dispatchEvent(pointer('pointerdown', from))
  })
  await act(async () => {
    pane.dispatchEvent(pointer('pointermove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }))
    pane.dispatchEvent(pointer('pointermove', to))
  })
  await act(async () => {
    pane.dispatchEvent(pointer('pointerup', to))
  })
}

describe('"Show only tag" and the selection (worfy-polish ticket 451)', () => {
  it.each([
    ['off, a selection rectangle takes both Notes, and Delete both', null, ['gone', 'kept']],
    ['on, a selection rectangle takes only the Note it leaves drawn, and Delete only that one', 'x', ['kept']],
  ])('with the filter %s', async (_what, tag, taken) => {
    const id = `tag-area-${tag ?? 'none'}`
    const restore = onScreen()
    const canvas = await renderCanvas(id, taggedNotes(), 1)
    await activate(id)
    try {
      await showOnlyTag(id, tag)
      await selectArea({ x: PANE_ORIGIN - 50, y: PANE_ORIGIN - 50 }, { x: PANE_ORIGIN + 600, y: PANE_ORIGIN + 300 })
      expect(selectedIds()).toEqual(taken)
      await press({ key: 'Delete' })
      const deleted = () => canvas.calls.filter(([channel]) => channel === 'trash.put').map(([, input]) => (input as { nodeId: string }).nodeId).sort()
      await waitFor(() => expect(deleted()).toEqual(taken))
    } finally {
      await showOnlyTag(id, null)
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it('turning the filter on takes the selection off a Node it hides, also once it is shown again; Pin, focus mode and a drag then leave that Node alone', async () => {
    // Its own Project at each run: the renderer keeps the Layout the drag below leaves.
    const id = `tag-before-${crypto.randomUUID()}`
    const restore = onScreen()
    const canvas = await renderCanvas(id, taggedNotes())
    await activate(id)
    try {
      await clickNode('kept')
      await clickNode('gone', true)
      expect(selectedIds()).toEqual(['gone', 'kept'])
      await showOnlyTag(id, 'x')
      expect(selectedIds()).toEqual(['kept'])

      await drag('kept', { x: 0, y: 0 }, { x: 0, y: 200 })
      expect(canvas.sent).toEqual([{ op: 'move', id: 'kept', x: 0, y: 200 }])
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
      })
      expect(canvas.sent.slice(1).map((op) => [op.op, op.id])).toEqual([['pin', 'kept']])
      await press({ key: 'Enter', metaKey: true })
      expect(screen.getAllByTestId('focus-tile').map((tile) => tile.dataset.nodeId)).toEqual(['kept'])
      await press({ key: 'Escape' })

      await showOnlyTag(id, null)
      expect(selectedIds()).toEqual(['kept'])
      // Shown again, it is selected as before.
      await clickNode('gone')
      expect(selectedIds()).toEqual(['gone'])
    } finally {
      await showOnlyTag(id, null)
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it('the active Node a new filter hides is active no more, also when it is shown and selected again; one it leaves drawn stays active', async () => {
    const id = 'tag-active-0000'
    const canvas = await renderCanvas(id, taggedNotes())
    const active = () => ['gone', 'kept'].filter((each) => flowNode(each)?.classList.contains('w-node--active'))
    try {
      await clickNode('gone')
      await waitFor(() => expect(active()).toEqual(['gone']))
      await showOnlyTag(id, 'x')
      await showOnlyTag(id, null)
      await clickNode('gone', true)
      expect(selectedIds()).toEqual(['gone'])
      expect(active()).toEqual([])
      await clickNode('kept')
      await showOnlyTag(id, 'x')
      expect(active()).toEqual(['kept'])
    } finally {
      await showOnlyTag(id, null)
      canvas.cleanup()
    }
  })

  // worfy-polish ticket 530.
  it('Esc of another view, over the Canvas kept hidden under it, and Esc of an input method leave the active Node active; its own ends it', async () => {
    const canvas = await renderCanvas('esc-hidden-0000', [node('n', 'note', 0, { text: 'Buy milk' })])
    const active = () => flowNode('n')?.classList.contains('w-node--active')
    const view = document.querySelector<HTMLElement>('.react-flow')!.parentElement!
    const esc = (init = {}) => act(async () => void fireEvent.keyDown(document.body, { key: 'Escape', ...init }))
    try {
      await clickNode('n')
      await waitFor(() => expect(active()).toBe(true))
      view.setAttribute('hidden', '')
      await esc()
      view.removeAttribute('hidden')
      view.setAttribute('data-unshown', 'true')
      await esc()
      view.removeAttribute('data-unshown')
      await esc({ isComposing: true })
      expect(active()).toBe(true)
      await esc()
      expect(active()).toBe(false)
    } finally {
      canvas.cleanup()
    }
  })

  it('Esc of an input method leaves the tag being typed and the find bar (worfy-polish ticket 530)', async () => {
    const restore = onScreen()
    const canvas = await renderCanvas('esc-compose-0000', [node('n', 'note', 0, { text: 'Buy milk' })])
    await activate('esc-compose-0000')
    try {
      await clickNode('n')
      fireEvent.click(await screen.findByRole('button', { name: 'Add tag' }))
      const tag = screen.getByRole<HTMLInputElement>('textbox', { name: 'New tag' })
      fireEvent.change(tag, { target: { value: 'late' } })
      fireEvent.keyDown(tag, { key: 'Escape', isComposing: true })
      expect(tag.isConnected && tag.value === 'late').toBe(true)
      fireEvent.keyDown(window, { key: 'f', metaKey: true })
      const find = await screen.findByTestId('find-input')
      fireEvent.keyDown(find, { key: 'Escape', isComposing: true })
      expect(find.isConnected).toBe(true)
      fireEvent.keyDown(find, { key: 'Escape' })
      expect(find.isConnected).toBe(false)
    } finally {
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })

  it('a Pin main refuses is told in the toolbar, with the title of the Node in place of its id', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const canvas = await renderCanvas('pin-refused-0000', [node('n', 'note', 0, { text: 'Buy milk' })])
    try {
      canvas.refuse('pin')
      await clickNode('n')
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Pin' }))
      })
      expect((await screen.findByRole('alert')).textContent).toBe('main refuses pin of “Buy milk”')
      // The toolbar says it itself: no toast says it again (worfy-polish ticket 542).
      const { toasts } = await import('../../src/renderer/toast/toasts')
      expect(toasts.getState().toasts.filter(({ projectId }) => projectId === 'pin-refused-0000')).toEqual([])
    } finally {
      canvas.cleanup()
      quiet.mockRestore()
    }
  })

  it('a filter of another Project hides nothing here and leaves the selection', async () => {
    const id = 'tag-other-0000'
    const canvas = await renderCanvas(id, taggedNotes())
    try {
      await clickNode('gone')
      await showOnlyTag('another-0000', 'x')
      expect(selectedIds()).toEqual(['gone'])
    } finally {
      await showOnlyTag('another-0000', null)
      canvas.cleanup()
    }
  })

  // Centred on a Node, React Flow draws none in jsdom: what is selected is read from what Delete takes.
  it.each([
    ['off: selected', null, ['gone']],
    ['on: not selected', 'x', []],
  ])('a Session the sidebar centres, with the filter that hides its Node %s', async (_what, tag, taken) => {
    const { focusSessionNode } = await import('../../src/renderer/claude-home/focus')
    const id = `tag-session-${tag ?? 'none'}`
    const restore = onScreen()
    const canvas = await renderCanvas(id, taggedNotes())
    await activate(id)
    try {
      await showOnlyTag(id, tag)
      await act(async () => focusSessionNode(id, 'gone'))
      expect((await press({ key: 'Delete' })).defaultPrevented).toBe(taken.length > 0)
      expect(canvas.calls.filter(([channel]) => channel === 'trash.put').map(([, input]) => (input as { nodeId: string }).nodeId)).toEqual(taken)
    } finally {
      await showOnlyTag(id, null)
      await activate(null)
      canvas.cleanup()
      restore()
    }
  })
})

/** One Epic `demo` with one open Ticket, as `workflow.open` answers. */
const WORKFLOW = {
  root: '/repo/epic',
  epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'demo title' }],
  tickets: [{ epic: 'demo', num: 1, slug: 't1', title: '01 — First', statusRaw: 'open', state: 'open', blockedRaw: null as string | null, blockedNums: [] as number[], blockedParsed: true, files: [], filesListed: true, fromBranch: null }],
  error: null,
  branchErrors: [],
}
/** A Node's place on the plane, from its wrapper's transform. */
const placeOf = (id: string): { x: number; y: number } => {
  const [, x, y] = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)/.exec(flowNode(id)?.style.transform ?? '') ?? []
  return { x: Number(x), y: Number(y) }
}

const SESSION_NODE = { ...node('s', 'session', 900, { sessionId: 'aaaaaaaa-1111-4111-8111-111111111111', origin: 'external', source: 'terminal', cwd: '/repo/epic' }), w: 300, h: 120 }

describe('a Session Node dropped on a Ticket to bind it (worfy-polish ticket 451)', () => {
  it.each([
    ['bound', { bindings: [] }],
    ['refused', undefined],
  ])('the Binding %s: the Node is back at its place, nothing moved in the Layout and ⌘Z has no step', async (what, answer) => {
    const { historyOf } = await import('../../src/renderer/canvas/history')
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const id = `bind-${what}-0000`
    const canvas = await renderCanvas(id, [node('n', 'note', 1300, { text: '' }), SESSION_NODE], 1, {
      'workflow.open': WORKFLOW,
      'bindings.get': { bindings: [] },
      ...(answer === undefined ? {} : { 'bindings.set': answer }),
    })
    // Refused too, the touch brings no new Layout: the Canvas itself puts the Node back.
    if (answer === undefined) canvas.refuse('touch')
    await activate(id, '/repo/epic')
    try {
      await waitFor(() => expect(flowNode('ticket:demo/1')).not.toBeNull())
      const frame = placeOf('epic:demo')
      let target: string | null | undefined
      await drag('s', { x: 900, y: 0 }, { x: frame.x + 60, y: frame.y + 20 }, {}, () => {
        target = document.querySelector('[data-testid="binding-drop-target"]')?.getAttribute('data-target')
      })
      expect(target).toMatch(/^demo/)
      await waitFor(() => expect(canvas.calls.filter(([channel]) => channel === 'bindings.set')).toHaveLength(1))
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(placeOf('s')).toEqual({ x: 900, y: 0 })
      expect(canvas.sent.filter((op) => op.op !== 'touch' && op.id === 's')).toEqual([])
      expect(canvas.sent.filter((op) => op.op === 'touch')).toEqual([{ op: 'touch', id: 's' }])
      expect(historyOf(id).size).toBe(0)
      expect(document.querySelector('[data-testid="binding-drop-target"]')).toBeNull()
      // A Binding main refused is said, with what it was to (worfy-polish ticket 542).
      const { toasts } = await import('../../src/renderer/toast/toasts')
      const said = toasts.getState().toasts.filter((toast) => toast.projectId === id)
      expect(said.map(({ kind, text }) => [kind, text])).toEqual(answer === undefined ? [['error', `Could not bind to ${target ?? ''}: not in this test`]] : [])
    } finally {
      await activate(null)
      canvas.cleanup()
      quiet.mockRestore()
    }
  })

  it('dropped beside every Ticket it moves as any Node: one move, one step of ⌘Z, no Binding', async () => {
    const { historyOf } = await import('../../src/renderer/canvas/history')
    const id = `bind-beside-${crypto.randomUUID()}`
    const canvas = await renderCanvas(id, [node('n', 'note', 1300, { text: '' }), SESSION_NODE], 1, { 'workflow.open': WORKFLOW, 'bindings.get': { bindings: [] } })
    await activate(id, '/repo/epic')
    try {
      await waitFor(() => expect(flowNode('ticket:demo/1')).not.toBeNull())
      await drag('s', { x: 900, y: 0 }, { x: 900, y: 2000 })
      expect(canvas.sent.filter((op) => op.id === 's').map((op) => op.op)).toEqual(['move'])
      expect(historyOf(id).size).toBe(1)
      expect(canvas.calls.filter(([channel]) => channel === 'bindings.set')).toEqual([])
    } finally {
      await activate(null)
      canvas.cleanup()
    }
  })

  it('dropped where "Show only tag" hides a Ticket and its frame it moves as any Node: no outline, no Binding', async () => {
    const id = `bind-hidden-${crypto.randomUUID()}`
    const canvas = await renderCanvas(id, [node('n', 'note', 1300, { text: '' }), { ...SESSION_NODE, tags: ['x'] }] as LayoutNodeInput[], 1, { 'workflow.open': WORKFLOW, 'bindings.get': { bindings: [] }, 'bindings.set': { bindings: [] } })
    await activate(id, '/repo/epic')
    try {
      await waitFor(() => expect(flowNode('ticket:demo/1')).not.toBeNull())
      const frame = placeOf('epic:demo')
      await showOnlyTag(id, 'x')
      let outline: Element | null = null
      await drag('s', { x: 900, y: 0 }, { x: frame.x + 60, y: frame.y + 20 }, {}, () => {
        outline = document.querySelector('[data-testid="binding-drop-target"]')
      })
      expect(outline).toBeNull()
      expect(canvas.sent.filter((op) => op.id === 's').map((op) => op.op)).toEqual(['move'])
      expect(canvas.calls.filter(([channel]) => channel === 'bindings.set')).toEqual([])
    } finally {
      await showOnlyTag(id, null)
      await activate(null)
      canvas.cleanup()
    }
  })
})

describe('the Canvas of a Project the window comes back to (worfy-polish ticket 506)', () => {
  /** Shows the Canvas of a Project with one Ticket, does `before` there, leaves it, and shows it again; the second read of its Tickets is held. */
  async function comeBack(id: string, before: (canvas: Awaited<ReturnType<typeof renderCanvas>>) => Promise<void> = async () => undefined) {
    await activate(id, '/repo/epic')
    const canvas = await renderCanvas(id, [node('n', 'note', 1300, { text: '' }), SESSION_NODE], 1, {
      'workflow.open': WORKFLOW,
      'bindings.get': { bindings: [] },
      'bindings.set': { bindings: [] },
      'viewport.get': { x: 30, y: 40, zoom: 1 },
    })
    await waitFor(() => expect(flowNode('ticket:demo/1')).not.toBeNull())
    await before(canvas)
    const moved = canvas.calls.filter(([channel]) => channel === 'viewport.set').map(([, input]) => (input as { viewport: { x: number; y: number; zoom: number } }).viewport)
    canvas.view.unmount()
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const invoke = bridge.invoke
    let answer: (result: unknown) => void = () => undefined
    bridge.invoke = (channel, input) => (channel === 'workflow.open' ? new Promise((resolve) => (answer = resolve)) : invoke(channel, input))
    canvas.calls.length = 0
    const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
    let again = render(<Canvas projectId={id} />)
    const first = { epic: flowNode('epic:demo') !== null, ticket: flowNode('ticket:demo/1') !== null, camera: document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform }
    return {
      canvas,
      first,
      moved,
      /** The held read answers: with `fresh`, or with a failure for null. */
      confirm: (fresh: typeof WORKFLOW | null = WORKFLOW) => act(async () => answer(fresh === null ? { ok: false, error: 'the read failed' } : { ok: true, value: fresh })),
      /** Leaves the Canvas and shows it once more; the read of its Tickets answers with `fresh`. */
      async returnAgain(fresh: typeof WORKFLOW) {
        again.unmount()
        bridge.invoke = (channel, input) => (channel === 'workflow.open' ? Promise.resolve({ ok: true, value: fresh }) : invoke(channel, input))
        again = render(<Canvas projectId={id} />)
        // The frames are built from the fresh Tickets; they may stand too far from the camera to be drawn.
        const { arrangementOf } = await import('../../src/renderer/canvas/arrangement-record')
        await waitFor(() => expect(arrangementOf(id)?.model.tickets).toEqual(fresh.tickets), { timeout: ms(7_000) })
      },
      async leave() {
        again.unmount()
        await activate(null)
        canvas.cleanup()
      },
    }
  }

  it('has its Epics and its camera in the first frame, and asks main for no camera', async () => {
    const { canvas, first, leave } = await comeBack(`back-${crypto.randomUUID()}`)
    try {
      expect(first).toEqual({ epic: true, ticket: true, camera: 'translate(30px,40px) scale(1)' })
      expect(canvas.calls.filter(([channel]) => channel === 'viewport.get')).toEqual([])
    } finally {
      await leave()
    }
  })

  it('opens where the person moved the camera to, not where it opened the first time', async () => {
    const { first, moved, leave } = await comeBack(`back-${crypto.randomUUID()}`, async ({ calls }) => {
      await act(async () => void fireEvent.wheel(document.querySelector('.react-flow__pane')!, { deltaY: 60, clientX: 10, clientY: 10 }))
      // React Flow ends a move by the wheel 150 ms after its last turn; the Canvas sends the camera then.
      await waitFor(() => expect(calls.map(([channel]) => channel)).toContain('viewport.set'), { timeout: ms(4_000) })
    })
    try {
      const last = moved.at(-1)!
      expect({ x: last.x, y: last.y }).not.toEqual({ x: 30, y: 40 })
      expect(first.camera).toBe(`translate(${last.x}px,${last.y}px) scale(${last.zoom})`)
    } finally {
      await leave()
    }
  })

  it('binds no Session dropped on a Ticket before the Tickets are read again: the Node moves as any other', async () => {
    const { canvas, confirm, leave } = await comeBack(`back-${crypto.randomUUID()}`)
    try {
      const frame = placeOf('epic:demo')
      let outline: Element | null = null
      await drag('s', { x: 900, y: 0 }, { x: frame.x + 60, y: frame.y + 20 }, {}, () => {
        outline = document.querySelector('[data-testid="binding-drop-target"]')
      })
      expect(outline).toBeNull()
      expect(canvas.calls.filter(([channel]) => channel === 'bindings.set')).toEqual([])
      expect(canvas.sent.filter((op) => op.id === 's').map((op) => op.op)).toEqual(['move'])
      await confirm()
    } finally {
      await leave()
    }
  })

  describe('and is asked to show a Ticket or an Epic before the Tickets are read again', { timeout: ms(20_000) }, () => {
    const [FIRST] = WORKFLOW.tickets
    /** Tickets 02 to 06 came meanwhile, in a row that ends with Ticket 01: the frame is larger, and 01 stands elsewhere in it. */
    const FRESH: typeof WORKFLOW = {
      ...WORKFLOW,
      tickets: [1, 2, 3, 4, 5, 6].map((num) => ({ ...FIRST!, num, slug: `t${num}`, title: `0${num} — Fresh`, ...(num === 6 ? {} : { blockedRaw: `0${num + 1}`, blockedNums: [num + 1] }) })),
    }
    // Nothing here waits for a time: a runner may be many times slower than this machine. What must happen is waited
    // for by what is seen; what must not is looked at once the request is over (`ended`) and the camera is still (`still`).
    const LONG = { timeout: ms(7_000) }
    /** The frames requests to centre asked for (`attempt`, CanvasFind.tsx and sources/epics.ts) that have not run yet. */
    const waiting = new Set<number>()
    beforeEach(() => {
      waiting.clear()
      const [ask, cancel] = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame]
      vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
        if (callback.name !== 'attempt') return ask(callback)
        const frame = ask((time) => {
          waiting.delete(frame)
          callback(time)
        })
        waiting.add(frame)
        return frame
      })
      vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((frame) => {
        waiting.delete(frame)
        cancel(frame)
      })
    })
    afterEach(() => void vi.restoreAllMocks())
    /** Where the camera is, its zoom too. */
    const camera = () => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
    /** The request looks for its Node no more. */
    const ended = () => waitFor(() => expect(waiting.size).toBe(0), LONG)
    /**
     * The camera has not moved for 30 frames, on any machine at least 480 ms: jsdom shows an animation of the camera only
     * at its end, 250 ms after its start, so fewer frames would miss one that has begun. An act of its own for each
     * frame: React draws at the end of an act, so one act around them all would draw none of them.
     */
    const still = async (count = 30) => {
      let last = camera()
      for (let same = 0; same < count; ) {
        await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
        same = camera() === last ? same + 1 : 0
        last = camera()
      }
    }
    /** The point of the plane in the middle of the Canvas of 1200 × 800. */
    const middle = () => {
      const [x, y, zoom] = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform)!.slice(1).map(Number)
      return { x: Math.round((600 - x!) / zoom!), y: Math.round((400 - y!) / zoom!) }
    }
    const middleOf = (nodeId: string) => {
      const { x, y } = placeOf(nodeId)
      const { width, height } = flowNode(nodeId).style
      return { x: Math.round(x + parseFloat(width) / 2), y: Math.round(y + parseFloat(height) / 2) }
    }
    const centred = (nodeId: string) => waitFor(() => expect(middle()).toEqual(middleOf(nodeId)), LONG)
    const askTicket = async (id: string, num: number) => {
      const { focusCanvasNode } = await import('../../src/renderer/find/canvas-requests')
      await act(async () => focusCanvasNode(id, `ticket:demo/${num}`, 'epic:demo'))
    }
    const askEpic = async (id: string) => {
      const { focusEpic } = await import('../../src/renderer/canvas/sources/epics')
      await act(async () => focusEpic(id, 'demo'))
    }

    it('a Ticket that came meanwhile is waited for, and its frame is not shown instead', async () => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id)
      try {
        const start = middle()
        await askTicket(id, 2)
        expect(waiting.size).toBe(1)
        // All its 60 frames, past the 20 after which its frame would take its place.
        await ended()
        await still()
        expect(middle()).toEqual(start)
        await confirm(FRESH)
        await centred('ticket:demo/2')
      } finally {
        await leave()
      }
    })

    it('a Node of the Layout is centred once: it does not pull the camera when it moves before the fresh read', async () => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id)
      try {
        const { focusCanvasNode } = await import('../../src/renderer/find/canvas-requests')
        await act(async () => focusCanvasNode(id, 'n'))
        await centred('n')
        await still()
        const shown = middle()
        const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
        await act(async () => acceptLayoutState(layoutState(1000, [node('n', 'note', 1500, { text: '' })], id)))
        expect(middleOf('n')).not.toEqual(shown)
        await confirm()
        await ended()
        await still()
        expect(middle()).toEqual(shown)
      } finally {
        await leave()
      }
    })

    it('its frame is shown when the fresh read has no such Ticket either', async () => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id)
      try {
        await askTicket(id, 2)
        await confirm()
        await centred('epic:demo')
      } finally {
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<void>, string]>([
      ['a Ticket', (id) => askTicket(id, 1), 'ticket:demo/1'],
      ['an Epic', askEpic, 'epic:demo'],
    ])('%s is centred at once, and once more where the fresh read puts it', async (_what, ask, nodeId) => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id)
      try {
        await ask(id)
        await centred(nodeId)
        const old = middleOf(nodeId)
        await confirm(FRESH)
        await waitFor(() => expect(middleOf(nodeId)).not.toEqual(old), LONG)
        await centred(nodeId)
      } finally {
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<void>, string]>([
      ['a Ticket', (id) => askTicket(id, 1), 'ticket:demo/1'],
      ['an Epic', askEpic, 'epic:demo'],
    ])('%s is centred where ELK puts it, however late it answers for the fresh read; what moves after that is left alone', async (_what, ask, nodeId) => {
      const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
      const { setElkEngine, useElkAnswers } = await import('../../src/renderer/canvas/elk/client')
      const real = new ELK()
      const held: (() => void)[] = []
      let holding = false
      setElkEngine({ layout: async (graph) => {
        if (holding) await new Promise<void>((resolve) => held.push(resolve))
        return real.layout(graph)
      } })
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id, () => waitFor(() => expect(useElkAnswers.getState()[id]?.['demo']).toBeDefined(), LONG))
      try {
        holding = true
        await ask(id)
        await centred(nodeId)
        await confirm(FRESH)
        await waitFor(() => expect(held).not.toEqual([]), LONG)
        await still(5)
        const before = middleOf(nodeId)
        const answers = useElkAnswers.getState()
        holding = false
        await act(async () => held.forEach((go) => go()))
        await waitFor(() => expect(middleOf(nodeId)).not.toEqual(before), LONG)
        await centred(nodeId)

        await ended()
        await still()
        const shown = middle()
        // Another layout later, here the one before: the camera stays, and the frame is too far from it to be drawn.
        await act(async () => useElkAnswers.setState(answers, true))
        await waitFor(() => expect(flowNode(nodeId)).toBeNull(), LONG)
        await still()
        expect(middle()).toEqual(shown)
      } finally {
        setElkEngine(null)
        await leave()
      }
    })

    const askNode = async (id: string) => {
      const { focusCanvasNode } = await import('../../src/renderer/find/canvas-requests')
      await act(async () => focusCanvasNode(id, 'n'))
    }
    const askSession = async (id: string) => {
      const { focusSessionNode } = await import('../../src/renderer/claude-home/focus')
      await act(async () => focusSessionNode(id, 's'))
    }
    /** The frames are built from the fresh Tickets. */
    const freshDrawn = async (id: string) => {
      const { arrangementOf } = await import('../../src/renderer/canvas/arrangement-record')
      await waitFor(() => expect(arrangementOf(id)?.model.tickets).toEqual(FRESH.tickets), LONG)
    }

    it.each<[string, (id: string) => Promise<void>, string, (id: string) => Promise<void>, string]>([
      ['a Ticket after an Epic', askEpic, 'epic:demo', (id) => askTicket(id, 1), 'ticket:demo/1'],
      ['an Epic after a Ticket', (id) => askTicket(id, 1), 'ticket:demo/1', askEpic, 'epic:demo'],
      ['a Node of the Layout after an Epic', askEpic, 'epic:demo', askNode, 'n'],
      ['a Session after an Epic', askEpic, 'epic:demo', askSession, 's'],
      ['a Session after a Ticket', (id) => askTicket(id, 1), 'ticket:demo/1', askSession, 's'],
    ])('of two requests the later one has the camera, whoever made them: %s', async (_what, first, firstNode, second, secondNode) => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id)
      try {
        await first(id)
        await centred(firstNode)
        await second(id)
        await centred(secondNode)
        await confirm(FRESH)
        await freshDrawn(id)
        await ended()
        await still()
        expect(middle()).toEqual(middleOf(secondNode))
      } finally {
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<() => void>]>([
      ['a Node', async (id) => ((requests) => () => requests.focusCanvasNode(id, 'late'))(await import('../../src/renderer/find/canvas-requests'))],
      ['a Session', async (id) => ((focus) => () => focus.focusSessionNode(id, 'late'))(await import('../../src/renderer/claude-home/focus'))],
    ])('%s that is not on the Canvas yet is waited for no more once something else is asked for', async (_what, asking) => {
      const id = `back-${crypto.randomUUID()}`
      const { leave } = await comeBack(id)
      try {
        const ask = await asking(id)
        await act(async () => ask())
        expect(waiting.size).toBe(1)
        await askEpic(id)
        await ended()
        const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
        await act(async () => acceptLayoutState(layoutState(1000, [node('n', 'note', 1300, { text: '' }), SESSION_NODE, node('late', 'note', 2600, { text: '' })], id)))
        await centred('epic:demo')
        await still()
        expect(middle()).toEqual(middleOf('epic:demo'))
      } finally {
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<() => void>]>([
      ['a Node', async (id) => ((requests) => () => requests.focusCanvasNode(id, 'late'))(await import('../../src/renderer/find/canvas-requests'))],
      ['a Session', async (id) => ((focus) => () => focus.focusSessionNode(id, 'late'))(await import('../../src/renderer/claude-home/focus'))],
    ])('%s that did not come in time is given up: the Canvas does not move when the Project is shown again', async (_what, asking) => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, returnAgain, leave } = await comeBack(id)
      try {
        const ask = await asking(id)
        await act(async () => ask())
        await confirm()
        await ended()
        const shown = middle()
        const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
        await act(async () => acceptLayoutState(layoutState(1000, [node('n', 'note', 1300, { text: '' }), SESSION_NODE, node('late', 'note', 2600, { text: '' })], id)))
        await returnAgain(FRESH)
        await ended()
        await still()
        expect(middle()).toEqual(shown)
      } finally {
        await leave()
      }
    })

    it.each([
      ['hidden by another view', false],
      ['never measured, as the Project was opened in another view', true],
    ])('an Epic asked for on a Canvas that stays hidden is given up: the Canvas does not move once it is shown and changes (%s)', async (_what, unmeasured) => {
      const id = `back-${crypto.randomUUID()}`
      const visible = { now: true }
      const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'checkVisibility')
      Object.defineProperty(HTMLElement.prototype, 'checkVisibility', { configurable: true, value: () => visible.now })
      // Undone by renderCanvas's cleanup, as its own width is.
      const paneWidth = (width: number) =>
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
          configurable: true,
          get(this: HTMLElement) {
            return this.classList.contains('react-flow__node') ? parseFloat(this.style.width) || 0 : width
          },
        })
      const { confirm, leave } = await comeBack(id, async () => {
        if (unmeasured) visible.now = false
      })
      try {
        paneWidth(0)
        await askEpic(id)
        expect(waiting.size, 'it waits for the Canvas to come on screen').toBe(1)
        await ended()
        paneWidth(1200)
        visible.now = true
        await act(async () => void window.dispatchEvent(new Event('resize')))
        await still()
        const shown = camera()
        await confirm(FRESH)
        await freshDrawn(id)
        await still()
        expect(camera()).toBe(shown)
        // Asked for again, now that the Canvas is on screen.
        await askEpic(id)
        await centred('epic:demo')
      } finally {
        await leave()
        if (before === undefined) delete (HTMLElement.prototype as { checkVisibility?: unknown }).checkVisibility
        else Object.defineProperty(HTMLElement.prototype, 'checkVisibility', before)
      }
    })

    it('a Node that is not on the Canvas yet is waited for, also when the fresh read comes meanwhile', async () => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, leave } = await comeBack(id)
      try {
        const { focusCanvasNode } = await import('../../src/renderer/find/canvas-requests')
        await act(async () => focusCanvasNode(id, 'late'))
        expect(waiting.size).toBe(1)
        await confirm(FRESH)
        await freshDrawn(id)
        expect(waiting.size).toBe(1)
        const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
        await act(async () => acceptLayoutState(layoutState(1000, [node('n', 'note', 1300, { text: '' }), SESSION_NODE, node('late', 'note', 2600, { text: '' })], id)))
        await centred('late')
      } finally {
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<void>, (pane: Element) => unknown]>([
      ['the wheel, a Ticket asked for', (id) => askTicket(id, 1), (pane) => fireEvent.wheel(pane, { deltaY: 60, clientX: 10, clientY: 10 })],
      ['the wheel, an Epic asked for', askEpic, (pane) => fireEvent.wheel(pane, { deltaY: 60, clientX: 10, clientY: 10 })],
      ['a press, a Ticket asked for', (id) => askTicket(id, 1), (pane) => fireEvent.pointerDown(pane)],
      ['a press, an Epic asked for', askEpic, (pane) => fireEvent.pointerDown(pane)],
      ['⌘=, a Ticket asked for', (id) => askTicket(id, 1), () => fireEvent.keyDown(window, { key: '=', metaKey: true })],
      ['⌘=, an Epic asked for', askEpic, () => fireEvent.keyDown(window, { key: '=', metaKey: true })],
      ['⌘−, a Ticket asked for', (id) => askTicket(id, 1), () => fireEvent.keyDown(window, { key: '-', metaKey: true })],
      ['⌘−, an Epic asked for', askEpic, () => fireEvent.keyDown(window, { key: '-', metaKey: true })],
      // React Flow brings the Node that gets the focus by Tab on screen.
      ['Tab, an Epic asked for', askEpic, (pane) => fireEvent.keyDown(pane, { key: 'Tab' })],
      ['Enter in the find bar, an Epic asked for', askEpic, () => {
        fireEvent.keyDown(window, { key: 'f', metaKey: true })
        fireEvent.change(screen.getByTestId('find-input'), { target: { value: 'First' } })
        fireEvent.keyDown(screen.getByTestId('find-input'), { key: 'Enter' })
        fireEvent.keyDown(screen.getByTestId('find-input'), { key: 'Escape' })
      }],
    ])('the camera is the person’s once they take it (%s): the fresh read does not pull it back', async (what, ask, take) => {
      const id = `back-${crypto.randomUUID()}`
      const restore = onScreen()
      const { confirm, leave } = await comeBack(id)
      try {
        const nodeId = what.includes('Ticket') ? 'ticket:demo/1' : 'epic:demo'
        await ask(id)
        await centred(nodeId)
        await still()
        const old = middleOf(nodeId)
        take(document.querySelector('.react-flow__pane')!)
        await still()
        const mine = camera()
        await confirm(FRESH)
        // The fresh places are on the Canvas: too far from the camera to be drawn, when it stays where the person put it.
        await waitFor(() => expect(flowNode(nodeId) === null || middleOf(nodeId)).not.toEqual(old), LONG)
        await ended()
        await still()
        expect(camera()).toEqual(mine)
      } finally {
        restore()
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<void>]>([
      ['a Ticket', (id) => askTicket(id, 1)],
      ['an Epic', askEpic],
    ])('a fresh read that moves nothing ends the request for %s: a later change of the Tickets does not move the Canvas', async (_what, ask) => {
      const id = `back-${crypto.randomUUID()}`
      const { confirm, returnAgain, leave } = await comeBack(id)
      try {
        await ask(id)
        await confirm()
        await ended()
        await still()
        const shown = middle()
        await returnAgain(FRESH)
        await ended()
        await still()
        expect(middle()).toEqual(shown)
      } finally {
        await leave()
      }
    })

    it.each<[string, (id: string) => Promise<void>]>([
      ['a Ticket', (id) => askTicket(id, 2)],
      ['an Epic', askEpic],
    ])('a failed read ends the request for %s: the Canvas does not move when the Project is shown again', async (_what, ask) => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const id = `back-${crypto.randomUUID()}`
      const { confirm, returnAgain, leave } = await comeBack(id)
      try {
        await ask(id)
        await confirm(null)
        await ended()
        await still()
        const shown = middle()
        await returnAgain(FRESH)
        await ended()
        await still()
        expect(middle()).toEqual(shown)
      } finally {
        await leave()
      }
    })
  })
})

describe('an Epic the sidebar asks for (worfy-polish ticket 451)', () => {
  /** Long enough for the camera's animation of 250 ms to end. */
  const settled = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350))
    })
  const camera = (): string => (document.querySelector('.react-flow__viewport') as HTMLElement).style.transform

  it('is centred once the Canvas has a size, and once only', async () => {
    const { focusEpic } = await import('../../src/renderer/canvas/sources/epics')
    const visible = { now: false }
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'checkVisibility')
    Object.defineProperty(HTMLElement.prototype, 'checkVisibility', { configurable: true, value: () => visible.now })
    const id = 'centre-epic-0000'
    const canvas = await renderCanvas(id, [node('n', 'note', 4000, { text: '' })], 1, { 'workflow.open': WORKFLOW })
    await activate(id, '/repo/epic')
    try {
      await settled()
      const start = camera()
      await act(async () => focusEpic(id, 'demo'))
      await settled()
      expect(camera()).toBe(start)
      // The Canvas view comes on screen: React Flow measures its pane.
      visible.now = true
      await act(async () => {
        window.dispatchEvent(new Event('resize'))
      })
      await settled()
      const centred = camera()
      expect(centred).not.toBe(start)
      // As a request made on the measured Canvas centres it.
      await act(async () => focusEpic(id, 'demo'))
      await settled()
      expect(camera()).toBe(centred)
      // The Canvas drawn anew at the camera main answers keeps that one: the request is not carried out again. The window
      // itself would open it where it was left (Canvas.tsx, cameras), so the Project leaves the list in between.
      canvas.view.unmount()
      await activate(null)
      await activate(id, '/repo/epic')
      const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
      const again = render(<Canvas projectId={id} />)
      await screen.findAllByTestId('note-node').catch(() => undefined)
      await settled()
      expect(camera()).toBe(start)
      again.unmount()
    } finally {
      await activate(null)
      canvas.cleanup()
      if (before === undefined) delete (HTMLElement.prototype as { checkVisibility?: unknown }).checkVisibility
      else Object.defineProperty(HTMLElement.prototype, 'checkVisibility', before)
    }
  })

  it('is centred once it is on the Canvas, when it was asked for before the workflow was read', async () => {
    const { focusEpic } = await import('../../src/renderer/canvas/sources/epics')
    const id = 'centre-epic-late-0000'
    const canvas = await renderCanvas(id, [node('n', 'note', 4000, { text: '' })], 1, { 'workflow.open': WORKFLOW })
    try {
      const start = camera()
      await act(async () => focusEpic(id, 'demo'))
      // More frames than a hidden Canvas gets: the Epics may be read later than that.
      for (let frame = 0; frame < 70; frame += 1) await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
      expect(flowNode('epic:demo')).toBeNull()
      expect(camera()).toBe(start)
      await activate(id, '/repo/epic')
      await waitFor(() => expect(camera()).not.toBe(start))
    } finally {
      await activate(null)
      canvas.cleanup()
    }
  })

  // React Flow measures no hidden Canvas, and its observer hears of the new size only after the request.
  it.each<[string, (id: string) => Promise<() => void>]>([
    ['an Epic of the sidebar', async (id) => ((ui) => () => ui.focusEpic(id, 'demo'))(await import('../../src/renderer/canvas/sources/epics'))],
    // worfy-polish ticket 461.
    ['a Session of the sidebar', async (id) => ((focus) => () => focus.focusSessionNode(id, 'n'))(await import('../../src/renderer/claude-home/focus'))],
    ['"Go to" of the palette', async (id) => ((requests) => () => requests.focusCanvasNode(id, 'n'))(await import('../../src/renderer/find/canvas-requests'))],
  ])('%s is centred by the size the Canvas has when it is shown, not by the one it had before the window was resized', async (_what, asking) => {
    const id = `centre-resized-${crypto.randomUUID()}`
    const canvas = await renderCanvas(id, [node('n', 'note', 4000, { text: '' })], 1, { 'workflow.open': WORKFLOW })
    const ask = await asking(id)
    const cameraAt = () => /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(camera())!.slice(1).map(Number)
    const paneWidth = (width: number) =>
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
        configurable: true,
        get(this: HTMLElement) {
          return this.classList.contains('react-flow__node') ? parseFloat(this.style.width) || 0 : width
        },
      })
    await activate(id, '/repo/epic')
    try {
      await settled()
      await act(async () => ask())
      await settled()
      const [x, y, zoom] = cameraAt()
      // Hidden, as while the chat is on screen: the request waits for the size.
      paneWidth(0)
      await act(async () => ask())
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
      })
      expect(cameraAt()).toEqual([x, y, zoom])
      paneWidth(1600)
      await settled()
      expect(cameraAt()).toEqual([x! + 200, y, zoom])
    } finally {
      await activate(null)
      canvas.cleanup()
    }
  })

  // worfy-polish ticket 510: a Project opened for the request may draw its Canvas a moment after it.
  it.each<[string, (id: string) => Promise<() => void>]>([
    ['a Session of the sidebar', async (id) => ((focus) => () => focus.focusSessionNode(id, 'n'))(await import('../../src/renderer/claude-home/focus'))],
    ['"Go to" of the palette', async (id) => ((requests) => () => requests.focusCanvasNode(id, 'n'))(await import('../../src/renderer/find/canvas-requests'))],
  ])('%s asked for before the Canvas is drawn is centred once it is, and not again when the Canvas is drawn anew', async (_what, asking) => {
    const id = `centre-first-${crypto.randomUUID()}`
    await activate(id, '/repo/epic')
    const ask = await asking(id)
    act(() => ask())
    const canvas = await renderCanvas(id, [node('n', 'note', 4000, { text: '' })], 1, { 'viewport.get': { x: 30, y: 40, zoom: 1 } })
    try {
      await waitFor(() => expect(camera()).toMatch(/^translate\(-/), { timeout: ms(7_000) })
      // The move has ended: the Canvas has sent its camera, and the end does not come to the Canvas drawn anew.
      await waitFor(() => expect(canvas.calls.map(([channel]) => channel)).toContain('viewport.set'), { timeout: ms(7_000) })
      canvas.view.unmount()
      // The Project leaves the list in between: the Canvas opens at the camera main answers, not where it was left.
      await activate(null)
      await activate(id, '/repo/epic')
      const { Canvas } = (await import('../../src/renderer/canvas/Canvas')) as { Canvas: ComponentType<{ projectId: string | undefined }> }
      const again = render(<Canvas projectId={id} />)
      await waitFor(() => expect(document.querySelector('.react-flow__viewport')).not.toBeNull(), { timeout: ms(7_000) })
      await settled()
      expect(camera()).toBe('translate(30px,40px) scale(1)')
      again.unmount()
    } finally {
      await activate(null)
      canvas.cleanup()
    }
  })

  it.each([
    ['of this Project', true],
    ['of another Project', false],
  ])('with "Show only tag" %s on, a toast says whether the frame is hidden', async (_what, own) => {
    const { focusEpic } = await import('../../src/renderer/canvas/sources/epics')
    const { resetToasts, toasts } = await import('../../src/renderer/toast/toasts')
    const id = `centre-epic-filter-${crypto.randomUUID()}`
    const canvas = await renderCanvas(id, [node('n', 'note', 4000, { text: '' })], 1, { 'workflow.open': WORKFLOW })
    await activate(id, '/repo/epic')
    try {
      await settled()
      const start = camera()
      await showOnlyTag(own ? id : 'another-0000', 'x')
      await act(async () => focusEpic(id, 'demo'))
      await settled()
      expect(camera()).not.toBe(start)
      const told = toasts.getState().toasts.filter((toast) => toast.testId === 'epic-hidden')
      expect(told.map((toast) => toast.text)).toEqual(own ? ['Epic demo is hidden: the Canvas shows only the tag x. “Show all” at the bottom of the Canvas brings it back.'] : [])
    } finally {
      act(() => resetToasts())
      await showOnlyTag(id, null)
      await activate(null)
      canvas.cleanup()
    }
  })
})
