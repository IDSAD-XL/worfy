// The editor of the Epic overview (worfy-epic-overview ticket 12, Seam 4 of its spec; src/renderer/epic-overview/
// SectionEditor.tsx): «Edit» on a `##` section of the spec and of a Ticket turns the section into its markdown in the
// editor (CodeMirror, ticket 01), «Done» shows it again; the header of a Ticket, a file that cannot be edited and a
// Linked machine without full access have no «Edit». Full mode: «not in main yet» and «Save» with the count of unsaved
// edits; Silent mode: «Done» is the write, no mark and no «Save»; a refused write or a main that moved shows both
// versions; «Undo» puts the last version back. The keyboard and axe.
//
// The model is the real pure function of ticket 02; main's channels are a fake preload that edits with the real
// section-edit module of ticket 10, so the view goes through the real renderer client.
import { EditorView } from '@codemirror/view'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicMaterial, EpicRead } from '../../src/shared/ipc/epic'
import { NOT_UTF8, type EpicFile, type EpicSaveAnswer } from '../../src/shared/ipc/epic-edit'
import { epicOverview, type OverviewSource } from '../../src/shared/workflow/epic-overview'
import { editSection } from '../../src/shared/workflow/section-edit'
import { axeViolations } from './jsdom-axe'

const state = vi.hoisted(() => ({ readOnly: null as string | null }))

vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useProjects: () => ({ projects: [{ id: 'shop-0a1b2c3d', name: 'shop', path: '/repos/shop' }] }),
  useReadOnly: () => state.readOnly,
}))
vi.mock('../../src/renderer/workflow/useWorkflow', () => ({
  useWorkflow: () => ({ model: { root: '/repos/shop', epics: [], tickets: [], error: null, branchErrors: [], repoUrl: null }, error: undefined }),
}))

import { EpicOverviewView } from '../../src/renderer/epic-overview/EpicOverview'
import { docSegments, resetEdits } from '../../src/renderer/epic-overview/edits-store'

const PROJECT = 'shop-0a1b2c3d'
const EPIC = 'shop-checkout'
const FOLDER = `/repos/shop/.scratch/${EPIC}`
const SPEC_PATH = `${FOLDER}/spec.md`
const TICKET_PATH = `${FOLDER}/issues/01-t1.md`
const MAIN = 'a'.repeat(40)
const AFTER = 'b'.repeat(40)

const SPEC = `# ${EPIC}: pay at the till

Status: accepted by the owner 2026-12-04

## Problem

The till is slow.

## Decision

One till per shop.
`

const TICKET = '# 01: the till\n\nStatus: done\nBlocked by: —\n\n## What to build\n\nA till.\n\n## Result\n\nThe till takes cards.\n'

type Mode = 'full' | 'silent'

const fileOf = (path: string, text: string, mode: Mode, over: Partial<EpicFile> = {}): EpicFile => ({
  path,
  text,
  version: mode === 'full' ? { kind: 'main', blob: MAIN } : { kind: 'disk', sha256: 'c'.repeat(64), mtimeMs: 1 },
  readOnly: null,
  pending: null,
  undo: false,
  ...over,
})

const NOTE_PATH = `${FOLDER}/notes/till.md`
const NOTE = '# Till notes\n\n## Notes\n\nCards only.\n'
const NOTE_MATERIAL: EpicMaterial = { kind: 'note', path: NOTE_PATH, shown: `.scratch/${EPIC}/notes/till.md`, refs: ['notes/till.md'], from: ['spec.md'], found: true }

function readOf(options: { mode?: Mode; specFile?: Partial<EpicFile>; edits?: EpicRead['edits']; materials?: EpicMaterial[] } = {}): EpicRead {
  const mode = options.mode ?? 'full'
  const source: OverviewSource = mode === 'full' ? { mode: 'full', sha: 'abc1234def5678' } : { mode: 'silent' }
  const overview = epicOverview({
    source,
    epic: { epic: EPIC, hasSpec: true, hasMap: false, title: 'pay at the till', acceptedAt: '2026-12-04' },
    tickets: [{ epic: EPIC, num: 1, slug: 't1', title: '01 — the till', state: 'done', blockedRaw: '—', blockedNums: [], blockedParsed: true }],
    spec: SPEC,
    ticketFiles: [{ name: '01-t1.md', text: TICKET }],
  })
  const { text, ...specFile } = fileOf(SPEC_PATH, options.specFile?.text ?? SPEC, mode, options.specFile)
  return { overview, spec: text, specFile, materials: options.materials ?? [], edits: options.edits ?? [] }
}

// ── the fake preload: the edit channel over files kept here ──────────────────

let mode: Mode = 'full'
let files = new Map<string, EpicFile>()
let calls: { channel: string; input: unknown }[] = []
/** When set, `epic.edit` refuses with this reason, as main does for a file changed on disk. */
let editRefusal: string | null = null
/** The same of `epic.undo` and `epic.discard`. */
let undoRefusal: string | null = null
/** What `epic.undo` answers instead of the fixture's text. */
let undoAnswer: EpicFile | null = null
/** What `epic.discard` answers instead of a file main no longer has. */
let discardAnswer: EpicFile | null = null
const SENT: EpicSaveAnswer = { kind: 'sent', files: ['.scratch/shop-checkout/spec.md'], conflicts: [], dropped: [] }
/** What `epic.save` answers. */
let saveAnswer: EpicSaveAnswer = SENT

const ok = (value: unknown) => Promise.resolve({ ok: true as const, value })

function install(): void {
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      calls.push({ channel, input })
      const { path } = (input ?? {}) as { path?: string }
      if (channel === 'tickets.read') return ok({ path: TICKET_PATH, relative: `.scratch/${EPIC}/issues/01-t1.md`, text: TICKET })
      if (channel === 'epic.material') return files.has(path!) ? ok(files.get(path!)) : Promise.resolve({ ok: false, error: `no ${path}` })
      if (channel === 'epic.edit') {
        if (editRefusal !== null) return Promise.resolve({ ok: false, error: editRefusal })
        const { heading, text } = input as { heading: string; text: string }
        const before = files.get(path!)!
        const edited = editSection(before.text, heading, text, { ticket: path === TICKET_PATH })
        if (!edited.ok) return Promise.resolve({ ok: false, error: edited.reason })
        const after = { ...before, text: edited.text, version: mode === 'full' ? before.version : { kind: 'disk', sha256: 'd'.repeat(64), mtimeMs: 2 }, pending: mode === 'full' ? { base: MAIN, main: null } : null, undo: true } as EpicFile
        files.set(path!, after)
        return ok(after)
      }
      if ((channel === 'epic.undo' || channel === 'epic.discard') && undoRefusal !== null) return Promise.resolve({ ok: false, error: undoRefusal })
      if (channel === 'epic.discard') return ok(discardAnswer ?? { ...files.get(path!)!, text: '', version: null, pending: null, undo: true })
      if (channel === 'epic.undo') {
        const back = undoAnswer ?? { ...files.get(path!)!, text: path === SPEC_PATH ? SPEC : TICKET, pending: null, undo: false }
        files.set(path!, back)
        return ok(back)
      }
      if (channel === 'epic.save') return ok(saveAnswer)
      if (channel === 'sessions.views') return ok({ views: [] })
      return Promise.resolve({ ok: false, error: `no ${channel} here` })
    },
    on: () => 1,
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

const callsOf = (channel: string) => calls.filter((call) => call.channel === channel)

