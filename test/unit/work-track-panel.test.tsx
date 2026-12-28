// The period summary and the Span panel of Work track (src/renderer/work-track/SummaryRow.tsx, SpanPanel.tsx;
// worfy-work-track ticket 10): the summary row — hours by Epic, hours of work in total with parallel
// Subagents counted once, merged PRs, Runs, no-data gaps — and a click on a Span, which opens the panel:
// what it is, the table (When, Duration, Epic, Ticket, PR, Outcome), Open Session, Open Run, Open PR and the
// source; Esc and ✕ close it.
//
// Main is a fake bridge: `workTrack.watch` (not followed) and `workTrack.read` answer the facts below with the model's own summary (summary.ts),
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
import { EpicOverviewScreen } from '../../src/renderer/epic-overview/EpicOverview'
import { openOrchestratorModes } from '../../src/renderer/autopilot/start-modal'
import { RunsView } from '../../src/renderer/flight-recorder/RunsView'
import { resetRunHistory, useRunHistory } from '../../src/renderer/flight-recorder/store'
import { setView, useNavigation } from '../../src/renderer/session/navigation'
import { resetWorkTrack, runsTabOf, setPeriod, useWorkTrack } from '../../src/renderer/work-track/store'

// The Modes link of the Roles tab: the call is watched, the Session view it would open is not in this test.
vi.mock('../../src/renderer/autopilot/start-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/autopilot/start-modal')>()),
  openOrchestratorModes: vi.fn(),
}))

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
// Two files of the other Projects could not be read: the panel says the estimate errs high.
const ESTIMATE = { estimate: true as const, utilization: 0.58, since: 0, until: 1, weight: 58, k: 0.01, low: 0.575 / 58, high: 0.585 / 58, unreadable: 2 }
const NO_ESTIMATE = { estimate: false as const, reason: 'below-minimum' as const, why: REASONS['below-minimum'], utilization: 0.02, since: 0, until: 1, weight: 30, unreadable: 0 }
const SMALL_SHARE = { share: 0.024, low: 0.0238, high: 0.0242 }
/** What the screens say for Codex work: tokens and no weight. */
const OPEN_TIP = 'Click to open Where the Limits went — by Ticket, role, round, model, Vendor and cache losses.'
const LIMITS_TIP = `Estimate from tokens at this window's rate; work outside this Machine is not counted. ${OPEN_TIP}`
const NO_WEIGHT_TIP ='no share: Codex responses are not weighed: tokens only'

/**
 * The Epics of the period, the heaviest first as the ledger gives them: worfy-alpha (18 dollars), no Epic (12), the
 * other Projects (9), worfy-beta (9), and worfy-gamma, worked only by Codex — 800K tokens and no weight.
 */
const EPICS = [
  row('worfy-alpha', 'worfy-alpha', 4_200_000, 18),
  row('no-epic', 'No Epic', 500_000, 12, 0.8),
  OTHERS,
  row('worfy-beta', 'worfy-beta', 2_000_000, 9),
  row('worfy-gamma', 'worfy-gamma', 800_000, 0, 0.7),
]

/** The ledger of the period, by Epic `epics`. */
function periodLedger(scope: LedgerScope, estimate: boolean, epics: readonly Row[] = EPICS): LedgerView {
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
        row('worfy-gamma/03', 'worfy-gamma/03', 800_000, 0, 0.7),
      ],
      sessions: [],
      roles: [row('implementer', 'Implementer', 3_000_000, 12), row('reviewer', 'Reviewer', 2_000_000, 11), OTHERS, row('orchestrator', 'Orchestrator', 1_700_000, 9)],
      rounds: [row('first', 'First pass', 5_000_000, 25), OTHERS, row('rework:REJECTED', 'Rework · REJECTED', 1_700_000, 7)],
      models: [row('claude-opus-5-5', 'claude-opus-5-5', 6_000_000, 30), OTHERS, row('claude-sonnet-5', 'claude-sonnet-5', 700_000, 2), row('gpt-5.5-codex', 'gpt-5.5-codex', 300_000, 0, null)],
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

