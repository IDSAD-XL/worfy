import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { GateQueueView } from '../../src/shared/ipc/gate-queue'
import type { PrInboxRow, PrInboxSnapshot } from '../../src/shared/ipc/pr-inbox'
import { defaultActionTemplates } from '../../src/shared/projects/action-templates'
import type { LayoutNode, LayoutOpInput } from '../../src/shared/layout/types'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { CommandPalette, PaletteBody } from '../../src/renderer/palette/CommandPalette'
import { buildCommands, forQuery, type CommandContext } from '../../src/renderer/palette/commands'
import { useArrangeByEpicRequests } from '../../src/renderer/canvas/arrange-by-epic-command'
import { requestRepack, useRepackRequests } from '../../src/renderer/canvas/sources/epics'
import { rankItems } from '../../src/renderer/find/search-index'
import { epicNodeId, ticketNodeId } from '../../src/shared/layout/derived'
import { useCanvasRequests } from '../../src/renderer/find/canvas-requests'
import { takeFieldFocus } from '../../src/renderer/session/field-focus'
import { setView, useNavigation } from '../../src/renderer/session/navigation'
import { useFirstRun } from '../../src/renderer/shell/first-run-store'
import { useSettingsSearch, useSettingsWindow } from '../../src/renderer/settings/settings-window'
import { MachineDialogs } from '../../src/renderer/machines/MachineDialogs'
import { acceptLinkState } from '../../src/renderer/machines/useMachines'
import type { LinkedMachineView, LinkState } from '../../src/shared/ipc/link'
import { updateSnapshotSchema, type UpdateSnapshot } from '../../src/shared/ipc/update'
import { INSTALL_REFUSED_KEY, useUpdateStore } from '../../src/renderer/update/store'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { useGuide } from '../../src/renderer/guide/store'
import { GUIDE_TOPICS, shownTopics } from '../../src/renderer/guide/registry'
import { useShortcutsWindow } from '../../src/renderer/shortcuts/shortcuts-window'
import { resetWorkTrack, runsTabOf, setRunsTab, useWorkTrack } from '../../src/renderer/work-track/store'
import { closeLibrary, useLibrary } from '../../src/renderer/results/library-store'

// The Run history screen is ticket 18's (flight-recorder/open.ts): the palette only asks it (worfy-flight-recorder/20).
const openRunHistory = vi.hoisted(() => vi.fn<(projectId: string, run?: string, epic?: string) => Promise<void>>(() => Promise.resolve()))
vi.mock('../../src/renderer/flight-recorder/open', () => ({ openRunHistory }))

function ticket(num: number, state: Ticket['state'], blockedNums: number[] = []): Ticket {
  return {
    epic: 'e',
    num,
    slug: `t${num}`,
    title: `${String(num).padStart(2, '0')} — Ticket ${num}`,
    statusRaw: state,
    state,
    blockedRaw: blockedNums.join(', ') || null,
    blockedNums,
    blockedParsed: true,
    files: [],
    filesListed: true,
    fromBranch: null,
  }
}

function node(id: string, kind: string, over: Partial<LayoutNode> = {}): LayoutNode {
  return { id, kind, x: 0, y: 0, w: 100, h: 100, hidden: false, locked: false, pinned: false, tags: [], data: {}, ...over }
}

let lastRevision = 1
/** The stores of the Layouts and of the Machines outlive a test and drop an older revision: each state is newer than any before it, in a repeat too. */
const newRevision = (): number => (lastRevision += 1)

const project = { id: 'p1', name: 'one', path: '/repo/one', branch: 'main' }

function context(over: Partial<CommandContext> = {}): CommandContext {
  const model: WorkflowModel = {
    root: '/repo/one',
    epics: [
      { epic: 'e', hasSpec: true, hasMap: false, title: 'Epic E' },
      { epic: 'finished', hasSpec: true, hasMap: false, title: null },
    ],
    tickets: [ticket(1, 'done'), ticket(7, 'open', [1]), ticket(8, 'open', [9]), ticket(9, 'work'), { ...ticket(2, 'done'), epic: 'finished' }],
    error: null,
    branchErrors: [],
  }
  return {
    project,
    projects: [project, { id: 'p2', name: 'two', path: '/repo/two', branch: null }],
    view: 'canvas',
    model,
    layoutNodes: [node('n1', 'note', { tags: ['plan'], data: { text: 'Plan' } }), node('c1', 'card'), node('s1', 'session', { data: { origin: 'worfy', sessionId: 'abcdef1234' } }), node('a1', 'binding-anchor')],
    history: [{ sessionId: 'abcdef1234', title: 'Fix the gate', size: 10, modifiedAt: 0, live: false }],
    adrs: [{ path: 'docs/adr/0002-view.md', number: '0002', title: 'worfy is a view', status: 'принят', version: 'v1' }],
    tagFilter: null,
    createItems: [{ label: 'New terminal', kind: 'terminal' }],
    ...over,
  }
}

const ids = (ctx: CommandContext) => buildCommands(ctx).map((command) => command.id)