function setup(options: NonNullable<Parameters<typeof readOf>[0]> = {}, more: readonly EpicFile[] = []) {
  mode = options.mode ?? 'full'
  const read = readOf(options)
  files = new Map([
    [SPEC_PATH, { ...read.specFile!, text: read.spec! }],
    [TICKET_PATH, fileOf(TICKET_PATH, TICKET, mode)],
    [NOTE_PATH, fileOf(NOTE_PATH, NOTE, mode)],
    ...more.map((file) => [file.path, file] as const),
  ])
  const onEdited = vi.fn()
  const rendered = render(<EpicOverviewView projectId={PROJECT} read={read} onBack={() => {}} onEdited={onEdited} />)
  return { ...rendered, onEdited, read }
}

beforeEach(() => {
  calls = []
  editRefusal = null
  undoRefusal = null
  undoAnswer = null
  saveAnswer = SENT
  discardAnswer = null
  state.readOnly = null
  resetEdits()
  install()
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const openSpec = () => fireEvent.click(screen.getByRole('tab', { name: 'Spec' }))
const specText = () => screen.getByTestId('epic-overview-spec-text')
const editButton = (title: string) => screen.getByRole('button', { name: `Edit «${title}»` })

/** The editor of the section `title` once its chunk is loaded, and the CodeMirror view in it. */
async function editorOf(title: string): Promise<{ box: HTMLElement; view: EditorView }> {
  const box = await screen.findByRole('textbox', { name: `Markdown of «${title}»` })
  const view = EditorView.findFromDOM(box.closest<HTMLElement>('.cm-editor')!)
  if (view === null) throw new Error('no CodeMirror view')
  return { box, view }
}

/** Replaces the whole text of the editor, as typing would. */
function type(view: EditorView, text: string): void {
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }))
}

const done = () => screen.getByRole('button', { name: 'Done' })

// ── Edit and Done ─────────────────────────────────────────────────────────────

it('a line that opens with inline code of three backticks hides no section below it', () => {
  expect(docSegments('# Spec\n\n```pnpm test``` runs it.\n\n## Waves\n\nOne.\n').map(({ heading }) => heading)).toContain('## Waves')
})

describe('«Edit» and «Done»', () => {
  it('«Edit» turns a section of the spec into its markdown in the editor, «Done» without a change shows it again and writes nothing', async () => {
    setup()
    openSpec()
    expect(within(specText()).getAllByRole('button', { name: /^Edit «/u }).map((button) => button.getAttribute('aria-label'))).toEqual(['Edit «Problem»', 'Edit «Decision»'])
    fireEvent.click(editButton('Decision'))
    const { view } = await editorOf('Decision')
    expect(view.state.doc.toString()).toBe('## Decision\n\nOne till per shop.\n')
    expect(within(specText()).queryByText('One till per shop.', { selector: 'p' })).toBeNull()
    fireEvent.click(done())
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Markdown of «Decision»' })).toBeNull())
    expect(within(specText()).getByText('One till per shop.', { selector: 'p' })).toBeTruthy()
    expect(callsOf('epic.edit')).toEqual([])
  })

  it('a Ticket: its sections have «Edit», its header lines do not', async () => {
    setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }))
    fireEvent.click(screen.getByTestId('epic-overview-ticket-toggle'))
    const body = await screen.findByTestId('ticket-body')
    await waitFor(() => expect(within(body).getAllByRole('button', { name: /^Edit «/u }).map((button) => button.getAttribute('aria-label'))).toEqual(['Edit «What to build»', 'Edit «Result»']))
    expect(within(body).getByText(/Status: done/u)).toBeTruthy()
    fireEvent.click(within(body).getByRole('button', { name: 'Edit «Result»' }))
    const { view } = await editorOf('Result')
    type(view, '## Result\n\nThe till takes cards and cash.\n')
    fireEvent.click(done())
    await waitFor(() => expect(callsOf('epic.edit')).toHaveLength(1))
    expect(callsOf('epic.edit')[0]!.input).toEqual({ projectId: PROJECT, epic: EPIC, path: TICKET_PATH, version: { kind: 'main', blob: MAIN }, heading: '## Result', text: '## Result\n\nThe till takes cards and cash.\n', was: '## Result\n\nThe till takes cards.\n' })
    await waitFor(() => expect(within(body).getByText('The till takes cards and cash.')).toBeTruthy())
  })

  it('a file the channel cannot edit (product code, not UTF-8) has no «Edit»', () => {
    setup({ specFile: { readOnly: 'product code is edited through a Ticket', version: null } })
    openSpec()
    expect(within(specText()).queryAllByRole('button', { name: /^Edit «/u })).toEqual([])
  })

  it('a Linked machine without full access has no «Edit», no «Save» and no «Undo»', () => {
    state.readOnly = 'The Mac gives this Machine read-only access'
    setup({ specFile: { pending: { base: MAIN, main: null }, undo: true }, edits: [{ path: SPEC_PATH, shown: `.scratch/${EPIC}/spec.md`, conflict: false }] })
    openSpec()
    expect(within(specText()).queryAllByRole('button', { name: /^Edit «/u })).toEqual([])
    expect(screen.queryByRole('button', { name: /^Save/u })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Undo/u })).toBeNull()
  })
})

// ── Full mode and Silent mode ────────────────────────────────────────────────

