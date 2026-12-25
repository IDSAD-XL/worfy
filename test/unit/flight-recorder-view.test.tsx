// The Run history screen (src/renderer/flight-recorder/; worfy-flight-recorder ticket 18): the header of the
// night Run (Epic, duration, stop reason, the Tickets by outcome, retries, who started it), the three cards of
// the summary and the span a click selects, the `#N` of a retry on its bar and in its row, the block mark «!»
// with `Waits:`, a cut-off span, the label of a lost source, the thin bars of a collapsed row's children, the
// labels that cross no bar of their row, and the live timeline that follows `runs.patched` and `runs.changed`.
//
// The night Run is test/fixtures/flight-recorder/night-run-view.json: what the service answers for the
// night-Run fixture (test/contract/flight-recorder-night-view.test.ts keeps it so). The other Runs are built
// here from facts with the span model. Main is a fake bridge.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildTimeline, type RunFacts } from '../../src/shared/flight-recorder/spans'
import { summarize, WITHOUT_WORK_NOTE } from '../../src/shared/flight-recorder/summary'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LedgerView } from '../../src/shared/ipc/ledger'
import { diffRunView, runViewSchema, type RunListItem, type RunView } from '../../src/shared/ipc/runs'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { LABEL_GAP } from '../../src/renderer/flight-recorder/label-layout'
import { openRunHistory } from '../../src/renderer/flight-recorder/open'
import { RunHistoryView } from '../../src/renderer/flight-recorder/RunHistoryView'
import { chooseRun, formatDuration, formatLocal, holdsRun, resetRunHistory, selectSpan, setTimeWindow, toggleRow, useRunHistory } from '../../src/renderer/flight-recorder/store'
import { backFromTurn, openSessionTurn, setView, useNavigation } from '../../src/renderer/session/navigation'
import { openOrchestratorModes } from '../../src/renderer/autopilot/start-modal'
import { chooseOption, optionLabels, valueOf } from './own-fields'

// The link «Modes» of the block «Where the Limits went» opens the Orchestrator's Modes menu: watched, not run.
vi.mock('../../src/renderer/autopilot/start-modal', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/renderer/autopilot/start-modal')>()), openOrchestratorModes: vi.fn() }))

const NIGHT: RunView = runViewSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/flight-recorder/night-run-view.json'), 'utf8')))
const NIGHT_ITEM: RunListItem = { run: NIGHT.run, epic: 'worfy-pipeline', startedAt: '2026-10-17T22:29:32.707Z', stoppedAt: '2026-10-18T03:17:34.592Z', reason: 'blocked-tickets', live: false, tickets: [], by: 'button', mode: null, forecast: null, actual: null }

const T = (hhmm: string): string => `2026-10-20T${hhmm}:00.000Z`
const SMALL_RUN = '2026-10-20T10-00-00-000Z-aaaaaa'

/** A small Run of Epic `e`: Ticket 01 blocked at 10:30 waiting for the owner, Ticket 02 with an implementer sent back once. */
function smallFacts(over: Partial<RunFacts> = {}): RunFacts {
  return {
    run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: T('12:00'), live: false, outcome: 'blocked', reason: 'blocked-tickets' },
    now: T('12:00'),
    pipeline: DEFAULT_PIPELINE,
    waves: [{ number: 1, startedAt: T('10:00'), finishedAt: T('12:00'), tickets: ['e/01', 'e/02'] }],
    ticketEvents: [
      { ticket: 'e/01', at: T('10:01'), source: 'journal', event: 'status', state: 'claimed' },
      { ticket: 'e/01', at: T('10:30'), source: 'journal', event: 'status', state: 'blocked', reason: 'Needs the owner', waits: 'an answer on the API key' },
      { ticket: 'e/02', at: T('10:01'), source: 'journal', event: 'status', state: 'claimed' },
    ],
    work: [
      { id: 'a-1', kind: 'agent', ticket: 'e/02', name: 'impl-02', agentType: 'worfy:implementer', start: T('10:02'), end: T('10:40'), startSource: 'transcript' },
      { id: 'a-2', kind: 'agent', ticket: 'e/02', name: 'impl-02', agentType: 'worfy:implementer', start: T('10:50'), end: T('11:40'), retryOf: { kind: 'agent', id: 'a-1' }, startSource: 'transcript' },
    ],
    retryCauses: [],
    waits: [{ id: 'w-1', cause: 'background-tasks', start: T('10:40'), end: T('10:50'), startSource: 'journal' }],
    turns: [],
    lost: [],
    orchestratorMarks: [],
    ...over,
  }
}

function viewOf(facts: RunFacts, run = SMALL_RUN): RunView {
  const timeline = buildTimeline(facts)
  return { projectId: 'p-1', run, epic: 'e', timeline, summary: summarize(timeline), github: { state: 'unused', reason: 'test' }, repoUrl: null, profileReason: null, skippedLines: 0, error: null }
}

const smallItem = (over: Partial<RunListItem> = {}): RunListItem => ({ run: SMALL_RUN, epic: 'e', startedAt: T('10:00'), stoppedAt: T('12:00'), reason: 'blocked-tickets', live: false, tickets: ['e/01', 'e/02'], by: null, mode: null, forecast: null, actual: null, ...over })

/** Lets the answers main has already given reach the screen. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

/** What main answers a Run's ledger.read with: a ledger, one it answers later, or one per read in turn. */
type LedgerAnswer = LedgerView | Promise<LedgerView>
type LedgerAnswers = LedgerAnswer | LedgerAnswer[]

/**
 * Main as a fake bridge: answers runs.list and runs.open from `views` and ledger.read from `ledgers`, keeps the calls
 * of the Runs in `calls` and the Runs whose ledger was read in `ledgerReads`, and sends events.
 */
function fakeMain(projectId: string, items: RunListItem[], views: Record<string, RunView>, ledgers: Record<string, LedgerAnswers> = {}) {
  const calls: string[] = []
  const inputs: unknown[] = []
  const ledgerReads: string[] = []
  const handlers = new Map<string, Set<(payload: unknown) => void>>()
  const ids = new Map<number, () => void>()
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      if (channel === 'ledger.read') {
        const { scope } = input as { scope: { kind: string; run?: string } }
        ledgerReads.push(scope.run ?? scope.kind)
        const answers = scope.run === undefined ? undefined : ledgers[scope.run]
        // A list answers its reads in turn, the last one again and again.
        const ledger = Array.isArray(answers) ? (answers.length > 1 ? answers.shift() : answers[0]) : answers
        if (ledger === undefined) return Promise.resolve({ ok: false, error: `no ledger of ${scope.run}` })
        return Promise.resolve(ledger).then((value) => ({ ok: true, value }))
      }
      const { run } = (input ?? {}) as { run?: string }
      calls.push(`${channel}${run === undefined ? '' : ` ${run}`}`)
      inputs.push(input)
      if (channel === 'runs.list') return Promise.resolve({ ok: true, value: { runs: [...items] } })
      if (channel === 'runs.open') return Promise.resolve(run !== undefined && views[run] !== undefined ? { ok: true, value: views[run] } : { ok: false, error: `no Run ${run}` })
      if (channel === 'runs.close') return Promise.resolve({ ok: true, value: { closed: true } })
      return Promise.resolve({ ok: false, error: `not in this test: ${channel}` })
    },
    on: (channel, handler) => {
      const set = handlers.get(channel) ?? new Set()
      handlers.set(channel, set)
      set.add(handler)
      const id = ids.size + 1
      ids.set(id, () => set.delete(handler))
      return id
    },
    off: (id) => ids.get(id)?.(),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  return {
    calls,
    inputs,
    ledgerReads,
    projectId,
    send: (channel: string, payload: unknown) => {
      for (const handler of handlers.get(channel) ?? []) handler(payload)
    },
  }
}

async function show(projectId: string, items: RunListItem[], views: Record<string, RunView>, run?: string, ledgers?: Record<string, LedgerAnswers>) {
  const main = fakeMain(projectId, items, views, ledgers)
  render(<RunHistoryView />)
  await act(() => openRunHistory(projectId, run))
  // The open answers with the timeline; the ledger read after it answers on the next turn.
  await settle()
  return main
}

const rowOf = (id: string): HTMLElement => {
  const row = document.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(id)}"]`)
  if (row === null) throw new Error(`no row ${id}`)
  return row
}
const px = (value: string): number => Number.parseFloat(value)

/** Every label drawn crosses no bar of its row but its own, and no other label. */
function expectLabelsClear(): void {
  for (const row of document.querySelectorAll<HTMLElement>('[data-testid="run-history-row"]')) {
    const bars = [...row.querySelectorAll<HTMLElement>('[data-testid="run-history-bar"]')].filter((bar) => !bar.className.includes('w-fr-bar--thin'))
    const labels = [...row.querySelectorAll<HTMLElement>('[data-testid="run-history-label"]')]
    for (const label of labels) {
      const [l0, l1] = [px(label.style.left), px(label.style.left) + px(label.style.width)]
      const over = (label.dataset.over ?? '').split(' ')
      for (const bar of bars) {
        if (bar.dataset.barKey === label.dataset.labelFor || over.includes(bar.dataset.barKey ?? '')) continue
        const [b0, b1] = [px(bar.style.left), px(bar.style.left) + px(bar.style.width)]
        expect(l0 < b1 && l1 > b0, `${row.dataset.rowId}: the label of ${label.dataset.labelFor} crosses ${bar.dataset.barKey}`).toBe(false)
      }
    }
  }
}

