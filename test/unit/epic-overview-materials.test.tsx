// The Materials tab of the Epic overview (worfy-epic-overview ticket 07, Seam 4 of its spec; src/renderer/epic-overview/
// MaterialsTab.tsx): the materials by kind, one not found shown with its path and why; markdown, text, code and an SVG
// picture opened in place, read only; a raster picture, a PDF and a prototype opened outside through the shell's checks;
// a material beside the spec or a Ticket in two columns, the width changed with the divider, a column closed; «Ask about
// this» puts the path into the Orchestrator's input field and sends nothing; the row of the Epic's Results with «View all
// in Library» on the Epic; axe.
//
// Against a fake preload: `epic.material` answers the texts a test sets, `results.get` the Results; every call is kept.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicMaterial, EpicRead } from '../../src/shared/ipc/epic'
import type { Result } from '../../src/shared/results/result'
import { epicOverview } from '../../src/shared/workflow/epic-overview'
import { evidenceFileAt } from '../../src/shared/workflow/evidence'
import { askAboutFile, withReference } from '../../src/renderer/epic-overview/ask-about'
import { EpicOverviewView } from '../../src/renderer/epic-overview/EpicOverview'
import { evidencePathOf, fenced, materialFileLink, materialGroups, materialView, notFoundReason } from '../../src/renderer/epic-overview/materials'
import { MaterialsTab } from '../../src/renderer/epic-overview/MaterialsTab'
import { useResultLists } from '../../src/renderer/project-panel/results-store'
import { closeLibrary, useLibrary } from '../../src/renderer/results/library-store'
import { draftKey, readDraft } from '../../src/renderer/session/drafts'
import { setView, useNavigation } from '../../src/renderer/session/navigation'
import { axeViolations } from './jsdom-axe'

const PROJECT = 'shop-0a1b2c3d'
const ROOT = '/repos/shop'
const EPIC = 'shop-checkout'
const FOLDER = `${ROOT}/.scratch/${EPIC}`

const SPEC = `# ${EPIC}: pay at the till

Status: accepted by the owner 2026-12-04

## Problem

See [the note](notes/research.md).

## Decision

One till per shop.
`

const material = (over: Partial<EpicMaterial> & Pick<EpicMaterial, 'kind' | 'shown' | 'refs'>): EpicMaterial => ({ path: null, from: ['spec.md'], found: true, ...over })

const DRAFT = material({ kind: 'draft', path: `${ROOT}/docs/product/drafts/shop.md`, shown: 'docs/product/drafts/shop.md', refs: ['../../docs/product/drafts/shop.md'] })
const CRITIC = material({ kind: 'critic', path: `${ROOT}/docs/product/critic/shop-2026-12-04.md`, shown: 'docs/product/critic/shop-2026-12-04.md', refs: ['../../docs/product/critic/shop-2026-12-04.md'] })
const ADR = material({ kind: 'adr', path: `${ROOT}/docs/adr/0007-one-till.md`, shown: 'docs/adr/0007-one-till.md', refs: ['ADR-0007'] })
const NO_ADR = material({ kind: 'adr', shown: 'ADR-0099', refs: ['ADR-0099'], found: false })
const NOTE = material({ kind: 'note', path: `${FOLDER}/notes/research.md`, shown: `.scratch/${EPIC}/notes/research.md`, refs: ['notes/research.md'] })
const CODE = material({ kind: 'note', path: `${ROOT}/src/till.ts`, shown: 'src/till.ts', refs: ['../../src/till.ts'], from: ['issues/01-t1.md'] })
const LOG = material({ kind: 'epic-file', path: `${FOLDER}/run.log`, shown: `.scratch/${EPIC}/run.log`, refs: ['run.log'], from: [] })
const GONE = material({ kind: 'note', path: `${ROOT}/../elsewhere/old.md`, shown: '../../../elsewhere/old.md', refs: ['../../../elsewhere/old.md'], found: false })
const PROTOTYPE = material({ kind: 'prototype', path: `${ROOT}/docs/product/shop/till.html`, shown: 'docs/product/shop/till.html', refs: ['../../docs/product/shop/till.html'] })
const SVG = material({ kind: 'image', path: `${FOLDER}/evidence/flow.svg`, shown: `.scratch/${EPIC}/evidence/flow.svg`, refs: ['evidence/flow.svg'], from: [] })
const PNG = material({ kind: 'image', path: `${FOLDER}/evidence/01-till.png`, shown: `.scratch/${EPIC}/evidence/01-till.png`, refs: ['evidence/01-till.png'], from: [] })
const LOOK = material({ kind: 'image', path: `${ROOT}/docs/product/shop/look.png`, shown: 'docs/product/shop/look.png', refs: ['../../docs/product/shop/look.png'] })
const PDF = material({ kind: 'pdf', path: `${FOLDER}/paper.pdf`, shown: `.scratch/${EPIC}/paper.pdf`, refs: ['paper.pdf'], from: [] })
const SHA = 'c'.repeat(40)

