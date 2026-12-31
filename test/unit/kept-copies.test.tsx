// What the window keeps of a Project it leaves (src/renderer/kept-copies.ts, worfy-polish ticket 506): the workflow
// model, the Pipeline, the Sessions, the Results and the conversation of a Project are there in the first render of
// a return, marked `unconfirmed` until a read of this visit has answered. The stores and the Project list are the
// real ones; only the window's bridge is a fake, whose answers the test gives by hand.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { HistorySession, LiveSession } from '../../src/shared/ipc/claude-home'
import type { PipelineSnapshot } from '../../src/shared/ipc/pipeline'
import type { Epic, Ticket, WorkflowDelta, WorkflowModel } from '../../src/shared/workflow/types'

const SHOP = '/repos/shop'
const BLOG = '/repos/blog'
const SAVED = 'cccccccc-0000-4000-8000-000000000003'

type Answer = { ok: true; value: unknown } | { ok: false; error: string }
interface Call {
  channel: string
  input: Record<string, unknown>
  answer: (result: Answer) => Promise<void>
}

let calls: Call[]
let listeners: Map<string, (payload: unknown) => void>
let revision: number

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  calls = []
  listeners = new Map()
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
    on: (channel: string, handler: (payload: unknown) => void) => {
      listeners.set(channel, handler)
      return listeners.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
})

/** The last call of `channel`, by default whatever Project it names. */
const last = (channel: string, root?: string): Call => {
  const found = calls.filter((call) => call.channel === channel && (root === undefined || call.input.root === root || call.input.projectRoot === root || call.input.projectId === root)).at(-1)
  if (found === undefined) throw new Error(`no call of ${channel}`)
  return found
}
const count = (channel: string): number => calls.filter((call) => call.channel === channel).length
const send = (channel: string, payload: unknown): void => act(() => listeners.get(channel)?.(payload))

const ticket = (epic: string, num: number, state = 'open'): Ticket => ({ epic, num, state, title: `${epic} ${num}` }) as unknown as Ticket
const epicOf = (epic: string): Epic => ({ epic, hasSpec: true, hasMap: false, title: null }) as unknown as Epic
const model = (root: string, tickets: Ticket[]): WorkflowModel => ({ root, epics: [...new Set(tickets.map((each) => each.epic))].map(epicOf), tickets, error: null, branchErrors: [] }) as WorkflowModel
const delta = (root: string, tickets: Ticket[]): WorkflowDelta => ({ root, epics: [], tickets, removedEpics: [], removedTickets: [], error: null, branchErrors: [] }) as WorkflowDelta
const pipeline = (root: string, stage: string): PipelineSnapshot => ({ root, pipeline: [], tickets: [{ epic: 'demo', num: 1, stage }], error: null }) as unknown as PipelineSnapshot
const live = (...ids: string[]): LiveSession[] => ids.map((sessionId) => ({ pid: 100, sessionId, cwd: SHOP, status: 'idle', entrypoint: 'cli', name: sessionId }) as LiveSession)
const history = (...ids: string[]): HistorySession[] => ids.map((sessionId) => ({ sessionId, title: `Title ${sessionId}`, size: 10, modifiedAt: 1, live: false }))
const text = (words: string): { type: 'text'; text: string } => ({ type: 'text', text: words })

/** The Projects the window lists; the first of them is active. */
async function list(...paths: string[]): Promise<void> {
  const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
  const projects = paths.map((path) => ({ id: path, name: path.slice(path.lastIndexOf('/') + 1), path, branch: 'main' }))
  act(() => acceptProjectsState({ projects, activeId: paths[0] ?? null, revision: (revision += 1) } as never))
}

/** A view of one store that goes from Project to Project; `renders` holds what each render saw. */
async function viewOf<T>(store: () => Promise<(root: string | undefined) => T>, root: string) {
  const use = await store()
  const renders: { root: string; seen: T }[] = []
  const hook = renderHook(
    ({ at }: { at: string }) => {
      const seen = use(at)
      renders.push({ root: at, seen })
      return seen
    },
    { initialProps: { at: root } },
  )
  return {
    now: () => hook.result.current,
    unmount: () => hook.unmount(),
    /** Shows `next` and answers what the first render of it saw. */
    go: (next: string): T => {
      const before = renders.length
      hook.rerender({ at: next })
      const first = renders[before]
      if (first === undefined || first.root !== next) throw new Error('nothing was drawn')
      return first.seen
    },
  }
}

