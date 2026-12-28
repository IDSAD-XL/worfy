// The group «Finished» in the sidebar's section Sessions, and a new Session that opens at once (worfy-polish ticket 553):
// SessionsSection.tsx and MessageInput.tsx over a fake bridge that keeps a Layout and carries out `archive` and `restore`,
// so an Archive, its undo and the toast's Undo change the rows as in the app. What main itself takes and refuses:
// test/contract/layout-archive.test.ts. No main process, no ~/.claude.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { HistorySession, LiveSession } from '../../src/shared/ipc/claude-home'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import type { LayoutNode, LayoutOpInput, LayoutState } from '../../src/shared/layout/types'
import { finishedSessions, lastRecordText, type FinishedInput } from '../../src/renderer/session/finished-sessions'

const A = 'alpha-0000000a'
const B = 'beta-0000000b'
const ROOT_A = '/repo/alpha'
const PROJECTS = {
  projects: [
    { id: A, name: 'alpha', path: ROOT_A, branch: 'main' },
    { id: B, name: 'beta', path: '/repo/beta', branch: 'main' },
  ],
  activeId: A,
  revision: 1,
}
const HOUR = 3_600_000
const DAY = 24 * HOUR
const HINT = 'Mini gives this Machine read-only access'

const ended = (sessionId: string, ago: number, over: Partial<HistorySession> = {}): HistorySession => {
  const at = Date.now() - ago
  return { sessionId, title: `Work ${sessionId}`, size: 1, modifiedAt: at, lastAt: new Date(at).toISOString(), live: false, ...over }
}
const node = (sessionId: string, over: Partial<LayoutNode> = {}, data: Record<string, unknown> = {}): LayoutNode => ({
  id: `n-${sessionId}`,
  kind: 'session',
  x: 0,
  y: 0,
  w: 300,
  h: 120,
  hidden: false,
  locked: false,
  pinned: false,
  tags: [],
  data: { origin: 'worfy', vendor: 'claude', sessionId, ...data },
  ...over,
})
const view = (sessionId: string, over: Partial<SessionNodeView>): SessionNodeView => ({
  projectId: A,
  nodeId: `n-${sessionId}`,
  vendor: 'claude',
  sessionId: `run-${sessionId}`,
  sdkSessionId: sessionId,
  state: 'idle',
  error: null,
  cwd: ROOT_A,
  model: null,
  version: 1,
  ...over,
})

