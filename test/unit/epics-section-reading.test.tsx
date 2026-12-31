// The sidebar's Epics section while the first `workflow.open` of a Project is on its way
// (worfy-harness ticket 44, src/renderer/shell/sidebar/EpicsSection.tsx). The first read waits for
// the login shell's environment, up to 10 s; meanwhile the section shows the outlines of its rows (worfy-polish
// ticket 622) after LOADING_SHOWN_MS, so a read that answers in ~25 ms does not flash them, and they go away
// with whatever main answers: the list, an empty list or an error with Retry. The real useWorkflow runs here;
// only the IPC client under it is a fake whose `workflow.open` the test answers by hand.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult } from '../../src/shared/ipc/channels'
import type { Epic, Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { LOADING_SHOWN_MS } from '../../src/renderer/theme/kit/loading'

const ROOT = '/repos/shop'
const OTHER = '/repos/blog'

interface ProjectStub {
  id: string
  name: string
  path: string
  branch: string
}
const SHOP: ProjectStub = { id: 'shop-1', name: 'shop', path: ROOT, branch: 'main' }
const BLOG: ProjectStub = { id: 'blog-1', name: 'blog', path: OTHER, branch: 'main' }

const state = vi.hoisted(() => ({
  /** The answer function of each root's pending `workflow.open`. */
  opens: new Map<string, (result: IpcResult<WorkflowModel>) => void>(),
  /** The active Project; a test switches it and renders again. */
  project: undefined as { id: string; name: string; path: string; branch: string } | undefined,
  invoke: vi.fn(),
}))

vi.mock('../../src/renderer/ipc', () => ({
  invoke: state.invoke,
  subscribe: () => () => undefined,
  hasPreloadBridge: () => (globalThis as { worfy?: unknown }).worfy !== undefined,
}))
vi.mock('../../src/renderer/projects/useProjects', () => ({
  useProjects: () => null,
  activeProject: () => state.project,
}))
// focusEpic pulls the whole Canvas in; a click on a row is not this file's business.
vi.mock('../../src/renderer/canvas/sources/epics', () => ({ focusEpic: vi.fn() }))

const { default: EpicsSection } = await import('../../src/renderer/shell/sidebar/EpicsSection')
const { useWorkflow } = await import('../../src/renderer/workflow/useWorkflow')

/** Keeps `root` open, as the Canvas does for the active Project, so its model can be ready before a switch. */
function Holder({ root }: { root: string }) {
  useWorkflow(root)
  return null
}

const EMPTY = 'No epics in .scratch/'

const model = (epics: string[], error: WorkflowModel['error'] = null, root = ROOT): WorkflowModel =>
  ({
    root,
    epics: epics.map((epic): Epic => ({ epic, hasSpec: true, hasMap: false, title: null })),
    tickets: epics.map((epic) => ({ epic, num: 1, state: 'open' }) as unknown as Ticket),
    error,
    branchErrors: [],
  }) as WorkflowModel

beforeEach(() => {
  vi.useFakeTimers()
  state.opens = new Map()
  state.project = SHOP
  state.invoke.mockReset()
  state.invoke.mockImplementation((channel: string, input: unknown) => {
    if (channel === 'workflow.open') return new Promise((resolve) => state.opens.set((input as { root: string }).root, resolve))
    return Promise.resolve({ ok: true, value: undefined })
  })
})

afterEach(() => {
  // Unmounting releases the root, so the next test opens it afresh.
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const outlines = () => screen.queryByTestId('section-reading')
/** The outlines take their room from the first frame and are seen later. */
const seen = () => outlines()?.querySelector<HTMLElement>('.w-skeleton__shapes')?.style.visibility === ''
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const answer = (result: IpcResult<WorkflowModel>, root = ROOT) => act(async () => state.opens.get(root)!(result))
const epics = () => screen.getAllByTestId('sidebar-epic').map((row) => row.getAttribute('data-epic'))

describe('the Epics section during the first read', () => {
  it('shows the outlines once the read outlasts the delay, then the list in their place', async () => {
    render(<EpicsSection />)
    expect(state.invoke).toHaveBeenCalledWith('workflow.open', { root: ROOT })
    await wait(LOADING_SHOWN_MS - 1)
    expect(outlines()).not.toBeNull()
    expect(seen()).toBe(false)
    await wait(1)
    expect(seen()).toBe(true)
    // Still there while main is reading, however long it takes (the login shell's limit is 10 s).
    await wait(10_000)
    expect(seen()).toBe(true)
    expect(screen.queryByText(EMPTY)).toBeNull()

    await answer({ ok: true, value: model(['shop-mvp', 'shop-daily']) })
    expect(outlines()).toBeNull()
    // Neither Epic has a time (no status change, no spec time): the name order (worfy-polish ticket 98).
    expect(epics()).toEqual(['shop-daily', 'shop-mvp'])
  })

  it('has the reason and Retry in their place when workflow.open fails, and Retry reads again', async () => {
    render(<EpicsSection />)
    await wait(LOADING_SHOWN_MS)

    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await answer({ ok: false, error: 'epic-status exited with 1' })
    expect(outlines()).toBeNull()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('The epics could not be read: epic-status exited with 1')
    expect(screen.queryByText(EMPTY)).toBeNull()

    state.opens.clear()
    await act(async () => void fireEvent.click(within(alert).getByRole('button', { name: 'Retry' })))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(outlines()).not.toBeNull()
    await answer({ ok: true, value: model(['shop-mvp']) })
    expect(outlines()).toBeNull()
    expect(epics()).toEqual(['shop-mvp'])
  })

  it('says "No epics in .scratch/" only when the Project was read and has no Epic', async () => {
    render(<EpicsSection />)
    await wait(LOADING_SHOWN_MS)
    expect(screen.queryByText(EMPTY)).toBeNull()

    await answer({ ok: true, value: model([]) })
    expect(outlines()).toBeNull()
    expect(screen.getByText(EMPTY)).toBeTruthy()
  })

  it("has the model's own error in their place", async () => {
    render(<EpicsSection />)
    await wait(LOADING_SHOWN_MS)
    await answer({ ok: true, value: model([], { code: 'not-found', message: 'epic-status is not installed' }) })
    expect(outlines()).toBeNull()
    expect(screen.getByText('epic-status is not installed')).toBeTruthy()
  })

  it('keeps the outlines, with no gap, when the user switches to another Project that is still being read', async () => {
    const { rerender } = render(<EpicsSection />)
    await wait(LOADING_SHOWN_MS)
    expect(seen()).toBe(true)

    state.project = BLOG
    rerender(<EpicsSection />)
    expect(state.invoke).toHaveBeenCalledWith('workflow.open', { root: OTHER })
    expect(seen()).toBe(true)

    await answer({ ok: true, value: model(['blog-mvp'], null, OTHER) }, OTHER)
    expect(outlines()).toBeNull()
    expect(epics()).toEqual(['blog-mvp'])
  })

  it('takes the outlines away at once when the user switches to a Project whose model is ready', async () => {
    // A fresh element each time: React skips rendering an element it has already rendered.
    const both = () => (
      <>
        <EpicsSection />
        <Holder root={OTHER} />
      </>
    )
    const { rerender } = render(both())
    await answer({ ok: true, value: model(['blog-mvp'], null, OTHER) }, OTHER)
    await wait(LOADING_SHOWN_MS)
    expect(seen()).toBe(true)

    state.project = BLOG
    rerender(both())
    expect(outlines()).toBeNull()
    expect(epics()).toEqual(['blog-mvp'])
  })

  it('announces the read and what replaces it, each in a status live region', async () => {
    render(<EpicsSection />)
    await wait(LOADING_SHOWN_MS)
    expect(screen.getAllByRole('status').map((each) => each.textContent)).toContain('Loading the Epics\u2026')
    await answer({ ok: true, value: model([]) })
    expect(screen.getAllByRole('status').map((each) => each.textContent)).toEqual([EMPTY])
  })
})
