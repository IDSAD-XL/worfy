// The comments on lines of the Changes screen (worfy-changes-view tickets 05 and 08): the view
// src/renderer/changes/ChangesView.tsx with its comments (changes/line-comments.tsx, LineComment.tsx, Tray.tsx), over a bridge that answers
// the `changes.*` channels as main would. What is checked is what the user sees and what the store of the Session in
// «To» holds (session/quote-store.ts), the store that Session's input field lists:
// - «+» in the gutter, the key c on a line clicked, and a range (a click, then a click with Shift) open the popover
//   on those lines; Save puts the comment into the Session's store and under its last line;
// - the tray lists the comments of the Session in «To», its comments on messages too;
// - another Session in «To» takes the comments on code of this Ticket; the comments on messages stay;
// - Send sends one message with the section of the comments on lines;
// - a read-only screen has no «+», no c and no tray, and its diff reads;
// - what is written and not saved or sent stays with its Ticket while another one is shown, and a comment is saved on the
//   commit and the lines its popover was opened on (worfy-polish ticket 340);
// - a comment, sent or not, stands under its own line, not under the same number of another commit (worfy-polish ticket 384).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChangesScreen, ChangesView } from '../../src/renderer/changes/ChangesView'
import { closeChanges, openChanges, useChangesView } from '../../src/renderer/changes/open'
import { addSeenHeads, forgetSeenHeadsInMemory, seenHead, seenHeadsKey } from '../../src/renderer/changes/seen-heads'
import { addSentLines, changeSentLines, forgetSentLinesInMemory, readSentLines, SENT_CODE_LINES, SENT_LINE_CHARS, SENT_LINES_KEPT, sentLinesKey, type SentLine } from '../../src/renderer/changes/sent-lines'
import type { CodeComment, MessageComment } from '../../src/renderer/session/quote-comments'
import { setView, useNavigation } from '../../src/renderer/session/navigation'
import { addDraft, bringCode, forgetQuotesInMemory, quoteKey, quotesRenamed, readQuotes, removeDrafts } from '../../src/renderer/session/quote-store'
import { toasts } from '../../src/renderer/toast/toasts'
import type { AttachmentSource } from '../../src/shared/agent/attachments'
import type { ChangedFile, DiffLine, FileDiff } from '../../src/shared/changes/types'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'

let readOnly: string | null = null
/** A move of the pointer with its main button held: a drag of «+». */
const PRESSED = { buttons: 1 }
// An image of a comment is read and scaled in the window (canvas, createImageBitmap), which jsdom has
// not: the test gives the source as it would be.
vi.mock('../../src/renderer/session/comment-image', () => ({
  readCommentImage: (file: File): Promise<AttachmentSource> => Promise.resolve({ kind: 'pasted', name: file.name, data: 'AAAA' }),
}))
vi.mock('../../src/renderer/projects/useProjects', async (original) => ({ ...(await original<typeof import('../../src/renderer/projects/useProjects')>()), useReadOnly: () => readOnly }))

const ROOT = '/Users/test/projects/demo'
const PROJECT = 'demo-0000000d'
const PATH = 'src/orders/cart.ts'
const KEY_A = quoteKey(PROJECT, 'session:a', 'sdk-a')
const KEY_ORCH = quoteKey(PROJECT, 'orchestrator', 'orch-sdk')

const TICKET: Ticket = {
  epic: 'demo',
  num: 3,
  slug: 'cart',
  title: '03 — Cart',
  statusRaw: 'claimed',
  state: 'work',
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: 'demo/03',
}

const changed = (path: string): ChangedFile => ({ path, oldPath: null, status: 'M', additions: 2, deletions: 1, binary: false, oldMode: '100644', newMode: '100644', oldBlob: 'a', newBlob: 'b', untracked: false, workflow: false, fold: null })

const line = (kind: DiffLine['kind'], text: string, oldLine: number | null, newLine: number | null): DiffLine => ({ kind, text, oldLine, newLine, crlf: false, noNewline: false })

const CART_DIFF: FileDiff = {
  kind: 'hunks',
  path: PATH,
  oldPath: null,
  oldMode: '100644',
  newMode: '100644',
  whole: false,
  hunks: [
    {
      header: '@@ -1,3 +1,4 @@',
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 4,
      section: '',
      lines: [line('context', "import { sum } from './money'", 1, 1), line('del', '  taxRate: number', 2, null), line('add', '  discount?: Discount', null, 2), line('add', 'const MAX = 0.5', null, 3), line('context', '}', 3, 4)],
    },
  ],
}

const TARGETS = {
  targets: [
    { kind: 'session', nodeId: 'session:a', sessionId: 'sdk-a', title: 'Session sdk-a', lastAt: 1 },
    { kind: 'orchestrator', nodeId: 'orchestrator', sessionId: 'orch-sdk', title: 'Orchestrator', lastAt: null },
  ],
  defaultNodeId: 'session:a',
  autopilot: false,
}

let calls: { channel: string; input: Record<string, unknown> }[]
let targets: unknown
/** The head `changes.list` names, and its files. */
let head: string
let listed: () => ChangedFile[]
/** The scopes `changes.scopes` offers, and the Ticket's commits. */
let scopeKinds: string[]
let commits: { sha: string; short: string; author: string; date: string; subject: string }[]
/** The patch `changes.file` answers with, by what it is asked. */
let fileDiff: (input: Record<string, unknown>) => FileDiff
/** Channels whose answer waits for the test: the promise the bridge waits on, by channel. */
let held: Map<string, Promise<void>>
/** What a channel refuses with, instead of its answer. */
let refusals: Record<string, string>
/** The Session the Orchestrator's Node runs when Send asks for it. */
let startedAs: string
/** What main answers `agent.send` with. */
let sendAnswer: (input: Record<string, unknown>) => unknown

/** Holds the answers of a channel until the function returned is called. */
function hold(channel: string): () => Promise<void> {
  let release = () => {}
  held.set(
    channel,
    new Promise<void>((done) => {
      release = done
    }),
  )
  return async () => {
    held.delete(channel)
    release()
    await settle()
  }
}