describe('typed on while «Done» goes (worfy-polish ticket 448)', () => {
  /** Holds the answers of `epic.edit`; each is made when it is let go. */
  function hold(): { next: () => Promise<void> } {
    const waiting: (() => void)[] = []
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const original = bridge.invoke
    bridge.invoke = ((channel: string, input: unknown) =>
      channel === 'epic.edit' ? new Promise((resolve) => waiting.push(() => resolve(original(channel as never, input as never)))) : original(channel as never, input as never)) as WorfyBridge['invoke']
    return { next: () => act(async () => waiting.shift()!()) }
  }
  const FIRST = '## Decision\n\nTwo tills per shop.\n'
  const LATER = '## Decision\n\nTwo tills per shop, one of them by the door.\n'

  it.each(['full', 'silent'] as const)('%s: the section stays open with the later text over the version just written, and the next «Done» writes it', async (mode) => {
    setup({ mode })
    openSpec()
    const answers = hold()
    fireEvent.click(editButton('Decision'))
    const { view } = await editorOf('Decision')
    type(view, FIRST)
    fireEvent.click(done())
    type(view, LATER)
    await answers.next()
    expect((await editorOf('Decision')).view.state.doc.toString()).toBe(LATER)
    expect(files.get(SPEC_PATH)!.text).toContain('Two tills per shop.')
    fireEvent.click(done())
    await answers.next()
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Markdown of «Decision»' })).toBeNull())
    expect(within(specText()).getByText('Two tills per shop, one of them by the door.')).toBeTruthy()
    const [, second] = callsOf('epic.edit').map((call) => call.input as { version: unknown; heading: string; text: string; was?: string })
    expect(second).toMatchObject({ heading: '## Decision', text: LATER, version: mode === 'full' ? { kind: 'main', blob: MAIN } : { kind: 'disk', sha256: 'd'.repeat(64), mtimeMs: 2 } })
    expect(second!.was).toBe(mode === 'full' ? FIRST : undefined)
  })

  it('a section renamed by «Done» stays open under its new name; «Done» with nothing typed since closes it', async () => {
    setup()
    openSpec()
    const answers = hold()
    fireEvent.click(editButton('Decision'))
    const { view } = await editorOf('Decision')
    type(view, '## Choice\n\nTwo tills.\n')
    fireEvent.click(done())
    type(view, '## Choice\n\nThree tills.\n')
    await answers.next()
    const open = await editorOf('Choice')
    expect(open.view.state.doc.toString()).toBe('## Choice\n\nThree tills.\n')
    // Back to what was written: nothing is left to write.
    type(open.view, '## Choice\n\nTwo tills.\n')
    fireEvent.click(done())
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Markdown of «Choice»' })).toBeNull())
    expect(callsOf('epic.edit')).toHaveLength(1)
  })

  it.each(['full', 'silent'] as const)('%s: a text written as two sections: the later one is shown beside the file, not opened to write a section twice', async (mode) => {
    setup({ mode })
    openSpec()
    const answers = hold()
    fireEvent.click(editButton('Decision'))
    const { view } = await editorOf('Decision')
    type(view, `${FIRST}\n## Cost\n\nNone.\n`)
    fireEvent.click(done())
    type(view, `${LATER}\n## Cost\n\nNone.\n`)
    await answers.next()
    const both = await screen.findByRole('region', { name: 'Both versions of «Decision»' })
    expect(both.textContent).toContain('one of them by the door')
    expect(files.get(SPEC_PATH)!.text.match(/## Cost/gu)).toHaveLength(1)
    // Written it was, so it does not say the contrary, and offers no edit that would write «Cost» again.
    expect(within(both).getByRole('alert').textContent).toBe('Your text went into spec.md as several sections. What you typed after that is not in the file: copy what you need from it, then discard it.')
    expect(within(both).queryByRole('button', { name: /Edit again/ })).toBeNull()
    fireEvent.click(within(both).getByRole('button', { name: 'Discard your text' }))
    expect(screen.queryByRole('region', { name: 'Both versions of «Decision»' })).toBeNull()
    expect(editButton('Decision')).toBeTruthy()
  })

  it('a refused «Done»: both versions hold the text as it was typed last', async () => {
    setup({ mode: 'silent' })
    openSpec()
    const answers = hold()
    fireEvent.click(editButton('Decision'))
    const { view } = await editorOf('Decision')
    type(view, FIRST)
    fireEvent.click(done())
    type(view, LATER)
    editRefusal = 'spec.md changed on disk since it was read'
    files.set(SPEC_PATH, { ...files.get(SPEC_PATH)!, text: SPEC.replace('One till', 'No till') })
    await answers.next()
    const both = await screen.findByRole('region', { name: 'Both versions of «Decision»' })
    expect(both.textContent).toContain('one of them by the door')
    expect(both.textContent).toContain('No till per shop.')
  })
})

describe('Full mode', () => {
  it('«Done» keeps the edit through epic.edit: the section shows «not in main yet», the overview reads again', async () => {
    const { onEdited } = setup()
    openSpec()
    fireEvent.click(editButton('Decision'))
    const { view } = await editorOf('Decision')
    type(view, '## Decision\n\nTwo tills per shop.\n')
    fireEvent.click(done())
    await waitFor(() => expect(within(specText()).getByText('Two tills per shop.')).toBeTruthy())
    expect(callsOf('epic.edit').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: SPEC_PATH, version: { kind: 'main', blob: MAIN }, heading: '## Decision', text: '## Decision\n\nTwo tills per shop.\n', was: '## Decision\n\nOne till per shop.\n' }])
    const section = within(specText()).getByText('Two tills per shop.').closest<HTMLElement>('[data-testid="epic-section"]')!
    expect(within(section).getByText('not in main yet')).toBeTruthy()
    const problem = within(specText()).getByText('The till is slow.').closest<HTMLElement>('[data-testid="epic-section"]')!
    expect(within(problem).queryByText('not in main yet')).toBeNull()
    expect(onEdited).toHaveBeenCalled()
  })

  it('the header has «Save» with the count of unsaved edits; it calls epic.save and says what was sent', async () => {
    const { onEdited } = setup({ edits: [
      { path: SPEC_PATH, shown: `.scratch/${EPIC}/spec.md`, conflict: false },
      { path: TICKET_PATH, shown: `.scratch/${EPIC}/issues/01-t1.md`, conflict: false },
    ] })
    const save = within(screen.getByTestId('epic-overview-header')).getByRole('button', { name: 'Save 2 unsaved edits' })
    expect(save.textContent).toContain('2')
    fireEvent.click(save)
    await waitFor(() => expect(callsOf('epic.save').map((call) => call.input)).toEqual([{ projectId: PROJECT }]))
    expect((await screen.findByTestId('epic-overview-save-status')).textContent).toBe('Sent 1 file to the Orchestrator for a docs PR')
    expect(onEdited).toHaveBeenCalled()
  })

  it('«Save» counts only what it would send, and is inactive when main has none of the files any more', () => {
    const spec = { path: SPEC_PATH, shown: 'spec.md', conflict: false }
    const moved = { path: TICKET_PATH, shown: '01-t1.md', conflict: true }
    const lost = { path: `${FOLDER}/issues/02-old.md`, shown: '02-old.md', conflict: true, gone: true }
    const { rerender } = setup({ edits: [spec, moved, lost] })
    const again = (edits: EpicRead['edits']) => rerender(<EpicOverviewView projectId={PROJECT} read={readOf({ edits })} onBack={() => {}} />)
    expect(screen.getByRole('button', { name: /^Save/u }).getAttribute('aria-label')).toBe('Save 1 unsaved edit')
    // Nothing to send, but «Save» still takes away an edit main carried before it changed the file.
    again([moved, lost])
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save.textContent).toBe('Save')
    fireEvent.click(save)
    expect(callsOf('epic.save')).toHaveLength(1)
    again([lost])
    const off = screen.getByRole('button', { name: 'Save' })
    expect(off.getAttribute('aria-disabled')).toBe('true')
    expect(off.title).toContain('main no longer has the files')
    fireEvent.click(off)
    expect(callsOf('epic.save')).toHaveLength(1)
  })

  it('edits sent already: «Send again» beside the answer sends them once more, and only it does (worfy-polish ticket 445)', async () => {
    setup({ edits: [{ path: SPEC_PATH, shown: `.scratch/${EPIC}/spec.md`, conflict: false }] })
    const save = screen.getByRole('button', { name: 'Save 1 unsaved edit' })
    fireEvent.click(save)
    await screen.findByText('Sent 1 file to the Orchestrator for a docs PR')
    expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull()
    saveAnswer = { ...SENT, kind: 'already' }
    fireEvent.click(save)
    await screen.findByText('These edits were sent to the Orchestrator already')
    const again = screen.getByRole('button', { name: 'Send again' })
    again.focus()
    saveAnswer = SENT
    fireEvent.click(again)
    await screen.findByText('Sent 1 file to the Orchestrator for a docs PR')
    expect(callsOf('epic.save').map((call) => call.input)).toEqual([{ projectId: PROJECT }, { projectId: PROJECT }, { projectId: PROJECT, again: true }])
    expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull()
    // The button that had the focus is gone: the focus is on «Save», not lost.
    expect(document.activeElement).toBe(save)
  })

  it('a file that is not UTF-8 text says why it has no «Edit»; an edit kept of it is not counted, and «Undo» takes it away (worfy-polish ticket 445)', async () => {
    const note = { path: SPEC_PATH, shown: 'spec.md', conflict: false, notUtf8: true }
    setup({ edits: [note, { path: TICKET_PATH, shown: '01-t1.md', conflict: false }], specFile: { readOnly: NOT_UTF8, pending: { base: MAIN, main: null }, undo: true } })
    saveAnswer = { ...SENT, notUtf8: ['.scratch/shop-checkout/spec.md'] }
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 unsaved edit' }))
    await screen.findByText('Sent 1 file to the Orchestrator for a docs PR; .scratch/shop-checkout/spec.md is not UTF-8 text: not sent')
    openSpec()
    expect(screen.getByText(`spec.md is read only: ${NOT_UTF8}`)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Edit «/u })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Undo the last edit of spec.md' }))
    await waitFor(() => expect(callsOf('epic.undo')).toHaveLength(1))
  })

  it('two clicks in a row on «Send again» send once (worfy-polish ticket 445)', async () => {
    setup({ edits: [{ path: SPEC_PATH, shown: `.scratch/${EPIC}/spec.md`, conflict: false }] })
    saveAnswer = { ...SENT, kind: 'already' }
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 unsaved edit' }))
    const again = await screen.findByRole('button', { name: 'Send again' })
    saveAnswer = SENT
    fireEvent.click(again)
    fireEvent.click(again)
    await screen.findByText('Sent 1 file to the Orchestrator for a docs PR')
    expect(callsOf('epic.save').map((call) => call.input)).toEqual([{ projectId: PROJECT }, { projectId: PROJECT, again: true }])
  })

  it('«Discard edit» takes the edit of a file that is not UTF-8 text away whole, however many edits it had, and «Undo» stays (worfy-polish ticket 445)', async () => {
    const version = { kind: 'main' as const, blob: MAIN, edit: 'e'.repeat(64) }
    const file = fileOf(SPEC_PATH, SPEC.replace('The till is slow.', 'Mine.'), 'full', { version, readOnly: NOT_UTF8, pending: { base: MAIN, main: null }, undo: true })
    files.set(SPEC_PATH, file)
    const { onEdited } = setup({ edits: [{ path: SPEC_PATH, shown: 'spec.md', conflict: false, notUtf8: true }], specFile: file })
    openSpec()
    discardAnswer = { ...file, text: SPEC, version: { ...version, edit: null }, pending: null }
    const discard = screen.getByRole('button', { name: 'Discard edit of spec.md' })
    discard.focus()
    fireEvent.click(discard)
    await waitFor(() => expect(within(specText()).getByText('The till is slow.')).toBeTruthy())
    expect(callsOf('epic.discard').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: SPEC_PATH, version }])
    expect(onEdited).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Discard edit of spec.md' })).toBeNull()
    // The button that had the focus is gone: the focus is on the way back.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Undo the last edit of spec.md' }))
  })

  it('an unsaved edit of a file that can be edited has no «Discard edit»: «Undo» is its way back', () => {
    setup({ specFile: { pending: { base: MAIN, main: null }, undo: true } })
    openSpec()
    expect(screen.getByRole('button', { name: 'Undo the last edit of spec.md' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Discard edit/u })).toBeNull()
  })

  it('only edits of files that are not UTF-8 text left: «Save» is inactive and says why (worfy-polish ticket 445)', () => {
    setup({ edits: [{ path: SPEC_PATH, shown: 'spec.md', conflict: false, notUtf8: true }] })
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save.getAttribute('aria-disabled')).toBe('true')
    expect(save.title).toContain('not UTF-8 text')
  })

  it('no unsaved edit: no «Save»', () => {
    setup()
    expect(screen.queryByRole('button', { name: /^Save/u })).toBeNull()
  })

  it('main changed the file after the edit: both versions are shown, the edit and main now', () => {
    const edited = SPEC.replace('One till per shop.', 'Two tills per shop.')
    setup({ specFile: { text: edited, pending: { base: MAIN, main: { text: SPEC.replace('One till per shop.', 'Three tills per shop.'), blob: AFTER } } } })
    openSpec()
    const both = screen.getByRole('region', { name: 'Both versions of spec.md' })
    expect(within(both).getByText('Your edit, not in main yet')).toBeTruthy()
    expect(within(both).getByText('main now')).toBeTruthy()
    expect(within(both).getByText(/Two tills per shop\./u)).toBeTruthy()
    expect(within(both).getByText(/Three tills per shop\./u)).toBeTruthy()
    expect(within(both).queryByText(/The till is slow\./u)).toBeNull()
  })
})