const workflow = async () => (await import('../../src/renderer/workflow/useWorkflow')).useWorkflow
const pipelines = async () => (await import('../../src/renderer/pipeline/usePipeline')).usePipeline
const sessions = async () => (await import('../../src/renderer/claude-home/useClaudeHome')).useClaudeHome
const transcripts = async () => {
  const { useSessionTranscript } = await import('../../src/renderer/claude-home/useClaudeHome')
  return (root: string | undefined) => useSessionTranscript(root, SAVED)
}
const results = async () => {
  const { useResults } = await import('../../src/renderer/project-panel/results-store')
  return (projectId: string | undefined) => useResults(projectId as string)
}

describe('the workflow model of a Project the window comes back to', () => {
  it('is there in the first render, unconfirmed, until the fresh answer takes its place', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(workflow, SHOP)
    await last('workflow.open').answer({ ok: true, value: model(SHOP, [ticket('demo', 1)]) })
    expect(view.now().unconfirmed).toBeUndefined()

    view.go(BLOG)
    expect(last('workflow.close').input).toEqual({ root: SHOP })
    const first = view.go(SHOP)
    expect(first.model?.tickets).toEqual([ticket('demo', 1)])
    expect(first.unconfirmed).toBe(true)

    await last('workflow.open', SHOP).answer({ ok: true, value: model(SHOP, [ticket('demo', 1, 'done'), ticket('demo', 2)]) })
    expect(view.now().model?.tickets).toEqual([ticket('demo', 1, 'done'), ticket('demo', 2)])
    expect(view.now().unconfirmed).toBeUndefined()
  })

  it('puts a delta that comes before the answer on the fresh model, not on the old copy', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(workflow, SHOP)
    await last('workflow.open').answer({ ok: true, value: model(SHOP, [ticket('demo', 1)]) })
    view.go(BLOG)
    view.go(SHOP)

    send('workflow.changed', delta(SHOP, [ticket('demo', 1, 'done')]))
    expect(view.now().model?.tickets, 'the old copy takes no change').toEqual([ticket('demo', 1)])
    expect(view.now().unconfirmed).toBe(true)

    await last('workflow.open', SHOP).answer({ ok: true, value: model(SHOP, [ticket('demo', 1, 'work'), ticket('demo', 2)]) })
    expect(view.now().model?.tickets, 'the change is not lost').toEqual([ticket('demo', 1, 'done'), ticket('demo', 2)])
  })

  it('shows why a read failed in place of the old copy', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(workflow, SHOP)
    await last('workflow.open').answer({ ok: true, value: model(SHOP, [ticket('demo', 1)]) })
    view.go(BLOG)
    view.go(SHOP)
    await last('workflow.open', SHOP).answer({ ok: false, error: 'workflow.open: the folder is gone' })
    expect(view.now()).toEqual({ model: undefined, error: 'workflow.open: the folder is gone' })
  })

  it('is not confirmed by the late answer to the read of an earlier visit', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(workflow, SHOP)
    await last('workflow.open').answer({ ok: true, value: model(SHOP, [ticket('demo', 1)]) })
    view.go(BLOG)
    view.go(SHOP)
    const late = last('workflow.open', SHOP)
    view.go(BLOG)
    view.go(SHOP)
    await late.answer({ ok: true, value: model(SHOP, [ticket('demo', 7)]) })
    expect(view.now().unconfirmed).toBe(true)
    await last('workflow.open', SHOP).answer({ ok: true, value: model(SHOP, [ticket('demo', 8)]) })
    expect(view.now().model?.tickets).toEqual([ticket('demo', 8)])
  })

  it('goes with a Project taken off the list, while it is hidden and while it is shown', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(workflow, SHOP)
    await last('workflow.open').answer({ ok: true, value: model(SHOP, [ticket('demo', 1)]) })
    view.go(BLOG)
    await last('workflow.open').answer({ ok: true, value: model(BLOG, [ticket('posts', 1)]) })
    await list(BLOG)
    await list(BLOG, SHOP)
    expect(view.go(SHOP).model, 'taken off the list while hidden').toBeUndefined()

    await list(SHOP)
    await list(SHOP, BLOG)
    expect(view.go(BLOG).model, 'taken off the list, its copy kept by nobody').toBeUndefined()
    await last('workflow.open', BLOG).answer({ ok: true, value: model(BLOG, [ticket('posts', 1)]) })
    await list(SHOP)
    view.go(SHOP)
    await list(SHOP, BLOG)
    expect(view.go(BLOG).model, 'taken off the list while shown').toBeUndefined()
  })
})