function answer(channel: string, input: Record<string, unknown>): unknown {
  const base = { ref: 'origin/main', from: 'worktree.base', mergeBase: '4f9c2e1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }
  switch (channel) {
    case 'projects.list':
      return { projects: [{ id: PROJECT, name: 'demo', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }
    case 'workflow.open':
      return { root: ROOT, epics: [{ epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }], tickets: [TICKET], error: null, branchErrors: [] } satisfies WorkflowModel
    case 'changes.scopes':
      return { repos: [{ repo: 'demo', kind: 'worktree', branch: 'demo/03', headSha: 'c0ffee1', base, scopes: scopeKinds, branches: ['main'], error: null, checkout: ROOT, worktree: '.claude/worktrees/03' }] }
    case 'changes.list':
      return { repos: [{ repo: 'demo', kind: 'worktree', branch: 'demo/03', scope: (input.scope as { kind: string }).kind, base, headSha: head, workTree: true, files: listed(), additions: 2, deletions: 1, error: null }] }
    case 'changes.file':
      return { file: fileDiff(input) }
    case 'changes.commits':
      return { base, commits }
    case 'changes.targets':
      return targets
    case 'sessions.start':
      return { projectId: PROJECT, nodeId: input.nodeId, vendor: 'claude', sessionId: 'sdk-a', sdkSessionId: 'sdk-a', state: 'idle', error: null, cwd: ROOT, model: null, version: 1 }
    case 'orchestrator.open':
      return { projectId: PROJECT, nodeId: 'orchestrator', sessionId: startedAs, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 }
    case 'agent.send':
      return sendAnswer(input)
    default:
      return { closed: true }
  }
}

beforeEach(() => {
  readOnly = null
  calls = []
  targets = TARGETS
  head = 'c0ffee1'
  listed = () => [changed(PATH)]
  scopeKinds = ['all', 'uncommitted']
  commits = []
  fileDiff = () => CART_DIFF
  held = new Map()
  refusals = {}
  startedAs = 'orch-sdk'
  sendAnswer = () => undefined
  globalThis.localStorage.clear()
  forgetQuotesInMemory()
  forgetSentLinesInMemory()
  forgetSeenHeadsInMemory()
  // The scope a test picked and what it wrote live in the window's store past it: each test starts on All changes, with nothing written.
  useChangesView.setState({ scopes: {}, writing: {} })
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: Record<string, unknown>) => {
      calls.push({ channel, input })
      return (held.get(channel) ?? Promise.resolve()).then(() => {
        const refused = refusals[channel]
        return refused === undefined ? { ok: true, value: answer(channel, input) } : { ok: false, error: refused }
      })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  forgetQuotesInMemory()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 20))
  })

async function open() {
  setView('changes')
  render(<ChangesView projectId={PROJECT} root={ROOT} subject={{ epic: 'demo', num: 3 }} back="canvas" active />)
  await screen.findAllByTestId('changes-line')
  await settle()
}

/** The row of a line of the new side (or the old one). */
const row = (number: number, side: 'old' | 'new' = 'new'): HTMLElement => screen.getAllByTestId('changes-line').find((each) => each.dataset.side === side && each.dataset.line === String(number))!

async function writeAndSave(text: string) {
  const popover = await screen.findByTestId('changes-comment-popover')
  fireEvent.change(within(popover).getByTestId('changes-comment-text'), { target: { value: text } })
  fireEvent.click(within(popover).getByTestId('changes-comment-save'))
  await settle()
}

const codeComment = (over: Partial<CodeComment> = {}): CodeComment => ({
  kind: 'code',
  id: 'c-old',
  path: PATH,
  repository: ROOT,
  side: 'new',
  startLine: 3,
  endLine: 3,
  code: 'const MAX = 0.5',
  commit: null,
  subject: { kind: 'ticket', epic: 'demo', number: '03' },
  worktree: '.claude/worktrees/03',
  branch: 'demo/03',
  text: 'Why 0.5?',
  images: [],
  at: 1,
  ...over,
})

const messageComment: MessageComment = { id: 'q-1', anchor: 'm1#00000000', start: 0, end: 5, quote: 'Hello there', text: 'what?', images: [], messageAt: null, at: 2 }

describe('a comment on lines', () => {
  it('«+» in the gutter opens the popover on its line; Save puts it into the store of the Session in «To» and under the line', async () => {
    await open()
    fireEvent.click(within(row(2)).getByTestId('changes-line-plus'))
    const popover = await screen.findByTestId('changes-comment-popover')
    expect(within(popover).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:2 · new side`)
    expect(within(popover).getByTestId('changes-comment-code').textContent).toBe('  discount?: Discount')
    await writeAndSave('Keep the old name')
    const [saved] = readQuotes(KEY_A).drafts as CodeComment[]
    expect(saved).toMatchObject({ kind: 'code', path: PATH, repository: ROOT, side: 'new', startLine: 2, endLine: 2, code: '  discount?: Discount', commit: null, worktree: '.claude/worktrees/03', branch: 'demo/03', text: 'Keep the old name', subject: { kind: 'ticket', epic: 'demo', number: '03' } })
    const box = screen.getByTestId('changes-comment')
    expect(box.textContent).toContain('Keep the old name')
    expect(screen.getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file')
  })

  it('the key c opens the popover on the line clicked; a click with Shift makes a range', async () => {
    await open()
    const body = screen.getByTestId('changes-body')
    fireEvent.click(row(2).querySelector('.w-changes__code')!)
    fireEvent.keyDown(body, { key: 'c' })
    let popover = await screen.findByTestId('changes-comment-popover')
    expect(within(popover).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:2 · new side`)
    fireEvent.click(within(popover).getByTestId('changes-comment-cancel'))
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()

    fireEvent.click(row(4).querySelector('.w-changes__code')!, { shiftKey: true })
    expect(row(2).classList.contains('is-picked') && row(3).classList.contains('is-picked') && row(4).classList.contains('is-picked')).toBe(true)
    fireEvent.keyDown(body, { key: 'c' })
    popover = await screen.findByTestId('changes-comment-popover')
    expect(within(popover).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:2–4 · new side`)
    expect(within(popover).getByTestId('changes-comment-code').textContent).toBe('  discount?: Discount\nconst MAX = 0.5\n}')
    await writeAndSave('One block')
    expect((readQuotes(KEY_A).drafts as CodeComment[]).map((each) => [each.startLine, each.endLine])).toEqual([[2, 4]])
  })

  // worfy-polish 432: one rule with the message field (session/attach-files.ts, pastedImages).
  it('a pasted picture is attached; the text of copied cells is left to the field, though a picture of them is beside it', async () => {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: Record<string, unknown>) => Promise<unknown> }
    const shared = bridge.invoke
    bridge.invoke = (channel, input) => (channel === 'agent.attach' ? Promise.resolve({ ok: true, value: { results: [{ ok: true, attachment: { kind: 'image', name: 'image.png', mediaType: 'image/png', size: 4, data: 'AAAA' } }] } }) : shared(channel, input))
    await open()
    fireEvent.click(within(row(2)).getByTestId('changes-line-plus'))
    const popover = await screen.findByTestId('changes-comment-popover')
    const field = within(popover).getByTestId('changes-comment-text')
    const clipboard = (plain: string) => ({ clipboardData: { files: [new File(['x'], 'image.png', { type: 'image/png' })], getData: (type: string) => (type === 'text/plain' ? plain : '') } })
    // fireEvent returns false when a handler cancelled the default: true means the text reaches the field.
    expect(fireEvent.paste(field, clipboard('North\t120\n'))).toBe(true)
    await settle()
    expect(within(popover).queryAllByTestId('changes-comment-image')).toEqual([])
    expect(fireEvent.paste(field, clipboard(''))).toBe(false)
    await vi.waitFor(() => expect(within(popover).getAllByTestId('changes-comment-image')).toHaveLength(1))
  })

  // worfy-polish 136: Esc in the field closed a changed popover too, and the text typed was gone.
  it('Esc keeps a changed popover with its text, closes an unchanged one; Cancel closes a changed one', async () => {
    await open()
    fireEvent.click(within(row(2)).getByTestId('changes-line-plus'))
    let popover = await screen.findByTestId('changes-comment-popover')
    let field = within(popover).getByTestId('changes-comment-text') as HTMLTextAreaElement
    expect(document.activeElement).toBe(field)
    fireEvent.change(field, { target: { value: 'Keep the old name' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    await settle()
    popover = screen.getByTestId('changes-comment-popover')
    expect((within(popover).getByTestId('changes-comment-text') as HTMLTextAreaElement).value).toBe('Keep the old name')

    fireEvent.click(within(popover).getByTestId('changes-comment-cancel'))
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(readQuotes(KEY_A).drafts).toEqual([])

    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    popover = await screen.findByTestId('changes-comment-popover')
    field = within(popover).getByTestId('changes-comment-text') as HTMLTextAreaElement
    fireEvent.keyDown(field, { key: 'Escape' })
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    // Each Esc took only the popover: the view stays (worfy-changes-view ticket 08).
    expect(useNavigation.getState().view).toBe('changes')
  })

  // worfy-changes-view ticket 09 (D2): a range is picked by dragging «+», as on GitHub, and a hint says how to comment.
  it('dragging «+» over lines opens the popover on the range; the hint stands under its last line; Esc takes the pick, the next Esc goes back', async () => {
    await open()
    fireEvent.mouseDown(within(row(2)).getByTestId('changes-line-plus'))
    fireEvent.mouseMove(row(3).querySelector('.w-changes__code')!, PRESSED)
    fireEvent.mouseMove(row(4).querySelector('.w-changes__code')!, PRESSED)
    fireEvent.mouseUp(row(4).querySelector('.w-changes__code')!)
    const popover = await screen.findByTestId('changes-comment-popover')
    expect(within(popover).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:2–4 · new side`)
    expect(screen.queryByTestId('changes-pick-hint')).toBeNull()
    fireEvent.click(within(popover).getByTestId('changes-comment-cancel'))
    await settle()
    const hint = screen.getByTestId('changes-pick-hint')
    expect(hint.textContent).toBe('Comment on lines 2–4 (c)')
    expect(row(4).compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hint.compareDocumentPosition(row(3)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeFalsy()
    fireEvent.click(hint)
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:2–4 · new side`)
    await writeAndSave('One block')
    expect((readQuotes(KEY_A).drafts as CodeComment[]).map((each) => [each.startLine, each.endLine])).toEqual([[2, 4]])

    fireEvent.click(row(3).querySelector('.w-changes__code')!)
    expect(screen.getByTestId('changes-pick-hint').textContent).toBe('Comment on line 3 (c)')
    fireEvent.keyDown(screen.getByTestId('changes-body'), { key: 'Escape' })
    expect(screen.queryByTestId('changes-pick-hint')).toBeNull()
    expect(useNavigation.getState().view).toBe('changes')
    fireEvent.keyDown(screen.getByTestId('changes-body'), { key: 'Escape' })
    expect(useNavigation.getState().view).toBe('canvas')
  })

  // worfy-changes-view ticket 09 (D3): «uncommitted» only for a file with uncommitted edits, else the commit HEAD.
  it('in a clean worktree a comment on the new side of All changes is on the commit HEAD; on a file with uncommitted edits on none', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await writeAndSave('Why 0.5?')
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ side: 'new', startLine: 3, commit: 'c0ffee1' }])
    cleanup()
    removeDrafts(KEY_A, readQuotes(KEY_A).drafts.map((each) => each.id))

    listed = () => [{ ...changed(PATH), uncommitted: true }]
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await writeAndSave('Why 0.5?')
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ side: 'new', startLine: 3, commit: null }])
  })

  it('Send names the commit HEAD for a committed file: «(new side, commit c0ffee1)»', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await writeAndSave('Why 0.5?')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    const [send] = calls.filter((call) => call.channel === 'agent.send')
    expect(String(send!.input.text)).toContain(`1. ${PATH}:3 (new side, commit c0ffee1)`)
  })

  it('a deleted line takes a comment on the old side, at the base commit', async () => {
    await open()
    fireEvent.click(within(row(2, 'old')).getByTestId('changes-line-plus'))
    await writeAndSave('Was used by tax.ts')
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ side: 'old', startLine: 2, code: '  taxRate: number', commit: '4f9c2e1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }])
  })

  // mutation-2026-12-13-r11 ticket 07 (S19-M2): an empty comment is one with neither text nor images, so one with
  // only an image saves, as its active Save button and the tray's «Image only» promise.
  it('a comment with only an image and no text saves: the popover closes and the tray shows it as «Image only»', async () => {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: Record<string, unknown>) => Promise<unknown> }
    const shared = bridge.invoke
    // main takes the image and answers with the attachment it keeps (src/main/agent/attachments.ts).
    bridge.invoke = (channel, input) => (channel === 'agent.attach' ? Promise.resolve({ ok: true, value: { results: [{ ok: true, attachment: { kind: 'image', name: 'a.png', mediaType: 'image/png', size: 4, data: 'AAAA' } }] } }) : shared(channel, input))
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    const popover = await screen.findByTestId('changes-comment-popover')
    const chooser = within(popover).getByTestId('changes-comment-add-image').parentElement!.querySelector('input[type="file"]')!
    fireEvent.change(chooser, { target: { files: [new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' })] } })
    await settle()
    const save = within(popover).getByTestId('changes-comment-save') as HTMLButtonElement
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(screen.getAllByTestId('changes-tray-chip')).toHaveLength(1)
    const chip = screen.getByRole('button', { name: `Comment 1 on ${PATH}:3. Show it.` })
    expect(chip.getAttribute('title')).toBe('Image only')
  })
})

describe('the tray', () => {
  it('lists the comments of the Session in «To», its comments on messages too', async () => {
    addDraft(KEY_A, codeComment())
    addDraft(KEY_A, messageComment)
    addDraft(KEY_ORCH, codeComment({ id: 'c-orch', startLine: 1, endLine: 1, code: "import { sum } from './money'" }))
    await open()
    const tray = screen.getByTestId('changes-tray')
    expect(within(tray).getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file · 1 on messages')
    expect(within(tray).getAllByTestId('changes-tray-chip').map((chip) => chip.textContent)).toEqual(['«Hello there»×', 'cart.ts:3×'])
    expect(within(tray).getByTestId('changes-to').textContent).toBe('Session sdk-a')
    // The comment stands under its line; the Orchestrator's does not.
    expect(screen.getAllByTestId('changes-comment').map((box) => box.dataset.commentId)).toEqual(['c-old'])
  })

  it('another Session in «To» takes the comments on code of this Ticket; the comments on messages stay', async () => {
    addDraft(KEY_A, codeComment())
    addDraft(KEY_A, codeComment({ id: 'c-other', subject: { kind: 'ticket', epic: 'demo', number: '07' } }))
    addDraft(KEY_A, messageComment)
    await open()
    fireEvent.click(screen.getByTestId('changes-to'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /Orchestrator/u }))
    await settle()
    expect(readQuotes(KEY_ORCH).drafts.map((each) => each.id)).toEqual(['c-old'])
    expect(readQuotes(KEY_A).drafts.map((each) => each.id).sort()).toEqual(['c-other', 'q-1'])
    expect(screen.getByTestId('changes-to').textContent).toBe('Orchestrator')
    expect(screen.getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file')
  })

  it('without a bound Session the default is the Orchestrator, and «Autopilot is running» shows while Autopilot runs', async () => {
    targets = { targets: [TARGETS.targets[1]], defaultNodeId: 'orchestrator', autopilot: true }
    await open()
    expect(screen.getByTestId('changes-to').textContent).toBe('Orchestrator')
    expect(screen.getByTestId('changes-to-autopilot').textContent).toBe('Autopilot is running')
  })

  it('Send sends one message with the section of the comments on lines, and the comment stays dim on its line', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fireEvent.change(screen.getByTestId('changes-tray-text'), { target: { value: 'Fix it, then run the tests.' } })
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    const sends = calls.filter((call) => call.channel === 'agent.send')
    expect(sends).toHaveLength(1)
    expect(sends[0]!.input.sessionId).toBe('sdk-a')
    expect(sends[0]!.input.text).toBe(
      ['Comments on lines of the diff (1), worktree .claude/worktrees/03, branch demo/03:', '', `1. ${PATH}:3 (new side, uncommitted)`, '   > const MAX = 0.5', '   Why 0.5?', '', 'General:', 'Fix it, then run the tests.'].join('\n'),
    )
    expect(readQuotes(KEY_A).drafts).toEqual([])
    expect(readQuotes(KEY_A).pending).toHaveLength(1)
    expect(screen.queryByTestId('changes-comment')).toBeNull()
    expect(screen.getByTestId('changes-comment-sent').textContent).toContain('Why 0.5?')
  })
})

// One folder at one path on two Machines is one Project id (worfy-polish ticket 318). A window shows one Machine, named in
// its address, and is loaded again for another one: memory is empty then.
describe('what the view keeps per Ticket, with the same Project on two Machines', () => {
  const MINI = '22222222-2222-4222-8222-222222222222'
  const ATTIC = '33333333-3333-4333-8333-333333333333'
  const SENT: SentLine = { id: 'c-sent', repository: ROOT, path: PATH, side: 'new', startLine: 3, endLine: 3, text: 'Why 0.5?', images: 0, to: 'Session sdk-a', at: 1 }
  const loadOn = (machine: string | null) => {
    cleanup()
    window.history.replaceState(null, '', machine === null ? '/' : `/?machine=${machine}`)
    forgetSentLinesInMemory()
    forgetSeenHeadsInMemory()
  }
  beforeEach(() => {
    // A Linked machine has the same Project and answers its channels as this one does.
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const here = bridge.invoke.bind(bridge)
    bridge.invoke = ((channel: string, input: { channel: string; input: unknown }) =>
      channel === 'linked.invoke' ? here(input.channel, input.input).then((value) => ({ ok: true, value })) : here(channel, input)) as typeof bridge.invoke
  })
  afterEach(() => window.history.replaceState(null, '', '/'))

  const sentHere = () => readSentLines(sentLinesKey(PROJECT, 'demo', 3)).map(({ id }) => id)
  const headSeenHere = () => seenHead(seenHeadsKey(PROJECT, 'demo', 3), 'demo', 'c0ffee1')

  it('a comment that went in a window on this Machine is dim here and not in a window on a Linked machine', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    expect(screen.getByTestId('changes-comment-sent').textContent).toContain('Why 0.5?')
    loadOn(MINI)
    await open()
    expect(screen.queryByTestId('changes-comment-sent')).toBeNull()
    loadOn(null)
    await open()
    expect(screen.getByTestId('changes-comment-sent').textContent).toContain('Why 0.5?')
  })

  it('what is kept in a window on a Linked machine is read there only: not here, not on another Linked machine', () => {
    loadOn(MINI)
    addSentLines(sentLinesKey(PROJECT, 'demo', 3), [SENT])
    addSeenHeads(seenHeadsKey(PROJECT, 'demo', 3), [{ repo: 'demo', sha: 'c0ffee1' }])
    for (const other of [null, ATTIC]) {
      loadOn(other)
      expect(sentHere()).toEqual([])
      expect(headSeenHere()).toBe(false)
    }
    loadOn(MINI)
    expect(sentHere()).toEqual(['c-sent'])
    expect(headSeenHere()).toBe(true)
  })

  it('what was kept before the keys named a Machine is this Machine\'s: read here, not in a window on a Linked one', () => {
    globalThis.localStorage.setItem(`worfy.changes-sent:${PROJECT}/demo/3`, JSON.stringify([SENT]))
    globalThis.localStorage.setItem(`worfy.changes-heads:${PROJECT}/demo/3`, JSON.stringify(['demo\u0000c0ffee1']))
    loadOn(null)
    expect(sentHere()).toEqual(['c-sent'])
    expect(headSeenHere()).toBe(true)
    loadOn(MINI)
    expect(sentHere()).toEqual([])
    expect(headSeenHere()).toBe(false)
  })
})

describe('a read-only screen', () => {
  it('has no «+», no c and no tray; the diff reads', async () => {
    readOnly = 'Mini gives this Machine read-only access'
    addDraft(KEY_A, codeComment())
    await open()
    expect(screen.getAllByTestId('changes-line').length).toBe(5)
    expect(screen.queryAllByTestId('changes-line-plus')).toEqual([])
    expect(screen.queryByTestId('changes-tray')).toBeNull()
    expect(screen.queryByTestId('changes-comment')).toBeNull()
    fireEvent.click(row(2).querySelector('.w-changes__code')!)
    fireEvent.keyDown(screen.getByTestId('changes-body'), { key: 'c' })
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(calls.some((call) => call.channel === 'changes.targets')).toBe(false)
  })
})

// ── round 1 of the review (PR #2049): Send, «To» and Refresh ───────────────────────────────────

const hunks = (header: string, lines: DiffLine[]): FileDiff => ({ ...CART_DIFF, hunks: [{ header, oldStart: 1, oldLines: 3, newStart: 1, newLines: lines.length, section: '', lines }] })
/** `const MAX = 0.5` moved from line 3 to line 4. */
const MOVED_DIFF = hunks('@@ -1,3 +1,5 @@', [line('context', "import { sum } from './money'", 1, 1), line('del', '  taxRate: number', 2, null), line('add', '  discount?: Discount', null, 2), line('add', 'const MIN = 0', null, 3), line('add', 'const MAX = 0.5', null, 4), line('context', '}', 3, 5)])
/** `const MAX = 0.5` gone: line 3 is `}` now. */
const GONE_DIFF = hunks('@@ -1,3 +1,3 @@', [line('context', "import { sum } from './money'", 1, 1), line('del', '  taxRate: number', 2, null), line('add', '  discount?: Discount', null, 2), line('context', '}', 3, 3)])
/** A hunk far from line 3: the read does not show it. */
const FAR_DIFF: FileDiff = { ...CART_DIFF, hunks: [{ header: '@@ -20,2 +20,2 @@', oldStart: 20, oldLines: 2, newStart: 20, newLines: 2, section: '', lines: [line('context', 'a', 20, 20), line('del', 'b', 21, null), line('add', 'c', null, 21)] }] }

const to = (): HTMLButtonElement => screen.getByTestId('changes-to')
const chipText = (): string => screen.getByTestId('changes-tray-chip').textContent ?? ''

async function refresh() {
  fireEvent.click(screen.getByTestId('changes-refresh'))
  await settle()
  await settle()
}

describe('while Send runs', () => {
  it('«To», the field, × and Clear are locked; the round goes to the Session it was sent to', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fireEvent.change(screen.getByTestId('changes-tray-text'), { target: { value: 'Fix it' } })
    const release = hold('sessions.start')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    expect(to().disabled).toBe(true)
    fireEvent.click(to())
    expect(screen.queryByRole('menuitemradio', { name: /Orchestrator/u })).toBeNull()
    expect((screen.getByTestId('changes-tray-text') as HTMLTextAreaElement).readOnly).toBe(true)
    expect((screen.getByTestId('changes-tray-remove') as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByTestId('changes-tray-clear') as HTMLButtonElement).disabled).toBe(true)
    await release()
    expect(calls.filter((call) => call.channel === 'agent.send')).toHaveLength(1)
    expect(readQuotes(KEY_A).pending.map((round) => round.comments.map((each) => each.id))).toEqual([['c-old']])
    expect(readQuotes(KEY_A).drafts).toEqual([])
    expect(readQuotes(KEY_ORCH).drafts).toEqual([])
    expect(to().disabled).toBe(false)
  })

  // worfy-polish ticket 319.
  it.each([
    ['the link lost the answer', 'agent.send', 'agent.send: Mini is unreachable', 'May have been sent: check the transcript before sending again'],
    ['the answer came too late', 'agent.send', 'agent.send: Mini did not answer in time', 'May have been sent: check the transcript before sending again'],
    ['main refused it', 'agent.send', 'agent.send failed: The Session is closed', 'agent.send failed: The Session is closed'],
    ['the link lost the answer to the start before it', 'sessions.start', 'sessions.start: Mini is unreachable', 'sessions.start: Mini is unreachable'],
  ])('%s: the comments and the field stay, and the tray says what is known', async (_name, channel, error, line) => {
    addDraft(KEY_A, codeComment())
    refusals[channel] = error
    await open()
    fireEvent.change(screen.getByTestId('changes-tray-text'), { target: { value: 'Fix it' } })
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    expect(screen.getByTestId('changes-tray-error').textContent).toBe(line)
    expect((screen.getByTestId('changes-tray-text') as HTMLTextAreaElement).value).toBe('Fix it')
    expect(readQuotes(KEY_A).drafts.map((each) => each.id)).toEqual(['c-old'])
  })

  it('Edit and Delete under a line wait; a popover open before Send does not change the comment', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fireEvent.click(screen.getByTestId('changes-comment-edit'))
    const popover = await screen.findByTestId('changes-comment-popover')
    fireEvent.change(within(popover).getByTestId('changes-comment-text'), { target: { value: 'Why not 0.6?' } })
    const release = hold('sessions.start')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    fireEvent.click(within(popover).getByTestId('changes-comment-save'))
    await settle()
    expect(within(screen.getByTestId('changes-comment-popover')).getByTestId('changes-comment-error').textContent).toContain('cannot change now')
    fireEvent.click(within(screen.getByTestId('changes-comment-popover')).getByTestId('changes-comment-cancel'))
    await settle()
    fireEvent.click(screen.getByTestId('changes-comment-edit'))
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    fireEvent.click(screen.getByTestId('changes-comment-remove'))
    await settle()
    expect(readQuotes(KEY_A).drafts.map((each) => each.id)).toEqual(['c-old'])
    await release()
    const [sent] = calls.filter((call) => call.channel === 'agent.send')
    expect(sent!.input.text).toContain('Why 0.5?')
    expect(readQuotes(KEY_A).pending).toHaveLength(1)
  })

  it('a comment the Session’s own field removes while the Session starts does not go', async () => {
    addDraft(KEY_A, codeComment())
    addDraft(KEY_A, codeComment({ id: 'c-two', startLine: 2, endLine: 2, code: '  discount?: Discount', text: 'Rename it' }))
    await open()
    const release = hold('sessions.start')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    // The input field of the Session lists the same store and may remove a comment meanwhile.
    act(() => {
      removeDrafts(KEY_A, ['c-two'])
    })
    await release()
    const [sent] = calls.filter((call) => call.channel === 'agent.send')
    expect(sent!.input.text).toContain('Comments on lines of the diff (1)')
    expect(sent!.input.text).not.toContain('Rename it')
  })
})

describe('«To» keeps its Session', () => {
  const flipped = { ...TARGETS, defaultNodeId: 'orchestrator' }

  it('holding comments, it stays when main’s default turns to another Session on a Refresh', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    targets = flipped
    await refresh()
    expect(calls.filter((call) => call.channel === 'changes.targets').length).toBeGreaterThan(1)
    expect(to().textContent).toBe('Session sdk-a')
    expect(screen.getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file')
  })

  it('with no comments and no Send, it follows main’s default (Q2)', async () => {
    await open()
    targets = flipped
    await refresh()
    expect(to().textContent).toBe('Orchestrator')
  })

  it('a Session that took a Send stays when the list read after the Send names another default', async () => {
    await open()
    fireEvent.change(screen.getByTestId('changes-tray-text'), { target: { value: 'Run the tests.' } })
    targets = flipped
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    await settle()
    expect(calls.filter((call) => call.channel === 'agent.send').map((call) => call.input.sessionId)).toEqual(['sdk-a'])
    expect(calls.filter((call) => call.channel === 'changes.targets').length).toBeGreaterThan(1)
    expect(to().textContent).toBe('Session sdk-a')
  })
})

describe('after a Refresh', () => {
  it('a comment of the scope the Refresh is pressed in moves to its lines', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 4, endLine: 4 }])
    expect(chipText()).not.toContain('Line changed')
  })

  it('a comment whose lines are shown and gone is marked «Line changed» and stays in the tray', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fileDiff = () => GONE_DIFF
    await refresh()
    expect(chipText()).toContain('Line changed')
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 3 }])
  })

  it('a read with the other Hide whitespace does not look for the comments again', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await refresh()
    fileDiff = (input) => (input.hideWhitespace === true ? GONE_DIFF : CART_DIFF)
    fireEvent.click(screen.getByTestId('changes-hide-whitespace'))
    await settle()
    await settle()
    expect(calls.some((call) => call.channel === 'changes.file' && call.input.hideWhitespace === true)).toBe(true)
    expect(chipText()).not.toContain('Line changed')
  })

  it('a comment on another commit than the read shows on its side stays where it is', async () => {
    addDraft(KEY_A, codeComment({ commit: 'abc1234' }))
    await open()
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 3, commit: 'abc1234' }])
    expect(chipText()).not.toContain('Line changed')
  })

  // worfy-changes-view ticket 09: the agent committed the file after the comment; it is not lost from the lines.
  it('a comment not sent, made while its file was uncommitted, is found on its lines after the agent committed it, and is on the new HEAD', async () => {
    addDraft(KEY_A, codeComment({ commit: null }))
    listed = () => [{ ...changed(PATH), uncommitted: true }]
    await open()
    head = 'c0ffee2'
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 4, endLine: 4, commit: 'c0ffee2' }])
    expect(chipText()).not.toContain('Line changed')
  })

  it('a comment on the HEAD this view read before is found after the agent commits again, and is on the new HEAD', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    addDraft(KEY_A, codeComment({ commit: 'c0ffee1' }))
    await open()
    head = 'c0ffee2'
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 4, commit: 'c0ffee2' }])
  })

  // Review round 2: the heads read were kept only while the view was mounted.
  it('after another Ticket was opened or worfy restarted, a comment on the HEAD read then follows the agent\'s next commit', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await writeAndSave('Why 0.5?')
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ startLine: 3, commit: 'c0ffee1' }])
    cleanup()
    // A restart: what memory holds is read again from the window's storage.
    forgetQuotesInMemory()
    forgetSeenHeadsInMemory()
    head = 'c0ffee2'
    fileDiff = () => MOVED_DIFF
    await open()
    await refresh()
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ startLine: 4, endLine: 4, commit: 'c0ffee2' }])
    expect(chipText()).not.toContain('Line changed')
  })

  it('a comment on the HEAD the file was committed at is on no commit once the file has uncommitted edits again', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    addDraft(KEY_A, codeComment({ commit: 'c0ffee1' }))
    await open()
    listed = () => [{ ...changed(PATH), uncommitted: true }]
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 4, commit: null }])
  })

  it('a comment on the work tree is not taken by a Refresh in a Commit scope: its lines are not that commit\'s', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [{ sha: 'abcdef1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', short: 'abcdef1', author: 'dev', date: '2026-11-20T10:00:00Z', subject: 'Cap' }]
    addDraft(KEY_A, codeComment({ commit: null }))
    await open()
    fireEvent.click(screen.getByTestId('changes-scope'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /abcdef1/u }))
    await settle()
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(calls.some((call) => call.channel === 'changes.file' && (call.input.scope as { kind: string }).kind === 'commit')).toBe(true)
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 3, commit: null }])
  })

  it('lines the read does not show are not marked «Line changed»', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fileDiff = () => FAR_DIFF
    await refresh()
    expect(calls.filter((call) => call.channel === 'changes.file').length).toBeGreaterThan(1)
    expect(chipText()).not.toContain('Line changed')
    expect(readQuotes(KEY_A).drafts).toMatchObject([{ id: 'c-old', startLine: 3 }])
  })
})

// worfy-polish ticket 384: a comment was drawn under any line of its number, whatever commit the view shows, and one
// that went stayed at its number after a Refresh.
describe('a comment stands under its own line, sent or not', () => {
  const DEL = line('del', '  taxRate: number', 2, null)
  /** `const MAX = 0.5` two lines lower: at line 5. */
  const TWO_LOWER = hunks('@@ -1,3 +1,6 @@', [line('context', "import { sum } from './money'", 1, 1), DEL, line('add', '  discount?: Discount', null, 2), line('add', 'const MIN = 0', null, 3), line('add', 'const STEP = 0.1', null, 4), line('add', 'const MAX = 0.5', null, 5), line('context', '}', 3, 6)])
  /** A comment that went from line 3, made on the work tree. */
  const wentFrom = (over: Partial<SentLine> = {}): SentLine => ({ id: 'c-sent', repository: ROOT, path: PATH, side: 'new', startLine: 3, endLine: 3, code: 'const MAX = 0.5', commit: null, text: 'Why 0.5?', images: 0, to: 'Session sdk-a', at: 1, ...over })
  const went = () => readSentLines(sentLinesKey(PROJECT, 'demo', 3))
  const keepSent = (...sent: SentLine[]) => addSentLines(sentLinesKey(PROJECT, 'demo', 3), sent)
  /** The numbers of the lines the boxes of a kind stand under. */
  const under = (testId: 'changes-comment' | 'changes-comment-sent') =>
    screen.queryAllByTestId(testId).map((box) => {
      let at = box.previousElementSibling
      while (at !== null && at.getAttribute('data-testid') !== 'changes-line') at = at.previousElementSibling
      return Number((at as HTMLElement | null)?.dataset.line)
    })
  const committed = () => [{ ...changed(PATH), uncommitted: false }]
  const pickScope = async (name: RegExp) => {
    fireEvent.click(screen.getByTestId('changes-scope'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name }))
    await settle()
    await settle()
  }
  /** Clicks the chip in the tray; whether a line flashes then. */
  const goes = async () => {
    // The view goes to a line only while it has a size, which jsdom gives nothing.
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
    fireEvent.click(within(screen.getByTestId('changes-tray-chip')).getByRole('button', { name: /Show it/u }))
    await settle()
    return screen.getAllByTestId('changes-line').some((each) => each.dataset.flash === 'true')
  }
  const restart = () => {
    cleanup()
    forgetQuotesInMemory()
    forgetSentLinesInMemory()
    forgetSeenHeadsInMemory()
  }

  it('one that went moves two lines down with its line at a Refresh; its line deleted, it is not drawn, after a restart neither; the line back, it is', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    expect(under('changes-comment-sent')).toEqual([3])
    // The agent changed the file and committed it.
    head = 'c0ffee2'
    listed = committed
    fileDiff = () => TWO_LOWER
    await refresh()
    expect(under('changes-comment-sent')).toEqual([5])
    expect(went()).toMatchObject([{ startLine: 5, endLine: 5, commit: 'c0ffee2' }])
    head = 'c0ffee3'
    fileDiff = () => hunks('@@ -1,3 +1,6 @@', TWO_LOWER.kind === 'hunks' ? TWO_LOWER.hunks[0]!.lines.map((each) => (each.newLine === 5 ? { ...each, text: 'const CAP = 1' } : each)) : [])
    await refresh()
    expect(row(5)).toBeDefined()
    expect(under('changes-comment-sent')).toEqual([])
    restart()
    await open()
    expect(row(5)).toBeDefined()
    expect(under('changes-comment-sent')).toEqual([])
    // Put back, and not committed yet.
    listed = () => [{ ...changed(PATH), uncommitted: true }]
    fileDiff = () => CART_DIFF
    await refresh()
    expect(under('changes-comment-sent')).toEqual([3])
  })

  it('one on the commit the view shows is not looked for: the same text on another line is not its line', async () => {
    addDraft(KEY_A, codeComment({ startLine: 40, endLine: 40, code: '}', commit: 'c0ffee1' }))
    keepSent(wentFrom({ startLine: 40, endLine: 40, code: '}', commit: 'c0ffee1' }))
    listed = committed
    await open()
    await refresh()
    expect(row(4).textContent).toContain('}')
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[], []])
    expect([readQuotes(KEY_A).drafts, went()]).toMatchObject([[{ startLine: 40 }], [{ startLine: 40 }]])
  })

  it('in Commit no comment on the work tree is under its number, sent or not; the one not sent is in the tray, and a click on it goes nowhere', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    addDraft(KEY_A, codeComment())
    keepSent(wentFrom())
    await open()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[3], [3]])
    expect(await goes()).toBe(true)
    await pickCommit()
    expect(row(3)).toBeDefined()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[], []])
    expect(screen.getAllByTestId('changes-tray-chip')).toHaveLength(1)
    expect(await goes()).toBe(false)
    await pickScope(/^All changes/u)
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[3], [3]])
  })

  it('one made on a commit is under its line in that Commit, not in All changes', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    addDraft(KEY_A, codeComment({ commit: COMMIT.sha }))
    keepSent(wentFrom({ commit: COMMIT.sha }))
    await open()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[], []])
    await pickCommit()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[3], [3]])
  })

  it('one on the old side of a Commit is not on the old side of Uncommitted at that commit: those are other lines', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    head = COMMIT.sha
    const old = { side: 'old' as const, startLine: 2, endLine: 2, code: '  taxRate: number', commit: COMMIT.sha }
    addDraft(KEY_A, codeComment(old))
    keepSent(wentFrom(old))
    const spaced = (text: string) => hunks('@@ -1,2 +1,1 @@', [line('context', 'a', 1, 1), line('del', text, 2, null)])
    fileDiff = (input) => ((input.scope as { kind: string }).kind === 'uncommitted' ? spaced('  another: string') : spaced('taxRate:  number'))
    await open()
    await pickCommit()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[2], [2]])
    await pickScope(/^Uncommitted/u)
    expect(row(2, 'old').textContent).toContain('another')
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[], []])
    expect(await goes()).toBe(false)
    // A Refresh here says nothing of the lines of that Commit.
    await refresh()
    expect([drafts()[0], went()[0]]).toMatchObject([{ startLine: 2 }, { startLine: 2 }])
    expect(chipText()).not.toContain('Line changed')
    // The Commit's lines not read yet: the click goes by the commit, and to the line once it is read.
    const release = hold('changes.file')
    await pickCommit()
    fireEvent.click(within(screen.getByTestId('changes-tray-chip')).getByRole('button', { name: /Show it/u }))
    await release()
    expect(row(2, 'old').dataset.flash).toBe('true')
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[2], [2]])
  })

  it('on the old side of All changes it stays under its line when the merge-base is another commit, while its text is there', async () => {
    const long = `const row = '${'x'.repeat(300)}'`
    const old = { side: 'old' as const, startLine: 2, endLine: 2, commit: 'beef001' }
    addDraft(KEY_A, codeComment({ ...old, code: long }))
    keepSent(wentFrom({ ...old, code: long.slice(0, SENT_LINE_CHARS) }))
    const deleted = (text: string) => hunks('@@ -1,2 +1,1 @@', [line('context', 'a', 1, 1), line('del', text, 2, null)])
    fileDiff = () => deleted(long)
    await open()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[2], [2]])
    fileDiff = () => deleted('const other = 1')
    await refresh()
    expect(row(2, 'old').textContent).toContain('other')
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[], []])
  })

  it('a file listed as clean and read after the agent edited it: both move with their line; the line gone, one is marked and the other not drawn', async () => {
    addDraft(KEY_A, codeComment({ commit: 'c0ffee1' }))
    keepSent(wentFrom({ commit: 'c0ffee1' }))
    listed = committed
    await open()
    fileDiff = () => TWO_LOWER
    await refresh()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[5], [5]])
    fileDiff = () => hunks('@@ -1,3 +1,6 @@', [1, 2, 3, 4, 5, 6].map((number) => line('add', `other ${String(number)}`, null, number)))
    await refresh()
    expect(chipText()).toContain('Line changed')
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[5], []])
  })

  it('one that went moves with no Session to send to', async () => {
    targets = { targets: [], defaultNodeId: null, autopilot: false }
    keepSent(wentFrom())
    await open()
    fileDiff = () => TWO_LOWER
    await refresh()
    expect(under('changes-comment-sent')).toEqual([5])
  })

  it('one that waits to be sent again is not drawn as sent too, on another line either', async () => {
    addDraft(KEY_A, codeComment({ id: 'c-sent', startLine: 4, endLine: 4, code: '}' }))
    keepSent(wentFrom())
    await open()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[4], []])
  })

  it('a long range is gone when the place of the lines kept shows others, its first lines not shown', async () => {
    const kept = Array.from({ length: SENT_CODE_LINES }, (_, index) => `row ${String(31 + index)}`)
    keepSent(wentFrom({ startLine: 1, endLine: 50, code: kept.join('\n') }))
    const shown = (lines: string[]) => hunks('@@ -31,20 +31,20 @@', lines.map((each, index) => line('add', each, null, 31 + index)))
    fileDiff = () => shown(kept)
    await open()
    expect(under('changes-comment-sent')).toEqual([50])
    fileDiff = () => shown([...kept.slice(0, -1), 'other'])
    await refresh()
    expect(row(50).textContent).toContain('other')
    expect(under('changes-comment-sent')).toEqual([])
    // Its last line alone is not the range.
    fileDiff = () => shown(['other', ...kept.slice(1)])
    await refresh()
    expect(under('changes-comment-sent')).toEqual([])
  })

  it('on a head read before, it is drawn before any Refresh: the search has not run yet', async () => {
    addSeenHeads(seenHeadsKey(PROJECT, 'demo', 3), [{ repo: 'demo', sha: 'c0ffee1' }])
    addDraft(KEY_A, codeComment({ commit: 'c0ffee1' }))
    keepSent(wentFrom({ commit: 'c0ffee1' }))
    head = 'c0ffee2'
    listed = committed
    await open()
    expect([under('changes-comment'), under('changes-comment-sent')]).toEqual([[3], [3]])
  })

  it('one whose line is gone from the file is under it in the Commit it was made on; a Refresh there does not bring it back to All changes', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    addSeenHeads(seenHeadsKey(PROJECT, 'demo', 3), [{ repo: 'demo', sha: COMMIT.sha }])
    keepSent(wentFrom({ commit: COMMIT.sha }))
    listed = committed
    fileDiff = (input) => ((input.scope as { kind: string }).kind === 'commit' ? CART_DIFF : GONE_DIFF)
    await open()
    await refresh()
    expect(under('changes-comment-sent')).toEqual([])
    await pickCommit()
    expect(under('changes-comment-sent')).toEqual([3])
    await refresh()
    expect(under('changes-comment-sent')).toEqual([3])
    await pickScope(/^All changes/u)
    expect(row(3)).toBeDefined()
    expect(under('changes-comment-sent')).toEqual([])
  })

  it('one sent marked «Line changed» is not drawn: its line is gone already', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    fileDiff = () => GONE_DIFF
    await refresh()
    expect(under('changes-comment')).toEqual([3])
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    expect(went()).toHaveLength(1)
    expect(under('changes-comment-sent')).toEqual([])
  })

  it('a Refresh while Send runs: it stands where its line went', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    const release = hold('agent.send')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    head = 'c0ffee2'
    listed = committed
    fileDiff = () => TWO_LOWER
    await refresh()
    expect(under('changes-comment')).toEqual([5])
    await release()
    expect(under('changes-comment')).toEqual([])
    expect(under('changes-comment-sent')).toEqual([5])
    expect(went()).toMatchObject([{ commit: 'c0ffee2' }])
  })

  it('an entry of a build before, without a commit, reads and is drawn by its number in every scope', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    const before = wentFrom({ code: undefined, commit: undefined })
    globalThis.localStorage.setItem(`worfy.changes-sent:${PROJECT}/demo/3`, JSON.stringify([before]))
    await open()
    expect(went()).toEqual([before])
    expect(under('changes-comment-sent')).toEqual([3])
    fileDiff = () => TWO_LOWER
    await refresh()
    expect(under('changes-comment-sent')).toEqual([3])
    await pickCommit()
    expect(under('changes-comment-sent')).toEqual([3])
  })

  it('a long range keeps the last lines alone, cut, and moves by them', async () => {
    const text = (number: number) => `const row${String(number)} = '${'x'.repeat(500)}'`
    const numbers = (count: number, from = 1) => Array.from({ length: count }, (_, index) => from + index)
    const file = (lines: string[]) => hunks(`@@ -0,0 +1,${String(lines.length)} @@`, lines.map((each, index) => line('add', each, null, index + 1)))
    fileDiff = () => file(numbers(60).map(text))
    addDraft(KEY_A, codeComment({ startLine: 1, endLine: 50, code: numbers(50).map(text).join('\n') }))
    await open()
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    expect(went()[0]!.code!.split('\n')).toEqual(numbers(SENT_CODE_LINES, 31).map((each) => text(each).slice(0, SENT_LINE_CHARS)))
    // The first ten lines deleted: the range starts at the first line still.
    fileDiff = () => file(numbers(50, 11).map(text))
    await refresh()
    expect(went()).toMatchObject([{ startLine: 1, endLine: 40, lost: false }])
    expect(under('changes-comment-sent')).toEqual([40])
  })

  it('a comment moved keeps its place in the order: the oldest goes first past the limit', () => {
    const key = sentLinesKey(PROJECT, 'demo', 3)
    keepSent(...Array.from({ length: SENT_LINES_KEPT }, (_, index) => wentFrom({ id: `c-${String(index)}` })))
    changeSentLines(key, (each) => (each.id === 'c-0' ? { ...each, endLine: 9 } : each))
    expect(went()[0]).toMatchObject({ id: 'c-0', endLine: 9 })
    forgetSentLinesInMemory()
    expect(went()[0]).toMatchObject({ id: 'c-0', endLine: 9 })
    keepSent(wentFrom({ id: 'c-new' }))
    expect(went()).toHaveLength(SENT_LINES_KEPT)
    expect([went()[0]!.id, went().at(-1)!.id]).toEqual(['c-1', 'c-new'])
  })
})

describe('an open popover', () => {
  it('with text not saved stays when «+» is pressed on another line; an untouched one gives way', async () => {
    toasts.setState({ toasts: [] })
    const asked = () => toasts.getState().toasts.filter((each) => each.key === 'changes-comment-open').length
    await open()
    fireEvent.click(within(row(2)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    // The key c with the focus out of the popover (it keeps an untouched popover open on a blur) opens it anew.
    fireEvent.keyDown(screen.getByTestId('changes-body'), { key: 'c' })
    await settle()
    expect(asked()).toBe(0)
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await settle()
    let popover = screen.getByTestId('changes-comment-popover')
    expect(within(popover).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:3 · new side`)
    fireEvent.change(within(popover).getByTestId('changes-comment-text'), { target: { value: 'Half a thought' } })
    fireEvent.click(within(row(2)).getByTestId('changes-line-plus'))
    await settle()
    popover = screen.getByTestId('changes-comment-popover')
    expect(within(popover).getByTestId('changes-comment-where').textContent).toBe(`${PATH}:3 · new side`)
    expect((within(popover).getByTestId('changes-comment-text') as HTMLTextAreaElement).value).toBe('Half a thought')
    expect(asked()).toBe(1)
  })
})

// ── what is written and not saved (worfy-polish ticket 340) ────────────────────────────────────

const COMMIT = { sha: 'abcdef1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', short: 'abcdef1', author: 'dev', date: '2026-11-20T10:00:00Z', subject: 'Cap' }
const popoverNow = () => screen.getByTestId('changes-comment-popover')
const inPopover = (id: string): HTMLElement => within(popoverNow()).getByTestId(id)
const typed = () => (inPopover('changes-comment-text') as HTMLTextAreaElement).value
const field = () => screen.getByTestId('changes-tray-text') as HTMLTextAreaElement
const drafts = (key = KEY_A) => readQuotes(key).drafts as CodeComment[]

async function typeIn(text: string) {
  await screen.findByTestId('changes-comment-popover')
  fireEvent.change(inPopover('changes-comment-text'), { target: { value: text } })
  await settle()
}
async function press(id: string) {
  fireEvent.click(inPopover(id))
  await settle()
}
async function begin(line: number, text: string) {
  fireEvent.click(within(row(line)).getByTestId('changes-line-plus'))
  await typeIn(text)
}
async function editSaved(text: string) {
  fireEvent.click(screen.getByTestId('changes-comment-edit'))
  await typeIn(text)
}
async function pickCommit() {
  fireEvent.click(screen.getByTestId('changes-scope'))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: /abcdef1/u }))
  await settle()
  await settle()
}
async function pickOrchestrator() {
  fireEvent.click(to())
  fireEvent.click(await screen.findByRole('menuitemradio', { name: /Orchestrator/u }))
  await settle()
}
/** Shows the Changes of a Ticket as its card does: the shell keeps one screen, and another Ticket takes the view's place. */
async function show(num: number) {
  act(() => {
    closeChanges()
    openChanges(PROJECT, { epic: 'demo', num })
  })
  await settle()
  await settle()
}
async function openScreen() {
  render(<ChangesScreen activeProjectId={PROJECT} />)
  await show(3)
}