describe('Full mode, two windows', () => {
  const OTHER = 'f'.repeat(64)
  const STALE = `${SPEC_PATH}: the unsaved edit changed since it was read: nothing was kept or taken away; read it again to see both versions`
  /** Another window kept an edit of «Problem» meanwhile. */
  const otherWindow = () => files.set(SPEC_PATH, fileOf(SPEC_PATH, SPEC.replace('The till is slow.', 'The other window says.'), 'full', { version: { kind: 'main', blob: MAIN, edit: OTHER }, pending: { base: MAIN, main: null }, undo: true }))

  it('an edit over another window’s is refused: both texts are shown, and «Edit again» goes over the version read now', async () => {
    const { onEdited } = setup()
    openSpec()
    fireEvent.click(editButton('Problem'))
    type((await editorOf('Problem')).view, '## Problem\n\nMine.\n')
    otherWindow()
    editRefusal = STALE
    fireEvent.click(done())
    const both = await screen.findByRole('region', { name: 'Both versions of «Problem»' })
    expect(within(both).getByRole('alert').textContent).toContain('your text is not kept yet')
    expect(within(both).getByText('The unsaved edit now')).toBeTruthy()
    expect(within(both).getByText(/Mine\./u)).toBeTruthy()
    expect(within(both).getByText(/The other window says\./u)).toBeTruthy()
    expect(onEdited).toHaveBeenCalled()
    editRefusal = null
    fireEvent.click(within(both).getByRole('button', { name: 'Edit again over that version' }))
    expect((await editorOf('Problem')).view.state.doc.toString()).toBe('## Problem\n\nMine.\n')
    fireEvent.click(done())
    await waitFor(() => expect(callsOf('epic.edit')).toHaveLength(2))
    expect(callsOf('epic.edit')[1]!.input).toMatchObject({ version: { kind: 'main', blob: MAIN, edit: OTHER }, text: '## Problem\n\nMine.\n' })
  })

  it('the other window took its edit away: the typed text stands beside main', async () => {
    setup({ specFile: { version: { kind: 'main', blob: MAIN, edit: OTHER }, pending: { base: MAIN, main: null } } })
    openSpec()
    fireEvent.click(editButton('Problem'))
    type((await editorOf('Problem')).view, '## Problem\n\nMine.\n')
    files.set(SPEC_PATH, fileOf(SPEC_PATH, SPEC, 'full'))
    editRefusal = STALE
    fireEvent.click(done())
    const both = await screen.findByRole('region', { name: 'Both versions of «Problem»' })
    expect(within(both).getByText('main now')).toBeTruthy()
    expect(within(both).getByText(/Mine\./u)).toBeTruthy()
  })

  it('an «Undo» refused because of a newer edit shows that edit, and says why nothing was undone', async () => {
    const { onEdited } = setup({ specFile: { undo: true, pending: { base: MAIN, main: null } } })
    openSpec()
    otherWindow()
    undoRefusal = STALE
    fireEvent.click(screen.getByRole('button', { name: 'Undo the last edit of spec.md' }))
    await waitFor(() => expect(within(specText()).getByText('The other window says.')).toBeTruthy())
    expect(screen.getByRole('alert').textContent).toContain('since it was read')
    expect(onEdited).toHaveBeenCalled()
  })
})

