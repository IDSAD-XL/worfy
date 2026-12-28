// The marks of a Live Browser's frame (src/renderer/canvas/nodes/BrowserNode.tsx, worfy-browser
// ticket 05): «Over the Live limit» while main says the Browser is Live beyond the limit, gone once
// main says it is within it again; «Unsaved changes» likewise. Drawn in React Flow in jsdom with the
// real frame and the real store of lives (src/renderer/browser/lives.ts); main (ipc) is faked.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider, type Node } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useFollowBrowserLives } from '../../src/renderer/browser/lives'
import BrowserNode from '../../src/renderer/canvas/nodes/BrowserNode'
import { LayoutOpsContext } from '../../src/renderer/canvas/useLayout'
import type { BrowserProfile } from '../../src/shared/browser/profiles'
import type { BrowserLife } from '../../src/shared/ipc/browser'
import type { LayoutNode, LayoutOpInput } from '../../src/shared/layout/types'

const PROJECT = 'one-0b0b0b0b'
const PROFILE = 'admin-0b0b0b'

// main: the Project's one profile and the lives it tells; `changed` sends a `browser.lives.changed`.
const main = vi.hoisted(() => ({ lives: [] as BrowserLife[], did: [] as string[], refused: undefined as string | undefined, changed: null as ((change: { projectId: string; lives: BrowserLife[] }) => void) | null }))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/ipc')>()),
  invoke: (channel: string, input: unknown) => {
    if (channel === 'browser.wake') {
      main.did.push(`wake ${JSON.stringify(input)}`)
      return Promise.resolve({ ok: true, value: { overLimit: false } })
    }
    if (channel === 'browser.profiles.list') return Promise.resolve({ ok: true, value: { profiles: [{ id: PROFILE, name: 'admin', origins: [], autopilot: false } satisfies BrowserProfile] } })
    if (channel === 'browser.control.list') return Promise.resolve({ ok: true, value: { controls: [] } })
    if (channel === 'browser.lives.list') return Promise.resolve({ ok: true, value: { lives: main.lives } })
    return Promise.resolve({ ok: false, error: `${channel} is not faked` })
  },
  subscribe: (channel: string, listener: (change: { projectId: string; lives: BrowserLife[] }) => void) => {
    if (channel === 'browser.lives.changed') main.changed = listener
    return () => undefined
  },
}))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ activeId: PROJECT, projects: [{ id: PROJECT, name: 'one', path: '/repo/one', branch: 'main' }] }),
  useReadOnly: () => null,
}))

/** The Browser layer's part here: it follows the lives of the Project. */
function Lives() {
  useFollowBrowserLives(PROJECT)
  return null
}

const ADDRESS = 'https://kept.example/'

/** The Canvas's operations: each is answered a moment later, as main does. */
const apply = async (op: LayoutOpInput): Promise<string | undefined> => {
  await new Promise((resolve) => setTimeout(resolve, 5))
  main.did.push(`${op.op} ${JSON.stringify('data' in op ? op.data : null)}`)
  return main.refused
}

function drawBrowser(): void {
  const node: LayoutNode = { id: 'browser-1', kind: 'browser', x: 0, y: 0, w: 640, h: 440, hidden: false, locked: false, pinned: false, tags: [], data: { profile: PROFILE, url: ADDRESS } }
  const nodes: Node[] = [{ id: node.id, type: 'browser', position: { x: 0, y: 0 }, data: { node } }]
  render(
    <div style={{ width: 800, height: 600 }}>
      <LayoutOpsContext.Provider value={{ apply }}>
        <ReactFlowProvider>
          <Lives />
          <ReactFlow nodes={nodes} edges={[]} nodeTypes={{ browser: BrowserNode }} />
        </ReactFlowProvider>
      </LayoutOpsContext.Provider>
    </div>,
  )
}

const life = (over: Partial<BrowserLife>): BrowserLife => ({ nodeId: 'browser-1', live: true, unsaved: false, overLimit: false, picture: null, here: true, ...over })

