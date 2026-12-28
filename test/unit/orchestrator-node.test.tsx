// The Orchestrator Node (src/renderer/canvas/nodes/OrchestratorNode.tsx) against main's view of
// the Orchestrator: asked for once with `orchestrator.view`, then followed on
// `orchestrator.changed`. The answer and a later event can arrive in either order; the bridge is
// a fake whose answer the test releases by hand.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import type { QueuedMessage } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LedgerView } from '../../src/shared/ipc/ledger'
import { ORCHESTRATOR_HEIGHT, ORCHESTRATOR_KIND, ORCHESTRATOR_WIDTH, type OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { ms } from '../time-scale'
import { ledgerRow, ledgerView, NO_ESTIMATE } from './ledger-view'

const BLOCK_OLD = ['— Stage: волна 4', '— Now: старое', '— Next: старое', '— Waiting: ничего'].join('\n')
const BLOCK_NEW = ['— Stage: волна 5', '— Now: новое', '— Next: PR', '— Waiting: ничего'].join('\n')

const view = (version: number, overrides: Partial<OrchestratorView> = {}): OrchestratorView => ({
  projectId: 'alpha-0000000a',
  nodeId: 'orch',
  sessionId: 'pending-1',
  state: 'idle',
  error: null,
  model: 'claude-opus-5-5',
  costUsd: 0.0125,
  statusBlock: BLOCK_OLD,
  version,
  ...overrides,
})

let answer: (value: { view: OrchestratorView | null }) => void
let changed: ((payload: unknown) => void) | undefined
const asked: { channel: string; input: unknown }[] = []

/** The queue of the Session, as `agent.controls` answers it; empty: no answer. */
let queued: QueuedMessage[] = []

let ledger: LedgerView | null = null
let ledgerAsked = 0

beforeEach(() => {
  vi.resetModules()
  queued = []
  ledger = null
  ledgerAsked = 0
  asked.length = 0
  changed = undefined
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      // The Limits ledger's snapshot for the share of the week (worfy-limits-ledger ticket 10): its own stand-in.
      if (channel === 'ledger.read') {
        ledgerAsked += 1
        return Promise.resolve(ledger === null ? { ok: false, error: 'no ledger' } : { ok: true, value: ledger })
      }
      if (channel === 'agent.controls' && queued.length > 0) {
        return Promise.resolve({ ok: true, value: { queue: { items: queued, paused: false }, settings: { model: null, effort: null, permissionMode: 'default' } } })
      }
      asked.push({ channel, input })
      return new Promise((resolve) => (answer = (value) => resolve({ ok: true, value })))
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (channel === 'orchestrator.changed') changed = handler
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount(nodeId = 'orch', data: Record<string, unknown> = {}) {
  const module = await import('../../src/renderer/canvas/nodes/OrchestratorNode')
  const props = { id: nodeId, data: { node: { data } }, selected: false } as unknown as CanvasNodeProps
  render(
    <ReactFlowProvider>
      <module.default {...props} />
    </ReactFlowProvider>,
  )
  return module
}

describe('OrchestratorNode', () => {
  it('declares the kind and size main creates its Node with', async () => {
    const module = await mount()
    expect({ kind: module.kind, w: module.defaultWidth, h: module.defaultHeight }).toEqual({ kind: ORCHESTRATOR_KIND, w: ORCHESTRATOR_WIDTH, h: ORCHESTRATOR_HEIGHT })
  })

  it('subscribes before it asks, and shows the answer', async () => {
    await mount()
    expect(changed).toBeTypeOf('function')
    expect(asked).toEqual([{ channel: 'orchestrator.view', input: { nodeId: 'orch' } }])
    expect(screen.getByTestId('orchestrator-cost').textContent).toBe('—')
    expect(screen.getByTestId('orchestrator-status-block-empty').textContent).toBe('No status block yet')
    await act(async () => answer({ view: view(1) }))
    expect(screen.getByTestId('orchestrator-state').textContent).toBe('idle')
    expect(screen.getByTestId('orchestrator-model').textContent).toBe('claude-opus-5-5')
    // No response of the Session in the ledger yet: no share, the CostCounter's dollars in the tooltip.
    expect(screen.getByTestId('orchestrator-cost').textContent).toBe('—')
    expect(screen.getByTestId('orchestrator-cost').title).toBe('This Session’s share of the week\nNo response of this Session counted yet\n$0.0125 API-equivalent')
    expect(screen.getByTestId('orchestrator-status-block').textContent).toBe(BLOCK_OLD)
  })

  it('shows the share of the week this Session took in place of its price, the dollars in the tooltip «API-equivalent» (worfy-limits-ledger ticket 10)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    onTestFinished(() => void vi.useRealTimers())
    // The live id is temporary: the share is of the Session the Node saved.
    ledger = ledgerView('alpha-0000000a', { sessions: [ledgerRow('saved-1', 3_000_000, 1, 0.95)] })
    await mount('orch', { sessionId: 'saved-1' })
    await act(async () => answer({ view: view(1) }))
    await act(async () => {
      await Promise.resolve()
    })
    const cost = screen.getByTestId('orchestrator-cost')
    // The chip of a Session Node: the share and the cache-read share.
    expect(cost.textContent).toBe('≈15% · 95% cached')
    expect(cost.dataset.share).toBe('true')
    expect(cost.title).toContain('≈15% of the week: an estimate from tokens at this window’s rate (week at 30%)')
    expect(cost.title).toContain('$0.0125 API-equivalent')
    expect(cost.title).not.toContain('Cost of this Session')
    // A turn ends — the cost moves — and the snapshot is read again, 20 s after the read before (worfy-perf ticket 09).
    const before = ledgerAsked
    await act(async () => changed?.(view(2, { costUsd: 0.02 })))
    expect(ledgerAsked).toBe(before)
    await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)))
    expect(ledgerAsked).toBe(before + 1)
  })

  it('on hover, the tooltip adds the Session’s rounds, roles, models and cache losses, as the chip of a Session Node does', async () => {
    ledger = ledgerView('alpha-0000000a', { sessions: [ledgerRow('sdk-1', 3_000_000, 1, 0.95)] })
    await mount()
    await act(async () => answer({ view: view(1, { sessionId: 'sdk-1' }) }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('orchestrator-cost').title).not.toContain('Roles:')
    // The Session's own ledger: the same stand-in answers every read, so its rows are set before the hover.
    ledger = ledgerView('alpha-0000000a', {
      sessions: [ledgerRow('sdk-1', 3_000_000, 1, 0.95)],
      rounds: [ledgerRow('first', 10, 1, 0.9, 'First pass')],
      roles: [ledgerRow('orchestrator', 10, 1, 0.9, 'orchestrator')],
      losses: [{ cause: 'idle', losses: 1, tokens: 10_000, cost: 0.1 }],
    })
    const before = ledgerAsked
    fireEvent.pointerEnter(screen.getByTestId('orchestrator-cost'))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(ledgerAsked).toBe(before + 1)
    const title = screen.getByTestId('orchestrator-cost').title
    expect(title).toContain('First pass ≈15%')
    expect(title).toContain('Roles: orchestrator ≈15%')
    expect(title).toContain('Cache losses: 1 (pause > cache life 1) · ≈1.5% of the week')
  })

  it('a Codex Orchestrator the ledger has not counted yet: no dollars and no share of the week in its tooltip', async () => {
    await mount()
    await act(async () => answer({ view: view(1, { sessionId: 'thr-2', vendor: 'codex', costUsd: 0.0125 }) }))
    await act(async () => {
      await Promise.resolve()
    })
    const cost = screen.getByTestId('orchestrator-cost')
    expect(cost.textContent).toBe('—')
    expect(cost.title).toBe('This Session’s tokens\nNo response of this Session counted yet')
    expect(cost.title).not.toMatch(/\$|of the week/u)
  })

  it('shows the tokens without an estimate', async () => {
    ledger = ledgerView('alpha-0000000a', { sessions: [ledgerRow('sdk-1', 42_000, 0.5)], calibration: NO_ESTIMATE })
    await mount()
    await act(async () => answer({ view: view(1, { sessionId: 'sdk-1' }) }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('orchestrator-cost').textContent).toBe('42K tokens · 90% cached')
    expect(screen.getByTestId('orchestrator-cost').title).toContain('No share of the week yet: the week is at 2%')
  })

  it('a Codex Orchestrator shows tokens only: no share of the week, no «≈0%», no dollars', async () => {
    ledger = ledgerView('alpha-0000000a', { sessions: [ledgerRow('thr-1', 2_500_000, 0, 0.7)] })
    await mount()
    await act(async () => answer({ view: view(1, { sessionId: 'thr-1', vendor: 'codex', costUsd: 0 }) }))
    await act(async () => {
      await Promise.resolve()
    })
    const cost = screen.getByTestId('orchestrator-cost')
    expect(cost.textContent).toBe('2.5M tokens · 70% cached')
    expect(cost.title).not.toMatch(/≈|\$|API-equivalent/u)
  })

  it('keeps a newer change when the older answer arrives after it', async () => {
    await mount()
    act(() => changed?.(view(5, { state: 'busy', statusBlock: BLOCK_NEW })))
    expect(screen.getByTestId('orchestrator-status-block').textContent).toBe(BLOCK_NEW)
    await act(async () => answer({ view: view(3) }))
    expect(screen.getByTestId('orchestrator-status-block').textContent).toBe(BLOCK_NEW)
    expect(screen.getByTestId('orchestrator-state').textContent).toBe('busy')
    // A later change still replaces it.
    act(() => changed?.(view(6, { state: 'error', error: 'Claude Code exited' })))
    expect(screen.getByTestId('orchestrator-state').textContent).toBe('error')
    expect(screen.getByTestId('orchestrator-state').getAttribute('title')).toBe('Claude Code exited')
  })

  it('shows each line of the block on one row, cut with an ellipsis, with the whole line in its title', async () => {
    const long = ['— Stage: волна 8 · ' + 'а'.repeat(80), '— Now: ' + 'б'.repeat(80), '— Next: ' + 'в'.repeat(80), '— Waiting: ' + 'г'.repeat(80)]
    await mount()
    await act(async () => answer({ view: view(1, { statusBlock: long.join('\n') }) }))
    const block = screen.getByTestId('orchestrator-status-block')
    // The text stays verbatim: copying the block gives the four lines as written.
    expect(block.textContent).toBe(long.join('\n'))
    const rows = screen.getAllByTestId('orchestrator-status-line')
    expect(rows.map((row) => row.textContent)).toEqual(long)
    expect(rows.map((row) => row.getAttribute('title'))).toEqual(long)
    for (const row of rows) {
      expect(row.style.whiteSpace).toBe('pre')
      expect(row.style.overflow).toBe('hidden')
      expect(row.style.textOverflow).toBe('ellipsis')
    }
  })

  it('names its button «New Orchestrator Session», with the tooltip that it replaces the current Session; busy, it asks to interrupt first (worfy-polish 108)', async () => {
    await mount()
    await act(async () => answer({ view: view(1) }))
    const button = screen.getByRole('button', { name: 'New Orchestrator Session' })
    expect(button.getAttribute('data-testid')).toBe('orchestrator-new-conversation')
    expect(button.getAttribute('title')).toBe('The current Session goes to the history; the Orchestrator starts again with a clean context.')
    expect((button as HTMLButtonElement).disabled).toBe(false)
    act(() => changed?.(view(2, { state: 'busy' })))
    expect(button.getAttribute('title')).toBe('Interrupt the turn first')
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  // worfy-polish ticket 539: the button ended the agents of a Wave in work without a word.
  it('with live background tasks the button asks first, says how many would end, and starts a new Session at the second answer', async () => {
    await mount()
    await act(async () => answer({ view: view(1, { backgroundTasks: 3 }) }))
    const started = () => asked.filter((each) => each.channel === 'orchestrator.newConversation').map((each) => each.input)
    const question = () => screen.queryByTestId('end-tasks-question')
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    expect(question()?.textContent).toContain('3 background tasks of this Session are still running, and a new Orchestrator Session would end them.')
    fireEvent.click(screen.getByTestId('end-tasks-cancel'))
    expect([question(), started()]).toEqual([null, []])
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    // One of them ended meanwhile: the question and the answer name the number of now.
    act(() => changed?.(view(2, { backgroundTasks: 2 })))
    expect(question()?.textContent).toContain('2 background tasks')
    fireEvent.click(screen.getByTestId('end-tasks-confirm'))
    // While main answers, a second press asks for no second Session: it would close the one just made.
    fireEvent.click(screen.getByTestId('end-tasks-confirm'))
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    expect(started()).toEqual([{ projectId: 'alpha-0000000a', endTasks: 2 }])
    await act(async () => answer({ view: null }))
    expect(question()).toBeNull()
    // Main has answered: the button asks again.
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    fireEvent.click(screen.getByTestId('end-tasks-confirm'))
    expect(started()).toHaveLength(2)
  })

  it("the question says that the person's messages go to the new Session, held; worfy's own are not counted (worfy-polish ticket 568)", async () => {
    queued = [{ id: 'q1', text: 'one' }, { id: 'q2', text: 'worfy: continue', own: true }]
    await mount()
    await act(async () => answer({ view: view(1, { backgroundTasks: 3 }) }))
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    await vi.waitFor(() => expect(screen.getByTestId('end-tasks-queue').textContent).toBe('1 queued message goes to the new Session, held'), { timeout: ms(10_000) })
  })

  it('the question goes when the last background task has ended, and the button then starts at once', async () => {
    await mount()
    await act(async () => answer({ view: view(1, { backgroundTasks: 1 }) }))
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    expect(screen.queryByTestId('end-tasks-question')).not.toBeNull()
    act(() => changed?.(view(2, { backgroundTasks: 0 })))
    expect(screen.queryByTestId('end-tasks-question')).toBeNull()
    fireEvent.click(screen.getByTestId('orchestrator-new-conversation'))
    expect(asked.at(-1)).toEqual({ channel: 'orchestrator.newConversation', input: { projectId: 'alpha-0000000a' } })
  })

  it('idle, it shows what waits for the person: «Needs permission» and «Waits for answer», under the header; a click opens the Session (worfy-polish ticket 408)', async () => {
    await mount()
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    await act(async () => answer({ view: view(1, { sessionId: 'sdk-1' }) }))
    const shown = (): (string | null)[] => screen.queryAllByTestId(/^badge-/u).map((each) => each.textContent)
    const send = (event: object): void => act(() => acceptAgentEvent({ sessionId: 'sdk-1', event } as never))
    expect(shown()).toEqual([])
    send({ type: 'permission_request', requestId: 'r1', subject: 'Bash', toolName: 'Bash', toolUseId: null, input: {}, title: null, description: null, blockedPath: null, suggestions: [], options: [] })
    expect(shown()).toEqual(['Needs permission'])
    send({ type: 'question_request', requestId: 'q1', toolUseId: null, questions: [{ question: 'Which one?', header: 'h', multiSelect: false, options: [] }] })
    expect(shown()).toEqual(['Needs permission', 'Waits for answer'])
    expect(screen.getByTestId('orchestrator-state').textContent).toBe('idle')
    fireEvent.click(screen.getByTestId('badge-needs-permission'))
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { 'alpha-0000000a': { nodeId: 'orch' } } })
    send({ type: 'permission_resolved', requestId: 'r1', decision: 'allow' })
    send({ type: 'question_resolved', requestId: 'q1', outcome: 'cancelled', answers: {} })
    expect(shown()).toEqual([])
  })

  it('a window opened after the request went out asks main for it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    await mount()
    await act(async () => answer({ view: view(1, { sessionId: 'sdk-1' }) }))
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
    expect(asked).toContainEqual({ channel: 'agent.requests', input: { sessionId: 'sdk-1' } })
  })

  it("ignores another Node's views", async () => {
    await mount()
    act(() => changed?.(view(2, { nodeId: 'other', statusBlock: BLOCK_NEW })))
    expect(screen.getByTestId('orchestrator-status-block-empty')).toBeDefined()
    await act(async () => answer({ view: null }))
    expect(screen.getByTestId('orchestrator-state').textContent).toBe('starting')
  })
})