describe.each(['full', 'silent'] as const)('refused writes and Undo in %s mode', (each) => {
  const other = (n: number): Partial<EpicFile> => ({
    version: each === 'full' ? { kind: 'main', blob: MAIN, edit: `${n}`.repeat(64) } : { kind: 'disk', sha256: `${n}`.repeat(64), mtimeMs: n },
    pending: each === 'full' ? { base: MAIN, main: null } : null,
    undo: true,
  })
  const again = each === 'full' ? 'Edit again over that version' : 'Edit again over the version on disk'
  const both = (title: string) => screen.findByRole('region', { name: `Both versions of «${title}»` })

  /** «Done» on `title` with `text`, refused because the file is now `now`. */
  async function refuse(title: string, text: string, now: EpicFile): Promise<void> {
    fireEvent.click(editButton(title))
    type((await editorOf(title)).view, text)
    files.set(SPEC_PATH, now)
    editRefusal = `${SPEC_PATH} changed since it was read`
    fireEvent.click(done())
    await both(title)
    editRefusal = null
  }

  it('a second refused section keeps the typed text of the first; each goes by its own choice', async () => {
    setup({ mode: each })
    openSpec()
    await refuse('Problem', '## Problem\n\nMy problem.\n', fileOf(SPEC_PATH, SPEC.replace('The till is slow.', 'Their problem.'), each, other(1)))
    const theirs = SPEC.replace('The till is slow.', 'Their newer problem.').replace('One till per shop.', 'Their decision.')
    await refuse('Decision', '## Decision\n\nMy decision.\n', fileOf(SPEC_PATH, theirs, each, other(2)))
    expect(within(await both('Problem')).getByText(/My problem\./u)).toBeTruthy()
    expect(within(await both('Problem')).getByText(/Their newer problem\./u)).toBeTruthy()
    expect(within(await both('Decision')).getByText(/My decision\./u)).toBeTruthy()

    // One opened again goes into the editor with its text, over the file read last; the other stays.
    fireEvent.click(within(await both('Problem')).getByRole('button', { name: again }))
    expect((await editorOf('Problem')).view.state.doc.toString()).toBe('## Problem\n\nMy problem.\n')
    expect(within(await both('Decision')).getByText(/My decision\./u)).toBeTruthy()
    fireEvent.click(done())
    await waitFor(() => expect(callsOf('epic.edit').at(-1)!.input).toMatchObject({ heading: '## Problem', version: other(2).version, text: '## Problem\n\nMy problem.\n' }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Markdown of «Problem»' })).toBeNull())
    expect(within(await both('Decision')).getByText(/My decision\./u)).toBeTruthy()
    fireEvent.click(within(await both('Decision')).getByRole('button', { name: 'Discard your text' }))
    expect(screen.queryByRole('region', { name: 'Both versions of «Decision»' })).toBeNull()
  })

  it('«Discard your text» of one refused section leaves the other', async () => {
    setup({ mode: each })
    openSpec()
    await refuse('Problem', '## Problem\n\nMy problem.\n', fileOf(SPEC_PATH, SPEC, each, other(1)))
    await refuse('Decision', '## Decision\n\nMy decision.\n', fileOf(SPEC_PATH, SPEC, each, other(2)))
    fireEvent.click(within(await both('Decision')).getByRole('button', { name: 'Discard your text' }))
    expect(screen.queryByRole('region', { name: 'Both versions of «Decision»' })).toBeNull()
    expect(within(await both('Problem')).getByText(/My problem\./u)).toBeTruthy()
  })

  it.each([
    ['is edited over the file as Undo left it when its text is the same', SPEC, 4],
    ['keeps the version it was opened over when its own text changed', SPEC.replace('One till per shop.', 'Another till.'), 3],
  ] as const)('a section open during an Undo %s', async (_, undone, version) => {
    setup({ mode: each, specFile: { text: SPEC.replace('The till is slow.', 'Edited.'), ...other(3) } })
    openSpec()
    fireEvent.click(editButton('Decision'))
    type((await editorOf('Decision')).view, '## Decision\n\nMine.\n')
    undoAnswer = fileOf(SPEC_PATH, undone, each, other(4))
    fireEvent.click(screen.getByRole('button', { name: 'Undo the last edit of spec.md' }))
    await waitFor(() => expect(within(specText()).queryByText('Edited.')).toBeNull())
    fireEvent.click(done())
    await waitFor(() => expect(callsOf('epic.edit')).toHaveLength(1))
    expect(callsOf('epic.edit')[0]!.input).toMatchObject({ version: other(version).version, text: '## Decision\n\nMine.\n' })
  })
})

// ── an edit whose file main no longer has (worfy-polish ticket 410) ──────────

describe('an edit whose file main no longer has', () => {
  const OLD_PATH = `${FOLDER}/issues/02-old-name.md`
  const OLD_SHOWN = `.scratch/${EPIC}/issues/02-old-name.md`
  const EDITED = '# 02: old\n\n## Result\n\nAn hour of typing.\n'
  const GONE: EpicRead['edits'] = [{ path: OLD_PATH, shown: OLD_SHOWN, conflict: true, gone: true }]
  const VERSION = { kind: 'main' as const, blob: MAIN, edit: 'e'.repeat(64) }
  const copied = vi.fn<(text: string) => Promise<void>>()

  beforeEach(() => {
    copied.mockReset().mockResolvedValue(undefined)
    Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: copied } })
  })
  afterEach(() => {
    delete (globalThis.navigator as { clipboard?: unknown }).clipboard
  })

  function gone() {
    const result = setup({ edits: GONE }, [fileOf(OLD_PATH, EDITED, 'full', { version: VERSION, pending: { base: MAIN, main: null, gone: true }, undo: true })])
    return { ...result, again: (edits: EpicRead['edits']) => result.rerender(<EpicOverviewView projectId={PROJECT} read={readOf({ edits })} onBack={() => {}} onEdited={result.onEdited} />) }
  }
  const panel = () => screen.getByRole('region', { name: 'Edits of files main no longer has' })
  const button = (name: string) => within(panel()).findByRole('button', { name })

  it('says what happened over every tab, shows the text and copies it', async () => {
    gone()
    const show = await button('Show text of your edit of 02-old-name.md')
    expect(panel().textContent).toContain(`main has no ${OLD_SHOWN} any more`)
    expect(within(panel()).queryByText(/An hour of typing\./u)).toBeNull()
    fireEvent.click(show)
    expect(within(panel()).getByText(/An hour of typing\./u)).toBeTruthy()
    fireEvent.click(await button('Copy text of your edit of 02-old-name.md'))
    expect((await within(panel()).findByRole('status')).textContent).toBe('Copied')
    expect(copied.mock.calls).toEqual([[EDITED]])
    fireEvent.click(await button('Hide text of your edit of 02-old-name.md'))
    expect(within(panel()).queryByText(/An hour of typing\./u)).toBeNull()
    expect(within(panel()).queryByRole('status')).toBeNull()
    openSpec()
    expect(panel()).toBeTruthy()
    expect(callsOf('epic.discard')).toEqual([])
  })

  it('a refused clipboard opens the text to select', async () => {
    gone()
    copied.mockRejectedValue(new Error('no'))
    fireEvent.click(await button('Copy text of your edit of 02-old-name.md'))
    expect((await within(panel()).findByRole('alert')).textContent).toContain('could not be copied')
    expect(within(panel()).getByText(/An hour of typing\./u)).toBeTruthy()
  })

  it('«Discard edit» takes it away with the version shown; «Undo» brings it back, with the focus', async () => {
    const { again, onEdited } = gone()
    fireEvent.click(await button('Discard edit of 02-old-name.md'))
    const back = await button('Undo the discard of 02-old-name.md')
    expect(callsOf('epic.discard').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: OLD_PATH, version: VERSION }])
    expect(onEdited).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(document.activeElement).toBe(back))
    again([])
    expect(within(panel()).queryByTestId('epic-gone-edit')).toBeNull()
    const kept = files.get(OLD_PATH)!
    fireEvent.click(back)
    await waitFor(() => expect(callsOf('epic.undo').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: OLD_PATH, version: { kind: 'main', blob: MAIN, edit: null } }]))
    await waitFor(() => expect(onEdited).toHaveBeenCalledTimes(2))
    files.set(OLD_PATH, kept)
    again([...GONE])
    const show = await button('Show text of your edit of 02-old-name.md')
    await waitFor(() => expect(document.activeElement).toBe(show))
    expect(screen.queryByTestId('epic-discarded-edit')).toBeNull()
  })

  it('a refused «Discard edit» leaves the edit and says why; one of a newer edit reads again', async () => {
    const { onEdited } = gone()
    undoRefusal = 'no room on the disk'
    fireEvent.click(await button('Discard edit of 02-old-name.md'))
    expect((await within(panel()).findByRole('alert')).textContent).toContain('no room on the disk')
    expect(onEdited).not.toHaveBeenCalled()
    undoRefusal = `${OLD_PATH}: the unsaved edit changed since it was read: nothing was kept or taken away`
    fireEvent.click(await button('Discard edit of 02-old-name.md'))
    await waitFor(() => expect(onEdited).toHaveBeenCalled())
    expect(screen.queryByTestId('epic-discarded-edit')).toBeNull()
  })

  it('a refused «Undo» of a discard keeps the way back and says why', async () => {
    gone()
    fireEvent.click(await button('Discard edit of 02-old-name.md'))
    undoRefusal = 'no room on the disk'
    fireEvent.click(await button('Undo the discard of 02-old-name.md'))
    expect((await within(panel()).findByRole('alert')).textContent).toContain('no room on the disk')
    expect(await button('Undo the discard of 02-old-name.md')).toBeTruthy()
  })

  it('an «Undo» refused because another window brought the edit back shows the edit', async () => {
    const { onEdited } = gone()
    fireEvent.click(await button('Discard edit of 02-old-name.md'))
    undoRefusal = `${OLD_PATH}: the unsaved edit changed since it was read: nothing was kept or taken away`
    fireEvent.click(await button('Undo the discard of 02-old-name.md'))
    expect(await button('Show text of your edit of 02-old-name.md')).toBeTruthy()
    expect(screen.queryByTestId('epic-discarded-edit')).toBeNull()
    expect(onEdited).toHaveBeenCalledTimes(2)
  })

  it('a Linked machine without full access shows and copies the text, and discards nothing', async () => {
    state.readOnly = 'The Mac gives this Machine read-only access'
    gone()
    expect(await button('Copy text of your edit of 02-old-name.md')).toBeTruthy()
    expect(within(panel()).queryByRole('button', { name: /^Discard/u })).toBeNull()
  })

  it('no such edit: nothing over the tabs; axe finds no violation with one', async () => {
    const plain = setup({ edits: [{ path: SPEC_PATH, shown: `.scratch/${EPIC}/spec.md`, conflict: true }] })
    expect(screen.queryByRole('region', { name: 'Edits of files main no longer has' })).toBeNull()
    plain.unmount()
    const { container } = gone()
    fireEvent.click(await button('Show text of your edit of 02-old-name.md'))
    expect(await axeViolations(container)).toEqual([])
  })
})

