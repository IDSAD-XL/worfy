// The Epic overview (worfy-epic-overview ticket 05, Seam 4 of its spec; src/renderer/epic-overview/): the view over the
// whole main area with its header, the tabs Overview and Spec, the table of contents and the header lines of the spec,
// the parts an Epic does not have named, axe; and its entries — a double click on the Epic frame, the sidebar row, the
// Project panel's In work and the Command palette's «Open epic overview», for an open and a closed Epic. Esc and
// «Back» go back where it was opened from.
//
// The model is the real pure function of ticket 02 over fixture files; main's channel `epic.read` is a fake preload
// that answers with it, so the view reads and watches through the real renderer client.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicMaterial, EpicRead } from '../../src/shared/ipc/epic'
import type { Layout } from '../../src/shared/layout/types'
import { epicOverview, type OverviewSource } from '../../src/shared/workflow/epic-overview'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { axeViolations } from './jsdom-axe'

const state = vi.hoisted(() => ({ model: undefined as WorkflowModel | undefined, project: undefined as unknown }))

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => null,
  activeProject: () => state.project,
}))
vi.mock('../../src/renderer/workflow/useWorkflow', () => ({ useWorkflow: () => ({ model: state.model, error: undefined }) }))
vi.mock('../../src/renderer/canvas/sources/epics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/canvas/sources/epics')>()),
  focusEpic: vi.fn(),
}))