beforeEach(() => {
  resetRunHistory()
  setView('canvas')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the Run history screen over the night Run', () => {
  it('opens in the view `history` and asks main for the list and the newest Run', async () => {
    const main = await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    expect(useNavigation.getState().view).toBe('history')
    expect(main.calls).toEqual(['runs.list', `runs.open ${NIGHT.run}`])
    expect(holdsRun()).toBe(true)
  })

  it('heads the screen with the Epic, the duration, the stop reason, the Tickets by outcome, the retries and who started it', async () => {
    await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    const header = screen.getByTestId('run-history-header')
    expect(within(header).getByTestId('run-history-epic').textContent).toBe('worfy-pipeline')
    expect(within(header).getByTestId('run-history-duration').textContent).toBe('4h 48m')
    expect(within(header).getByTestId('run-history-reason').textContent).toBe('stopped: blocked-tickets')
    // The night's Journal predates ticket-status: its Tickets end stopped with the Run, none done or blocked.
    expect(within(header).getByTestId('run-history-tickets').textContent).toBe('Tickets 0 done · 0 blocked · 0 cut-off · 4 stopped')
    // impl-04, impl-05 and impl-07 were each sent back once.
    expect(within(header).getByTestId('run-history-retries').textContent).toBe('Retries 3')
    expect(within(header).getByTestId('run-history-by').textContent).toBe('Started by the Autopilot button')
    expect(valueOf(screen.getByTestId('run-history-choose'))).toBe(NIGHT.run)
  })

  it('hides «Started by» for a Journal written before run-started.by', async () => {
    await show(NIGHT.projectId, [{ ...NIGHT_ITEM, by: null }], { [NIGHT.run]: NIGHT })
    expect(screen.queryByTestId('run-history-by')).toBeNull()
  })

  it('shows the three longest Stages by self time as cards; a click selects the Stage and opens the rows above it', async () => {
    await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    const cards = screen.getAllByTestId('run-history-stage-card')
    expect(cards.map((card) => card.dataset.spanId)).toEqual(NIGHT.summary.topStages.map((stage) => stage.spanId))
    expect(cards[0]?.textContent).toContain(formatDuration(NIGHT.summary.topStages[0]!.selfTime))
    expect(cards[0]?.textContent).toContain('Closing · Ticket 03')
    fireEvent.click(cards[1]!)
    const id = NIGHT.summary.topStages[1]!.spanId
    expect(useRunHistory.getState().selected).toBe(id)
    expect(rowOf(id).className).toContain('is-selected')
    // The Waits by cause: background tasks count only their time with no work, and say so.
    const waits = screen.getByTestId('run-history-waits')
    expect(within(waits).getByText(/background tasks/).textContent).toContain(WITHOUT_WORK_NOTE)
    expect(screen.getByTestId('run-history-work').textContent).toContain('Work inside Stages (summed; parallel)')
  })

  it('marks a retry with #N in its row and on its bar', async () => {
    await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    const retry = NIGHT.timeline.spans.find((span) => span.kind === 'agent' && span.attempt === 2 && span.name === 'impl-07')!
    expect(within(rowOf(retry.id)).getByTestId('run-history-retry').textContent).toBe('#2')
    // Zoomed onto it, the bar has room for its label, which starts with the attempt.
    act(() => setTimeWindow({ from: retry.start - 60_000, to: retry.until + 60_000 }))
    const label = rowOf(retry.id).querySelector<HTMLElement>(`[data-label-for="${CSS.escape(`${retry.id}@0`)}"]`)
    expect(label?.dataset.placement).toBe('inside')
    expect(label?.textContent).toMatch(/^#2 impl-07 · /)
    expectLabelsClear()
  })

  it('draws a cut-off span with its zigzag end, and a span whose source is gone hatched with the label of the source', async () => {
    await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    // The Orchestrator lane is collapsed: its turns are bars of its row, the cut-off one among them.
    const cut = NIGHT.timeline.spans.find((span) => span.outcome === 'cut-off')!
    expect(rowOf('lane:orchestrator').querySelector(`[data-span-id="${CSS.escape(cut.id)}"]`)?.className).toContain('is-cut-off')
    fireEvent.click(within(rowOf('lane:orchestrator')).getByRole('button', { name: 'Expand Orchestrator' }))
    expect(rowOf(cut.id).textContent).toContain('CUT-OFF')

    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    const lost = NIGHT.timeline.spans.find((span) => span.lost === 'gate-logs-deleted')!
    expect(rowOf(lost.id).querySelector('[data-testid="run-history-bar"]')?.className).toContain('w-fr-bar--lost')
    expect(rowOf(lost.id).textContent).toContain('gate logs deleted (kept 31 days)')
    expectLabelsClear()
  })

  it('a collapsed row shows its children as thin bars inside its own row; «Collapse» closes the Tickets', async () => {
    await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    const ticket = 'ticket:worfy-pipeline/03'
    // A Ticket is open at first: its Stages have rows of their own, no thin bars.
    expect(rowOf(ticket).dataset.open).toBe('true')
    expect(rowOf(ticket).querySelectorAll('.w-fr-bar--thin')).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse' }))
    const stages = NIGHT.timeline.spans.filter((span) => span.parent === ticket)
    expect(rowOf(ticket).dataset.open).toBe('false')
    expect([...rowOf(ticket).querySelectorAll<HTMLElement>('.w-fr-bar--thin')].map((bar) => bar.dataset.spanId).sort()).toEqual(stages.map((span) => span.id).sort())
    expect(document.querySelector(`[data-row-id="${CSS.escape(stages[0]!.id)}"]`)).toBeNull()
    expectLabelsClear()
  })

  it('leaving the view lets the Run go', async () => {
    const main = await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    act(() => setView('canvas'))
    expect(main.calls.at(-1)).toBe(`runs.close ${NIGHT.run}`)
    expect(holdsRun()).toBe(false)
  })

  it('Esc goes back to the Canvas', async () => {
    await show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('canvas')
  })
})

describe('a block, another Run and a live timeline', () => {
  it('marks a block with «!», its reason and Waits:, and hatches the row after it', async () => {
    const view = viewOf(smallFacts())
    await show('p-1', [smallItem()], { [SMALL_RUN]: view })
    const row = rowOf('ticket:e/01')
    expect(within(row).getByTestId('run-history-block').textContent).toBe('!')
    expect(within(row).getByTestId('run-history-block').title).toBe('Needs the owner · Waits: an answer on the API key')
    expect(row.querySelector('.w-fr-hatch')).not.toBeNull()
    expect(row.textContent).toContain('BLOCKED')
    const label = row.querySelector<HTMLElement>('[data-label-for="block-0"]')
    expect(label?.textContent).toBe('Needs the owner · Waits: an answer on the API key')
    expectLabelsClear()
  })

  // worfy-resource-planner ticket 08: the wait for the Start window has its own words, on the
  // Wait lane and in «Waits by cause».
  it('names a Start window Wait «Start window» on its bar and in the Waits by cause', async () => {
    const waits = [{ id: 'start-window:1', cause: 'start-window' as const, start: T('10:40'), end: T('10:50'), detail: `outside, until ${T('10:50')}`, tickets: ['e/02'], startSource: 'journal' as const, endSource: 'journal' as const }]
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts({ waits })) })
    const bar = document.querySelector<HTMLElement>('[data-span-id="wait:start-window:1"]')
    expect(bar?.title.split('\n')[0]).toBe('Start window')
    const row = screen.getByTestId('run-history-waits').querySelector<HTMLElement>('[data-cause="start-window"]')
    expect(row?.querySelector('.w-fr-total__name')?.textContent).toBe('Start window')
    // worfy-resource-planner ticket 11, round 1: its until in local time, as Start and End are, on the bar and in the panel.
    const local = `Reason: start-window: outside, until ${formatLocal(Date.parse(T('10:50')))}`
    expect(bar?.title.split('\n')).toContain(local)
    expect(bar?.title).not.toContain(T('10:50'))
    act(() => fireEvent.click(bar!))
    expect(screen.getByTestId('run-history-detail-reason').querySelector('td')?.textContent).toBe(local.slice('Reason: '.length))
  })

  // worfy-continuity ticket 09: a Run continued after a restart is one Run, the restart a Wait with its cause and length.
  it('names a Wait `restart` by its cause on its bar, «restart (update) · 3m 00s», and in the Waits by cause; the continued Run reads as stopped, not cut off', async () => {
    const waits = [{ id: 'restart:1', cause: 'restart' as const, start: T('10:40'), end: T('10:43'), detail: 'update', startSource: 'journal' as const, endSource: 'journal' as const }]
    const view = viewOf(smallFacts({ waits }))
    await show('p-1', [smallItem()], { [SMALL_RUN]: view })
    const bar = document.querySelector<HTMLElement>('[data-span-id="wait:restart:1"]')
    expect(bar?.title.split('\n')[0]).toBe('restart (update)')
    expect(bar?.title.split('\n')).toContain('Reason: restart: update')
    const label = rowOf('wait:restart:1').querySelector<HTMLElement>(`[data-label-for="${CSS.escape('wait:restart:1@0')}"]`)
    expect(label?.textContent).toBe(`restart (update) · ${formatDuration(3 * 60_000)}`)
    expect(label?.textContent).toBe('restart (update) · 3m 00s')
    const row = screen.getByTestId('run-history-waits').querySelector<HTMLElement>('[data-cause="restart"]')
    expect(row?.querySelector('.w-fr-total__name')?.textContent).toBe('restart')
    expect(view.timeline.spans.filter((span) => span.kind === 'run')).toHaveLength(1)
    expect(screen.getByTestId('run-history-header').textContent).not.toContain('no stop in the Journal')
  })

  it('a Run cut off by a restart and never continued still says «no stop in the Journal»', async () => {
    const cut = smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, lastSeenAt: T('11:00'), live: false }, waits: [] })
    await show('p-1', [smallItem({ stoppedAt: null, reason: null })], { [SMALL_RUN]: viewOf(cut) })
    expect(screen.getByTestId('run-history-header').textContent).toContain('no stop in the Journal')
  })

  it('chooses another Run of the list: the first is let go, the second opened', async () => {
    const other = '2026-10-21T10-00-00-000Z-bbbbbb'
    const main = await show('p-1', [smallItem({ run: other, startedAt: '2026-10-21T10:00:00.000Z' }), smallItem()], { [SMALL_RUN]: viewOf(smallFacts()), [other]: viewOf(smallFacts({ run: { ...smallFacts().run, id: other } }), other) })
    expect(main.calls).toEqual(['runs.list', `runs.open ${other}`])
    chooseOption(screen.getByTestId('run-history-choose'), SMALL_RUN)
    await act(async () => undefined)
    expect(main.calls.slice(2)).toEqual([`runs.close ${other}`, `runs.open ${SMALL_RUN}`])
    expect(useRunHistory.getState().view?.run).toBe(SMALL_RUN)
  })

  it('a live Run follows runs.changed: the open span grows to the new now, and the now line moves', async () => {
    const live = (now: string) => viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T(now) }))
    const main = await show('p-1', [smallItem({ live: true, stoppedAt: null, reason: null })], { [SMALL_RUN]: live('11:00') })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('running')
    const before = Number(screen.getByTestId('run-history-now').dataset.at)
    expect(before).toBe(Date.parse(T('11:00')))
    expect(rowOf('ticket:e/02').textContent).toContain('RUNNING')
    act(() => main.send('runs.changed', live('11:30')))
    expect(Number(screen.getByTestId('run-history-now').dataset.at)).toBe(Date.parse(T('11:30')))
    expect(screen.getByTestId('run-history-duration').textContent).toBe('1h 30m')
    // A timeline of another Run is not this screen's.
    act(() => main.send('runs.changed', { ...live('11:45'), run: '2026-10-22T10-00-00-000Z-cccccc' }))
    expect(Number(screen.getByTestId('run-history-now').dataset.at)).toBe(Date.parse(T('11:30')))
  })
})

