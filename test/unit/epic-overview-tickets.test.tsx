// The Tickets tab of the Epic overview (worfy-epic-overview ticket 06, Seam 4 of its spec; src/renderer/epic-overview/
// TicketsTab.tsx): the Tickets by wave with their number, title, state, PR and result (or «No result yet»); the full
// text of one Ticket read on its opening, through `tickets.read`, and dropped when it closes; the status line of the
// agent that works on a Ticket, as on its card; the keyboard and axe; and an Epic of 200+ Tickets drawn in parts.
//
// The model is the real pure function of ticket 02 over fixture files; main's channels are a fake preload, so the tab
// reads through the real renderer client. The agent's line comes from the stores the app feeds (setTicketAgents,
// acceptSessionNodeView, acceptAgentEvent), as test/unit/ticket-card.test.tsx feeds them.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicRead } from '../../src/shared/ipc/epic'
import { epicOverview, type OverviewTicketFacts, type TicketFile } from '../../src/shared/workflow/epic-overview'
import type { Ticket } from '../../src/shared/workflow/types'
import { inZone } from '../zone'
import { axeViolations } from './jsdom-axe'

const state = vi.hoisted(() => ({ repoUrl: 'https://github.com/example/shop' as string | null, rowDraws: new Map<number, number>(), path: '/repos/shop', clones: null as { name: string; path: string }[] | null }))

// How many times each row was drawn: a row asks for its agent's line once per draw (TicketsTab.tsx, AgentLine).
vi.mock('../../src/renderer/canvas/ticket-agent-line', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/renderer/canvas/ticket-agent-line')>()
  return {
    ...real,
    useTicketAgentLine: (projectId: string, epic: string, num: number) => {
      state.rowDraws.set(num, (state.rowDraws.get(num) ?? 0) + 1)
      return real.useTicketAgentLine(projectId, epic, num)
    },
  }
})

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'shop-0a1b2c3d', name: 'shop', path: state.path }] }),
}))
vi.mock('../../src/renderer/workflow/useWorkflow', () => ({
  useWorkflow: () => ({ model: { root: '/repos/shop', epics: [], tickets: [], error: null, branchErrors: [], repoUrl: state.repoUrl }, error: undefined }),
}))

import { EpicOverviewView } from '../../src/renderer/epic-overview/EpicOverview'
import { TICKETS_PAGE } from '../../src/renderer/epic-overview/TicketsTab'
import { setTicketAgents } from '../../src/renderer/canvas/ticket-agent-line'
import { acceptSessionNodeView } from '../../src/renderer/session/node-sessions'
import { acceptAgentEvent } from '../../src/renderer/session/store'

const PROJECT = 'shop-0a1b2c3d'
let roots = 0
const EPIC = 'shop-checkout'

const SPEC = `# ${EPIC}: pay at the till

Status: accepted by the owner 2026-12-04

## Waves

| Wave | Tickets | What |
|---|---|---|
| 1 | 1, 2 | the till |
| 2 | 3 | the receipt |
`

const facts = (num: number, ticketState: Ticket['state'], extra: Partial<OverviewTicketFacts> = {}): OverviewTicketFacts => ({
  epic: EPIC,
  num,
  slug: `t${num}`,
  title: `${String(num).padStart(2, '0')} — Ticket ${num}`,
  state: ticketState,
  blockedRaw: '—',
  blockedNums: [],
  blockedParsed: true,
  ...extra,
})

const FILES: TicketFile[] = [
  {
    name: '01-t1.md',
    text: '# 01\n\nStatus: done\nPR: #12\n\n## Result\n\nThe **till** takes `cards`, see [the note](notes/till.md).\n\nA second paragraph the tab does not show.\n',
    committedAt: '2026-12-05T10:00:00Z',
  },
  { name: '02-t2.md', text: '# 02\n\nStatus: claimed\n' },
  { name: '03-t3.md', text: '# 03\n\nStatus: open\n' },
]

function readOf(tickets: OverviewTicketFacts[] = [facts(1, 'done', { prs: [{ repo: null, number: 12 }] }), facts(2, 'work'), facts(3, 'open')], ticketFiles: TicketFile[] = FILES, spec: string | null = SPEC): EpicRead {
  const overview = epicOverview({
    source: { mode: 'full', sha: 'abc1234def5678' },
    epic: { epic: EPIC, hasSpec: spec !== null, hasMap: false, title: 'pay at the till', acceptedAt: '2026-12-04' },
    tickets,
    spec,
    ticketFiles,
  })
  return { overview, spec, specFile: null, materials: [], edits: [] }
}

