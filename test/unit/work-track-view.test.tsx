// The Work track view (src/renderer/work-track/; worfy-work-track ticket 09): the switch «Run history | Work
// track» of the Runs tab, remembered per Project; the Period (Week by default) and its shift; the lanes «by
// Session» and «by Epic»; the Subagents unfolded under their Session; the hatched «no data» with its hint; the
// Month cells, whose click opens the Day; the answer read without `wait` first, then with it.
//
// Main is a fake bridge: `workTrack.watch` and `workTrack.read` answer the facts below for the period asked, with the
// model's own summary (summary.ts), as the service of ticket 08 does, and `push` sends main's `workTrack.changed`
// (worfy-agent-turn ticket 10: the live Day or Week). «Today» is Thursday 5 November 2026, 14:00 local.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { WorkTrackView } from '../../src/shared/ipc/work-track'
import type { Period, SessionInfo, SourceGap, WorkFact } from '../../src/shared/work-track/facts'
import { summarize } from '../../src/shared/work-track/summary'
import { RunsView } from '../../src/renderer/flight-recorder/RunsView'
import { resetRunHistory } from '../../src/renderer/flight-recorder/store'
import { setView } from '../../src/renderer/session/navigation'
import { LIVE_TICK_MS, resetWorkTrack, useWorkTrack } from '../../src/renderer/work-track/store'

/** A local moment of 2026: November unless `month` (0-based) says otherwise. */
const at = (day: number, hour: number, minute = 0, month = 10): string => new Date(2026, month, day, hour, minute).toISOString()
const NOW = new Date(2026, 10, 5, 14, 0)

const FACTS: WorkFact[] = [
  { id: 'run-1', kind: 'run', start: at(4, 9), end: at(4, 12), outcome: 'ok', session: null, epic: 'worfy-alpha', source: 'journal', title: 'Run 1a2b3c · worfy-alpha' },
  { id: 'wave-1', kind: 'wave', start: at(4, 9, 5), end: at(4, 11, 50), outcome: 'ok', session: null, parent: 'run-1', source: 'journal', title: 'Wave 1 · tickets 01, 02' },
  { id: 'turn-1', kind: 'turn', start: at(4, 9), end: at(4, 9, 20), outcome: 'ok', session: 's-orch', epic: 'worfy-alpha', source: 'transcript', title: 'Orchestrator turn' },
  { id: 'sub-1', kind: 'subagent', start: at(4, 9, 10), end: at(4, 10, 30), outcome: 'ok', session: 's-orch', parent: 'wave-1', source: 'transcript', title: 'impl-01' },
  { id: 'sub-2', kind: 'subagent', start: at(4, 10, 35), end: at(4, 11), outcome: 'rejected', session: 's-orch', parent: 'wave-1', source: 'transcript', title: 'verify-01' },
  { id: 'turn-2', kind: 'turn', start: at(5, 10), end: at(5, 10, 40), outcome: 'ok', session: 's-codex', epic: 'worfy-beta', source: 'codex', title: 'Session turn' },
  { id: 'turn-3', kind: 'turn', start: at(31, 15, 0, 9), end: at(31, 15, 30, 9), outcome: 'ok', session: 's-old', source: 'transcript', title: 'Session turn' },
  { id: 'gate-1', kind: 'gate', start: at(4, 11), end: at(4, 11, 10), outcome: 'failed', session: null, source: 'gate-log', title: 'gate fast' },
  { id: 'pr-1', kind: 'pr', start: at(4, 8), end: at(4, 12, 30), outcome: 'ok', session: null, pr: 1500, epic: 'worfy-alpha', source: 'github', title: 'PR #1500' },
  { id: 'ci-1', kind: 'ci', start: at(4, 11, 15), end: at(4, 11, 25), outcome: 'failed', session: null, pr: 1500, epic: 'worfy-alpha', ticket: '01', source: 'github', title: 'ci' },
  { id: 'ci-2', kind: 'ci', start: at(5, 13, 50), end: null, outcome: null, session: null, source: 'github', title: 'ci' },
  { id: 'status-1', kind: 'ticket-status', start: at(4, 12, 31), end: at(4, 12, 31), outcome: 'ok', session: null, epic: 'worfy-alpha', ticket: '01', source: 'git', title: '01 claimed → done' },
]
const SESSIONS: SessionInfo[] = [
  { id: 's-orch', name: 'Orchestrator', vendor: 'claude', hidden: false, archived: false },
  { id: 's-codex', name: 'Codex helper', vendor: 'codex', hidden: true, archived: false },
  { id: 's-old', name: 'Session 5e55 · old-tree', vendor: 'claude', hidden: false, archived: true },
]
const GAPS: SourceGap[] = [{ source: 'transcript', start: at(30, 0, 0, 9), end: at(31, 0, 0, 9), why: 'Transcripts are deleted after 30 days.' }]

/** Facts a test adds to FACTS (reset after each test). */
let extraFacts: WorkFact[] = []

