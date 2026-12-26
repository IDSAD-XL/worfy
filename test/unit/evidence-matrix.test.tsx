// The Evidence of a Ticket in the window (worfy-evidence ticket 06): the chip «Evidence n/m» on its card — green,
// red or neutral, with the three counts in its tooltip, none without checkbox items — and the matrix above
// its text in focus mode: a row per item with its state («Verified», «Not verified: <reason>», «Failed») and
// its Evidence lines, whose links open the source through main — the SHA and `PR #N` on the repository's
// page, a URL as it is, a screenshot from the Ticket file's folder in its default program — and stay text
// without the repository's page. The card gets a line of room for the chip, and the repository's page
// survives a workflow delta. A file that does not open outside, or differs on the disk from the one shown, says so in a
// toast, and a new commit of the main branch leaves an open screenshot and a clip alone (worfy-polish ticket 415).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handlerFailure } from '../../src/shared/ipc/channels'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import type { EvidenceItem, Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import Evidence from '../../src/renderer/canvas/badges/Evidence'
import { EvidenceMatrix, TicketEvidence } from '../../src/renderer/canvas/nodes/EvidenceMatrix'
import { evidencePathOf, previewKindOf } from '../../src/renderer/canvas/nodes/evidence-files'
import type { CanvasFlowNode, CanvasNodeProps } from '../../src/renderer/canvas/nodes/index'
import TicketNode from '../../src/renderer/canvas/nodes/TicketNode'
import { buildEpicNodes, ticketNodeId } from '../../src/renderer/canvas/sources/epics'
import { cardHeight, EVIDENCE_LINE, type CardInput } from '../../src/renderer/canvas/ticket-card'
import { FocusTileContext } from '../../src/renderer/focus/focus-tile'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { applyWorkflowDelta } from '../../src/renderer/workflow/useWorkflow'

type Result = { ok: true; value: unknown } | { ok: false; error: string }

const ipc = vi.hoisted(() => ({ machine: null as string | null, text: '', status: 'missing', model: null as unknown, refused: null as string | null, outcome: 'opened', differs: false, repos: null as Promise<unknown> | null }))
const invoke = vi.hoisted(() =>
  vi.fn<(channel: string, input?: unknown) => Promise<Result>>((channel) => {
    // The workflow model of a focused Ticket (TicketEvidence), when a test gives one.
    if (channel === 'workflow.open' && ipc.model !== null) return Promise.resolve({ ok: true, value: ipc.model })
    // The repositories of the Project, when a test gives them.
    if (channel === 'checks.repos' && ipc.repos !== null) return ipc.repos.then((repos) => ({ ok: true, value: { mode: 'full', repos } }))
    if (channel === 'shell.openExternal') return Promise.resolve({ ok: true, value: { url: 'opened' } })
    if (channel === 'shell.openInEditor') return Promise.resolve(ipc.refused === null ? { ok: true, value: { path: 'opened', outcome: ipc.outcome } } : { ok: false, error: handlerFailure(channel, ipc.refused) })
    if (channel === 'images.differsOnDisk') return Promise.resolve({ ok: true, value: ipc.differs })
    if (channel === 'images.status') return Promise.resolve({ ok: true, value: ipc.status })
    if (channel === 'tickets.read') return Promise.resolve({ ok: true, value: { path: `/w/${RELATIVE}`, relative: RELATIVE, text: ipc.text } })
    return Promise.resolve({ ok: false, error: 'not in this test' })
  }),
)
vi.mock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/renderer/ipc')>()), invoke, windowMachine: () => ipc.machine }))
vi.mock('../../src/renderer/machines/useMachines', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/machines/useMachines')>()),
  useMachines: () => ({ linked: [{ id: 'machine-m', name: 'Mini' }] }),
  linkStateNow: () => ({ linked: [{ id: 'machine-m', name: 'Mini' }] }),
}))
// Only the Evidence badge on the card; the other badges and the actions are their own tests' business.
vi.mock('../../src/renderer/canvas/badges', async () => {
  const module = await import('../../src/renderer/canvas/badges/Evidence')
  return { actions: [], badges: [{ id: 'Evidence', order: module.order, Component: module.default }] }
})

const PROJECT = 'evidence-00000006'
const REPO = 'https://github.com/example/demo'
const RELATIVE = '.scratch/demo/issues/06-chip.md'
const FOLDER = '.scratch/demo/issues'
const SHA = '3f2a1b9c0d4e5f60718293a4b5c6d7e8f9012345'

/** A done section with one item in each state and a line of each link kind. */
const DONE = [
  '# 06 — Chip',
  '',
  'Status: open',
  '',
  '## Done when',
  '',
  '- [x] Unit test of the chip',
  `  - evidence: test-run pass · \`pnpm test test/unit/evidence-matrix.test.tsx\` exit 0 · mac dev · ${SHA}`,
  `  - evidence: review pass · PR #1330 · - - · ${SHA}`,
  '- [ ] (manual) The canvas on the PC',
  '  - needs: windows stable',
  '  - evidence: screenshot pass · `../evidence/06-chip-light.png` · windows installed · bacbbcef · scrub: 2026-11-04',
  '- [ ] CI of the PR green',
  '  - evidence: ci-check fail · https://github.com/example/demo/actions/runs/42 · ci ci · bacbbcef',
  '',
].join('\n')

const items = () => evidenceItems(DONE)
const calls = (channel: string) => invoke.mock.calls.filter(([name]) => name === channel).map(([, input]) => input)

beforeEach(() => {
  ipc.model = null
  ipc.machine = null
  ipc.status = 'missing'
  ipc.refused = null
  ipc.outcome = 'opened'
  ipc.differs = false
  ipc.repos = null
  ipc.text = DONE
  invoke.mockClear()
  resetToasts()
})