// ── worfy-perf ticket 10: main sends what changed of a live Run ──────────────

describe('the changes of a live Run', () => {
  const live = (now: string, rev: number, over: Partial<RunFacts> = {}): RunView & { rev: number } => ({ ...viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T(now), ...over })), rev })
  const item = smallItem({ live: true, stoppedAt: null, reason: null })
  const opens = (calls: readonly string[]): number => calls.filter((call) => call.startsWith('runs.open')).length
  const onScreen = (): RunView | undefined => useRunHistory.getState().view

  it('are asked for, and follow on screen: what did not change stays the same object', async () => {
    const first = live('11:00', 7)
    const main = await show('p-1', [item], { [SMALL_RUN]: first })
    expect(main.inputs.at(-1)).toEqual({ projectId: 'p-1', run: SMALL_RUN, patches: true })
    const second = live('11:30', 9)
    act(() => main.send('runs.patched', diffRunView(first, second)))
    expect(onScreen()).toEqual(second)
    expect(Number(screen.getByTestId('run-history-now').dataset.at)).toBe(Date.parse(T('11:30')))
    // A span that is over is the same object: the screen has nothing to draw anew for it.
    const ended = first.timeline.spans.findIndex((span) => span.kind === 'agent')
    expect(onScreen()!.timeline.spans.find((span) => span.id === first.timeline.spans[ended]!.id)).toBe(first.timeline.spans[ended])
    // A change of another Run, and one that is here already, change nothing.
    act(() => main.send('runs.patched', { ...diffRunView(second, live('11:40', 10)), run: '2026-10-22T10-00-00-000Z-cccccc' }))
    act(() => main.send('runs.patched', diffRunView(first, second)))
    expect(onScreen()).toEqual(second)
    expect(opens(main.calls)).toBe(1)
  })

  it('one over a view that is not here has the Run opened again, once, and the screen shows the answer', async () => {
    const views = { [SMALL_RUN]: live('11:00', 7) }
    const main = await show('p-1', [item], views)
    views[SMALL_RUN] = live('11:20', 12)
    // The change from 7 to 9 was lost.
    act(() => main.send('runs.patched', diffRunView(live('11:05', 9), live('11:10', 10))))
    act(() => main.send('runs.patched', diffRunView(live('11:10', 10), live('11:15', 11))))
    await settle()
    expect(opens(main.calls)).toBe(2)
    expect(main.inputs.at(-1)).toEqual({ projectId: 'p-1', run: SMALL_RUN, patches: true })
    expect(onScreen()).toEqual(views[SMALL_RUN])
    act(() => main.send('runs.patched', diffRunView(views[SMALL_RUN]!, live('11:30', 13))))
    expect(onScreen()).toEqual(live('11:30', 13))
    await settle()
    expect(opens(main.calls)).toBe(2)
  })

  it('one that comes before the answer to the open: the Run is opened again for it; an older answer does not take its place', async () => {
    const { items } = threeRuns()
    const answers = [live('11:00', 7), live('11:20', 12)].map((view) => ({ ...view, run: RUN_Z }))
    const views: Record<string, RunView> = {}
    Object.defineProperty(views, RUN_Z, { get: () => answers.shift() })
    const main = slowMain(items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_Z))
    await main.answer(false, true)
    // The open waits for its answer; main already tells of a change over it.
    act(() => main.patched({ ...diffRunView(live('11:00', 7), live('11:10', 8)), run: RUN_Z }))
    await main.answer()
    expect(main.calls.filter((call) => call === `runs.open ${RUN_Z}`)).toHaveLength(2)
    expect(onScreen()?.rev).toBe(12)
    // A whole view older than the one on screen.
    act(() => main.send({ ...live('11:00', 7), run: RUN_Z }))
    expect(onScreen()?.rev).toBe(12)
    // The Run is let go by one close.
    act(() => setView('canvas'))
    await main.answer()
    expect([...main.held]).toEqual([])
  })

  it('a patch that ends the Run reads the list and the ledger again, as a whole view does', async () => {
    const first = live('11:00', 7)
    const main = await show('p-1', [item], { [SMALL_RUN]: first })
    const lists = main.calls.filter((call) => call === 'runs.list').length
    act(() => main.send('runs.patched', diffRunView(first, { ...viewOf(smallFacts()), rev: 8 })))
    await settle()
    expect(onScreen()?.timeline.live).toBe(false)
    expect(main.calls.filter((call) => call === 'runs.list')).toHaveLength(lists + 1)
    expect(main.ledgerReads).toHaveLength(2)
  })
})

// ── worfy-polish 456: the screen left and come back to, as «Open in Sequence» and «← Run history» do ──

