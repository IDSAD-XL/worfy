// The period summary and the Span panel of Work track (src/renderer/work-track/SummaryRow.tsx, SpanPanel.tsx;
// worfy-work-track ticket 10): the summary row — hours by Epic, hours of work in total with parallel
// Subagents counted once, merged PRs, Runs, no-data gaps — and a click on a Span, which opens the panel:
// what it is, the table (When, Duration, Epic, Ticket, PR, Outcome), Open Session, Open Run, Open PR and the
// source; Esc and ✕ close it.
//
// Main is a fake bridge: `workTrack.read` answers the facts below with the model's own summary (summary.ts),
// as the service of ticket 08 does; `projects.list` and `workflow.open` give the Project its repository page;
// `ledger.read` (Epic worfy-limits-ledger, ticket 09) answers a made-up ledger of the scope asked: «Limits by
// Epic» with the period's total beside «Hours by Epic», the period's panel «Where the Limits went» with its tabs,
// and the Span panel's tokens, share read from the cache and estimate. The week is at 58% and W is 58 API
// dollars, so k is 1% of the week per dollar.
// «Today» is Thursday 5 November 2026, 14:00 local; the Day shown is Wednesday 4 November.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LedgerScope, LedgerView } from '../../src/shared/ipc/ledger'
import type { WorkTrackView } from '../../src/shared/ipc/work-track'
import { REASONS } from '../../src/shared/usage/share-estimate.mjs'
import type { Period, SessionInfo, WorkFact } from '../../src/shared/work-track/facts'
import { summarize } from '../../src/shared/work-track/summary'
import { RunsView } from '../../src/renderer/flight-recorder/RunsView'
import { resetRunHistory, useRunHistory } from '../../src/renderer/flight-recorder/store'
import { setView, useNavigation } from '../../src/renderer/session/navigation'
import { resetWorkTrack, runsTabOf, setPeriod, useWorkTrack } from '../../src/renderer/work-track/store'

const at = (day: number, hour: number, minute = 0): string => new Date(2026, 10, day, hour, minute).toISOString()
const NOW = new Date(2026, 10, 5, 14, 0)
const PROJECT = 'p-1'
const ROOT = '/work/CanvasForAI'
const REPO = 'https://github.com/someone/worfy'
const RUN = '2026-11-04T08-00-00-000Z-a1b2c3'

const FACTS: WorkFact[] = [
  { id: `run:${RUN}`, kind: 'run', start: at(4, 8), end: at(4, 12), outcome: 'ok', session: null, epic: 'worfy-alpha', source: 'journal', title: 'Run · worfy-alpha' },
  { id: `wave:${RUN}:1`, kind: 'wave', start: at(4, 8, 5), end: at(4, 11, 50), outcome: 'ok', session: 's-orch', parent: `run:${RUN}`, epic: 'worfy-alpha', source: 'journal', title: 'Wave 1 · tickets 01, 02' },
  // A Wave started by hand: its marker, no Run.
  { id: 'wave-marker:worfy/worfy-beta-wave-1', kind: 'wave', start: at(4, 15), end: at(4, 16), outcome: 'ok', session: null, epic: 'worfy-beta', ticket: '07', source: 'wave-marker', title: 'Wave · tickets 07' },
  { id: 'turn:t1', kind: 'turn', start: at(4, 9), end: at(4, 9, 30), outcome: 'ok', session: 's-orch', source: 'transcript', title: 'Orchestrator' },
  // Two Subagents working the same hour, 09:00–10:00 and 09:30–10:30: an hour and a half of work, not two.
  { id: 'subagent:s-orch:a1', kind: 'subagent', start: at(4, 9), end: at(4, 10), outcome: 'ok', session: 's-orch', epic: 'worfy-alpha', ticket: '01', pr: 1501, source: 'transcript', title: 'impl-01' },
  { id: 'subagent:s-orch:a2', kind: 'subagent', start: at(4, 9, 30), end: at(4, 10, 30), outcome: 'rejected', session: 's-orch', epic: 'worfy-alpha', ticket: '02', source: 'transcript', title: 'verify-02' },
  { id: 'gate:wt/1', kind: 'gate', start: at(4, 13), end: at(4, 13, 10), outcome: 'failed', session: null, source: 'gate-log', title: 'gate fast' },
  { id: 'gh-pr:1501', kind: 'pr', start: at(4, 7), end: at(4, 12, 30), outcome: 'ok', session: null, epic: 'worfy-alpha', ticket: '01', pr: 1501, source: 'github', title: '#1501 Ticket 01' },
  { id: 'gh-run:91', kind: 'ci', start: at(4, 12), end: at(4, 12, 12), outcome: 'failed', session: null, epic: 'worfy-alpha', ticket: '01', pr: 1501, source: 'github', title: 'ci' },
  { id: 'ticket-status:abc123:worfy-alpha/01', kind: 'ticket-status', start: at(4, 12, 31), end: at(4, 12, 31), outcome: 'ok', session: null, epic: 'worfy-alpha', ticket: '01', pr: 1501, source: 'git', title: '01 claimed → done' },
]
const SESSIONS: SessionInfo[] = [{ id: 's-orch', name: 'Orchestrator', vendor: 'claude', hidden: false, archived: false }]