import { buildEpicNodes, epicNodeId } from '../../src/renderer/canvas/sources/epics'
import EpicFrameNode from '../../src/renderer/canvas/nodes/EpicFrameNode'
import type { CanvasFlowNode, CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import { EpicOverviewScreen, EpicOverviewView } from '../../src/renderer/epic-overview/EpicOverview'
import { openEpicOverview, useEpicOverview } from '../../src/renderer/epic-overview/open'
import { fileLinkOf } from '../../src/renderer/epic-overview/spec-text'
import { buildCommands, type CommandContext } from '../../src/renderer/palette/commands'
import { InWorkList } from '../../src/renderer/project-panel/InWork'
import { forgetReturnPlaces, setView, useNavigation } from '../../src/renderer/session/navigation'
import EpicsSection from '../../src/renderer/shell/sidebar/EpicsSection'

const PROJECT = { id: 'shop-0a1b2c3d', name: 'shop', path: '/repos/shop', branch: 'main' }
const EPIC = 'shop-checkout'
const FOLDER = `/repos/shop/.scratch/${EPIC}`

const SPEC = `# ${EPIC}: pay at the till

Status: accepted by the owner 2026-12-04
Critic: [the review](../../docs/product/critic/shop-2026-12-04.md) — Split
Source: [the draft](../../docs/product/drafts/shop.md), owner decisions
  of the same day.

Words:

- **Till** — the counter where one pays.

## Problem

See [the note](notes/research.md) and [an old page](../../../elsewhere/old.md).

## Decision

One till per shop.

## Waves

| Wave | Tickets | What |
|---|---|---|
| 1 | 1, 2 | the till |
| 2 | 3 | the receipt |
`

const ticketFacts = (num: number, state: Ticket['state'], blockedNums: number[] = []) => ({
  epic: EPIC,
  num,
  slug: `t${num}`,
  title: `0${num} — Ticket ${num}`,
  state,
  blockedRaw: blockedNums.length ? blockedNums.join(', ') : '—',
  blockedNums,
  blockedParsed: true,
})

const ticketFiles = [
  { name: '01-t1.md', text: '# 01\n\nStatus: done\n\n## Result\n\nThe till takes cards.\n', committedAt: '2026-12-05T10:00:00Z', mtime: '2026-12-06T10:00:00Z' },
  { name: '02-t2.md', text: '# 02\n\nStatus: claimed\n', committedAt: null, mtime: null },
  { name: '03-t3.md', text: '# 03\n\nStatus: open\n', committedAt: null, mtime: null },
]

const material = (over: Partial<EpicMaterial> & Pick<EpicMaterial, 'kind' | 'shown' | 'refs'>): EpicMaterial => ({ path: null, from: ['spec.md'], found: true, ...over })

const MATERIALS: EpicMaterial[] = [
  material({ kind: 'critic', path: '/repos/shop/docs/product/critic/shop-2026-12-04.md', shown: 'docs/product/critic/shop-2026-12-04.md', refs: ['../../docs/product/critic/shop-2026-12-04.md'] }),
  material({ kind: 'draft', path: '/repos/shop/docs/product/drafts/shop.md', shown: 'docs/product/drafts/shop.md', refs: ['../../docs/product/drafts/shop.md'] }),
  material({ kind: 'note', path: `${FOLDER}/notes/research.md`, shown: `.scratch/${EPIC}/notes/research.md`, refs: ['notes/research.md'] }),
  material({ kind: 'note', shown: '../../../elsewhere/old.md', refs: ['../../../elsewhere/old.md'], found: false }),
]

function readOf(options: { source?: OverviewSource; spec?: string | null; accepted?: string | null; tickets?: ReturnType<typeof ticketFacts>[] } = {}): EpicRead {
  const spec = options.spec === undefined ? SPEC : options.spec
  const overview = epicOverview({
    source: options.source ?? { mode: 'full', sha: 'abc1234def5678' },
    epic: { epic: EPIC, hasSpec: spec !== null, hasMap: false, title: spec === null ? null : 'pay at the till', acceptedAt: spec === null ? null : options.accepted === undefined ? '2026-12-04' : options.accepted },
    tickets: options.tickets ?? [ticketFacts(1, 'done'), ticketFacts(2, 'work', [1]), ticketFacts(3, 'open', [1])],
    spec,
    ticketFiles,
  })
  // specFile and edits: what the editor of ticket 12 will need (ticket 10); this view does not read them.
  return { overview, spec, specFile: null, materials: spec === null ? [] : MATERIALS, edits: [] }
}

// ── the fake preload: epic.read answers with `answer`, every call is kept ──

let answer: EpicRead = readOf()
let calls: { channel: string; input: unknown }[] = []
let listeners = new Map<number, { channel: string; handler: (payload: unknown) => void }>()

function install(): void {
  let next = 1
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      if (channel === 'epic.read') return Promise.resolve({ ok: true, value: answer })
      if (channel === 'epic.watch') return Promise.resolve({ ok: true, value: { watching: true } })
      if (channel === 'epic.unwatch') return Promise.resolve({ ok: true, value: { closed: true } })
      if (channel === 'shell.openInEditor') return Promise.resolve({ ok: true, value: { path: (input as { path: string }).path, outcome: 'opened' } })
      if (channel === 'appSettings.get')
        return Promise.resolve({ ok: true, value: { interfaceScale: 1, sidebar: { collapsed: {}, visible: { normal: true, focus: true } }, autoCompactWindow: { orchestrator: 400_000, other: 500_000 }, memoryIndicator: true, revision: 1 } })
      return Promise.resolve({ ok: false, error: `no ${channel} here` })
    },
    on: (channel, handler) => {
      const id = next++
      listeners.set(id, { channel, handler })
      return id
    },
    off: (id) => void listeners.delete(id),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

const callsOf = (channel: string) => calls.filter((call) => call.channel === channel)

beforeEach(() => {
  answer = readOf()
  calls = []
  listeners = new Map()
  install()
  forgetReturnPlaces()
  useNavigation.setState({ view: 'canvas' })
  useEpicOverview.setState({ projectId: null, epic: null, opened: 0 })
  state.project = PROJECT
  state.model = undefined
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** A key on the focused element; Base UI moves the focus in a microtask (test/unit/kit-groups.test.tsx). */
const press = async (key: string): Promise<void> => {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key })
    await Promise.resolve()
  })
}

const view = (read: EpicRead = answer) => render(<EpicOverviewView projectId={PROJECT.id} read={read} onBack={() => {}} />)
const header = () => screen.getByTestId('epic-overview-header')

// ── the header ──────────────────────────────────────────────────────────────

