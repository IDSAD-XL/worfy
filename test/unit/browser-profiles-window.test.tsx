// The window «Browser profiles…» (src/renderer/browser/BrowserProfiles.tsx, worfy-browser ticket 03),
// drawn in React Flow in jsdom with the profiles and main faked (worfy-browser ticket 14): it takes
// the focus when it opens, so Escape closes it before anything is clicked, and the question before a
// delete names how many Browser Nodes of the Canvas use the profile — Browser Nodes only.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ReactFlow, ReactFlowProvider, type Node } from '@xyflow/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserProfile } from '../../src/shared/browser/profiles'
import type { LayoutNode } from '../../src/shared/layout/types'
import { expectFocusKeptIn, flush } from './kit-window'

const PROJECT = { id: 'p1', name: 'alpha' }
const profiles: BrowserProfile[] = [
  { id: 'default', name: 'Default', origins: [], autopilot: false },
  { id: 'admin-aaaaaa', name: 'admin', origins: [], autopilot: false },
]

/** What the store has when a test says so: nothing read yet, and why not. */
const store = vi.hoisted(() => ({ unread: false, failure: null as string | null, reload: vi.fn<(projectId: string) => void>() }))
vi.mock('../../src/renderer/browser/profiles', () => ({
  useBrowserProfiles: (projectId: string | undefined) => (projectId === PROJECT.id && !store.unread ? profiles : undefined),
  useBrowserProfilesFailure: () => store.failure,
  reloadBrowserProfiles: store.reload,
}))

/** Why the screen is read-only, when a test says so. */
const screenState = vi.hoisted(() => ({ readOnly: null as string | null }))

const main = vi.hoisted(() => ({ invoke: vi.fn<(channel: string, input: unknown) => Promise<unknown>>(() => Promise.resolve({ ok: true, value: {} })) }))
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/renderer/ipc')>()), invoke: main.invoke }))

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => screenState.readOnly,
}))

const Dummy = () => null
const nodeTypes = { browser: Dummy, note: Dummy }

/** A Node of the Canvas as React Flow holds it: its Layout Node in `data.node`. */
function canvasNode(id: string, kind: string, data: Record<string, unknown>): Node {
  const node: LayoutNode = { id, kind, x: 0, y: 0, w: 100, h: 100, hidden: false, locked: false, pinned: false, tags: [], data }
  return { id, type: kind, position: { x: 0, y: 0 }, data: { node } }
}

async function openWindow(nodes: Node[], onClose = vi.fn()) {
  const { BrowserProfiles } = await import('../../src/renderer/browser/BrowserProfiles')
  render(
    <div style={{ width: 800, height: 600 }}>
      <ReactFlowProvider>
        <ReactFlow nodes={nodes} edges={[]} nodeTypes={nodeTypes}>
          <BrowserProfiles project={PROJECT} selected="admin-aaaaaa" onClose={onClose} />
        </ReactFlow>
      </ReactFlowProvider>
    </div>,
  )
  return { window: screen.getByTestId('browser-profiles'), onClose }
}