describe('the screen come back to', () => {
  const live = (now: string, rev: number): RunView & { rev: number } => ({ ...viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T(now) })), rev })
  const item = smallItem({ live: true, stoppedAt: null, reason: null })
  const opensOf = (calls: readonly string[]): number => calls.filter((call) => call.startsWith('runs.open')).length
  const leave = () => act(() => setView('session'))
  const back = async () => {
    act(() => setView('history'))
    await settle()
  }

  it('follows a live Run again: what came meanwhile is there, its changes come, and the chosen turn, the rows and the time window stay', async () => {
    const views = { [SMALL_RUN]: live('11:00', 7) }
    const main = await show('p-1', [item], views)
    act(() => {
      selectSpan('ticket:e/02')
      toggleRow('ticket:e/02')
      setTimeWindow({ from: Date.parse(T('10:10')), to: Date.parse(T('10:50')) })
    })
    const { selected, expanded, window } = useRunHistory.getState()
    // The way itself: «Open in Sequence» of a turn, then «← Run history».
    act(() => openSessionTurn({ projectId: 'p-1', nodeId: 'orchestrator-1' }, Date.parse(T('10:20')), 'Run history'))
    await settle()
    expect(holdsRun()).toBe(false)
    views[SMALL_RUN] = live('11:20', 12)
    act(() => backFromTurn('p-1'))
    await settle()
    expect(holdsRun()).toBe(true)
    expect(opensOf(main.calls)).toBe(2)
    expect(main.inputs.at(-1)).toEqual({ projectId: 'p-1', run: SMALL_RUN, patches: true })
    expect(useRunHistory.getState()).toMatchObject({ view: { rev: 12 }, selected, window })
    expect(useRunHistory.getState().expanded).toBe(expanded)

    act(() => main.send('runs.patched', diffRunView(live('11:20', 12), { ...viewOf(smallFacts()), rev: 13 })))
    await settle()
    expect(screen.getByTestId('run-history-reason').textContent).toContain('stopped')
    expect(opensOf(main.calls)).toBe(2)
    // Left once more: one close for one open.
    leave()
    expect(main.calls.filter((call) => call.startsWith('runs.close'))).toHaveLength(2)
  })

  it('a Run that stopped meanwhile reads as stopped, with the list and the ledger of its end', async () => {
    const views = { [SMALL_RUN]: live('11:00', 7) as RunView }
    const main = await show('p-1', [item], views)
    const [lists, ledgers] = [main.calls.filter((call) => call === 'runs.list').length, main.ledgerReads.length]
    leave()
    views[SMALL_RUN] = { ...viewOf(smallFacts()), rev: 12 }
    await back()
    expect(screen.getByTestId('run-history-reason').textContent).toContain('stopped')
    expect(main.calls.filter((call) => call === 'runs.list').length).toBeGreaterThan(lists)
    expect(main.ledgerReads).toHaveLength(ledgers + 1)
  })

  it('left before the list or the timeline came: they are asked for again', async () => {
    const { items, views } = threeRuns()
    const main = slowMain(items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_Y))
    leave()
    await main.answer()
    expect(useRunHistory.getState().runs).toBeUndefined()
    act(() => setView('history'))
    // The list comes, the timeline is still computed: left again.
    await main.answer(false, true)
    leave()
    await main.answer()
    expect(useRunHistory.getState().view).toBeUndefined()
    act(() => setView('history'))
    await main.answer()
    expect(useRunHistory.getState().view?.run).toBe(RUN_Y)
    expect([...main.held]).toEqual([RUN_Y])
  })

  it('left and come back to twice before main answers: main holds the Run once, and leaving lets it go', async () => {
    const views = { [SMALL_RUN]: live('11:00', 7) }
    const main = slowMain([item], views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', SMALL_RUN))
    await main.answer()
    leave()
    views[SMALL_RUN] = live('11:20', 12)
    act(() => setView('history'))
    leave()
    act(() => setView('history'))
    await main.answer()
    expect([...main.held]).toEqual([SMALL_RUN])
    expect(useRunHistory.getState().view?.rev).toBe(12)
    leave()
    await main.answer()
    expect([...main.held]).toEqual([])
    // Back for a moment only: the answer comes after the window left, and the screen does not take it.
    views[SMALL_RUN] = live('11:40', 15)
    act(() => setView('history'))
    leave()
    await main.answer()
    expect(useRunHistory.getState().view?.rev).toBe(12)
    expect(holdsRun()).toBe(false)
    expect([...main.held]).toEqual([])
  })

  it('a Run that cannot be opened any more says so, over the timeline it had; the next return asks again', async () => {
    const views: Record<string, RunView> = { [SMALL_RUN]: live('11:00', 7) }
    const main = await show('p-1', [item], views)
    leave()
    delete views[SMALL_RUN]
    await back()
    expect(screen.getByText(/The timeline stopped following the Run: no Run/u)).toBeDefined()
    expect(holdsRun()).toBe(false)
    leave()
    views[SMALL_RUN] = live('11:20', 12)
    await back()
    expect(screen.queryByText(/The timeline stopped following the Run/u)).toBeNull()
    expect(holdsRun()).toBe(true)
    expect(opensOf(main.calls)).toBe(3)
  })

  it('left before the list came, or with no Run in it: the list is asked for again, with the Epic it keeps to', async () => {
    const items: RunListItem[] = []
    const views = { [SMALL_RUN]: live('11:00', 7) }
    const main = fakeMain('p-1', items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', undefined, 'e'))
    leave()
    await settle()
    await back()
    expect(main.inputs).toEqual([
      { projectId: 'p-1', epic: 'e' },
      { projectId: 'p-1', epic: 'e' },
    ])
    expect(screen.getByText('This Project has no Autopilot Runs yet.')).toBeDefined()
    leave()
    // The first Run of the Epic began meanwhile.
    items.push(item)
    await back()
    expect(main.inputs.slice(2)).toEqual([
      { projectId: 'p-1', epic: 'e' },
      { projectId: 'p-1', run: SMALL_RUN, patches: true },
    ])
    expect(useRunHistory.getState()).toMatchObject({ epic: 'e', run: SMALL_RUN, view: { rev: 7 } })
  })

  it('a Run named to a list that came empty is asked for again by its name', async () => {
    const items: RunListItem[] = []
    const main = fakeMain('p-1', items, {})
    render(<RunHistoryView />)
    await act(() => openRunHistory('p-1', SMALL_RUN))
    leave()
    items.push(item, smallItem({ run: RUN_Z }))
    await back()
    expect(main.calls.filter((call) => call === 'runs.list')).toHaveLength(2)
    expect(useRunHistory.getState().run).toBe(SMALL_RUN)
  })

  it('a change that comes before the answer of the return: the screen ends on the newest view', async () => {
    const views = { [SMALL_RUN]: live('11:00', 7) }
    const main = slowMain([item], views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', SMALL_RUN))
    await main.answer()
    leave()
    views[SMALL_RUN] = live('11:20', 12)
    act(() => setView('history'))
    // Main computed rev 12 and then rev 13; the change overtook the answer.
    views[SMALL_RUN] = live('11:30', 13)
    act(() => main.patched(diffRunView(live('11:20', 12), live('11:30', 13))))
    await main.answer()
    expect(useRunHistory.getState().view?.rev).toBe(13)
    expect([...main.held]).toEqual([SMALL_RUN])
    act(() => main.patched(diffRunView(live('11:30', 13), live('11:40', 14))))
    expect(useRunHistory.getState().view?.rev).toBe(14)
  })

  it('opened anew from another view is not opened twice', async () => {
    const main = await show('p-1', [item], { [SMALL_RUN]: live('11:00', 7) })
    leave()
    await act(() => openRunHistory('p-1', SMALL_RUN))
    await settle()
    expect(opensOf(main.calls)).toBe(2)
  })
})

// ── worfy-autopilot-queue ticket 18: a Run over a queue of Epics, the wait for the Orchestrator ──

describe('a Run over a queue of Epics and a Run that waited for its Orchestrator', () => {
  const QUEUE = ['worfy-faults', 'worfy-retry', 'worfy-guide', 'worfy-link', 'worfy-eco']
  const queueFacts = () =>
    smallFacts({
      run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: T('12:00'), live: false, outcome: 'ok', reason: 'no-ready-wave' },
      waves: [
        { number: 1, label: 'Wave 1 · worfy-faults', startedAt: T('10:10'), finishedAt: T('11:00'), tickets: ['worfy-faults/01'] },
        { number: 2, label: 'Wave 1 · worfy-retry', startedAt: T('11:05'), finishedAt: T('12:00'), tickets: ['worfy-retry/01'] },
      ],
      ticketEvents: [],
      work: [],
      waits: [{ id: 'orchestrator-busy:1', cause: 'orchestrator-busy', start: T('10:00'), end: T('10:10'), detail: 'turn; 2 queued; pnpm test', tickets: ['worfy-faults/01'], startSource: 'journal', endSource: 'journal' }],
      orchestratorMarks: [
        { kind: 'epic-started', at: T('11:01'), text: 'Epic 2/5: worfy-retry' },
        { kind: 'human-input', at: T('10:09'), text: "Start now: the Orchestrator's turn and tasks were ended (pnpm test)" },
      ],
    })

  it('names the Epics of the queue in the picker and the header: three at most and «+N», all of them in the tooltip', async () => {
    await show('p-1', [smallItem({ epic: QUEUE[0], epics: QUEUE })], { [SMALL_RUN]: { ...viewOf(queueFacts()), epic: QUEUE[0]!, epics: QUEUE } })
    expect(optionLabels(screen.getByTestId('run-history-choose'))).toEqual([`${formatLocal(Date.parse(T('10:00')))} · worfy-faults → worfy-retry → worfy-guide +2`])
    const epics = screen.getByTestId('run-history-epic')
    expect(epics.textContent).toBe('worfy-faults → worfy-retry → worfy-guide +2')
    expect(epics.parentElement?.textContent).toBe('Epics worfy-faults → worfy-retry → worfy-guide +2')
    expect(epics.parentElement?.title).toBe(QUEUE.join(' → '))
  })

  it('a queue of two or three Epics names them all; a Run of one Epic stays «Epic <name>»', async () => {
    await show('p-1', [smallItem({ epic: 'a', epics: ['a', 'b'] })], { [SMALL_RUN]: { ...viewOf(queueFacts()), epic: 'a', epics: ['a', 'b'] } })
    expect(screen.getByTestId('run-history-epic').parentElement?.textContent).toBe('Epics a → b')
    cleanup()
    resetRunHistory()
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) })
    expect(screen.getByTestId('run-history-epic').parentElement?.textContent).toBe('Epic e')
  })

  it('names each Wave by its Epic, draws the wait «Orchestrator busy» with its detail, and puts the Epic marks on the Run’s row, the Start now on the Orchestrator’s lane', async () => {
    await show('p-1', [smallItem({ epics: ['worfy-faults', 'worfy-retry'] })], { [SMALL_RUN]: viewOf(queueFacts()) })
    expect(rowOf('wave:1').textContent).toContain('Wave 1 · worfy-faults')
    expect(rowOf('wave:2').textContent).toContain('Wave 1 · worfy-retry')
    const bar = document.querySelector<HTMLElement>('[data-span-id="wait:orchestrator-busy:1"]')
    expect(bar?.title.split('\n')[0]).toBe('Orchestrator busy')
    expect(bar?.title).toContain('Reason: orchestrator-busy: turn; 2 queued; pnpm test')
    expect(screen.getByTestId('run-history-waits').querySelector('[data-cause="orchestrator-busy"] .w-fr-total__name')?.textContent).toBe('Orchestrator busy')
    const runRow = rowOf('run')
    expect([...runRow.querySelectorAll<HTMLElement>('[data-testid="run-history-note"]')].map((mark) => mark.title)).toEqual(['Epic 2/5: worfy-retry'])
    const lane = document.querySelector<HTMLElement>('[data-kind="lane-orchestrator"]')
    expect([...(lane?.querySelectorAll<HTMLElement>('[data-testid="run-history-note"]') ?? [])].map((mark) => mark.title)).toEqual(["Start now: the Orchestrator's turn and tasks were ended (pnpm test)"])
  })

  it('says in words how a Run that waited for its Orchestrator stopped: cancelled, or refused', async () => {
    const stoppedBy = (reason: string, outcome: 'stopped' | 'failed') => viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: T('10:05'), live: false, outcome, reason }, waves: [], ticketEvents: [], work: [], waits: [] }))
    await show('p-1', [smallItem({ reason: 'start-cancelled' })], { [SMALL_RUN]: stoppedBy('start-cancelled', 'stopped') })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('stopped: start-cancelled: cancelled while it waited for the Orchestrator')
    cleanup()
    resetRunHistory()
    await show('p-1', [smallItem({ reason: 'start-refused' })], { [SMALL_RUN]: stoppedBy('start-refused', 'failed') })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('stopped: start-refused: the Run was refused')
  })

  // The Journal's words of the refusal (run-stopped `message`), from the Run span: masked there for a Linked machine (worfy-polish ticket 298).
  it('says why a Run was refused: in the header, in the tooltip of its bar and in its details', async () => {
    const message = 'worfy-demo already runs on the other Mac'
    const facts = smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: T('10:05'), live: false, outcome: 'failed', reason: 'start-refused', note: message }, waves: [], ticketEvents: [], work: [], waits: [] })
    await show('p-1', [smallItem({ reason: 'start-refused' })], { [SMALL_RUN]: viewOf(facts) })
    expect(screen.getByTestId('run-history-reason').textContent).toBe(`stopped: start-refused: the Run was refused: ${message}`)
    const bar = document.querySelector<HTMLElement>('[data-span-id="run"]')
    expect(bar?.title.split('\n').slice(-2)).toEqual(['Reason: start-refused: the Run was refused', message])
    fireEvent.click(bar!)
    expect(await screen.findByText(message, { selector: 'td' })).toBeTruthy()
  })

  it('says in words that a queue stopped on its last Epic, which waits for the owner (worfy-autopilot-queue ticket 21)', async () => {
    const facts = smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: T('10:05'), live: false, outcome: 'blocked', reason: 'waits-owner' }, waves: [], ticketEvents: [], work: [], waits: [] })
    await show('p-1', [smallItem({ reason: 'waits-owner' })], { [SMALL_RUN]: viewOf(facts) })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('stopped: waits-owner: the last Epic of the queue waits for the owner')
  })
})

// ── worfy-resource-planner ticket 11: the Run mode, the Epic forecast and the actual share in the header ──