describe('finishedSessions', () => {
  const rows = (input: Partial<FinishedInput>) => finishedSessions({ projectId: A, nodes: [], orchestrators: {}, sessionNodes: {}, live: [], history: [], now: Date.now(), ...input })

  it('takes the Sessions with a Node on the Canvas and no process, the one that wrote last first', () => {
    const found = rows({
      nodes: [
        { ...node('orch'), kind: 'orchestrator', data: {} },
        node('old'),
        node('timeless'),
        node('runs'),
        node('terminal'),
        node('new'),
        node('hidden', { hidden: true }),
        node('archived', { archived: { at: 1, rule: 'idle', batch: 'b' } }),
        node('none', {}, { sessionId: undefined }),
      ],
      sessionNodes: { 'n-runs': view('runs', {}) },
      live: [{ pid: 1, sessionId: 'terminal', cwd: ROOT_A, status: 'idle' }],
      history: [ended('old', 9 * DAY), ended('new', HOUR), ended('runs', 0), ended('terminal', 0), ended('hidden', 0), ended('archived', 0)],
    })
    expect(found.map((row) => row.sessionId)).toEqual(['new', 'old', 'timeless'])
    expect(found[0]).toMatchObject({ title: 'Work new', opens: { nodeId: 'n-new', projectId: A, external: { sessionId: 'new' } }, stays: null, blocked: null })
    expect(found[2]?.lastAt).toBeNull()
  })

  it('has no row before the live Sessions are read: any of them may run', () => {
    expect(rows({ nodes: [node('a')], live: undefined })).toEqual([])
  })

  it('leaves out a Codex thread of a terminal that changed a moment ago: it may still run', () => {
    const codex = { origin: 'external' as const, vendor: 'codex' }
    const nodes = [node('c1', {}, { origin: 'external', source: 'terminal', cwd: ROOT_A }), node('c2', {}, { origin: 'external', source: 'terminal', cwd: ROOT_A })]
    expect(rows({ nodes, history: [ended('c1', 60_000, codex), ended('c2', HOUR, codex)] }).map((row) => row.sessionId)).toEqual(['c2'])
  })

  it.each([
    ['kept', node('a', { keep: true }), undefined, true],
    ['pinned', node('a', { pinned: true }), undefined, true],
    ['Product Session', node('a', {}, { kind: 'product' }), undefined, false],
    ['interrupted', node('a'), view('a', { state: 'closed', restart: { at: 1, reason: 'worfy was updated' } }), false],
  ] as const)('says «%s» for a Session the automatic archive leaves', (word, kept, restarted, blocked) => {
    const [row] = rows({ nodes: [kept], sessionNodes: restarted === undefined ? {} : { 'n-a': restarted } })
    expect(row?.stays).toBe(word)
    expect(row?.blocked !== null).toBe(blocked)
  })

  it.each([
    [0, 'just now'],
    [5 * 60_000, '5 min ago'],
    [3 * HOUR, '3 h ago'],
    [DAY, '1 day ago'],
    [3 * DAY + HOUR, '3 days ago'],
  ])('%i ms after the last record: %s', (ago, text) => {
    expect(lastRecordText(1_000_000_000_000 - ago, 1_000_000_000_000)).toBe(text)
  })

  it('without a time it says so', () => {
    expect(lastRecordText(null, Date.now())).toBe('time unknown')
  })
})

/** The Layout main keeps of Project A. */
let layout: LayoutNode[]
let revision: number
let live: LiveSession[]
let history: HistorySession[]
let views: SessionNodeView[]
let listeners: { channel: string; handler: (payload: unknown) => void }[]
let asked: { channel: string; input: unknown }[]
/** main's answer to a channel, in place of the fake's own. */
let answers: Record<string, (input: never) => unknown>
/** What `layout.archiveCandidates` with `all` leaves out, as a queue that waits. */
let queued: Set<string>