describe('the Pipeline of a Project the window comes back to', () => {
  it('is there in the first render, and a snapshot that comes before the answer is the newer one', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(pipelines, SHOP)
    await last('pipeline.get').answer({ ok: true, value: pipeline(SHOP, 'queued') })
    view.go(BLOG)
    expect(last('pipeline.close').input).toEqual({ root: SHOP })
    const first = view.go(SHOP)
    expect(first).toEqual({ snapshot: pipeline(SHOP, 'queued'), error: undefined, unconfirmed: true })

    send('pipeline.changed', pipeline(SHOP, 'done'))
    expect(view.now().snapshot).toEqual(pipeline(SHOP, 'queued'))
    await last('pipeline.get', SHOP).answer({ ok: true, value: pipeline(SHOP, 'ci') })
    expect(view.now()).toEqual({ snapshot: pipeline(SHOP, 'done'), error: undefined })
  })

  it('shows why a read failed in place of the old copy, and goes with its Project', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(pipelines, SHOP)
    await last('pipeline.get').answer({ ok: true, value: pipeline(SHOP, 'queued') })
    view.go(BLOG)
    view.go(SHOP)
    await last('pipeline.get', SHOP).answer({ ok: false, error: 'pipeline.get: no Profile' })
    expect(view.now()).toEqual({ snapshot: undefined, error: 'pipeline.get: no Profile' })

    view.go(BLOG)
    await last('pipeline.get').answer({ ok: true, value: pipeline(BLOG, 'queued') })
    view.go(SHOP)
    await list(SHOP)
    await list(SHOP, BLOG)
    expect(view.go(BLOG).snapshot).toBeUndefined()
  })
})

describe('the Sessions of a Project the window comes back to', () => {
  it('are there in the first render, unconfirmed until the whole list is read, also when main pushes the live ones first', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(sessions, SHOP)
    await last('claudeHome.sessions').answer({ ok: true, value: { live: live('a'), history: history('a', 'b') } })
    expect(view.now().unconfirmed).toBeUndefined()
    view.go(BLOG)
    expect(last('claudeHome.close').input).toEqual({ projectRoot: SHOP })
    const first = view.go(SHOP)
    expect(first.live).toEqual(live('a'))
    expect(first.history).toEqual(history('a', 'b'))
    expect(first.unconfirmed).toBe(true)

    await last('claudeHome.watchLive', SHOP).answer({ ok: true, value: { version: 1, result: { ok: true, value: { live: live('c') } } } })
    expect(view.now().live).toEqual(live('c'))
    expect(view.now().unconfirmed, 'the history is still the old one').toBe(true)
    await last('claudeHome.sessions', SHOP).answer({ ok: true, value: { live: live('a'), history: history('a', 'c') } })
    expect(view.now().live, 'the pushed list is the newer one').toEqual(live('c'))
    expect(view.now().history).toEqual(history('a', 'c'))
    expect(view.now().unconfirmed).toBeUndefined()
  })

  it('give way to the reason a read failed, and are not confirmed by the read of an earlier visit', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(sessions, SHOP)
    await last('claudeHome.sessions').answer({ ok: true, value: { live: live('a'), history: history('a') } })
    view.go(BLOG)
    view.go(SHOP)
    const late = last('claudeHome.sessions', SHOP)
    view.go(BLOG)
    view.go(SHOP)
    await late.answer({ ok: true, value: { live: live('late'), history: history('late') } })
    expect(view.now().unconfirmed).toBe(true)
    expect(view.now().historyAnswer, 'this visit has no answer yet').toBeUndefined()
    expect(view.now().live).toEqual(live('a'))
    await last('claudeHome.sessions', SHOP).answer({ ok: false, error: 'claudeHome.sessions: refused' })
    expect(view.now()).toEqual({ live: undefined, history: [], error: 'claudeHome.sessions: refused', historyAnswer: { refused: 'claudeHome.sessions: refused' } })
  })

  it('go with a Project taken off the list', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(sessions, SHOP)
    await last('claudeHome.sessions').answer({ ok: true, value: { live: live('a'), history: history('a') } })
    view.go(BLOG)
    await list(BLOG)
    await list(BLOG, SHOP)
    expect(view.go(SHOP).live).toBeUndefined()
  })
})