describe('what is written in a Ticket, while another Ticket is shown', () => {
  it('the message and the comment not saved are there again; the other Ticket has its own; the comment saves on its line', async () => {
    await openScreen()
    fireEvent.change(field(), { target: { value: 'A long general message' } })
    await begin(3, 'Half a thought')
    await show(5)
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(field().value).toBe('')
    fireEvent.change(field(), { target: { value: 'Of the other one' } })
    await show(3)
    expect(field().value).toBe('A long general message')
    expect(typed()).toBe('Half a thought')
    expect(inPopover('changes-comment-where').textContent).toBe(`${PATH}:3 · new side`)
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 3, commit: null, text: 'Half a thought', subject: { number: '03' } }])
    await show(5)
    expect(field().value).toBe('Of the other one')
    await show(3)
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('a text sent, a comment cancelled and a popover nothing was typed in do not come back', async () => {
    await openScreen()
    fireEvent.change(field(), { target: { value: 'Run the tests.' } })
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    await begin(3, 'Never mind')
    await press('changes-comment-cancel')
    await show(5)
    await show(3)
    expect(field().value).toBe('')
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    fireEvent.click(within(row(2)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    await show(5)
    await show(3)
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('a Send on its way locks the tray of its Ticket on the way back too, and ends there: the text that went is gone', async () => {
    await openScreen()
    fireEvent.change(field(), { target: { value: 'Run the tests.' } })
    const release = hold('agent.send')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    await show(5)
    expect(field().readOnly).toBe(false)
    fireEvent.change(field(), { target: { value: 'Of the other one' } })
    await show(3)
    expect([field().value, field().readOnly]).toEqual(['Run the tests.', true])
    await show(5)
    await release()
    expect(field().value).toBe('Of the other one')
    await show(3)
    expect([field().value, field().readOnly]).toEqual(['', false])
    expect(calls.filter((call) => call.channel === 'agent.send')).toHaveLength(1)
  })

  it('a Send refused while another Ticket is shown: the text stays, and the tray says why', async () => {
    await openScreen()
    fireEvent.change(field(), { target: { value: 'Run the tests.' } })
    refusals['agent.send'] = 'agent.send failed: The Session is closed'
    const release = hold('agent.send')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    await show(5)
    await release()
    expect(screen.queryByTestId('changes-tray-error')).toBeNull()
    await show(3)
    expect(field().value).toBe('Run the tests.')
    expect(screen.getByTestId('changes-tray-error').textContent).toBe('agent.send failed: The Session is closed')
  })

  it('«To» stays on the Session picked: the message goes to it, and an edit is saved in its comment', async () => {
    addDraft(KEY_A, codeComment())
    await openScreen()
    await pickOrchestrator()
    await editSaved('Why not 0.6?')
    await show(5)
    await show(3)
    expect(to().textContent).toBe('Orchestrator')
    expect(typed()).toBe('Why not 0.6?')
    await press('changes-comment-save')
    expect(drafts(KEY_ORCH)).toMatchObject([{ id: 'c-old', text: 'Why not 0.6?' }])
    expect(drafts()).toEqual([])
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('an image read meanwhile is in the comment on the way back', async () => {
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: Record<string, unknown>) => Promise<unknown> }
    const shared = bridge.invoke
    let attach = () => {}
    const attached = new Promise<void>((done) => {
      attach = done
    })
    bridge.invoke = (channel, input) => (channel === 'agent.attach' ? attached.then(() => ({ ok: true, value: { results: [{ ok: true, attachment: { kind: 'image', name: 'a.png', mediaType: 'image/png', size: 4, data: 'AAAA' } }] } })) : shared(channel, input))
    await openScreen()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    const chooser = inPopover('changes-comment-add-image').parentElement!.querySelector('input[type="file"]')!
    fireEvent.change(chooser, { target: { files: [new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' })] } })
    await settle()
    await show(5)
    attach()
    await settle()
    await show(3)
    expect(within(popoverNow()).getAllByTestId('changes-comment-image')).toHaveLength(1)
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 3, images: [{ name: 'a.png' }] }])
  })
})

describe('a popover keeps the place it was opened on', () => {
  /** What the popup of the kit is drawn in: transparent until it has a place on the screen. */
  const inSight = () => popoverNow().parentElement!.style.opacity !== '0'

  it('a comment begun on the work tree is saved on it, not on the commit picked meanwhile', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    await open()
    await begin(3, 'Why 0.5?')
    await pickCommit()
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 3, code: 'const MAX = 0.5', commit: null, worktree: '.claude/worktrees/03', repository: ROOT, text: 'Why 0.5?' }])
  })

  it('a comment begun on a commit stays on it when All changes is picked', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    await open()
    await pickCommit()
    await begin(3, 'Why 0.5?')
    fireEvent.click(screen.getByTestId('changes-scope'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /All changes/u }))
    await settle()
    await settle()
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 3, commit: COMMIT.sha }])
  })

  it('the commit picked meanwhile has no such file: Save keeps the comment on the lines it was begun on', async () => {
    scopeKinds = ['all', 'uncommitted', 'commit']
    commits = [COMMIT]
    await open()
    await begin(3, 'Why 0.5?')
    listed = () => [changed('src/other.ts')]
    await pickCommit()
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ path: PATH, startLine: 3, commit: null, text: 'Why 0.5?' }])
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('a Refresh moves the popover with its lines and to the new HEAD, its text as it is', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    await open()
    await begin(3, 'Why 0.5?')
    head = 'c0ffee2'
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(inPopover('changes-comment-where').textContent).toBe(`${PATH}:4 · new side`)
    expect(typed()).toBe('Why 0.5?')
    expect(inSight()).toBe(true)
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 4, endLine: 4, commit: 'c0ffee2', text: 'Why 0.5?' }])
  })

  it('a Refresh moves the popover of an edit with its comment', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await editSaved('Why not 0.6?')
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(inPopover('changes-comment-where').textContent).toBe(`${PATH}:4 · new side`)
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ id: 'c-old', startLine: 4, text: 'Why not 0.6?' }])
  })

  it('a Refresh that does not find the lines: the popover says so and keeps the text; Save keeps the comment as it was read, marked «Line changed»', async () => {
    listed = () => [{ ...changed(PATH), uncommitted: false }]
    await open()
    await begin(3, 'Why 0.5?')
    head = 'c0ffee2'
    fileDiff = () => GONE_DIFF
    await refresh()
    expect(typed()).toBe('Why 0.5?')
    expect(inPopover('changes-comment-error').textContent).toContain('Line changed')
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 3, code: 'const MAX = 0.5', commit: 'c0ffee1' }])
    expect(chipText()).toContain('Line changed')
  })

  it('the lines are back at the next Refresh: the popover says nothing more', async () => {
    await open()
    await begin(3, 'Why 0.5?')
    fileDiff = () => GONE_DIFF
    await refresh()
    expect(inPopover('changes-comment-error').textContent).toContain('Line changed')
    fileDiff = () => MOVED_DIFF
    await refresh()
    expect(within(popoverNow()).queryByTestId('changes-comment-error')).toBeNull()
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 4 }])
    expect(chipText()).not.toContain('Line changed')
  })

  it('stands under its line, at the top of the view while the line is not drawn, and under the line again once it is', async () => {
    const place = Element.prototype.getBoundingClientRect
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('[data-side="new"][data-line="3"]')) return new DOMRect(400, 300, 100, 20)
      return this.matches('[data-testid="changes-body"]') ? new DOMRect(200, 100, 800, 600) : place.call(this)
    })
    const at = () => popoverNow().parentElement!.style.transform
    await open()
    await begin(3, 'Why 0.5?')
    const under = at()
    expect(under).toMatch(/translate/u)
    const release = hold('changes.file')
    await refresh()
    expect(at()).toMatch(/translate/u)
    expect(at()).not.toBe(under)
    await release()
    expect(row(3)).toBeDefined()
    expect(at()).toBe(under)
  })

  it('the popover is in sight when the file is no longer among the changes', async () => {
    await open()
    await begin(3, 'Why 0.5?')
    listed = () => [changed('src/other.ts')]
    await refresh()
    expect(typed()).toBe('Why 0.5?')
    expect(inSight()).toBe(true)
  })
})

