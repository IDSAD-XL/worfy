// The Work tab of the Epic overview (worfy-epic-overview ticket 09, Seam 4 of its spec; src/renderer/epic-overview/
// WorkTab.tsx): the pull requests from the Tickets' `PR:` lines with a link built from the number and the repository's
// page, the archived Sessions of the Epic as its frame lists them, the links into Run history with the Epic's filter and
// into the Code stories, the Evidence «N of M verified» of each Ticket with its matrix on demand, the summary of returns
// from the frame's channel, the parts the Epic does not have named, axe. Opening the tab calls no channel but
// `checks.repos`, the names and folders of the Project's repositories: no GitHub, no model.
//
// The model is the real pure function of ticket 02 over fixture Tickets; main is a fake preload that keeps every call.
// The workflow model (the Code stories, the Evidence, the repository's page) is stood in, as in the view's own test.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicRead } from '../../src/shared/ipc/epic'
import type { EpicReturnsRead } from '../../src/shared/ipc/epic-returns'
import { epicOverview, type OverviewTicketFacts } from '../../src/shared/workflow/epic-overview'
import type { EvidenceItem, Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { axeViolations } from './jsdom-axe'

const PROJECT = { id: 'shop-0a1b2c3d', name: 'shop', path: '/repos/shop', branch: 'main' }
const EPIC = 'shop-checkout'

const state = vi.hoisted(() => ({ model: undefined as WorkflowModel | undefined, path: '/repos/shop', repos: null as Promise<unknown> | null }))
const opened = vi.hoisted(() => ({
  runHistory: vi.fn<(projectId: string, run?: string, epic?: string) => Promise<void>>(() => Promise.resolve()),
  story: vi.fn<(projectId: string, path: string) => Promise<string | undefined>>(() => Promise.resolve(undefined)),
  session: vi.fn<(target: unknown) => void>(),
}))

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'shop-0a1b2c3d', name: 'shop', path: state.path, branch: 'main' }], activeId: 'shop-0a1b2c3d', revision: 1 }),
}))
vi.mock('../../src/renderer/workflow/useWorkflow', () => ({ useWorkflow: () => ({ model: state.model, error: undefined }) }))
vi.mock('../../src/renderer/flight-recorder/open', () => ({ openRunHistory: opened.runHistory }))
vi.mock('../../src/renderer/stories/open', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/stories/open')>()),
  openStoryFile: opened.story,
}))
vi.mock('../../src/renderer/session/open-in-project', () => ({ openSessionInProject: opened.session }))

import { EMPTY_ARCHIVE, publishArchive, type ArchivedSession } from '../../src/renderer/canvas/archive-list'
import { EpicOverviewView } from '../../src/renderer/epic-overview/EpicOverview'
import { WorkTab } from '../../src/renderer/epic-overview/WorkTab'

// ── the Epic: three Tickets, two with a PR, one over another repository ──

const facts = (num: number, state: Ticket['state'], over: Partial<OverviewTicketFacts> = {}): OverviewTicketFacts => ({
  epic: EPIC,
  num,
  slug: `t${num}`,
  title: `Ticket ${num}`,
  state,
  blockedRaw: '—',
  blockedNums: [],
  blockedParsed: true,
  ...over,
})

const TICKETS: OverviewTicketFacts[] = [facts(1, 'done', { pr: 412 }), facts(2, 'work', { prs: [{ repo: 'billing', number: 7 }] }), facts(3, 'open')]

function readOf(tickets: OverviewTicketFacts[] = TICKETS): EpicRead {
  const overview = epicOverview({
    source: { mode: 'full', sha: 'abc1234def5678' },
    epic: { epic: EPIC, hasSpec: false, hasMap: false, title: null, acceptedAt: null },
    tickets,
    spec: null,
    ticketFiles: tickets.map((ticket) => ({ name: `0${ticket.num}-${ticket.slug}.md`, text: `# 0${ticket.num}\n`, committedAt: null, mtime: null })),
  })
  return { overview, spec: null, specFile: null, materials: [], edits: [] }
}