function viewFor(projectId: string, period: Period, loading: WorkTrackView['loading'] = [], gaps: readonly SourceGap[] = GAPS): WorkTrackView {
  const input = { period, now: NOW.toISOString(), facts: [...FACTS, ...extraFacts], sessions: SESSIONS, gaps: [...gaps] }
  return { projectId, ...input, summary: summarize(input), loading }
}

interface Read {
  projectId: string
  period: Period
  wait?: boolean
}

/**
 * Main as a fake bridge: `workTrack.watch` and `workTrack.read` from the facts above (a watch is a read without `wait`,
 * and follows the period when `live`), slow sources still loading on a read without `wait` when asked. `push` sends a
 * view as main's `workTrack.changed`; `unwatched` lists the Projects whose following the view ended.
 */
function fakeMain(options: { loading?: WorkTrackView['loading']; fail?: string; gaps?: readonly SourceGap[]; live?: boolean } = {}) {
  const reads: Read[] = []
  const unwatched: string[] = []
  const listeners = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 1
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      if (channel === 'runs.list') return Promise.resolve({ ok: true, value: { runs: [] } })
      if (channel === 'workTrack.unwatch') {
        unwatched.push((input as { projectId: string }).projectId)
        return Promise.resolve({ ok: true, value: { closed: true } })
      }
      if (channel !== 'workTrack.read' && channel !== 'workTrack.watch') return Promise.resolve({ ok: false, error: `not in this test: ${channel}` })
      const read = input as Read
      reads.push(read)
      if (options.fail !== undefined) return Promise.resolve({ ok: false, error: options.fail })
      const view = viewFor(read.projectId, read.period, read.wait === true ? [] : (options.loading ?? []), options.gaps)
      return Promise.resolve({ ok: true, value: channel === 'workTrack.watch' ? { view, live: options.live ?? false } : view })
    },
    on: (channel, handler) => {
      const id = next++
      listeners.set(id, { channel, handler })
      return id
    },
    off: (id) => {
      listeners.delete(id)
    },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  const push = (view: WorkTrackView) =>
    act(async () => {
      for (const { channel, handler } of [...listeners.values()]) if (channel === 'workTrack.changed') handler(view)
      await Promise.resolve()
    })
  return { reads, unwatched, push }
}

const settle = () => act(async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
})

async function openWorkTrack() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Work track' }))
  })
  await settle()
  return screen.getByTestId('work-track')
}