// ── the fake preload ──────────────────────────────────────────────────────────

let calls: { channel: string; input: unknown }[] = []
/** When set, `tickets.read` refuses with this reason. */
let ticketRefusal: string | null = null

function install(): void {
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'tickets.read' && ticketRefusal !== null) return Promise.resolve({ ok: false, error: ticketRefusal })
      if (channel === 'tickets.read') {
        const { num, slug } = input as { num: number; slug: string }
        return Promise.resolve({ ok: true, value: { path: `/repos/shop/.scratch/${EPIC}/issues/0${num}-${slug}.md`, relative: `.scratch/${EPIC}/issues/0${num}-${slug}.md`, text: `# Ticket ${num}\n\nThe whole text of Ticket ${num}.\n` } })
      }
      if (channel === 'checks.repos' && state.clones !== null) return Promise.resolve({ ok: true, value: { mode: 'full', repos: state.clones } })
      if (channel === 'sessions.views') return Promise.resolve({ ok: true, value: { views: [] } })
      if (channel === 'shell.openExternal') return Promise.resolve({ ok: true, value: { opened: true } })
      return Promise.resolve({ ok: false, error: `no ${channel} here` })
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

const callsOf = (channel: string) => calls.filter((call) => call.channel === channel)

beforeEach(() => {
  calls = []
  ticketRefusal = null
  state.repoUrl = 'https://github.com/example/shop'
  state.path = '/repos/shop'
  state.clones = null
  install()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** The overview on its Tickets tab. */
function ticketsTab(read: EpicRead = readOf()) {
  const rendered = render(<EpicOverviewView projectId={PROJECT} read={read} onBack={() => {}} />)
  fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }))
  return rendered
}

const rows = () => screen.queryAllByTestId('epic-overview-ticket')
const row = (num: number) => {
  const found = rows().find((each) => each.getAttribute('data-num') === String(num))
  if (found === undefined) throw new Error(`no row of Ticket ${num}`)
  return found
}
const toggle = (num: number) => within(row(num)).getByTestId('epic-overview-ticket-toggle')

// ── by wave ─────────────────────────────────────────────────────────────────