function viewFor(projectId: string, period: Period, facts: readonly WorkFact[]): WorkTrackView {
  const input = { period, now: NOW.toISOString(), facts: [...facts], sessions: SESSIONS, gaps: [] }
  return { projectId, ...input, summary: summarize(input), loading: [] }
}

// ── the ledger ──────────────────────────────────────────────────────────────

/** The totals of `weight` API dollars over `tokens` tokens, `cached` of the context read from the cache. */
const totals = (tokens: number, weight: number, cached: number | null = 0.9): LedgerView['ledger']['total'] => ({
  responses: 3,
  input: tokens * 0.05,
  output: tokens * 0.05,
  cacheRead: tokens * 0.85,
  cacheWrite: tokens * 0.05,
  tokens,
  weight,
  cacheReadShare: cached,
})
/** A row of a slice. */
const row = (key: string, label: string, tokens: number, weight: number, cached: number | null = 0.9) => ({ key, label, ...totals(tokens, weight, cached) })
type Row = ReturnType<typeof row>
const totalOf = (rows: readonly Row[], cached = 0.9): LedgerView['ledger']['total'] =>
  totals(
    rows.reduce((sum, each) => sum + each.tokens, 0),
    rows.reduce((sum, each) => sum + each.weight, 0),
    cached,
  )
const OTHERS = row('other-projects', 'Other Projects on this Machine', 1_500_000, 9)
const ESTIMATE = { estimate: true as const, utilization: 0.58, since: 0, until: 1, weight: 58, k: 0.01, low: 0.575 / 58, high: 0.585 / 58, unreadable: 0 }
const NO_ESTIMATE = { estimate: false as const, reason: 'below-minimum' as const, why: REASONS['below-minimum'], utilization: 0.02, since: 0, until: 1, weight: 30, unreadable: 0 }
const SMALL_SHARE = { share: 0.024, low: 0.0238, high: 0.0242 }