const emit = (channel: string, payload: unknown): void => {
  for (const each of listeners) if (each.channel === channel) each.handler(payload)
}
const stateOf = (projectId: string): LayoutState => ({ projectId, layout: { nodes: projectId === A ? layout : [], viewport: { x: 0, y: 0, zoom: 1 } }, revision })
const archived = () => layout.filter((each) => each.archived != null).map((each) => each.data.sessionId)
const change = (op: LayoutOpInput, screenId: string | null): LayoutState => {
  if (op.op === 'archive') {
    const rules = new Map(op.nodes.map(({ id, rule }) => [id, rule]))
    layout = layout.map((each) => (rules.has(each.id) ? { ...each, archived: { at: Date.now(), rule: rules.get(each.id)!, batch: op.batch } } : each))
  } else if (op.op === 'restore') {
    const ids = new Set(op.ids)
    layout = layout.map((each) => (ids.has(each.id) ? { ...each, archived: null } : each))
  }
  revision += 1
  emit('layout.changed', { ...stateOf(A), screen: screenId, op })
  return stateOf(A)
}

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  layout = []
  revision = 1
  live = []
  history = []
  views = []
  listeners = []
  asked = []
  queued = new Set()
  answers = {
    'projects.list': () => PROJECTS,
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': ({ projectRoot }: { projectRoot: string }) => (projectRoot === ROOT_A ? { live, history } : { live: [], history: [] }),
    'claudeHome.live': ({ projectRoot }: { projectRoot: string }) => ({ live: projectRoot === ROOT_A ? live : [] }),
    'claudeHome.close': () => ({ closed: true }),
    'sessions.views': () => ({ views }),
    'layout.get': ({ projectId }: { projectId: string }) => stateOf(projectId),
    'layout.apply': ({ op, screen: from }: { op: LayoutOpInput; screen?: string }) => change(op, from ?? null),
    'layout.restoreBatch': ({ batch }: { batch: string }) => change({ op: 'restore', ids: layout.filter((each) => each.archived?.batch === batch).map((each) => each.id) }, null),
    'layout.archiveCandidates': () =>
      layout
        .filter((each) => each.archived == null && !each.pinned && each.keep !== true && !queued.has(each.id))
        .map((each) => ({ id: each.id, sessionId: String(each.data.sessionId), rule: 'idle' })),
    'browser.control.list': () => ({ controls: [] }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      if (answer === undefined) return { ok: false, error: `no ${channel}` }
      try {
        return { ok: true, value: await answer(input as never) }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
    on: (channel: string, handler: (payload: unknown) => void) => listeners.push({ channel, handler }),
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.doUnmock('../../src/renderer/projects/useProjects')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const put = (...all: LayoutNode[]): void => {
  layout.push(...all)
}
/** `count` finished Sessions, s1 the latest. */
const finished = (count: number): void => {
  for (let index = 1; index <= count; index += 1) {
    put(node(`s${index}`, { x: index * 400 }))
    history.push(ended(`s${index}`, index * DAY))
  }
}

async function draw(readOnly: string | null = null) {
  if (readOnly !== null)
    vi.doMock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
      useReadOnly: () => readOnly,
    }))
  const projects = await import('../../src/renderer/projects/useProjects')
  projects.acceptProjectsState(PROJECTS)
  const navigation = await import('../../src/renderer/session/navigation')
  const { installArchiveToasts } = await import('../../src/renderer/canvas/archive-toast')
  installArchiveToasts()
  const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
  const { default: SessionsSection } = await import('../../src/renderer/shell/sidebar/SessionsSection')
  render(
    <>
      <SessionsSection />
      <ToastRegion projectId={A} />
    </>,
  )
  await screen.findByTestId('sidebar-sessions-live')
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0))
  })
  return { projects, navigation }
}

const group = () => screen.queryByTestId('sidebar-finished')
const rows = () => screen.queryAllByTestId('sidebar-finished-session')
const names = () => rows().map((row) => row.dataset['sessionId'])
const archiveOf = (sessionId: string) => screen.getByRole('button', { name: `Archive Work ${sessionId}` })
const inactive = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true'
/** What the section says over its list; the toasts have an alert of their own. */
const said = async () => (await within(screen.getByRole('region', { name: 'Sessions' })).findByRole('alert')).textContent
const press = async (element: HTMLElement) => {
  element.focus()
  await act(async () => {
    fireEvent.click(element)
  })
}

