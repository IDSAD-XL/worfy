// The window comes back to a Project it has shown (worfy-polish ticket 506): before main has answered anything of this
// visit, the conversation of the Orchestrator, the Epics, the Pipeline and the Sessions of the sidebar and the section
// In work show what they showed last, with no «Starting the Orchestrator…» and no «Reading epics…» between; the fresh
// answers take their place. The views, the stores and the Project list are the real ones, over a fake bridge.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import { CLAUDE_CAPABILITIES } from '../../src/shared/vendors/capabilities'
import type { Ticket } from '../../src/shared/workflow/types'

const NAMES = ['shop', 'blog'] as const
type Name = (typeof NAMES)[number]
const idOf = (name: string) => `${name}-0000000a`
const rootOf = (name: string) => `/repos/${name}`
const SESSION: Record<Name, string> = { shop: 'aaaaaaaa-0000-4000-8000-000000000001', blog: 'bbbbbbbb-0000-4000-8000-000000000002' }

const ticketOf = (name: string, num: number, title: string): Ticket => ({
  epic: `${name}-epic`,
  num,
  slug: `t${num}`,
  title,
  statusRaw: 'work',
  state: 'work',
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
})

/** What main has of each Project; a test changes it between two visits. */
let said: Record<Name, string[]>
let titles: Record<Name, string>
let habits: Record<Name, string[]>
let holding: boolean
let held: (() => void)[]
let calls: { channel: string; input: Record<string, unknown> }[]
let refuseOrchestrator: boolean
let revision: number

function answerOf(channel: string, input: Record<string, unknown>): unknown {
  const name = NAMES.find((each) => Object.values(input).some((value) => value === idOf(each) || value === rootOf(each) || value === `orch-${each}`))
  if (channel === 'appSettings.get') return { ...defaultAppSettings(), revision: 1 }
  // Of the Orchestrators' Sessions: what the bar under the input field shows.
  if (channel === 'agent.capabilities') return CLAUDE_CAPABILITIES
  if (channel === 'agent.models') return { models: [{ value: null, displayName: 'Default (recommended)', efforts: ['low', 'high'] }] }
  if (channel === 'agent.controls') return { settings: { model: null, effort: 'high', permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false }, quietSince: null }
  if (channel === 'agent.mcp') return { servers: [{ name: 'worfy-canvas', status: 'connected', tools: 3, error: null, source: 'worfy', sourceWord: null, actions: [] }] }
  if (name === undefined) return undefined
  const projectId = idOf(name)
  switch (channel) {
    case 'workflow.open':
      return { root: rootOf(name), epics: [{ epic: `${name}-epic`, hasSpec: true, hasMap: false, title: null }], tickets: [ticketOf(name, 1, titles[name])], error: null, branchErrors: [] }
    case 'pipeline.get':
      return {
        root: rootOf(name),
        pipeline: [{ id: 'implementing', kind: 'implementing', title: 'Implementing' }],
        tickets: [{ epic: `${name}-epic`, num: 1, slug: 't1', stage: 'implementing', kind: 'implementing', enteredAt: '2026-12-27T08:00:00.000Z', waits: null, blocked: null }],
        error: null,
      }
    case 'claudeHome.sessions':
      return { live: [{ pid: 7, sessionId: `${name}-terminal`, cwd: rootOf(name), status: 'busy', entrypoint: 'cli', name: `talk in ${name}` }], history: [] }
    case 'claudeHome.transcript':
      return { found: true, events: said[name].map((text, index) => ({ type: 'text', text, messageId: `m${index}`, parentToolUseId: null, synthetic: false })), reset: false, more: false, cursor: { offset: said[name].length, fileId: 'f' }, earlier: 0, offsets: said[name].map((_, index) => index) }
    case 'layout.get':
      return {
        projectId,
        layout: { nodes: [{ id: `orch-${name}`, kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: { sessionId: SESSION[name] } }], viewport: { x: 0, y: 0, zoom: 1 } },
        revision: 1,
      }
    case 'orchestrator.view':
      return { view: answerOf('orchestrator.open', input) }
    case 'orchestrator.open':
      return { projectId, nodeId: `orch-${name}`, sessionId: SESSION[name], state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 }
    case 'habits.list':
      return { habits: habits[name].map((text, index) => ({ id: `h${index}`, text, enabled: true, scope: 'project', source: 'typed', createdAt: '2026-12-27T08:00:00.000Z' })) }
    case 'results.get':
      return { projectId, results: [] }
    case 'asks.get':
      return { projectId, revision: 1, asks: [] }
    default:
      return undefined
  }
}