describe('the window «Browser profiles…»', () => {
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
    main.invoke.mockClear()
    screenState.readOnly = null
    Object.assign(store, { unread: false, failure: null })
    store.reload.mockClear()
  })

  // worfy-polish ticket 622.
  it('says that it loads until the profiles are read, and why they were not, with Retry', async () => {
    store.unread = true
    const { window } = await openWindow([])
    expect(window.textContent).toContain('Loading…')
    expect(window.textContent).not.toContain('No Browser profile yet')
    cleanup()
    store.failure = 'the file is damaged'
    const { window: refused } = await openWindow([])
    expect(within(refused).getByRole('alert').textContent).toContain('The Browser profiles were not read: the file is damaged')
    expect(refused.textContent).not.toContain('Loading…')
    expect(refused.textContent).not.toContain('No Browser profile yet')
    fireEvent.click(within(refused).getByRole('button', { name: 'Retry' }))
    expect(store.reload.mock.calls).toEqual([[PROJECT.id]])
  })

  it('takes the focus when it opens, so Escape closes it before anything is clicked', async () => {
    const { window, onClose } = await openWindow([])
    expect(document.activeElement).toBe(window)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Enter creates or saves a profile, but not the one that ends an input method’s composition (worfy-polish ticket 432)', async () => {
    await openWindow([])
    const written = () => main.invoke.mock.calls.map(([channel]) => channel)
    for (const [field, channel] of [['browser-profiles-new-name', 'browser.profiles.create'], ['browser-profile-name-input', 'browser.profiles.update']] as const) {
      main.invoke.mockClear()
      const input = screen.getByTestId(field)
      fireEvent.change(input, { target: { value: '管理' } })
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
      await flush()
      expect(written()).toEqual([])
      fireEvent.keyDown(input, { key: 'Enter' })
      await flush()
      expect(written()).toEqual([channel])
    }
  })

  it('«Available to Autopilot» is active, and inactive on a read-only screen', async () => {
    const tick = (): HTMLButtonElement => screen.getByTestId<HTMLButtonElement>('browser-profile-autopilot')
    await openWindow([])
    expect(tick().disabled).toBe(false)
    cleanup()
    screenState.readOnly = 'Read only: another Machine'
    await openWindow([])
    expect(tick().disabled).toBe(true)
  })

  it('names in the question before a delete how many Browsers of the Canvas use the profile: Browser Nodes only', async () => {
    const { window } = await openWindow([
      canvasNode('b1', 'browser', { profile: 'admin-aaaaaa', url: 'http://127.0.0.1:3000/one.html' }),
      canvasNode('b2', 'browser', { profile: 'admin-aaaaaa' }),
      canvasNode('b3', 'browser', { profile: 'default' }),
      // A Node of another kind with the same `data.profile` is no Browser and counts for none.
      canvasNode('n1', 'note', { profile: 'admin-aaaaaa' }),
    ])
    const rows = within(window).getAllByTestId('browser-profile-row')
    expect(rows.map((row) => [row.dataset.profile, row.textContent])).toEqual([
      ['default', 'Default1 Browser'],
      ['admin-aaaaaa', 'admin2 Browsers'],
    ])
    fireEvent.click(within(window).getByTestId('browser-profile-delete'))
    const question = within(window).getByTestId('browser-profile-delete-question')
    expect(within(question).getByTestId('browser-profile-delete-usage').textContent).toBe('2 Browsers on this Canvas use it and will ask for another Browser profile.')
    expect(main.invoke).not.toHaveBeenCalled()
  })

  it('is a window of the kit: takes the focus on opening, keeps Tab inside, and gives the focus back to the button that opened it (worfy-ui-kit ticket 07)', async () => {
    const { BrowserProfiles } = await import('../../src/renderer/browser/BrowserProfiles')
    const frame = vi.fn()
    function Frame() {
      const [open, setOpen] = useState(false)
      return (
        // The Browser frame the window opens from: its own presses do not reach it.
        <div onClick={frame} onMouseDown={frame} onKeyDown={frame}>
          <button type="button" onClick={() => setOpen(true)}>
            admin
          </button>
          {open ? <BrowserProfiles project={PROJECT} selected="admin-aaaaaa" onClose={() => setOpen(false)} /> : null}
        </div>
      )
    }
    render(
      <div style={{ width: 800, height: 600 }}>
        <ReactFlowProvider>
          <ReactFlow nodes={[]} edges={[]} nodeTypes={nodeTypes}>
            <Frame />
          </ReactFlow>
        </ReactFlowProvider>
      </div>,
    )
    const opener = screen.getByRole('button', { name: 'admin' })
    opener.focus()
    fireEvent.click(opener)
    frame.mockClear()
    await flush()
    const window = screen.getByRole('dialog', { name: 'Browser profiles' })
    expect(document.activeElement).toBe(window)
    await expectFocusKeptIn(window)
    fireEvent.click(within(window).getAllByTestId('browser-profile-row')[0]!)
    fireEvent.mouseDown(window)
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(frame).not.toHaveBeenCalled()
    fireEvent.click(within(window).getByTestId('browser-profiles-close'))
    await flush()
    expect(screen.queryByTestId('browser-profiles')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('names the Browser profile in its subtitle', async () => {
    const { window } = await openWindow([])
    expect(window.textContent).toContain('alpha · each Browser profile keeps its own cookies and logins.')
  })
})
