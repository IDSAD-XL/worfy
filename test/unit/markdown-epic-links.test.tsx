// The names of a Project's Epics in the Orchestrator's conversation (worfy-epic-overview ticket 13): the remark plugin of
// src/renderer/markdown/epic-links.ts, which Markdown.tsx runs only with its opt-in prop `epicLinks`, turns the name of
// an Epic of the Project — in prose or as inline code — into a link that opens that Epic's overview, and `<epic>/<NN>`
// into one that opens it on the Tickets tab with Ticket NN open. A word that is not an Epic's name, a code block and the
// text of a link stay as they are. Only the Orchestrator's Transcript turns the plugin on (session/SessionView.tsx);
// another Session's does not.
//
// Against a fake preload: the workflow model, the Epic's read and its Tickets come from it, so the Transcript and the
// overview read through the real renderer clients. Names and texts are invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicRead } from '../../src/shared/ipc/epic'
import { epicOverview, type OverviewTicketFacts, type TicketFile } from '../../src/shared/workflow/epic-overview'
import type { WorkflowModel } from '../../src/shared/workflow/types'
import { EpicOverviewScreen } from '../../src/renderer/epic-overview/EpicOverview'
import { useEpicOverview } from '../../src/renderer/epic-overview/open'
import { TICKETS_PAGE } from '../../src/renderer/epic-overview/TicketsTab'
import { Markdown } from '../../src/renderer/markdown/Markdown'
import { forgetReturnPlaces, useNavigation } from '../../src/renderer/session/navigation'
import { acceptSessionNodeView } from '../../src/renderer/session/node-sessions'
import { acceptAgentEvent } from '../../src/renderer/session/store'
import { SessionPanel } from '../../src/renderer/session/SessionView'
import { Transcript } from '../../src/renderer/session/Transcript'

const PROJECT = 'shop-0a1b2c3d'
const ROOT = '/repos/shop'
const EPIC = 'shop-checkout'
const OTHER = 'shop-receipts'

const MODEL: WorkflowModel = {
  root: ROOT,
  epics: [
    { epic: EPIC, hasSpec: true, hasMap: false, title: 'pay at the till' },
    { epic: OTHER, hasSpec: true, hasMap: false, title: 'print the receipt' },
  ],
  tickets: [],
  error: null,
  branchErrors: [],
}

const SPEC = `# ${EPIC}: pay at the till

Status: accepted by the owner 2026-12-04

## Waves

| Wave | Tickets | What |
|---|---|---|
| 1 | 1, 2 | the till |
| 2 | 3 | the receipt |
`

const facts = (num: number, state: OverviewTicketFacts['state']): OverviewTicketFacts => ({
  epic: EPIC,
  num,
  slug: `t${num}`,
  title: `0${num} — Ticket ${num}`,
  state,
  blockedRaw: '—',
  blockedNums: [],
  blockedParsed: true,
})

const FILES: TicketFile[] = [
  { name: '01-t1.md', text: '# 01\n\nStatus: done\n\n## Result\n\nThe till takes cards.\n', committedAt: '2026-12-05T10:00:00Z' },
  { name: '02-t2.md', text: '# 02\n\nStatus: claimed\n' },
  { name: '03-t3.md', text: '# 03\n\nStatus: open\n' },
]

const READ: EpicRead = {
  overview: epicOverview({
    source: { mode: 'full', sha: 'abc1234def5678' },
    epic: { epic: EPIC, hasSpec: true, hasMap: false, title: 'pay at the till', acceptedAt: '2026-12-04' },
    tickets: [facts(1, 'done'), facts(2, 'work'), facts(3, 'open')],
    spec: SPEC,
    ticketFiles: FILES,
  }),
  spec: SPEC,
  specFile: null,
  materials: [],
  edits: [],
}

// ── the fake preload ──────────────────────────────────────────────────────────

let answers: Record<string, (input: unknown) => unknown>
const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, (payload: unknown) => void>()