describe('Silent mode', () => {
  it('«Done» is the write: epic.edit with the version on disk; no mark and no «Save»', async () => {
    setup({ mode: 'silent', edits: [] })
    openSpec()
    fireEvent.click(editButton('Problem'))
    const { view } = await editorOf('Problem')
    type(view, '## Problem\n\nThe till is fast.\n')
    fireEvent.click(done())
    await waitFor(() => expect(within(specText()).getByText('The till is fast.')).toBeTruthy())
    expect(callsOf('epic.edit')[0]!.input).toMatchObject({ path: SPEC_PATH, version: { kind: 'disk', sha256: 'c'.repeat(64), mtimeMs: 1 }, heading: '## Problem' })
    expect(screen.queryByText('not in main yet')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Save/u })).toBeNull()
  })

  it('a file changed on disk: nothing is written, both versions are shown, and the text typed is not lost', async () => {
    setup({ mode: 'silent' })
    openSpec()
    fireEvent.click(editButton('Problem'))
    const { view } = await editorOf('Problem')
    type(view, '## Problem\n\nMine.\n')
    // An agent rewrote the section meanwhile.
    files.set(SPEC_PATH, { ...files.get(SPEC_PATH)!, text: SPEC.replace('The till is slow.', 'The agent says.'), version: { kind: 'disk', sha256: 'e'.repeat(64), mtimeMs: 3 } })
    editRefusal = `${SPEC_PATH} changed on disk since it was read: nothing was written; read it again to see both versions`
    fireEvent.click(done())
    const both = await screen.findByRole('region', { name: 'Both versions of «Problem»' })
    expect(within(both).getByText('Your text')).toBeTruthy()
    expect(within(both).getByText('On disk now')).toBeTruthy()
    expect(within(both).getByText(/Mine\./u)).toBeTruthy()
    expect(within(both).getByText(/The agent says\./u)).toBeTruthy()
    // Editing again starts from the typed text, over the version now on disk.
    editRefusal = null
    fireEvent.click(within(both).getByRole('button', { name: 'Edit again over the version on disk' }))
    const again = await editorOf('Problem')
    expect(again.view.state.doc.toString()).toBe('## Problem\n\nMine.\n')
    fireEvent.click(done())
    await waitFor(() => expect(callsOf('epic.edit')).toHaveLength(2))
    expect(callsOf('epic.edit')[1]!.input).toMatchObject({ version: { kind: 'disk', sha256: 'e'.repeat(64), mtimeMs: 3 }, text: '## Problem\n\nMine.\n' })
  })

  it('another refusal stays with the editor open, its text kept', async () => {
    setup({ mode: 'silent' })
    openSpec()
    fireEvent.click(editButton('Problem'))
    const { view } = await editorOf('Problem')
    type(view, '## Problem\n\nKept.\n')
    editRefusal = 'the file is not UTF-8 text'
    fireEvent.click(done())
    expect((await screen.findByRole('alert')).textContent).toContain('the file is not UTF-8 text')
    expect(view.state.doc.toString()).toBe('## Problem\n\nKept.\n')
  })
})

// ── Undo ──────────────────────────────────────────────────────────────────────

describe('«Undo»', () => {
  it.each(['full', 'silent'] as const)('in %s mode puts back the text before the last edit, through epic.undo', async (each) => {
    const edited = SPEC.replace('One till per shop.', 'Two tills per shop.')
    setup({ mode: each, specFile: { text: edited, undo: true, pending: each === 'full' ? { base: MAIN, main: null } : null } })
    openSpec()
    expect(within(specText()).getByText('Two tills per shop.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo the last edit of spec.md' }))
    await waitFor(() => expect(within(specText()).getByText('One till per shop.')).toBeTruthy())
    expect(callsOf('epic.undo').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: SPEC_PATH, version: each === 'full' ? { kind: 'main', blob: MAIN } : { kind: 'disk', sha256: 'c'.repeat(64), mtimeMs: 1 } }])
    expect(screen.queryByRole('button', { name: 'Undo the last edit of spec.md' })).toBeNull()
  })
})

