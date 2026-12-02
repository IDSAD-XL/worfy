// The chip of the share of the week on a Ticket card and a Session Node (src/renderer/canvas/badges/LimitsShare.tsx,
// worfy-limits-ledger ticket 10) and its words (limits-share.ts), over a stand-in of `ledger.read`: a share with «≈»
// for Claude work with an estimate, tokens without one, and tokens only — never a share, «≈0%» or dollars — for Codex
// work, which weighs nothing in Claude's window.
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { useEffect, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LedgerScope, LedgerView } from '../../src/shared/ipc/ledger'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import LimitsShare, { order } from '../../src/renderer/canvas/badges/LimitsShare'
import { chipText, detailLines, limitsLinesOf, limitsPeriod, limitsWords, refreshLimits, resetLimits, useLimitsDetails, useLimitsLedger, LIMITS_CHANGE_MS, LIMITS_DAYS, LIMITS_POLL_MS } from '../../src/renderer/canvas/badges/limits-share'
import { ledgerRow, ledgerView, NO_ESTIMATE, WITH_ESTIMATE } from './ledger-view'

const PROJECT = 'alpha-0000000a'

function ticket(num: number, epic = 'demo'): Ticket {
  return { epic, num, slug: `t${num}`, title: `Ticket ${num}`, statusRaw: 'open', state: 'open', blockedRaw: null, blockedNums: [], blockedParsed: true, files: [], filesListed: true, fromBranch: null } as Ticket
}

let snapshot: LedgerView
let details: Map<string, LedgerView>
let asked: { scope: LedgerScope }[]
/** Set: an answer to a period waits for this. */
let held: Promise<void> | null

beforeEach(() => {
  resetLimits()
  asked = []
  details = new Map()
  held = null
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: { projectId: string; scope: LedgerScope }) => {
      // The Epic source's own reads (sources/epics.ts): this Project and its Tickets.
      if (channel === 'projects.list') return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'alpha', path: '/repo' }], activeId: PROJECT, revision: 1 } })
      if (channel === 'workflow.open') return Promise.resolve({ ok: true, value: { root: '/repo', epics: [], tickets: [ticket(1), ticket(2)], error: null, branchErrors: [] } satisfies WorkflowModel })
      if (channel !== 'ledger.read') return Promise.resolve({ ok: false, error: `no ${channel}` })
      asked.push({ scope: input.scope })
      if (input.scope.kind === 'period') return (held ?? Promise.resolve()).then(() => ({ ok: true, value: snapshot }))
      const key = input.scope.kind === 'ticket' ? input.scope.ticket : input.scope.kind === 'session' ? input.scope.session : ''
      const view = details.get(key)
      return Promise.resolve(view === undefined ? { ok: false, error: 'none' } : { ok: true, value: view })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  resetLimits()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const ticketSubject = (num: number) => ({ kind: 'ticket' as const, projectId: PROJECT, root: '/repo', ticket: ticket(num) })
const sessionSubject = (sessionId: string) => ({ kind: 'session' as const, projectId: PROJECT, root: '/repo', sessionId })