describe('palette commands', () => {
  it('offers Ship ticket for the Tickets that have the button, with the Ticket and every Ticket for the check', () => {
    const commands = buildCommands(context())
    const ship = commands.filter((command) => command.gate?.kind === 'ship-ticket')
    expect(ship.map((command) => command.id)).toEqual(['ship-ticket:e/07', 'ship-ticket:e/08'])
    const gate = ship[1]!.gate
    expect(gate?.kind === 'ship-ticket' && gate.ticket.num).toBe(8)
    expect(gate?.kind === 'ship-ticket' && gate.tickets).toHaveLength(5)
    expect(gate?.projectId).toBe('p1')
  })

  it('offers Run wave for Epics that are not all done', () => {
    expect(ids(context()).filter((id) => id.startsWith('run-wave:'))).toEqual(['run-wave:e'])
  })

  it('offers "Open code story" for an Epic with its story.md and a Ticket with the story of its PR, none without (worfy-code-stories/10)', async () => {
    const plain = context()
    expect(ids(plain).filter((id) => id.startsWith('code-story:'))).toEqual([])
    const model = plain.model!
    const withStories: WorkflowModel = {
      ...model,
      epics: [
        { ...model.epics[0]!, stories: [{ kind: 'epic', path: 'e/story.md', ticket: null, version: 'v1' }, { kind: 'pr', path: 'e/stories/07-t7.md', ticket: '07', version: 'v2' }] },
        // A PR story alone gives its Ticket the command, not the Epic.
        { ...model.epics[1]!, stories: [{ kind: 'pr', path: 'finished/stories/02-t2.md', ticket: '02', version: 'v3' }] },
      ],
    }
    const commands = buildCommands(context({ model: withStories })).filter((command) => command.id.startsWith('code-story:'))
    expect(commands.map((command) => [command.id, command.title, command.detail])).toEqual([
      ['code-story:e', 'Open code story', 'Epic e'],
      ['code-story:e/07', 'Open code story', 'e/07 — 07 — Ticket 7'],
      ['code-story:finished/02', 'Open code story', 'finished/02 — 02 — Ticket 2'],
    ])
    // Found by the Epic or the Ticket; a read only, so a read-only screen keeps it active.
    expect(rankItems(buildCommands(context({ model: withStories })), 'code story e/07')[0]?.id).toBe('code-story:e/07')
    expect(buildCommands(context({ model: withStories, readOnly: 'Read-only' })).find((command) => command.id === 'code-story:e')?.readOnly).toBeUndefined()
    // Picking it reads the file through main, as the buttons do.
    const asked: { channel: string; input: unknown }[] = []
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve({ ok: true, value: { ok: false, reason: 'e/story.md does not exist in the main branch' } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    onTestFinished(() => {
      delete globals.worfy
    })
    expect(await commands[0]!.run()).toBe('e/story.md does not exist in the main branch')
    expect(asked).toEqual([{ channel: 'stories.read', input: { projectId: 'p1', path: 'e/story.md' } }])
  })

  it('offers "Open changes" for a Ticket with a branch or in work, none without (worfy-changes-view/03)', () => {
    const base = context()
    const model = { ...base.model!, tickets: base.model!.tickets.map((each) => (each.num === 7 ? { ...each, branch: 'feature/cart' } : each.num === 8 ? { ...each, fromBranch: 'e/08' } : each)) }
    const rows = buildCommands({ ...base, model }).filter((command) => command.title === 'Open changes')
    expect(rows.map((command) => [command.id, command.group, command.detail])).toEqual([
      ['changes:e/07', 'Action', 'e/07 — 07 — Ticket 7'],
      ['changes:e/08', 'Action', 'e/08 — 08 — Ticket 8'],
      ['changes:e/09', 'Action', 'e/09 — 09 — Ticket 9'],
    ])
    expect(rankItems(buildCommands({ ...base, model }), 'open changes e/07')[0]?.id).toBe('changes:e/07')
    // The view only reads git and changes no Layout: a read-only screen keeps every row active (worfy-changes-view/08).
    const readOnly = buildCommands({ ...base, model, readOnly: 'Read-only' })
    expect(readOnly.filter((command) => command.title === 'Open changes').map((command) => command.readOnly)).toEqual([undefined, undefined, undefined])
  })

  it('"Open changes" opens the Changes view of the Ticket over the window, with no operation of the Layout (worfy-changes-view/08)', async () => {
    const { useChangesView } = await import('../../src/renderer/changes/open')
    const asked: { channel: string; input: unknown }[] = []
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    onTestFinished(() => {
      delete globals.worfy
    })
    setView('session')
    const focusBefore = useCanvasRequests.getState().focus
    const row = buildCommands(context({ layoutNodes: [node('ch9', 'changes', { data: { ticket: { epic: 'e', num: 9 } } })] })).find((command) => command.id === 'changes:e/09')!
    expect(await row.run()).toBeUndefined()
    expect(useNavigation.getState().view).toBe('changes')
    expect(useChangesView.getState()).toMatchObject({ projectId: 'p1', subject: { epic: 'e', num: 9 }, back: 'canvas' })
    // Nothing on the Canvas: no Node made, shown or centred on.
    expect(asked).toEqual([])
    expect(useCanvasRequests.getState().focus).toBe(focusBefore)
  })

  it('goes to Epics, Tickets, Sessions, Cards, Nodes and ADRs, but not to anchors', () => {
    const all = ids(context())
    expect(all).toEqual(expect.arrayContaining(['epic:e', 'ticket:e/07', 'node:s1', 'node:c1', 'node:n1', 'adr:docs/adr/0002-view.md']))
    expect(all).not.toContain('node:a1')
    const session = buildCommands(context()).find((command) => command.id === 'node:s1')
    expect(session?.title).toBe('Fix the gate')
  })

  it('has "Orchestrator" in Go to with a Project, found by "orchestrator" and "go to orchestrator", and picking it opens its Session view (worfy-polish/25)', async () => {
    const withNode = context({ layoutNodes: [node('o1', 'orchestrator', { data: { sessionId: 'feedbeef00' } })] })
    const row = buildCommands(withNode).find((command) => command.id === 'go-to:orchestrator')
    expect(row).toMatchObject({ group: 'Go to', title: 'Orchestrator', detail: 'Session view' })
    expect(rankItems(buildCommands(withNode), 'orchestrator')[0]?.id).toBe('go-to:orchestrator')
    expect(rankItems(buildCommands(withNode), 'go to orchestrator')[0]?.id).toBe('go-to:orchestrator')
    // The Orchestrator Node's own row, which centers the Canvas on it, stays.
    expect(ids(withNode)).toContain('node:o1')
    // From a Subagent's window over the Canvas: the Session view, with nothing opened — the active Project's Orchestrator.
    useNavigation.setState({ view: 'canvas', opened: { p1: { nodeId: 'o1', projectId: 'p1', external: { sessionId: 'feedbeef00', agentId: 'a1' } } } })
    // It also asks main to open the Orchestrator, which starts one that does not run.
    const asked: { channel: string; input: unknown }[] = []
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve({ ok: true, value: {} })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    onTestFinished(() => {
      delete globals.worfy
    })
    expect(await row!.run()).toBeUndefined()
    expect(useNavigation.getState()).toEqual({ view: 'session', opened: {}, offCanvas: {} })
    expect(asked).toEqual([{ channel: 'orchestrator.open', input: { projectId: 'p1' } }])
  })

  it('has the Orchestrator row with no Orchestrator Node too, and none without a Project', () => {
    expect(ids(context())).toContain('go-to:orchestrator')
    expect(ids(context({ project: undefined }))).not.toContain('go-to:orchestrator')
  })

  it('finds a Ticket by its number, an ADR by its number and a Card by its id', () => {
    const commands = buildCommands(context())
    expect(rankItems(commands, '07')[0]?.id).toBe('ticket:e/07')
    expect(rankItems(commands, '7')[0]?.id).toBe('ticket:e/07')
    expect(rankItems(commands, '0002')[0]?.id).toBe('adr:docs/adr/0002-view.md')
    expect(rankItems(commands, 'c1')[0]?.id).toBe('node:c1')
    expect(rankItems(commands, 'ship e/08')[0]?.id).toBe('ship-ticket:e/08')
  })

  it('has New session, the Canvas menu’s New items, the views, the tags and the other Projects', () => {
    const all = ids(context())
    expect(all.slice(0, 3)).toEqual(['new:session', 'new:product-session', 'new:terminal'])
    expect(all).toEqual(expect.arrayContaining(['view:canvas', 'view:session', 'tag:plan', 'project:p2']))
    expect(all).not.toContain('project:p1')
    expect(all).not.toContain('tag:all')
    expect(ids(context({ tagFilter: { projectId: 'p1', tag: 'plan' } }))).toContain('tag:all')
  })

  describe('New Product Session (worfy-product-session/06)', () => {
    /** A preload whose `sessions.new` answers `answer`; records every call. */
    function preload(answer: { ok: true; value: { nodeId: string } } | { ok: false; error: string }): { channel: string; input: unknown }[] {
      const asked: { channel: string; input: unknown }[] = []
      const globals = globalThis as { worfy?: WorfyBridge }
      globals.worfy = {
        invoke: (channel: string, input: unknown) => {
          asked.push({ channel, input })
          return Promise.resolve(channel === 'sessions.new' ? answer : { ok: false, error: `no ${channel}` })
        },
        on: () => 1,
        off: () => undefined,
      } as unknown as WorfyBridge
      onTestFinished(() => {
        delete globals.worfy
        useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
      })
      return asked
    }

    it('is an Action next to New session, and "session" still runs New session first', () => {
      const command = buildCommands(context()).find((each) => each.id === 'new:product-session')
      expect(command).toMatchObject({ group: 'Action', title: 'New Product Session' })
      expect(rankItems(buildCommands(context()), 'product')[0]?.id).toBe('new:product-session')
      expect(rankItems(buildCommands(context()), 'session')[0]?.id).toBe('new:session')
    })

    it('asks sessions.new for a Session of kind product, with no Vendor, and opens the Session view on its Node', async () => {
      const asked = preload({ ok: true, value: { nodeId: 'session-new-1' } })
      setView('canvas')
      const command = buildCommands(context()).find((each) => each.id === 'new:product-session')
      expect(await command!.run()).toBeUndefined()
      expect(asked[0]).toEqual({ channel: 'sessions.new', input: { projectId: 'p1', kind: 'product' } })
      expect(useNavigation.getState().view).toBe('session')
      expect(useNavigation.getState().opened['p1']).toEqual({ nodeId: 'session-new-1', projectId: 'p1' })
    })

    it("says main's refusal and leaves the view as it was", async () => {
      preload({ ok: false, error: 'Product Session runs on Claude Code only' })
      setView('canvas')
      const command = buildCommands(context()).find((each) => each.id === 'new:product-session')
      expect(await command!.run()).toContain('Product Session runs on Claude Code only')
      expect(useNavigation.getState().view).toBe('canvas')
      expect(useNavigation.getState().opened['p1']).toBeUndefined()
    })
  })

  describe('New session (worfy-polish/553)', () => {
    /** A preload whose `sessions.new` answers `answer`; what it was asked. */
    function preload(answer: unknown): unknown[] {
      const asked: unknown[] = []
      const globals = globalThis as { worfy?: WorfyBridge }
      globals.worfy = {
        invoke: (channel: string, input: unknown) => {
          if (channel === 'sessions.new') asked.push(input)
          return Promise.resolve(channel === 'sessions.new' ? answer : { ok: false, error: `no ${channel}` })
        },
        on: () => 1,
        off: () => undefined,
      } as unknown as WorfyBridge
      onTestFinished(() => {
        delete globals.worfy
        takeFieldFocus('session-new-1')
        useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
      })
      return asked
    }
    const run = () => buildCommands(context()).find((each) => each.id === 'new:session')!.run()

    it('opens the Session view on the new Session and asks its field for the focus; the Canvas is asked for nothing', async () => {
      const asked = preload({ ok: true, value: { nodeId: 'session-new-1' } })
      setView('canvas')
      const focus = useCanvasRequests.getState().focus
      expect(await run()).toBeUndefined()
      expect(asked).toEqual([{ projectId: 'p1' }])
      expect(useNavigation.getState().view).toBe('session')
      expect(useNavigation.getState().opened['p1']).toEqual({ nodeId: 'session-new-1', projectId: 'p1' })
      expect(useCanvasRequests.getState().focus).toBe(focus)
      expect(takeFieldFocus('session-new-1')).toBe(true)
    })

    it("says main's refusal and leaves the view as it was", async () => {
      preload({ ok: false, error: 'Codex is not signed in' })
      setView('canvas')
      expect(await run()).toContain('Codex is not signed in')
      expect(useNavigation.getState().view).toBe('canvas')
      expect(takeFieldFocus('session-new-1')).toBe(false)
    })
  })

  it('has Tidy up in the Action group, and running it leaves the Canvas a request for the Project (worfy-week/07)', async () => {
    useCanvasRequests.setState({ tidy: null })
    setView('session')
    const tidy = buildCommands(context()).find((command) => command.id === 'tidy-up')
    expect(tidy).toMatchObject({ group: 'Action', title: 'Tidy up' })
    expect(rankItems(buildCommands(context()), 'tidy')[0]?.id).toBe('tidy-up')
    expect(await tidy!.run()).toBeUndefined()
    expect(useCanvasRequests.getState().tidy).toMatchObject({ projectId: 'p1', seq: 1 })
    expect(useNavigation.getState().view).toBe('canvas')
    await tidy!.run()
    expect(useCanvasRequests.getState().tidy).toMatchObject({ projectId: 'p1', seq: 2 })
  })

  it('has Arrange by Epic in the Action group under Tidy up, and running it asks the Canvas of the Project to arrange its Sessions (worfy-canvas/12)', async () => {
    setView('session')
    const commands = buildCommands(context())
    const index = commands.findIndex((command) => command.id === 'arrange-by-epic')
    expect(commands[index]).toMatchObject({ group: 'Action', title: 'Arrange by Epic' })
    expect(commands[index - 1]?.id).toBe('tidy-up')
    expect(rankItems(commands, 'arrange by epic')[0]?.id).toBe('arrange-by-epic')
    expect(rankItems(commands, 'group sessions')[0]?.id).toBe('arrange-by-epic')
    // The Canvas of p1 carries the request out (the Canvas menu does it with its LayoutOps); another Project's Canvas does not.
    const mine = vi.fn(() => Promise.resolve())
    const other = vi.fn(() => Promise.resolve())
    renderHook(() => useArrangeByEpicRequests('p1', mine))
    renderHook(() => useArrangeByEpicRequests('p2', other))
    expect(await commands[index]!.run()).toBeUndefined()
    await waitFor(() => expect(mine).toHaveBeenCalledTimes(1))
    expect(useNavigation.getState().view).toBe('canvas')
    await commands[index]!.run()
    await waitFor(() => expect(mine).toHaveBeenCalledTimes(2))
    expect(other).not.toHaveBeenCalled()
  })

  it('has Re-pack in the Action group after Arrange by Epic, and running it asks the Canvas of the Project to re-pack its Epic frames (worfy-canvas/01)', async () => {
    setView('session')
    const commands = buildCommands(context())
    const index = commands.findIndex((command) => command.id === 'repack')
    expect(commands[index]).toMatchObject({ group: 'Action', title: 'Re-pack' })
    expect(commands[index - 1]?.id).toBe('arrange-by-epic')
    expect(rankItems(commands, 're-pack')[0]?.id).toBe('repack')
    expect(rankItems(commands, 'repack')[0]?.id).toBe('repack')
    // The Canvas of p1 carries the request out (the Canvas menu does it with its LayoutOps); another Project's Canvas does not.
    const mine = vi.fn(() => Promise.resolve())
    const other = vi.fn(() => Promise.resolve())
    renderHook(() => useRepackRequests('p1', mine))
    renderHook(() => useRepackRequests('p2', other))
    expect(await commands[index]!.run()).toBeUndefined()
    await waitFor(() => expect(mine).toHaveBeenCalledTimes(1))
    expect(useNavigation.getState().view).toBe('canvas')
    await commands[index]!.run()
    await waitFor(() => expect(mine).toHaveBeenCalledTimes(2))
    expect(other).not.toHaveBeenCalled()
  })

  it('a Canvas mounted after a Re-pack request does not run that old request again, only the next one (mutation-2026-12-13-r6/06)', async () => {
    // A new mount (going to the Canvas, switching the Project) must not move the Epic frames without a command.
    requestRepack('p1')
    const fresh = vi.fn(() => Promise.resolve())
    renderHook(() => useRepackRequests('p1', fresh))
    expect(fresh).not.toHaveBeenCalled()
    act(() => requestRepack('p1'))
    await waitFor(() => expect(fresh).toHaveBeenCalledTimes(1))
    expect(fresh).toHaveBeenCalledTimes(1)
  })

  describe('Process gate queue (worfy-windows ticket 17)', () => {
    const NOW = Date.parse('2026-10-18T12:00:00Z')
    const pr = (number: number, since: string) => ({ number, title: `PR ${number}`, url: `https://github.com/o/r/pull/${number}`, since })
    const queue = (role: 'serve' | 'request' | null, waiting: ReturnType<typeof pr>[] = []): GateQueueView => ({
      role,
      label: role === null ? null : 'needs-mac-gate',
      waiting,
      gh: role === null ? { state: 'skipped', reason: 'no cross_machine_gate' } : { state: 'ok' },
    })
    const gateCommand = (over: Partial<CommandContext>) => buildCommands(context({ now: NOW, ...over })).find((command) => command.id === 'gate-queue')

    it('serve: in the Action group, the detail counts the waiting PRs and the oldest wait; found by "gate queue" and the label', async () => {
      const two = queue('serve', [pr(470, '2026-10-18T09:00:00Z'), pr(472, '2026-10-18T10:30:00Z')])
      expect(gateCommand({ gateQueue: two })).toMatchObject({ group: 'Action', title: 'Process gate queue', detail: '2 PRs waiting, oldest 3 h' })
      expect(gateCommand({ gateQueue: queue('serve') })?.detail).toBe('queue empty')
      expect(gateCommand({ gateQueue: queue('serve', [pr(470, '2026-10-18T11:20:00Z')]) })?.detail).toBe('1 PR waiting, oldest 40 min')
      expect(gateCommand({ gateQueue: { ...queue('serve'), gh: { state: 'failed', reason: 'HTTP 502' } } })?.detail).toBe('gh failed: HTTP 502')
      expect(rankItems(buildCommands(context({ gateQueue: two })), 'gate queue')[0]?.id).toBe('gate-queue')
      expect(rankItems(buildCommands(context({ gateQueue: two })), 'needs-mac-gate')[0]?.id).toBe('gate-queue')
      // Running it is the same call as the Project menu: actions.gateQueue of the Project.
      const asked: { channel: string; input: unknown }[] = []
      const globals = globalThis as { worfy?: WorfyBridge }
      globals.worfy = {
        invoke: (channel: string, input: unknown) => {
          asked.push({ channel, input })
          return Promise.resolve(channel === 'actions.gateQueue' ? { ok: false, error: 'The Orchestrator has no Session' } : { ok: true, value: {} })
        },
        on: () => 1,
        off: () => undefined,
      } as unknown as WorfyBridge
      onTestFinished(() => {
        delete globals.worfy
      })
      expect(await gateCommand({ gateQueue: two })!.run()).toContain('The Orchestrator has no Session')
      expect(asked).toEqual([{ channel: 'actions.gateQueue', input: { projectId: 'p1' } }])
    })

    it('request, no field, or not read yet: no command', () => {
      expect(gateCommand({ gateQueue: queue('request', [pr(470, '2026-10-18T09:00:00Z')]) })).toBeUndefined()
      expect(gateCommand({ gateQueue: queue(null) })).toBeUndefined()
      expect(gateCommand({})).toBeUndefined()
    })

    it('on a read-only screen it carries the hint', () => {
      expect(gateCommand({ gateQueue: queue('serve'), readOnly: 'Mini gives this Machine read-only access' })?.readOnly).toBe('Mini gives this Machine read-only access')
    })
  })

  it('without a Project keeps only the views, the first-run checks, Health check, Settings, Keyboard shortcuts and the Projects', () => {
    expect(shownTopics(null)[0]?.id).toBe('map-of-worfy')
    expect(ids(context({ project: undefined, model: undefined, layoutNodes: [], adrs: [], createItems: [] }))).toEqual([
      'view:canvas',
      'view:session',
      // The Pipeline board (worfy-layout ticket 01): its button is usable without a Project too.
      'view:pipeline',
      // The Acceptance view is over every Project (worfy-acceptance ticket 06).
      'view:acceptance',
      'view:schedules',
      'first-run',
      'health-check',
      'getting-started',
      'settings',
      'settings-search',
      'shortcuts',
      'guide',
      // A row per Topic shown in every build (the build has not answered here), in the registry's
      // order: the Map of worfy first (worfy-guide/05), then the Topics of later tickets.
      ...shownTopics(null).map((topic) => `guide:${topic.id}`),
      'project:p1',
      'project:p2',
    ])
  })

  describe('the worfy Guide (worfy-guide/03)', () => {
    const reset = () => useGuide.setState({ open: false, topic: null, build: { version: null, packaged: false } })
    // Back to the state of a window whose build has not answered: the other tests count the rows.
    afterEach(() => useGuide.setState({ open: false, topic: null, build: { version: null, packaged: null } }))

    it('has a row in the View group, with or without a Project; running it opens the Guide where it was', async () => {
      for (const project of [context().project, undefined]) {
        reset()
        useGuide.setState({ topic: 'skeleton' })
        const command = buildCommands(context({ project })).find((each) => each.id === 'guide')
        expect(command).toMatchObject({ group: 'View', title: 'worfy Guide' })
        expect(command?.queryOnly).toBeFalsy()
        for (const query of ['guide', 'help', 'docs']) expect(rankItems(buildCommands(context({ project })), query)[0]?.id, query).toBe('guide')
        expect(await command!.run()).toBeUndefined()
        expect(useGuide.getState()).toMatchObject({ open: true, topic: 'skeleton' })
      }
    })

    it('has a row per Topic, found by typing; running it opens the Guide at that Topic', async () => {
      reset()
      const rows = buildCommands(context({ project: undefined })).filter((each) => each.id.startsWith('guide:'))
      expect(rows.map((row) => row.id)).toEqual(GUIDE_TOPICS.map((topic) => `guide:${topic.id}`))
      const row = rows.find((each) => each.id === 'guide:skeleton')
      expect(row).toMatchObject({ group: 'View', title: 'Guide: How the Guide works', queryOnly: true })
      expect(forQuery(buildCommands(context()), '').some((each) => each.id === 'guide:skeleton')).toBe(false)
      expect(rankItems(buildCommands(context()), 'how the guide works')[0]?.id).toBe('guide:skeleton')
      // Every Guide row yields to a command matched the same way (search-index.ts): "canvas" finds
      // Switch to Canvas before a Topic named Canvas.
      for (const each of rows) expect(each.yields, each.id).toBe(true)
      expect(await row!.run()).toBeUndefined()
      expect(useGuide.getState()).toMatchObject({ open: true, topic: 'skeleton' })
    })

    it('a Topic does not take the first place from an action: "session" still runs New session first (worfy-guide/08)', () => {
      reset()
      const commands = buildCommands(context())
      expect(commands.some((each) => each.id === 'guide:sessions')).toBe(true)
      expect(rankItems(commands, 'session')[0]?.id).toBe('new:session')
    })

    it('leaves out the test Topic in a packaged build, and while the build has not answered', () => {
      for (const packaged of [true, null]) {
        reset()
        useGuide.setState({ build: { version: null, packaged } })
        expect(buildCommands(context()).some((each) => each.id === 'guide:skeleton'), String(packaged)).toBe(false)
        expect(buildCommands(context()).some((each) => each.id === 'guide'), String(packaged)).toBe(true)
      }
    })

    it('opening the Guide closes the Keyboard shortcuts and the Settings window: one modal', async () => {
      reset()
      useShortcutsWindow.setState({ open: true })
      await buildCommands(context()).find((each) => each.id === 'guide')!.run()
      expect(useShortcutsWindow.getState().open).toBe(false)
      expect(useGuide.getState().open).toBe(true)
      useSettingsWindow.setState({ open: true, section: null })
      expect(useGuide.getState().open).toBe(false)
      useSettingsWindow.setState({ open: false, section: null })
      await buildCommands(context()).find((each) => each.id === 'guide')!.run()
      useShortcutsWindow.setState({ open: true })
      expect(useGuide.getState().open).toBe(false)
      useShortcutsWindow.setState({ open: false })
    })
  })

  it('has Library in the View group with a Project, also read-only, with its key as the detail: ⇧⌘L, Ctrl+Shift+L on Windows (worfy-polish/224)', async () => {
    onTestFinished(() => {
      closeLibrary()
      delete document.documentElement.dataset.platform
    })
    for (const [platform, keys] of [['mac', '⇧⌘L'], ['windows', 'Ctrl+Shift+L']] as const) {
      document.documentElement.dataset.platform = platform
      const command = buildCommands(context({ readOnly: 'Mini gives this Machine read-only access' })).find((each) => each.id === 'library')
      expect(command).toMatchObject({ group: 'View', title: 'Library', detail: keys })
      expect(command?.readOnly).toBeUndefined()
      expect(await command!.run()).toBeUndefined()
      expect(useLibrary.getState().open).toEqual({ projectId: 'p1', filter: 'all' })
      closeLibrary()
    }
    for (const query of ['library', 'code stories', 'screenshots']) expect(rankItems(buildCommands(context()), query).map((item) => item.id)).toContain('library')
    expect(ids(context({ project: undefined }))).not.toContain('library')
  })

  it('has Settings… in the View group, with or without a Project, and running it opens the Settings window (worfy-ui/02)', async () => {
    for (const project of [context().project, undefined]) {
      useSettingsWindow.setState({ open: false, section: null })
      const command = buildCommands(context({ project })).find((each) => each.id === 'settings')
      expect(command).toMatchObject({ group: 'View', title: 'Settings…' })
      expect(rankItems(buildCommands(context({ project })), 'settings')[0]?.id).toBe('settings')
      expect(await command!.run()).toBeUndefined()
      expect(useSettingsWindow.getState()).toEqual({ open: true, section: null })
    }
  })

  it('has Search settings in the View group, with or without a Project, and running it opens the window at its search field (worfy-polish 555)', async () => {
    for (const project of [context().project, undefined]) {
      useSettingsWindow.setState({ open: false, section: null })
      const commands = buildCommands(context({ project, readOnly: 'Mini gives this Machine read-only access' }))
      const command = commands.find((each) => each.id === 'settings-search')
      expect(command).toMatchObject({ group: 'View', title: 'Search settings' })
      expect(command?.readOnly).toBeUndefined()
      for (const query of ['search settings', 'find setting']) expect(rankItems(commands, query)[0]?.id).toBe('settings-search')
      expect(await command!.run()).toBeUndefined()
      expect([useSettingsWindow.getState().open, useSettingsSearch.getState().startAt]).toEqual([true, 'search'])
    }
  })

  it('has Open Run history in the View group with a Project, also read-only; running it opens the active Project\'s newest Run (worfy-flight-recorder/20)', async () => {
    openRunHistory.mockClear()
    const second = { id: 'p2', name: 'two', path: '/repo/two', branch: null }
    for (const active of [project, second]) {
      const command = buildCommands(context({ project: active, readOnly: 'Mini gives this Machine read-only access' })).find((each) => each.id === 'open-run-history')
      expect(command).toMatchObject({ group: 'View', title: 'Open Run history', detail: 'Autopilot Runs' })
      expect(command?.readOnly).toBeUndefined()
      expect(await command!.run()).toBeUndefined()
    }
    // The Project the window shows each time, and no Run: the screen picks the newest.
    expect(openRunHistory.mock.calls).toEqual([['p1', undefined, undefined, 'outside'], ['p2', undefined, undefined, 'outside']])
    for (const query of ['run history', 'autopilot runs', 'flight recorder']) expect(rankItems(buildCommands(context()), query)[0]?.id).toBe('open-run-history')
    expect(ids(context({ project: undefined }))).not.toContain('open-run-history')
  })

  it('opens Run history even when the Project last chose Work track in the Runs tab (worfy-work-track/13)', async () => {
    resetWorkTrack()
    onTestFinished(resetWorkTrack)
    setRunsTab('p1', 'track')
    const command = buildCommands(context()).find((each) => each.id === 'open-run-history')
    expect(await command!.run()).toBeUndefined()
    expect(runsTabOf(useWorkTrack.getState(), 'p1')).toBe('history')
  })

  it('has First-run checks in the View group, with or without a Project, and running it opens the screen (worfy-harness/19)', async () => {
    for (const project of [context().project, undefined]) {
      useFirstRun.setState({ open: false, report: { checks: [], checkedAt: '2026-10-08T00:00:00.000Z' } })
      const command = buildCommands(context({ project })).find((each) => each.id === 'first-run')
      expect(command).toMatchObject({ group: 'View', title: 'First-run checks' })
      expect(rankItems(buildCommands(context({ project })), 'first run')[0]?.id).toBe('first-run')
      expect(await command!.run()).toBeUndefined()
      expect(useFirstRun.getState().open).toBe(true)
    }
  })

  it('has Health check in the View group, with or without a Project: it opens Settings → Health, and First-run checks still opens First run (worfy-auth-check/04, Q1)', async () => {
    for (const project of [context().project, undefined]) {
      useSettingsWindow.setState({ open: false, section: null })
      useFirstRun.setState({ open: false, report: { checks: [], checkedAt: '2026-11-18T00:00:00.000Z' } })
      const commands = buildCommands(context({ project }))
      const health = commands.find((each) => each.id === 'health-check')
      expect(health).toMatchObject({ group: 'View', title: 'Health check' })
      expect(rankItems(commands, 'health check')[0]?.id).toBe('health-check')
      expect(await health!.run()).toBeUndefined()
      expect(useSettingsWindow.getState()).toMatchObject({ open: true, section: 'HealthSection' })
      expect(useFirstRun.getState().open).toBe(false)
      // The First run window keeps its own row and its own name.
      expect(commands.filter((each) => each.title === 'First-run checks').map((each) => each.id)).toEqual(['first-run'])
      useSettingsWindow.setState({ open: false, section: null })
      expect(await commands.find((each) => each.id === 'first-run')!.run()).toBeUndefined()
      expect(useFirstRun.getState().open).toBe(true)
      expect(useSettingsWindow.getState().open).toBe(false)
    }
  })

  it('has Getting started in the View group, with or without a Project; running it asks main to show the section (worfy-onboarding/07)', async () => {
    for (const project of [context().project, undefined]) {
      const asked: { channel: string; input: unknown }[] = []
      const globals = globalThis as { worfy?: WorfyBridge }
      globals.worfy = {
        invoke: (channel: string, input: unknown) => {
          asked.push({ channel, input })
          if (channel === 'gettingStarted.setSection') {
            const state = { user: 'new', section: 'shown', steps: {}, reworkSeen: false, noticeShown: false, demo: null }
            return Promise.resolve({ ok: true, value: state })
          }
          return new Promise(() => undefined)
        },
        on: () => 1,
        off: () => undefined,
      } as unknown as WorfyBridge
      onTestFinished(() => {
        delete globals.worfy
      })
      const command = buildCommands(context({ project })).find((each) => each.id === 'getting-started')
      expect(command).toMatchObject({ group: 'View', title: 'Getting started', detail: 'A guided demo of worfy' })
      for (const query of ['getting started', 'demo', 'tour']) expect(rankItems(buildCommands(context({ project })), query)[0]?.id).toBe('getting-started')
      expect(await command!.run()).toBeUndefined()
      expect(asked.filter((each) => each.channel === 'gettingStarted.setSection')).toEqual([{ channel: 'gettingStarted.setSection', input: { section: 'shown' } }])
      const { useGettingStartedStore } = await import('../../src/renderer/getting-started/store')
      expect(useGettingStartedStore.getState().snapshot?.section).toBe('shown')
    }
  })

  it('Getting started answers the reason when main refuses', async () => {
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string) => Promise.resolve(channel === 'gettingStarted.setSection' ? { ok: false, error: 'gettingStarted.setSection failed: disk full' } : { ok: true, value: {} }),
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    onTestFinished(() => {
      delete globals.worfy
    })
    const command = buildCommands(context()).find((each) => each.id === 'getting-started')
    expect(await command!.run()).toBe('disk full')
  })

  it('reads nothing of a workflow model that failed', () => {
    const failed = { ...context().model!, error: { code: 'failed' as const, message: 'no epic-status' } }
    expect(ids(context({ model: failed })).filter((id) => id.startsWith('ticket') || id.startsWith('ship') || id.startsWith('run') || id.startsWith('epic'))).toEqual([])
  })

  describe('Archive finished sessions now (worfy-canvas/08)', () => {
    /** A stand-in main: candidates as given, and a Layout store that applies `archive` and `restore`; `refuse` answers a channel with that error. */
    async function stubMain(candidates: { id: string; sessionId: string; rule: 'idle' | 'ticket-done' }[], refuse: Partial<Record<'layout.archiveCandidates' | 'layout.apply', string>> = {}) {
      const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
      const { resetHistories } = await import('../../src/renderer/canvas/history')
      resetHistories()
      let nodes: LayoutNode[] = [node('session:a', 'session', { data: { sessionId: 'a' } }), node('session:b', 'session', { data: { sessionId: 'b' } })]
      let revision = newRevision()
      const state = () => ({ projectId: 'p1', layout: { nodes, viewport: { x: 0, y: 0, zoom: 1 } }, revision })
      acceptLayoutState(state())
      const applied: { op: LayoutOpInput; screen?: string }[] = []
      const globals = globalThis as { worfy?: WorfyBridge }
      globals.worfy = {
        invoke: (channel: string, input: unknown) => {
          if (channel in refuse) return Promise.resolve({ ok: false, error: refuse[channel as keyof typeof refuse] })
          if (channel === 'layout.archiveCandidates') {
            expect(input).toEqual({ projectId: 'p1' })
            return Promise.resolve({ ok: true, value: candidates })
          }
          if (channel !== 'layout.apply') return Promise.resolve({ ok: false, error: { code: 'unexpected', message: channel } })
          const { op, screen } = input as { op: LayoutOpInput; screen?: string }
          applied.push({ op, ...(screen === undefined ? {} : { screen }) })
          if (op.op === 'archive') {
            const ids = new Set(op.nodes.map((each) => each.id))
            nodes = nodes.map((each) => (ids.has(each.id) ? { ...each, archived: { at: 1, rule: 'idle', batch: op.batch } } : each))
          } else if (op.op === 'restore') {
            nodes = nodes.map((each) => (op.ids.includes(each.id) ? { ...each, archived: null } : each))
          }
          revision = newRevision()
          return Promise.resolve({ ok: true, value: state() })
        },
        on: () => 1,
        off: () => undefined,
      } as unknown as WorfyBridge
      onTestFinished(() => {
        delete globals.worfy
      })
      return { applied }
    }

    const archiveCommand = () => buildCommands(context()).find((command) => command.id === 'archive-finished')

    it('is in the Action group after Re-pack, found by "archive"', () => {
      const commands = buildCommands(context())
      const index = commands.findIndex((command) => command.id === 'archive-finished')
      expect(commands[index]).toMatchObject({ group: 'Action', title: 'Archive finished sessions now' })
      expect(commands[index - 1]?.id).toBe('repack')
      expect(rankItems(commands, 'archive finished')[0]?.id).toBe('archive-finished')
      expect(buildCommands(context({ project: undefined })).some((command) => command.id === 'archive-finished')).toBe(false)
    })

    it("archives main's candidates as one operation with a new batch, sent with the screen: one step of ⌘Z, whose undo restores them", async () => {
      const { historyOf } = await import('../../src/renderer/canvas/history')
      const { applied } = await stubMain([{ id: 'session:a', sessionId: 'a', rule: 'idle' }])
      expect(await archiveCommand()!.run()).toBeUndefined()
      expect(applied).toEqual([{ op: { op: 'archive', batch: expect.any(String), nodes: [{ id: 'session:a', rule: 'idle' }] }, screen: expect.any(String) }])
      expect(historyOf('p1').size).toBe(1)
      expect(await historyOf('p1').undo()).toBe(true)
      expect(applied.at(-1)?.op).toEqual({ op: 'restore', ids: ['session:a'] })
      expect(await historyOf('p1').redo()).toBe(true)
      expect(applied.at(-1)?.op).toEqual(applied[0]?.op)
    })

    it('with nothing to archive sends no operation and leaves no step', async () => {
      const { historyOf } = await import('../../src/renderer/canvas/history')
      const { applied } = await stubMain([])
      expect(await archiveCommand()!.run()).toBeUndefined()
      expect(applied).toEqual([])
      expect(historyOf('p1').size).toBe(0)
    })

    it("tells main's reason when it cannot name the candidates, and sends nothing", async () => {
      const { historyOf } = await import('../../src/renderer/canvas/history')
      const { applied } = await stubMain([], { 'layout.archiveCandidates': 'layout.archiveCandidates failed: the automatic archive is not running' })
      expect(await archiveCommand()!.run()).toBe('the automatic archive is not running')
      expect(applied).toEqual([])
      expect(historyOf('p1').size).toBe(0)
    })

    it('names no channel when the link to the Machine is what failed', async () => {
      await stubMain([], { 'layout.archiveCandidates': 'layout.archiveCandidates: the link service has not started yet' })
      expect(await archiveCommand()!.run()).toBe('the link service has not started yet')
    })

    it("tells main's reason when it refuses the archive (every candidate kept meanwhile), and leaves no step", async () => {
      const { historyOf } = await import('../../src/renderer/canvas/history')
      await stubMain([{ id: 'session:a', sessionId: 'a', rule: 'idle' }], { 'layout.apply': 'layout.apply failed: nothing to archive: the Sessions are kept' })
      expect(await archiveCommand()!.run()).toBe('nothing to archive: the Sessions are kept')
      expect(historyOf('p1').size).toBe(0)
    })
  })

  describe('on the read-only screen of a Linked machine (worfy-link/26)', () => {
    const HINT = 'Mini gives this Machine read-only access'
    /** The commands that call a `write` channel of the Project's Machine. */
    const WRITES = ['new:session', 'new:product-session', 'new:terminal', 'tidy-up', 'arrange-by-epic', 'repack', 'archive-finished', 'run-all-accepted', 'run-wave:e', 'ship-ticket:e/07', 'ship-ticket:e/08']

    it('the commands that would change the Project carry the hint; moving, showing and switching do not; with Full access none does', () => {
      const commands = buildCommands(context({ readOnly: HINT }))
      expect(commands.filter((command) => command.readOnly !== undefined).map((command) => command.id)).toEqual(WRITES)
      expect(commands.filter((command) => command.readOnly !== undefined).every((command) => command.readOnly === HINT)).toBe(true)
      expect(buildCommands(context({ readOnly: null })).filter((command) => command.readOnly !== undefined)).toEqual([])
      expect(buildCommands(context()).filter((command) => command.readOnly !== undefined)).toEqual([])
    })

    it('"go to" an archived or hidden Node carries the hint: it would bring the Node back first', () => {
      const archived = { at: 1, rule: 'idle' as const, batch: 'b1' }
      const layoutNodes = [node('n1', 'note', { archived }), node('c1', 'card', { hidden: true }), node('s1', 'session', { archived, data: { sessionId: 'abcdef1234' } }), node('n2', 'note')]
      const hints = (readOnly: string | null) =>
        buildCommands(context({ readOnly, layoutNodes }))
          .filter((command) => command.id.startsWith('node:') && command.readOnly !== undefined)
          .map((command) => command.id)
      expect(hints(HINT)).toEqual(['node:n1', 'node:c1', 'node:s1'])
      expect(hints(null)).toEqual([])
    })

    it('their rows are inactive with the hint, a gated row too, and a click or Enter runs nothing', () => {
      // A row the hint makes inactive asks main nothing: no gate hook runs, so no main process is needed.
      const runs: string[] = []
      const commands = buildCommands(context({ readOnly: HINT }))
        .filter((command) => command.readOnly !== undefined)
        .map((command) => ({ ...command, run: () => void runs.push(command.id) }))
      Element.prototype.scrollIntoView = () => undefined
      onTestFinished(() => {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
      })
      render(<PaletteBody commands={commands} empty="Nothing matches" onClose={() => undefined} />)
      const rows = screen.getAllByRole('option')
      expect(rows.map((row) => row.dataset['command']).sort()).toEqual([...WRITES].sort())
      for (const row of rows) {
        expect(row.getAttribute('aria-disabled')).toBe('true')
        expect(row.getAttribute('title')).toBe(HINT)
        fireEvent.click(row)
      }
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
      expect(runs).toEqual([])
    })
  })

  describe('manual checks (Manual check group)', () => {
    const checked = (over: Partial<CommandContext> = {}): CommandContext => {
      const base = context()
      const tickets = base.model!.tickets.map((each) => {
        if (each.epic === 'e' && each.num === 7) {
          return {
            ...each,
            manualChecks: [
              { text: 'Stable copy after the merge: the palette lists the checks', checked: false },
              { text: 'Stable copy: the frame was drawn', checked: true },
            ],
          }
        }
        if (each.epic === 'finished') return { ...each, manualChecks: [{ text: 'dev build: ⌘Z undoes the move', checked: false }] }
        return each
      })
      return context({ model: { ...base.model!, tickets }, ...over })
    }

    it('has a row per unchecked check of every Epic, "<epic> NN · <text>", and none for a checked one', () => {
      const rows = buildCommands(checked()).filter((command) => command.group === 'Manual check')
      expect(rows.map((row) => [row.id, row.title])).toEqual([
        ['manual-check:e/07:0', 'e 07 · Stable copy after the merge: the palette lists the checks'],
        ['manual-check:finished/02:0', 'finished 02 · dev build: ⌘Z undoes the move'],
      ])
      expect(rows.every((row) => row.queryOnly === true)).toBe(true)
    })

    it('the query «Stable» finds the unchecked check, not the checked one, and picking it centers the Ticket\'s Node', async () => {
      useCanvasRequests.setState({ focus: null })
      setView('session')
      const found = rankItems(forQuery(buildCommands(checked()), 'Stable'), 'Stable').filter((command) => command.group === 'Manual check')
      expect(found.map((command) => command.title)).toEqual(['e 07 · Stable copy after the merge: the palette lists the checks'])
      expect(await found[0]!.run()).toBeUndefined()
      expect(useCanvasRequests.getState().focus).toMatchObject({ projectId: 'p1', nodeId: ticketNodeId('e', 7), fallbackId: epicNodeId('e') })
      expect(useNavigation.getState().view).toBe('canvas')
    })

    it('reads nothing from a failed model or a model without the field', () => {
      const failed = checked().model!
      expect(ids(checked({ model: { ...failed, error: { code: 'failed', message: 'no epic-status' } } })).filter((id) => id.startsWith('manual-check'))).toEqual([])
      expect(ids(context()).filter((id) => id.startsWith('manual-check'))).toEqual([])
    })

    it('the palette opened with an empty field shows no Manual check row, even with a few commands; typing shows them', () => {
      // Rows with a gate ask main for the Project's settings; no main process answers here. The Guide's
      // Topic rows are found by typing only (commands.ts:42-44), so they never take an empty field's
      // rows: left out, the count below stays the count of rows that compete for the cap of 50.
      const commands = buildCommands(checked({ layoutNodes: [], adrs: [], createItems: [], projects: [] })).filter(
        (command) => command.gate === undefined && !command.id.startsWith('guide:'),
      )
      expect(commands.length).toBeLessThan(50)
      // jsdom has no scrollIntoView; the palette calls it for the active row.
      Element.prototype.scrollIntoView = () => undefined
      onTestFinished(() => {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
      })
      render(<PaletteBody commands={commands} empty="Nothing matches" onClose={() => undefined} />)
      const rows = () => screen.queryAllByRole('option').map((option) => option.dataset['command'])
      expect(rows().length).toBeGreaterThan(0)
      expect(rows().filter((id) => id?.startsWith('manual-check'))).toEqual([])
      expect(screen.queryAllByTestId('palette-group').map((group) => group.dataset['group'])).not.toContain('Manual check')
      fireEvent.change(screen.getByRole('combobox'), { target: { value: 'stable' } })
      expect(rows()).toContain('manual-check:e/07:0')
      expect(screen.queryAllByTestId('palette-group').map((group) => group.dataset['group'])).toContain('Manual check')
    })
  })
})

// ── worfy-link ticket 37: "Reconnect machine…" and "Remove machine…" ─────────────────────────────

describe('Machine commands', () => {
  const MINI = '22222222-2222-4222-8222-222222222222'
  const ATTIC = '33333333-3333-4333-8333-333333333333'
  const linkedMachine = (id: string, name: string, state: LinkedMachineView['state']): LinkedMachineView => ({ id, name, state, certificateChanged: false, access: 'off' })
  const machines = [linkedMachine(MINI, 'Mini', 'unavailable'), linkedMachine(ATTIC, 'Attic', 'online')]
  const linkState = (revision: number, linked: LinkedMachineView[]): LinkState => ({
    revision,
    machine: { id: '11111111-1111-4111-8111-111111111111', name: 'Studio' },
    problem: null,
    listening: true,
    addresses: [],
    bonjour: false,
    linking: { open: false, code: null, expiresAt: null, linked: null, failure: null },
    linked,
    discovered: [],
    projectsAccess: false,
    keepAwake: false,
    tailscale: false,
  })

  /** This Machine's preload: link.state answers `linked`; every other call is recorded and answered by the test. */
  function preload(): { calls: { channel: string; input: unknown; answer: (value: unknown) => void }[] } {
    const calls: { channel: string; input: unknown; answer: (value: unknown) => void }[] = []
    const bridge: WorfyBridge = {
      invoke: (channel, input) => {
        if (channel === 'link.state') return Promise.resolve({ ok: true, value: linkState(1, machines) } as never)
        return new Promise((resolve) => calls.push({ channel, input, answer: (value) => resolve(value as never) }))
      },
      on: () => 1,
      off: () => undefined,
    }
    ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
    onTestFinished(() => {
      delete (globalThis as { worfy?: WorfyBridge }).worfy
    })
    return { calls }
  }

  it('"Reconnect machine…" for each Linked machine without a connection, "Remove machine…" for each one; the name is the detail', () => {
    const rows = buildCommands(context({ linked: machines })).filter((command) => command.id.startsWith('machine-'))
    expect(rows.map((row) => [row.id, row.group, row.title, row.detail])).toEqual([
      [`machine-reconnect:${MINI}`, 'Action', 'Reconnect machine…', 'Mini'],
      [`machine-remove:${MINI}`, 'Action', 'Remove machine…', 'Mini'],
      [`machine-remove:${ATTIC}`, 'Action', 'Remove machine…', 'Attic'],
    ])
    // Without a Project too: they concern this Machine's link.
    expect(buildCommands(context({ project: undefined, model: undefined, linked: machines })).filter((command) => command.id.startsWith('machine-'))).toHaveLength(3)
    expect(buildCommands(context({ linked: [] })).filter((command) => command.id.startsWith('machine-'))).toEqual([])
    // worfy does not dial a phone (worfy-mobile ticket 02).
    const phone: LinkedMachineView = { ...linkedMachine(MINI, 'Pocket', 'unavailable'), platform: 'ios' }
    expect(buildCommands(context({ linked: [phone] })).filter((command) => command.id.startsWith('machine-')).map((command) => command.id)).toEqual([`machine-remove:${MINI}`])
  })

  it('typing the Machine picks it: "reconnect mini" finds its row, which calls link.reconnect for it', async () => {
    const { calls } = preload()
    const found = rankItems(buildCommands(context({ linked: machines })), 'reconnect mini')
    expect(found[0]?.id).toBe(`machine-reconnect:${MINI}`)
    const running = found[0]!.run()
    expect(calls.map(({ channel, input }) => [channel, input])).toEqual([['link.reconnect', { id: MINI }]])
    calls[0]!.answer({ ok: true, value: linkState(newRevision(), machines) })
    expect(await running).toBeUndefined()
  })

  it('a refusal of link.reconnect is what the palette shows', async () => {
    const { calls } = preload()
    const reconnect = buildCommands(context({ linked: machines })).find((command) => command.id === `machine-reconnect:${MINI}`)!
    const running = reconnect.run()
    calls[0]!.answer({ ok: false, error: 'link.reconnect: Machine is not linked' })
    expect(await running).toBe('link.reconnect: Machine is not linked')
  })

  it('"Remove machine…" opens the confirmation for that Machine; Cancel calls nothing, Remove calls link.revoke', async () => {
    const { calls } = preload()
    acceptLinkState(linkState(newRevision(), machines))
    render(<MachineDialogs />)
    const remove = buildCommands(context({ linked: machines })).find((command) => command.id === `machine-remove:${ATTIC}`)!
    act(() => void remove.run())
    const dialog = await screen.findByRole('dialog', { name: 'Remove Attic?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls).toEqual([])

    act(() => void remove.run())
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Remove Attic?' })).getByRole('button', { name: 'Remove' }))
    expect(calls.map(({ channel, input }) => [channel, input])).toEqual([['link.revoke', { id: ATTIC }]])
    await act(async () => calls[0]!.answer({ ok: true, value: linkState(newRevision(), [machines[0]!]) }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('without the Linked machines in the context, the ones the renderer has now', () => {
    acceptLinkState(linkState(newRevision(), [linkedMachine(MINI, 'Mini', 'sleeping')]))
    expect(ids(context()).filter((id) => id.startsWith('machine-'))).toEqual([`machine-reconnect:${MINI}`, `machine-remove:${MINI}`])
  })
})

// ── worfy-update ticket 09: "Update worfy" ──────────────────────────────────────────────────────

describe('Update worfy', () => {
  const available = { sha: 'b'.repeat(40), version: '1.5.0+bbbbbbb', quiet: false }
  const update = (over: Partial<UpdateSnapshot> = {}): UpdateSnapshot =>
    updateSnapshotSchema.parse({ enabled: true, checking: false, running: { commit: 'a'.repeat(40), version: '1.4.0+aaaaaaa' }, ...over })
  const ready = (idle: boolean): UpdateSnapshot => update({ available, idle, build: { phase: 'ready', sha: available.sha, version: available.version } })
  const row = (ctx: CommandContext) => buildCommands(ctx).find((command) => command.title === 'Update worfy')

  /** This Machine's preload: every call is recorded and answered with `answer`. */
  function preload(answer: (channel: string) => unknown): { channel: string; input: unknown }[] {
    const asked: { channel: string; input: unknown }[] = []
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve(answer(channel))
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    onTestFinished(() => {
      delete globals.worfy
    })
    return asked
  }

  it('names the Available update by its build number in the detail where it is known (worfy-update ticket 14)', () => {
    expect(row(context({ update: update({ available: { ...available, number: 1191 } }) }))?.detail).toBe('worfy 1.5.1191 available')
    expect(row(context({ update: update({ available }) }))?.detail).toBe('worfy 1.5.0+bbbbbbb available')
  })

  it('is an Action with Update on, with or without a Project, found by "update"; its detail follows the state', () => {
    for (const project of [context().project, undefined]) {
      expect(row(context({ project, update: update() }))).toMatchObject({ group: 'Action', title: 'Update worfy', detail: 'check for a new version' })
      expect(rankItems(buildCommands(context({ project, update: update() })), 'update')[0]?.id).toBe('update-check')
    }
    expect(row(context({ update: update({ available }) }))?.detail).toBe('worfy 1.5.0+bbbbbbb available')
    expect(row(context({ update: ready(true) }))?.detail).toBe('ready — restart')
    expect(row(context({ update: ready(false) }))?.detail).toBe('ready — restart when idle')
    // The commit rolled back from is quiet (spec R8): no Available update until the next one.
    expect(row(context({ update: update({ available: { ...available, quiet: true }, rolledBackFrom: available.sha }) }))?.detail).toBe('check for a new version')
  })

  it('is not there with Update off, nor before main has answered', () => {
    expect(row(context({ update: update({ enabled: false }) }))).toBeUndefined()
    expect(row(context({ update: null }))).toBeUndefined()
  })

  it('without an Available update it checks (update.check)', async () => {
    const asked = preload(() => ({ ok: true, value: update() }))
    expect(await row(context({ update: update() }))!.run()).toBeUndefined()
    // The window's store may read the snapshot first (update.state); the command itself only checks.
    expect(asked.map(({ channel }) => channel).filter((channel) => channel !== 'update.state')).toEqual(['update.check'])
  })

  it('with an Available update it builds it (update.install); a refusal is a toast with its reason, and the palette closes (worfy-update ticket 16)', async () => {
    const asked = preload(() => ({ ok: true, value: update({ available }) }))
    expect(await row(context({ update: update({ available }) }))!.run()).toBeUndefined()
    expect(asked.map(({ channel }) => channel)).toEqual(['update.install'])
    preload(() => ({ ok: false, error: 'update.install failed: this update is being built already' }))
    resetToasts()
    onTestFinished(resetToasts)
    expect(await row(context({ update: update({ available }) }))!.run()).toBeUndefined()
    expect(toasts.getState().toasts.map(({ id, text }) => ({ id, text }))).toEqual([{ id: INSTALL_REFUSED_KEY, text: 'The update did not start: this update is being built already' }])
  })

  it('built: update.restart, "now" when nothing works and "idle" while something does; a refusal is its reason', async () => {
    let asked = preload(() => ({ ok: true, value: { outcome: 'quitting' } }))
    expect(await row(context({ update: ready(true) }))!.run()).toBeUndefined()
    expect(asked).toEqual([{ channel: 'update.restart', input: { when: 'now' } }])
    asked = preload(() => ({ ok: true, value: { outcome: 'refused', reason: 'a Session started a turn', busy: true } }))
    expect(await row(context({ update: ready(false) }))!.run()).toBe('a Session started a turn')
    expect(asked).toEqual([{ channel: 'update.restart', input: { when: 'idle' } }])
  })

  it('built while something works: "Restart now" next to "Update worfy" calls update.restart with now (worfy-continuity ticket 08)', async () => {
    const now = (ctx: CommandContext) => buildCommands(ctx).find((command) => command.id === 'update-restart-now')
    expect(now(context({ update: ready(true) }))).toBeUndefined()
    expect(now(context({ update: update({ available }) }))).toBeUndefined()
    expect(now(context({ update: ready(false) }))).toMatchObject({ group: 'Action', title: 'Restart now', detail: 'restart into worfy 1.5.0+bbbbbbb' })
    const asked = preload(() => ({ ok: true, value: { outcome: 'quitting' } }))
    expect(await now(context({ update: ready(false) }))!.run()).toBeUndefined()
    expect(asked).toEqual([{ channel: 'update.restart', input: { when: 'now' } }])
  })

  it('the open palette has "Update worfy" from the window\'s snapshot and follows its changes while open', async () => {
    useUpdateStore.setState({ snapshot: update({ available }) })
    onTestFinished(() => useUpdateStore.setState({ snapshot: null }))
    // jsdom has no scrollIntoView; the palette calls it for the active row.
    Element.prototype.scrollIntoView = () => undefined
    onTestFinished(() => {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    })
    preload((channel) => (channel === 'update.state' ? { ok: true, value: useUpdateStore.getState().snapshot } : { ok: false, error: `${channel}: not in this test` }))
    render(<CommandPalette />)
    fireEvent.click(screen.getByTestId('palette-trigger'))
    fireEvent.change(screen.getByTestId('palette-input'), { target: { value: 'update' } })
    const option = () => screen.getByTestId('command-palette').querySelector('[data-testid="palette-option"]:is([data-command="update-install"], [data-command="update-restart"])')
    await waitFor(() => expect(option()?.textContent).toContain('worfy 1.5.0+bbbbbbb available'))
    act(() => useUpdateStore.setState({ snapshot: ready(false) }))
    expect(option()?.textContent).toContain('ready — restart')
    act(() => useUpdateStore.setState({ snapshot: update({ enabled: false }) }))
    expect(option()).toBeNull()
  })

  it('without the snapshot in the context, the one the window has now', () => {
    useUpdateStore.setState({ snapshot: update({ available }) })
    onTestFinished(() => useUpdateStore.setState({ snapshot: null }))
    expect(row(context())?.detail).toBe('worfy 1.5.0+bbbbbbb available')
  })
})

// ── worfy-pr-follow ticket 05: "Fix checks owner/web#118" and the like ────────────────────────────────────────────────

describe('the pull request actions of the Tickets (worfy-pr-follow ticket 05)', () => {
  const SHA = '3f2a9c1d4e5b6a7980123456789abcdef0123456'
  // A Project of its own: the templates and the PR inbox the rows read are kept per Project for the whole file.
  const mine = { id: 'p-pr-follow', name: 'pr', path: '/repo/pr', branch: 'main' }

  /** A PR of Ticket e/09 by its branch, the user's own. */
  const pull = (over: Partial<PrInboxRow> = {}): PrInboxRow => ({
    repo: 'owner/web',
    number: 118,
    title: 'Retry on 429',
    url: 'https://github.com/owner/web/pull/118',
    isDraft: false,
    isCrossRepository: false,
    author: 'dev-me',
    headRefName: 'e/09',
    headRefOid: SHA,
    createdAt: '2026-11-17T10:00:00Z',
    updatedAt: '2026-11-18T10:00:00Z',
    ci: 'failing',
    reviewDecision: null,
    mergeStateStatus: 'DIRTY',
    additions: null,
    deletions: null,
    viaTeam: false,
    unresolvedThreads: 0,
    newSinceSeen: 0,
    lastActivityAt: '2026-11-18T10:00:00Z',
    threads: [],
    comments: [],
    ...over,
  })
  const inbox = (rows: PrInboxRow[], enabled = true): PrInboxSnapshot => ({
    projectId: mine.id,
    enabled,
    viewer: 'dev-me',
    groups: [{ group: 'needs-fix', rows }],
    readAt: null,
    nextSearchAt: null,
    error: null,
    notice: null,
  })
  const followRows = (ctx: CommandContext) => buildCommands(ctx).filter((command) => command.gate?.kind === 'pr-follow')

  it('a row per action the Ticket\'s PR has a reason for, in the button\'s order; none without the inbox, with it off, or with nothing to fix', () => {
    const rows = followRows(context({ prInbox: inbox([pull()]) }))
    expect(rows.map((command) => [command.id, command.title, command.detail])).toEqual([
      ['pr-follow:resolveConflicts:owner/web#118', 'Resolve conflicts owner/web#118', 'e/09 — 09 — Ticket 9'],
      ['pr-follow:fixChecks:owner/web#118', 'Fix checks owner/web#118', 'e/09 — 09 — Ticket 9'],
    ])
    const gate = rows[0]!.gate
    expect(gate?.kind === 'pr-follow' && [gate.projectId, gate.row.number, gate.action]).toEqual(['p1', 118, 'resolveConflicts'])
    expect(rankItems(buildCommands(context({ prInbox: inbox([pull()]) })), 'fix checks owner/web#118')[0]?.id).toBe('pr-follow:fixChecks:owner/web#118')
    expect(followRows(context())).toEqual([])
    expect(followRows(context({ prInbox: inbox([pull()], false) }))).toEqual([])
    expect(followRows(context({ prInbox: inbox([pull({ ci: 'passing', mergeStateStatus: 'CLEAN' })]) }))).toEqual([])
    // A PR no Ticket owns is the Pull requests view's (ticket 04), not a row here.
    expect(followRows(context({ prInbox: inbox([pull({ headRefName: 'fix/retry-429' })]) }))).toEqual([])
    // On a read-only screen the rows carry the hint, as Ship ticket's do.
    expect(followRows(context({ prInbox: inbox([pull()]), readOnly: 'Read-only' })).map((command) => command.readOnly)).toEqual(['Read-only', 'Read-only'])
  })

  it('picking a row asks main for that action on that PR, and says main\'s refusal', async () => {
    const asked: { channel: string; input: unknown }[] = []
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve({ ok: false, error: 'actions.prFollow failed: Fix checks is already starting for owner/web#118: wait for its Session, or close its Node to start again' })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    onTestFinished(() => {
      delete globals.worfy
    })
    const [resolve, fix] = followRows(context({ prInbox: inbox([pull()]) }))
    expect(await fix!.run()).toBe('Fix checks is already starting for owner/web#118: wait for its Session, or close its Node to start again')
    await resolve!.run()
    expect(asked).toEqual([
      { channel: 'actions.prFollow', input: { projectId: 'p1', repo: 'owner/web', pr: 118, action: 'fixChecks' } },
      { channel: 'actions.prFollow', input: { projectId: 'p1', repo: 'owner/web', pr: 118, action: 'resolveConflicts' } },
    ])
  })

  it('the rows say what the Ticket\'s button and its «▾» say: the same text when active, the same reason when not', async () => {
    const snapshot = inbox([pull()])
    const templates = { ...defaultActionTemplates('plugin'), fixChecks: '' }
    const model = context().model!
    const globals = globalThis as { worfy?: WorfyBridge }
    globals.worfy = {
      invoke: (channel: string) => {
        if (channel === 'projects.settings.get') return Promise.resolve({ ok: true, value: { actionTemplates: templates } })
        if (channel === 'prInbox.get') return Promise.resolve({ ok: true, value: snapshot })
        if (channel === 'workflow.open') return Promise.resolve({ ok: true, value: { ...model, root: mine.path } })
        return Promise.resolve({ ok: false, error: `${channel}: not in this test` })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    Element.prototype.scrollIntoView = () => undefined
    onTestFinished(() => {
      delete globals.worfy
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    })
    const { default: PrFollow } = await import('../../src/renderer/canvas/actions/PrFollow')
    const ticket9 = model.tickets.find((each) => each.num === 9)!
    const commands = followRows(context({ project: mine, prInbox: snapshot }))
    const { unmount } = render(
      <>
        <PrFollow subject={{ kind: 'ticket', projectId: mine.id, root: mine.path, ticket: ticket9 }} />
        <PaletteBody commands={commands} empty="Nothing matches" onClose={() => undefined} />
      </>,
    )
    onTestFinished(unmount)
    const option = (id: string) => document.querySelector<HTMLElement>(`[data-testid="palette-option"][data-command="${id}"]`)
    // By test id, not by role: the palette is a modal window, and what lies outside it is hidden from the role queries.
    const button = await screen.findByTestId('action-pr-follow')
    expect(button.textContent).toBe('Resolve conflicts')
    await waitFor(() => expect(button.getAttribute('title')).toBe(`/worfy:pr-fix conflicts owner/web#118 ${SHA}`))
    const resolve = option('pr-follow:resolveConflicts:owner/web#118')!
    expect([resolve.getAttribute('title'), resolve.getAttribute('aria-disabled')]).toEqual([button.getAttribute('title'), button.getAttribute('aria-disabled')])

    fireEvent.click(screen.getByTestId('action-pr-follow-more'))
    const item = await screen.findByTestId('action-pr-follow-item-fixChecks-owner/web#118')
    expect(item.textContent).toBe('Fix checks')
    const fix = option('pr-follow:fixChecks:owner/web#118')!
    expect(item.getAttribute('title')).toBe('Set the Fix checks template in Project settings')
    expect([fix.getAttribute('title'), fix.getAttribute('aria-disabled')]).toEqual([item.getAttribute('title'), item.getAttribute('aria-disabled')])
    expect(within(fix).getByTestId('palette-option-note').textContent).toBe('Set the Fix checks template in Project settings')
  })
})