// ── the keyboard and axe ─────────────────────────────────────────────────────

describe('the keyboard and axe', () => {
  it('the focus goes into the editor on «Edit»; Esc keeps the text and the overview, the focus goes to «Done»; after «Done» it is back on «Edit»', async () => {
    const onBack = vi.fn()
    mode = 'full'
    const read = readOf()
    files = new Map([[SPEC_PATH, { ...read.specFile!, text: read.spec! }]])
    render(<EpicOverviewView projectId={PROJECT} read={read} onBack={onBack} />)
    openSpec()
    editButton('Problem').focus()
    fireEvent.click(editButton('Problem'))
    const { box, view } = await editorOf('Problem')
    await waitFor(() => expect(document.activeElement).toBe(box))
    type(view, '## Problem\n\nTyped.\n')
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(onBack).not.toHaveBeenCalled()
    expect(view.state.doc.toString()).toBe('## Problem\n\nTyped.\n')
    expect(document.activeElement).toBe(done())
    fireEvent.click(done())
    await waitFor(() => expect(document.activeElement).toBe(editButton('Problem')))
  })

  it('finds no violation with the editor open and with an edit not in main yet', async () => {
    const { container } = setup({ specFile: { undo: true, pending: { base: MAIN, main: null } }, edits: [{ path: SPEC_PATH, shown: `.scratch/${EPIC}/spec.md`, conflict: false }] })
    openSpec()
    expect(await axeViolations(container)).toEqual([])
    fireEvent.click(editButton('Decision'))
    await editorOf('Decision')
    expect(await axeViolations(container)).toEqual([])
  })

  it('the table of contents leads to the right heading while a section above it is in the editor', async () => {
    const { rerender, onEdited } = setup()
    openSpec()
    fireEvent.click(editButton('Problem'))
    await editorOf('Problem')
    // The overview read again meanwhile: the tab draws anew with the Problem heading in the editor, not in the text.
    rerender(<EpicOverviewView projectId={PROJECT} read={readOf()} onBack={() => {}} onEdited={onEdited} />)
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections of the spec' })).getByRole('link', { name: 'Decision' }))
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.textContent).toBe('Decision')
  })
})

// ── the typed text is kept until «Done» or «Discard» ────────────────────────