describe('an edit of a comment that no longer waits', () => {
  const sends = () => calls.filter((call) => call.channel === 'agent.send').map((call) => String(call.input.text))

  it('sent meanwhile: Save keeps the popover and says so; the next Save adds the text as a new comment', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await editSaved('Take it from the config.')
    fireEvent.click(screen.getByTestId('changes-tray-send'))
    await settle()
    await settle()
    expect(sends().map((text) => [text.includes('Why 0.5?'), text.includes('config')])).toEqual([[true, false]])
    await press('changes-comment-save')
    expect(drafts()).toEqual([])
    expect(typed()).toBe('Take it from the config.')
    expect(inPopover('changes-comment-error').textContent).toContain('already sent or deleted')
    expect(within(popoverNow()).queryByTestId('changes-comment-delete')).toBeNull()
    await press('changes-comment-save')
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(drafts()).toMatchObject([{ path: PATH, startLine: 3, commit: null, text: 'Take it from the config.' }])
    // Another comment than the one that went: that one stays dim on its line.
    expect(drafts()[0]!.id).not.toBe('c-old')
    expect(screen.getByTestId('changes-comment-sent').textContent).toContain('Why 0.5?')
  })

  it('back from the queue unsent after Save said so: the next Save changes that comment, and adds none', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await editSaved('Take it from the config.')
    act(() => void removeDrafts(KEY_A, ['c-old']))
    await press('changes-comment-save')
    expect(inPopover('changes-comment-error').textContent).toContain('already sent or deleted')
    act(() => void addDraft(KEY_A, codeComment()))
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ id: 'c-old', text: 'Take it from the config.' }])
    expect(drafts()).toHaveLength(1)
  })

  it('Delete in the popover says so too, and keeps the text', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await editSaved('Take it from the config.')
    act(() => void removeDrafts(KEY_A, ['c-old']))
    await press('changes-comment-delete')
    expect(typed()).toBe('Take it from the config.')
    expect(inPopover('changes-comment-error').textContent).toContain('already sent or deleted')
  })
})

