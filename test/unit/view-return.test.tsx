// Esc out of a Code story and out of the Runs view goes back to where they were opened (worfy-project-panel ticket 10):
// the conversation of a Session — the same Session —, the Canvas or another view. Opened from outside the views — the
// Command palette, a toast — they go back to the Canvas, as before. The views are drawn as the shell mounts them
// (StoryScreen, RunHistoryView) over a fake main.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { parseStory } from '../../src/shared/stories/parse'
import type { Story, StoryFile } from '../../src/shared/stories/schema'
import type { Epic, Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { autopilotStateSchema } from '../../src/shared/ipc/autopilot'
import { installRunStopToasts, openRunHistory } from '../../src/renderer/flight-recorder/open'
import { RunHistoryView } from '../../src/renderer/flight-recorder/RunHistoryView'
import { resetStopToasts, stopToastKey } from '../../src/renderer/flight-recorder/stop-toast'
import { resetRunHistory } from '../../src/renderer/flight-recorder/store'
import { buildCommands, type CommandContext } from '../../src/renderer/palette/commands'
import { backFromTurn, forgetReturnPlaces, openSession, openSessionTurn, setView, useNavigation } from '../../src/renderer/session/navigation'
import { VIEWS } from '../../src/renderer/shell/views'
import { openMadeStory, openStoryFile } from '../../src/renderer/stories/open'
import { StoryScreen } from '../../src/renderer/stories/StoryView'
import { openEpicStoryOf, showMadeStoryToast } from '../../src/renderer/stories/use-story-toasts'
import { pressToastAction, resetToasts, toasts } from '../../src/renderer/toast/toasts'

const PROJECT = 'demo-cart-0000000a'
const SESSION = { nodeId: 'orchestrator-1', projectId: PROJECT }
const STOPPED_RUN = '2026-10-17T22-29-32-707Z-58e783'
const FIXTURES = join(import.meta.dirname, '..', '..', 'harness', 'bin', 'tests', 'fixtures', 'code-story')

function storyOf(name: string): StoryFile {
  const parsed = parseStory(readFileSync(join(FIXTURES, `${name}.md`), 'utf8'), { committed: true })
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.story
}

const STORY = storyOf('pr-en')
const EPIC: Epic = {
  epic: 'demo-cart',
  hasSpec: true,
  hasMap: false,
  title: 'Demo cart',
  stories: [
    { kind: 'epic', path: 'demo-cart/story.md', ticket: null, version: 'a1' },
    { kind: 'pr', path: 'demo-cart/stories/04-cart-total.md', ticket: '04', version: 'b2' },
  ],
}

const TICKET_04: Ticket = {
  epic: 'demo-cart',
  num: 4,
  slug: 'cart-total',
  title: 'Cart total',
  statusRaw: 'done',
  state: 'done',
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
}

/** The handlers main's events reach, by channel: what the fake bridge was asked to deliver. */
let handlers: Map<string, (payload: unknown) => void>

beforeEach(() => {
  handlers = new Map()
  const bridge = {
    invoke: (channel: string) => {
      if (channel === 'stories.read') return Promise.resolve({ ok: true, value: { ok: true, story: STORY, path: 'demo-cart/stories/04-cart-total.md', dir: 'demo-cart/stories' } })
      if (channel === 'runs.list') return Promise.resolve({ ok: true, value: { runs: [] } })
      return Promise.resolve({ ok: false, error: `not in this test: ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, handler)
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  setView('canvas')
})

afterEach(() => {
  cleanup()
  resetRunHistory()
  resetToasts()
  resetStopToasts()
  forgetReturnPlaces()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  useNavigation.setState({ view: 'canvas', opened: {}, offCanvas: {} })
})

const press = (key: string) => fireEvent.keyDown(document.body, { key })
const view = () => useNavigation.getState().view

/** The Code story as the shell mounts it, opened through `open` while the window shows what the test set up. */
async function storyFrom(open: () => Promise<unknown> | void): Promise<void> {
  render(<StoryScreen activeProjectId={PROJECT} />)
  await act(async () => {
    await open()
  })
  expect(view()).toBe('story')
}

/** Run history as the shell mounts it, opened through `open`. */
async function runsFrom(open: () => Promise<unknown> | unknown): Promise<void> {
  render(<RunHistoryView activeProjectId={PROJECT} />)
  await act(async () => {
    await open()
  })
  expect(view()).toBe('history')
}

describe('Esc out of a Code story', () => {
  it('opened from the conversation of a Session goes back to that Session', async () => {
    act(() => openSession(SESSION))
    await storyFrom(() => openStoryFile(PROJECT, 'demo-cart/stories/04-cart-total.md'))
    press('Escape')
    expect(view()).toBe('session')
    expect(useNavigation.getState().opened[PROJECT]).toEqual(SESSION)
  })

  it('opened on the Canvas goes back to the Canvas', async () => {
    await storyFrom(() => openStoryFile(PROJECT, 'demo-cart/stories/04-cart-total.md'))
    press('Escape')
    expect(view()).toBe('canvas')
  })

  it('opened from another view — Pull requests — goes back to it', async () => {
    act(() => setView('pull-requests'))
    await storyFrom(() => openMadeStory(PROJECT, STORY, 'demo-cart/04'))
    press('Escape')
    expect(view()).toBe('pull-requests')
  })

  it('a second Esc on the view it went back to is that view\'s own: the story keeps no place once left', async () => {
    act(() => openSession(SESSION))
    await storyFrom(() => openStoryFile(PROJECT, 'demo-cart/stories/04-cart-total.md'))
    press('Escape')
    act(() => setView('story'))
    press('Escape')
    expect(view()).toBe('canvas')
  })
})

describe('Esc out of Run history', () => {
  it('opened from the conversation of a Session goes back to that Session', async () => {
    act(() => openSession(SESSION))
    await runsFrom(() => openRunHistory(PROJECT))
    press('Escape')
    expect(view()).toBe('session')
    expect(useNavigation.getState().opened[PROJECT]).toEqual(SESSION)
  })

  it('opened again from inside itself — "Open Run" of Work track — still goes back to where it was first opened', async () => {
    act(() => openSession(SESSION))
    await runsFrom(() => openRunHistory(PROJECT))
    await act(() => openRunHistory(PROJECT, 'run-2'))
    press('Escape')
    expect(view()).toBe('session')
  })

  it('opened from a Code story goes back to the story, and the story then back to where it was opened', async () => {
    act(() => openSession(SESSION))
    await storyFrom(() => openStoryFile(PROJECT, 'demo-cart/stories/04-cart-total.md'))
    await runsFrom(() => openRunHistory(PROJECT))
    press('Escape')
    expect(view()).toBe('story')
    press('Escape')
    expect(view()).toBe('session')
  })
})

describe('«Back» of a Sequence opened on a turn (worfy-agent-turn ticket 08)', () => {
  const TURN_AT = Date.UTC(2026, 9, 17, 23, 30)

  it('opened from Run history goes back to Run history once, whose Esc then still goes where it was first opened', async () => {
    await runsFrom(() => openRunHistory(PROJECT))
    act(() => openSessionTurn(SESSION, TURN_AT, 'Run history'))
    expect(view()).toBe('session')
    expect(useNavigation.getState().opened[PROJECT]?.turn?.back).toEqual({ view: 'history', name: 'Run history' })
    act(() => backFromTurn(PROJECT))
    expect(view()).toBe('history')
    // Used up: the Session keeps its turn, with no way back.
    expect(useNavigation.getState().opened[PROJECT]).toEqual({ ...SESSION, turn: { at: TURN_AT, seq: expect.any(Number) } })
    act(() => setView('session'))
    act(() => backFromTurn(PROJECT))
    expect(view()).toBe('session')
    act(() => setView('history'))
    press('Escape')
    expect(view()).toBe('canvas')
  })

  it('opened from the Session view itself has no place to go back to', () => {
    act(() => openSession(SESSION))
    act(() => openSessionTurn(SESSION, TURN_AT, 'Session'))
    expect(useNavigation.getState().opened[PROJECT]).toEqual({ ...SESSION, turn: { at: TURN_AT, seq: expect.any(Number) } })
  })

  it('each ask is a new one, so the same moment asked again opens it again', () => {
    act(() => openSessionTurn(SESSION, TURN_AT, 'Run history'))
    const first = useNavigation.getState().opened[PROJECT]?.turn?.seq
    act(() => openSessionTurn(SESSION, TURN_AT, 'Run history'))
    expect(useNavigation.getState().opened[PROJECT]?.turn?.seq).not.toBe(first)
  })
})

describe('opened from outside the views: back to the Canvas, as before', () => {
  const paletteContext = (): CommandContext => {
    const model: WorkflowModel = { root: '/repo/demo-cart', epics: [EPIC], tickets: [TICKET_04], error: null, branchErrors: [] }
    return { project: { id: PROJECT, name: 'demo-cart', path: '/repo/demo-cart', branch: 'main' }, projects: [], view: 'session', model, layoutNodes: [], history: [], adrs: [], tagFilter: null, createItems: [] }
  }

  it('a Code story from the Command palette: the Epic row and the Ticket row', async () => {
    for (const id of ['code-story:demo-cart', 'code-story:demo-cart/04']) {
      act(() => openSession(SESSION))
      const command = buildCommands(paletteContext()).find((each) => each.id === id)
      expect(command, id).toBeDefined()
      await storyFrom(() => command!.run() as Promise<unknown>)
      press('Escape')
      expect(view(), id).toBe('canvas')
      cleanup()
    }
  })

  it('Run history from the Command palette', async () => {
    act(() => openSession(SESSION))
    const runs = VIEWS.find((entry) => entry.id === 'history')?.button?.command
    await runsFrom(() => runs!.open!({ id: PROJECT }))
    press('Escape')
    expect(view()).toBe('canvas')
  })

  it('the toast of an Epic story', async () => {
    act(() => openSession(SESSION))
    await storyFrom(() => openEpicStoryOf(PROJECT, 'demo-cart', () => [EPIC]))
    press('Escape')
    expect(view()).toBe('canvas')
  })

  it('the toast of a story made by the button', async () => {
    act(() => openSession(SESSION))
    showMadeStoryToast(PROJECT, 'demo-cart/04', STORY as unknown as Story)
    const toast = toasts.getState().toasts.find((each) => each.key === `story-made:${PROJECT}:demo-cart/04`)
    await storyFrom(() => pressToastAction(toast!.id, 0))
    press('Escape')
    expect(view()).toBe('canvas')
  })

  it('the toast of a Run that stopped, as the window installs it (installRunStopToasts)', async () => {
    const installed = Date.now()
    installRunStopToasts(installed)
    act(() => openSession(SESSION))
    const stopped = autopilotStateSchema.parse({
      projectId: PROJECT,
      epic: 'demo-cart',
      status: 'stopped',
      wave: 1,
      backgroundTasks: 0,
      resumesAt: null,
      reason: 'blocked-tickets',
      message: null,
      resumable: [],
      stopping: false,
      ticketsInWork: 0,
      harnessBehind: null,
      run: STOPPED_RUN,
      ended: { at: installed + 1000, duration: 60_000, done: 1, blocked: 1 },
      revision: 1,
    })
    act(() => handlers.get('autopilot.changed')?.(stopped))
    const toast = toasts.getState().toasts.find((each) => each.key === stopToastKey(STOPPED_RUN))
    expect(toast).toBeDefined()
    await runsFrom(() => pressToastAction(toast!.id, 0))
    press('Escape')
    expect(view()).toBe('canvas')
  })
})
