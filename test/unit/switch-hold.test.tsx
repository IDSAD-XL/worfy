// One change of the screen for a change of Project (src/renderer/projects/switch-hold.ts, worfy-polish ticket 506): the
// Project before stays on screen while the parts of one the window opens for the first time are read, HOLD_MS at most,
// and nothing takes a click or a key meanwhile but the places where a Project is picked. The Project list, the stores
// and ProjectPreparer are the real ones; only the window's bridge is a fake, whose answers the test gives by hand.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOLD_MS } from '../../src/renderer/projects/hold-limit'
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

const PARTS = ['workflow.open', 'pipeline.get', 'claudeHome.sessions', 'layout.get', 'viewport.get']

/** A window on SHOP: what is on screen, a button of it, and one where a Project is picked. */
async function open() {
  const projects = await import('../../src/renderer/projects/useProjects')
  const { ProjectPreparer } = await import('../../src/renderer/projects/ProjectPreparer')
  const { useComingProject } = await import('../../src/renderer/projects/switch-hold')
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
        <div data-project-picker="" onKeyDown={(event) => ran.push(`picker ${event.key}`)}>
          <button data-testid="pick" onClick={() => ran.push('pick')} />
          <ul role="menu">
            <li role="menuitemradio" aria-checked={false} data-testid="menu-item" tabIndex={-1} />
          </ul>
        </div>
        <ProjectPreparer />
      </>
    )
  }
  render(<Screen />)
  const shown = () => screen.getByTestId('shown').textContent
  const chosen = () => screen.getByTestId('chosen').textContent
  /** Main answers every part of `path`, or the `parts` of them. */
  const answerParts = async (path: string, parts: readonly string[] = PARTS) => {
    for (const channel of parts) {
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
  return { projects, accept, shown, chosen, answerParts }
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

  it.each(PARTS)('waits for %s, however late', async (late) => {
    const window = await open()
    window.accept(BLOG)
    await window.answerParts(BLOG, PARTS.filter((part) => part !== late))
    expect(window.shown()).toMatch(/^shop /)
    await window.answerParts(BLOG, [late])
    expect(window.shown()).toBe('blog read')
  })

  it('waits no longer than the limit', async () => {
    const window = await open()
    window.accept(BLOG)
    await tick(HOLD_MS - 1)
    expect(window.shown()).toBe('shop empty')
    await tick(1)
    expect(window.shown()).toBe('blog empty')
    // It has been on screen now: the next switch to it holds nothing.
    window.accept(SHOP)
    window.accept(BLOG)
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
    /** Who hears a press of a key at `target`: the picker, and the views, which listen on the window. */
    const key = (init: KeyboardEventInit, target: HTMLElement) => {
      const before = ran.length
      const heard = vi.fn()
      globalThis.window.addEventListener('keydown', heard)
      act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })))
      globalThis.window.removeEventListener('keydown', heard)
      return { picker: ran.splice(before).length, views: heard.mock.calls.length }
    }
    const nobody = { picker: 0, views: 0 }
    const work = screen.getByTestId('work')
    const pick = screen.getByTestId('pick')
    window.accept(BLOG)
    act(() => work.click())
    act(() => pick.click())
    expect(ran).toEqual(['pick'])
    expect(key({ key: 'a' }, work)).toEqual(nobody)
    for (const each of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', ' ', 'Tab']) expect(key({ key: each }, pick), each).toEqual({ picker: 1, views: 0 })
    expect(key({ key: 'v' }, pick), 'a key of a view').toEqual(nobody)
    expect(key({ key: 'Escape' }, pick), 'no menu is open').toEqual(nobody)
    expect(key({ key: 'Escape' }, screen.getByTestId('menu-item'))).toEqual({ picker: 1, views: 0 })
    for (const mod of ['metaKey', 'ctrlKey', 'altKey']) expect(key({ key: 'Enter', [mod]: true }, pick), 'a shortcut of the window').toEqual(nobody)
    // What else a hand does over a view.
    for (const [type, inPicker] of [['pointerdown', 1], ['mousedown', 1], ['dblclick', 1], ['contextmenu', 1], ['beforeinput', 0], ['paste', 0], ['drop', 0]] as const) {
      const heard = vi.fn()
      globalThis.window.addEventListener(type, heard)
      const over = (target: HTMLElement) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        act(() => void target.dispatchEvent(event))
        return event.defaultPrevented
      }
      expect([over(work), heard.mock.calls.length], type).toEqual([true, 0])
      expect([over(pick), heard.mock.calls.length], `${type} where a Project is picked`).toEqual([inPicker === 0, inPicker])
      globalThis.window.removeEventListener(type, heard)
    }

    await window.answerParts(BLOG)
    act(() => work.click())
    expect(ran).toEqual(['pick', 'work'])
    expect(key({ key: 'a' }, work)).toEqual({ picker: 0, views: 1 })
    expect(key({ key: 'v' }, pick)).toEqual({ picker: 1, views: 1 })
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
    await tick(HOLD_MS)
    expect(window.shown()).toBe('shop empty')
  })

  it.each([
    ['another pick', DOCS],
    ['the Project still on screen', SHOP],
  ])('is still one after it gave way to %s: it was never on screen', async (_, other) => {
    const window = await open()
    window.accept(BLOG)
    window.accept(other)
    if (other !== SHOP) window.accept(SHOP)
    window.accept(BLOG)
    expect(window.shown()).toBe('shop empty')
    expect(window.chosen()).toBe('blog')
    await window.answerParts(BLOG)
    expect(window.shown()).toBe('blog read')
  })

  it('gives way to what opens in the Project still on screen, as a click on a notification does', async () => {
    const window = await open()
    const { openSessionInProject } = await import('../../src/renderer/session/open-in-project')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    window.accept(BLOG)
    openSessionInProject({ nodeId: 'session-of-shop', projectId: SHOP })
    const asked = calls.filter((call) => call.channel === 'projects.select')
    expect(asked.map((call) => call.input)).toEqual([{ id: SHOP }])
    await asked[0]!.answer({ ok: true, value: state(SHOP, [SHOP, BLOG, DOCS]) })
    await tick(HOLD_MS)
    expect(window.shown()).toBe('shop empty')
    expect(useNavigation.getState().view).toBe('session')
  })

  it.each(['pipeline', 'pull requests', 'Ticket', 'assistant'])('gives way to an opening of the Project still on screen from elsewhere: %s', async (from) => {
    const window = await open()
    window.accept(BLOG)
    if (from === 'pipeline') void (await import('../../src/renderer/pipeline/open')).openPipelineOf(SHOP, SHOP)
    if (from === 'pull requests') void (await import('../../src/renderer/pr-inbox/open')).openPrInboxOf(SHOP, SHOP)
    if (from === 'Ticket') void (await import('../../src/renderer/acceptance/open')).openAcceptanceTicket({ projectId: SHOP, epic: 'demo', num: 1 })
    if (from === 'assistant') void (await import('../../src/renderer/assistant/open')).openTarget({ kind: 'project', projectId: SHOP })
    expect(calls.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: SHOP }])
  })

  it('is named by the switcher under «All Projects» too, and marked in the Projects section, until it is on screen', async () => {
    const window = await open()
    const { ProjectSwitcher } = await import('../../src/renderer/shell/ProjectSwitcher')
    const { default: ProjectsSection } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
    render(
      <>
        <ProjectSwitcher />
        <ProjectsSection />
      </>,
    )
    const button = screen.getByTestId('project-switcher')
    const said = () => screen.getByTestId('project-switcher-opening').textContent
    const marked = () =>
      screen
        .getAllByTestId('project-row')
        .filter((row) => within(row).getAllByRole('button')[0]!.getAttribute('aria-current') === 'true')
        .map((row) => row.getAttribute('data-project-id'))
    expect([button.textContent, button.getAttribute('aria-busy'), said()]).toEqual(['All Projects', null, ''])
    expect(marked()).toEqual([SHOP])

    window.accept(BLOG)
    expect([button.textContent, button.getAttribute('aria-busy'), said()]).toEqual(['Opening blog…', 'true', 'Opening blog…'])
    expect(document.documentElement.hasAttribute('data-opening-project')).toBe(true)
    expect(marked()).toEqual([BLOG])
    fireEvent.click(screen.getByTestId('work'))
    expect(ran).toEqual([])

    await window.answerParts(BLOG)
    await tick()
    expect([button.textContent, button.getAttribute('aria-busy'), said()]).toEqual(['All Projects', null, ''])
    expect(document.documentElement.hasAttribute('data-opening-project')).toBe(false)
    expect(marked()).toEqual([BLOG])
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
