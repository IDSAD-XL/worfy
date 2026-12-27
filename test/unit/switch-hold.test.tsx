// One change of the screen for a change of Project (src/renderer/projects/switch-hold.ts, worfy-polish ticket 506): the
// Project before stays on screen while the parts of one the window opens for the first time are read, HOLD_MS at most,
// and nothing takes a click or a key meanwhile but the places where a Project is picked. The Project list, the stores
// and ProjectPreparer are the real ones; only the window's bridge is a fake, whose answers the test gives by hand.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HOLD_MS, SIGN_MS } from '../../src/renderer/projects/hold-limit'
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
  // The answer of the Project switcher is kept there.
  localStorage.clear()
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

  it.each(['pipeline', 'pull requests', 'Ticket', 'Session', 'assistant'].flatMap((from) => [[from, 'it is read'], [from, 'main is asked for it']] as const))('gives way to an opening of the Project still on screen from elsewhere: %s, while %s', async (from, during) => {
    const window = await open()
    if (during === 'it is read') window.accept(BLOG)
    else void window.projects.openProject(null, BLOG)
    calls = []
    if (from === 'Session') (await import('../../src/renderer/session/open-in-project')).openSessionInProject({ nodeId: 'node', projectId: SHOP })
    if (from === 'pipeline') void (await import('../../src/renderer/pipeline/open')).openPipelineOf(SHOP, SHOP)
    if (from === 'pull requests') void (await import('../../src/renderer/pr-inbox/open')).openPrInboxOf(SHOP, SHOP)
    if (from === 'Ticket') void (await import('../../src/renderer/acceptance/open')).openAcceptanceTicket({ projectId: SHOP, epic: 'demo', num: 1 })
    if (from === 'assistant') void (await import('../../src/renderer/assistant/open')).openTarget({ kind: 'project', projectId: SHOP })
    expect(calls.filter((call) => call.channel === 'projects.select').map((call) => call.input)).toEqual([{ id: SHOP }])
  })

  /** What opens something in a Project, once its module is loaded: a load takes longer in the test that comes first. */
  type Opener = () => Promise<(id: string) => unknown>
  const openings: [string, Opener][] = [
    ['the Pipeline', async () => ((opens) => (id) => opens.openPipelineOf(id, SHOP))(await import('../../src/renderer/pipeline/open'))],
    ['a pull request', async () => ((opens) => (id) => opens.openPrInboxOf(id, SHOP))(await import('../../src/renderer/pr-inbox/open'))],
    ['a Ticket', async () => ((opens) => (id) => opens.openAcceptanceTicket({ projectId: id, epic: 'demo', num: 1 }))(await import('../../src/renderer/acceptance/open'))],
    ['a conversation', async () => ((opens) => (id) => opens.openAcceptanceOrchestrator(id))(await import('../../src/renderer/acceptance/open'))],
    ['a Session', async () => ((opens) => (id) => opens.openSessionInProject({ nodeId: 'node', projectId: id }))(await import('../../src/renderer/session/open-in-project'))],
    ['a Project of the Assistant', async () => ((opens) => (id) => opens.openTarget({ kind: 'project', projectId: id }))(await import('../../src/renderer/assistant/open'))],
  ]
  /** Asks for `opening` in blog from the Pull requests view of shop, or from its Pipeline; main has selected blog. */
  const ask = async (opening: string, load: Opener) => {
    const run = await load()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const from = opening === 'the Pipeline' ? 'pull-requests' : 'pipeline'
    act(() => useNavigation.setState({ view: from }))
    const answer = run(BLOG)
    await of('projects.select', BLOG)[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    return { from, answer, view: () => useNavigation.getState().view }
  }

  it.each(openings.flatMap(([opening, load]) => [SHOP, DOCS].map((left) => [opening, left, load] as const)))('opens nothing of it in the Project left on screen once it gave way: %s, %s', async (opening, left, load) => {
    const window = await open()
    const { from, answer, view } = await ask(opening, load)
    window.accept(left)
    await window.answerParts(left)
    await tick(HOLD_MS)
    expect(window.shown()).toMatch(left === SHOP ? /^shop / : /^docs /)
    expect(view()).toBe(from)
    expect(await answer, 'nothing to say').toBeUndefined()
    const { useCanvasRequests } = await import('../../src/renderer/find/canvas-requests')
    expect(useCanvasRequests.getState().focus).toBeNull()
    expect(of('orchestrator.open', BLOG)).toEqual([])
    const { toasts } = await import('../../src/renderer/toast/toasts')
    expect(toasts.getState().toasts).toEqual([])
    // Nor when that Project is picked again, for itself.
    window.accept(BLOG)
    await window.answerParts(BLOG)
    await tick()
    expect(window.shown()).toBe('blog read')
    expect(view()).toBe(from)
  })

  it.each([
    ['its parts are read', async (window: Awaited<ReturnType<typeof open>>) => window.answerParts(BLOG)],
    ['it is picked once more', async (window: Awaited<ReturnType<typeof open>>) => (window.accept(BLOG), window.answerParts(BLOG))],
    ['the Project before left the list', async (window: Awaited<ReturnType<typeof open>>) => window.accept(BLOG, [BLOG, DOCS])],
  ])('opens what was asked for in it when it goes through: %s', async (_, through) => {
    const window = await open()
    const { from, view } = await ask(...openings[0]!)
    await tick()
    expect(view()).toBe(from)
    await through(window)
    await tick()
    expect(window.shown()).toMatch(/^blog /)
    expect(view()).toBe('pipeline')
  })

  it.each([
    ['gone back', BLOG, SHOP, 'shop empty'],
    ['picked a third Project', BLOG, DOCS, 'docs empty'],
    ['left the Project it was asked for in', SHOP, DOCS, 'docs empty'],
  ])('opens nothing when main answers only after the person has %s', async (_, asked, left, shown) => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    if (asked === SHOP) window.accept(BLOG)
    void openPipelineOf(asked, SHOP)
    const late = state(asked, [SHOP, BLOG, DOCS])
    act(() => window.projects.acceptProjectsState(late as never))
    window.accept(left)
    await of('projects.select', asked)[0]!.answer({ ok: true, value: late })
    await tick(HOLD_MS)
    expect([window.shown(), useNavigation.getState().view]).toEqual([shown, 'canvas'])
  })

  // The pick counts from the click on, not from main's answer to it: `states()` of main runs git for each Project.
  it.each([
    ['the Project it was asked for in', SHOP, 'its parts are read before', /^shop /],
    ['a third Project', DOCS, 'its parts are read before', /^docs /],
    ['the Project it was asked for in', SHOP, 'main answers for it only after the click', /^shop /],
  ])('opens nothing after a click on %s that main answers late: %s, %s', async (_what, left, order, shown) => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    const opening = openPipelineOf(BLOG, SHOP)
    const answerFor = (id: string) => of('projects.select', id)[0]!.answer({ ok: true, value: state(id, [SHOP, BLOG, DOCS]) })
    if (order === 'its parts are read before') await answerFor(BLOG)
    const click = window.projects.openProject(null, left)
    if (order !== 'its parts are read before') await answerFor(BLOG)
    await window.answerParts(BLOG)
    expect(window.shown()).toBe('blog read')
    expect(useNavigation.getState().view, 'main may still refuse the click').toBe('canvas')
    await answerFor(left)
    await window.answerParts(left)
    expect(await click).toBeUndefined()
    expect(await opening).toBeUndefined()
    expect(window.shown()).toMatch(shown)
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('opens what was asked for in it when main refuses the pick after it', async () => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    const opening = openPipelineOf(BLOG, SHOP)
    await of('projects.select', BLOG)[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    const click = window.projects.openProject(null, DOCS)
    await window.answerParts(BLOG)
    await of('projects.select', DOCS)[0]!.answer({ ok: false, error: 'no such Project' })
    expect(await click).toBe('no such Project')
    expect(await opening).toBeUndefined()
    expect([window.shown(), useNavigation.getState().view]).toEqual(['blog read', 'pipeline'])
  })

  it('opens nothing after a refused pick and one more that went through', async () => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    const opening = openPipelineOf(BLOG, SHOP)
    await of('projects.select', BLOG)[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    void window.projects.openProject(null, DOCS)
    const back = window.projects.openProject(null, SHOP)
    await window.answerParts(BLOG)
    await of('projects.select', DOCS)[0]!.answer({ ok: false, error: 'no such Project' })
    await of('projects.select', SHOP)[0]!.answer({ ok: true, value: state(SHOP, [SHOP, BLOG, DOCS]) })
    await Promise.all([opening, back])
    expect(window.shown()).toMatch(/^shop /)
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('leaves what opens in the Project on screen at once, when main is asked for no other', async () => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    const opens = () => {
      calls = []
      useNavigation.setState({ view: 'canvas' })
      void openPipelineOf(SHOP, SHOP)
      return [useNavigation.getState().view, calls.length]
    }
    // Main has answered the pick of blog, and shop came back from elsewhere, as another window does it.
    void window.projects.openProject(null, BLOG)
    await of('projects.select', BLOG)[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    window.accept(SHOP)
    expect(opens()).toEqual(['pipeline', 0])
    // Main has not answered the pick of shop itself.
    void window.projects.openProject(null, SHOP)
    expect(opens()).toEqual(['pipeline', 0])
  })

  it('leaves what opens in the Project on screen at once, when that one was picked again after another and main has answered neither', async () => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    void window.projects.openProject(null, BLOG)
    void window.projects.openProject(null, SHOP)
    calls = []
    void openPipelineOf(SHOP, SHOP)
    expect([useNavigation.getState().view, calls.length]).toEqual(['pipeline', 0])
  })

  it('is open for both when it was picked twice in a row', async () => {
    const window = await open()
    const both = [window.projects.openProject(null, BLOG), window.projects.openProject(null, BLOG)]
    const asked = of('projects.select', BLOG)
    await asked[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    await window.answerParts(BLOG)
    // Main has not answered the second one, and it is no other Project.
    expect(await both[0]).toBeUndefined()
    await asked[1]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    expect(await both[1]).toBeUndefined()
  })

  it('gives way to the Project on screen picked in the switcher before main has answered', async () => {
    const window = await open()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { openPipelineOf } = await import('../../src/renderer/pipeline/open')
    const { ProjectSwitcher } = await import('../../src/renderer/shell/ProjectSwitcher')
    render(<ProjectSwitcher />)
    const opening = openPipelineOf(BLOG, SHOP)
    fireEvent.click(screen.getByTestId('project-switcher'))
    fireEvent.click(screen.getAllByTestId('project-switcher-item').find((item) => item.dataset['project'] === SHOP)!)
    await of('projects.select', BLOG)[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    await of('projects.select', SHOP)[0]!.answer({ ok: true, value: state(SHOP, [SHOP, BLOG, DOCS]) })
    await opening
    expect(window.shown()).toMatch(/^shop /)
    expect(useNavigation.getState().view).toBe('canvas')
    expect(screen.getByTestId('project-switcher').textContent).toBe('shop')
    // Nothing is on its way: the Project on screen is picked without main.
    calls = []
    fireEvent.click(screen.getByTestId('project-switcher'))
    fireEvent.click(screen.getAllByTestId('project-switcher-item').find((item) => item.dataset['project'] === SHOP)!)
    expect(of('projects.select', SHOP)).toEqual([])
  })

  it('says nothing in the switcher once a pick there gave way', async () => {
    const window = await open()
    const { ProjectSwitcher } = await import('../../src/renderer/shell/ProjectSwitcher')
    render(<ProjectSwitcher />)
    fireEvent.click(screen.getByTestId('project-switcher'))
    fireEvent.click(screen.getAllByTestId('project-switcher-item').find((item) => item.dataset['project'] === BLOG)!)
    await of('projects.select', BLOG)[0]!.answer({ ok: true, value: state(BLOG, [SHOP, BLOG, DOCS]) })
    window.accept(SHOP)
    await tick(HOLD_MS)
    expect(screen.queryByTestId('project-switcher-failure')).toBeNull()
    expect(screen.getByTestId('project-switcher').textContent).toBe('All Projects')
  })

  it('is said only once it has lasted SIGN_MS, while clicks go nowhere from its first moment', async () => {
    const window = await open()
    const { ProjectSwitcher } = await import('../../src/renderer/shell/ProjectSwitcher')
    render(<ProjectSwitcher />)
    const button = screen.getByTestId('project-switcher')
    const signs = () => [button.textContent, button.getAttribute('aria-busy'), screen.getByTestId('project-switcher-opening').textContent, document.documentElement.dataset.openingProject]
    const none = ['All Projects', null, '', undefined]
    const work = () => {
      fireEvent.click(screen.getByTestId('work'))
      return ran.splice(0)
    }
    window.accept(BLOG)
    expect(signs()).toEqual(none)
    expect(work()).toEqual([])
    await tick(SIGN_MS - 1)
    expect(signs()).toEqual(none)
    expect(work()).toEqual([])
    // Another pick before the sign: its own time.
    window.accept(DOCS)
    await tick(SIGN_MS - 1)
    expect(signs()).toEqual(none)
    await tick(1)
    expect(signs()).toEqual(['Opening docs…', 'true', 'Opening docs…', DOCS])
    expect(work()).toEqual([])
    // Another pick after it: the sign does not go and come back.
    window.accept(BLOG)
    expect(signs()).toEqual(['Opening blog…', 'true', 'Opening blog…', BLOG])
    window.accept(SHOP)
    expect(signs()).toEqual(none)
    expect(work()).toEqual(['work'])

    // One read sooner is never said to be opening.
    window.accept(BLOG)
    await tick(SIGN_MS - 1)
    await window.answerParts(BLOG)
    expect(window.shown()).toBe('blog read')
    await tick(HOLD_MS)
    expect(signs()).toEqual(none)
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
    expect(marked()).toEqual([BLOG])
    await tick(SIGN_MS)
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