describe('the chip «Evidence n/m»', () => {
  it('is green when every item is verified, red when one failed, neutral otherwise; its tooltip counts the three states', () => {
    const states = (...list: EvidenceItem['state'][]): EvidenceItem[] => list.map((state, i) => ({ ...items()[0]!, index: i + 1, state }))
    const face = (evidence: EvidenceItem[]) => {
      const { container, unmount } = render(<Evidence subject={{ kind: 'ticket', projectId: PROJECT, root: '/w', ticket: { ...base(), evidence } }} />)
      const chip = container.querySelector('[data-testid="evidence-chip"]')
      const seen = [chip?.getAttribute('data-value'), chip?.textContent, chip?.getAttribute('title')]
      unmount()
      return seen
    }
    expect(face(states('verified', 'verified'))).toEqual(['ready', 'Evidence 2/2', '2 verified, 0 not verified, 0 failed'])
    expect(face(items())).toEqual(['blocked', 'Evidence 1/3', '1 verified, 1 not verified, 1 failed'])
    expect(face(states('verified', 'not-verified', 'not-verified', 'verified', 'verified'))).toEqual(['open', 'Evidence 3/5', '3 verified, 2 not verified, 0 failed'])
  })

  it('a Ticket without checkbox items has no chip', () => {
    const ticket = { ...base(), evidence: evidenceItems('# 06\n\n## Что делаем\n\ntext\n') }
    expect(ticket.evidence).toEqual([])
    const { container } = render(<Evidence subject={{ kind: 'ticket', projectId: PROJECT, root: '/w', ticket }} />)
    expect(container.innerHTML).toBe('')
    const old = render(<Evidence subject={{ kind: 'ticket', projectId: PROJECT, root: '/w', ticket: base() }} />)
    expect(old.container.innerHTML).toBe('')
  })

  it('draws the state colour with its word and the counts as tooltip', () => {
    render(<Evidence subject={{ kind: 'ticket', projectId: PROJECT, root: '/w', ticket: { ...base(), evidence: items() } }} />)
    const chip = screen.getByTestId('evidence-chip')
    expect(chip.textContent).toBe('Evidence 1/3')
    expect(chip.getAttribute('data-value')).toBe('blocked')
    expect(chip.getAttribute('title')).toBe('1 verified, 1 not verified, 1 failed')
    expect(chip.querySelector('.w-chip--blocked')).not.toBeNull()
  })

  it('takes a line of its own on the card: only a Ticket with items is taller, by one line of chips', () => {
    const card: CardInput = { num: 6, title: 'Chip', state: 'open', ready: false, reason: null, meta: { lead: 'no blockers', nums: null, tail: '', attention: false } }
    expect(cardHeight({ ...card, evidence: true })).toBe(cardHeight(card) + EVIDENCE_LINE)
    expect(cardHeight({ ...card, evidence: false })).toBe(cardHeight(card))
    expect(EVIDENCE_LINE).toBe(18)
  })
})