const MATERIALS = [NOTE, DRAFT, CRITIC, ADR, NO_ADR, CODE, LOG, GONE, PROTOTYPE, SVG, PNG, LOOK, PDF]

const TEXTS: Record<string, string> = {
  [NOTE.path!]: '# Research\n\nTills are slow. See [the critic](../../../docs/product/critic/shop-2026-12-04.md) and [elsewhere](../../../../elsewhere/x.md).\n',
  [DRAFT.path!]: '# The draft\n\nPay at the till.\n',
  [CRITIC.path!]: '# Critic\n\nSplit.\n',
  [ADR.path!]: '# 0007: one till\n\nDecided.\n',
  [CODE.path!]: 'export const till = (price: number): number => price // ``` inside\n',
  [LOG.path!]: 'line one\r\nline two\r\n',
  [SVG.path!]: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
}

const NO_ORIGIN: Result['origin'] = { session: null, epic: null, ticket: null, pr: null, topic: null }
const NOW = Date.parse('2026-12-08T12:00:00Z')

function screenshot(name: string, hoursAgo: number, epic: string, ticket: number): Result {
  const path = `${epic}/evidence/${name}.png`
  return {
    id: `screenshot:${path}`,
    kind: 'screenshot',
    title: `Screen ${name}`,
    at: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
    origin: { ...NO_ORIGIN, epic, ticket, pr: 12 },
    image: { status: 'evidence', path, darkPath: null, commit: 'a'.repeat(40) },
    open: { kind: 'evidence', path },
  }
}

const RESULTS = [screenshot('a', 1, EPIC, 1), screenshot('b', 2, EPIC, 1), screenshot('z', 3, 'shop-search', 4), screenshot('c', 400, EPIC, 2)]

function readOf(materials: EpicMaterial[] = MATERIALS, spec: string | null = SPEC): EpicRead {
  const overview = epicOverview({
    source: { mode: 'full', sha: SHA },
    epic: { epic: EPIC, hasSpec: spec !== null, hasMap: false, title: 'pay at the till', acceptedAt: '2026-12-04' },
    tickets: [
      { epic: EPIC, num: 1, slug: 't1', title: '01 — The till', state: 'done', blockedRaw: '—', blockedNums: [], blockedParsed: true },
      { epic: EPIC, num: 2, slug: 't2', title: '02 — The receipt', state: 'open', blockedRaw: '1', blockedNums: [1], blockedParsed: true },
    ],
    spec,
    ticketFiles: [
      { name: '01-t1.md', text: '# 01\n\nStatus: done\n', committedAt: null, mtime: null },
      { name: '02-t2.md', text: '# 02\n\nStatus: open\n', committedAt: null, mtime: null },
    ],
  })
  return { overview, spec, materials }
}

// ── the fake preload ─────────────────────────────────────────────────────────

let calls: { channel: string; input: unknown }[] = []
let results: Result[] = RESULTS

function install(): void {
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      const asked = input as { path?: string }
      if (channel === 'epic.material') {
        const text = TEXTS[asked.path!]
        return Promise.resolve(text === undefined ? { ok: false, error: `${asked.path} is not a text file` } : { ok: true, value: { path: asked.path, text } })
      }
      if (channel === 'shell.openInEditor') return Promise.resolve({ ok: true, value: { path: asked.path, outcome: 'opened' } })
      if (channel === 'results.get') return Promise.resolve({ ok: true, value: { projectId: PROJECT, results } })
      if (channel === 'results.close') return Promise.resolve({ ok: true, value: { closed: true } })
      if (channel === 'orchestrator.open') return Promise.resolve({ ok: true, value: { projectId: PROJECT, nodeId: 'orch-1', sessionId: null } })
      if (channel === 'tickets.read') return Promise.resolve({ ok: true, value: { path: `${FOLDER}/issues/02-t2.md`, relative: `.scratch/${EPIC}/issues/02-t2.md`, text: '# 02: The receipt\n\nPrint it.\n' } })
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
  results = RESULTS
  install()
  useResultLists.setState({ byProject: {} })
  closeLibrary()
  setView('canvas')
  localStorage.clear()
  // jsdom has no object URLs: the SVG picture gets one.
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:svg-1', revokeObjectURL: vi.fn() }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 8; round += 1) await Promise.resolve()
  })
}