const item = (index: number, over: Partial<EvidenceItem> = {}): EvidenceItem => ({
  index,
  text: `Item ${index}`,
  checked: false,
  manual: false,
  needs: null,
  evidence: [],
  errors: [],
  line: 10 + index,
  state: 'not-verified',
  reason: 'no evidence',
  ...over,
})

const PASS_LINE = { kind: 'test-run', verdict: 'pass' as const, ref: 'pnpm test exit 0', platform: 'mac', copy: 'dev', sha: 'a'.repeat(40), scrub: null, line: 12 }

const modelTicket = (num: number, evidence: EvidenceItem[]): Ticket =>
  ({ epic: EPIC, num, slug: `t${num}`, title: `Ticket ${num}`, state: 'open', files: [], filesListed: true, fromBranch: null, evidence }) as unknown as Ticket

function modelOf(options: { stories?: boolean; evidence?: boolean } = {}): WorkflowModel {
  const stories = options.stories === false ? undefined : [
    { kind: 'epic' as const, path: `${EPIC}/story.md`, ticket: null, version: 'v1' },
    { kind: 'pr' as const, path: `${EPIC}/stories/01-t1.md`, ticket: '01', version: 'v2' },
  ]
  return {
    root: PROJECT.path,
    epics: [{ epic: EPIC, hasSpec: false, hasMap: false, title: null, ...(stories === undefined ? {} : { stories }) }],
    tickets:
      options.evidence === false
        ? [modelTicket(1, []), modelTicket(2, []), modelTicket(3, [])]
        : [
            modelTicket(1, [item(1, { state: 'verified', reason: null, checked: true, evidence: [PASS_LINE] }), item(2), item(3, { manual: true, text: 'The owner pays at the till' })]),
            modelTicket(2, [item(1, { state: 'verified', reason: null, checked: true, evidence: [PASS_LINE] })]),
            modelTicket(3, []),
          ],
    error: null,
    branchErrors: [],
    repoUrl: 'https://github.com/example/shop',
  } as unknown as WorkflowModel
}

const session = (nodeId: string, title: string, num: number | null, archivedAt: number): ArchivedSession => ({
  nodeId,
  sessionId: `${nodeId}-session`,
  title,
  archivedAt,
  rule: 'idle',
  endedAt: null,
  binding: num === null ? { kind: 'epic', epic: EPIC } : { kind: 'ticket', epic: EPIC, num },
}) as unknown as ArchivedSession

function publishSessions(sessions: ArchivedSession[]): void {
  const tickets = new Map<string, ArchivedSession[]>()
  const epics = new Map<string, ArchivedSession[]>()
  for (const each of sessions) {
    const binding = each.binding!
    if (binding.kind === 'epic') epics.set(EPIC, [...(epics.get(EPIC) ?? []), each])
    else tickets.set(`${EPIC}/${binding.num}`, [...(tickets.get(`${EPIC}/${binding.num}`) ?? []), each])
  }
  publishArchive(PROJECT.id, { tickets, epics, unbound: [], pending: [], count: sessions.length })
}

const RETURNS: EpicReturnsRead = {
  epic: EPIC,
  summary: {
    tickets: 3,
    returns: 2,
    pairs: [
      {
        from: 'agent-review',
        fromLabel: 'Agent review',
        to: 'implementing',
        toLabel: 'Implementing',
        count: 2,
        reasons: [{ label: 'Gate REJECTED', count: 2 }],
        tickets: [{ ticket: `${EPIC}/01`, count: 2 }],
      },
    ],
    unknown: { count: 0, pairs: [], tickets: [] },
  },
  failed: [],
  problems: [],
  at: 0,
}

// ── the fake preload: every call is kept ──

let calls: { channel: string; input: unknown }[] = []