describe('the Evidence matrix', () => {
  it('shows each item with its state: Verified, Not verified with the reason, Failed', () => {
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={items()} repoUrl={REPO} baseDir={FOLDER} />)
    const matrix = screen.getByTestId('evidence-matrix')
    expect(within(matrix).getByRole('heading').textContent).toBe('Evidence · 1 of 3 verified')
    const rows = within(matrix).getAllByTestId('evidence-item')
    expect(rows.map((row) => [row.getAttribute('data-index'), within(row).getByTestId('evidence-state').textContent])).toEqual([
      ['1', 'Verified'],
      ['2', 'Not verified: needs windows stable, got windows installed'],
      ['3', 'Failed'],
    ])
    expect(rows.map((row) => row.querySelector('.w-chip')?.getAttribute('data-status'))).toEqual(['ready', 'working', 'blocked'])
    expect(within(rows[0]!).getByTitle('Unit test of the chip')).toBeTruthy()
    // Kind and verdict, platform and copy, the short SHA, the ref.
    expect(within(rows[0]!).getAllByTestId('evidence-line').map((line) => line.textContent)).toEqual([
      'test-run pass · mac dev · 3f2a1b9 · `pnpm test test/unit/evidence-matrix.test.tsx` exit 0',
      'review pass · 3f2a1b9 · PR #1330',
    ])
    expect(within(rows[1]!).getByTestId('evidence-line').textContent).toBe('screenshot pass · windows installed · bacbbce · ../evidence/06-chip-light.png · scrub: 2026-11-04')
  })

  it('opens the commit and the PR on the repository page, a URL as it is, all with shell.openExternal', async () => {
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={items()} repoUrl={`${REPO}/`} baseDir={FOLDER} />)
    const first = screen.getAllByTestId('evidence-item')[0]!
    fireEvent.click(within(first).getAllByRole('link', { name: '3f2a1b9' })[0]!)
    fireEvent.click(within(first).getByRole('link', { name: 'PR #1330' }))
    fireEvent.click(screen.getByRole('link', { name: 'https://github.com/example/demo/actions/runs/42' }))
    await waitFor(() =>
      expect(calls('shell.openExternal')).toEqual([{ url: `${REPO}/commit/${SHA}` }, { url: `${REPO}/pull/1330` }, { url: 'https://github.com/example/demo/actions/runs/42' }]),
    )
    // A command is text, not a link.
    expect(within(first).queryByRole('link', { name: /pnpm test/ })).toBeNull()
    expect(calls('shell.openInEditor')).toEqual([])
  })

  it('opens a screenshot from the Ticket file’s folder with shell.openInEditor; on a Linked machine shows where the file is', async () => {
    const { unmount } = render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={items()} repoUrl={REPO} baseDir={FOLDER} />)
    fireEvent.click(screen.getByRole('link', { name: '../evidence/06-chip-light.png' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toEqual([{ projectId: PROJECT, path: '.scratch/demo/evidence/06-chip-light.png' }]))
    expect(calls('shell.openExternal')).toEqual([])
    unmount()

    ipc.machine = 'machine-m'
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={items()} repoUrl={REPO} baseDir={FOLDER} />)
    fireEvent.click(screen.getByRole('link', { name: '../evidence/06-chip-light.png' }))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual(['File is on Mini'])
    expect(calls('shell.openInEditor')).toHaveLength(1)
  })

  it('without the repository page the SHA and the PR are text; a URL still opens', () => {
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={items()} repoUrl={null} baseDir={FOLDER} />)
    const first = screen.getAllByTestId('evidence-item')[0]!
    expect(within(first).queryAllByRole('link')).toEqual([])
    expect(within(first).getAllByText('3f2a1b9')).toHaveLength(2)
    expect(within(first).getByText('PR #1330')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'https://github.com/example/demo/actions/runs/42' })).toBeTruthy()
  })

  it('reads each kind of ref: PR, https URL, a path in backticks; a command, an http URL and an unread folder stay text', () => {
    const refs = ['PR #7', 'https://example.com/run/1', 'http://example.com/run/1', '`notes/run.txt`', '`pnpm test` exit 0', '`pnpm`']
    const lines = refs.map((ref) => `  - evidence: test-run pass · ${ref} · mac dev · bacbbcef`)
    const many = evidenceItems(['## Done when', '', '- [ ] Every kind of ref', ...lines, ''].join('\n'))
    const seen = (repoUrl: string | null, baseDir: string | undefined) => {
      const { unmount } = render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={many} repoUrl={repoUrl} baseDir={baseDir} />)
      const out = screen.getAllByTestId('evidence-line').map((line) => {
        const link = line.querySelector('[data-testid="evidence-ref"]')
        return link === null ? `text ${line.textContent!.split(' · ').at(-1)}` : `link ${link.textContent} -> ${link.getAttribute('href')}`
      })
      unmount()
      return out
    }
    expect(seen(REPO, FOLDER)).toEqual([
      `link PR #7 -> ${REPO}/pull/7`,
      'link https://example.com/run/1 -> https://example.com/run/1',
      'text http://example.com/run/1',
      'link notes/run.txt -> .scratch/demo/issues/notes/run.txt',
      'text `pnpm test` exit 0',
      'text `pnpm`',
    ])
    // Without the repository page the PR is text; before the file is read its folder is unknown and the path is text.
    expect(seen(null, undefined)).toEqual(['text PR #7', 'link https://example.com/run/1 -> https://example.com/run/1', 'text http://example.com/run/1', 'text notes/run.txt', 'text `pnpm test` exit 0', 'text `pnpm`'])
  })

  it('draws nothing for a Ticket without checkbox items', () => {
    const { container } = render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={[]} repoUrl={REPO} baseDir={FOLDER} />)
    expect(container.innerHTML).toBe('')
  })
})

// ── the screenshot and the clip (worfy-evidence ticket 12) ───────────────

/** A screenshot and a clip in `<epic>/evidence/`, and lines that get no preview. */
const MEDIA = [
  '## Done when',
  '',
  '- [ ] (manual) The matrix shows the screenshot',
  '  - evidence: screenshot pass · `../evidence/12-shot.png` · mac dev · bacbbcef · scrub: 2026-11-04',
  '- [ ] (manual) The clip plays',
  '  - evidence: video pass · `../evidence/12-clip.webm` · mac dev · bacbbcef · scrub: 2026-11-04',
  '',
].join('\n')

const media = () => evidenceItems(MEDIA)
const STORE = 'worfy-image://evidence-00000006'
const shotRow = () => screen.getAllByTestId('evidence-item')[0]!
const clipRow = () => screen.getAllByTestId('evidence-item')[1]!