const tab = async (read: EpicRead = readOf()) => {
  const shown = render(<MaterialsTab projectId={PROJECT} read={read} />)
  await settle()
  return shown
}
const open = async (shown: string) => {
  fireEvent.click(screen.getByRole('button', { name: shown }))
  await settle()
}
const viewer = () => screen.getByTestId('material-viewer')

// ── Seam 2 of the tab: the pure rules ───────────────────────────────────────

describe('the rules of the tab', () => {
  it('groups by kind in the order draft, critic, ADR, note, prototype, image, PDF, file of the Epic folder', () => {
    expect(materialGroups(MATERIALS).map((group) => [group.heading, group.materials.length])).toEqual([
      ['Product Session drafts', 1],
      ['Critic reviews', 1],
      ['ADRs', 2],
      ['Notes', 3],
      ['Prototypes', 1],
      ['Images', 3],
      ['PDFs', 1],
      ['Files of the Epic folder', 1],
    ])
    expect(materialGroups([])).toEqual([])
  })

  it('says why a material is not found', () => {
    expect(notFoundReason(NO_ADR)).toBe('No ADR file has this number.')
    expect(notFoundReason(GONE)).toMatch(/^No such file inside the Tickets root or the Workflow folder/)
    expect(notFoundReason(material({ kind: 'note', shown: 'file:x', refs: ['file:x'], found: false }))).toBe('The link is no path of a file.')
  })

  it('shows markdown, text, code and SVG in place; a raster picture, a PDF and a prototype outside', () => {
    expect(materialView('a/b.md')).toEqual({ as: 'markdown' })
    expect(materialView('a/b.ts')).toEqual({ as: 'code', language: 'ts' })
    expect(materialView('a/run.log')).toEqual({ as: 'text' })
    expect(materialView('a/Makefile')).toEqual({ as: 'text' })
    expect(materialView('a/f.SVG')).toEqual({ as: 'svg' })
    expect(materialView('a/f.png')).toEqual({ as: 'outside', what: 'image' })
    expect(materialView('a/f.pdf')).toEqual({ as: 'outside', what: 'pdf' })
    expect(materialView('a/f.html')).toEqual({ as: 'prototype' })
  })

  it('a picture in the Epic’s evidence folder has its name in the Evidence store; one elsewhere has none', () => {
    expect(evidencePathOf(PNG.path!, EPIC)).toBe(`${EPIC}/evidence/01-till.png`)
    expect(evidencePathOf(`${FOLDER}/evidence/run/02.png`, EPIC)).toBe(`${EPIC}/evidence/run/02.png`)
    expect(evidencePathOf('C:\\shop\\.scratch\\shop-checkout\\evidence\\a.png', EPIC)).toBe(`${EPIC}/evidence/a.png`)
    expect(evidencePathOf(LOOK.path!, EPIC)).toBeNull()
    expect(evidencePathOf(`${ROOT}/.scratch/shop-search/evidence/a.png`, EPIC)).toBeNull()
  })

  it('fences code with more backticks than any run in it, and plain line ends', () => {
    expect(fenced('a ``` b\r\nc\n', 'ts')).toBe('````ts\na ``` b\nc\n````')
    expect(fenced('x')).toBe('```\nx\n```')
  })

  it('a link inside a material leads to a found material from the material’s own folder; any other is «not found»', () => {
    const link = materialFileLink(MATERIALS, NOTE.path!)
    expect(link('../../../docs/product/critic/shop-2026-12-04.md')).toBe(CRITIC.path)
    expect(link('../../../docs/product/critic/shop-2026-12-04.md#split')).toBe(CRITIC.path)
    expect(link('../../../../elsewhere/old.md')).toBeNull()
    expect(link('research.md')).toBe(NOTE.path)
    expect(link('missing.md')).toBeNull()
    expect(materialFileLink([{ ...NOTE, path: 'C:\\shop\\notes\\a.md' }, { ...CRITIC, path: 'C:\\shop\\b.md' }], 'C:\\shop\\notes\\a.md')('..\\b.md')).toBe('C:\\shop\\b.md')
  })

  it('«Ask about this» adds the path on a line of its own after what the field holds', () => {
    expect(withReference('', '/r/a.md')).toBe('`/r/a.md` ')
    expect(withReference('Look at this  \n', '/r/a.md')).toBe('Look at this\n`/r/a.md` ')
  })
})