/** The ledger of the period: Epics worfy-alpha (18 dollars) and worfy-beta (9), no Epic (5), the other Projects (9). */
function periodLedger(scope: LedgerScope, estimate: boolean): LedgerView {
  const epics = [row('worfy-alpha', 'worfy-alpha', 4_200_000, 18), OTHERS, row('worfy-beta', 'worfy-beta', 2_000_000, 9), row('no-epic', 'No Epic', 500_000, 5, 0.8)]
  return {
    projectId: PROJECT,
    scope,
    now: NOW.toISOString(),
    period: { start: 0, end: 1 },
    ledger: {
      total: totalOf(epics),
      epics,
      tickets: [
        row('worfy-alpha/01', 'worfy-alpha/01', 4_000_000, 10, 0.91),
        OTHERS,
        row('worfy-beta/07', 'worfy-beta/07', 2_000_000, 9, 0.94),
        row('orchestrator:worfy-alpha', 'Orchestrator · worfy-alpha', 200_000, 8, 0.95),
        row('no-ticket', 'No Ticket', 500_000, 5, 0.88),
      ],
      sessions: [],
      roles: [row('implementer', 'Implementer', 3_000_000, 12), row('reviewer', 'Reviewer', 2_000_000, 11), OTHERS, row('orchestrator', 'Orchestrator', 1_700_000, 9)],
      rounds: [row('first', 'First pass', 5_000_000, 25), OTHERS, row('rework:REJECTED', 'Rework · REJECTED', 1_700_000, 7)],
      models: [row('claude-opus-5-5', 'claude-opus-5-5', 6_000_000, 30), OTHERS, row('claude-sonnet-5', 'claude-sonnet-5', 700_000, 2)],
      vendors: [row('claude', 'Claude Code', 6_700_000, 32), OTHERS, row('codex', 'Codex', 300_000, 0, null)],
    },
    cacheLosses: {
      byCause: [
        { cause: 'compaction', losses: 5, tokens: 200_000, cost: 0.2 },
        { cause: 'model-switch', losses: 2, tokens: 300_000, cost: 0.4 },
        { cause: 'limits-wait', losses: 1, tokens: 400_000, cost: 0.4 },
        { cause: 'idle', losses: 41, tokens: 2_000_000, cost: 1.9 },
        { cause: 'tools-changed', losses: 0, tokens: 0, cost: 0 },
        { cause: 'unknown', losses: 4, tokens: 100_000, cost: 0.1 },
      ],
      total: { losses: 53, tokens: 3_000_000, cost: 3 },
    },
    calibration: estimate ? ESTIMATE : NO_ESTIMATE,
    share: estimate ? { share: 0.41, low: 0.41 * (0.575 / 0.58), high: 0.41 * (0.585 / 0.58) } : null,
    run: null,
  }
}

/** The ledger of one Ticket, Session or Run: 1.2M tokens, 94% of their context read from the cache, 2.4 dollars. */
function smallLedger(scope: LedgerScope, estimate: boolean, run: LedgerView['run'] = null): LedgerView {
  return {
    ...periodLedger(scope, estimate),
    ledger: { total: totalOf([row('x', 'x', 1_200_000, 2.4)], 0.94), epics: [], tickets: [], sessions: [], roles: [], rounds: [], models: [], vendors: [] },
    cacheLosses: { byCause: [], total: { losses: 0, tokens: 0, cost: 0 } },
    share: estimate ? SMALL_SHARE : null,
    run,
  }
}

/**
 * Main as a fake bridge; `repoUrl` null — the Project's origin is no repository on GitHub; `estimate` false — the week
 * is at 2%, too little for an estimate; `codexRun` — the Run is of Codex: the ledger has no estimate of its share.
 */
function fakeMain(options: { facts?: readonly WorkFact[]; repoUrl?: string | null; estimate?: boolean; codexRun?: boolean } = {}) {
  const calls: { channel: string; input: unknown }[] = []
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'runs.list') return Promise.resolve({ ok: true, value: { runs: [] } })
      if (channel === 'projects.list') return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'CanvasForAI', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 } })
      if (channel === 'workflow.open') return Promise.resolve({ ok: true, value: { root: ROOT, epics: [], tickets: [], error: null, branchErrors: [], repoUrl: options.repoUrl === undefined ? REPO : options.repoUrl } })
      if (channel === 'workflow.close') return Promise.resolve({ ok: true, value: {} })
      if (channel === 'shell.openExternal') return Promise.resolve({ ok: true, value: { url: (input as { url: string }).url } })
      if (channel === 'workTrack.read') {
        const read = input as { projectId: string; period: Period }
        return Promise.resolve({ ok: true, value: viewFor(read.projectId, read.period, options.facts ?? FACTS) })
      }
      if (channel === 'ledger.read') {
        const { scope } = input as { scope: LedgerScope }
        const estimate = options.estimate ?? true
        if (scope.kind === 'period') return Promise.resolve({ ok: true, value: periodLedger(scope, estimate) })
        if (scope.kind !== 'run') return Promise.resolve({ ok: true, value: smallLedger(scope, estimate) })
        const run = { actual: null, estimate: estimate && options.codexRun !== true ? SMALL_SHARE : null, notCounted: null }
        return Promise.resolve({ ok: true, value: smallLedger(scope, estimate, run) })
      }
      return Promise.resolve({ ok: false, error: `not in this test: ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return { calls }
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
  })

/** The Runs tab on Work track, the Day of Wednesday 4 November, the Subagents of the Orchestrator unfolded. */
async function openDay(): Promise<HTMLElement> {
  render(<RunsView activeProjectId={PROJECT} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Work track' }))
  })
  await settle()
  useWorkTrack.setState({ day: new Date(2026, 10, 4).getTime(), expanded: new Set(['s-orch']) })
  await act(async () => {
    await setPeriod('day')
  })
  await settle()
  return screen.getByTestId('work-track')
}

const span = (id: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-span-id="${id}"]`)
  if (found === null) throw new Error(`no span ${id} on the screen`)
  return found
}