describe('the screenshot and the clip in the matrix', () => {
  it('a screenshot line shows a thumbnail from the evidence store; a click opens it over the window, with Open in default app', async () => {
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={FOLDER} />)
    const thumb = within(shotRow()).getByTestId('evidence-thumb')
    expect(thumb.querySelector('img')?.getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png`)
    expect(within(shotRow()).queryByTestId('evidence-video')).toBeNull()
    fireEvent.click(thumb)
    const overlay = screen.getByTestId('image-overlay')
    expect(within(overlay).getByTestId('image-overlay-image').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png`)
    fireEvent.click(within(overlay).getByRole('button', { name: 'Open in default app' }))
    // The path it opened with before: from the Ticket file's folder, relative to the Project root.
    await waitFor(() => expect(calls('shell.openInEditor')).toEqual([{ projectId: PROJECT, path: '.scratch/demo/evidence/12-shot.png' }]))
    expect(screen.queryByTestId('image-overlay')).toBeNull()
  })

  it('a video line plays its clip in place, muted, with controls; Contact sheet opens the sheet over the window', async () => {
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={FOLDER} />)
    const video = within(clipRow()).getByTestId('evidence-video') as HTMLVideoElement
    expect([video.getAttribute('src'), video.muted, video.hasAttribute('controls'), video.getAttribute('preload')]).toEqual([`${STORE}/demo%2Fevidence%2F12-clip.webm`, true, true, 'metadata'])
    expect(within(clipRow()).queryByTestId('evidence-thumb')).toBeNull()
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    const overlay = screen.getByTestId('image-overlay')
    expect(within(overlay).getByTestId('image-overlay-image').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-clip.sheet.png`)
    fireEvent.click(within(overlay).getByRole('button', { name: 'Open in default app' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toEqual([{ projectId: PROJECT, path: '.scratch/demo/evidence/12-clip.sheet.png' }]))
    // The clip's ref still opens the clip itself in the system's program.
    fireEvent.click(within(clipRow()).getByRole('link', { name: '../evidence/12-clip.webm' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toHaveLength(2))
    expect(calls('shell.openInEditor')[1]).toEqual({ projectId: PROJECT, path: '.scratch/demo/evidence/12-clip.webm' })
  })

  it('lines read from a main branch commit show the files of that commit: the screenshot, the clip and its sheet (worfy-results ticket 04)', () => {
    const commit = 'c0ffee'.repeat(6) + 'c0ff'
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={FOLDER} commit={commit} />)
    expect(within(shotRow()).getByTestId('evidence-thumb').querySelector('img')?.getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png?commit=${commit}`)
    expect(within(clipRow()).getByTestId('evidence-video').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${commit}`)
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    expect(within(screen.getByTestId('image-overlay')).getByTestId('image-overlay-image').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-clip.sheet.png?commit=${commit}`)
  })

  it('the matrix of a focused Ticket shows the files of the main branch commit its workflow model was read from (worfy-results ticket 04)', async () => {
    const root = '/w/ticket-evidence-commit'
    const sha = 'a1'.repeat(20)
    ipc.model = { root, epics: [], tickets: [], error: null, branchErrors: [], repoUrl: REPO, source: { ref: 'refs/remotes/origin/main', sha, updatedAt: null, notice: null } }
    const ticket = { epic: 'demo', num: 12, slug: 'media', evidence: media() } as unknown as Ticket
    render(<TicketEvidence projectId={PROJECT} root={root} ticket={ticket} read={{ path: `/w/${FOLDER}/12-media.md`, relative: `${FOLDER}/12-media.md`, text: MEDIA, error: undefined }} />)
    await waitFor(() => expect(within(shotRow()).getByTestId('evidence-thumb').querySelector('img')?.getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png?commit=${sha}`))
    expect(within(clipRow()).getByTestId('evidence-video').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${sha}`)
  })

  it('a contact sheet that does not load closes the overlay and says why next to the clip, with a link to open it', async () => {
    ipc.status = 'missing'
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={FOLDER} />)
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    fireEvent.error(screen.getByTestId('image-overlay-image'))
    expect(screen.queryByTestId('image-overlay')).toBeNull()
    await waitFor(() => expect(within(clipRow()).getByTestId('evidence-overlay-reason').textContent).toBe('File not found'))
    expect(calls('images.status')).toEqual([{ url: `${STORE}/demo%2Fevidence%2F12-clip.sheet.png` }])
    // The clip itself still plays.
    expect(within(clipRow()).getByTestId('evidence-video')).toBeTruthy()
    fireEvent.click(within(within(clipRow()).getByTestId('evidence-overlay-failed')).getByRole('link', { name: 'Open in default app' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toEqual([{ projectId: PROJECT, path: '.scratch/demo/evidence/12-clip.sheet.png' }]))
  })

  it('on a Linked machine draws neither the thumbnail nor the <video>: the ref tells where the file is', () => {
    ipc.machine = 'machine-m'
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={FOLDER} />)
    expect(screen.queryByTestId('evidence-preview')).toBeNull()
    expect(document.querySelector('video')).toBeNull()
    expect(document.querySelector('img')).toBeNull()
    fireEvent.click(screen.getByRole('link', { name: '../evidence/12-clip.webm' }))
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual(['File is on Mini'])
    expect(calls('shell.openInEditor')).toEqual([])
  })

  it.each([
    ['too-large', 'File over 8 MB'],
    ['missing', 'File not found'],
    ['ok', 'File cannot be shown'],
  ])('a file that does not load (%s) says «%s», with a link to open it in the system’s program', async (status, reason) => {
    ipc.status = status
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={FOLDER} />)
    fireEvent.error(within(clipRow()).getByTestId('evidence-video'))
    await waitFor(() => expect(within(clipRow()).getByTestId('evidence-preview-reason').textContent).toBe(reason))
    expect(calls('images.status')).toEqual([{ url: `${STORE}/demo%2Fevidence%2F12-clip.webm` }])
    expect(within(clipRow()).queryByTestId('evidence-video')).toBeNull()
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Open in default app' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toEqual([{ projectId: PROJECT, path: '.scratch/demo/evidence/12-clip.webm' }]))
    // The screenshot fails the same way, on its own.
    fireEvent.error(within(shotRow()).getByTestId('evidence-thumb').querySelector('img')!)
    await waitFor(() => expect(within(shotRow()).getByTestId('evidence-preview-reason').textContent).toBe(reason))
  })

  it('draws no preview for a line that is not a screenshot or a clip of evidence/, nor before the Ticket file is read', () => {
    const lines = [
      '  - evidence: screenshot pass · `../evidence/notes.txt` · mac dev · bacbbcef · scrub: 2026-11-04',
      '  - evidence: screenshot pass · `notes/12-shot.png` · mac dev · bacbbcef · scrub: 2026-11-04',
      '  - evidence: video pass · `../evidence/12-shot.png` · mac dev · bacbbcef · scrub: 2026-11-04',
      '  - evidence: test-run pass · `../evidence/12-shot.png` · mac dev · bacbbcef',
      '  - evidence: screenshot pass · https://example.com/12-shot.png · mac dev · bacbbcef',
    ]
    const none = evidenceItems(['## Done when', '', '- [ ] No preview', ...lines, ''].join('\n'))
    const { unmount } = render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={none} repoUrl={REPO} baseDir={FOLDER} />)
    expect(screen.getAllByTestId('evidence-line')).toHaveLength(5)
    expect(screen.queryByTestId('evidence-preview')).toBeNull()
    unmount()
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={media()} repoUrl={REPO} baseDir={undefined} />)
    expect(screen.queryByTestId('evidence-preview')).toBeNull()
  })

  it('resolves a ref from <epic>/issues/ to the file below the Tickets root, only into an evidence/ folder', () => {
    expect(evidencePathOf('demo', '../evidence/12-shot.png')).toBe('demo/evidence/12-shot.png')
    expect(evidencePathOf('demo', './../evidence/./sub/12-clip.webm')).toBe('demo/evidence/sub/12-clip.webm')
    expect(evidencePathOf('demo', '../../other/evidence/x.png')).toBe('other/evidence/x.png')
    for (const ref of ['../../../x.png', '../../../demo/evidence/x.png', '/../evidence/x.png', '../evidence/a\\b.png', '../evidence/c:x.png', '../../../../evidence/x.png', '/abs/evidence/x.png', '..\\evidence\\x.png', 'C:/demo/evidence/x.png', '../evidence', '../notes/x.png', 'x.png', '../../evidence/x.png']) {
      expect(evidencePathOf('demo', ref), ref).toBeNull()
    }
  })

  it('previews a screenshot of an image type and a clip of webm or mp4 only', () => {
    expect(['shot.png', 'shot.JPG', 'shot.jpeg', 'shot.gif', 'shot.webp'].map((file) => previewKindOf('screenshot', file))).toEqual(Array(5).fill('screenshot'))
    expect(['clip.webm', 'clip.MP4'].map((file) => previewKindOf('video', file))).toEqual(['video', 'video'])
    expect([previewKindOf('screenshot', 'clip.webm'), previewKindOf('video', 'shot.png'), previewKindOf('video', 'clip.mov'), previewKindOf('test-run', 'shot.png'), previewKindOf('screenshot', 'notes.txt')]).toEqual([null, null, null, null, null])
  })
})