beforeEach(() => {
  vi.resetModules()
  // The sidebar shows the open Project alone: under «All» it holds the copies of every Project all the time.
  localStorage.setItem('worfy.sidebar.scope', 'project')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  said = { shop: ['The cart is built'], blog: ['The feed is built'] }
  titles = { shop: 'Count the cart', blog: 'Sort the feed' }
  habits = { shop: ['Go on without asking.', 'Install what is missing.'], blog: ['Write short.'] }
  holding = false
  held = []
  calls = []
  refuseOrchestrator = false
  revision = 0
  document.documentElement.dataset.platform = 'mac'
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, given: unknown) => {
      const input = (given ?? {}) as Record<string, unknown>
      calls.push({ channel, input })
      const answer = () => {
        if (channel === 'orchestrator.open' && refuseOrchestrator) return { ok: false, error: 'Claude Code was not found on PATH' }
        const value = answerOf(channel, input)
        return value === undefined ? { ok: false, error: `no ${channel} here` } : { ok: true, value }
      }
      return holding ? new Promise((resolve) => held.push(() => resolve(answer()))) : Promise.resolve(answer())
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  delete document.documentElement.dataset.platform
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    for (let round = 0; round < 30; round += 1) await Promise.resolve()
  })

/** The Session view and the sidebar of the active Project. */
async function openWindow() {
  const projects = await import('../../src/renderer/projects/useProjects')
  const { setView } = await import('../../src/renderer/session/navigation')
  const { SessionView } = await import('../../src/renderer/session/SessionView')
  const [epics, sessions, pipeline] = await Promise.all([
    import('../../src/renderer/shell/sidebar/EpicsSection'),
    import('../../src/renderer/shell/sidebar/SessionsSection'),
    import('../../src/renderer/shell/sidebar/PipelineSection'),
  ])
  const list = NAMES.map((name) => ({ id: idOf(name), name, path: rootOf(name), branch: 'main' }))
  const show = (name: Name) => act(() => projects.acceptProjectsState({ projects: list, activeId: idOf(name), revision: (revision += 1) } as never))
  show('shop')
  setView('session')
  function Window() {
    const active = projects.activeProject(projects.useProjects())
    return (
      <>
        <aside data-testid="sidebar">
          <sessions.default />
          <pipeline.default />
          <epics.default />
        </aside>
        <SessionView projectId={active?.id} projectName={active?.name} />
      </>
    )
  }
  render(<Window />)
  await settle()
  return { show }
}

const conversation = () => screen.queryByTestId('session-transcript')?.textContent ?? document.querySelector('.w-session')?.textContent ?? ''
const seen = () => ({
  epics: screen.queryAllByTestId('sidebar-epic').map((row) => row.getAttribute('data-epic')),
  pipeline: screen.queryAllByTestId('pipeline-row').map((row) => within(row).getByTestId('pipeline-ref').textContent),
  sessions: screen.queryAllByTestId('sidebar-session-name').map((row) => row.textContent),
  inWork: screen.queryAllByTestId('in-work-row').map((row) => row.textContent),
})