// ── review round 1 of ticket 340 ──────────────────────────────────────────────────────────────

const KEY_B = quoteKey(PROJECT, 'session:b', 'sdk-b')
/** Two Sessions bound to the Ticket and the Orchestrator, with main's default on one of them. */
const twoSessions = (defaultNodeId: string) => ({ targets: [TARGETS.targets[0], { kind: 'session', nodeId: 'session:b', sessionId: 'sdk-b', title: 'Session sdk-b', lastAt: 2 }, TARGETS.targets[1]], defaultNodeId, autopilot: false })
const started = () => calls.filter((call) => call.channel === 'sessions.start').map((call) => call.input.nodeId)
const sentTexts = () => calls.filter((call) => call.channel === 'agent.send').map((call) => String(call.input.text))
const press2 = (testId: string) => {
  fireEvent.click(screen.getByTestId(testId))
  return settle()
}
const saveKeys = () => {
  fireEvent.keyDown(inPopover('changes-comment-text'), { key: 'Enter', metaKey: true })
  return settle()
}
/** Pastes an image into the open popover; main answers it with one. */
async function paste() {
  const chooser = inPopover('changes-comment-add-image').parentElement!.querySelector('input[type="file"]')!
  fireEvent.change(chooser, { target: { files: [new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' })] } })
  await settle()
}
function answerImages() {
  const bridge = (globalThis as { worfy?: WorfyBridge }).worfy as unknown as { invoke: (channel: string, input: Record<string, unknown>) => Promise<unknown> }
  const shared = bridge.invoke
  bridge.invoke = (channel, input) => shared(channel, input).then((result) => (channel === 'agent.attach' ? { ok: true, value: { results: [{ ok: true, attachment: { kind: 'image', name: 'a.png', mediaType: 'image/png', size: 4, data: 'AAAA' } }] } } : result))
}

describe('«To» stays with what is written, and with nothing else', () => {
  it('a message typed: main turns to another Session while another Ticket is shown, and the message goes to the one it was typed to', async () => {
    targets = twoSessions('session:a')
    await openScreen()
    fireEvent.change(field(), { target: { value: 'For the first one' } })
    await show(5)
    targets = twoSessions('session:b')
    await show(3)
    expect([field().value, to().textContent]).toEqual(['For the first one', 'Session sdk-a'])
    await press2('changes-tray-send')
    expect(started()).toEqual(['session:a'])
  })

  it('a comment in the popover: Save puts it into the Session it was begun for', async () => {
    targets = twoSessions('session:a')
    await openScreen()
    await begin(3, 'Half a thought')
    await show(5)
    targets = twoSessions('session:b')
    await show(3)
    expect(to().textContent).toBe('Session sdk-a')
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ text: 'Half a thought' }])
    expect(drafts(KEY_B)).toEqual([])
  })

  it('a Send refused: the text, the reason and the Session stay together', async () => {
    targets = twoSessions('session:a')
    refusals['agent.send'] = 'agent.send failed: The Session is closed'
    await openScreen()
    fireEvent.change(field(), { target: { value: 'For the first one' } })
    await press2('changes-tray-send')
    await show(5)
    targets = twoSessions('session:b')
    await show(3)
    expect([field().value, to().textContent]).toEqual(['For the first one', 'Session sdk-a'])
    expect(screen.getByTestId('changes-tray-error').textContent).toBe('agent.send failed: The Session is closed')
  })

  it('the Session the text was for is no longer in the list: the one shown in its place keeps the text', async () => {
    targets = twoSessions('session:a')
    await openScreen()
    fireEvent.change(field(), { target: { value: 'For the first one' } })
    await settle()
    targets = { ...twoSessions('session:b'), targets: twoSessions('session:b').targets.slice(1) }
    await refresh()
    expect(to().textContent).toBe('Session sdk-b')
    targets = { ...twoSessions('orchestrator'), targets: twoSessions('session:b').targets.slice(1) }
    await refresh()
    expect(to().textContent).toBe('Session sdk-b')
  })

  it.each([
    ['after a Send', async () => {
      fireEvent.change(field(), { target: { value: 'Run the tests.' } })
      await press2('changes-tray-send')
    }],
    ['after a Session picked by hand', pickOrchestrator],
  ])('%s, with nothing left to send, the Ticket opened again takes main\'s default', async (_name, act1) => {
    targets = twoSessions('session:a')
    await openScreen()
    await act1()
    await show(5)
    targets = twoSessions('session:b')
    await show(3)
    expect(to().textContent).toBe('Session sdk-b')
  })

  it('a Send that ended while another Ticket was shown leaves nothing to keep «To» for', async () => {
    targets = twoSessions('session:a')
    await openScreen()
    fireEvent.change(field(), { target: { value: 'Run the tests.' } })
    const release = hold('agent.send')
    await press2('changes-tray-send')
    await show(5)
    await release()
    targets = twoSessions('session:b')
    await show(3)
    expect([field().value, to().textContent]).toEqual(['', 'Session sdk-b'])
  })

  it('a Send on its way keeps «To», also when its comment was removed in the Session\'s own field meanwhile', async () => {
    addDraft(KEY_A, codeComment())
    targets = twoSessions('session:a')
    await openScreen()
    const release = hold('sessions.start')
    await press2('changes-tray-send')
    await show(5)
    act(() => void removeDrafts(KEY_A, ['c-old']))
    targets = twoSessions('session:b')
    await show(3)
    expect([to().textContent, to().disabled]).toEqual(['Session sdk-a', true])
    await release()
    expect(to().disabled).toBe(false)
  })

  it('with a comment not sent the Session picked by hand stays', async () => {
    addDraft(KEY_A, codeComment())
    targets = twoSessions('session:a')
    await openScreen()
    await pickOrchestrator()
    await show(5)
    targets = twoSessions('session:b')
    await show(3)
    expect(to().textContent).toBe('Orchestrator')
    expect(screen.getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file')
  })
})

describe('an image pasted while the Session starts', () => {
  it('is in the comment after another Ticket was shown', async () => {
    answerImages()
    await openScreen()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    const release = hold('sessions.start')
    await paste()
    await show(5)
    await release()
    await show(3)
    expect(within(popoverNow()).getAllByTestId('changes-comment-image')).toHaveLength(1)
    expect((inPopover('changes-comment-save') as HTMLButtonElement).disabled).toBe(false)
  })

  it('locks Save, by its keys too, and Esc closes nothing: the comment is saved with the image', async () => {
    answerImages()
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    const release = hold('sessions.start')
    await paste()
    fireEvent.keyDown(inPopover('changes-comment-text'), { key: 'Escape' })
    await settle()
    await typeIn('Like this')
    expect((inPopover('changes-comment-save') as HTMLButtonElement).disabled).toBe(true)
    await saveKeys()
    expect(drafts()).toEqual([])
    await release()
    await saveKeys()
    expect(drafts()).toMatchObject([{ text: 'Like this', images: [{ name: 'a.png' }] }])
  })

  it('a Session that did not start gives Save back, and the popover says why', async () => {
    refusals['sessions.start'] = 'sessions.start failed: no such folder'
    await open()
    await begin(3, 'Like this')
    await paste()
    expect(inPopover('changes-comment-error').textContent).toContain('no such folder')
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ text: 'Like this', images: [] }])
  })

  it('does not go into another comment opened meanwhile', async () => {
    answerImages()
    await open()
    fireEvent.click(within(row(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    const release = hold('sessions.start')
    await paste()
    await press('changes-comment-cancel')
    await begin(2, 'Another one')
    await release()
    expect(within(popoverNow()).queryAllByTestId('changes-comment-image')).toEqual([])
    expect(calls.some((call) => call.channel === 'agent.attach')).toBe(false)
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ startLine: 2, text: 'Another one', images: [] }])
  })
})