// ── the Project folder is not at the commit shown (worfy-polish ticket 415) ─────

const COMMIT = 'a1'.repeat(20)
const NEXT = 'b2'.repeat(20)
const SHOT_PATH = '.scratch/demo/evidence/12-shot.png'
const matrixAt = (commit: string | null, list: EvidenceItem[] = media()) => <EvidenceMatrix projectId={PROJECT} epic="demo" items={list} repoUrl={REPO} baseDir={FOLDER} commit={commit} />
const toastTexts = () => toasts.getState().toasts.map((toast) => toast.text)
const openShotOutside = () => {
  fireEvent.click(within(shotRow()).getByTestId('evidence-thumb'))
  fireEvent.click(within(screen.getByTestId('image-overlay')).getByRole('button', { name: 'Open in default app' }))
}
const shotSrc = () => within(shotRow()).getByTestId('evidence-thumb').querySelector('img')?.getAttribute('src')
const clipSrc = () => within(clipRow()).getByTestId('evidence-video').getAttribute('src')

describe('opening a file outside worfy says what a person must know (worfy-polish ticket 415)', () => {
  const LAGS = '12-shot.png is not in the Project folder, which seems to lag behind the main branch. Pull the main branch there, then open the file again.'

  it('a file main has and the Project folder does not: the toast says the folder lags and needs a pull, from the overlay and from the ref', async () => {
    ipc.refused = `${SHOT_PATH} does not exist`
    render(matrixAt(COMMIT))
    openShotOutside()
    await waitFor(() => expect(toastTexts()).toEqual([LAGS]))
    // It stays until closed: nobody has to be looking at that moment.
    expect(toasts.getState().toasts[0]!.kind).toBe('error')
    resetToasts()
    fireEvent.click(within(shotRow()).getByRole('link', { name: '../evidence/12-shot.png' }))
    await waitFor(() => expect(toastTexts()).toEqual([LAGS]))
    expect(calls('images.differsOnDisk')).toEqual([])
  })

  it('lines read from the folder have no main branch to pull: the file is not there; any other refusal keeps its reason', async () => {
    ipc.refused = `${SHOT_PATH} does not exist`
    render(matrixAt(null))
    openShotOutside()
    await waitFor(() => expect(toastTexts()).toEqual(['12-shot.png is not in the Project folder.']))
    ipc.refused = 'No application knows how to open the file'
    openShotOutside()
    // One toast: the next answer replaces the one before.
    await waitFor(() => expect(toastTexts()).toEqual(['12-shot.png could not be opened: No application knows how to open the file']))
    // A Project removed from worfy meanwhile: main names it by its id, the toast does not.
    ipc.refused = `No Project with id ${PROJECT}`
    openShotOutside()
    await waitFor(() => expect(toastTexts()).toEqual(['12-shot.png could not be opened: the Project is no longer in worfy']))
  })

  it('another file on the disk than the one shown: it opens, and the toast says it differs', async () => {
    ipc.differs = true
    render(matrixAt(COMMIT))
    openShotOutside()
    const other = (name: string) => `${name} in the Project folder differs from the one shown here, which comes from the main branch. If the folder lags behind, pull the main branch there.`
    await waitFor(() => expect(toastTexts()).toEqual([other('12-shot.png')]))
    expect(toasts.getState().toasts[0]!.kind).toBe('error')
    expect(calls('images.differsOnDisk')).toEqual([{ url: `${STORE}/demo%2Fevidence%2F12-shot.png?commit=${COMMIT}` }])
    // The ref of the clip, and its contact sheet, are asked for as files of their own.
    fireEvent.click(within(clipRow()).getByRole('link', { name: '../evidence/12-clip.webm' }))
    await waitFor(() => expect(toastTexts()).toEqual([other('12-clip.webm')]))
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    fireEvent.click(within(screen.getByTestId('image-overlay')).getByRole('button', { name: 'Open in default app' }))
    await waitFor(() => expect(toastTexts()).toEqual([other('12-clip.sheet.png')]))
    expect(calls('images.differsOnDisk').slice(1)).toEqual([
      { url: `${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${COMMIT}` },
      { url: `${STORE}/demo%2Fevidence%2F12-clip.sheet.png?commit=${COMMIT}` },
    ])
  })

  it('the path of a line is compared with the file its preview shows, not with that of a newer commit', async () => {
    const { rerender } = render(matrixAt(COMMIT))
    rerender(matrixAt(NEXT))
    fireEvent.click(within(shotRow()).getByRole('link', { name: '../evidence/12-shot.png' }))
    await waitFor(() => expect(calls('images.differsOnDisk')).toEqual([{ url: `${STORE}/demo%2Fevidence%2F12-shot.png?commit=${COMMIT}` }]))
  })

  it('the same file on the disk opens with no toast, and takes away the toast of the try before', async () => {
    ipc.refused = `${SHOT_PATH} does not exist`
    render(matrixAt(COMMIT))
    openShotOutside()
    await waitFor(() => expect(toastTexts()).toEqual([LAGS]))
    ipc.refused = null
    openShotOutside()
    await waitFor(() => expect(calls('images.differsOnDisk')).toHaveLength(1))
    expect(toastTexts()).toEqual([])
  })

  it('nothing is compared for a file read from the folder, nor when the person cancels the question of main', async () => {
    ipc.differs = true
    const { unmount } = render(matrixAt(null))
    openShotOutside()
    await waitFor(() => expect(calls('shell.openInEditor')).toHaveLength(1))
    unmount()
    ipc.outcome = 'cancelled'
    render(matrixAt(COMMIT))
    fireEvent.click(within(clipRow()).getByRole('link', { name: '../evidence/12-clip.webm' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toHaveLength(2))
    await Promise.resolve()
    expect(calls('images.differsOnDisk')).toEqual([])
    expect(toastTexts()).toEqual([])
  })
})

describe('a file that comes to the Project folder while the matrix is open (worfy-polish ticket 485)', () => {
  const matrix = (commit: string | null = null) => <EvidenceMatrix projectId={PROJECT} epic="demo" items={items()} repoUrl={REPO} baseDir={FOLDER} commit={commit} />
  const failed = () => screen.queryByTestId('evidence-preview-reason')?.textContent
  /** The thumbnail does not load, and main has said why. */
  const failThumb = async () => {
    fireEvent.error(within(screen.getByTestId('evidence-thumb')).getByRole('img'))
    await act(async () => vi.advanceTimersByTimeAsync(0))
  }
  const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms))

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it.each([
    ['missing', 'File not found'],
    ['too-large', 'File over 8 MB'],
  ])('%s: the reason stands until main serves the file, then the picture shows by itself', async (status, reason) => {
    ipc.status = status
    render(matrix())
    await failThumb()
    expect(failed()).toBe(reason)
    await wait(20_000)
    expect(failed()).toBe(reason)
    ipc.status = 'ok'
    await wait(5000)
    expect(failed()).toBeUndefined()
    expect(screen.getByTestId('evidence-thumb')).toBeTruthy()
    // Nothing is asked of a picture that shows.
    const asked = calls('images.status').length
    await wait(20_000)
    expect(calls('images.status')).toHaveLength(asked)
  })

  it('a file that is there and does not draw may be half written: it is drawn once more, and not again and again', async () => {
    ipc.status = 'ok'
    render(matrix())
    await failThumb()
    expect(failed()).toBe('File cannot be shown')
    await wait(5000)
    expect(failed()).toBeUndefined()
    await failThumb()
    expect(failed()).toBe('File cannot be shown')
    const asked = calls('images.status').length
    await wait(20_000)
    expect(failed()).toBe('File cannot be shown')
    expect(calls('images.status')).toHaveLength(asked)
  })

  it('a file of a commit does not come to it: main is asked once', async () => {
    render(matrix(SHA))
    await failThumb()
    await wait(20_000)
    expect(calls('images.status')).toHaveLength(1)
  })

  it('the matrix closed asks no more', async () => {
    const { unmount } = render(matrix())
    await failThumb()
    unmount()
    await wait(20_000)
    expect(calls('images.status')).toHaveLength(1)
  })

  it('the contact sheet opened again takes its old reason away', async () => {
    const clip = evidenceItems(DONE.replace('screenshot pass · `../evidence/06-chip-light.png`', 'video pass · `../evidence/06-chip.webm`'))
    render(<EvidenceMatrix projectId={PROJECT} epic="demo" items={clip} repoUrl={REPO} baseDir={FOLDER} />)
    fireEvent.click(screen.getByTestId('evidence-sheet'))
    fireEvent.error(document.querySelector('.w-image-overlay img')!)
    await wait(0)
    expect(screen.getByTestId('evidence-overlay-reason').textContent).toBe('File not found')
    fireEvent.click(screen.getByTestId('evidence-sheet'))
    expect(screen.queryByTestId('evidence-overlay-reason')).toBeNull()
  })
})