// ── Seam 4: the tab ─────────────────────────────────────────────────────────

describe('the materials by kind', () => {
  it('lists each kind under its heading; one not found shows its path and why, and opens nothing', async () => {
    await tab()
    const groups = screen.getAllByTestId('material-group')
    expect(groups.map((group) => within(group).getByRole('heading').textContent)).toEqual([
      'Product Session drafts 1',
      'Critic reviews 1',
      'ADRs 2',
      'Notes 3',
      'Prototypes 1',
      'Images 3',
      'PDFs 1',
      'Files of the Epic folder 1',
    ])
    const missing = screen.getAllByTestId('material-missing')
    expect(missing.map((each) => each.textContent)).toEqual([expect.stringContaining('ADR-0099'), expect.stringContaining('../../../elsewhere/old.md')])
    expect(missing[0]!.textContent).toContain('not found')
    expect(missing[0]!.textContent).toContain('No ADR file has this number.')
    expect(missing[1]!.textContent).toContain('No such file inside the Tickets root or the Workflow folder')
    expect(within(missing[1]!).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('button', { name: '../../../elsewhere/old.md' })).toBeNull()
    expect(callsOf('epic.material')).toEqual([])
  })

  it('an Epic with no materials says so', async () => {
    await tab(readOf([]))
    expect(screen.getByTestId('materials-none').textContent).toMatch(/^No materials/)
  })
})