async function clickSpan(id: string): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(span(id))
  })
  await settle()
  return screen.getByTestId('work-track-panel')
}

/** The table of the panel as `name → value`. */
function table(panel: HTMLElement): Record<string, string> {
  const rows: Record<string, string> = {}
  for (const row of within(panel).getAllByRole('row')) {
    const name = row.querySelector('th')?.textContent ?? ''
    rows[name] = row.querySelector('td')?.textContent ?? ''
  }
  return rows
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  resetRunHistory()
  resetWorkTrack()
  setView('history')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the summary of the period', () => {
  it('counts the hours of parallel Subagents once, by Epic and in total, with PRs, Runs and gaps', async () => {
    fakeMain()
    await openDay()
    const summary = screen.getByTestId('work-track-summary')
    // Work: Wave 08:05–11:50 and the turn and Subagents inside it, 15:00–16:00 of the hand Wave: 4 h 45 m.
    expect(within(summary).getByTestId('work-track-total').textContent).toBe('4.8 h')
    const epics = within(summary).getAllByTestId('work-track-epic-hours').map((row) => row.textContent)
    // worfy-alpha: the Wave 08:05–11:50 with the Subagents 09:00–10:30 inside it — 3 h 45 m once; the turn has no Epic.
    expect(epics).toEqual(['worfy-alpha3.8 h', 'worfy-beta1.0 h', '—0.5 h'])
    expect(within(summary).getByTestId('work-track-prs').textContent).toBe('1')
    expect(within(summary).getByTestId('work-track-runs').textContent).toBe('1')
    expect(within(summary).getByTestId('work-track-gaps').textContent).toBe('0')
    expect(within(summary).getByTestId('work-track-gaps').closest('[title]')?.getAttribute('title')).toMatch(/^Parts of the period where a source has no data/u)
  })

  it('shows six Epics at most and the rest as «+N»', async () => {
    const epics = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8']
    fakeMain({
      facts: epics.map((epic, index) => ({ id: `w-${epic}`, kind: 'wave', start: at(4, 1 + index), end: at(4, 1 + index, 30 + index), outcome: 'ok', session: null, epic, source: 'wave-marker', title: `Wave ${epic}` })),
    })
    await openDay()
    const summary = screen.getByTestId('work-track-summary')
    expect(within(summary).getAllByTestId('work-track-epic-hours')).toHaveLength(6)
    const more = within(summary).getByTestId('work-track-epic-more')
    expect(more.textContent).toBe('+2')
    expect(more.getAttribute('title')).toBe('e2 0.5 h\ne1 0.5 h')
  })
})

const DAY_PERIOD = { kind: 'day', start: new Date(2026, 10, 4).toISOString() }
const ledgerCalls = (calls: readonly { channel: string; input: unknown }[]) => calls.filter((call) => call.channel === 'ledger.read').map((call) => call.input)
const cells = (row: Element): (string | null)[] => [...row.querySelectorAll('td')].map((cell) => cell.textContent)

async function openLimits(): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.click(within(screen.getByTestId('work-track-limits')).getByTestId('work-track-limits-total'))
  })
  return screen.getByTestId('work-track-limits-panel')
}