function install(): void {
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'checks.repos' && state.repos !== null) return state.repos.then((repos) => ({ ok: true, value: { mode: 'full', repos } }))
      if (channel === 'epicReturns.read') return Promise.resolve({ ok: true, value: RETURNS })
      if (channel === 'shell.openExternal') return Promise.resolve({ ok: true, value: undefined })
      if (channel === 'tickets.read') return Promise.resolve({ ok: true, value: { path: `${PROJECT.path}/.scratch/${EPIC}/issues/01-t1.md`, relative: `.scratch/${EPIC}/issues/01-t1.md`, text: '# 01\n' } })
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
  install()
  state.model = modelOf()
  state.path = PROJECT.path
  state.repos = null
  publishArchive(PROJECT.id, EMPTY_ARCHIVE)
  opened.runHistory.mockClear()
  opened.story.mockClear()
  opened.session.mockClear()
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const work = (read: EpicRead = readOf()) => render(<WorkTab projectId={PROJECT.id} read={read} />)
const part = (testId: string) => within(screen.getByTestId(testId))
const text = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/gu, ' ').trim()

// ── the tab in the view ─────────────────────────────────────────────────────

describe('the Work tab in the overview', () => {
  it('opens from the tab list and calls no channel but the list of repositories: no GitHub, no model, no read of returns', async () => {
    publishSessions([session('n1', 'Implement 01', 1, 2000)])
    render(<EpicOverviewView projectId={PROJECT.id} read={readOf()} onBack={() => {}} />)
    calls = []
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: 'Work' }))
      await Promise.resolve()
    })
    const panel = within(screen.getByRole('tabpanel'))
    expect(panel.getByTestId('epic-work-prs')).toBeTruthy()
    expect(panel.getByTestId('epic-work-returns')).toBeTruthy()
    expect(calls.filter((call) => call.channel !== 'checks.repos')).toEqual([])
  })
})

// ── pull requests ───────────────────────────────────────────────────────────

describe('pull requests', () => {
  it('lists the PR of each `PR:` line with its Ticket, linked to the page built from the number and the repository', async () => {
    work()
    const rows = part('epic-work-prs').getAllByRole('listitem')
    expect(rows.map(text)).toEqual(['#412 01 Ticket 1', 'billing#7 02 Ticket 2'])
    const link = within(rows[0]!).getByRole('link', { name: '#412' })
    expect(link.getAttribute('href')).toBe('https://github.com/example/shop/pull/412')
    fireEvent.click(link)
    await waitFor(() => expect(callsOf('shell.openExternal')).toEqual([{ channel: 'shell.openExternal', input: { url: 'https://github.com/example/shop/pull/412' } }]))
    // A PR of another repository than the Project's: no page is guessed for it, it stays text with why.
    expect(within(rows[1]!).queryByRole('link')).toBeNull()
    expect(within(rows[1]!).getByText('billing#7').getAttribute('title')).toMatch(/billing/)
  })

  it('a PR of the repository named by its own `Repo:` line links to that page', async () => {
    work(readOf([facts(1, 'done', { repo: 'shop', pr: 5 })]))
    expect((await part('epic-work-prs').findByRole('link', { name: 'shop#5' })).getAttribute('href')).toBe('https://github.com/example/shop/pull/5')
  })

  // worfy-polish 471: the repository a PR is of is told by its clone, not by the name it has on GitHub.
  describe('in a Project over several repositories', () => {
    // The repositories of a root are kept once answered: every test, and every repeat of one, has a root of its own.
    let roots = 0
    const show = (names: string[], own: string, prs: OverviewTicketFacts['prs'], answered: Promise<void> = Promise.resolve(), repos?: string[]) => {
      state.path = `/repos/several-${(roots += 1)}`
      const clones = names.map((name) => ({ name, path: name === own ? state.path : `/clones/${name}` }))
      state.repos = answered.then(() => clones)
      work(readOf([facts(1, 'done', { prs, ...(repos === undefined ? {} : { repos }) })]))
    }
    const hrefs = () => part('epic-work-prs').queryAllByRole('link').map((link) => link.getAttribute('href'))
    const PAGE = 'https://github.com/example/shop'

    it("the root's own PR is a link when its folder is named otherwise than on GitHub", async () => {
      show(['storefront', 'lib'], 'storefront', [{ repo: 'storefront', number: 5 }, { repo: 'lib', number: 6 }])
      await waitFor(() => expect(hrefs()).toEqual([`${PAGE}/pull/5`]))
    })

    it("a PR of a clone that has the name the root's repository has on GitHub is text, before main answers too", async () => {
      let answer = (): void => undefined
      show(['storefront', 'shop'], 'storefront', [{ repo: 'shop', number: 5 }, { repo: 'storefront', number: 6 }], new Promise((resolve) => (answer = resolve)))
      expect(hrefs()).toEqual([])
      await act(async () => answer())
      await waitFor(() => expect(hrefs()).toEqual([`${PAGE}/pull/6`]))
    })

    // worfy-polish 473: the header does not say which of its repositories the bare one is of.
    it('a bare `PR: #N` of a Ticket with several `Repo:` lines is text that names them; the one with a repository stays a link', async () => {
      show(['shop', 'lib'], 'shop', [{ repo: null, number: 5 }, { repo: 'shop', number: 6 }], undefined, ['shop', 'lib'])
      await waitFor(() => expect(hrefs()).toEqual([`${PAGE}/pull/6`]))
      expect(part('epic-work-prs').getByText('#5').getAttribute('title')).toBe('The page of #5 is not known: it is of one of the repositories shop, lib')
    })

    it('a bare `PR: #N` of a Ticket without a `Repo:` line, and of any Ticket in a Project of one repository, is the root\'s', async () => {
      show(['shop', 'lib'], 'shop', [{ repo: null, number: 5 }])
      await waitFor(() => expect(hrefs()).toEqual([`${PAGE}/pull/5`]))
      cleanup()
      show(['shop'], 'shop', [{ repo: null, number: 5 }], undefined, ['shop', 'lib'])
      await waitFor(() => expect(hrefs()).toEqual([`${PAGE}/pull/5`]))
    })
  })

  it('without the repository page the PR is text, and an Epic without any PR says so', () => {
    state.model = { ...modelOf(), repoUrl: null } as WorkflowModel
    work()
    expect(part('epic-work-prs').queryAllByRole('link')).toEqual([])
    cleanup()
    work(readOf([facts(1, 'open'), facts(2, 'open')]))
    expect(text(screen.getByTestId('epic-work-prs'))).toContain('No pull requests: no Ticket has a PR: line yet.')
  })
})

