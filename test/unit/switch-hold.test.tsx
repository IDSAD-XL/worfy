// One change of the screen for a change of Project (src/renderer/projects/switch-hold.ts, worfy-polish ticket 506): the
// Project before stays on screen while the parts of one the window opens for the first time are read, HOLD_MS at most,
// and nothing takes a click or a key meanwhile but the places where a Project is picked. The Project list, the stores
// and ProjectPreparer are the real ones; only the window's bridge is a fake, whose answers the test gives by hand.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const SHOP = '/repos/shop'
const BLOG = '/repos/blog'
const DOCS = '/repos/docs'

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
let calls: { channel: string; input: Record<string, unknown>; answer: (result: Answer) => Promise<void> }[]
let revision: number
let ran: string[]

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  calls = []
  ran = []
  revision = 0
  const bridge = {
    invoke: (channel: string, input: unknown) =>
      new Promise((resolve) => {
        const answer = async (result: Answer): Promise<void> => {
          await act(async () => {
            resolve(result)
            await Promise.resolve()
          })
        }
        calls.push({ channel, input: (input ?? {}) as Record<string, unknown>, answer })
      }),
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const of = (channel: string, project: string) => calls.filter((call) => call.channel === channel && Object.values(call.input).includes(project))
const state = (activeId: string, paths: string[]) => {
  revision += 1
  return { projects: paths.map((path) => ({ id: path, name: path.slice('/repos/'.length), path, branch: 'main' })), activeId, revision }
}
const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** A window on SHOP: what is on screen, a button of it, and one where a Project is picked. */
async function open() {
  const projects = await import('../../src/renderer/projects/useProjects')
  const { ProjectPreparer } = await import('../../src/renderer/projects/ProjectPreparer')
  const { HOLD_MS, useComingProject } = await import('../../src/renderer/projects/switch-hold')
  const { useWorkflow } = await import('../../src/renderer/workflow/useWorkflow')
  const { useNavigation } = await import('../../src/renderer/session/navigation')
  useNavigation.setState({ view: 'canvas' })
  const accept = (activeId: string, paths = [SHOP, BLOG, DOCS]) => act(() => projects.acceptProjectsState(state(activeId, paths) as never))
  accept(SHOP)
  function Screen() {
    const active = projects.activeProject(projects.useProjects())
    const coming = useComingProject()
    const { model } = useWorkflow(active?.path)
    return (
      <>
        <p data-testid="shown">{`${active?.name ?? 'none'} ${model === undefined ? 'empty' : 'read'}`}</p>
        <p data-testid="chosen">{coming?.name ?? active?.name}</p>
        <button data-testid="work" onClick={() => ran.push('work')} />
        <div data-project-picker="">
          <button data-testid="pick" onClick={() => ran.push('pick')} />
        </div>
        <ProjectPreparer />
      </>
    )
  }
  render(<Screen />)
  const shown = () => screen.getByTestId('shown').textContent
  const chosen = () => screen.getByTestId('chosen').textContent
  /** Main answers every part of `path`. */
  const answerParts = async (path: string) => {
    for (const channel of ['workflow.open', 'pipeline.get', 'claudeHome.sessions', 'layout.get', 'viewport.get']) {
      const value = {
        'workflow.open': { root: path, epics: [], tickets: [], error: null, branchErrors: [] },
        'pipeline.get': { root: path, pipeline: [], tickets: [], error: null },
        'claudeHome.sessions': { live: [], history: [] },
        'layout.get': { projectId: path, revision: 1, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } } },
        'viewport.get': { x: 1, y: 2, zoom: 1 },
      }[channel]
      for (const call of of(channel, path)) await call.answer({ ok: true, value })
    }
  }
  return { projects, accept, shown, chosen, answerParts, HOLD_MS }
}