describe('the main branch moves while a person looks at the Evidence (worfy-polish ticket 415)', () => {
  it('an open screenshot stays open and a clip is not started again; the next opening of the matrix takes the new commit', () => {
    const { rerender, unmount } = render(matrixAt(COMMIT))
    const clip = within(clipRow()).getByTestId('evidence-video')
    fireEvent.click(within(shotRow()).getByTestId('evidence-thumb'))
    rerender(matrixAt(NEXT))
    expect(screen.getByTestId('image-overlay-image').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png?commit=${COMMIT}`)
    expect(within(clipRow()).getByTestId('evidence-video')).toBe(clip)
    expect(clipSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${COMMIT}`)
    unmount()
    render(matrixAt(NEXT))
    expect(shotSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png?commit=${NEXT}`)
    expect(clipSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${NEXT}`)
  })

  it('stays open too when the new commit adds a line to an item above, and moves the lines below it', () => {
    const { rerender } = render(matrixAt(COMMIT))
    const clip = within(clipRow()).getByTestId('evidence-video')
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    const more = MEDIA.replace('- [ ] (manual) The clip plays', '  - evidence: review pass · PR #7 · - - · bacbbcef\n- [ ] (manual) The clip plays')
    rerender(matrixAt(NEXT, evidenceItems(more)))
    expect(within(shotRow()).getAllByTestId('evidence-line')).toHaveLength(2)
    expect(within(clipRow()).getByTestId('evidence-video')).toBe(clip)
    expect(screen.queryByTestId('image-overlay')).not.toBeNull()
  })

  it('stays open when a line is added above it in the same item, or one with the same path below', () => {
    const { rerender } = render(matrixAt(COMMIT))
    fireEvent.click(within(shotRow()).getByTestId('evidence-thumb'))
    const line = '  - evidence: screenshot pass · `../evidence/12-shot.png` · mac dev · bacbbcef · scrub: 2026-11-04'
    rerender(matrixAt(NEXT, evidenceItems(MEDIA.replace(line, `  - evidence: review pass · PR #7 · - - · bacbbcef\n${line}\n${line}`))))
    expect(within(shotRow()).getAllByTestId('evidence-line')).toHaveLength(3)
    expect(within(shotRow()).getAllByTestId('evidence-thumb')).toHaveLength(2)
    expect(screen.queryByTestId('image-overlay')).not.toBeNull()
  })

  it('a contact sheet closed by the failure of its clip does not open by itself at the next commit', async () => {
    const { rerender } = render(matrixAt(COMMIT))
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    fireEvent.error(within(clipRow()).getByTestId('evidence-video'))
    await waitFor(() => expect(within(clipRow()).getByTestId('evidence-preview-reason').textContent).toBe('File not found'))
    expect(screen.queryByTestId('image-overlay')).toBeNull()
    rerender(matrixAt(NEXT))
    expect(clipSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${NEXT}`)
    expect(screen.queryByTestId('image-overlay')).toBeNull()
  })

  it('after «File not found» a new commit gives the preview another try, also when the reason comes after the commit (worfy-results ticket 04)', async () => {
    const { rerender } = render(matrixAt(COMMIT))
    fireEvent.error(within(shotRow()).getByTestId('evidence-thumb').querySelector('img')!)
    await waitFor(() => expect(within(shotRow()).getByTestId('evidence-preview-reason').textContent).toBe('File not found'))
    // The clip's failure is known only once main has said why: the commit is a new one by then.
    fireEvent.error(within(clipRow()).getByTestId('evidence-video'))
    rerender(matrixAt(NEXT))
    expect(shotSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png?commit=${NEXT}`)
    await waitFor(() => expect(clipSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-clip.webm?commit=${NEXT}`))
    // Missing in the new commit too: it says so again.
    fireEvent.error(within(shotRow()).getByTestId('evidence-thumb').querySelector('img')!)
    await waitFor(() => expect(within(shotRow()).getByTestId('evidence-preview-reason').textContent).toBe('File not found'))
  })

  it('a contact sheet that was missing is looked for in the new commit, and its reason goes', async () => {
    const { rerender } = render(matrixAt(COMMIT))
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    fireEvent.error(screen.getByTestId('image-overlay-image'))
    await waitFor(() => expect(within(clipRow()).getByTestId('evidence-overlay-reason').textContent).toBe('File not found'))
    rerender(matrixAt(NEXT))
    expect(within(clipRow()).queryByTestId('evidence-overlay-failed')).toBeNull()
    fireEvent.click(within(clipRow()).getByRole('link', { name: 'Contact sheet' }))
    expect(screen.getByTestId('image-overlay-image').getAttribute('src')).toBe(`${STORE}/demo%2Fevidence%2F12-clip.sheet.png?commit=${NEXT}`)
  })

  it('a preview drawn before the commit of its lines was known takes it once it is', () => {
    const { rerender } = render(matrixAt(null))
    expect(shotSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png`)
    rerender(matrixAt(COMMIT))
    expect(shotSrc()).toBe(`${STORE}/demo%2Fevidence%2F12-shot.png?commit=${COMMIT}`)
  })
})

// ── the focused Ticket ─────────────────────────────────────────────────────

function base(over: Partial<Ticket> = {}): Ticket {
  return {
    epic: 'demo',
    num: 6,
    slug: 'chip',
    title: '06 — Chip',
    statusRaw: 'open',
    state: 'open',
    blockedRaw: null,
    blockedNums: [],
    blockedParsed: true,
    files: [],
    filesListed: true,
    fromBranch: null,
    version: 'v1',
    ...over,
  }
}

function propsOf(t: Ticket): CanvasNodeProps {
  const model: WorkflowModel = { root: '/w', epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets: [t], error: null, branchErrors: [] }
  const node: CanvasFlowNode | undefined = buildEpicNodes(PROJECT, '/w', model, { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } }, {}).find(
    (each) => each.id === ticketNodeId('demo', t.num),
  )
  if (node === undefined) throw new Error('no Ticket Node')
  return { id: node.id, type: node.type, data: node.data, selected: false, dragging: false, isConnectable: false, zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0 } as unknown as CanvasNodeProps
}