// ── Sessions ────────────────────────────────────────────────────────────────

describe('Sessions', () => {
  it('are the archived Sessions of the Epic and of its Tickets, newest first, as the frame lists them; a click opens one', () => {
    publishSessions([session('n1', 'Implement 01', 1, 2000), session('n2', 'Plan the Epic', null, 3000), session('n3', 'Review 02', 2, 1000)])
    work()
    const rows = part('epic-work-sessions').getAllByRole('listitem')
    expect(rows.map((row) => within(row).getByRole('button').textContent)).toEqual(['Plan the Epic', 'Implement 01', 'Review 02'])
    fireEvent.click(within(rows[1]!).getByRole('button'))
    expect(opened.session).toHaveBeenCalledWith({ nodeId: 'n1', projectId: PROJECT.id, external: { sessionId: 'n1-session' } })
  })

  it('an Epic without archived Sessions says so', () => {
    work()
    expect(text(screen.getByTestId('epic-work-sessions'))).toContain('No archived Sessions of this Epic.')
  })
})

// ── Run history and Code story ──────────────────────────────────────────────

describe('Run history and Code story', () => {
  it('opens Run history with the Epic filter, and the Code story of the Epic and of a Ticket', async () => {
    work()
    const links = part('epic-work-links')
    fireEvent.click(links.getByRole('button', { name: `Run history of ${EPIC}` }))
    expect(opened.runHistory).toHaveBeenCalledWith(PROJECT.id, undefined, EPIC)
    fireEvent.click(links.getByRole('button', { name: 'Code story of the Epic' }))
    fireEvent.click(links.getByRole('button', { name: 'Code story of 01' }))
    await waitFor(() => expect(opened.story.mock.calls).toEqual([[PROJECT.id, `${EPIC}/story.md`], [PROJECT.id, `${EPIC}/stories/01-t1.md`]]))
  })

  it('says why a Code story did not open, and names an Epic without one', async () => {
    opened.story.mockImplementationOnce(() => Promise.resolve('the file does not fit the format'))
    work()
    fireEvent.click(part('epic-work-links').getByRole('button', { name: 'Code story of the Epic' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The Code story did not open: the file does not fit the format')
    cleanup()
    state.model = modelOf({ stories: false })
    work()
    expect(text(screen.getByTestId('epic-work-links'))).toContain('No Code story yet.')
  })
})

// ── Evidence ────────────────────────────────────────────────────────────────

describe('Evidence', () => {
  it('shows «N of M verified» and the manual items of each Ticket with items; the matrix opens as in the Ticket', async () => {
    work()
    const rows = part('epic-work-evidence').getAllByTestId('epic-work-evidence-ticket')
    expect(rows.map((row) => text(row.querySelector('.w-eo-work__evidence-head')))).toEqual(['01 Ticket 1 1 of 3 verified · 0 of 1 manual verified Show the matrix', '02 Ticket 2 1 of 1 verified Show the matrix'])
    expect(within(rows[0]!).getByText('The owner pays at the till')).toBeTruthy()
    expect(within(rows[0]!).queryByTestId('evidence-matrix')).toBeNull()
    const show = within(rows[0]!).getByRole('button', { name: 'Show the matrix' })
    expect(show.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(show)
    expect(show.getAttribute('aria-expanded')).toBe('true')
    const matrix = await within(rows[0]!).findByTestId('evidence-matrix')
    expect(within(matrix).getByRole('heading').textContent).toBe('Evidence · 1 of 3 verified')
    expect(within(matrix).getAllByTestId('evidence-item')).toHaveLength(3)
    await waitFor(() => expect(callsOf('tickets.read')).toEqual([{ channel: 'tickets.read', input: { projectId: PROJECT.id, epic: EPIC, num: 1, slug: 't1' } }]))
  })

  it('an Epic whose Tickets have no done items says there is no Evidence', () => {
    state.model = modelOf({ evidence: false })
    work()
    expect(text(screen.getByTestId('epic-work-evidence'))).toContain('No Evidence: no Ticket has items in its done section.')
  })
})

// ── returns ─────────────────────────────────────────────────────────────────

describe('returns', () => {
  it('reads the summary only when asked, through the frame channel, and shows what the frame shows', async () => {
    work()
    expect(callsOf('epicReturns.read')).toEqual([])
    fireEvent.click(part('epic-work-returns').getByRole('button', { name: 'Read returns' }))
    await waitFor(() => expect(screen.getAllByTestId('epic-returns-pair')).toHaveLength(1))
    expect(callsOf('epicReturns.read')).toEqual([{ channel: 'epicReturns.read', input: { projectId: PROJECT.id, epic: EPIC } }])
    expect(text(screen.getByTestId('epic-returns-sub'))).toBe('2 returns over 3 Tickets')
    expect(text(screen.getByTestId('epic-returns-pair'))).toContain('Agent review → Implementing')
    // Read again: one more call, never a poll. What was read stays meanwhile (worfy-polish 473).
    fireEvent.click(part('epic-work-returns').getByRole('button', { name: 'Read again' }))
    expect(screen.getAllByTestId('epic-returns-pair')).toHaveLength(1)
    expect(part('epic-work-returns').getByRole('status').textContent).toBe('Reading the paths of 3 Tickets again…')
    await waitFor(() => expect(callsOf('epicReturns.read')).toHaveLength(2))
  })

  it('an Epic without Tickets has no returns to read', () => {
    work(readOf([]))
    expect(part('epic-work-returns').queryByRole('button')).toBeNull()
    expect(text(screen.getByTestId('epic-work-returns'))).toContain('No Tickets: no returns to read.')
  })
})

// ── axe ─────────────────────────────────────────────────────────────────────

describe('axe', () => {
  it('finds no violation on the tab, full and empty', async () => {
    publishSessions([session('n1', 'Implement 01', 1, 2000)])
    const { container } = work()
    expect(await axeViolations(container)).toEqual([])
    cleanup()
    state.model = modelOf({ stories: false, evidence: false })
    const empty = work(readOf([]))
    expect(await axeViolations(empty.container)).toEqual([])
  })
})