/**
 * The ledger of one Ticket, Session or Run: 1.2M tokens, 94% of their context read from the cache, 2.4 dollars; with
 * `codex`, the same tokens of Codex: no weight, and the share k × 0 the service gives such a scope.
 */
function smallLedger(scope: LedgerScope, estimate: boolean, run: LedgerView['run'] = null, codex = false): LedgerView {
  return {
    ...periodLedger(scope, estimate),
    ledger: { total: totalOf([row('x', 'x', 1_200_000, codex ? 0 : 2.4)], 0.94), epics: [], tickets: [], sessions: [], roles: [], rounds: [], models: [], vendors: [] },
    cacheLosses: { byCause: [], total: { losses: 0, tokens: 0, cost: 0 } },
    share: estimate ? (codex ? { share: 0, low: 0, high: 0 } : SMALL_SHARE) : null,
    run,
  }
}

interface FakeMainOptions {
  facts?: readonly WorkFact[]
  /** null — the Project's origin is no repository on GitHub. */
  repoUrl?: string | null
  /** false — the week is at 2%, too little for an estimate. */
  estimate?: boolean
  /** The Run is of Codex: the ledger has no estimate of its share. */
  codexRun?: boolean
  /** The Tickets and Sessions of the Span panel are Codex work: tokens and no weight. */
  codexScope?: boolean
  /** The Epics of the period's ledger. */
  epics?: readonly Row[]
  /** The answers of `ledger.read` for a period wait until the test gives them, in the order it chooses. */
  deferLedger?: boolean
}

/** Main as a fake bridge. */
function fakeMain(options: FakeMainOptions = {}) {
  const calls: { channel: string; input: unknown }[] = []
  /** The answers of `ledger.read` for a period held back with `deferLedger`, in the order they were asked. */
  const held: { period: string; answer: () => void }[] = []
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'runs.list') return Promise.resolve({ ok: true, value: { runs: [] } })
      if (channel === 'projects.list') return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'CanvasForAI', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 } })
      if (channel === 'workflow.open') return Promise.resolve({ ok: true, value: { root: ROOT, epics: [], tickets: [], error: null, branchErrors: [], repoUrl: options.repoUrl === undefined ? REPO : options.repoUrl } })
      if (channel === 'workflow.close') return Promise.resolve({ ok: true, value: {} })
      if (channel === 'shell.openExternal') return Promise.resolve({ ok: true, value: { url: (input as { url: string }).url } })
      if (channel === 'workTrack.read' || channel === 'workTrack.watch') {
        const read = input as { projectId: string; period: Period }
        const view = viewFor(read.projectId, read.period, options.facts ?? FACTS)
        return Promise.resolve({ ok: true, value: channel === 'workTrack.watch' ? { view, live: false } : view })
      }
      if (channel === 'workTrack.unwatch') return Promise.resolve({ ok: true, value: { closed: true } })
      if (channel === 'ledger.read') {
        const { scope } = input as { scope: LedgerScope }
        const estimate = options.estimate ?? true
        if (scope.kind === 'period') {
          const value = periodLedger(scope, estimate, options.epics)
          if (options.deferLedger !== true) return Promise.resolve({ ok: true, value })
          return new Promise((resolve) => held.push({ period: scope.period.kind, answer: () => resolve({ ok: true, value }) }))
        }
        if (scope.kind !== 'run') return Promise.resolve({ ok: true, value: smallLedger(scope, estimate, null, options.codexScope === true) })
        const run = { actual: null, estimate: estimate && options.codexRun !== true ? SMALL_SHARE : null, notCounted: null }
        return Promise.resolve({ ok: true, value: smallLedger(scope, estimate, run) })
      }
      return Promise.resolve({ ok: false, error: `not in this test: ${channel}` })
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return { calls, held }
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve()
  })