describe('the window comes back to a Project', () => {
  it('shows its conversation, Epics, Pipeline, Sessions and In work in the first frame, and then the fresh answers', async () => {
    const { show } = await openWindow()
    await waitFor(() => expect(conversation()).toContain('The cart is built'))
    await waitFor(() => expect(seen().inWork).toHaveLength(1))
    const before = seen()
    expect(before.epics).toEqual(['shop-epic'])
    expect(before.pipeline).toHaveLength(1)
    expect(before.sessions).toContain('talk in shop')

    show('blog')
    await settle()
    await waitFor(() => expect(conversation()).toContain('The feed is built'))
    expect(conversation()).not.toContain('The cart is built')

    said.shop = ['The cart is built', 'The cart is merged']
    titles.shop = 'Count the whole cart'
    holding = true
    show('shop')
    // Nothing of this visit has been answered.
    expect(held.length).toBeGreaterThan(0)
    expect(conversation()).toContain('The cart is built')
    expect(seen()).toEqual(before)
    expect(screen.queryByText('Starting the Orchestrator…')).toBeNull()
    expect(screen.queryByText('Reading epics…')).toBeNull()
    expect(document.body.textContent).not.toContain('feed')

    holding = false
    await act(async () => {
      for (const go of held) go()
      await Promise.resolve()
    })
    await settle()
    await waitFor(() => expect(conversation()).toContain('The cart is merged'))
    expect(seen().inWork[0]).toContain('Count the whole cart')
    expect(seen().epics).toEqual(before.epics)
  })

  it('draws the whole bar under the input field in the first frame as it was: no button gets another width later', async () => {
    /** The words of every item of the bar, and the pickers with every title and state; the ids Base UI makes anew are left out. */
    const bar = () => ({
      words: [...document.querySelectorAll('.w-composer__line > *')].map((item) => item.textContent),
      pickers: screen.getByTestId('pickers').outerHTML.replaceAll(/ (id|aria-controls|aria-labelledby|aria-describedby)="[^"]*"/g, ''),
    })
    const caption = (testId: string) => screen.getByTestId(testId).textContent
    const { show } = await openWindow()
    await waitFor(() => expect(caption('habits-chip')).toBe('Habits · 2'))
    await waitFor(() => expect(caption('picker-permissions')).toContain('Bypass permissions'))
    await waitFor(() => expect(caption('picker-effort')).toBe('Effort high'))
    await settle()
    const before = bar()
    show('blog')
    await waitFor(() => expect(caption('habits-chip')).toBe('Habits · 1'))
    await settle()

    holding = true
    show('shop')
    expect(held.length).toBeGreaterThan(0)
    expect(bar()).toEqual(before)

    holding = false
    await act(async () => held.forEach((go) => go()))
    await settle()
    expect(bar()).toEqual(before)
  })

  it('takes nothing of the Project before with it: no Ticket open in the panel, no find, no Sequence view', async () => {
    const { show } = await openWindow()
    show('blog')
    await settle()
    show('shop')
    await settle()

    // A Ticket of shop open in the panel: its actions are shop's.
    await waitFor(() => expect(seen().inWork).toHaveLength(1))
    fireEvent.click(screen.getByTestId('in-work-row'))
    expect(screen.getByTestId('project-panel-detail').textContent).toContain('Count the cart')
    show('blog')
    expect(screen.queryByTestId('project-panel-detail')).toBeNull()
    expect(document.body.textContent).not.toContain('Count the cart')
    expect(seen().inWork[0]).toContain('Sort the feed')
    await settle()
    expect(calls.filter(({ channel, input }) => channel === 'workflow.close' && input.root === rootOf('shop')).length).toBeGreaterThan(0)

    fireEvent.keyDown(window, { key: 'f', metaKey: true })
    expect(screen.queryByTestId('session-find')).not.toBeNull()
    show('shop')
    expect(screen.queryByTestId('session-find')).toBeNull()
    fireEvent.click(within(screen.getByTestId('session-mode')).getByRole('button', { name: /Sequence/ }))
    const sequence = () => document.querySelector('.w-seq, .w-seq__empty')
    expect(sequence()).not.toBeNull()
    show('blog')
    expect(sequence()).toBeNull()
    expect(conversation()).toContain('The feed is built')
  })

  it('says why main refused to start the Orchestrator, in place of the conversation it kept', async () => {
    const { show } = await openWindow()
    show('blog')
    await settle()
    refuseOrchestrator = true
    show('shop')
    expect(conversation()).toContain('The cart is built')
    await settle()
    expect((await screen.findByTestId('orchestrator-start-failed')).textContent).toContain('Claude Code was not found on PATH')
    expect(screen.queryByText('The cart is built')).toBeNull()
  })
})