describe('the conversation of a Project the window comes back to', () => {
  const read = (...words: string[]): Answer => ({ ok: true, value: { found: true, events: words.map(text), offsets: words.map((_, index) => index * 10), cursor: { offset: 90, fileId: 'f' }, earlier: 0, more: false } })

  it('is there in the first render and is read again behind it', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(transcripts, SHOP)
    await last('claudeHome.transcript').answer(read('one'))
    view.go(BLOG)
    const first = view.go(SHOP)
    expect(first.events).toEqual([text('one')])
    expect(first.loaded).toBe(true)
    await last('claudeHome.transcript', SHOP).answer(read('one', 'two'))
    expect(view.now().events).toEqual([text('one'), text('two')])
  })

  it('gives way to the reason its read failed', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(transcripts, SHOP)
    await last('claudeHome.transcript').answer(read('one'))
    view.go(BLOG)
    view.go(SHOP)
    await last('claudeHome.transcript', SHOP).answer({ ok: false, error: 'claudeHome.transcript: refused' })
    expect(view.now()).toMatchObject({ events: [], loaded: true, error: 'claudeHome.transcript: refused' })
  })

  it('is one for each Project: the one shown last', async () => {
    await list(SHOP, BLOG)
    const { useSessionTranscript, transcriptStateNow } = await import('../../src/renderer/claude-home/useClaudeHome')
    const other = SAVED.replace(/3$/u, '4')
    const hook = renderHook(({ id }: { id: string }) => useSessionTranscript(SHOP, id), { initialProps: { id: SAVED } })
    await last('claudeHome.transcript').answer(read('one'))
    hook.rerender({ id: other })
    await last('claudeHome.transcript').answer(read('two'))
    hook.unmount()
    expect(transcriptStateNow(SHOP, other).events).toEqual([text('two')])
    expect(transcriptStateNow(SHOP, SAVED).events).toEqual([])
    await list(BLOG)
    expect(transcriptStateNow(SHOP, other).events).toEqual([])
  })
})

describe('the Results of a Project the window comes back to', () => {
  it('are there in the first render, and go with their Project', async () => {
    await list(SHOP, BLOG)
    const view = await viewOf(results, SHOP)
    await last('results.get').answer({ ok: true, value: { projectId: SHOP, results: [{ id: 'one' }] } })
    view.go(BLOG)
    expect(last('results.close').input).toEqual({ projectId: SHOP })
    expect(view.go(SHOP)).toEqual([{ id: 'one' }])
    await last('results.get', SHOP).answer({ ok: true, value: { projectId: SHOP, results: [{ id: 'two' }] } })
    expect(view.now()).toEqual([{ id: 'two' }])
    view.go(BLOG)
    await list(BLOG)
    await list(BLOG, SHOP)
    expect(view.go(SHOP)).toBeNull()
  })

  /** Shows the shop with one Result, leaves it and comes back: its second read is on the way. */
  async function comeBack() {
    await list(SHOP, BLOG)
    const view = await viewOf(results, SHOP)
    await last('results.get').answer({ ok: true, value: { projectId: SHOP, results: [{ id: 'one' }] } })
    view.go(BLOG)
    view.go(SHOP)
    return view
  }

  it('a failed read drops what the earlier visit left', async () => {
    const view = await comeBack()
    expect(view.now()).toEqual([{ id: 'one' }])
    await last('results.get', SHOP).answer({ ok: false, error: 'gone' })
    expect(view.now()).toBeNull()
  })

  it('a failed read keeps the list main has sent in this visit; one sent in an earlier visit goes', async () => {
    const view = await comeBack()
    send('results.changed', { projectId: SHOP, results: [{ id: 'pushed' }] })
    await last('results.get', SHOP).answer({ ok: false, error: 'gone' })
    expect(view.now()).toEqual([{ id: 'pushed' }])
    view.go(BLOG)
    expect(view.go(SHOP)).toEqual([{ id: 'pushed' }])
    await last('results.get', SHOP).answer({ ok: false, error: 'gone' })
    expect(view.now()).toBeNull()
  })

  it('an answer to the read of an earlier visit is dropped, a good one and a failed one', async () => {
    for (const late of [{ ok: true, value: { projectId: SHOP, results: [{ id: 'late' }] } }, { ok: false, error: 'late' }] as Answer[]) {
      const view = await comeBack()
      const old = last('results.get', SHOP)
      view.go(BLOG)
      view.go(SHOP)
      await last('results.get', SHOP).answer({ ok: true, value: { projectId: SHOP, results: [{ id: 'fresh' }] } })
      await old.answer(late)
      expect(view.now()).toEqual([{ id: 'fresh' }])
      view.unmount()
    }
  })
})

describe('what main watches for the window', () => {
  it('ends with the last view of the Project, as before: one close for each open, and no poll of Codex goes on', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
    try {
      const { CODEX_SESSIONS_POLL_MS } = await import('../../src/shared/ipc/claude-home')
      await list(SHOP, BLOG)
      const view = await viewOf(sessions, SHOP)
      await last('claudeHome.sessions').answer({ ok: true, value: { live: live('a'), history: history('a'), codex: true } })
      act(() => void vi.advanceTimersByTime(CODEX_SESSIONS_POLL_MS))
      expect(count('claudeHome.sessions')).toBe(2)
      view.unmount()
      act(() => void vi.advanceTimersByTime(CODEX_SESSIONS_POLL_MS * 3))
      expect(count('claudeHome.sessions')).toBe(2)
      expect(count('claudeHome.close')).toBe(1)
      expect(count('claudeHome.unwatchLive')).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