describe('two Tickets that write to one Session', () => {
  const ofFive = codeComment({ id: 'c-five', subject: { kind: 'ticket', epic: 'demo', number: '05' }, startLine: 2, endLine: 2, code: '  discount?: Discount', text: 'Of the other Ticket' })

  it('while one sends, the other cannot send the same comments, change one of them or move it; its field stays open', async () => {
    addDraft(KEY_A, ofFive)
    await openScreen()
    await show(5)
    await editSaved('Of the other Ticket, better')
    await show(3)
    const release = hold('sessions.start')
    await press2('changes-tray-send')
    await show(5)
    fireEvent.change(field(), { target: { value: 'And this' } })
    expect([field().readOnly, to().disabled]).toEqual([false, true])
    expect((screen.getByTestId('changes-tray-send') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(field(), { key: 'Enter', metaKey: true })
    await settle()
    await press('changes-comment-save')
    expect(inPopover('changes-comment-error').textContent).toContain('cannot change now')
    expect(typed()).toBe('Of the other Ticket, better')
    await release()
    expect(sentTexts()).toHaveLength(1)
    expect(sentTexts()[0]).toContain('Of the other Ticket')
    expect([field().value, to().disabled]).toEqual(['And this', false])
    // The comment went as it was: the change is still here, to be saved as a new one.
    await press('changes-comment-save')
    expect(inPopover('changes-comment-error').textContent).toContain('already sent or deleted')
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ text: 'Of the other Ticket, better' }])
  })

  it('a Ticket with another Session in «To» sends meanwhile', async () => {
    targets = twoSessions('session:a')
    await openScreen()
    fireEvent.change(field(), { target: { value: 'To the first' } })
    const release = hold('sessions.start')
    await press2('changes-tray-send')
    targets = twoSessions('orchestrator')
    await show(5)
    fireEvent.change(field(), { target: { value: 'To the Orchestrator' } })
    expect(to().disabled).toBe(false)
    expect((screen.getByTestId('changes-tray-send') as HTMLButtonElement).disabled).toBe(false)
    await release()
  })

  it('a comment kept before the Session reported its id is not moved to the id while a Send takes it', async () => {
    const early = quoteKey(PROJECT, 'orchestrator', 'not-started')
    addDraft(early, codeComment())
    targets = { targets: [{ ...TARGETS.targets[1], sessionId: null }], defaultNodeId: 'orchestrator', autopilot: false }
    refusals['agent.send'] = 'agent.send failed: The Session is closed'
    await openScreen()
    const release = hold('orchestrator.open')
    await press2('changes-tray-send')
    targets = { targets: [TARGETS.targets[1]], defaultNodeId: 'orchestrator', autopilot: false }
    await show(5)
    expect(drafts(early).map((each) => each.id)).toEqual(['c-old'])
    expect(drafts(KEY_ORCH)).toEqual([])
    await release()
    expect(drafts(KEY_ORCH).map((each) => each.id)).toEqual(['c-old'])
  })
})