const inTile = (t: Ticket) => (
  <ReactFlowProvider>
    <FocusTileContext.Provider value={true}>
      <TicketNode {...propsOf(t)} />
    </FocusTileContext.Provider>
  </ReactFlowProvider>
)

// worfy-polish 471: `PR #N` and the SHA of another repository of the Project are not those of the root's.
describe('the Evidence of a Ticket with a `Repo:` line', () => {
  // The repositories of a root are kept once answered: every test, and every repeat of one, has a root of its own.
  let roots = 0
  const clone = (name: string) => ({ name, path: `/clones/${name}` })
  /** The matrix of a Ticket `over`, in a Project whose root `own` is among the repositories `names`. */
  const shown = (over: Partial<Ticket>, names: string[], own: string, answered?: Promise<void>) => {
    const root = `/w/evidence-repo-${(roots += 1)}`
    const repos = names.map((name) => (name === own ? { name, path: root } : clone(name)))
    ipc.model = { root, epics: [], tickets: [], error: null, branchErrors: [], repoUrl: REPO }
    ipc.repos = (answered ?? Promise.resolve()).then(() => repos)
    render(<TicketEvidence projectId={PROJECT} root={root} ticket={base({ evidence: items(), ...over })} read={{ path: `/w/${RELATIVE}`, relative: RELATIVE, text: DONE, error: undefined }} />)
  }
  const first = () => screen.getAllByTestId('evidence-item')[0]!
  const links = () => within(first()).queryAllByRole('link').map((link) => link.getAttribute('href'))
  const OWN = [`${REPO}/commit/${SHA}`, `${REPO}/commit/${SHA}`, `${REPO}/pull/1330`]
  /** Main answered both calls and the window drew the answers. */
  const answeredAll = async () => {
    await waitFor(() => expect(calls('checks.repos')).toHaveLength(1))
    await waitFor(() => expect(calls('workflow.open')).toHaveLength(1))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }

  it("of the root's repository: its commit and its PR, also when its folder is named otherwise than on GitHub", async () => {
    shown({ repo: 'storefront' }, ['storefront', 'lib'], 'storefront')
    await waitFor(() => expect(links()).toEqual(OWN))
  })

  it('of another repository: text that names it, and no address of the root', async () => {
    shown({ repo: 'lib' }, ['demo', 'lib'], 'demo')
    await answeredAll()
    expect(links()).toEqual([])
    expect(within(first()).getByText('PR #1330').getAttribute('title')).toBe('PR #1330 of repository lib')
    expect(within(first()).getAllByText('3f2a1b9').map((sha) => sha.getAttribute('title'))).toEqual([`${SHA} of repository lib`, `${SHA} of repository lib`])
    // An address the line itself gives is not the Project's to know.
    expect(screen.getByRole('link', { name: 'https://github.com/example/demo/actions/runs/42' })).toBeTruthy()
  })

  it("of a clone that has the name the root's repository has on GitHub: text", async () => {
    shown({ repo: 'demo' }, ['storefront', 'demo'], 'storefront')
    await answeredAll()
    expect(links()).toEqual([])
  })

  it('of several repositories: text, since a line does not say whose the PR is', async () => {
    shown({ repo: 'demo', repos: ['demo', 'lib'] }, ['demo', 'lib'], 'demo')
    await answeredAll()
    expect(links()).toEqual([])
    expect(within(first()).getByText('PR #1330').getAttribute('title')).toBe('PR #1330 of one of the repositories demo, lib')
  })

  it('has no link until main said which repositories the Project has; a Ticket without the line has it at once', async () => {
    let answer = (): void => undefined
    const answered = new Promise<void>((resolve) => (answer = resolve))
    shown({ repo: 'demo' }, ['demo', 'lib'], 'demo', answered)
    await answeredAll()
    expect(links()).toEqual([])
    await act(async () => answer())
    await waitFor(() => expect(links()).toEqual(OWN))
  })

  it('without a `Repo:` line, and in a Project of one repository whatever the line says: the page of the root', async () => {
    shown({}, ['demo', 'lib'], 'demo', new Promise(() => undefined))
    await waitFor(() => expect(links()).toEqual(OWN))
    cleanup()
    shown({ repo: 'lib' }, [], 'demo')
    await waitFor(() => expect(links()).toEqual(OWN))
    cleanup()
    shown({ repo: 'lib', repos: ['lib', 'web'] }, ['demo'], 'demo')
    await waitFor(() => expect(links()).toEqual(OWN))
  })
})