describe('the header', () => {
  it('in Full mode: the tag Epic, the name, the title, the stage, the progress, «Spec accepted <date>» and the commit of main', () => {
    view()
    const head = within(header())
    expect(head.getByText('Epic')).toBeTruthy()
    expect(head.getByText(EPIC)).toBeTruthy()
    expect(head.getByRole('heading', { level: 1 }).textContent).toBe('pay at the till')
    expect(head.getByTestId('epic-overview-stage').textContent).toBe('/implement')
    expect(head.getByTestId('epic-overview-progress').textContent).toBe('1 of 3 done')
    expect(head.getByRole('img', { name: '1 of 3 Tickets done' })).toBeTruthy()
    expect(head.getByTestId('epic-overview-accepted').textContent).toBe('Spec accepted 2026-12-04')
    expect(head.getByTestId('epic-overview-source').textContent).toBe('read from main · abc1234')
  })

  it('in Silent mode the source line says the Workflow folder', () => {
    view(readOf({ source: { mode: 'silent' } }))
    expect(within(header()).getByTestId('epic-overview-source').textContent).toBe('Workflow folder')
  })

  it.each([
    ['a commit of main', { mode: 'full', sha: 'abc1234def5678' }, 'read from main · abc1234', 'Read from one commit of the main branch (ADR-0107): no GitHub call, no model'],
    ['the Project folder', { mode: 'full', sha: null }, 'read from the Project folder', 'Read from the Project folder on disk: the main branch did not resolve; no GitHub call, no model'],
    ['the Workflow folder', { mode: 'silent' }, 'Workflow folder', 'Read from the Workflow folder on disk (Silent mode): no GitHub call, no model'],
  ] as const)('the source line and its title agree when the Epic is read from %s', (_, source, label, title) => {
    view(readOf({ source }))
    const line = within(header()).getByTestId('epic-overview-source')
    expect(line.textContent).toBe(label)
    expect(line.getAttribute('title')).toBe(title)
  })

  it('names what is missing: a spec not accepted yet, an Epic without spec.md and without Tickets', () => {
    view(readOf({ accepted: null }))
    expect(within(header()).getByTestId('epic-overview-accepted').textContent).toBe('Spec not accepted yet')
    cleanup()
    view(readOf({ spec: null, tickets: [] }))
    const head = within(header())
    expect(head.getByRole('heading', { level: 1 }).textContent).toBe(EPIC)
    expect(head.getByTestId('epic-overview-accepted').textContent).toBe('No spec.md')
    expect(head.getByTestId('epic-overview-progress').textContent).toBe('No Tickets yet')
  })
})

// ── the tabs ────────────────────────────────────────────────────────────────