/** The Runs tab on Work track, the Day of Wednesday 4 November, the Subagents of the Orchestrator unfolded. */
async function openDay(screenOf = <RunsView activeProjectId={PROJECT} />): Promise<HTMLElement> {
  render(screenOf)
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

const DAY_PERIOD = { kind: 'day', start: new Date(2026, 10, 4).toISOString(), timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone }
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
  it('shows «Limits by Epic» beside «Hours by Epic»: the Epics heaviest first, no Epic «—» last though heavier, a Codex-only Epic by its tokens, and the total of the period', async () => {
    const { calls } = fakeMain()
    await openDay()
    const limits = screen.getByTestId('work-track-limits')
    expect(within(limits).getByRole('heading').textContent).toBe('Limits by Epic · estimate from tokens')
    // The other Projects are no Epic of this one: their row is in the panel, not here. No Epic is the second heaviest
    // in the ledger and still last. worfy-gamma, worked only by Codex, has no weight: its tokens, not «≈0%».
    expect(within(limits).getAllByTestId('work-track-epic-limits').map((each) => each.textContent)).toEqual(['worfy-alpha≈18%', 'worfy-beta≈9.0%', 'worfy-gamma800K tok', '—≈12%'])
    // This Project's share: 18 + 12 + 9 dollars at 1% each; the cache losses 3 dollars.
    const total = within(limits).getByTestId('work-track-limits-total')
    expect(total.textContent).toBe('≈39%of the week · cache losses ≈3.0%▸')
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
      // Codex work: its tokens and cache reads, no share and no dollars.
      ['worfy-gamma/03', '—', '800K tok', '70% cached'],
    ])
    const titles = () => within(panel).getAllByTestId('work-track-limits-row').map((each) => each.getAttribute('title'))
    expect(titles()[0]).toBe('$10.00 API-equivalent · ≈9.9–10% of the week')
    expect(titles().at(-1)).toBe(NO_WEIGHT_TIP)
    expect(within(panel).getByTestId('work-track-limits-unreadable').textContent).toBe('2 files of other Projects could not be read: the estimate errs high.')

    expect(await tab(panel, 'Vendors')).toEqual([
      ['Claude Code', '≈32%', '6.7M tok', '90% cached'],
      ['Other Projects on this Machine', '≈9.0%', '1.5M tok', '90% cached'],
      ['Codex', '—', '300K tok', '—'],
    ])
    expect(titles().at(-1)).toBe(NO_WEIGHT_TIP)
    expect((await tab(panel, 'Rounds')).map((each) => each[0])).toEqual(['First pass', 'Other Projects on this Machine', 'Rework · REJECTED'])
    expect((await tab(panel, 'Models')).map((each) => each.slice(0, 2))).toEqual([
      ['claude-opus-5-5', '≈30%'],
      ['Other Projects on this Machine', '≈9.0%'],
      ['claude-sonnet-5', '≈2.0%'],
      ['gpt-5.5-codex', '—'],
    ])
    expect(titles().at(-1)).toBe(NO_WEIGHT_TIP)

    // Roles: the hint about Eco mode, text with a way to Modes: the Orchestrator's Modes menu of this Project.
    expect((await tab(panel, 'Roles')).map((each) => each[0])).toEqual(['Implementer', 'Reviewer', 'Other Projects on this Machine', 'Orchestrator'])
    expect(within(panel).getByTestId('work-track-limits-eco').textContent).toMatch(/Eco mode/u)
    vi.mocked(openOrchestratorModes).mockClear()
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Modes' }))
    })
    expect(vi.mocked(openOrchestratorModes).mock.calls).toEqual([[PROJECT]])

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

  it('the total looks like a button that opens the breakdown (worfy-polish 194): a disclosure sign that turns while the panel is open, a second click closes it; the hour KPIs have no sign', async () => {
    fakeMain()
    await openDay()
    const total = within(screen.getByTestId('work-track-limits')).getByTestId('work-track-limits-total')
    const sign = () => within(total).getByTestId('work-track-limits-disclosure')
    expect(total.tagName).toBe('BUTTON')
    expect(total.getAttribute('aria-expanded')).toBe('false')
    expect(sign().textContent).toBe('▸')
    expect(sign().getAttribute('aria-hidden')).toBe('true')
    expect(total.getAttribute('title')?.endsWith(`\n${LIMITS_TIP}`)).toBe(true)

    await act(async () => {
      fireEvent.click(total)
    })
    expect(screen.getByTestId('work-track-limits-panel')).toBeTruthy()
    expect(total.getAttribute('aria-expanded')).toBe('true')
    expect(sign().textContent).toBe('▾')

    // A second click on the total closes the panel again.
    await act(async () => {
      fireEvent.click(total)
    })
    expect(screen.queryByTestId('work-track-limits-panel')).toBeNull()
    expect(total.getAttribute('aria-expanded')).toBe('false')
    expect(sign().textContent).toBe('▸')

    // The hour KPIs open nothing: no sign, no aria-expanded. The only sign of the summary is the total's.
    const summary = screen.getByTestId('work-track-summary')
    expect(within(summary).getAllByTestId('work-track-limits-disclosure')).toHaveLength(1)
    for (const id of ['work-track-total', 'work-track-prs', 'work-track-runs', 'work-track-gaps']) {
      const kpi = within(summary).getByTestId(id).closest('.w-wt-kpi')!
      expect(kpi.tagName).toBe('DIV')
      expect(kpi.hasAttribute('aria-expanded')).toBe(false)
      expect(kpi.querySelector('[data-testid="work-track-limits-disclosure"]')).toBeNull()
    }
  })

  it('without an estimate shows tokens and «not enough data yet» with the reason', async () => {
    fakeMain({ estimate: false })
    await openDay()
    const limits = screen.getByTestId('work-track-limits')
    expect(within(limits).getAllByTestId('work-track-epic-limits').map((each) => each.textContent)).toEqual(['worfy-alpha4.2M tok', 'worfy-beta2.0M tok', 'worfy-gamma800K tok', '—500K tok'])
    const total = within(limits).getByTestId('work-track-limits-total')
    // Without a share the total is the same button with the same sign (worfy-polish 194).
    expect(total.textContent).toBe('7.5M tokensnot enough data yet▸')
    expect(total.getAttribute('aria-expanded')).toBe('false')
    expect(total.getAttribute('title')).toBe(`Not enough data yet: ${REASONS['below-minimum']}\n${OPEN_TIP}`)
    const panel = await openLimits()
    expect(total.getAttribute('aria-expanded')).toBe('true')
    expect(within(total).getByTestId('work-track-limits-disclosure').textContent).toBe('▾')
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

  it('in the Span panel: a Codex Session or Ticket shows its tokens and no share, never «≈0%» or dollars', async () => {
    fakeMain({ codexScope: true })
    await openDay()
    let panel = await clickSpan('turn:t1')
    let limits = within(panel).getByTestId('work-track-panel-limits')
    expect(limits.textContent).toBe('Limits of the Session in this periodTokens1.2MRead from cache94%Share of the weekno share: Codex responses are not weighed')
    expect(limits.innerHTML).not.toMatch(/API-equivalent|≈0/u)
    panel = await clickSpan('subagent:s-orch:a2')
    limits = within(panel).getByTestId('work-track-panel-limits')
    expect(limits.textContent).toBe('Limits of Ticket worfy-alpha/02 in this periodTokens1.2MRead from cache94%Share of the weekno share: Codex responses are not weighed')
  })

  it('shows four Epics at most and the rest as «+N» with their shares in the tooltip', async () => {
    const epics = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'].map((epic, index) => row(epic, epic, 1_000_000, 10 - index))
    fakeMain({ epics })
    await openDay()
    const limits = screen.getByTestId('work-track-limits')
    expect(within(limits).getAllByTestId('work-track-epic-limits').map((each) => each.textContent)).toEqual(['e1≈10%', 'e2≈9.0%', 'e3≈8.0%', 'e4≈7.0%'])
    const more = within(limits).getByText('+2')
    expect(more.getAttribute('title')).toBe('e5 ≈6.0%\ne6 ≈5.0%')
  })

  it('keeps the answer of the period on screen: an older answer that comes later is dropped, and another period shows nothing until its own', async () => {
    const { held } = fakeMain({ deferLedger: true })
    render(<RunsView activeProjectId={PROJECT} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Work track' }))
    })
    await settle()
    // The Week is asked as Work track opens, then the Day; both answers wait.
    await act(async () => {
      useWorkTrack.setState({ day: new Date(2026, 10, 4).getTime() })
      void setPeriod('day')
    })
    await settle()
    expect(held.map((each) => each.period)).toEqual(['week', 'day'])
    expect(within(screen.getByTestId('work-track-limits')).getByText('Reading the Limits…')).toBeTruthy()

    // The Day's answer first, then the Week's: the Week's is for a screen that is no longer there.
    await act(async () => {
      held[1]!.answer()
    })
    await settle()
    await act(async () => {
      held[0]!.answer()
    })
    await settle()
    expect(useWorkTrack.getState().limits?.scope).toEqual({ kind: 'period', period: DAY_PERIOD })
    expect(screen.getAllByTestId('work-track-epic-limits')).toHaveLength(4)

    // Another period: the Day's ledger goes at once, and the Week shows «Reading the Limits…» until its answer.
    await act(async () => {
      void setPeriod('week')
    })
    expect(useWorkTrack.getState().limits).toBeUndefined()
    await settle()
    expect(within(screen.getByTestId('work-track-limits')).getByText('Reading the Limits…')).toBeTruthy()
    await act(async () => {
      held[2]!.answer()
    })
    await settle()
    expect(useWorkTrack.getState().limits?.scope).toMatchObject({ kind: 'period', period: { kind: 'week' } })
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

  it('«Open in Sequence» of a Session turn or a Subagent opens its Session in Sequence at the moment it started, with «Back» to Work track (worfy-agent-turn ticket 08)', async () => {
    fakeMain()
    await openDay()
    setView('history')
    let panel = await clickSpan('subagent:s-orch:a2')
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Open in Sequence' }))
    })
    expect(useNavigation.getState().view).toBe('session')
    expect(useNavigation.getState().opened[PROJECT]).toEqual({
      nodeId: 'session:s-orch',
      projectId: PROJECT,
      external: { sessionId: 's-orch' },
      turn: { at: Date.parse(at(4, 9, 30)), seq: expect.any(Number), back: { view: 'history', name: 'Work track' } },
    })

    setView('history')
    panel = await clickSpan('turn:t1')
    await act(async () => {
      fireEvent.click(within(panel).getByRole('button', { name: 'Open in Sequence' }))
    })
    expect(useNavigation.getState().opened[PROJECT]?.turn).toEqual({ at: Date.parse(at(4, 9)), seq: expect.any(Number), back: { view: 'history', name: 'Work track' } })

    // A Wave is no turn: no such button.
    setView('history')
    panel = await clickSpan('wave-marker:worfy/worfy-beta-wave-1')
    expect(within(panel).queryByRole('button', { name: 'Open in Sequence' })).toBeNull()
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

describe('the panels and the keyboard (worfy-polish ticket 530)', () => {
  /** The views as the shell keeps them: mounted, the ones left with `hidden`. */
  function Shell() {
    const shown = useNavigation((state) => state.view)
    return (
      <>
        <div hidden={shown !== 'history'}>
          <RunsView activeProjectId={PROJECT} />
        </div>
        <div hidden={shown !== 'epic-overview'}>
          <EpicOverviewScreen activeProjectId={PROJECT} />
        </div>
      </>
    )
  }
  const esc = (): Promise<void> => act(async () => void fireEvent.keyDown(document.body, { key: 'Escape' }))

  it.each([
    ['the Span panel', 'work-track-panel', () => clickSpan('subagent:s-orch:a1')],
    ['«Where the Limits went»', 'work-track-limits-panel', () => openLimits()],
  ])('%s left open in Runs takes no Esc of the view on screen, and closes on one when Runs is back', async (_what, testId, open) => {
    fakeMain()
    await openDay(<Shell />)
    await open()
    await act(async () => setView('epic-overview'))
    await settle()
    await esc()
    expect(useNavigation.getState().view).toBe('canvas')
    expect(screen.queryByTestId(testId)).not.toBeNull()
    await act(async () => setView('history'))
    await esc()
    expect(screen.queryByTestId(testId)).toBeNull()
    expect(useNavigation.getState().view).toBe('history')
  })

  it('✕ of «Where the Limits went» gives the focus back to the total', async () => {
    fakeMain()
    await openDay()
    const panel = await openLimits()
    const close = within(panel).getByRole('button', { name: 'Close Where the Limits went' })
    act(() => close.focus())
    await act(async () => void fireEvent.click(close))
    expect(screen.queryByTestId('work-track-limits-panel')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('work-track-limits-total'))
  })
})