describe('the group «Finished» of the sidebar', () => {
  it('lists the finished Sessions under the live ones and repeats none of those; «N live» does not count it', async () => {
    finished(2)
    put(node('t', { id: 'session:t', x: 2000 }, { origin: 'external', source: 'terminal', cwd: ROOT_A }))
    live = [{ pid: 1, sessionId: 't', cwd: ROOT_A, status: 'busy' }]
    history.push(ended('t', 0))
    await draw()
    expect(names()).toEqual(['s1', 's2'])
    expect(screen.getAllByTestId('sidebar-session').map((row) => row.dataset['sessionId'])).toEqual(['t'])
    expect(screen.getByTestId('sidebar-sessions-live').textContent).toBe('1 live')
    expect(within(group()!).getByRole('heading', { level: 3 }).textContent).toBe('Finished · 2')
    expect(rows()[1]!.textContent).toBe('Work s22 days ago')
    expect(screen.getByTestId('sidebar-session').compareDocumentPosition(group()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a Session that has just ended stands first with the time it wrote last, not with the one read as the Project opened', async () => {
    finished(6)
    put(node('t', { id: 'session:t', x: 4000 }, { origin: 'external', source: 'terminal', cwd: ROOT_A }))
    live = [{ pid: 1, sessionId: 't', cwd: ROOT_A, status: 'busy' }]
    // Resumed a moment ago: its last record is still the one of nine days ago when the window reads the history.
    history.push(ended('t', 9 * DAY))
    await draw()
    expect(names()).toEqual(['s1', 's2', 's3', 's4', 's5'])
    history = [...history.filter((each) => each.sessionId !== 't'), ended('t', 0)]
    live = []
    await act(async () => emit('claudeHome.livePushed', { projectRoot: ROOT_A, version: 1, result: { ok: true, value: { live } } }))
    await waitFor(() => expect(names()).toEqual(['t', 's1', 's2', 's3', 's4']))
    expect(rows()[0]!.textContent).toBe('Work tjust now')
  })

  it('is not there with nothing finished', async () => {
    await draw()
    expect(group()).toBeNull()
  })

  it('shows five and «Show N more»', async () => {
    finished(7)
    await draw()
    expect(names()).toEqual(['s1', 's2', 's3', 's4', 's5'])
    const more = screen.getByRole('button', { name: 'Show 2 more' })
    await press(more)
    expect(names()).toHaveLength(7)
    await press(screen.getByRole('button', { name: 'Show fewer' }))
    expect(names()).toHaveLength(5)
  })

  it('a click opens the Session, as on a live row: in the Session view there, on the Canvas at its Node', async () => {
    finished(1)
    const { navigation } = await draw()
    act(() => navigation.setView('session'))
    await press(rows()[0]!)
    await waitFor(() => expect(navigation.useNavigation.getState().opened[A]).toEqual({ nodeId: 'n-s1', projectId: A, external: { sessionId: 's1' } }))
    act(() => navigation.setView('pipeline'))
    await press(rows()[0]!)
    await waitFor(() => expect(navigation.useNavigation.getState().view).toBe('canvas'))
  })

  it('while another Project is being opened, a click chooses this one again', async () => {
    finished(1)
    const { navigation } = await draw()
    const { startPick } = await import('../../src/renderer/projects/switch-hold')
    act(() => navigation.setView('session'))
    startPick(B, new Promise(() => undefined))
    answers['projects.select'] = () => PROJECTS
    await press(rows()[0]!)
    await waitFor(() => expect(asked.filter((each) => each.channel === 'projects.select').map((each) => each.input)).toEqual([{ id: A }]))
  })

  it('Archive on a row takes that Node alone, as one step ⌘Z brings back, and the focus goes to the next row', async () => {
    finished(3)
    await draw()
    const button = archiveOf('s2')
    expect(button.closest('[data-testid="sidebar-finished-session"]')).toBeNull()
    expect(button.getAttribute('data-kit-hint')).toBe('Archive: it leaves the Canvas, nothing is deleted')
    await press(button)
    await waitFor(() => expect(names()).toEqual(['s1', 's3']))
    expect(archived()).toEqual(['s2'])
    expect(document.activeElement).toBe(archiveOf('s3'))
    expect(screen.queryByTestId('archive-toast')).toBeNull()

    const { historyOf } = await import('../../src/renderer/canvas/history')
    expect(historyOf(A).size).toBe(1)
    await act(async () => {
      await historyOf(A).undo()
    })
    expect(names()).toEqual(['s1', 's2', 's3'])

    // The last row's Archive goes to the one before it, and the last of all to History.
    await press(archiveOf('s3'))
    await waitFor(() => expect(document.activeElement).toBe(archiveOf('s2')))
    await press(archiveOf('s2'))
    await waitFor(() => expect(document.activeElement).toBe(archiveOf('s1')))
    await press(archiveOf('s1'))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('sidebar-history')))
    expect(group()).toBeNull()
  })

  it('a focus the person took elsewhere meanwhile stays there', async () => {
    finished(2)
    await draw()
    let answer: () => void = () => undefined
    const waiting = new Promise<void>((done) => (answer = done))
    const apply = answers['layout.apply']!
    answers['layout.apply'] = (input) => waiting.then(() => apply(input))
    await press(archiveOf('s1'))
    screen.getByTestId('sidebar-new-session').focus()
    await act(async () => {
      answer()
    })
    await waitFor(() => expect(names()).toEqual(['s2']))
    expect(document.activeElement).toBe(screen.getByTestId('sidebar-new-session'))
  })

  it('Archive of a second row pressed before main has answered the first goes too; a second press of one row asks once', async () => {
    finished(3)
    await draw()
    let answer: () => void = () => undefined
    const wait = new Promise<void>((done) => (answer = done))
    const apply = answers['layout.apply']!
    answers['layout.apply'] = (input) => wait.then(() => apply(input))
    await press(archiveOf('s1'))
    await press(archiveOf('s1'))
    await press(archiveOf('s2'))
    await act(async () => {
      answer()
    })
    await waitFor(() => expect(names()).toEqual(['s3']))
    expect(asked.filter((each) => each.channel === 'layout.apply')).toHaveLength(2)
    expect(document.activeElement).toBe(archiveOf('s3'))
  })

  it("main's refusal is said in the section, and the row stays with the focus", async () => {
    finished(1)
    await draw()
    answers['layout.apply'] = () => {
      throw new Error('nothing to archive: the Sessions are kept, pinned, archived already or running')
    }
    await press(archiveOf('s1'))
    expect(await said()).toContain('nothing to archive')
    expect(names()).toEqual(['s1'])
    expect(document.activeElement).toBe(archiveOf('s1'))
  })

  it('a row the automatic archive leaves says why; Archive is inactive with the reason for a kept and a pinned one, and takes the others', async () => {
    put(node('kept', { keep: true }), node('pinned', { x: 400, pinned: true }), node('product', { x: 800 }, { kind: 'product' }), node('cut', { x: 1200 }))
    history = [ended('kept', DAY), ended('pinned', 2 * DAY), ended('product', 3 * DAY), ended('cut', 4 * DAY)]
    views = [view('cut', { state: 'closed', restart: { at: 1, reason: 'worfy was updated' } })]
    await draw()
    expect(rows().map((row) => within(row).getByTestId('sidebar-finished-stays').textContent)).toEqual(['kept', 'pinned', 'Product Session', 'interrupted'])
    expect(['kept', 'pinned', 'product', 'cut'].map((id) => inactive(archiveOf(id)))).toEqual([true, true, false, false])
    expect(archiveOf('kept').getAttribute('data-kit-hint')).toMatch(/^Kept on the Canvas/)
    expect(archiveOf('pinned').getAttribute('data-kit-hint')).toMatch(/^Pinned to the screen/)
    await press(archiveOf('kept'))
    expect(archived()).toEqual([])
    await press(archiveOf('cut'))
    await press(archiveOf('product'))
    await waitFor(() => expect(names()).toEqual(['kept', 'pinned']))
    // Nothing is left for «Archive all».
    expect(inactive(screen.getByTestId('sidebar-archive-all'))).toBe(true)
  })

  it('«Archive all» takes every one that can go, the rows not shown too, as one step with a toast; Undo brings them back', async () => {
    finished(7)
    put(node('kept', { x: 8000, keep: true }), node('queued', { x: 8400 }))
    queued.add('n-queued')
    await draw()
    await press(screen.getByTestId('sidebar-archive-all'))
    await waitFor(() => expect(names().sort()).toEqual(['kept', 'queued']))
    expect(asked.filter((each) => each.channel === 'layout.archiveCandidates').map((each) => each.input)).toEqual([{ projectId: A, all: true }])
    expect(archived()).toHaveLength(7)
    const { historyOf } = await import('../../src/renderer/canvas/history')
    expect(historyOf(A).size).toBe(1)
    const toast = await screen.findByTestId('archive-toast')
    expect(toast.textContent).toContain('Archived 7 finished sessions')
    await press(within(toast).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(archived()).toEqual([]))
    // The step is gone with it: ⌘Z does not meet it again.
    expect(historyOf(A).size).toBe(0)
    expect(asked.some((each) => each.channel === 'layout.restoreBatch')).toBe(false)
    await waitFor(() => expect(screen.queryByTestId('archive-toast')).toBeNull())
  })

  it('a refused Undo of the toast says why and leaves the step to ⌘Z', async () => {
    finished(2)
    await draw()
    await press(screen.getByTestId('sidebar-archive-all'))
    const toast = await screen.findByTestId('archive-toast')
    const apply = answers['layout.apply']!
    answers['layout.apply'] = () => {
      throw new Error('the disk is full')
    }
    await press(within(toast).getByRole('button', { name: 'Undo' }))
    await screen.findByText(/Could not undo the archive: .*the disk is full/)
    answers['layout.apply'] = apply
    const { historyOf } = await import('../../src/renderer/canvas/history')
    await act(async () => {
      expect(await historyOf(A).undo()).toBe(true)
    })
    expect(archived()).toEqual([])
  })

  it('Undo of the toast asks main for the batch once another screen has changed one of its Nodes', async () => {
    finished(2)
    await draw()
    await press(screen.getByTestId('sidebar-archive-all'))
    const toast = await screen.findByTestId('archive-toast')
    act(() => void change({ op: 'restore', ids: ['n-s1'] }, 'another-screen'))
    await press(within(toast).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(archived()).toEqual([]))
    expect(asked.some((each) => each.channel === 'layout.restoreBatch')).toBe(true)
  })

  it('«Archive all» takes only what the group lists: a Codex thread that may still run stays', async () => {
    finished(1)
    put(node('codex', { x: 800 }, { origin: 'external', source: 'terminal', cwd: ROOT_A }))
    history.push(ended('codex', 60_000, { vendor: 'codex', origin: 'external' }))
    await draw()
    expect(names()).toEqual(['s1'])
    await press(screen.getByTestId('sidebar-archive-all'))
    await screen.findByTestId('archive-toast')
    expect(archived()).toEqual(['s1'])
  })

  it('«Archive all» says that nothing went when main takes none of them, and names no reason it does not know', async () => {
    finished(1)
    queued.add('n-s1')
    await draw()
    await press(screen.getByTestId('sidebar-archive-all'))
    const text = await said()
    expect(text).toMatch(/^Nothing was archived/)
    expect(text).not.toMatch(/kept|pinned|running|waiting/)
    expect(archived()).toEqual([])
  })

  it('on a read-only screen every Archive is inactive with the usual reason, and a click opens the Session still', async () => {
    finished(1)
    await draw(HINT)
    for (const button of [archiveOf('s1'), screen.getByTestId('sidebar-archive-all')]) {
      expect(inactive(button)).toBe(true)
      expect(button.getAttribute('data-kit-hint')).toBe(HINT)
      await press(button)
    }
    expect(archived()).toEqual([])
    expect(inactive(rows()[0]!)).toBe(false)
  })

  it('another Project under «All Projects» has no such group', async () => {
    finished(1)
    answers['projectPulse.get'] = () => ({ projects: [{ projectId: B, live: [{ pid: 9, sessionId: 'b1', cwd: '/repo/beta', status: 'idle' }], busy: 0 }] })
    await draw()
    const parts = await waitFor(() => {
      const found = screen.getAllByTestId('sidebar-sessions-project')
      expect(found).toHaveLength(2)
      return found
    })
    expect(parts.map((part) => within(part).queryAllByTestId('sidebar-finished').length)).toEqual([1, 0])
  })
})