describe('the tabs', () => {
  it('are the five tabs of the kit, walked with the arrow keys, each filled by its ticket', async () => {
    view()
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Overview', 'Spec', 'Tickets', 'Materials', 'Work'])
    expect(screen.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true')
    act(() => tabs[0]!.focus())
    await press('ArrowRight')
    expect(screen.getByRole('tab', { name: 'Spec' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').textContent).toContain('One till per shop.')
    // The Tickets tab is ticket 06's (test/unit/epic-overview-tickets.test.tsx).
    await press('ArrowRight')
    expect(screen.getByRole('tab', { name: 'Tickets' }).getAttribute('aria-selected')).toBe('true')
    // The Materials tab is ticket 07's (test/unit/epic-overview-materials.test.tsx).
    await press('ArrowRight')
    expect(screen.getByRole('tab', { name: 'Materials' }).getAttribute('aria-selected')).toBe('true')
    expect(within(screen.getByRole('tabpanel')).getByTestId('epic-overview-materials')).toBeTruthy()
    // Work is filled (ticket 09, test/unit/epic-overview-work.test.tsx).
    await press('ArrowRight')
    expect(within(screen.getByRole('tabpanel')).getByTestId('epic-overview-work')).toBeTruthy()
  })

  it('Overview: the progress by wave, the next Ticket, the latest results, and the summaries of the spec, the materials and the work', () => {
    view()
    const panel = within(screen.getByRole('tabpanel'))
    const waves = panel.getAllByTestId('epic-overview-wave')
    expect(waves.map((wave) => wave.getAttribute('aria-label'))).toEqual(['Wave 1: 1 of 2 done', 'Wave 2: 0 of 1 done'])
    expect(panel.getByTestId('epic-overview-next').textContent).toBe('Next: 03 Ticket 3')
    const results = panel.getAllByTestId('epic-overview-result')
    expect(results).toHaveLength(1)
    expect(results[0]!.textContent).toContain('The till takes cards.')
    expect(panel.getByTestId('epic-overview-spec-summary').textContent).toContain('3 sections')
    expect(panel.getByTestId('epic-overview-materials-summary').textContent).toContain('1 not found')
    fireEvent.click(panel.getByRole('button', { name: 'Read the spec' }))
    expect(screen.getByRole('tab', { name: 'Spec' }).getAttribute('aria-selected')).toBe('true')
  })

  it('Overview: «Results» in the Work summary counts the Tickets with a result, not all Tickets', () => {
    /** The value right after the term «Results» in the Work summary. */
    const resultsValue = () => {
      const term = within(screen.getByTestId('epic-overview-work-summary')).getByText('Results')
      return term.nextElementSibling?.textContent
    }
    // Three Tickets, a Result section only in the first one.
    view()
    expect(resultsValue()).toBe('1')
    cleanup()
    view(readOf({ tickets: [] }))
    expect(resultsValue()).toBe('none yet')
  })

  it('Overview of an Epic with nothing yet names each empty part', () => {
    view(readOf({ spec: null, tickets: [] }))
    const panel = within(screen.getByRole('tabpanel'))
    expect(panel.getByText('No Tickets yet.')).toBeTruthy()
    expect(panel.getByText('No Ticket has a result yet.')).toBeTruthy()
    expect(panel.getByTestId('epic-overview-spec-summary').textContent).toContain('No spec.md')
    expect(panel.getByTestId('epic-overview-materials-summary').textContent).toContain('No materials')
  })
})

// ── the Spec tab ────────────────────────────────────────────────────────────

const openSpec = () => fireEvent.click(screen.getByRole('tab', { name: 'Spec' }))

describe('the Spec tab', () => {
  it('lists the sections as links; a link brings its section into view and puts the focus on its heading', () => {
    view()
    openSpec()
    const toc = within(screen.getByRole('navigation', { name: 'Sections of the spec' }))
    const links = toc.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Problem', 'Decision', 'Waves'])
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    fireEvent.click(links[1]!)
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.textContent).toBe('Decision')
    expect(scrolled).toHaveBeenCalled()
  })

  it('shows the header lines of the spec as a table, and not again in the text', () => {
    view()
    openSpec()
    const table = screen.getByRole('table', { name: 'Spec header' })
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => [within(row).getByRole('rowheader').textContent, within(row).getByRole('cell').textContent])
    expect(rows).toEqual([
      ['Status', 'accepted by the owner 2026-12-04'],
      ['Critic', 'the review — Split'],
      ['Source', 'the draft, owner decisions of the same day.'],
    ])
    const text = screen.getByTestId('epic-overview-spec-text')
    expect(text.textContent).not.toContain('accepted by the owner')
    expect(text.textContent).toContain('the counter where one pays')
  })

  it('an Epic without spec.md says so', () => {
    view(readOf({ spec: null }))
    openSpec()
    expect(within(screen.getByRole('tabpanel')).getByText('This Epic has no spec.md.')).toBeTruthy()
  })

  it('opens a link the channel found by its path, and shows one it did not find as «not found», not as a link', async () => {
    view()
    openSpec()
    const text = within(screen.getByTestId('epic-overview-spec-text'))
    fireEvent.click(text.getByRole('link', { name: 'the note' }))
    await waitFor(() => expect(callsOf('shell.openInEditor')).toEqual([{ channel: 'shell.openInEditor', input: { projectId: PROJECT.id, path: `${FOLDER}/notes/research.md` } }]))
    expect(text.queryByRole('link', { name: 'an old page' })).toBeNull()
    expect(text.getByText('an old page').getAttribute('title')).toBe('Not found: ../../../elsewhere/old.md')
    expect(text.getByText('(not found)')).toBeTruthy()
  })
})

describe('axe', () => {
  it('finds no violation on the Overview and the Spec tabs', async () => {
    const { container } = view()
    expect(await axeViolations(container)).toEqual([])
    openSpec()
    expect(await axeViolations(container)).toEqual([])
  })
})

// ── the screen: reading, Esc, «Back», focus ──────────────────────────────────

describe('the screen', () => {
  it('reads the Epic through epic.read, watches it while open, and puts the focus on its heading', async () => {
    setView('session')
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    expect(useNavigation.getState().view).toBe('epic-overview')
    const heading = await screen.findByRole('heading', { level: 1, name: 'pay at the till' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    expect(callsOf('epic.read')[0]!.input).toEqual({ projectId: PROJECT.id, epic: EPIC })
    await waitFor(() => expect(callsOf('epic.watch')).toHaveLength(1))

    // main says a file changed: read again.
    answer = readOf({ accepted: null })
    const changed = [...listeners.values()].find((each) => each.channel === 'epic.changed')!
    act(() => changed.handler({ projectId: PROJECT.id, epic: EPIC }))
    await waitFor(() => expect(screen.getByTestId('epic-overview-accepted').textContent).toBe('Spec not accepted yet'))
  })

  it('Esc goes back to the view it was opened from, and the watch ends', async () => {
    setView('session')
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    await screen.findByRole('heading', { level: 1, name: 'pay at the till' })
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(useNavigation.getState().view).toBe('session')
    await waitFor(() => expect(callsOf('epic.unwatch')).toHaveLength(1))
  })

  it('«Back» goes back too; from the palette it goes to the Canvas', async () => {
    setView('pipeline')
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC, 'outside'))
    await screen.findByRole('heading', { level: 1, name: 'pay at the till' })
    fireEvent.click(screen.getByRole('button', { name: /^Back/ }))
    expect(useNavigation.getState().view).toBe('canvas')
  })

  it('says why when the Epic could not be read', async () => {
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = (channel) =>
      Promise.resolve(channel === 'epic.read' ? { ok: false, error: 'no such Epic' } : { ok: true, value: { watching: true } })
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    expect((await screen.findByRole('alert')).textContent).toMatch(/^The overview of shop-checkout could not be read/)
  })

  it('shows its outlines until the Epic is read, and again after Retry (worfy-polish ticket 622)', async () => {
    const pending: ((result: IpcResult<EpicRead>) => void)[] = []
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = ((channel: string) =>
      channel === 'epic.read' ? new Promise((resolve) => pending.push(resolve)) : Promise.resolve({ ok: true, value: { watching: true } })) as WorfyBridge['invoke']
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    await waitFor(() => expect(pending).toHaveLength(1))
    expect(screen.getByTestId('epic-overview-reading')).toBeTruthy()
    // Nothing is said of the spec or of the Tickets of an Epic nobody has read.
    expect(screen.queryByRole('tab')).toBeNull()
    await act(async () => pending[0]!({ ok: false, error: 'the disk is full' }))
    expect(screen.queryByTestId('epic-overview-reading')).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('the disk is full')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(pending).toHaveLength(2))
    expect(screen.getByTestId('epic-overview-reading')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => pending[1]!({ ok: true, value: answer }))
    expect(screen.queryByTestId('epic-overview-reading')).toBeNull()
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(0)
  })

  it('a later read that fails leaves the overview and its tab, with the reason in a line over it; the next good read takes the line away (worfy-polish 541)', async () => {
    let failing = false
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const answerOf = bridge.invoke
    bridge.invoke = (channel, input) => (channel === 'epic.read' && failing ? Promise.resolve({ ok: false, error: 'the workflow is not read yet' }) : answerOf(channel, input))
    const change = async () => {
      const changed = [...listeners.values()].find((each) => each.channel === 'epic.changed')!
      await act(async () => changed.handler({ projectId: PROJECT.id, epic: EPIC }))
    }
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    fireEvent.click(await screen.findByRole('tab', { name: 'Spec' }))
    const tab = () => screen.getByRole('tab', { name: 'Spec' })
    const kept = tab()
    failing = true
    await change()
    expect(screen.getByTestId('epic-overview-stale').textContent).toMatch(/^The overview of shop-checkout could not be read again: .*the workflow is not read yet/)
    await change()
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(tab()).toBe(kept)
    expect(tab().getAttribute('aria-selected')).toBe('true')
    failing = false
    await change()
    expect(screen.queryByTestId('epic-overview-stale')).toBeNull()
    expect(tab().getAttribute('aria-selected')).toBe('true')
    // Another opening is not shown what this one read: it says why it could not be read.
    failing = true
    act(() => openEpicOverview(PROJECT.id, 'shop-search'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/^The overview of shop-search could not be read:/)
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('another Project picked while the overview is open: the Canvas shows, and the watch of the old Epic ends', async () => {
    setView('session')
    const { rerender } = render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    await screen.findByRole('heading', { level: 1, name: 'pay at the till' })
    await waitFor(() => expect(callsOf('epic.watch')).toHaveLength(1))
    rerender(<EpicOverviewScreen activeProjectId="other-0000ffff" />)
    expect(useNavigation.getState().view).toBe('canvas')
    await waitFor(() => expect(callsOf('epic.unwatch')).toEqual([{ channel: 'epic.unwatch', input: { projectId: PROJECT.id, epic: EPIC } }]))
  })

  it('an older read that answers after a newer one does not replace it on screen', async () => {
    // Each epic.read waits until the test answers it, so the two reads can answer in the reverse order.
    const pending: ((read: EpicRead) => void)[] = []
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const answerOf = bridge.invoke
    bridge.invoke = (channel, input) => {
      if (channel !== 'epic.read') return answerOf(channel, input)
      calls.push({ channel, input })
      return new Promise((resolve) => pending.push((read) => resolve({ ok: true, value: read })))
    }
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => openEpicOverview(PROJECT.id, EPIC))
    await waitFor(() => expect(pending).toHaveLength(1))
    const changed = [...listeners.values()].find((each) => each.channel === 'epic.changed')!
    act(() => changed.handler({ projectId: PROJECT.id, epic: EPIC }))
    expect(pending).toHaveLength(2)
    // The newer read answers first: the spec is no longer accepted.
    await act(async () => pending[1]!(readOf({ accepted: null })))
    expect(screen.getByTestId('epic-overview-accepted').textContent).toBe('Spec not accepted yet')
    // The older one answers last, with what was true before: it is dropped.
    await act(async () => pending[0]!(readOf()))
    expect(screen.getByTestId('epic-overview-accepted').textContent).toBe('Spec not accepted yet')
  })
})

// ── where a file link leads (spec-text.ts fileLinkOf) ────────────────────────

describe('a file link of a text of the Epic', () => {
  const at = (path: string) => `${FOLDER}/${path}`
  // spec.md links `notes.md` and issues/01-a.md links `../notes.md`: both are <epic>/notes.md. issues/01-a.md also links
  // `notes.md`, which is <epic>/issues/notes.md, a file the channel did not find.
  const materials: EpicMaterial[] = [
    material({ kind: 'note', path: at('notes.md'), shown: `.scratch/${EPIC}/notes.md`, refs: ['notes.md', '../notes.md'], from: ['spec.md', 'issues/01-a.md'] }),
    material({ kind: 'note', path: at('issues/notes.md'), shown: `.scratch/${EPIC}/issues/notes.md`, refs: ['notes.md'], from: ['issues/01-a.md'], found: false }),
    material({ kind: 'draft', path: '/repos/shop/docs/product/drafts/shop.md', shown: 'docs/product/drafts/shop.md', refs: ['../../docs/product/drafts/shop.md'] }),
  ]

  it('is resolved from the folder of the file it is in, not matched against every name the material has', () => {
    expect(fileLinkOf(materials, EPIC, 'spec.md')('notes.md')).toBe(at('notes.md'))
    expect(fileLinkOf(materials, EPIC, 'issues/01-a.md')('../notes.md')).toBe(at('notes.md'))
    expect(fileLinkOf(materials, EPIC, 'issues/01-a.md')('notes.md')).toBeNull()
    expect(fileLinkOf(materials, EPIC, 'spec.md')('../../docs/product/drafts/shop.md#why')).toBe('/repos/shop/docs/product/drafts/shop.md')
    // A link the file does not have is not found, whatever other file has it.
    expect(fileLinkOf(materials, EPIC, 'spec.md')('../notes.md')).toBeNull()
  })

  it('with a place in the file opens the file (worfy-polish ticket 605)', () => {
    for (const place of [':42', ':42:7', ':42-50', ':42#why']) expect(fileLinkOf(materials, EPIC, 'spec.md')(`notes.md${place}`), place).toBe(at('notes.md'))
    expect(fileLinkOf(materials, EPIC, 'issues/01-a.md')('../notes.md:42')).toBe(at('notes.md'))
    expect(fileLinkOf(materials, EPIC, 'spec.md')('notes.md:x')).toBeNull()
  })

  it('holds for the paths of Windows', () => {
    const win = materials.map((each) => ({ ...each, path: each.path === null ? null : `C:${each.path.replaceAll('/', '\\')}` }))
    expect(fileLinkOf(win, EPIC, 'issues/01-a.md')('../notes.md')).toBe(`C:${at('notes.md').replaceAll('/', '\\')}`)
    expect(fileLinkOf(win, EPIC, 'issues/01-a.md')('notes.md')).toBeNull()
  })
})

// ── the entries ─────────────────────────────────────────────────────────────

const workflowTicket = (num: number, ticketState: Ticket['state'], epic = EPIC): Ticket => ({
  epic,
  num,
  slug: `t${num}`,
  title: `Ticket ${num}`,
  statusRaw: ticketState,
  state: ticketState,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
})

const MODEL: WorkflowModel = {
  root: PROJECT.path,
  epics: [
    { epic: EPIC, hasSpec: true, hasMap: false, title: 'pay at the till' },
    { epic: 'shop-closed', hasSpec: true, hasMap: false, title: 'an old one' },
  ],
  tickets: [workflowTicket(1, 'done'), workflowTicket(2, 'work'), workflowTicket(1, 'done', 'shop-closed')],
  error: null,
  branchErrors: [],
}

const shown = () => ({ view: useNavigation.getState().view, ...useEpicOverview.getState() })

describe('the entries', () => {
  it('a double click on the Epic frame opens its overview; one on a button of its header does not', () => {
    const emptyLayout: Layout = { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }
    const node = buildEpicNodes(PROJECT.id, PROJECT.path, MODEL, emptyLayout, {}).find((each) => each.id === epicNodeId(EPIC)) as CanvasFlowNode
    const props = { id: node.id, type: node.type, data: node.data, selected: false, dragging: false, isConnectable: false, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0 } as unknown as CanvasNodeProps
    render(
      <ReactFlowProvider>
        <EpicFrameNode {...props} />
      </ReactFlowProvider>,
    )
    const frame = screen.getByTestId('epic-frame')
    fireEvent.doubleClick(within(frame).getByRole('button', { name: `Collapse epic ${EPIC}` }))
    expect(useNavigation.getState().view).toBe('canvas')
    fireEvent.doubleClick(frame.querySelector('.w-epic__title')!)
    expect(shown()).toMatchObject({ view: 'epic-overview', projectId: PROJECT.id, epic: EPIC, opened: 1 })
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }))
  })

  it('a double click on the Epic row of the sidebar opens its overview; a single click still centres the Canvas on it', async () => {
    state.model = MODEL
    render(<EpicsSection />)
    const row = (await screen.findAllByTestId('sidebar-epic')).find((each) => each.getAttribute('data-epic') === EPIC)!
    fireEvent.click(row)
    expect(useEpicOverview.getState().opened).toBe(0)
    fireEvent.doubleClick(row)
    expect(shown()).toMatchObject({ view: 'epic-overview', projectId: PROJECT.id, epic: EPIC })
  })

  it('the Epic of a group in the Project panel opens its overview', () => {
    const actions = { openTicket: vi.fn(), openInOrchestrator: vi.fn(), openSession: vi.fn(), openPipeline: vi.fn(), planFirstEpic: vi.fn() }
    render(
      <InWorkList
        view={{ firstEpic: false, groups: [{ epic: EPIC, done: 1, total: 3, autopilot: false, rows: [] }], more: 0, sessions: [] }}
        actions={actions}
        onOpenRow={() => {}}
        onOpenEpic={(epic) => openEpicOverview(PROJECT.id, epic)}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: `Open the overview of ${EPIC}, 1 of 3 done` }))
    expect(shown()).toMatchObject({ view: 'epic-overview', epic: EPIC })
  })

  it('the palette has «Open epic overview» for every Epic, a closed one too; Esc then goes to the Canvas', () => {
    const project = { id: PROJECT.id, name: PROJECT.name, path: PROJECT.path, branch: 'main' }
    const context: CommandContext = { project, projects: [project], view: 'session', model: MODEL, layoutNodes: [], history: [], adrs: [], tagFilter: null, createItems: [] }
    const rows = buildCommands(context).filter((command) => command.title === 'Open epic overview')
    expect(rows.map((row) => [row.id, row.group, row.detail])).toEqual([
      [`epic-overview:${EPIC}`, 'View', `Epic ${EPIC}`],
      ['epic-overview:shop-closed', 'View', 'Epic shop-closed'],
    ])
    setView('session')
    void rows[1]!.run()
    expect(shown()).toMatchObject({ view: 'epic-overview', projectId: PROJECT.id, epic: 'shop-closed' })
    render(<EpicOverviewScreen activeProjectId={PROJECT.id} />)
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(useNavigation.getState().view).toBe('canvas')
  })
})
