// The marks of a Live Browser's frame (src/renderer/canvas/nodes/BrowserNode.tsx, worfy-browser
// ticket 05): «Over the Live limit» while main says the Browser is Live beyond the limit, gone once
// main says it is within it again; «Unsaved changes» likewise. Drawn in React Flow in jsdom with the
// real frame and the real store of lives (src/renderer/browser/lives.ts); main (ipc) is faked.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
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

const TYPES = { browser: BrowserNode }

/** A Browser over a Layout of its own: `patchData` changes its address, as main's answer does; `setUrl` is a navigation the Browser layer writes. */
function drawKept(applied: (op: LayoutOpInput, setUrl: (url: string) => void) => Promise<string | undefined>): { setUrl: (url: string) => void } {
  const kept: { setUrl: (url: string) => void } = { setUrl: () => undefined }
  const drawn = (setUrl: (url: string) => void): void => void (kept.setUrl = setUrl)
  function Canvas() {
    const [url, setUrl] = useState(ADDRESS)
    useEffect(() => drawn(setUrl), [])
    const [ops] = useState(() => ({ apply: (op: LayoutOpInput) => applied(op, setUrl) }))
    const node: LayoutNode = { id: 'browser-1', kind: 'browser', x: 0, y: 0, w: 640, h: 440, hidden: false, locked: false, pinned: false, tags: [], data: { profile: PROFILE, url } }
    return (
      <LayoutOpsContext.Provider value={ops}>
        <ReactFlowProvider>
          <Lives />
          <ReactFlow nodes={[{ id: node.id, type: 'browser', position: { x: 0, y: 0 }, data: { node } }]} edges={[]} nodeTypes={TYPES} />
        </ReactFlowProvider>
      </LayoutOpsContext.Provider>
    )
  }
  render(
    <div style={{ width: 800, height: 600 }}>
      <Canvas />
    </div>,
  )
  return kept
}

/** The address bar, once it can be typed in. */
async function addressBar(): Promise<HTMLInputElement> {
  const bar = await screen.findByLabelText<HTMLInputElement>('Address')
  await waitFor(() => expect(bar.readOnly).toBe(false))
  return bar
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

  it('the address bar shows the address the page is on after Back to the one it was typed over (worfy-polish ticket 536)', async () => {
    main.lives = [life({})]
    const kept = drawKept((op, setUrl) => {
      if (op.op === 'patchData') setUrl(op.data.url as string)
      return Promise.resolve(undefined)
    })
    const bar = await addressBar()
    act(() => bar.focus())
    fireEvent.change(bar, { target: { value: 'bank.example' } })
    fireEvent.keyDown(bar, { key: 'Enter' })
    await waitFor(() => expect(bar.value).toBe('https://bank.example/'))
    act(() => kept.setUrl(ADDRESS))
    expect(bar.value).toBe(ADDRESS)
  })

  it('the address bar shows the Node again once main has answered, also when the page is back on the older address by then or main refused (worfy-polish ticket 536)', async () => {
    main.lives = [life({})]
    let answer: (refused: string | undefined) => void = () => undefined
    // The Node never showed the new address in between: both changes came in one render, or main refused.
    drawKept(() => new Promise((resolve) => { answer = resolve }))
    const bar = await addressBar()
    act(() => bar.focus())
    fireEvent.change(bar, { target: { value: 'bank.example' } })
    fireEvent.keyDown(bar, { key: 'Enter' })
    expect(bar.value).toBe('https://bank.example/')
    await act(async () => answer('refused'))
    expect(bar.value).toBe(ADDRESS)
  })

  it('a navigation of the page changes an address bar nothing was typed in, and keeps what was typed; so does another window in front (worfy-polish ticket 536)', async () => {
    main.lives = [life({})]
    const kept = drawKept(() => Promise.resolve(undefined))
    const bar = await addressBar()
    act(() => bar.focus())
    act(() => kept.setUrl('https://kept.example/next'))
    expect(bar.value).toBe('https://kept.example/next')
    fireEvent.change(bar, { target: { value: 'half an addr' } })
    act(() => kept.setUrl('https://kept.example/last'))
    expect(bar.value).toBe('half an addr')
    // The whole window loses the focus: a blur event, and the bar is still the document's active element.
    fireEvent.blur(bar)
    fireEvent.focus(bar)
    expect(bar.value).toBe('half an addr')
    act(() => bar.blur())
    expect(bar.value).toBe('https://kept.example/last')
  })

  it('Enter on the address as it is opens it again (worfy-polish ticket 536)', async () => {
    main.lives = [life({ live: false })]
    drawKept(() => Promise.resolve(undefined))
    const bar = await addressBar()
    act(() => bar.focus())
    fireEvent.keyDown(bar, { key: 'Enter' })
    await waitFor(() => expect(main.did).toEqual([WAKE]))
    expect(bar.getAttribute('aria-invalid')).toBe('false')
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