describe('«New session» opens the Session at once', () => {
  const start = () => press(screen.getByTestId('sidebar-new-session'))

  it('the Session view shows it, not the Canvas, and its field is asked for the focus', async () => {
    answers['sessions.new'] = () => ({ nodeId: 'n-new' })
    const { navigation } = await draw()
    await start()
    await waitFor(() => expect(navigation.useNavigation.getState().view).toBe('session'))
    expect(navigation.useNavigation.getState().opened[A]).toEqual({ nodeId: 'n-new', projectId: A })
    const { takeFieldFocus } = await import('../../src/renderer/session/field-focus')
    expect(takeFieldFocus('n-other')).toBe(false)
    expect(takeFieldFocus('n-new')).toBe(true)
  })

  it('a refusal is said in the section and changes no view', async () => {
    answers['sessions.new'] = () => {
      throw new Error('Codex is not signed in')
    }
    const { navigation } = await draw()
    await start()
    expect(await said()).toBe('Codex is not signed in')
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'canvas', opened: {} })
  })

  it('a person who went to another Project before main answered is not taken back', async () => {
    let answer: (value: unknown) => void = () => undefined
    answers['sessions.new'] = () => new Promise((done) => (answer = done))
    const { navigation, projects } = await draw()
    await start()
    act(() => projects.acceptProjectsState({ ...PROJECTS, activeId: B, revision: 2 }))
    await act(async () => {
      answer({ nodeId: 'n-new' })
    })
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'canvas', opened: {} })
  })

  it('nor one whose pick of another Project main has not answered yet', async () => {
    let answer: (value: unknown) => void = () => undefined
    answers['sessions.new'] = () => new Promise((done) => (answer = done))
    const { navigation } = await draw()
    const { startPick } = await import('../../src/renderer/projects/switch-hold')
    await start()
    startPick(B, new Promise(() => undefined))
    await act(async () => {
      answer({ nodeId: 'n-new' })
    })
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'canvas', opened: {} })
  })

  it('the field takes the focus once a Session runs behind it, and only the first time', async () => {
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    const { askFieldFocus } = await import('../../src/renderer/session/field-focus')
    const field = (sessionId: string | null) => <MessageInput nodeId="n-new" sessionId={sessionId} busy={false} history={[]} recipient="Session" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />
    askFieldFocus('n-new', null)
    const drawn = render(field(null))
    const box = screen.getByRole('textbox', { name: 'Message Session' })
    expect(document.activeElement).not.toBe(box)
    drawn.rerender(field('s'))
    expect(document.activeElement).toBe(box)
    box.blur()
    drawn.rerender(field(null))
    drawn.rerender(field('s'))
    expect(document.activeElement).not.toBe(box)
  })

  it('the field leaves the focus in a dialog opened after the click, and takes it from the palette the Session was asked in', async () => {
    answers['sessions.new'] = () => ({ nodeId: 'n-new' })
    const { MessageInput } = await import('../../src/renderer/session/MessageInput')
    const { startNewSession } = await import('../../src/renderer/session/new-session')
    const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
    acceptProjectsState(PROJECTS)
    const page = (sessionId: string | null) => (
      <>
        <div role="dialog" aria-label="Command palette">
          <input aria-label="Search" />
        </div>
        <MessageInput nodeId="n-new" sessionId={sessionId} busy={false} history={[]} recipient="Session" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />
      </>
    )
    const drawn = render(page(null))
    const box = screen.getByRole('textbox', { name: 'Message Session' })
    const search = screen.getByRole('textbox', { name: 'Search' })
    await act(async () => void (await startNewSession({ projectId: A })))
    search.focus()
    drawn.rerender(page('s'))
    expect(document.activeElement).toBe(search)
    // Closed again: the field does not jump in later.
    search.blur()
    drawn.rerender(page(null))
    drawn.rerender(page('s'))
    expect(document.activeElement).not.toBe(box)

    drawn.rerender(page(null))
    search.focus()
    await act(async () => void (await startNewSession({ projectId: A })))
    drawn.rerender(page('s'))
    expect(document.activeElement).toBe(box)
  })
})