describe('the Run mode, the Epic forecast and the actual share in the header', () => {
  const FORECAST = { low: 0.18, high: 0.31 }
  // One screen at a time: a test that looks at several headers renders each afresh.
  const header = async (over: Partial<RunListItem>) => {
    cleanup()
    resetRunHistory()
    await show('p-1', [smallItem(over)], { [SMALL_RUN]: viewOf(smallFacts()) })
    return screen.getByTestId('run-history-header')
  }
  const forecastOf = (header: HTMLElement) => within(header).queryByTestId('run-history-forecast')

  it('shows the mode and «Forecast 18–31% · actual 24%» next to it', async () => {
    const shown = await header({ mode: 'budget-aware', forecast: FORECAST, actual: { share: 0.24, waves: 4, counted: 4 } })
    expect(within(shown).getByTestId('run-history-mode').textContent).toBe('Mode Budget-aware')
    expect(forecastOf(shown)?.textContent).toBe('Forecast 18–31% · actual 24%')
    // Every Wave counted: no tooltip to explain the actual.
    expect(forecastOf(shown)?.title).toBe('')
  })

  it('names each Run mode as Settings does', async () => {
    expect(within(await header({ mode: 'fastest' })).getByTestId('run-history-mode').textContent).toBe('Mode Fastest')
    expect(within(await header({ mode: 'start-window' })).getByTestId('run-history-mode').textContent).toBe('Mode Start window')
  })

  it('a Run from before the Epic forecast (no forecast line, no mode) shows neither the forecast nor the actual', async () => {
    const shown = await header({ actual: { share: 0.24, waves: 4, counted: 4 } })
    expect(forecastOf(shown)).toBeNull()
    expect(within(shown).queryByTestId('run-history-mode')).toBeNull()
  })

  it('shows the mode whenever run-started names it, also for a Run whose journal has no forecast line', async () => {
    const shown = await header({ mode: 'fastest', actual: { share: 0.24, waves: 4, counted: 4 } })
    expect(within(shown).getByTestId('run-history-mode').textContent).toBe('Mode Fastest')
    expect(forecastOf(shown)).toBeNull()
  })

  it('a forecast without a range says «not enough data»; one edge without the other is no range either', async () => {
    const actual = { share: 0.24, waves: 4, counted: 4 }
    expect(forecastOf(await header({ forecast: { low: null, high: null }, actual }))?.textContent).toBe('Forecast: not enough data · actual 24%')
    expect(forecastOf(await header({ forecast: { low: 0.18, high: null }, actual }))?.textContent).toBe('Forecast: not enough data · actual 24%')
    expect(forecastOf(await header({ forecast: { low: null, high: 0.31 }, actual }))?.textContent).toBe('Forecast: not enough data · actual 24%')
  })

  it('«actual: unknown» without run-stopped.actual, and when no Wave gave a sample (counted = 0)', async () => {
    expect(forecastOf(await header({ forecast: FORECAST, actual: null }))?.textContent).toBe('Forecast 18–31% · actual: unknown')
    const none = forecastOf(await header({ forecast: FORECAST, actual: { share: 0, waves: 2, counted: 0 } }))
    expect(none?.textContent).toBe('Forecast 18–31% · actual: unknown')
    expect(none?.title).toBe('Actual counts 0 of 2 Waves: a Wave counts only with fresh Limits at both ends and no week reset inside it')
  })

  it('a tooltip says how many Waves the actual counts when it is fewer than the Run finished', async () => {
    const shown = forecastOf(await header({ forecast: FORECAST, actual: { share: 0.24, waves: 4, counted: 3 } }))
    expect(shown?.textContent).toBe('Forecast 18–31% · actual 24%')
    expect(shown?.title).toBe('Actual counts 3 of 4 Waves: a Wave counts only with fresh Limits at both ends and no week reset inside it')
  })

  it('rounds the shares from whole millionths, as the forecast lines do', async () => {
    // 0.285 × 100 is 28.499999999999996 in floating point; in millionths it is 285 000, which rounds to 29.
    expect(forecastOf(await header({ forecast: { low: 0.145, high: 0.285 }, actual: { share: 0.285, waves: 1, counted: 1 } }))?.textContent).toBe('Forecast 15–29% · actual 29%')
    // Both edges on one whole percent, and a range under 1 %: the words of the forecast line.
    expect(forecastOf(await header({ forecast: { low: 0.181, high: 0.184 }, actual: { share: 0.004, waves: 1, counted: 1 } }))?.textContent).toBe('Forecast about 18% · actual less than 1%')
    expect(forecastOf(await header({ forecast: { low: 0.001, high: 0.004 }, actual: { share: 0, waves: 1, counted: 1 } }))?.textContent).toBe('Forecast less than 1% · actual 0%')
  })

  it('a Run started by the autopilot_start tool says a Session started it: any Session with the Canvas tools may call it', async () => {
    expect(within(await header({ by: 'tool' })).getByTestId('run-history-by').textContent).toBe('Started by a Session (autopilot_start)')
  })
})

// ── the rework of round 1: races with main, Esc, a Run that stops, another Project, the focus ─────────

const RUN_X = SMALL_RUN
const RUN_Y = '2026-10-21T10-00-00-000Z-bbbbbb'
const RUN_Z = '2026-10-22T10-00-00-000Z-cccccc'
const threeRuns = () => {
  const ids = [RUN_Z, RUN_Y, RUN_X]
  const items = ids.map((run, index) => smallItem({ run, startedAt: `2026-10-2${2 - index}T10:00:00.000Z` }))
  const views = Object.fromEntries(ids.map((run) => [run, viewOf(smallFacts({ run: { ...smallFacts().run, id: run } }), run)]))
  return { items, views }
}

/**
 * Main whose answers to runs.list and runs.open wait until the test lets them go. It holds a Run for this
 * window from the open sent to the close sent, one subscription per Run, as the service does: an open
 * registers before the timeline is computed, and the calls of one window come in the order they were sent.
 */
function slowMain(items: RunListItem[] | (() => RunListItem[]), views: Record<string, RunView>) {
  const held = new Set<string>()
  const calls: string[] = []
  const waiting: (() => void)[] = []
  const handlers = new Map<string, Set<(payload: unknown) => void>>()
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      // The ledger of a Run is not what these tests hold main to: it answers at once, with none.
      if (channel === 'ledger.read') return Promise.resolve({ ok: false, error: 'no ledger in this test' })
      const { run } = (input ?? {}) as { run?: string }
      calls.push(`${channel}${run === undefined ? '' : ` ${run}`}`)
      if (channel === 'runs.close') {
        held.delete(run ?? '')
        return Promise.resolve({ ok: true, value: { closed: true } })
      }
      if (channel === 'runs.open') held.add(run ?? '')
      const answer = channel === 'runs.list' ? { ok: true, value: { runs: typeof items === 'function' ? items() : items } } : { ok: true, value: views[run ?? ''] }
      return new Promise((resolve) => waiting.push(() => resolve(answer as never)))
    },
    on: (channel, handler) => {
      handlers.set(channel, (handlers.get(channel) ?? new Set()).add(handler))
      return handlers.size
    },
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  /**
   * Lets every waiting answer go, the latest first when `reverse`, until no call waits any more; with
   * `once`, only the calls waiting now.
   */
  const answer = async (reverse = false, once = false) => {
    while (waiting.length > 0) {
      const now = waiting.splice(0)
      if (reverse) now.reverse()
      await act(async () => {
        for (const go of now) go()
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      if (once) return
    }
  }
  const sendOn = (channel: string) => (payload: unknown) => {
    for (const handler of handlers.get(channel) ?? []) handler(payload)
  }
  return { held, calls, answer, send: sendOn('runs.changed'), patched: sendOn('runs.patched') }
}

describe('the screen and main hold the same Run, whatever order main answers in', () => {
  it('X, then Y, then X again before the first open is answered: main still holds X, and the screen shows it', async () => {
    const { items, views } = threeRuns()
    const main = slowMain(items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_X))
    expect(main.calls).toEqual(['runs.list'])
    // The list comes; the open of X waits.
    await main.answer(false, true)
    expect(main.calls).toEqual(['runs.list', `runs.open ${RUN_X}`])
    act(() => {
      void chooseRun(RUN_Y)
      void chooseRun(RUN_X)
    })
    await main.answer(true)
    expect([...main.held]).toEqual([RUN_X])
    expect(holdsRun()).toBe(true)
    expect(useRunHistory.getState().view?.run).toBe(RUN_X)
    // No close went after the opens were answered: the late answer of the first X closes nothing.
    expect(main.calls.at(-1)).toBe(`runs.open ${RUN_X}`)
  })

  it('20 quick choices over three Runs, every open answered in reverse: main holds only the Run on screen', async () => {
    const { items, views } = threeRuns()
    const main = slowMain(items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_Z))
    await main.answer(false, true)
    const order = [RUN_Y, RUN_X, RUN_Y, RUN_Z]
    act(() => {
      for (let index = 0; index < 20; index += 1) void chooseRun(order[index % order.length]!)
    })
    await main.answer(true)
    const last = order[19 % order.length]!
    expect(useRunHistory.getState().run).toBe(last)
    expect(useRunHistory.getState().view?.run).toBe(last)
    expect([...main.held]).toEqual([last])
  })

  it('leaving the view while main reads the list opens no Run when the list comes', async () => {
    const { items, views } = threeRuns()
    const main = slowMain(items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1'))
    act(() => setView('canvas'))
    await main.answer()
    expect(main.calls).toEqual(['runs.list'])
    expect([...main.held]).toEqual([])
    expect(holdsRun()).toBe(false)
  })

  it('leaving the view while main computes the Run: the close goes once, and the late timeline is not taken', async () => {
    const { items, views } = threeRuns()
    const main = slowMain(items, views)
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_X))
    await main.answer(false, true)
    act(() => setView('canvas'))
    await main.answer()
    expect(main.calls).toEqual(['runs.list', `runs.open ${RUN_X}`, `runs.close ${RUN_X}`])
    expect([...main.held]).toEqual([])
    expect(useRunHistory.getState().view).toBeUndefined()
  })

  it('a newer runs.changed that came before the answer to the open is kept: the Run that stopped does not read «running» again', async () => {
    const running = { ...viewOf(smallFacts({ run: { id: RUN_X, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T('11:00') })), rev: 4 }
    const stopped = { ...viewOf(smallFacts()), rev: 5 }
    const main = slowMain([smallItem({ live: true, stoppedAt: null, reason: null })], { [RUN_X]: running })
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1', RUN_X))
    // The list comes; the open of X waits while main computes the view it held at rev 4.
    await main.answer(false, true)
    expect(main.calls).toEqual(['runs.list', `runs.open ${RUN_X}`])
    // Meanwhile the Run stops, and main sends its whole view at rev 5.
    act(() => main.send(stopped))
    await main.answer()
    expect(screen.getByTestId('run-history-reason').textContent).not.toBe('running')
    expect(screen.getByTestId('run-history-reason').textContent).toContain('stopped')
    expect(useRunHistory.getState().view?.rev).toBe(5)
  })
})