describe('opening a material in place', () => {
  it('markdown: read through epic.material and drawn by the one renderer; its links lead only to found materials', async () => {
    await tab()
    await open(NOTE.shown)
    expect(callsOf('epic.material').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: NOTE.path }])
    expect(within(viewer()).getByRole('heading', { name: 'Research' })).not.toBeNull()
    fireEvent.click(within(viewer()).getByRole('link', { name: 'the critic' }))
    await settle()
    expect(callsOf('shell.openInEditor').map((call) => call.input)).toEqual([{ projectId: PROJECT, path: CRITIC.path }])
    expect(within(viewer()).queryByRole('link', { name: 'elsewhere' })).toBeNull()
    expect(within(viewer()).getByTitle('Not found: ../../../../elsewhere/x.md').textContent).toBe('elsewhere')
    expect(within(viewer()).getByText('(not found)')).not.toBeNull()
  })

  it('code: read only, in a monospace block, the text whole — a run of backticks in it too', async () => {
    await tab()
    await open(CODE.shown)
    const block = within(viewer()).getByTestId('material-body').querySelector('pre')!
    expect(block.textContent).toBe('export const till = (price: number): number => price // ``` inside\n')
    expect(within(viewer()).queryByRole('textbox')).toBeNull()
    expect(viewer().querySelector('[contenteditable]')).toBeNull()
  })

  it('text: in the same block, the line ends of Windows read as lines', async () => {
    await tab()
    await open(LOG.shown)
    expect(within(viewer()).getByTestId('material-body').querySelector('pre')!.textContent).toBe('line one\nline two\n')
  })

  it('an SVG picture: an <img> of its text, which runs nothing', async () => {
    await tab()
    await open(SVG.shown)
    const picture = within(viewer()).getByRole('img', { name: SVG.shown }) as HTMLImageElement
    expect(picture.getAttribute('src')).toBe('blob:svg-1')
    expect(viewer().querySelector('iframe, webview, object, embed, script')).toBeNull()
  })

  it('a picture of the Epic’s Evidence: in place, by the address main serves Evidence at, from the commit read', async () => {
    await tab()
    await open(PNG.shown)
    expect(callsOf('epic.material')).toEqual([])
    const picture = within(viewer()).getByRole('img', { name: PNG.shown })
    expect(picture.getAttribute('src')).toBe(evidenceFileAt(PROJECT, `${EPIC}/evidence/01-till.png`, SHA))
    expect(picture.getAttribute('src')).toMatch(/^worfy-image:\/\/.+\?commit=c{40}$/u)
    // One that does not load says so; the default app is still there.
    fireEvent.error(picture)
    expect(within(viewer()).getByTestId('material-body').textContent).toMatch(/did not load/)
    expect(within(viewer()).getByRole('button', { name: 'Open in default app' })).not.toBeNull()
  })

  it('any other raster picture and a PDF are not read: they open in the default app through the shell', async () => {
    await tab()
    await open(LOOK.shown)
    expect(within(viewer()).queryByRole('img')).toBeNull()
    expect(within(viewer()).getByTestId('material-body').textContent).toMatch(/default app/)
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Open in default app' }))
    await settle()
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Close' }))
    await open(PDF.shown)
    expect(callsOf('epic.material')).toEqual([])
    expect(viewer().querySelector('iframe, webview, object, embed')).toBeNull()
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Open in default app' }))
    await settle()
    expect(callsOf('shell.openInEditor').map((call) => (call.input as { path: string }).path)).toEqual([LOOK.path, PDF.path])
  })

  it('a Full mode overview read from the folder on disk asks for the Evidence picture without a commit', async () => {
    const read = readOf()
    await tab({ ...read, overview: { ...read.overview, header: { ...read.overview.header, source: { mode: 'full', sha: null } } } })
    await open(PNG.shown)
    expect(within(viewer()).getByRole('img', { name: PNG.shown }).getAttribute('src')).toBe(evidenceFileAt(PROJECT, `${EPIC}/evidence/01-till.png`, null))
  })

  it('a prototype opens in the browser through the shell; nothing of it runs in the overview', async () => {
    await tab()
    await open(PROTOTYPE.shown)
    expect(callsOf('epic.material')).toEqual([])
    expect(viewer().querySelector('iframe, webview, object, embed')).toBeNull()
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Open in browser' }))
    await settle()
    expect(callsOf('shell.openInEditor').map((call) => call.input)).toEqual([{ projectId: PROJECT, path: PROTOTYPE.path }])
  })

  it('«Open in editor» of a document opens its file through the shell; Close goes back to the list', async () => {
    await tab()
    await open(DRAFT.shown)
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Open in editor' }))
    await settle()
    expect(callsOf('shell.openInEditor').map((call) => call.input)).toEqual([{ projectId: PROJECT, path: DRAFT.path }])
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('material-viewer')).toBeNull()
    expect(screen.getAllByTestId('material-group')).toHaveLength(8)
  })

  it('a material the channel refuses says why, with the way to open it outside', async () => {
    await tab(readOf([...MATERIALS, material({ kind: 'note', path: `${ROOT}/docs/big.md`, shown: 'docs/big.md', refs: ['docs/big.md'] })]))
    await open('docs/big.md')
    expect(within(viewer()).getByRole('alert').textContent).toContain('is not a text file')
    expect(within(viewer()).getByRole('button', { name: 'Open in editor' })).not.toBeNull()
  })
})