async function tab(panel: HTMLElement, name: string): Promise<(string | null)[][]> {
  await act(async () => {
    fireEvent.click(within(panel).getByRole('tab', { name }))
  })
  return within(panel).getAllByTestId('work-track-limits-row').map(cells)
}

describe('the Limits of the period (worfy-limits-ledger ticket 09)', () => {
  it('shows «Limits by Epic» beside «Hours by Epic»: the Epics heaviest first, no Epic «—» last, and the total of the period', async () => {
    const { calls } = fakeMain()
    await openDay()
    const limits = screen.getByTestId('work-track-limits')
    expect(within(limits).getByRole('heading').textContent).toBe('Limits by Epic · estimate from tokens')
    // The other Projects are no Epic of this one: their row is in the panel, not here.
    expect(within(limits).getAllByTestId('work-track-epic-limits').map((each) => each.textContent)).toEqual(['worfy-alpha≈18%', 'worfy-beta≈9.0%', '—≈5.0%'])
    // This Project's share: 18 + 9 + 5 dollars at 1% each; the cache losses 3 dollars.
    const total = within(limits).getByTestId('work-track-limits-total')
    expect(total.textContent).toBe('≈32%of the week · cache losses ≈3.0%')
    expect(total.getAttribute('title')).toMatch(/Other Projects on this Machine ≈9\.0%/u)
    // The Week first, as Work track opens; then the Day on screen.
    expect(ledgerCalls(calls).map((input) => (input as { scope: { period: { kind: string } } }).scope.period.kind)).toEqual(['week', 'day'])
    expect(ledgerCalls(calls).at(-1)).toEqual({ projectId: PROJECT, scope: { kind: 'period', period: DAY_PERIOD } })
    // The hours are still there, unchanged.
    expect(screen.getAllByTestId('work-track-epic-hours').map((each) => each.textContent)).toEqual(['worfy-alpha3.8 h', 'worfy-beta1.0 h', '—0.5 h'])
  })

  it('opens «Where the Limits went» from the total: the tabs, the other Projects as one row with no name, Vendors and the cache losses', async () => {
    fakeMain()
    await openDay()
    const panel = await openLimits()
    expect(within(panel).getByTestId('work-track-limits-title').textContent).toBe("Where the Limits went · Wed 4 Nov 2026 · estimate from tokens at this window's rate (week at 58%)")
    expect(within(panel).getAllByRole('tab').map((each) => each.textContent)).toEqual(['Tickets', 'Roles', 'Rounds', 'Models', 'Vendors', 'Cache losses'])

    // Tickets: share, tokens and the share read from the cache; dollars only in the tooltip, API-equivalent.
    expect(within(panel).getAllByTestId('work-track-limits-row').map(cells)).toEqual([
      ['worfy-alpha/01', '≈10%', '4.0M tok', '91% cached'],
      ['Other Projects on this Machine', '≈9.0%', '1.5M tok', '90% cached'],
      ['worfy-beta/07', '≈9.0%', '2.0M tok', '94% cached'],
      ['Orchestrator · worfy-alpha', '≈8.0%', '200K tok', '95% cached'],
      ['No Ticket', '≈5.0%', '500K tok', '88% cached'],
    ])
    expect(within(panel).getAllByTestId('work-track-limits-row')[0]!.getAttribute('title')).toBe('$10.00 API-equivalent · ≈9.9–10% of the week')

    expect(await tab(panel, 'Vendors')).toEqual([
      ['Claude Code', '≈32%', '6.7M tok', '90% cached'],
      ['Other Projects on this Machine', '≈9.0%', '1.5M tok', '90% cached'],
      ['Codex', '≈0%', '300K tok', '—'],
    ])
    expect((await tab(panel, 'Rounds')).map((each) => each[0])).toEqual(['First pass', 'Other Projects on this Machine', 'Rework · REJECTED'])
    expect((await tab(panel, 'Models')).map((each) => each[0])).toEqual(['claude-opus-5-5', 'Other Projects on this Machine', 'claude-sonnet-5'])

    // Roles: the hint about Eco mode, text with a way to Modes.
    expect((await tab(panel, 'Roles')).map((each) => each[0])).toEqual(['Implementer', 'Reviewer', 'Other Projects on this Machine', 'Orchestrator'])
    expect(within(panel).getByTestId('work-track-limits-eco').textContent).toMatch(/Eco mode/u)
    expect(within(panel).getByRole('button', { name: 'Modes' })).toBeTruthy()

    // Cache losses: the causes that lost anything, with the losses, the tokens written again and their share.
    await act(async () => {
      fireEvent.click(within(panel).getByRole('tab', { name: 'Cache losses' }))
    })
    expect(within(panel).getAllByTestId('work-track-limits-loss').map(cells)).toEqual([
      ['compaction', '5', '200K', '≈0.2%'],
      ['model switch', '2', '300K', '≈0.4%'],
      ['after a Limits wait', '1', '400K', '≈0.4%'],
      ['pause > cache life', '41', '2.0M', '≈1.9%'],
      ['unknown', '4', '100K', '≈0.1%'],
    ])

    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Close Where the Limits went' }))
    })
    expect(screen.queryByTestId('work-track-limits-panel')).toBeNull()
  })

  it('without an estimate shows tokens and «not enough data yet» with the reason', async () => {
    fakeMain({ estimate: false })
    await openDay()
    const limits = screen.getByTestId('work-track-limits')
    expect(within(limits).getAllByTestId('work-track-epic-limits').map((each) => each.textContent)).toEqual(['worfy-alpha4.2M tok', 'worfy-beta2.0M tok', '—500K tok'])
    const total = within(limits).getByTestId('work-track-limits-total')
    expect(total.textContent).toBe('6.7M tokensnot enough data yet')
    expect(total.getAttribute('title')).toBe(`Not enough data yet: ${REASONS['below-minimum']}`)
    const panel = await openLimits()
    expect(within(panel).getByTestId('work-track-limits-title').textContent).toBe('Where the Limits went · Wed 4 Nov 2026 · tokens only')
    expect(within(panel).getByTestId('work-track-limits-why').textContent).toBe(`Not enough data yet: ${REASONS['below-minimum']}`)
    expect(cells(within(panel).getAllByTestId('work-track-limits-row')[0]!)).toEqual(['worfy-alpha/01', '—', '4.0M tok', '91% cached'])

    // Esc closes the panel only: the Runs tab stays on screen.
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' })
    })
    expect(screen.queryByTestId('work-track-limits-panel')).toBeNull()
    expect(useNavigation.getState().view).toBe('history')
  })

  it('in the Span panel: the tokens of the Ticket, the share read from the cache and the estimate', async () => {
    const { calls } = fakeMain()
    await openDay()
    const panel = await clickSpan('subagent:s-orch:a2')
    expect(within(panel).getByTestId('work-track-panel-limits').textContent).toBe('Limits of Ticket worfy-alpha/02 in this periodTokens1.2MRead from cache94%Share of the week≈2.4%')
    expect(ledgerCalls(calls).at(-1)).toEqual({ projectId: PROJECT, scope: { kind: 'ticket', ticket: 'worfy-alpha/02', period: DAY_PERIOD } })
    // The table of the panel is as it was.
    expect(Object.keys(table(panel))).toEqual(['When', 'Duration', 'Epic', 'Ticket', 'PR', 'Outcome'])
  })

  it('in the Span panel: a Wave of a Run counts the Run, a Session turn its Session, a gate run nothing', async () => {
    const { calls } = fakeMain({ estimate: false })
    await openDay()
    let panel = await clickSpan(`wave:${RUN}:1`)
    const limits = within(panel).getByTestId('work-track-panel-limits')
    expect(limits.textContent).toBe('Limits of the RunTokens1.2MRead from cache94%Share of the weeknot enough data yet')
    expect(within(limits).getByText('not enough data yet').getAttribute('title')).toBe(`Not enough data yet: ${REASONS['below-minimum']}`)
    expect(ledgerCalls(calls).at(-1)).toEqual({ projectId: PROJECT, scope: { kind: 'run', run: RUN } })
    panel = await clickSpan('turn:t1')
    expect(within(panel).getByTestId('work-track-panel-limits').textContent).toMatch(/^Limits of the Session in this periodTokens1\.2M/u)
    expect(ledgerCalls(calls).at(-1)).toEqual({ projectId: PROJECT, scope: { kind: 'session', session: 's-orch', period: DAY_PERIOD } })
    const asked = ledgerCalls(calls).length
    panel = await clickSpan('gate:wt/1')
    expect(within(panel).getByTestId('work-track-panel-limits').textContent).toBe('No tokens: this work is of no Session, Ticket or Run')
    expect(ledgerCalls(calls)).toHaveLength(asked)
  })

  it('in the Span panel: a Codex Run shows its tokens and no share', async () => {
    fakeMain({ codexRun: true })
    await openDay()
    const panel = await clickSpan(`wave:${RUN}:1`)
    expect(within(panel).getByTestId('work-track-panel-limits').textContent).toBe('Limits of the RunTokens1.2MRead from cache94%Share of the weekno share: Codex responses are not weighed')
  })
})