describe('the draft', () => {
  it('survives another tab: back on Spec the section is still in the editor with the typed text', async () => {
    setup()
    openSpec()
    fireEvent.click(editButton('Decision'))
    type((await editorOf('Decision')).view, '## Decision\n\nTyped, not saved.\n')
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }))
    expect(screen.queryByRole('textbox', { name: 'Markdown of «Decision»' })).toBeNull()
    openSpec()
    expect((await editorOf('Decision')).view.state.doc.toString()).toBe('## Decision\n\nTyped, not saved.\n')
    expect(callsOf('epic.edit')).toEqual([])
  })

  it('survives a Ticket collapsed and opened again', async () => {
    setup()
    fireEvent.click(screen.getByRole('tab', { name: 'Tickets' }))
    const toggle = screen.getByTestId('epic-overview-ticket-toggle')
    fireEvent.click(toggle)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit «Result»' }))
    type((await editorOf('Result')).view, '## Result\n\nHalf typed.\n')
    fireEvent.click(toggle)
    expect(screen.queryByRole('textbox', { name: 'Markdown of «Result»' })).toBeNull()
    fireEvent.click(toggle)
    expect((await editorOf('Result')).view.state.doc.toString()).toBe('## Result\n\nHalf typed.\n')
  })

  it('survives the overview closed and opened again (the view drawn anew, as after Esc on «Done»)', async () => {
    const first = setup()
    openSpec()
    fireEvent.click(editButton('Problem'))
    type((await editorOf('Problem')).view, '## Problem\n\nStill here.\n')
    first.unmount()
    setup()
    openSpec()
    expect((await editorOf('Problem')).view.state.doc.toString()).toBe('## Problem\n\nStill here.\n')
    fireEvent.click(done())
    await waitFor(() => expect(callsOf('epic.edit').map((call) => (call.input as { text: string }).text)).toEqual(['## Problem\n\nStill here.\n']))
  })

  const DISCARD = 'Discard your text of «Decision»'

  it('«Discard your text» under the editor shows the section as the file has it, writes nothing, and the focus is back on «Edit»', async () => {
    setup()
    openSpec()
    fireEvent.click(editButton('Decision'))
    type((await editorOf('Decision')).view, '## Decision\n\nNot this.\n')
    editRefusal = 'the disk is full'
    fireEvent.click(done())
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: DISCARD }))
    await waitFor(() => expect(document.activeElement).toBe(editButton('Decision')))
    // The refusal of the discarded text goes with it.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(specText()).getByText('One till per shop.', { selector: 'p' })).toBeTruthy()
    fireEvent.click(editButton('Decision'))
    expect((await editorOf('Decision')).view.state.doc.toString()).toBe('## Decision\n\nOne till per shop.\n')
    expect(callsOf('epic.edit')).toHaveLength(1)
  })

  it('with read-only access meanwhile, «Discard your text» still ends the open section', async () => {
    const first = setup()
    openSpec()
    fireEvent.click(editButton('Decision'))
    type((await editorOf('Decision')).view, '## Decision\n\nNot this.\n')
    first.unmount()
    state.readOnly = 'The Mac gives this Machine read-only access'
    setup()
    openSpec()
    await editorOf('Decision')
    fireEvent.click(screen.getByRole('button', { name: DISCARD }))
    expect(screen.queryByRole('textbox', { name: 'Markdown of «Decision»' })).toBeNull()
    expect(within(specText()).getByText('One till per shop.', { selector: 'p' })).toBeTruthy()
  })

  it('«Discard your text» while «Done» waits for its answer does nothing: the answer decides', async () => {
    setup({ mode: 'silent' })
    openSpec()
    fireEvent.click(editButton('Decision'))
    type((await editorOf('Decision')).view, '## Decision\n\nWritten.\n')
    fireEvent.click(done())
    fireEvent.click(screen.getByRole('button', { name: DISCARD }))
    expect(screen.getByRole('textbox', { name: 'Markdown of «Decision»' })).toBeTruthy()
    await waitFor(() => expect(within(specText()).getByText('Written.', { selector: 'p' })).toBeTruthy())
  })

  describe.each(['full', 'silent'] as const)('«Done» again after its answer was lost, in %s mode', (each) => {
    const now = (text: string) =>
      fileOf(SPEC_PATH, text, each, {
        version: each === 'full' ? { kind: 'main', blob: MAIN, edit: 'e'.repeat(64) } : { kind: 'disk', sha256: 'e'.repeat(64), mtimeMs: 3 },
        pending: each === 'full' ? { base: MAIN, main: null } : null,
        undo: true,
      })
    /** «Done» on «Problem» with `text` over a file that is `file` by now. */
    async function doneOver(text: string, file: string) {
      const view = setup({ mode: each })
      openSpec()
      fireEvent.click(editButton('Problem'))
      type((await editorOf('Problem')).view, text)
      files.set(SPEC_PATH, now(file))
      editRefusal = `${SPEC_PATH} changed since it was read`
      fireEvent.click(done())
      return view
    }
    const problem = '## Problem\n\nThe till is slow.\n'

    it.each([
      ['the text', '## Problem\n\nMine.\n', 'Problem'],
      ['the text without its last line ending', '## Problem\n\nMine.', 'Problem'],
      ['a renamed section', '## Trouble\n\nMine.\n', 'Trouble'],
      ['two sections typed in one', '## Problem\n\nMine.\n\n## More\n\nAlso mine.\n', 'Problem'],
    ])('%s is in the file already: the section closes as written', async (_what, text, title) => {
      // CRLF as an agent's editor may have left it.
      const { onEdited } = await doneOver(text, SPEC.replace(problem, text.endsWith('\n') ? text : `${text}\n`).replaceAll('\n', '\r\n'))
      await waitFor(() => expect(document.activeElement).toBe(editButton(title)))
      expect(screen.queryByRole('region', { name: /^Both versions of/u })).toBeNull()
      expect(within(specText()).queryAllByText('not in main yet')).toHaveLength(each === 'full' ? 1 : 0)
      expect(onEdited).toHaveBeenCalled()
      expect(callsOf('epic.edit')).toHaveLength(1)
    })

    it('a section taken out whole is gone from the file already: nothing is shown as refused', async () => {
      await doneOver('', SPEC.replace(`${problem}\n`, ''))
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Markdown of «Problem»' })).toBeNull())
      expect(screen.queryByRole('region')).toBeNull()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it.each([
      ['more than the text', '## Problem\n\nMine.\n', '## Problem\n\nMine.\n\nAnd theirs.\n'],
      ['only the first of two sections typed', '## Problem\n\nMine.\n\n## More\n\nAlso mine.\n', '## Problem\n\nMine.\n'],
      ['the section still, and the person took it out', '', '## Problem\n\nTheirs.\n'],
    ])('the file has %s: both versions as ever', async (_what, text, theirs) => {
      await doneOver(text, SPEC.replace(problem, theirs))
      expect(await screen.findByRole('region', { name: 'Both versions of «Problem»' })).toBeTruthy()
    })
  })

  it('keeps the same editor when a read adds a section above it', async () => {
    const { rerender, onEdited } = setup()
    openSpec()
    fireEvent.click(editButton('Decision'))
    const { box, view } = await editorOf('Decision')
    type(view, '## Decision\n\nMine.\n')
    const moved = readOf({ specFile: { text: SPEC.replace('## Problem', '## Context\n\nAdded by an agent.\n\n## Problem') } })
    rerender(<EpicOverviewView projectId={PROJECT} read={moved} onBack={() => {}} onEdited={onEdited} />)
    expect(within(specText()).getByText('Added by an agent.')).toBeTruthy()
    expect(box.isConnected).toBe(true)
    expect(view.state.doc.toString()).toBe('## Decision\n\nMine.\n')
  })

  it('stays readable when a read takes its section away, until it is discarded', async () => {
    const { rerender, onEdited } = setup()
    openSpec()
    fireEvent.click(editButton('Decision'))
    type((await editorOf('Decision')).view, '## Decision\n\nMine.\n')
    const renamed = readOf({ specFile: { text: SPEC.replace('## Decision', '## Choice') } })
    rerender(<EpicOverviewView projectId={PROJECT} read={renamed} onBack={() => {}} onEdited={onEdited} />)
    const kept = screen.getByRole('region', { name: 'Your text of «Decision»' })
    expect(within(kept).getByText(/Mine\./u)).toBeTruthy()
    fireEvent.click(within(kept).getByRole('button', { name: 'Discard your text' }))
    expect(screen.queryByRole('region', { name: 'Your text of «Decision»' })).toBeNull()
    expect(editButton('Choice')).toBeTruthy()
  })

  it('a refused write in Silent mode stays in both versions when another section is opened', async () => {
    setup({ mode: 'silent' })
    openSpec()
    fireEvent.click(editButton('Problem'))
    type((await editorOf('Problem')).view, '## Problem\n\nMine.\n')
    files.set(SPEC_PATH, { ...files.get(SPEC_PATH)!, text: SPEC.replace('The till is slow.', 'The agent says.'), version: { kind: 'disk', sha256: 'e'.repeat(64), mtimeMs: 3 } })
    editRefusal = `${SPEC_PATH} changed on disk since it was read: nothing was written; read it again to see both versions`
    fireEvent.click(done())
    await screen.findByRole('region', { name: 'Both versions of «Problem»' })
    fireEvent.click(editButton('Decision'))
    await editorOf('Decision')
    const both = screen.getByRole('region', { name: 'Both versions of «Problem»' })
    expect(within(both).getByText(/Mine\./u)).toBeTruthy()
    fireEvent.click(within(both).getByRole('button', { name: 'Discard your text' }))
    expect(screen.queryByRole('region', { name: 'Both versions of «Problem»' })).toBeNull()
  })

  /** Silent mode: «Mine.» typed in «Problem», refused because an agent rewrote the file; `undo` of the file as given. */
  async function refused(undo: boolean): Promise<HTMLElement> {
    setup({ mode: 'silent' })
    openSpec()
    fireEvent.click(editButton('Problem'))
    type((await editorOf('Problem')).view, '## Problem\n\nMine.\n')
    files.set(SPEC_PATH, { ...files.get(SPEC_PATH)!, text: SPEC.replace('The till is slow.', 'The agent says.'), version: { kind: 'disk', sha256: 'e'.repeat(64), mtimeMs: 3 }, undo })
    editRefusal = `${SPEC_PATH} changed on disk since it was read: nothing was written; read it again to see both versions`
    fireEvent.click(done())
    return screen.findByRole('region', { name: 'Both versions of «Problem»' })
  }

  it('a section with a refused write has no plain «Edit»: only editing again over the version on disk, or discarding', async () => {
    const both = await refused(false)
    expect(screen.queryByRole('button', { name: 'Edit «Problem»' })).toBeNull()
    expect(editButton('Decision')).toBeTruthy()
    expect(within(both).getByRole('button', { name: 'Edit again over the version on disk' })).toBeTruthy()
    fireEvent.click(within(both).getByRole('button', { name: 'Discard your text' }))
    expect(editButton('Problem')).toBeTruthy()
  })

  it('«Undo» of the file keeps the refused text, beside the file as Undo left it', async () => {
    await refused(true)
    fireEvent.click(screen.getByRole('button', { name: 'Undo the last edit of spec.md' }))
    await waitFor(() => expect(callsOf('epic.undo')).toHaveLength(1))
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Both versions of «Problem»' })).queryByText(/The agent says\./u)).toBeNull())
    const both = screen.getByRole('region', { name: 'Both versions of «Problem»' })
    expect(within(both).getByText(/Mine\./u)).toBeTruthy()
    expect(within(both).getByText(/The till is slow\./u)).toBeTruthy()
  })
})

// ── Materials ─────────────────────────────────────────────────────────────────

describe('a document of the Materials tab', () => {
  it('has «Edit» on its sections and is edited through epic.edit by its path', async () => {
    setup({ materials: [NOTE_MATERIAL] })
    fireEvent.click(screen.getByRole('tab', { name: 'Materials' }))
    fireEvent.click(screen.getByRole('button', { name: NOTE_MATERIAL.shown }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit «Notes»' }))
    const { view } = await editorOf('Notes')
    expect(view.state.doc.toString()).toBe('## Notes\n\nCards only.\n')
    type(view, '## Notes\n\nCards and cash.\n')
    fireEvent.click(done())
    await waitFor(() => expect(screen.getByText('Cards and cash.')).toBeTruthy())
    expect(callsOf('epic.edit').map((call) => call.input)).toEqual([{ projectId: PROJECT, epic: EPIC, path: NOTE_PATH, version: { kind: 'main', blob: MAIN }, heading: '## Notes', text: '## Notes\n\nCards and cash.\n', was: '## Notes\n\nCards only.\n' }])
  })
})