async function shown(): Promise<void> {
  // The snapshot is read in a microtask after the first subscriber, then answered.
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('the words of a row', () => {
  it('Claude work with an estimate: «≈» and the share, the cache-read share, the API dollars and the window in the tooltip', () => {
    const words = limitsWords(ledgerRow('demo/01', 4_200_000, 0.1, 0.91), WITH_ESTIMATE)!
    expect(chipText(words)).toBe('≈1.5% · 91% cached')
    expect(words.share).toBe(true)
    expect(words.lines).toEqual([
      '≈1.5% of the week: an estimate from tokens at this window’s rate (week at 30%)',
      '4.2M tokens · 91% of the context read from the prompt cache',
      '$0.1000 API-equivalent',
      `The last ${LIMITS_DAYS} days`,
    ])
  })

  it('Claude work without an estimate: the tokens, and why there is no share', () => {
    const words = limitsWords(ledgerRow('demo/01', 12_000, 0.1), NO_ESTIMATE)!
    expect(chipText(words)).toBe('12K tokens · 90% cached')
    expect(words.share).toBe(false)
    expect(words.lines[0]).toBe('No share of the week yet: the week is at 2%')
    expect(words.lines).toContain('$0.1000 API-equivalent')
  })

  it('Codex work weighs nothing: tokens and the cache-read share, never a share of the week, «≈0%» or dollars', () => {
    for (const options of [{}, { claude: false }]) {
      const words = limitsWords(ledgerRow('thr_1', 1_200_000, 0, 0.5), WITH_ESTIMATE, options)!
      expect(chipText(words)).toBe('1.2M tokens · 50% cached')
      expect(words.share).toBe(false)
      expect(words.lines.join('\n')).not.toMatch(/≈|\$|API-equivalent/u)
    }
  })

  it('a Codex Session is never given a share, even when a row of it weighs something', () => {
    const words = limitsWords(ledgerRow('thr_1', 1_200_000, 0.4), WITH_ESTIMATE, { claude: false, dollars: 3 })!
    expect(words.amount).toBe('1.2M tokens')
    expect(words.lines.join('\n')).not.toMatch(/≈|\$/u)
  })

  it('no row, or a row of no tokens, has no words', () => {
    expect(limitsWords(undefined, WITH_ESTIMATE)).toBeNull()
    expect(limitsWords(ledgerRow('demo/01', 0, 0), WITH_ESTIMATE)).toBeNull()
  })

  it('the details: first pass and rework, roles, models, Codex tokens apart, and the cache losses with their causes', () => {
    const view = ledgerView(PROJECT, {
      rounds: [ledgerRow('first', 100, 0.2, 0.9, 'First pass'), ledgerRow('rework:rejected', 100, 0.1, 0.9, 'Rework · rejected')],
      roles: [ledgerRow('implementer', 100, 0.2, 0.9, 'implementer'), ledgerRow('reviewer', 100, 0.1, 0.9, 'reviewer')],
      models: [ledgerRow('claude-opus-5-5', 200, 0.3)],
      vendors: [ledgerRow('claude', 200, 0.3, 0.9, 'Claude Code')],
      losses: [{ cause: 'idle', losses: 2, tokens: 40_000, cost: 0.1 }],
    })
    expect(detailLines(view)).toEqual([
      'First pass ≈3.0% · Rework · rejected ≈1.5%',
      'Roles: implementer ≈3.0%, reviewer ≈1.5%',
      'Models: claude-opus-5-5 ≈4.5%',
      'Cache losses: 2 (pause > cache life 2) · ≈1.5% of the week',
    ])
  })

  it('details with Codex work: its rows have tokens, its own line, and the losses no share', () => {
    const view = ledgerView(PROJECT, {
      roles: [ledgerRow('implementer', 300_000, 0, 0.9, 'implementer')],
      vendors: [ledgerRow('codex', 300_000, 0, 0.9, 'Codex')],
      losses: [{ cause: 'unknown', losses: 1, tokens: 20_000, cost: 0.05 }],
    })
    expect(detailLines(view)).toEqual(['Roles: implementer 300K tokens', 'Codex: 300K tokens, no share of Claude’s week', 'Cache losses: 1 (unknown 1) · 20K tokens written again'])
    expect(detailLines(view).join('\n')).not.toMatch(/≈|\$/u)
  })

  it('the cards with a chip: every Ticket the snapshot has tokens for, whatever the padding of its number', () => {
    const view = ledgerView(PROJECT, { tickets: [ledgerRow('demo/01', 10, 0.1), ledgerRow('demo/7', 10, 0), ledgerRow('demo/09', 0, 0), ledgerRow('orchestrator:demo', 10, 0.1)] })
    expect(limitsLinesOf(view, [ticket(1), ticket(7), ticket(9), ticket(2), ticket(1, 'other')])).toEqual({ 'demo/1': true, 'demo/7': true })
    expect(limitsLinesOf(undefined, [ticket(1)])).toEqual({})
  })

  it('the period: a month from the local midnight 27 days back, so today is always inside it', () => {
    for (const day of ['2026-03-02T15:00:00', '2026-03-01T00:30:00', '2026-12-31T23:59:00']) {
      const now = new Date(day).getTime()
      const period = limitsPeriod(now)
      const start = new Date(period.start)
      expect(start.getHours()).toBe(0)
      expect(Math.round((now - start.getTime()) / 86_400_000)).toBeGreaterThanOrEqual(LIMITS_DAYS - 1)
      const end = new Date(start.getFullYear(), start.getMonth() + 1, start.getDate()).getTime()
      expect(end).toBeGreaterThan(now)
    }
  })
})

describe('LimitsShare on a Ticket card and a Session Node', () => {
  it('is the last badge, so its line comes under the others', () => {
    expect(order).toBe(50)
  })

  it('a Ticket with tokens: the chip, its tooltip, and on hover the Ticket’s rounds, roles, models and cache losses', async () => {
    snapshot = ledgerView(PROJECT, { tickets: [ledgerRow('demo/01', 4_200_000, 0.2, 0.91)] })
    details.set('demo/01', ledgerView(PROJECT, { rounds: [ledgerRow('first', 10, 0.2, 0.9, 'First pass')], roles: [ledgerRow('implementer', 10, 0.2, 0.9, 'implementer')] }))
    render(<LimitsShare subject={ticketSubject(1)} />)
    await shown()
    const chip = screen.getByTestId('limits-share')
    expect(chip.textContent).toBe('≈3.0% · 91% cached')
    expect(chip.dataset.share).toBe('true')
    expect(chip.title).toContain('$0.2000 API-equivalent')
    expect(asked.map((each) => each.scope.kind)).toEqual(['period'])
    fireEvent.pointerEnter(chip)
    await shown()
    // The ledger of that one Ticket, by the key the snapshot spelled it with.
    expect(asked[1]?.scope).toMatchObject({ kind: 'ticket', ticket: 'demo/01' })
    expect(screen.getByTestId('limits-share').title).toContain('First pass ≈3.0%')
    expect(screen.getByTestId('limits-share').title).toContain('Roles: implementer ≈3.0%')
  })

  it('a Ticket the snapshot has no tokens for shows nothing', async () => {
    snapshot = ledgerView(PROJECT, { tickets: [ledgerRow('demo/02', 100, 0.1)] })
    const { container } = render(<LimitsShare subject={ticketSubject(1)} />)
    await shown()
    expect(container.textContent).toBe('')
  })

  it('a Session without an estimate shows its tokens', async () => {
    snapshot = ledgerView(PROJECT, { sessions: [ledgerRow('s-1', 850, 0.01, 0.8)], calibration: NO_ESTIMATE })
    render(<LimitsShare subject={sessionSubject('s-1')} />)
    await shown()
    expect(screen.getByTestId('limits-share').textContent).toBe('850 tokens · 80% cached')
    expect(screen.getByTestId('limits-share').dataset.share).toBeUndefined()
  })

  it('a Codex Session shows tokens only: no share of the week, no «≈0%», no dollars', async () => {
    snapshot = ledgerView(PROJECT, { sessions: [ledgerRow('thr_1', 2_000_000, 0, 0.6)] })
    details.set('thr_1', ledgerView(PROJECT, { vendors: [ledgerRow('codex', 2_000_000, 0, 0.6, 'Codex')] }))
    render(<LimitsShare subject={sessionSubject('thr_1')} />)
    await shown()
    const chip = screen.getByTestId('limits-share')
    expect(chip.textContent).toBe('2.0M tokens · 60% cached')
    fireEvent.pointerEnter(chip)
    await shown()
    expect(screen.getByTestId('limits-share').title).toContain('Codex: 2.0M tokens, no share of Claude’s week')
    expect(screen.getByTestId('limits-share').title).not.toMatch(/≈|\$/u)
  })

  it('the Epic source gives the card of a Ticket the snapshot has tokens for the line of the chip; the others keep their height', async () => {
    snapshot = ledgerView(PROJECT, { tickets: [ledgerRow('demo/01', 4_200_000, 0.2, 0.91)] })
    const { default: source } = await import('../../src/renderer/canvas/sources/epics')
    const { cardHeights, epicColumns } = await import('../../src/renderer/canvas/epic-layout')
    const { LIMITS_LINE } = await import('../../src/renderer/canvas/ticket-card')
    const wrapper = ({ children }: { children: ReactNode }) => <ReactFlowProvider>{children}</ReactFlowProvider>
    const context = { projectId: PROJECT, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } } } as Parameters<typeof source.useNodes>[0]
    const { result } = renderHook(() => source.useNodes(context), { wrapper })
    const heightOf = (num: number) => result.current.find((node) => node.type === 'ticket' && node.id.endsWith(`/${num}`))?.height
    const plain = cardHeights([ticket(1), ticket(2)], epicColumns([ticket(1), ticket(2)]))
    await waitFor(() => expect(heightOf(1)).toBe(plain.get(1)! + LIMITS_LINE))
    expect(heightOf(2)).toBe(plain.get(2))
  })

  it('draws nothing on an Epic', async () => {
    snapshot = ledgerView(PROJECT, { tickets: [ledgerRow('demo/01', 100, 0.1)] })
    const { container } = render(<LimitsShare subject={{ kind: 'epic', projectId: PROJECT, root: '/repo', epic: { epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }, tickets: [ticket(1)] }} />)
    await shown()
    expect(container.textContent).toBe('')
  })
})