describe('the Span panel', () => {
  it('opens on a click on a Subagent: what, when, its Epic, Ticket, PR, Outcome, its Session and the source', async () => {
    fakeMain()
    await openDay()
    expect(screen.queryByTestId('work-track-panel')).toBeNull()
    const panel = await clickSpan('subagent:s-orch:a2')
    expect(within(panel).getByRole('heading').textContent).toBe('verify-02')
    expect(within(panel).getByTestId('work-track-panel-what').textContent).toBe('Subagent · verifier · Orchestrator')
    const rows = table(panel)
    expect(Object.keys(rows)).toEqual(['When', 'Duration', 'Epic', 'Ticket', 'PR', 'Outcome'])
    expect(rows.Duration).toBe('1h 00m')
    expect(rows.Epic).toBe('worfy-alpha')
    expect(rows.Ticket).toBe('02')
    expect(rows.PR).toBe('—')
    expect(rows.Outcome).toBe('rejected')
    expect(within(panel).getByTestId('work-track-panel-source').textContent).toMatch(/^Source: Claude Code transcripts\./u)
    // Only titles: nothing but the names of the facts reaches the panel.
    expect(panel.textContent).not.toMatch(/prompt|message/iu)

    // Open Session: the Session of the Subagent, its transcript in the Session view.
    expect(within(panel).getByRole('button', { name: 'Open Run' })).toHaveProperty('disabled', true)
    expect(within(panel).getByRole('button', { name: 'Open PR' })).toHaveProperty('disabled', true)
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Open Session' }))
    })
    expect(useNavigation.getState().view).toBe('session')
    expect(useNavigation.getState().opened[PROJECT]).toEqual({ nodeId: 'session:s-orch', projectId: PROJECT, external: { sessionId: 's-orch' } })
  })

  it('has no Open Run for a Wave outside a Run, and no Open Session for work of no Session', async () => {
    fakeMain()
    await openDay()
    const panel = await clickSpan('wave-marker:worfy/worfy-beta-wave-1')
    expect(within(panel).getByRole('heading').textContent).toBe('Wave · tickets 07')
    const run = within(panel).getByRole('button', { name: 'Open Run' })
    expect(run).toHaveProperty('disabled', true)
    expect(run.getAttribute('title')).toBe('Not part of an Autopilot Run')
    expect(within(panel).getByRole('button', { name: 'Open Session' })).toHaveProperty('disabled', true)
    expect(table(panel).Ticket).toBe('07')
    expect(within(panel).getByTestId('work-track-panel-source').textContent).toMatch(/^Source: Wave markers\./u)
  })

  it('opens Run history on the Run of a Wave of a Run', async () => {
    const { calls } = fakeMain()
    await openDay()
    const panel = await clickSpan(`wave:${RUN}:1`)
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Open Run' }))
    })
    await settle()
    expect(useRunHistory.getState()).toMatchObject({ projectId: PROJECT, run: RUN })
    expect(runsTabOf(useWorkTrack.getState(), PROJECT)).toBe('history')
    expect(calls.some((call) => call.channel === 'runs.list')).toBe(true)
  })

  it('opens a merged PR on GitHub from its diamond, and says so without a repository page', async () => {
    const { calls } = fakeMain()
    await openDay()
    const panel = await clickSpan('gh-pr:1501')
    expect(within(panel).getByRole('heading').textContent).toBe('#1501 Ticket 01')
    const rows = table(panel)
    expect(rows.PR).toBe('#1501')
    expect(rows.Outcome).toBe('merged')
    expect(rows.Duration).toBe('5h 30m')
    expect(within(panel).getByTestId('work-track-panel-source').textContent).toMatch(/^Source: GitHub\./u)
    const open = within(panel).getByRole('button', { name: 'Open PR' })
    expect(open).toHaveProperty('disabled', false)
    await act(async () => {
      fireEvent.click(open)
    })
    expect(calls.filter((call) => call.channel === 'shell.openExternal').map((call) => call.input)).toEqual([{ url: `${REPO}/pull/1501` }])
  })

  it('opens on a CI run: its outcome, its PR and the source GitHub (ticket 13)', async () => {
    const { calls } = fakeMain()
    await openDay()
    const panel = await clickSpan('gh-run:91')
    expect(within(panel).getByRole('heading').textContent).toBe('ci')
    expect(within(panel).getByTestId('work-track-panel-what').textContent).toBe('CI run')
    const rows = table(panel)
    expect(rows.Duration).toBe('12m 00s')
    expect(rows.Epic).toBe('worfy-alpha')
    expect(rows.Ticket).toBe('01')
    expect(rows.PR).toBe('#1501')
    expect(rows.Outcome).toBe('failed')
    expect(within(panel).getByTestId('work-track-panel-source').textContent).toMatch(/^Source: GitHub\./u)
    expect(within(panel).getByRole('button', { name: 'Open Session' })).toHaveProperty('disabled', true)
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Open PR' }))
    })
    expect(calls.filter((call) => call.channel === 'shell.openExternal').map((call) => call.input)).toEqual([{ url: `${REPO}/pull/1501` }])
  })

  it('opens on a Ticket status change: the moment, the change itself and the source git (ticket 13)', async () => {
    fakeMain()
    await openDay()
    const panel = await clickSpan('ticket-status:abc123:worfy-alpha/01')
    expect(within(panel).getByRole('heading').textContent).toBe('01 claimed → done')
    expect(within(panel).getByTestId('work-track-panel-what').textContent).toBe('Ticket status change')
    const rows = table(panel)
    // A moment: one time, no stretch and no duration.
    expect(rows.When).not.toContain('–')
    expect(rows.Duration).toBe('—')
    expect(rows.Epic).toBe('worfy-alpha')
    expect(rows.Ticket).toBe('01')
    expect(rows.Outcome).toBe('claimed → done')
    expect(within(panel).getByTestId('work-track-panel-source').textContent).toMatch(/^Source: git log of the Ticket files\./u)
  })

  it('keeps Open PR off when the Project has no page on GitHub', async () => {
    fakeMain({ repoUrl: null })
    await openDay()
    const panel = await clickSpan('subagent:s-orch:a1')
    expect(table(panel).PR).toBe('#1501')
    const open = within(panel).getByRole('button', { name: 'Open PR' })
    expect(open).toHaveProperty('disabled', true)
    expect(open.getAttribute('title')).toMatch(/^No page of the repository/u)
  })

  it('closes on ✕ and on Esc, and Esc then goes back to the Canvas as before', async () => {
    fakeMain()
    await openDay()
    let panel = await clickSpan('gate:wt/1')
    expect(table(panel).Outcome).toBe('failed')
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Close the details' }))
    })
    expect(screen.queryByTestId('work-track-panel')).toBeNull()

    panel = await clickSpan('gate:wt/1')
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' })
    })
    expect(screen.queryByTestId('work-track-panel')).toBeNull()
    // The press closed the panel only: the Runs tab is still on screen; the next one goes to the Canvas.
    expect(useNavigation.getState().view).toBe('history')
    await act(async () => {
      fireEvent.keyDown(document.body, { key: 'Escape' })
    })
    expect(useNavigation.getState().view).toBe('canvas')
  })
})