describe('the first opening of a Project', () => {
  it('leaves the Project before on screen until every part is read, and reads each part once', async () => {
    const window = await open()
    await of('workflow.open', SHOP)[0]!.answer({ ok: true, value: { root: SHOP, epics: [], tickets: [], error: null, branchErrors: [] } })
    window.accept(BLOG)
    expect(window.shown()).toBe('shop read')
    expect(window.chosen(), 'the sidebar shows the chosen one at once').toBe('blog')

    await window.answerParts(BLOG)
    expect(window.shown()).toBe('blog read')
    await tick()
    expect(window.chosen()).toBe('blog')
    expect(of('workflow.open', BLOG)).toHaveLength(1)
    expect(of('workflow.close', BLOG)).toHaveLength(0)
  })

  it('waits no longer than the limit', async () => {
    const window = await open()
    window.accept(BLOG)
    await tick(window.HOLD_MS - 1)
    expect(window.shown()).toBe('shop empty')
    await tick(1)
    expect(window.shown()).toBe('blog empty')
  })

  it('is over for openProject only once the Project is on screen', async () => {
    const window = await open()
    let done = false
    void window.projects.openProject(null, BLOG).then(() => (done = true))
    await calls.find((call) => call.channel === 'projects.select')!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    expect(done).toBe(false)
    await window.answerParts(BLOG)
    expect(window.shown()).toBe('blog read')
    expect(done).toBe(true)
  })

  it('goes to neither Project with a click or a key; only a pick of a Project is taken', async () => {
    const window = await open()
    const key = (init: KeyboardEventInit, target: HTMLElement) => {
      const heard = vi.fn()
      globalThis.window.addEventListener('keydown', heard)
      act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
      globalThis.window.removeEventListener('keydown', heard)
      return heard.mock.calls.length
    }
    const work = screen.getByTestId('work')
    const pick = screen.getByTestId('pick')
    window.accept(BLOG)
    act(() => work.click())
    act(() => pick.click())
    expect(ran).toEqual(['pick'])
    expect(key({ key: 'a' }, work)).toBe(0)
    expect(key({ key: 'ArrowDown' }, pick)).toBe(1)
    expect(key({ key: 'z', metaKey: true }, pick), 'a shortcut of the window').toBe(0)
    expect(key({ key: 'z', ctrlKey: true }, pick)).toBe(0)

    await window.answerParts(BLOG)
    act(() => work.click())
    expect(ran).toEqual(['pick', 'work'])
    expect(key({ key: 'a' }, work)).toBe(1)
  })

  it('gives way to another pick, and to the Project still on screen', async () => {
    const window = await open()
    window.accept(BLOG)
    window.accept(DOCS)
    expect(window.chosen()).toBe('docs')
    await window.answerParts(BLOG)
    expect(window.shown(), 'the answers of the first pick change nothing').toBe('shop empty')
    window.accept(SHOP)
    expect(window.chosen()).toBe('shop')
    await tick(window.HOLD_MS)
    expect(window.shown()).toBe('shop empty')
  })

  it('is on screen at once where nothing reads its parts: no hold without an end but the limit', async () => {
    const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
    const { useComingProject } = await import('../../src/renderer/projects/switch-hold')
    const { result } = renderHook(() => useComingProject())
    act(() => acceptProjectsState(state(SHOP, [SHOP, BLOG]) as never))
    act(() => acceptProjectsState(state(BLOG, [SHOP, BLOG]) as never))
    expect(result.current).toBeNull()
  })

  it('does not keep a Project taken off the list on screen', async () => {
    const window = await open()
    window.accept(BLOG)
    window.accept(BLOG, [BLOG, DOCS])
    expect(window.shown()).toBe('blog empty')
  })
})

describe('a Project the window has shown', () => {
  it('is on screen at once, with what was left of it; one taken off the list and added again is a first opening', async () => {
    const window = await open()
    window.accept(BLOG)
    await window.answerParts(BLOG)
    await of('workflow.open', SHOP)[0]!.answer({ ok: false, error: 'late' })
    window.accept(SHOP)
    expect(window.shown()).toBe('shop empty')
    window.accept(BLOG)
    expect(window.shown()).toBe('blog read')
    window.accept(SHOP)
    window.accept(SHOP, [SHOP, DOCS])
    window.accept(SHOP)
    window.accept(BLOG)
    expect(window.shown()).toBe('shop empty')
    expect(window.chosen()).toBe('blog')
  })
})