// worfy-perf ticket 09: every turn of every Session changes costUsd, and each change asked for the ledger.
describe('how often costUsd changes read the ledger', () => {
  /** When each read of the snapshot began, ms from the test's start. */
  const started = (): number[] => times
  let times: number[]
  let zero: number

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    snapshot = ledgerView(PROJECT, {})
    times = []
    zero = Date.now()
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke.bind(bridge) as (channel: string, input: { scope?: LedgerScope }) => unknown
    ;(bridge as { invoke: unknown }).invoke = (channel: string, input: { scope?: LedgerScope }) => {
      if (channel === 'ledger.read' && input.scope?.kind === 'period') times.push(Date.now() - zero)
      return invoke(channel, input)
    }
  })
  afterEach(() => {
    cleanup()
    resetLimits()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  /** The first subscriber of the Project, with its first read answered; the clock stands 60 s later, past the limit. */
  async function subscribed(): Promise<{ unmount(): void }> {
    const { unmount } = renderHook(() => useLimitsLedger(PROJECT))
    await pass(60_000)
    expect(started()).toEqual([0])
    times.length = 0
    zero = Date.now()
    return { unmount }
  }

  it('ten changes within 20 s give one read at once and one at the end of the 20 s', async () => {
    await subscribed()
    for (let n = 0; n < 10; n++) {
      void refreshLimits(PROJECT)
      await pass(1_900)
    }
    expect(started()).toEqual([0])
    await pass(999)
    expect(started()).toEqual([0])
    await pass(1)
    expect(started()).toEqual([0, LIMITS_CHANGE_MS])
    // No other read until the 120 s timer, 60 s after the first change.
    await pass(39_000)
    expect(started()).toEqual([0, LIMITS_CHANGE_MS])
  })

  it('a first subscriber that mounts with a costUsd reads once', async () => {
    renderHook(() => {
      useLimitsLedger(PROJECT)
      useEffect(() => void refreshLimits(PROJECT), [])
    })
    await pass(LIMITS_CHANGE_MS + 1_000)
    expect(started()).toEqual([0])
  })

  it('a change during a read starts no read at its end: one read, 20 s after it', async () => {
    await subscribed()
    let answer = (): void => undefined
    held = new Promise((resolve) => (answer = resolve))
    void refreshLimits(PROJECT)
    await pass(30_000)
    void refreshLimits(PROJECT)
    void refreshLimits(PROJECT)
    answer()
    held = null
    await pass(LIMITS_CHANGE_MS - 1)
    expect(started()).toEqual([0])
    await pass(1)
    expect(started()).toEqual([0, 30_000 + LIMITS_CHANGE_MS])
    // Those changes have had their read: no other follows but the timer's, at 60 s.
    await pass(LIMITS_CHANGE_MS * 3)
    expect(started()).toEqual([0, 50_000, 60_000])
  })

  it('a read that failed holds the next change back too', async () => {
    await subscribed()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    held = Promise.reject(new Error('the window lost main'))
    held.catch(() => undefined)
    await refreshLimits(PROJECT).catch(() => undefined)
    held = null
    void refreshLimits(PROJECT)
    await pass(LIMITS_CHANGE_MS - 1)
    expect(started()).toEqual([0])
    await pass(1)
    expect(started()).toEqual([0, LIMITS_CHANGE_MS])
    warn.mockRestore()
  })

  it('the 120 s timer and opening the ledger read with no limit, and a timer\'s read takes the one set for later', async () => {
    await subscribed()
    // The timer fires LIMITS_POLL_MS after the first subscriber: 60 s from here. A change 1 s before it reads at once.
    await pass(LIMITS_POLL_MS - 60_000 - 1_000)
    void refreshLimits(PROJECT)
    await pass(500)
    void refreshLimits(PROJECT)
    expect(started()).toEqual([59_000])
    await pass(500)
    expect(started()).toEqual([59_000, 60_000])
    // The read set for 79 s is the one the timer made.
    await pass(LIMITS_CHANGE_MS + 5_000)
    expect(started()).toEqual([59_000, 60_000])
    // Within 20 s of a change's read: the details of a chip under the pointer are read at once.
    void refreshLimits(PROJECT)
    await pass(0)
    renderHook(() => useLimitsDetails(PROJECT, { kind: 'session', session: 's-1', period: limitsPeriod(Date.now()) }, true))
    await pass(0)
    expect(asked.at(-1)?.scope.kind).toBe('session')
  })

  it('a timer\'s read asked while one goes on runs right after it, as before', async () => {
    await subscribed()
    let answer = (): void => undefined
    held = new Promise((resolve) => (answer = resolve))
    await pass(50_000)
    void refreshLimits(PROJECT)
    await pass(15_000)
    expect(started()).toEqual([50_000])
    answer()
    held = null
    await pass(0)
    expect(started()).toEqual([50_000, 65_000])
  })

  it('with no one left to show it, the read set for later does not run', async () => {
    const { unmount } = await subscribed()
    void refreshLimits(PROJECT)
    await pass(1_000)
    void refreshLimits(PROJECT)
    unmount()
    await pass(60_000)
    expect(started()).toEqual([0])
  })
})