// worfy-polish ticket 359: the Node stays, and the Session on it is another one.
describe('«New Orchestrator Session» with comments not sent', () => {
  const orchestrator = (sessionId: string) => ({ targets: [{ ...TARGETS.targets[1], sessionId }], defaultNodeId: 'orchestrator', autopilot: false })
  const KEY_NEW = quoteKey(PROJECT, 'orchestrator', 'orch-2')
  const send = async () => {
    await press2('changes-tray-send')
    await settle()
  }

  beforeEach(() => {
    targets = orchestrator('orch-sdk')
    addDraft(KEY_ORCH, codeComment())
    addDraft(KEY_ORCH, messageComment)
  })

  it('the comments on code are in the tray and on their lines, and go to the new Session once; the ones on messages stay with the old one', async () => {
    await open()
    expect(screen.getAllByTestId('changes-comment')).toHaveLength(1)
    targets = orchestrator('orch-2')
    await refresh()
    expect(screen.getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file')
    expect(screen.getAllByTestId('changes-comment')).toHaveLength(1)
    expect([drafts(KEY_NEW), drafts(KEY_ORCH)]).toMatchObject([[{ id: 'c-old' }], [{ id: 'q-1' }]])
    startedAs = 'orch-2'
    await send()
    expect(sentTexts()).toHaveLength(1)
    expect(sentTexts()[0]).toContain('Why 0.5?')
    expect(sentTexts()[0]).not.toContain('what?')
    expect([drafts(KEY_NEW), drafts(KEY_ORCH)]).toMatchObject([[], [{ id: 'q-1' }]])
    expect(readQuotes(KEY_NEW).pending).toHaveLength(1)
    // Nothing of it is left to go again after a restart, whichever Session is there.
    forgetQuotesInMemory()
    expect([drafts(KEY_NEW), drafts(KEY_ORCH)]).toMatchObject([[], [{ id: 'q-1' }]])
  })

  it('Send before Changes read the list again: the Session that runs gets the comments on code, not the ones on the messages of the old one', async () => {
    await open()
    startedAs = 'orch-2'
    await send()
    expect(calls.filter((call) => call.channel === 'agent.send').map((call) => call.input.sessionId)).toEqual(['orch-2'])
    expect(sentTexts()[0]).toContain('Why 0.5?')
    expect(sentTexts()[0]).not.toContain('what?')
    expect([drafts(KEY_NEW), drafts(KEY_ORCH)]).toMatchObject([[], [{ id: 'q-1' }]])
    expect([readQuotes(KEY_NEW).pending, readQuotes(KEY_ORCH).pending].map((each) => each.length)).toEqual([1, 0])
  })

  it('the Session view saw the new Session first and took them: Changes reads «To» again by itself', async () => {
    await open()
    targets = orchestrator('orch-2')
    act(() => bringCode(KEY_NEW))
    await settle()
    expect(screen.getByTestId('changes-tray-count').textContent).toBe('1 comment on 1 file')
    expect(screen.getAllByTestId('changes-comment')).toHaveLength(1)
  })
})

describe('the round of a Send', () => {
  it('waits for the text main gave the agent, with the values Masking hid as placeholders', async () => {
    addDraft(KEY_A, codeComment({ code: "const CLIENT = 'Zorblax'", text: 'Take it out' }))
    sendAnswer = (input) => ({ text: String(input.text).replace('Zorblax', '‹WORD_1›') })
    await open()
    await press2('changes-tray-send')
    await settle()
    expect(calls.find((call) => call.channel === 'agent.send')?.input.answerText).toBe(true)
    expect(readQuotes(KEY_A).pending.map((each) => each.message)).toEqual([sentTexts()[0]!.replace('Zorblax', '‹WORD_1›')])
  })

  it('waits in the Session under the id it has once main answered', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    const release = hold('agent.send')
    await press2('changes-tray-send')
    act(() => quotesRenamed('sdk-a', 'thread-9', false))
    await release()
    const now = quoteKey(PROJECT, 'session:a', 'thread-9')
    expect([readQuotes(KEY_A).pending, readQuotes(now).pending].map((each) => each.length)).toEqual([0, 1])
    expect([drafts(KEY_A), drafts(now)]).toEqual([[], []])
  })

  it('waits for the text as composed when main does not say it (an older worfy)', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await press2('changes-tray-send')
    await settle()
    expect(readQuotes(KEY_A).pending.map((each) => each.message)).toEqual(sentTexts())
  })
})

describe('× and Clear in the tray, with the Edit of the comment open', () => {
  it.each(['changes-tray-remove', 'changes-tray-clear'])('%s keeps the popover and its text, which Save adds as a new comment', async (button) => {
    addDraft(KEY_A, codeComment())
    await open()
    await editSaved('Take it from the config.')
    await press2(button)
    expect(drafts()).toEqual([])
    expect(typed()).toBe('Take it from the config.')
    expect(inPopover('changes-comment-error').textContent).toContain('already sent or deleted')
    await press('changes-comment-save')
    expect(drafts()).toMatchObject([{ text: 'Take it from the config.' }])
  })

  it('an Edit nothing was typed in closes, and so does Delete of the popover itself', async () => {
    addDraft(KEY_A, codeComment())
    await open()
    await press2('changes-comment-edit')
    await screen.findByTestId('changes-comment-popover')
    await press2('changes-tray-remove')
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    act(() => void addDraft(KEY_A, codeComment()))
    await editSaved('Take it from the config.')
    await press('changes-comment-delete')
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(drafts()).toEqual([])
  })
})