describe('the marks on the frame of a Live Browser', () => {
  let hadObserver = false
  beforeEach(() => {
    const globals = globalThis as { ResizeObserver?: unknown }
    hadObserver = 'ResizeObserver' in globals
    globals.ResizeObserver ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  })
  afterEach(() => {
    if (!hadObserver) delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
    main.lives = []
    main.changed = null
    main.did = []
    main.refused = undefined
  })

  const WAKE = `wake ${JSON.stringify({ projectId: PROJECT, nodeId: 'browser-1' })}`
  it.each([
    ['a new address wakes it once the Node keeps that address, so its page opens there', false, 'new.example', undefined, ['patchData {"url":"https://new.example/"}', WAKE]],
    ['the address it has wakes it', false, ADDRESS, undefined, [WAKE]],
    ['an address main refused does not wake it: the page would open the old one', false, 'new.example', 'refused', ['patchData {"url":"https://new.example/"}']],
    ['an address that is none does not wake it', false, 'two words', undefined, []],
    ['on a Live one wakes nothing', true, 'new.example', undefined, ['patchData {"url":"https://new.example/"}']],
  ])('Enter in the address bar of an Asleep Browser: %s (worfy-polish ticket 451)', async (_what, live, typed, refused, did) => {
    main.lives = [life({ live })]
    main.refused = refused
    drawBrowser()
    await waitFor(() => expect(screen.getByTestId('browser-frame').getAttribute('data-life')).toBe(live ? 'live' : 'asleep'))
    const bar = screen.getByTestId('browser-address')
    await waitFor(() => expect(bar.hasAttribute('readonly')).toBe(false))
    fireEvent.focus(bar)
    fireEvent.change(bar, { target: { value: typed } })
    fireEvent.keyDown(bar, { key: 'Enter' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    expect(main.did).toEqual(did)
  })

  it('«Over the Live limit» while main says so, and gone once the Live Browsers are within the limit again', async () => {
    main.lives = [life({ overLimit: true })]
    drawBrowser()
    expect((await screen.findByTestId('browser-over-limit')).textContent).toBe('Over the Live limit')
    expect(screen.getByTestId('browser-frame').getAttribute('data-life')).toBe('live')
    act(() => main.changed?.({ projectId: PROJECT, lives: [life({ overLimit: false })] }))
    await waitFor(() => expect(screen.queryByTestId('browser-over-limit')).toBeNull())
    expect(screen.queryByTestId('browser-unsaved')).toBeNull()
  })

  it('Enter in the address sends it, but not the one that ends an input method’s composition (worfy-polish ticket 432)', async () => {
    drawBrowser()
    const address = await screen.findByLabelText<HTMLInputElement>('Address')
    await waitFor(() => expect(address.readOnly).toBe(false))
    act(() => address.focus())
    fireEvent.change(address, { target: { value: 'http://' } })
    fireEvent.keyDown(address, { key: 'Enter', isComposing: true })
    expect(address.getAttribute('aria-invalid')).not.toBe('true')
    // Nor does the Escape of the composition leave the bar and drop the address (worfy-polish ticket 530).
    fireEvent.keyDown(address, { key: 'Escape', isComposing: true })
    expect(address.value).toBe('http://')
    // Tried now, and refused: it is no whole address.
    fireEvent.keyDown(address, { key: 'Enter' })
    expect(address.getAttribute('aria-invalid')).toBe('true')
  })

  it('«Unsaved changes» while its page has a beforeunload handler; no mark on an Asleep frame', async () => {
    main.lives = [life({ unsaved: true })]
    drawBrowser()
    expect((await screen.findByTestId('browser-unsaved')).textContent).toBe('Unsaved changes')
    act(() => main.changed?.({ projectId: PROJECT, lives: [life({ live: false, unsaved: true, overLimit: true })] }))
    await waitFor(() => expect(screen.getByTestId('browser-frame').getAttribute('data-life')).toBe('asleep'))
    expect(screen.queryByTestId('browser-unsaved')).toBeNull()
    expect(screen.queryByTestId('browser-over-limit')).toBeNull()
  })

  // Mutation epic mutation-2026-12-13-r13, ticket 10: a Live page that this window runs lies over
  // the body as its own <webview>, so the body draws no frames of it; only a page that another
  // window or Machine runs is shown in the body as frames.
  it('no frames of the page in the body while this window runs the page; frames once another window does', async () => {
    const frames = 'The page of this Browser, shown from the window that runs it'
    main.lives = [life({ here: true })]
    drawBrowser()
    await waitFor(() => expect(screen.getByTestId('browser-frame').getAttribute('data-life')).toBe('live'))
    expect(screen.queryByLabelText(frames)).toBeNull()
    expect(screen.getByTestId('browser-frame-body').querySelector('canvas')).toBeNull()
    act(() => main.changed?.({ projectId: PROJECT, lives: [life({ here: false })] }))
    expect(await screen.findByLabelText(frames)).toBeTruthy()
  })
})