describe('the focused Ticket', () => {
  it('shows the matrix above its text, with the chip on its card; the file’s folder resolves a screenshot', async () => {
    render(inTile(base({ evidence: items() })))
    const body = await screen.findByTestId('ticket-body')
    const matrix = screen.getByTestId('evidence-matrix')
    // The matrix comes first, then the text.
    expect(matrix.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByTestId('evidence-chip').textContent).toBe('Evidence 1/3')
    fireEvent.click(await within(matrix).findByRole('link', { name: '../evidence/06-chip-light.png' }))
    await waitFor(() => expect(calls('shell.openInEditor')).toEqual([{ projectId: PROJECT, path: '.scratch/demo/evidence/06-chip-light.png' }]))
  })

  it('has no matrix and no chip without the done section', async () => {
    ipc.text = '# 06 — Chip\n\nStatus: open\n\n## Что делаем\n\ntext\n'
    render(inTile(base({ evidence: evidenceItems(ipc.text) })))
    await screen.findByTestId('ticket-body')
    expect(screen.queryByTestId('evidence-matrix')).toBeNull()
    expect(screen.queryByTestId('evidence-chip')).toBeNull()
  })
})

describe('the repository page in the window', () => {
  it('survives a workflow delta, which does not carry it', () => {
    const model: WorkflowModel = { root: '/w', epics: [], tickets: [base()], error: null, branchErrors: [], repoUrl: REPO }
    const after = applyWorkflowDelta(model, { root: '/w', epics: [], tickets: [base({ evidence: items() })], removedEpics: [], removedTickets: [], error: null, branchErrors: [] })
    expect(after.repoUrl).toBe(REPO)
    expect(after.tickets[0]!.evidence).toHaveLength(3)
    const none = applyWorkflowDelta({ ...model, repoUrl: null }, { root: '/w', epics: [], tickets: [], removedEpics: [], removedTickets: [], error: null, branchErrors: [] })
    expect(none.repoUrl).toBeNull()
  })
})