describe('the Tickets by wave', () => {
  it('groups the Tickets by wave, each with its number, title, state, PR and result; a Ticket without one says «No result yet»', () => {
    ticketsTab()
    const waves = screen.getAllByTestId('epic-overview-tickets-wave')
    expect(waves.map((wave) => within(wave).getByRole('heading', { level: 2 }).textContent)).toEqual(['Wave 1 · 1 of 2 done', 'Wave 2 · 0 of 1 done'])
    expect(within(waves[0]!).getAllByTestId('epic-overview-ticket').map((each) => each.getAttribute('data-num'))).toEqual(['1', '2'])
    expect(within(waves[1]!).getAllByTestId('epic-overview-ticket').map((each) => each.getAttribute('data-num'))).toEqual(['3'])

    const first = within(row(1))
    expect(first.getByTestId('epic-overview-ticket-num').textContent).toBe('01')
    expect(first.getByTestId('epic-overview-ticket-title').textContent).toBe('Ticket 1')
    expect(first.getByTestId('epic-overview-ticket-state').textContent).toBe('done')
    // The result in the row is its plain words, not markdown: a list of 200+ rows draws no markdown (the opened text does).
    expect(first.getByTestId('epic-overview-ticket-result').textContent).toBe('The till takes cards, see the note.')
    expect(row(1).querySelector('.w-md, a, strong, code')).toBeNull()
    expect(first.getByTestId('epic-overview-ticket-result-at').textContent).toBe('2026-12-05')
    expect(within(row(2)).getByTestId('epic-overview-ticket-state').textContent).toBe('in work')
    expect(within(row(2)).getByTestId('epic-overview-ticket-result').textContent).toBe('No result yet')
    expect(within(row(3)).queryByTestId('epic-overview-ticket-pr')).toBeNull()
  })

  // worfy-polish ticket 534: main gives the moment in UTC; half past midnight in Kyiv was shown as the day before.
  it('the day of a result is the local one, in the Overview and on the Tickets tab', () => {
    inZone('Europe/Kyiv', () => {
      const read = readOf(undefined, [{ ...FILES[0]!, committedAt: '2026-12-05T22:30:00Z' }])
      render(<EpicOverviewView projectId={PROJECT} read={read} onBack={() => {}} />)
      expect(screen.getByTestId('epic-overview-result').textContent).toContain('done 2026-12-06')
      fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }))
      expect(within(row(1)).getByTestId('epic-overview-ticket-result-at').textContent).toBe('2026-12-06')
    })
  })

  it('the PR of the `PR:` line is a link to its page on GitHub, opened outside; without the page of the repository it is its number alone', async () => {
    ticketsTab()
    const pr = within(row(1)).getByTestId('epic-overview-ticket-pr')
    expect(pr.textContent).toBe('#12')
    fireEvent.click(pr)
    await waitFor(() => expect(callsOf('shell.openExternal').map((call) => call.input)).toEqual([{ url: 'https://github.com/example/shop/pull/12' }]))
    cleanup()
    state.repoUrl = null
    ticketsTab()
    const bare = within(row(1)).getByTestId('epic-overview-ticket-pr')
    expect([bare.tagName, bare.textContent]).toEqual(['SPAN', '#12'])
  })

  // worfy-polish 473: the rule of the Work tab.
  it('in a Project over several repositories only a PR of the root\'s own is a link: a bare one of a Ticket over several is text', async () => {
    // The repositories of a root are kept once answered: every repeat has a root of its own.
    state.path = `/repos/several-${(roots += 1)}`
    state.clones = [{ name: 'storefront', path: state.path }, { name: 'lib', path: '/clones/lib' }]
    ticketsTab(
      readOf([
        facts(1, 'done', { repos: ['storefront', 'lib'], prs: [{ repo: null, number: 12 }, { repo: 'lib', number: 13 }, { repo: 'storefront', number: 14 }] }),
        facts(2, 'work', { prs: [{ repo: null, number: 15 }] }),
        facts(3, 'work', { repo: 'lib', prs: [{ repo: null, number: 16 }] }),
      ]),
    )
    const shown = () => screen.getAllByTestId('epic-overview-ticket-pr').map((each) => `${each.tagName} ${each.textContent}`)
    await waitFor(() => expect(shown()).toEqual(['SPAN #12', 'SPAN lib#13', 'BUTTON storefront#14', 'BUTTON #15', 'SPAN lib#16']))
  })

  it('an Epic without Tickets says so', () => {
    ticketsTab(readOf([], []))
    expect(screen.getByRole('tabpanel').textContent).toContain('This Epic has no Tickets yet.')
    expect(screen.queryByTestId('epic-overview-empty-tab')).toBeNull()
  })
})

// ── the full text in place ──────────────────────────────────────────────────

describe('the full text in place', () => {
  it('opening a Ticket reads its text once, through tickets.read; closed Tickets read nothing, and a closed one keeps no text', async () => {
    ticketsTab()
    expect(callsOf('tickets.read')).toEqual([])
    expect(toggle(1).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle(1))
    expect(toggle(1).getAttribute('aria-expanded')).toBe('true')
    await waitFor(() => expect(within(row(1)).getByTestId('ticket-body').textContent).toContain('The whole text of Ticket 1.'))
    expect(callsOf('tickets.read').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, num: 1, slug: 't1' }])
    expect(within(row(2)).queryByTestId('ticket-body')).toBeNull()
    fireEvent.click(toggle(1))
    expect(toggle(1).getAttribute('aria-expanded')).toBe('false')
    expect(within(row(1)).queryByTestId('ticket-body')).toBeNull()
    expect(callsOf('tickets.read')).toHaveLength(1)
  })

  it('an open Ticket is read again when the overview is read again, and only it', async () => {
    const { rerender } = ticketsTab()
    fireEvent.click(toggle(2))
    await waitFor(() => expect(within(row(2)).getByTestId('ticket-body').textContent).toContain('Ticket 2'))
    expect(callsOf('tickets.read')).toHaveLength(1)
    rerender(<EpicOverviewView projectId={PROJECT} read={readOf()} onBack={() => {}} />)
    await waitFor(() => expect(callsOf('tickets.read')).toHaveLength(2))
    expect(callsOf('tickets.read').map((call) => (call.input as { num: number }).num)).toEqual([2, 2])
  })

  it('a Ticket whose file cannot be read says why, not «Reading the Ticket…»', async () => {
    ticketRefusal = 'no such file'
    ticketsTab()
    fireEvent.click(toggle(1))
    await waitFor(() => expect(within(row(1)).getByTestId('ticket-body-error').textContent).toBe('The Ticket file could not be read: no such file'))
    expect(within(row(1)).queryByText('Reading the Ticket…')).toBeNull()
  })
})