describe('Esc on the screen', () => {
  const open = () => show(NIGHT.projectId, [NIGHT_ITEM], { [NIGHT.run]: NIGHT })
  const menu = (removeOnEscape: boolean) => {
    const element = document.createElement('div')
    element.setAttribute('role', 'menu')
    const item = document.createElement('button')
    item.setAttribute('role', 'menuitem')
    element.append(item)
    document.body.append(element)
    // A menu that closes on Esc, as the sidebar's does (ProjectsSection.tsx): gone before the press reaches the window.
    if (removeOnEscape) element.addEventListener('keydown', () => element.remove())
    item.focus()
    return { element, item }
  }
  afterEach(() => {
    for (const element of document.querySelectorAll('[role="menu"], [role="dialog"]')) element.remove()
  })

  it('that closes a menu leaves the screen open: the menu took it', async () => {
    await open()
    const { item } = menu(true)
    fireEvent.keyDown(item, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('history')
  })

  it('with a menu open elsewhere, or a dialog, leaves the screen open', async () => {
    await open()
    menu(false)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('history')
    for (const element of document.querySelectorAll('[role="menu"]')) element.remove()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('history')
    dialog.remove()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('a dialog left open in a hidden view does not hold it: Esc goes back to the Canvas', async () => {
    await open()
    // The Canvas stays mounted while hidden (AppShell): a panel of one of its Nodes may still be open there.
    const hiddenView = document.createElement('div')
    hiddenView.hidden = true
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    hiddenView.append(dialog)
    document.body.append(hiddenView)
    try {
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(useNavigation.getState().view).toBe('canvas')
    } finally {
      hiddenView.remove()
    }
  })

  it('in a text field stays there; on the Run picker it goes back to the Canvas', async () => {
    await open()
    const field = document.createElement('input')
    screen.getByTestId('run-history').append(field)
    field.focus()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('history')
    const picker = screen.getByTestId('run-history-choose')
    picker.focus()
    fireEvent.keyDown(picker, { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('canvas')
  })
})

describe('a Run that stops on screen, another Project, the focus', () => {
  const live = (now: string) => viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T(now) }))

  it('a live Run that stops while on screen shows its stop reason, loses the now line and «live» in the picker', async () => {
    const items = [smallItem({ live: true, stoppedAt: null, reason: null })]
    const main = await show('p-1', items, { [SMALL_RUN]: live('11:00') })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('running')
    expect(screen.getByTestId('run-history-now')).not.toBeNull()
    expect(screen.getByTestId('run-history-choose').textContent).toContain('· live')
    // Main has the run-stopped line: the list says so too from now on.
    items[0] = smallItem()
    await act(async () => {
      main.send('runs.changed', viewOf(smallFacts()))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('stopped: blocked-tickets')
    expect(screen.queryByTestId('run-history-now')).toBeNull()
    expect(main.calls.filter((call) => call === 'runs.list')).toHaveLength(2)
    expect(screen.getByTestId('run-history-choose').textContent).not.toContain('live')
  })

  it('a Run whose Journal just ends (cut off) says so when it stops on screen, and more stopped timelines read no more lists', async () => {
    const main = await show('p-1', [smallItem({ live: true, stoppedAt: null, reason: null })], { [SMALL_RUN]: live('11:00') })
    const cut = viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: false } }))
    expect(cut.timeline.spans.find((span) => span.kind === 'run')?.outcome).toBe('cut-off')
    await act(async () => {
      main.send('runs.changed', cut)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('run-history-reason').textContent).toBe('no stop in the Journal')
    // Main sends the stopped Run again (another source changed): the list was read once, on the stop.
    await act(async () => {
      main.send('runs.changed', cut)
      main.send('runs.changed', cut)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(main.calls.filter((call) => call === 'runs.list')).toHaveLength(2)
  })

  it('the list read again on the stop, answered after the screen was opened anew, does not replace the new list', async () => {
    const stopped = smallItem()
    const lists = [[smallItem({ live: true, stoppedAt: null, reason: null })], [stopped], [stopped, smallItem({ run: RUN_Y, startedAt: '2026-10-19T10:00:00.000Z' })]]
    const main = slowMain(() => lists.shift() ?? [], { [SMALL_RUN]: live('11:00'), [RUN_Y]: viewOf(smallFacts({ run: { ...smallFacts().run, id: RUN_Y } }), RUN_Y) })
    render(<RunHistoryView />)
    act(() => void openRunHistory('p-1'))
    await main.answer()
    // The Run stops: the list is read again; before main answers, the screen is opened anew.
    act(() => main.send(viewOf(smallFacts())))
    act(() => void openRunHistory('p-1'))
    expect(main.calls.filter((call) => call === 'runs.list')).toHaveLength(3)
    // The new screen's list comes first, the old one's after it.
    await main.answer(true)
    expect(useRunHistory.getState().runs?.map((item) => item.run)).toEqual([SMALL_RUN, RUN_Y])
  })

  it('another Project picked in the sidebar: the screen gives way to the Canvas and lets the Run go', async () => {
    const main = fakeMain('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) })
    const { rerender } = render(<RunHistoryView activeProjectId="p-1" />)
    await act(() => openRunHistory('p-1'))
    rerender(<RunHistoryView activeProjectId="p-1" />)
    expect(useNavigation.getState().view).toBe('history')
    rerender(<RunHistoryView activeProjectId="p-2" />)
    expect(useNavigation.getState().view).toBe('canvas')
    expect(main.calls.at(-1)).toBe(`runs.close ${SMALL_RUN}`)
    // On the Canvas, a Project change is nothing to the screen.
    rerender(<RunHistoryView activeProjectId="p-1" />)
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('openRunHistory puts the focus on the Run picker, which keeps it while another Run is computed', async () => {
    const { items, views } = threeRuns()
    await show('p-1', items, views)
    const picker = screen.getByTestId('run-history-choose')
    expect(document.activeElement).toBe(picker)
    chooseOption(picker, RUN_X)
    await act(async () => undefined)
    expect(useRunHistory.getState().view?.run).toBe(RUN_X)
    expect(document.activeElement).toBe(screen.getByTestId('run-history-choose'))
  })

  it('with no Run in the Project, the focus goes to the screen itself', async () => {
    await show('p-1', [], {})
    expect(screen.getByTestId('run-history').textContent).toContain('This Project has no Autopilot Runs yet.')
    expect(document.activeElement).toBe(screen.getByTestId('run-history'))
  })
})

describe('the rows and labels of the rework', () => {
  it('a span of no length is still a bar of 2 px', async () => {
    const facts = smallFacts()
    const work = [...facts.work, { id: 'a-0', kind: 'agent' as const, ticket: 'e/02', name: 'impl-09', agentType: 'worfy:implementer', start: T('10:05'), end: T('10:05'), startSource: 'transcript' as const }]
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf({ ...facts, work }) })
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    const span = useRunHistory.getState().view!.timeline.spans.find((each) => each.name === 'impl-09')!
    const bar = rowOf(span.id).querySelector<HTMLElement>('[data-testid="run-history-bar"]')!
    expect(px(bar.style.width)).toBe(2)
  })

  it('a bar with no room for its full label gets the short one: the duration alone', async () => {
    // Two Waits a minute apart on the collapsed Wait lane: the first has no room for «cause · duration»
    // inside, and none right of its end, where the second starts.
    const facts = smallFacts({
      waits: [
        { id: 'w-1', cause: 'background-tasks', start: T('10:40'), end: T('10:50'), startSource: 'journal' },
        { id: 'w-2', cause: 'background-tasks', start: T('10:51'), end: T('11:00'), startSource: 'journal' },
      ],
    })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(facts) })
    fireEvent.click(within(rowOf('lane:wait')).getByRole('button', { name: 'Collapse Waits' }))
    const first = useRunHistory.getState().view!.timeline.spans.find((each) => each.kind === 'wait' && each.start === Date.parse(T('10:40')))!
    const label = rowOf('lane:wait').querySelector<HTMLElement>(`[data-label-for="${CSS.escape(`${first.id}@0`)}"]`)
    expect(label?.textContent).toBe('10m 00s')
    expect(label?.dataset.placement).toBe('inside')
    expectLabelsClear()
  })

  it('the label right of the selected bar keeps its gap from the bar\'s outline', async () => {
    const view = viewOf(smallFacts())
    await show('p-1', [smallItem()], { [SMALL_RUN]: view })
    const wait = view.timeline.spans.find((each) => each.kind === 'wait')!
    const labelOf = () => rowOf(wait.id).querySelector<HTMLElement>(`[data-label-for="${CSS.escape(`${wait.id}@0`)}"]`)!
    const bar = rowOf(wait.id).querySelector<HTMLElement>('[data-testid="run-history-bar"]')!
    const end = px(bar.style.left) + px(bar.style.width)
    expect(labelOf().dataset.placement).toBe('after')
    expect(px(labelOf().style.left)).toBe(end + LABEL_GAP)
    fireEvent.click(rowOf(wait.id))
    expect(rowOf(wait.id).className).toContain('is-selected')
    expect(px(labelOf().style.left)).toBe(end + 2 + LABEL_GAP)
  })

  it('a transcript not there for work still running reads «not found yet», and «deleted» once the Run stopped', async () => {
    const lost = [{ ticket: 'e/02', kind: 'agent' as const, name: 'impl-05', source: 'transcript-deleted' as const }]
    const running = viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T('11:00'), lost }))
    const main = await show('p-1', [smallItem({ live: true, stoppedAt: null, reason: null })], { [SMALL_RUN]: running })
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    const id = running.timeline.spans.find((each) => each.lost !== null)!.id
    expect(rowOf(id).textContent).toContain('transcript not found yet')
    expect(rowOf(id).textContent).not.toContain('transcript deleted')
    act(() => main.send('runs.changed', viewOf(smallFacts({ lost }))))
    expect(rowOf(id).textContent).toContain('transcript deleted')
  })
})