describe('two columns', () => {
  it('a material beside the spec: two columns, the width changes with the divider; closing a column leaves one', async () => {
    await tab()
    await open(DRAFT.shown)
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Beside the spec' })); await settle()
    const columns = screen.getByTestId('materials-columns')
    const spec = within(columns).getByRole('region', { name: 'Spec' })
    expect(spec.textContent).toContain('One till per shop.')
    expect(within(columns).getByTestId('material-viewer').textContent).toContain('Pay at the till.')
    const divider = within(columns).getByRole('separator', { name: 'Width of the columns' })
    expect(divider.getAttribute('aria-valuenow')).toBe('50')
    act(() => divider.focus())
    fireEvent.keyDown(divider, { key: 'ArrowRight' })
    expect(divider.getAttribute('aria-valuenow')).toBe('55')
    expect((spec as HTMLElement).style.flexBasis).toBe('55%')
    // The spec's column closed: the material alone.
    fireEvent.click(within(spec).getByRole('button', { name: 'Close the spec column' }))
    expect(screen.queryByTestId('materials-columns')).toBeNull()
    expect(viewer().textContent).toContain('Pay at the till.')
    // The material's column kept its place: it was read once.
    expect(callsOf('epic.material')).toHaveLength(1)
    // Beside again, then the material's column closed: the list.
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Beside the spec' })); await settle()
    fireEvent.click(within(screen.getByTestId('materials-columns')).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('materials-columns')).toBeNull()
    expect(screen.queryByTestId('material-viewer')).toBeNull()
    expect(screen.getAllByTestId('material-group')).toHaveLength(8)
  })

  it('a material beside a Ticket: its full text read with tickets.read', async () => {
    await tab()
    await open(NOTE.shown)
    fireEvent.change(within(viewer()).getByRole('combobox', { name: 'Beside a Ticket' }), { target: { value: '2' } })
    await settle()
    expect(callsOf('tickets.read').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, num: 2, slug: 't2' }])
    const ticket = within(screen.getByTestId('materials-columns')).getByRole('region', { name: 'Ticket 02' })
    expect(ticket.textContent).toContain('Print it.')
  })

  it('an Epic without spec.md offers no spec to stand beside', async () => {
    await tab(readOf(MATERIALS, null))
    await open(NOTE.shown)
    expect(within(viewer()).queryByRole('button', { name: 'Beside the spec' })).toBeNull()
  })
})

describe('«Ask about this»', () => {
  it('puts the path into the input field of the conversation with the Orchestrator and shows it; nothing is sent', async () => {
    await tab()
    await open(NOTE.shown)
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Ask about this' }))
    await settle()
    expect(readDraft(draftKey('chat', PROJECT, 'orch-1'))).toBe(`\`${NOTE.path}\` `)
    expect(useNavigation.getState().view).toBe('session')
    expect(calls.filter((call) => call.channel.startsWith('agent.'))).toEqual([])
  })

  it('keeps what the field held', async () => {
    localStorage.setItem(`worfy.draft:${draftKey('chat', PROJECT, 'orch-1')}`, 'Earlier words')
    expect(await askAboutFile(PROJECT, '/r/x.md')).toBeNull()
    expect(readDraft(draftKey('chat', PROJECT, 'orch-1'))).toContain('`/r/x.md` ')
    expect(calls.filter((call) => call.channel === 'agent.send')).toEqual([])
  })
})

describe('the Results of the Epic', () => {
  it('a row of the same tiles as Results, only this Epic’s; «View all in Library» opens Library on the Epic', async () => {
    results = RESULTS
    await tab()
    await waitFor(() => expect(screen.getAllByTestId('result-tile').length).toBeGreaterThan(0))
    const row = screen.getByTestId('epic-results')
    expect(within(row).getAllByTestId('result-tile').map((tile) => tile.getAttribute('data-result'))).toEqual([`screenshot:${EPIC}/evidence/a.png`, `screenshot:${EPIC}/evidence/c.png`])
    fireEvent.click(within(row).getByRole('button', { name: 'View all in Library' }))
    expect(useLibrary.getState().open).toEqual({ projectId: PROJECT, filter: 'all', epic: EPIC })
  })

  it('an Epic with no Result says so, and still has «View all in Library»', async () => {
    results = [screenshot('z', 3, 'shop-search', 4)]
    await tab()
    await waitFor(() => expect(within(screen.getByTestId('epic-results')).queryByText('No Results of this Epic yet.')).not.toBeNull())
    expect(within(screen.getByTestId('epic-results')).getByRole('button', { name: 'View all in Library' })).not.toBeNull()
  })
})

describe('in the overview', () => {
  it('the Materials tab holds the tab', async () => {
    render(<EpicOverviewView projectId={PROJECT} read={readOf()} onBack={() => {}} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Materials' }))
    await settle()
    expect(within(screen.getByRole('tabpanel')).getByTestId('epic-overview-materials')).not.toBeNull()
  })
})

describe('axe', () => {
  it('finds no violation on the list, a material open, and two columns', async () => {
    const { container } = await tab()
    await waitFor(() => expect(screen.getAllByTestId('result-tile').length).toBeGreaterThan(0))
    expect(await axeViolations(container)).toEqual([])
    await open(NOTE.shown)
    expect(await axeViolations(container)).toEqual([])
    fireEvent.click(within(viewer()).getByRole('button', { name: 'Beside the spec' })); await settle()
    expect(await axeViolations(container)).toEqual([])
  })
})