// ── the agent's line ────────────────────────────────────────────────────────

describe('the status line of the agent working on a Ticket', () => {
  it('shows what the agent bound to the Ticket does now, as on its card; a Ticket no working agent is bound to has none', async () => {
    const T0 = Date.parse('2026-12-05T10:00:00.000Z')
    const sessionId = 's-tickets-tab'
    setTicketAgents(PROJECT, { [`${EPIC}/2`]: [{ sessionId, agentId: null, lineKey: null }] })
    act(() =>
      acceptSessionNodeView({ projectId: PROJECT, nodeId: `session:${sessionId}`, vendor: 'claude', sessionId, sdkSessionId: sessionId, state: 'busy', error: null, cwd: '/repos/shop', model: null, version: 1 }),
    )
    const events: AgentEvent[] = [
      { type: 'prompt', text: 'Ship it', at: T0 },
      { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'pnpm lint' }, parentToolUseId: null, at: T0 + 1000 },
    ]
    act(() => events.forEach((event) => acceptAgentEvent({ sessionId, event })))
    ticketsTab()
    await waitFor(() => expect(within(row(2)).getByTestId('ticket-agent-line-text').textContent).toBe('Running pnpm lint'))
    expect(within(row(1)).queryByTestId('ticket-agent-line')).toBeNull()
    expect(within(row(3)).queryByTestId('ticket-agent-line')).toBeNull()
    act(() => setTicketAgents(PROJECT, {}))
  })
})

// ── keyboard and axe ────────────────────────────────────────────────────────