// ── worfy-limits-ledger ticket 08: the block «Where the Limits went» under the summary ──────────────────

describe('the block «Where the Limits went»', () => {
  /** k: 0.2 % of the week per API dollar, its spread from the rounding of U. */
  const CALIBRATION = { estimate: true as const, utilization: 0.58, since: Date.parse('2026-10-15T00:00:00.000Z'), until: Date.parse('2026-10-20T12:00:00.000Z'), weight: 290, k: 0.002, low: 0.00198, high: 0.00202, unreadable: 0 }
  const totals = (weight: number, tokens: number, cacheReadShare: number | null = 0.9) => ({ responses: 3, input: tokens / 10, output: tokens / 10, cacheRead: (tokens * 8) / 10, cacheWrite: 0, tokens, weight, cacheReadShare })
  const row = (key: string, label: string, weight: number, tokens: number) => ({ key, label, ...totals(weight, tokens) })
  const noLosses = { losses: 0, tokens: 0, cost: 0 }

  /** The ledger of the small Run: 110 API dollars, ≈22 % of the week by k, the Journal's actual 24 %. */
  function ledgerOf(over: Partial<LedgerView> = {}): LedgerView {
    return {
      projectId: 'p-1',
      scope: { kind: 'run', run: SMALL_RUN },
      now: T('12:00'),
      period: { start: Date.parse(T('10:00')), end: Date.parse(T('12:00')) + 1 },
      ledger: {
        total: totals(110, 9_800_000),
        epics: [row('e', 'e', 110, 9_800_000)],
        tickets: [row('orchestrator:e', 'Orchestrator · e', 75, 5_600_000), row('e/02', 'e/02', 25, 4_200_000), row('e/01', 'e/01', 10, 0)],
        sessions: [],
        roles: [row('orchestrator', 'Orchestrator', 75, 5_600_000), row('implementer', 'Implementer', 35, 4_200_000)],
        rounds: [row('first', 'First pass', 20, 2_000_000), row('rework:rejected', 'Rework · rejected', 15, 2_200_000), row('none', 'Not by round', 75, 5_600_000)],
        models: [row('claude-opus-5-5', 'claude-opus-5-5', 100, 9_000_000), row('claude-sonnet-5-5', 'claude-sonnet-5-5', 10, 800_000)],
        vendors: [row('claude', 'Claude Code', 110, 9_800_000)],
      },
      cacheLosses: {
        byCause: [
          { cause: 'compaction', ...noLosses },
          { cause: 'model-switch', losses: 2, tokens: 300_000, cost: 2 },
          { cause: 'limits-wait', losses: 1, tokens: 400_000, cost: 2 },
          { cause: 'idle', losses: 41, tokens: 2_000_000, cost: 9.5 },
          { cause: 'tools-changed', ...noLosses },
          { cause: 'unknown', ...noLosses },
        ],
        total: { losses: 44, tokens: 2_700_000, cost: 13.5 },
      },
      calibration: CALIBRATION,
      share: { share: 0.22, low: 0.2178, high: 0.2222 },
      run: { actual: { share: 0.24, waves: 1, counted: 1 }, estimate: { share: 0.22, low: 0.2178, high: 0.2222 }, notCounted: 0.02 },
      ...over,
    }
  }

  const block = () => screen.getByTestId('run-history-limits')
  const tab = (name: string) => within(block()).getByRole('tab', { name })
  const rowsOf = () => within(block()).getAllByTestId('run-history-limits-row')
  const totalText = () => within(block()).getByTestId('run-history-limits-total').textContent

  it('stands under the summary «Where the time went» with the tabs Tickets, Roles, Rounds, Models and Cache losses', async () => {
    const main = await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    expect(main.ledgerReads).toEqual([SMALL_RUN])
    expect(screen.getByTestId('run-history-summary').nextElementSibling).toBe(block())
    expect(within(block()).getByRole('heading').textContent).toContain('Where the Limits went')
    expect(within(block()).getAllByRole('tab').map((each) => each.textContent)).toEqual(['Tickets', 'Roles', 'Rounds', 'Models', 'Cache losses'])
  })

  it('totals the Run «≈22% of the week by tokens · actual 24% (journal)», and says what is not counted, with its tooltip', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    expect(totalText()).toBe('≈22% of the week by tokens · actual 24% (journal)')
    const notCounted = within(block()).getByTestId('run-history-limits-not-counted')
    expect(notCounted.textContent).toBe('Not counted (journal − estimate) ≈2%')
    expect(notCounted.title).toBe('Work this Machine’s transcripts do not show: other Machines, claude.ai, Live summary, Terminal AI')
    // The header of the block names the share of the week its estimate is counted from.
    expect(within(block()).getByRole('heading').textContent).toContain('estimate from tokens at this window’s rate (week at 58%)')
  })

  it('a row has its share, its tokens and its cached share; its API dollars only in its tooltip', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    const ticket = rowsOf().find((each) => each.dataset.key === 'e/02')!
    expect(within(ticket).getByTestId('run-history-limits-name').textContent).toBe('e/02')
    expect(within(ticket).getByTestId('run-history-limits-share').textContent).toBe('≈5.0%')
    expect(within(ticket).getByTestId('run-history-limits-tokens').textContent).toBe('4.2M tok')
    expect(within(ticket).getByTestId('run-history-limits-cached').textContent).toBe('90% cached')
    expect(ticket.title).toBe('$25.00 API-equivalent')
    expect(ticket.textContent).not.toContain('$')
    expect(rowsOf().find((each) => each.dataset.key === 'orchestrator:e')?.textContent).toContain('≈15%')
  })

  it('without an estimate shows the tokens and «not enough data yet» with the reason, and no «Not counted»', async () => {
    const calibration = { estimate: false as const, reason: 'below-minimum' as const, why: 'the window is used less than 5%', utilization: 0.02, since: CALIBRATION.since, until: CALIBRATION.until, weight: 12, unreadable: 0 }
    const ledger = ledgerOf({ calibration, share: null, run: { actual: { share: 0.24, waves: 1, counted: 1 }, estimate: null, notCounted: null } })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledger })
    expect(totalText()).toBe('9.8M tokens · not enough data yet: the week is at 2% · actual 24% (journal)')
    expect(within(block()).queryByTestId('run-history-limits-not-counted')).toBeNull()
    expect(within(block()).queryAllByTestId('run-history-limits-share')).toEqual([])
    expect(within(rowsOf().find((each) => each.dataset.key === 'e/02')!).getByTestId('run-history-limits-tokens').textContent).toBe('4.2M tok')
    expect(within(block()).getByRole('heading').textContent).not.toContain('week at')
  })

  it('names the reason of the calibration when the window is unknown', async () => {
    const calibration = { estimate: false as const, reason: 'no-window' as const, why: 'the share of the window is unknown', utilization: null, since: null, until: null, weight: null, unreadable: 0 }
    const ledger = ledgerOf({ calibration, share: null, run: { actual: null, estimate: null, notCounted: null } })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledger })
    expect(totalText()).toBe('9.8M tokens · not enough data yet: the share of the window is unknown')
  })

  /** Every tooltip in the block, on every tab. */
  const titlesOfEveryTab = (): string[] => {
    const titles: string[] = []
    for (const name of ['Tickets', 'Roles', 'Rounds', 'Models', 'Cache losses']) {
      fireEvent.click(tab(name))
      titles.push(...[...block().querySelectorAll<HTMLElement>('[title]')].map((each) => each.title))
    }
    return titles
  }

  it('a Run of Codex has tokens and no share of the week, never «Not counted», no API dollars and no word about the window', async () => {
    const codexRows = { ...ledgerOf().ledger, vendors: [row('codex', 'Codex', 0, 9_800_000)] }
    const ledger = ledgerOf({ ledger: codexRows, run: { actual: { share: 0.24, waves: 1, counted: 1 }, estimate: null, notCounted: null } })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledger })
    expect(totalText()).toBe('9.8M tokens · no share of the week: Codex tokens weigh nothing in Claude’s window · actual 24% (journal)')
    expect(within(block()).queryByTestId('run-history-limits-not-counted')).toBeNull()
    expect(within(block()).queryAllByTestId('run-history-limits-share')).toEqual([])
    expect(within(block()).getByRole('heading').textContent).not.toContain('week at')
    expect(titlesOfEveryTab().filter((title) => title.includes('API-equivalent'))).toEqual([])
    // A Claude Run has them: the same check finds the dollars there.
    cleanup()
    resetRunHistory()
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    expect(titlesOfEveryTab().filter((title) => title.includes('API-equivalent')).length).toBeGreaterThan(0)
  })

  it('a Run of Codex under the minimum share of the window does not say «not enough data yet»', async () => {
    const calibration = { estimate: false as const, reason: 'below-minimum' as const, why: 'the window is used less than 5%', utilization: 0.02, since: CALIBRATION.since, until: CALIBRATION.until, weight: 12, unreadable: 0 }
    const codexRows = { ...ledgerOf().ledger, vendors: [row('codex', 'Codex', 0, 9_800_000)] }
    const ledger = ledgerOf({ calibration, share: null, ledger: codexRows, run: { actual: null, estimate: null, notCounted: null } })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledger })
    expect(totalText()).toBe('9.8M tokens · no share of the week: Codex tokens weigh nothing in Claude’s window')
    expect(titlesOfEveryTab().filter((title) => title.includes('API-equivalent'))).toEqual([])
  })

  it('the actual as the Run header says it: «unknown» when no Wave gave a sample, the Waves it counts in its tooltip', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf({ run: { actual: { share: 0, waves: 2, counted: 0 }, estimate: { share: 0.22, low: 0.2178, high: 0.2222 }, notCounted: null } }) })
    expect(totalText()).toBe('≈22% of the week by tokens · actual: unknown (journal)')
    expect(within(block()).getByTestId('run-history-limits-total').title).toBe('Actual counts 0 of 2 Waves: a Wave counts only with fresh Limits at both ends and no week reset inside it')
    cleanup()
    resetRunHistory()
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf({ run: { actual: { share: 0.24, waves: 4, counted: 3 }, estimate: { share: 0.22, low: 0.2178, high: 0.2222 }, notCounted: null } }) })
    expect(totalText()).toBe('≈22% of the week by tokens · actual 24% (journal)')
    expect(within(block()).getByTestId('run-history-limits-total').title).toBe('Actual counts 3 of 4 Waves: a Wave counts only with fresh Limits at both ends and no week reset inside it')
    // Every Wave counted: no tooltip.
    cleanup()
    resetRunHistory()
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    expect(within(block()).getByTestId('run-history-limits-total').title).toBe('')
  })

  it('rounds the shares from whole millionths, as the Run header does', async () => {
    // 0.285 × 100 is 28.499999999999996 in floating point; in millionths it is 285 000, which rounds to 29. A row of
    // 0.04285 is 42 850 millionths: 4.3 % to a tenth.
    const ledger = ledgerOf({ run: { actual: { share: 0.24, waves: 1, counted: 1 }, estimate: { share: 0.285, low: 0.28, high: 0.29 }, notCounted: -0.045 } })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: { ...ledger, calibration: { ...CALIBRATION, k: 0.001714 } } })
    expect(totalText()).toBe('≈29% of the week by tokens · actual 24% (journal)')
    expect(within(block()).getByTestId('run-history-limits-not-counted').textContent).toBe('Not counted (journal − estimate) ≈−5%')
    expect(within(rowsOf().find((each) => each.dataset.key === 'e/02')!).getByTestId('run-history-limits-share').textContent).toBe('≈4.3%')
  })

  it('an answer for an earlier read of the same Run is not taken over the later one', async () => {
    let answerFirst: (ledger: LedgerView) => void = () => undefined
    const first = new Promise<LedgerView>((resolve) => (answerFirst = resolve))
    const other = '2026-10-21T10-00-00-000Z-bbbbbb'
    const views = { [SMALL_RUN]: viewOf(smallFacts()), [other]: viewOf(smallFacts({ run: { ...smallFacts().run, id: other } }), other) }
    const ledgers = { [SMALL_RUN]: [first, ledgerOf()], [other]: ledgerOf({ scope: { kind: 'run', run: other } }) }
    const main = await show('p-1', [smallItem(), smallItem({ run: other, startedAt: '2026-10-21T10:00:00.000Z' })], views, SMALL_RUN, ledgers)
    expect(within(block()).queryByTestId('run-history-limits-total')).toBeNull()
    // Another Run, then this one again: its second read answers at once.
    await act(() => chooseRun(other))
    await act(() => chooseRun(SMALL_RUN))
    await settle()
    expect(main.ledgerReads).toEqual([SMALL_RUN, other, SMALL_RUN])
    expect(totalText()).toBe('≈22% of the week by tokens · actual 24% (journal)')
    // The first read answers last, with another estimate: the screen keeps the later answer.
    answerFirst(ledgerOf({ run: { actual: null, estimate: { share: 0.5, low: 0.5, high: 0.5 }, notCounted: null } }))
    await settle()
    expect(totalText()).toBe('≈22% of the week by tokens · actual 24% (journal)')
  })

  it('the link «Modes» opens the Modes menu of the Project’s Orchestrator', async () => {
    vi.mocked(openOrchestratorModes).mockClear()
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    fireEvent.click(tab('Roles'))
    fireEvent.click(within(within(block()).getByTestId('run-history-limits-eco')).getByRole('button', { name: 'Modes' }))
    expect(openOrchestratorModes).toHaveBeenCalledExactlyOnceWith('p-1')
  })

  it('a Run still going has its estimate and no actual yet; its ledger is read again when it stops on screen, with «Not counted»', async () => {
    const going = (now: string) => viewOf(smallFacts({ run: { id: SMALL_RUN, startedAt: T('10:00'), stoppedAt: null, live: true }, now: T(now) }))
    const ledgers = { [SMALL_RUN]: ledgerOf({ run: { actual: null, estimate: { share: 0.22, low: 0.2178, high: 0.2222 }, notCounted: null } }) }
    const main = await show('p-1', [smallItem({ live: true, stoppedAt: null, reason: null })], { [SMALL_RUN]: going('11:00') }, undefined, ledgers)
    expect(totalText()).toBe('≈22% of the week by tokens')
    expect(within(block()).queryByTestId('run-history-limits-not-counted')).toBeNull()
    // More timelines of the live Run read no ledger.
    act(() => main.send('runs.changed', going('11:30')))
    expect(main.ledgerReads).toEqual([SMALL_RUN])
    ledgers[SMALL_RUN] = ledgerOf()
    await act(async () => {
      main.send('runs.changed', viewOf(smallFacts()))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(main.ledgerReads).toEqual([SMALL_RUN, SMALL_RUN])
    expect(totalText()).toBe('≈22% of the week by tokens · actual 24% (journal)')
    expect(within(block()).getByTestId('run-history-limits-not-counted').textContent).toBe('Not counted (journal − estimate) ≈2%')
  })

  it('an estimate above the journal gives a negative «Not counted»', async () => {
    const ledger = ledgerOf({ run: { actual: { share: 0.2, waves: 1, counted: 1 }, estimate: { share: 0.22, low: 0.2178, high: 0.2222 }, notCounted: -0.02 } })
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledger })
    expect(within(block()).getByTestId('run-history-limits-not-counted').textContent).toBe('Not counted (journal − estimate) ≈−2%')
  })

  it('the tab Roles has the hint about Eco mode: only words, with a way to Modes', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    expect(within(block()).queryByTestId('run-history-limits-eco')).toBeNull()
    fireEvent.click(tab('Roles'))
    expect(rowsOf().map((each) => each.dataset.key)).toEqual(['orchestrator', 'implementer'])
    const hint = within(block()).getByTestId('run-history-limits-eco')
    expect(hint.textContent).toContain('Eco mode')
    expect(within(hint).getByRole('button', { name: 'Modes' })).toBeTruthy()
  })

  it('the tab Rounds leads from a Ticket with rework to its attempt #2 on the timeline', async () => {
    const view = viewOf(smallFacts())
    await show('p-1', [smallItem()], { [SMALL_RUN]: view }, undefined, { [SMALL_RUN]: ledgerOf() })
    fireEvent.click(tab('Rounds'))
    expect(rowsOf().map((each) => each.dataset.key)).toEqual(['first', 'rework:rejected', 'none'])
    const rework = within(block()).getByTestId('run-history-limits-rework')
    expect(rework.textContent).toContain('e/02')
    const retry = view.timeline.spans.find((each) => each.attempt === 2)!
    fireEvent.click(within(rework).getByRole('button', { name: '#2' }))
    expect(useRunHistory.getState().selected).toBe(retry.id)
  })

  // worfy-ticket-path ticket 02: the Tickets that went back to an earlier Stage, each with its row of Stages with arcs.
  it('the tab Rounds has the row of Stages with arcs of each Ticket that went back, from the spans of the screen', async () => {
    const e02 = (hhmm: string) => ({ ticket: 'e/02', at: T(hhmm), source: 'github' as const })
    const facts = smallFacts()
    const view = viewOf({
      ...facts,
      ticketEvents: [
        ...facts.ticketEvents,
        { ...e02('10:20'), event: 'pr-opened', pr: 9, sha: 's1' },
        { ...e02('10:20'), event: 'ci-started', name: 'ci', sha: null },
        { ...e02('10:30'), event: 'ci-finished', name: 'ci', sha: null, conclusion: 'success' },
        { ...e02('10:40'), event: 'mark', mark: 'review', verdict: 'failure', sha: null, reason: 'REJECTED comment', gate: 'REJECTED' },
        { ...e02('10:50'), event: 'push', sha: 's2' },
        { ...e02('10:50'), event: 'ci-started', name: 'ci', sha: null },
      ],
    })
    const main = await show('p-1', [smallItem()], { [SMALL_RUN]: view }, undefined, { [SMALL_RUN]: ledgerOf() })
    const before = main.calls.length
    fireEvent.click(tab('Rounds'))
    const rows = within(within(block()).getByTestId('run-history-limits-stage-rows')).getAllByTestId('stage-row')
    // Ticket 01 never went back: it has no row here.
    expect(rows.map((each) => each.getAttribute('aria-label'))).toEqual(['Stages of Ticket 02'])
    const row = rows[0]!
    // Queued from the Wave's start to the claim a minute later.
    expect(within(row).getAllByTestId('stage-row-stage').map((each) => [each.dataset.stage, each.dataset.state])).toEqual([
      ['queued', 'passed'],
      ['implementing', 'passed'],
      ['ci', 'current'],
      ['agent-review', 'passed'],
    ])
    expect(within(row).getAllByTestId('stage-row-arc').map((arc) => [arc.dataset.from, arc.dataset.to, arc.querySelector('text')?.textContent])).toEqual([['agent-review', 'implementing', '×1']])
    expect(within(row).getAllByTestId('stage-row-reason').map((each) => each.textContent)).toEqual(['↩ Agent review → Implementing ×1 · Gate REJECTED'])
    // Nothing was asked of main for it.
    expect(main.calls.slice(before)).toEqual([])
  })

  it('the tab Rounds has no rows of Stages when no Ticket went back', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    fireEvent.click(tab('Rounds'))
    expect(within(block()).queryByTestId('run-history-limits-stage-rows')).toBeNull()
  })

  it('the tabs Models and Cache losses: the models by weight, the losses by cause with their share', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) }, undefined, { [SMALL_RUN]: ledgerOf() })
    fireEvent.click(tab('Models'))
    expect(rowsOf().map((each) => each.dataset.key)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5'])
    fireEvent.click(tab('Cache losses'))
    const losses = within(block()).getAllByTestId('run-history-limits-loss')
    // Only the causes with a loss, in the order the causes are tried.
    expect(losses.map((each) => each.dataset.cause)).toEqual(['model-switch', 'limits-wait', 'idle'])
    const idle = losses.find((each) => each.dataset.cause === 'idle')!
    expect(idle.textContent).toContain('pause > cache life')
    expect(idle.textContent).toContain('41')
    expect(idle.textContent).toContain('2.0M')
    expect(idle.textContent).toContain('≈1.9%')
    expect(idle.title).toBe('$9.50 API-equivalent')
  })

  it('says so when the ledger could not be read', async () => {
    await show('p-1', [smallItem()], { [SMALL_RUN]: viewOf(smallFacts()) })
    expect(block().textContent).toContain(`The Limits of the Run could not be read: no ledger of ${SMALL_RUN}`)
  })
})