const pressed = (group: string): string | null => screen.getByRole('group', { name: group }).querySelector('[aria-pressed="true"]')?.textContent ?? null
const laneTitles = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-testid="work-track-lane"]')].map((lane) => lane.dataset.laneTitle ?? '')
const localDay = (iso: string): string => {
  const date = new Date(iso)
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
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
  extraFacts = []
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('the switch of the Runs tab', () => {
  it('shows Run history first and Work track on «Work track», remembered per Project', async () => {
    fakeMain()
    const { rerender } = render(<RunsView activeProjectId="p-1" />)
    expect(pressed('Runs view')).toBe('Run history')
    expect(screen.getByTestId('run-history').closest('[hidden]')).toBeNull()
    expect(screen.queryByTestId('work-track')).toBeNull()

    await openWorkTrack()
    expect(pressed('Runs view')).toBe('Work track')
    expect(screen.getByTestId('run-history').closest('[hidden]')).not.toBeNull()

    // Another Project has its own choice: Run history until it is switched there too.
    rerender(<RunsView activeProjectId="p-2" />)
    await settle()
    expect(pressed('Runs view')).toBe('Run history')
    rerender(<RunsView activeProjectId="p-1" />)
    await settle()
    expect(pressed('Runs view')).toBe('Work track')

    fireEvent.click(screen.getByRole('button', { name: 'Run history' }))
    expect(screen.queryByTestId('work-track')).toBeNull()
    expect(screen.getByTestId('run-history').closest('[hidden]')).toBeNull()
  })
})

describe('the Work track view', () => {
  it('reads the Week ending today by default, and the lanes by Session', async () => {
    const main = fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    expect(pressed('Period')).toBe('Week')
    expect(pressed('Lanes')).toBe('by Session')
    expect(pressed('Density')).toBe('compact')
    expect(main.reads).toHaveLength(1)
    // The zone goes with it: a Machine in another one counts the end and the days there (worfy-polish ticket 534).
    expect(main.reads[0]).toMatchObject({ projectId: 'p-1', period: { kind: 'week', timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone } })
    expect(localDay(main.reads[0]!.period.start)).toBe('2026-10-30')
    expect(screen.getByTestId('work-track-period').textContent).toContain('30 Oct – 5 Nov 2026')
    // Autopilot Runs on top, the Sessions by their first work, Gate runs last.
    expect(laneTitles()).toEqual(['Autopilot Runs', 'Session 5e55 · old-tree', 'Orchestrator', 'Codex helper', 'Gate runs'])
    // The marks of a Session: hidden, archived, its Vendor.
    const codex = document.querySelector<HTMLElement>('[data-lane-id="session:s-codex"]')!
    expect(within(codex).getByText('hidden')).toBeTruthy()
    expect(within(codex).getByText('Codex')).toBeTruthy()
    expect(within(document.querySelector<HTMLElement>('[data-lane-id="session:s-old"]')!).getByText('archived')).toBeTruthy()
    // A Span's tooltip: its name, its time, its duration; a problem outcome says so.
    const verifier = document.querySelector<HTMLElement>('[data-span-id="sub-2"]')
    expect(verifier).toBeNull()
    const gate = document.querySelector<HTMLElement>('[data-span-id="gate-1"]')!
    expect(gate.title).toMatch(/^gate fast\n.*11:00 – 11:10 · 10m 00s · failed$/u)
    expect(gate.className).toContain('w-wt-bar--problem')
    // The merged PR is a diamond on the axis; «now» is on the track.
    expect(screen.getByTestId('work-track-pr').getAttribute('title')).toContain('PR #1500 merged')
    expect(document.querySelectorAll('[data-testid="work-track-now"]').length).toBeGreaterThan(0)
  })

  // worfy-continuity ticket 09: a Run continued after a restart is one Run, its Wait `restart` hatched on the lane of Runs.
  it('draws the Wait `restart` of a continued Run on the lane of Runs, named by its cause, with its time in the tooltip', async () => {
    extraFacts = [{ id: 'wait-1', kind: 'wait', start: at(4, 10), end: at(4, 10, 3), outcome: 'ok', session: null, parent: 'run-1', epic: 'worfy-alpha', source: 'journal', title: 'restart (update)' }]
    fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const bar = document.querySelector<HTMLElement>('[data-span-id="wait-1"]')!
    expect(bar.closest('[data-lane-id="runs"]')).not.toBeNull()
    expect(bar.className).toContain('w-wt-bar--wait')
    expect(bar.title).toMatch(/^restart \(update\)\n.*10:00 – 10:03 · 3m 00s\nworfy-alpha$/u)
    // A Wait is no work: the Epic lanes do not hold it.
    fireEvent.click(screen.getByRole('button', { name: 'by Epic' }))
    expect(document.querySelector('[data-span-id="wait-1"]')).toBeNull()
  })

  it('shifts the period with ‹ ›, not past today', async () => {
    const main = fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    expect((screen.getByRole('button', { name: 'Later' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Earlier' }))
    })
    await settle()
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-10-23')
    expect(screen.getByTestId('work-track-period').textContent).toContain('23 Oct – 29 Oct 2026')
    expect((screen.getByRole('button', { name: 'Later' }) as HTMLButtonElement).disabled).toBe(false)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    })
    await settle()
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-10-30')

    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Period' })).getByRole('button', { name: 'Day' }))
    })
    await settle()
    expect(main.reads.at(-1)!.period.kind).toBe('day')
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-11-5')
    expect(screen.getByTestId('work-track-period').textContent).toContain('Thu 5 Nov 2026')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Earlier' }))
    })
    await settle()
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-11-4')
  })

  it('puts the work on Epic lanes «by Epic», «—» last, without reading again', async () => {
    const main = fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    fireEvent.click(within(screen.getByRole('group', { name: 'Lanes' })).getByRole('button', { name: 'by Epic' }))
    expect(laneTitles()).toEqual(['worfy-alpha', 'worfy-beta', '—', 'Gate runs'])
    expect(main.reads).toHaveLength(1)
    // The Subagents of a Wave of the Epic are on its lane.
    expect(document.querySelector('[data-lane-id="epic:worfy-alpha"] [data-span-id="sub-2"]')).not.toBeNull()
  })

  it('unfolds the Subagents of a Session with ▸, a lane each', async () => {
    fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const toggle = screen.getByRole('button', { name: 'Show the Subagents of Orchestrator' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // Folded, the Subagents are a strip on the Session's lane.
    expect(document.querySelectorAll('[data-lane-id="session:s-orch"] [data-testid="work-track-strip"]')).toHaveLength(2)
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide the Subagents of Orchestrator' }).getAttribute('aria-expanded')).toBe('true')
    expect(laneTitles()).toEqual(['Autopilot Runs', 'Session 5e55 · old-tree', 'Orchestrator', 'impl-01', 'verify-01', 'Codex helper', 'Gate runs'])
    const verifier = document.querySelector<HTMLElement>('[data-span-id="sub-2"]')!
    expect(verifier.className).toContain('w-wt-bar--verifier')
    expect(verifier.className).toContain('w-wt-bar--problem')
    expect(document.querySelector<HTMLElement>('[data-span-id="sub-1"]')!.className).toContain('w-wt-bar--implementer')
  })

  it('hatches a gap «no data» with the source and why in its hint', async () => {
    fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const gaps = [...document.querySelectorAll<HTMLElement>('[data-testid="work-track-gap"]')]
    expect(gaps.length).toBeGreaterThan(0)
    // Every transcript lane takes the gap of all the Sessions.
    expect(gaps.every((gap) => gap.closest('[data-testid="work-track-lane"]')?.getAttribute('data-lane-id')?.startsWith('session:'))).toBe(true)
    expect(gaps[0]!.title).toBe('No data · Claude Code transcripts\nTranscripts are deleted after 30 days.')
    // The first day of the seven: its share of the track (a day of a daylight saving change is longer or shorter).
    const [first, second, after] = [new Date(2026, 9, 30), new Date(2026, 9, 31), new Date(2026, 10, 6)].map((date) => date.getTime())
    expect(Number.parseFloat(gaps[0]!.style.left)).toBe(0)
    expect(Number.parseFloat(gaps[0]!.style.width)).toBeCloseTo(((second! - first!) / (after! - first!)) * 100, 5)
  })

  it('marks the CI runs and the Ticket status changes on rows of their own in Week and Day, not in Month; a click opens the panel (ticket 13)', async () => {
    fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const row = (id: string): HTMLElement => {
      const found = document.querySelector<HTMLElement>(`[data-testid="work-track-mark-row"][data-row-id="${id}"]`)
      if (found === null) throw new Error(`no row ${id} on the screen`)
      return found
    }
    expect(row('ci').textContent).toContain('CI runs')
    expect(row('ticket-status').textContent).toContain('Ticket status')
    const ci = within(row('ci')).getAllByTestId('work-track-ci')
    expect(ci.map((mark) => mark.dataset.spanId)).toEqual(['ci-1', 'ci-2'])
    // The colour of a CI run is its outcome; one still running has none yet.
    expect(ci[0]!.className).toContain('w-wt-mark--failed')
    expect(ci[1]!.className).toContain('w-wt-mark--running')
    expect(ci[0]!.title).toMatch(/^ci\n.* · failed\nworfy-alpha 01\nPR #1500$/u)
    const status = within(row('ticket-status')).getAllByTestId('work-track-status')
    expect(status.map((mark) => mark.dataset.spanId)).toEqual(['status-1'])
    expect(status[0]!.title).toMatch(/^01 claimed → done\n/u)

    await act(async () => {
      fireEvent.click(ci[0]!)
    })
    await settle()
    const panel = screen.getByTestId('work-track-panel')
    expect(within(panel).getByRole('heading').textContent).toBe('ci')
    expect(within(panel).getByTestId('work-track-panel-what').textContent).toBe('CI run')
    expect(within(panel).getByTestId('work-track-panel-source').textContent).toMatch(/^Source: GitHub\./u)

    // The Day keeps the marks of its day only.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open Wed 4 Nov' }))
    })
    await settle()
    expect(within(row('ci')).getAllByTestId('work-track-ci').map((mark) => mark.dataset.spanId)).toEqual(['ci-1'])
    expect(within(row('ticket-status')).getAllByTestId('work-track-status')).toHaveLength(1)

    // The Month counts merges in its cells, as before, and has no marks.
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Period' })).getByRole('button', { name: 'Month' }))
    })
    await settle()
    expect(document.querySelector('[data-testid="work-track-marks"]')).toBeNull()
    expect(screen.getAllByTestId('work-track-month-day')[3]!.getAttribute('title')).toMatch(/1 PR merged/u)
  })

  it('draws marks that would lie on one another as one mark with their count: red if any CI run is red, the tooltip lists them all; a click opens the red one', async () => {
    // 17 CI runs and 17 status changes in one minute of Wednesday, one run red.
    extraFacts = [
      ...Array.from({ length: 17 }, (_, index): WorkFact => ({
        id: `ci-many-${index}`,
        kind: 'ci',
        start: at(4, 16, 0),
        end: at(4, 16, 1),
        outcome: index === 7 ? 'failed' : 'ok',
        session: null,
        pr: 1600 + index,
        source: 'github',
        title: 'ci',
      })),
      ...Array.from({ length: 17 }, (_, index): WorkFact => ({
        id: `status-many-${index}`,
        kind: 'ticket-status',
        start: at(4, 16, 0),
        end: at(4, 16, 0),
        outcome: 'ok',
        session: null,
        epic: 'worfy-alpha',
        ticket: String(index + 2).padStart(2, '0'),
        source: 'git',
        title: `${String(index + 2).padStart(2, '0')} open → claimed`,
      })),
    ]
    fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-testid="work-track-mark-row"][data-row-id="${id}"]`)!
    const ci = within(row('ci')).getAllByTestId('work-track-ci')
    // ci-1 and ci-2 stand apart; the 17 of Wednesday 16:00 are one mark.
    expect(ci).toHaveLength(3)
    const crowd = ci.find((mark) => mark.textContent === '17')!
    expect(crowd.className).toContain('w-wt-mark--failed')
    expect(crowd.dataset.spanId).toBe('ci-many-7')
    expect(crowd.getAttribute('aria-label')).toBe('17 CI runs')
    // A screen reader announces the count: the mark is an image with that name.
    expect(within(row('ci')).getByRole('img', { name: '17 CI runs' })).toBe(crowd)
    expect(crowd.style.minWidth).toBe('18px')
    expect(crowd.title.split('\n')[0]).toBe('17 CI runs')
    expect(crowd.title.split('\n')).toHaveLength(18)
    expect(crowd.title).toContain('PR #1607')
    const status = within(row('ticket-status')).getAllByTestId('work-track-status')
    expect(status).toHaveLength(2)
    const changes = status.find((mark) => mark.textContent === '17')!
    expect(changes.title.split('\n')[0]).toBe('17 Ticket status changes')
    expect(within(row('ticket-status')).getByRole('img', { name: '17 Ticket status changes' })).toBe(changes)
    expect([changes.style.width, changes.style.transform]).toEqual(['18px', 'translateX(-9px)'])
    expect(changes.title).toContain('18 open → claimed')

    await act(async () => {
      fireEvent.click(crowd)
    })
    await settle()
    expect(within(screen.getByTestId('work-track-panel')).getByTestId('work-track-panel-what').textContent).toBe('CI run')
  })

  it('hatches a GitHub gap on the row of CI runs and a git gap on the row of status changes, each with its source and why (ticket 13)', async () => {
    fakeMain({
      gaps: [
        ...GAPS,
        { source: 'github', start: at(3, 0), end: at(3, 6), why: 'GitHub could not be reached: no network.' },
        { source: 'git', start: at(2, 0), end: at(3, 0), why: 'The Project is not a git repository.' },
      ],
    })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const gapsOf = (selector: string) => [...document.querySelectorAll<HTMLElement>(`${selector} [data-testid="work-track-gap"]`)].map((gap) => gap.title)
    expect(gapsOf('[data-row-id="ci"]')).toEqual(['No data · GitHub\nGitHub could not be reached: no network.'])
    expect(gapsOf('[data-row-id="ticket-status"]')).toEqual(['No data · git log of the Ticket files\nThe Project is not a git repository.'])
    // The lanes keep only their own sources' gaps.
    expect(gapsOf('[data-testid="work-track-lane"]').every((title) => title.startsWith('No data · Claude Code transcripts'))).toBe(true)
  })

  it('opens the Day of a day clicked on the Week axis', async () => {
    const main = fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const days = screen.getAllByTestId('work-track-day')
    expect(days).toHaveLength(7)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Open Wed 4 Nov' }))
    })
    await settle()
    expect(pressed('Period')).toBe('Day')
    expect(main.reads.at(-1)!.period.kind).toBe('day')
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-11-4')
  })

  it('shows Month as cells of days, and a click on a day opens its Day', async () => {
    const main = fakeMain()
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Period' })).getByRole('button', { name: 'Month' }))
    })
    await settle()
    expect(main.reads.at(-1)!.period.kind).toBe('month')
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-11-1')
    expect(screen.getByTestId('work-track-period').textContent).toContain('November 2026')
    // Thirty days on the axis, each with its merges; no bars, cells only.
    const heads = screen.getAllByTestId('work-track-month-day')
    expect(heads).toHaveLength(30)
    expect(heads[3]!.getAttribute('title')).toMatch(/^Wed 4 Nov: .* of work, 1 PR merged/u)
    expect(document.querySelectorAll('[data-testid="work-track-span"]')).toHaveLength(0)
    const cell = document.querySelector<HTMLElement>('[data-lane-id="session:s-orch"] [data-testid="work-track-day-cell"][data-day="4"]')!
    expect(cell.title).toMatch(/^Wed 4 Nov: 1\.9 h/u)
    await act(async () => {
      fireEvent.click(cell)
    })
    await settle()
    expect(pressed('Period')).toBe('Day')
    expect(localDay(main.reads.at(-1)!.period.start)).toBe('2026-11-4')
    expect(screen.getByTestId('work-track-period').textContent).toContain('Wed 4 Nov 2026')
  })

  it('shows the answer at once, names the sources still read, then asks again with wait', async () => {
    const main = fakeMain({ loading: ['transcripts', 'github'] })
    let resolveWait: (() => void) | undefined
    const bridge = (globalThis as unknown as { worfy: WorfyBridge }).worfy
    const invoke = bridge.invoke
    bridge.invoke = (channel, input) => {
      if ((input as Read | undefined)?.wait === true) return new Promise((resolve) => (resolveWait = () => resolve(invoke(channel, input))))
      return invoke(channel, input)
    }
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    expect(screen.getByTestId('work-track-loading').textContent).toContain('Reading transcripts, GitHub…')
    expect(laneTitles()).toContain('Autopilot Runs')
    await act(async () => {
      resolveWait?.()
    })
    await settle()
    expect(main.reads.map((read) => read.wait === true)).toEqual([false, true])
    expect(screen.queryByTestId('work-track-loading')).toBeNull()
  })

  it('says why the Work track could not be read, and Retry reads it again', async () => {
    const main = fakeMain({ fail: 'the service is down' })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    expect(screen.getByTestId('work-track-error').textContent).toContain('The Work track could not be read: the service is down')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    })
    await settle()
    expect(main.reads).toHaveLength(2)
  })

  it('a later read of the same period that is refused leaves the lanes under the reason (worfy-polish 622)', async () => {
    const options: { fail?: string } = {}
    fakeMain(options)
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    fireEvent.click(screen.getByRole('button', { name: 'Run history' }))
    options.fail = 'workTrack.watch failed: the service is down'
    await openWorkTrack()
    expect(screen.getByTestId('work-track-error').textContent).toContain('The Work track could not be read: the service is down')
    expect(laneTitles()).toContain('Autopilot Runs')
  })
})

// worfy-agent-turn ticket 10: the view of a Day or a Week that holds now follows it — main pushes each recomputed view
// (`workTrack.changed`, ticket 09), and between pushes the open spans grow to now; the waits for a person and the errors
// of a Session (main's facts from its journal of states) are on its lane, with no text.
describe('the live Work track (worfy-agent-turn ticket 10)', () => {
  /** The Week on screen: the one ending today, Thursday 5 November. */
  const week = (): Period => ({ kind: 'week', start: new Date(2026, 9, 30).toISOString() })
  /** A view main pushes: the facts above and `facts`, the Sessions above and `sessions`, computed at `now`. */
  const pushed = (now: Date, facts: WorkFact[] = [], sessions: SessionInfo[] = [], period = week(), projectId = 'p-1'): WorkTrackView => {
    const input = { period, now: now.toISOString(), facts: [...FACTS, ...facts], sessions: [...SESSIONS, ...sessions], gaps: [...GAPS] }
    return { projectId, ...input, summary: summarize(input), loading: [] }
  }
  const NEW_TURN: WorkFact = { id: 'turn-new', kind: 'turn', start: at(5, 13, 30), end: null, outcome: null, session: 's-new', source: 'transcript', title: 'Session turn' }
  const NEW_SESSION: SessionInfo = { id: 's-new', name: 'Fresh helper', vendor: 'claude', hidden: false, archived: false }
  /** Hours of that Week: 168, and 169 where the clocks went back on Sunday 1 November (worfy-polish ticket 534). */
  const WEEK_HOURS = (new Date(2026, 10, 6).getTime() - new Date(2026, 9, 30).getTime()) / 3_600_000
  const nowLeft = (): number => parseFloat(screen.getByTestId('work-track-now').style.left)
  const widthOf = (id: string): number => parseFloat(document.querySelector<HTMLElement>(`[data-span-id="${id}"]`)!.style.width)

  it('takes main\'s push for the Week that holds now: a new Session gets its lane, the unfolded Sessions and the scroll stay, the «now» line moves', async () => {
    const main = fakeMain({ live: true })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    fireEvent.click(screen.getByRole('button', { name: 'Show the Subagents of Orchestrator' }))
    const rows = document.querySelector<HTMLElement>('.w-wt-rows')!
    rows.scrollTop = 120
    const before = nowLeft()

    await main.push(pushed(new Date(2026, 10, 5, 15, 0), [NEW_TURN], [NEW_SESSION]))
    expect(laneTitles()).toContain('Fresh helper')
    expect(screen.getByRole('button', { name: 'Hide the Subagents of Orchestrator' })).toBeDefined()
    expect(document.querySelector('[data-lane-id^="subagent:s-orch"]')).not.toBeNull()
    expect(document.querySelector('.w-wt-rows')).toBe(rows)
    expect(rows.scrollTop).toBe(120)
    // An hour later: one hour of the Week further, and still inside it.
    expect(nowLeft()).toBeCloseTo(before + 100 / WEEK_HOURS, 5)
    expect(nowLeft()).toBeLessThan(100)
    // Main followed the period: the view asked it once, and nothing again.
    expect(main.reads).toHaveLength(1)
  })

  it('takes no push of another period or of another Project', async () => {
    const main = fakeMain({ live: true })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const before = laneTitles()
    await main.push(pushed(NOW, [NEW_TURN], [NEW_SESSION], { kind: 'week', start: new Date(2026, 9, 23).toISOString() }))
    await main.push(pushed(NOW, [NEW_TURN], [NEW_SESSION], week(), 'p-2'))
    expect(laneTitles()).toEqual(before)
  })

  it('hatches a Session that waits for you and marks its errors; the tracks carry no text, the lanes only their names', async () => {
    const main = fakeMain({ live: true })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const names = [...document.querySelectorAll('[data-testid="work-track-lane"]')].map((lane) => lane.textContent)
    await main.push(
      pushed(new Date(2026, 10, 5, 14, 1), [
        { id: 'w-1', kind: 'wait', start: at(4, 9, 5), end: at(4, 9, 12), outcome: 'ok', session: 's-orch', source: 'session-state', title: 'Waits for you · permission' },
        { id: 'w-2', kind: 'wait', start: at(5, 13, 55), end: null, outcome: null, session: 's-codex', source: 'session-state', title: 'Waits for you · question' },
        { id: 'e-1', kind: 'error', start: at(4, 9, 15), end: at(4, 9, 15), outcome: 'failed', session: 's-orch', source: 'session-state', title: 'Turn ended with an error' },
      ]),
    )
    const orch = document.querySelector('[data-lane-id="session:s-orch"]')!
    expect(orch.querySelectorAll('[data-testid="work-track-wait"]')).toHaveLength(1)
    const error = orch.querySelectorAll<HTMLElement>('[data-testid="work-track-lane-error"]')
    expect(error).toHaveLength(1)
    expect(error[0]!.getAttribute('title')).toMatch(/^Turn ended with an error\n/u)
    const waiting = document.querySelector('[data-lane-id="session:s-codex"] [data-testid="work-track-wait"]')!
    expect(waiting.getAttribute('aria-label')).toBe('Waits for you · question')
    expect(waiting.getAttribute('title')).toMatch(/^Waits for you · question\n.+ – now · .+going on$/u)
    // Never on the lane of Runs, nor as a bar of its own.
    expect(document.querySelector('[data-lane-id="runs"] [data-testid="work-track-wait"]')).toBeNull()
    expect(document.querySelector('[data-span-id="w-1"], [data-span-id="e-1"]')).toBeNull()
    for (const track of document.querySelectorAll('[data-testid="work-track-lane"] .w-wt-track')) expect(track.textContent).toBe('')
    expect([...document.querySelectorAll('[data-testid="work-track-lane"]')].map((lane) => lane.textContent)).toEqual(names)
  })

  it('ends main\'s following when the view goes', async () => {
    const main = fakeMain({ live: true })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    expect(main.unwatched).toEqual([])
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Run history' }))
    })
    await settle()
    expect(main.unwatched).toEqual(['p-1'])
  })

  it.each([
    ['grows the open spans and moves «now» between pushes while main follows the period', true],
    ['leaves a period main does not follow as it was read', false],
  ] as const)('%s', async (_name, live) => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    extraFacts = [{ id: 'turn-open', kind: 'turn', start: at(5, 13, 0), end: null, outcome: null, session: 's-orch', source: 'transcript', title: 'Session turn' }]
    fakeMain({ live })
    render(<RunsView activeProjectId="p-1" />)
    await openWorkTrack()
    const [width, now] = [widthOf('turn-open'), nowLeft()]
    // The next tick comes at 15:00: an hour after the answer.
    vi.setSystemTime(new Date(2026, 10, 5, 15, 0).getTime() - LIVE_TICK_MS)
    act(() => {
      vi.advanceTimersByTime(LIVE_TICK_MS)
    })
    const grown = live ? 100 / WEEK_HOURS : 0
    expect(widthOf('turn-open')).toBeCloseTo(width + grown, 5)
    expect(nowLeft()).toBeCloseTo(now + grown, 5)
  })

  // worfy-polish 456: «today» is the day it is now, not the day the view was opened on.
  describe('left open while its period ends', () => {
    /** Lets the view's own timer run once, `later` being the time then. */
    const tickAt = async (later: number): Promise<void> => {
      vi.setSystemTime(later - LIVE_TICK_MS)
      act(() => {
        vi.advanceTimersByTime(LIVE_TICK_MS)
      })
      await settle()
    }
    const label = (): string => screen.getByTestId('work-track-period').textContent ?? ''
    const open = async (time: number, period: 'Day' | 'Week' | 'Month', live: boolean) => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(time)
      const main = fakeMain({ live })
      render(<RunsView activeProjectId="p-1" />)
      await openWorkTrack()
      if (period !== 'Week') fireEvent.click(screen.getByRole('button', { name: period }))
      await settle()
      return main
    }

    it.each([
      ['Day', new Date(2026, 10, 5, 23, 59, 50), 'Thu 5 Nov 2026', 'Fri 6 Nov 2026', new Date(2026, 10, 6)],
      ['Week', new Date(2026, 10, 5, 23, 59, 50), '30 Oct – 5 Nov 2026', '31 Oct – 6 Nov 2026', new Date(2026, 9, 31)],
      ['Month', new Date(2026, 10, 30, 23, 59, 50), 'November 2026', 'December 2026', new Date(2026, 11, 1)],
    ] as const)('a %s that ends now is read again for the one that begins, once', async (period, before, was, is, start) => {
      const main = await open(before.getTime(), period, period !== 'Month')
      expect(label()).toBe(was)
      const asked = main.reads.length
      const midnight = new Date(before.getFullYear(), before.getMonth(), before.getDate() + 1).getTime()
      await tickAt(midnight + 5_000)
      expect(label()).toBe(is)
      expect(main.reads.slice(asked).map((read) => read.period)).toEqual([{ kind: period.toLowerCase(), start: start.toISOString(), timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone }])
      // What is drawn is of the period the words name.
      expect(useWorkTrack.getState().view?.period.start).toBe(start.toISOString())
      expect(laneTitles().length).toBeGreaterThan(0)
      // The day after midnight is read once, and main's pushes for it are taken.
      await tickAt(midnight + 60_000)
      expect(main.reads).toHaveLength(asked + 1)
      await main.push(pushed(new Date(midnight + 61_000), [NEW_TURN], [NEW_SESSION], { kind: period.toLowerCase() as Period['kind'], start: start.toISOString() }))
      expect(useWorkTrack.getState().view?.sessions.map((session) => session.id)).toContain('s-new')
    })

    it('a Machine that slept over midnight, or over several, shows today', async () => {
      const main = await open(NOW.getTime(), 'Day', true)
      const asked = main.reads.length
      await tickAt(new Date(2026, 10, 9, 8, 0).getTime())
      expect(label()).toBe('Mon 9 Nov 2026')
      expect(main.reads.slice(asked).map((read) => read.period.start)).toEqual([new Date(2026, 10, 9).toISOString()])
    })

    it('a change of the time zone reads the day that holds now there', async () => {
      const zone = process.env.TZ
      try {
        process.env.TZ = 'Europe/Berlin'
        // 14:00 in Berlin, 22:00 of the same day in Tokyo: another midnight, the same date.
        const main = await open(Date.UTC(2026, 10, 5, 13), 'Day', true)
        const asked = main.reads.length
        process.env.TZ = 'Asia/Tokyo'
        await tickAt(Date.UTC(2026, 10, 5, 13, 1))
        expect(main.reads.slice(asked).map((read) => read.period.start)).toEqual(['2026-11-04T15:00:00.000Z'])
      } finally {
        if (zone === undefined) delete process.env.TZ
        else process.env.TZ = zone
      }
    })

    it('a day gone back to stays, and a view off the screen reads nothing', async () => {
      const main = await open(new Date(2026, 10, 5, 23, 59, 50).getTime(), 'Day', false)
      fireEvent.click(screen.getByRole('button', { name: 'Earlier' }))
      await settle()
      const asked = main.reads.length
      await tickAt(new Date(2026, 10, 6, 0, 0, 5).getTime())
      expect(label()).toBe('Wed 4 Nov 2026')
      expect(main.reads).toHaveLength(asked)
      fireEvent.click(screen.getByRole('button', { name: 'Later' }))
      fireEvent.click(screen.getByRole('button', { name: 'Later' }))
      await settle()
      expect(label()).toBe('Fri 6 Nov 2026')
      const today = main.reads.length
      act(() => setView('canvas'))
      await tickAt(new Date(2026, 10, 7, 0, 0, 5).getTime())
      expect(main.reads).toHaveLength(today)
    })

    it.each([
      ['answers', undefined],
      ['cannot read it', 'the data folder is gone'],
    ])('off the screen over midnight: back on it, nothing of the old day is under the new one while main %s', async (_name, fail) => {
      const options: { live: boolean; fail?: string } = { live: true }
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(NOW)
      fakeMain(options)
      render(<RunsView activeProjectId="p-1" />)
      await openWorkTrack()
      useWorkTrack.setState({ limits: {} as never })
      // Back on the same day: what was shown stays until the answer.
      act(() => setView('canvas'))
      act(() => setView('history'))
      expect(laneTitles().length).toBeGreaterThan(0)
      expect(useWorkTrack.getState().limits).toBeDefined()
      await settle()

      act(() => setView('canvas'))
      vi.setSystemTime(new Date(2026, 10, 6, 8, 0))
      if (fail !== undefined) options.fail = fail
      act(() => setView('history'))
      expect(label()).toBe('31 Oct – 6 Nov 2026')
      expect(laneTitles()).toEqual([])
      expect(useWorkTrack.getState()).toMatchObject({ view: undefined, limits: undefined })
      await settle()
      if (fail === undefined) expect(useWorkTrack.getState().view?.period.start).toBe(new Date(2026, 9, 31).toISOString())
      else expect(laneTitles()).toEqual([])
    })

    it('drops the old view at once, before main answers for the new period', async () => {
      await open(new Date(2026, 10, 5, 23, 59, 50).getTime(), 'Day', true)
      useWorkTrack.setState({ limits: {} as never })
      vi.setSystemTime(new Date(2026, 10, 6, 0, 0, 5).getTime() - LIVE_TICK_MS)
      act(() => {
        vi.advanceTimersByTime(LIVE_TICK_MS)
      })
      expect(label()).toBe('Fri 6 Nov 2026')
      expect(laneTitles()).toEqual([])
      expect(useWorkTrack.getState()).toMatchObject({ view: undefined, limits: undefined })
      await settle()
      expect(laneTitles().length).toBeGreaterThan(0)
    })

    it('a read that fails after midnight says so and is not asked again by itself', async () => {
      const options: { live: boolean; fail?: string } = { live: true }
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(NOW)
      const main = fakeMain(options)
      render(<RunsView activeProjectId="p-1" />)
      await openWorkTrack()
      options.fail = 'the data folder is gone'
      await tickAt(new Date(2026, 10, 6, 0, 0, 5).getTime())
      expect(screen.getByTestId('work-track-error').textContent).toContain('the data folder is gone')
      const asked = main.reads.length
      await tickAt(new Date(2026, 10, 6, 0, 1).getTime())
      expect(main.reads).toHaveLength(asked)
    })
  })
})