describe('the keyboard and axe', () => {
  it('each Ticket is a button a screen reader hears by number, title and state; the arrow keys walk them, Enter opens one', async () => {
    ticketsTab()
    expect(toggle(1).getAttribute('aria-label')).toBe('01 Ticket 1, done')
    expect(toggle(2).getAttribute('aria-label')).toBe('02 Ticket 2, in work')
    expect(toggle(1).tagName).toBe('BUTTON')
    act(() => toggle(1).focus())
    fireEvent.keyDown(toggle(1), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(toggle(2))
    fireEvent.keyDown(toggle(2), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(toggle(3))
    fireEvent.keyDown(toggle(3), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(toggle(3))
    fireEvent.keyDown(toggle(3), { key: 'Home' })
    expect(document.activeElement).toBe(toggle(1))
    fireEvent.keyDown(toggle(1), { key: 'End' })
    expect(document.activeElement).toBe(toggle(3))
    fireEvent.keyDown(toggle(3), { key: 'ArrowUp' })
    expect(document.activeElement).toBe(toggle(2))
    // Enter on a button is its click (the browser's own); the opened text is the region the button controls.
    fireEvent.click(document.activeElement!)
    const region = await within(row(2)).findByRole('region')
    expect(region.id).toBe(toggle(2).getAttribute('aria-controls'))
  })

  it('finds no violation with Tickets closed and with one open', async () => {
    const { container } = ticketsTab()
    expect(await axeViolations(container)).toEqual([])
    fireEvent.click(toggle(1))
    await waitFor(() => expect(within(row(1)).getByTestId('ticket-body').textContent).toContain('Ticket 1'))
    expect(await axeViolations(container)).toEqual([])
  })
})

// ── an Epic of 200+ Tickets ─────────────────────────────────────────────────

describe('an Epic of 200+ Tickets', () => {
  const MANY = 210
  const many = () =>
    readOf(
      Array.from({ length: MANY }, (_, at) => facts(at + 1, at < 150 ? 'done' : 'open')),
      Array.from({ length: MANY }, (_, at) => ({ name: `${String(at + 1).padStart(2, '0')}-t${at + 1}.md`, text: `# ${at + 1}\n\n## Result\n\nResult ${at + 1}.\n`, mtime: null })),
      null,
    )

  /** A fake IntersectionObserver: the test says when the end of the list comes near the view. */
  let near: (() => void)[] = []
  beforeEach(() => {
    near = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe(element: Element) {
          near.push(() => this.callback([{ target: element, isIntersecting: true } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver))
        }
        unobserve() {}
        disconnect() {}
      },
    )
  })

  it('draws the first part only, the next part as the end of the list comes near, and reads no Ticket text', () => {
    ticketsTab(many())
    expect(rows()).toHaveLength(TICKETS_PAGE)
    expect(TICKETS_PAGE).toBeLessThan(MANY)
    act(() => near.at(-1)!())
    expect(rows()).toHaveLength(2 * TICKETS_PAGE)
    expect(callsOf('tickets.read')).toEqual([])
    expect(screen.getByTestId('epic-overview-tickets-count').textContent).toBe(`${2 * TICKETS_PAGE} of ${MANY} Tickets shown`)
  })

  it('a part is small, and the next part draws only its own rows: the rows drawn before are not drawn again', () => {
    // One commit draws at most 20 rows (the frame budget of ADR-0116 on the macOS runner, ticket 06 round 3).
    expect(TICKETS_PAGE).toBeLessThanOrEqual(20)
    ticketsTab(many())
    state.rowDraws.clear()
    act(() => near.at(-1)!())
    expect(rows()).toHaveLength(2 * TICKETS_PAGE)
    const drawn = [...state.rowDraws.keys()].sort((a, b) => a - b)
    expect(drawn).toEqual(Array.from({ length: TICKETS_PAGE }, (_, at) => TICKETS_PAGE + at + 1))
  })

  it('the keyboard reaches past the first part: the focus on its last Tickets draws the next', () => {
    ticketsTab(many())
    act(() => toggle(TICKETS_PAGE).focus())
    expect(rows().length).toBeGreaterThan(TICKETS_PAGE)
    fireEvent.keyDown(toggle(TICKETS_PAGE), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(toggle(TICKETS_PAGE + 1))
  })

  it('the keyboard reaches past the first part when it ends inside the second wave: Wave 1 of half a part, Wave 2 of the rest', () => {
    const first = TICKETS_PAGE / 2
    const nums = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => from + at).join(', ')
    const plan = `# ${EPIC}: pay at the till\n\nStatus: accepted by the owner 2026-12-04\n\n## Waves\n\n| Wave | Tickets | What |\n|---|---|---|\n| 1 | ${nums(1, first)} | the till |\n| 2 | ${nums(first + 1, MANY)} | the receipt |\n`
    const read = readOf(
      Array.from({ length: MANY }, (_, at) => facts(at + 1, 'open')),
      [],
      plan,
    )
    expect(read.overview.waves.list.map((wave) => wave.tickets.length)).toEqual([first, MANY - first])
    ticketsTab(read)
    // The first part: the Tickets of Wave 1 and the first of Wave 2, up to Ticket TICKETS_PAGE.
    expect(rows().at(-1)!.getAttribute('data-num')).toBe(String(TICKETS_PAGE))
    act(() => toggle(TICKETS_PAGE).focus())
    expect(rows().length).toBeGreaterThan(TICKETS_PAGE)
    fireEvent.keyDown(toggle(TICKETS_PAGE), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(toggle(TICKETS_PAGE + 1))
  })

  it('End goes to the last Ticket of the Epic, drawing the Tickets not drawn yet; Home back to the first', () => {
    ticketsTab(many())
    act(() => toggle(1).focus())
    act(() => {
      fireEvent.keyDown(toggle(1), { key: 'End' })
    })
    expect(rows()).toHaveLength(MANY)
    expect(document.activeElement).toBe(toggle(MANY))
    fireEvent.keyDown(toggle(MANY), { key: 'Home' })
    expect(document.activeElement).toBe(toggle(1))
  })

  it('without IntersectionObserver every Ticket is drawn', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('IntersectionObserver', undefined)
    ticketsTab(many())
    expect(rows()).toHaveLength(MANY)
  })
})