beforeEach(() => {
  asked.length = 0
  handlers.clear()
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'shop', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'workflow.open': () => MODEL,
    'workflow.close': () => ({ closed: true }),
    'epic.read': () => READ,
    'epic.watch': () => ({ watching: true }),
    'epic.unwatch': () => ({ closed: true }),
    'tickets.read': (input) => {
      const { num, slug } = input as { num: number; slug: string }
      return { path: `${ROOT}/.scratch/${EPIC}/issues/0${num}-${slug}.md`, relative: `.scratch/${EPIC}/issues/0${num}-${slug}.md`, text: `# Ticket ${num}\n\nThe whole text of Ticket ${num}.\n` }
    },
    'sessions.views': () => ({ views: [] }),
    'layout.get': () => ({ projectId: PROJECT, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'orchestrator.view': () => ({ view: null }),
    'claudeHome.sessions': () => ({ live: [], history: [] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'agent.controls': () => ({ settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false }, quietSince: null }),
    'agent.maskingTable': () => ({ values: {} }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, handler)
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  forgetReturnPlaces()
  useNavigation.setState({ view: 'session' })
  useEpicOverview.setState({ projectId: null, epic: null, opened: 0 })
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () => act(async () => new Promise((done) => setTimeout(done, 0)))
const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: `m-${text}`, parentToolUseId: null, synthetic: false })
const epicLinks = (root: ParentNode = document) => [...root.querySelectorAll<HTMLAnchorElement>('a[data-epic]')]
const linkTexts = (root: ParentNode = document) => epicLinks(root).map((link) => link.textContent)

// ── the plugin, through Markdown's opt-in prop ───────────────────────────────

describe('Markdown with `epicLinks`', () => {
  const EPICS: ReadonlySet<string> = new Set([EPIC, OTHER])
  const show = (text: string) => {
    const open = vi.fn()
    const { container } = render(<Markdown text={text} breaks epicLinks={{ epics: EPICS, open }} />)
    return { container, open }
  }

  it('makes the name of an Epic in prose and in inline code a link, and `<epic>/<NN>` a link to its Ticket NN', () => {
    const { container, open } = show(`Wave 2 of ${EPIC} is next; \`${OTHER}\` waits. Then ${EPIC}/02.`)
    expect(linkTexts(container)).toEqual([EPIC, OTHER, `${EPIC}/02`])
    // The inline code keeps its look inside the link.
    expect(epicLinks(container)[1]?.querySelector('code')?.textContent).toBe(OTHER)
    fireEvent.click(epicLinks(container)[0]!)
    fireEvent.click(epicLinks(container)[1]!)
    fireEvent.click(epicLinks(container)[2]!)
    expect(open.mock.calls).toEqual([
      [EPIC, null],
      [OTHER, null],
      [EPIC, 2],
    ])
    // Clicking leaves the window where it is: the link is no address.
    expect(container.textContent).toBe(`Wave 2 of ${EPIC} is next; ${OTHER} waits. Then ${EPIC}/02.`)
  })

  it('finds the name at the edges of the text and before punctuation', () => {
    const { container } = show(`${EPIC}, (${OTHER}). ${EPIC}/3: done`)
    expect(linkTexts(container)).toEqual([EPIC, OTHER, `${EPIC}/3`])
  })

  it('leaves alone a name that is no Epic of the Project, a longer word, a path and a file name', () => {
    const { container } = show(`shop-refunds, ${EPIC}-v2, pre-${EPIC}, .scratch/${EPIC}/spec.md, docs/${EPIC}, ${EPIC}.md, ${EPIC}/src and \`${EPIC} wave\``)
    expect(epicLinks(container)).toEqual([])
    expect(container.querySelectorAll('a')).toHaveLength(0)
  })

  it('leaves a code block and the text of a link as they are', () => {
    const { container } = show(`\`\`\`\n${EPIC}/02\n\`\`\`\n\n[${EPIC}](https://example.com/notes) and https://example.com/${EPIC}`)
    expect(epicLinks(container)).toEqual([])
    expect(container.querySelector('pre')?.textContent).toContain(`${EPIC}/02`)
    expect([...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['https://example.com/notes', `https://example.com/${EPIC}`])
  })

  it('is off without the prop: the name stays text', () => {
    const { container } = render(<Markdown text={`Wave 2 of ${EPIC} is next, then ${EPIC}/02.`} breaks />)
    expect(epicLinks(container)).toEqual([])
    expect(container.querySelectorAll('a')).toHaveLength(0)
  })
})

// ── the Orchestrator's Transcript ─────────────────────────────────────────────

describe("the Orchestrator's answer", () => {
  it('names an Epic of the Project as a link, and a click opens the overview of that Epic over the Session view', async () => {
    render(<Transcript events={[says(`Next: Wave 2 of ${EPIC}.`)]} projectId={PROJECT} epicLinks />)
    await waitFor(() => expect(linkTexts()).toEqual([EPIC]))
    fireEvent.click(epicLinks()[0]!)
    expect(useEpicOverview.getState()).toMatchObject({ projectId: PROJECT, epic: EPIC, ticket: null, opened: 1 })
    expect(useNavigation.getState().view).toBe('epic-overview')
  })

  it('opens `<epic>/<NN>` on the Tickets tab with Ticket NN open', async () => {
    render(<Transcript events={[says(`${EPIC}/02 is in review.`)]} projectId={PROJECT} epicLinks />)
    await waitFor(() => expect(linkTexts()).toEqual([`${EPIC}/02`]))
    fireEvent.click(epicLinks()[0]!)
    cleanup()
    render(<EpicOverviewScreen activeProjectId={PROJECT} />)
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Tickets' }).getAttribute('aria-selected')).toBe('true'))
    const rows = screen.getAllByTestId('epic-overview-ticket')
    const toggle = (num: number) => within(rows.find((row) => row.dataset.num === String(num))!).getByTestId('epic-overview-ticket-toggle')
    expect(toggle(2).getAttribute('aria-expanded')).toBe('true')
    expect(toggle(1).getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => expect(screen.getByText('The whole text of Ticket 2.')).toBeTruthy())
  })

  it('in an Epic drawn in parts, `<epic>/<NN>` past the first part draws the list up to Ticket NN and opens it', async () => {
    // An Epic of 30 Tickets, the Tickets tab drawing them in parts of TICKETS_PAGE: an engine with IntersectionObserver.
    const MANY = 30
    expect(TICKETS_PAGE).toBeLessThan(25)
    answers['epic.read'] = () => ({
      ...READ,
      spec: null,
      overview: epicOverview({
        source: { mode: 'full', sha: 'abc1234def5678' },
        epic: { epic: EPIC, hasSpec: false, hasMap: false, title: null, acceptedAt: null },
        tickets: Array.from({ length: MANY }, (_, at) => facts(at + 1, 'open')),
        spec: null,
        ticketFiles: Array.from({ length: MANY }, (_, at) => ({ name: `${String(at + 1).padStart(2, '0')}-t${at + 1}.md`, text: `# ${at + 1}\n\nStatus: open\n` })),
      }),
    })
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    try {
      render(<Transcript events={[says(`${EPIC}/25 is next.`)]} projectId={PROJECT} epicLinks />)
      await waitFor(() => expect(linkTexts()).toEqual([`${EPIC}/25`]))
      fireEvent.click(epicLinks()[0]!)
      cleanup()
      render(<EpicOverviewScreen activeProjectId={PROJECT} />)
      await waitFor(() => expect(screen.getByRole('tab', { name: 'Tickets' }).getAttribute('aria-selected')).toBe('true'))
      const rows = screen.getAllByTestId('epic-overview-ticket')
      // Drawn in parts: up to Ticket 25, not the whole Epic.
      expect(rows.map((row) => Number(row.dataset.num))).toEqual(Array.from({ length: 25 }, (_, at) => at + 1))
      expect(within(rows.at(-1)!).getByTestId('epic-overview-ticket-toggle').getAttribute('aria-expanded')).toBe('true')
      await waitFor(() => expect(screen.getByText('The whole text of Ticket 25.')).toBeTruthy())
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('opened without a Ticket, the overview starts on its Overview tab with every Ticket closed', async () => {
    render(<Transcript events={[says(`See ${EPIC}.`)]} projectId={PROJECT} epicLinks />)
    await waitFor(() => expect(linkTexts()).toEqual([EPIC]))
    fireEvent.click(epicLinks()[0]!)
    cleanup()
    render(<EpicOverviewScreen activeProjectId={PROJECT} />)
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true'))
  })

  it('in a Transcript without `epicLinks` the names stay text', async () => {
    render(<Transcript events={[says(`Next: Wave 2 of ${EPIC}, then ${EPIC}/02.`)]} projectId={PROJECT} />)
    await settle()
    expect(screen.getByText(`Next: Wave 2 of ${EPIC}, then ${EPIC}/02.`)).toBeTruthy()
    expect(epicLinks()).toEqual([])
    expect(asked.some((call) => call.channel === 'workflow.open')).toBe(false)
  })
})

// ── which Session view turns it on ────────────────────────────────────────────

describe('the Session view', () => {
  it("turns the plugin on in the Orchestrator's conversation", async () => {
    answers['orchestrator.view'] = () => ({ view: { projectId: PROJECT, nodeId: 'orch', sessionId: 'sdk-1', state: 'idle', error: null, model: 'claude-opus-5-5', costUsd: 0, statusBlock: null, version: 1 } })
    render(<SessionPanel projectId={PROJECT} projectName="shop" nodeId="orch" blocks={[]} />)
    await settle()
    act(() => acceptAgentEvent({ sessionId: 'sdk-1', event: says(`Next: ${EPIC}/02.`) }))
    await waitFor(() => expect(linkTexts()).toEqual([`${EPIC}/02`]))
  })

  it('leaves it off in the conversation of another Session', async () => {
    // The Node's view as main sends it: the store asks `sessions.views` once per Project, and an earlier test asked.
    acceptSessionNodeView({ projectId: PROJECT, nodeId: 'node-1', vendor: 'claude', sessionId: 'pending-2', sdkSessionId: null, state: 'idle', error: null, cwd: ROOT, model: null, version: 1 })
    answers['layout.get'] = () => ({ projectId: PROJECT, layout: { nodes: [{ id: 'node-1', kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data: { origin: 'worfy', vendor: 'claude' } }], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
    render(<SessionPanel projectId={PROJECT} projectName="shop" nodeId="node-1" blocks={[]} />)
    await settle()
    act(() => acceptAgentEvent({ sessionId: 'pending-2', event: says(`Next: ${EPIC}/02.`) }))
    await waitFor(() => expect(screen.getAllByText(`Next: ${EPIC}/02.`).length).toBeGreaterThan(0))
    expect(epicLinks()).toEqual([])
  })
})
