// Comments on the lines of someone else's PR in Review mode (worfy-pr-review ticket 10; src/renderer/pr-review/), over a
// fake preload bridge that answers the channels in the shape main sends them and applies the draft's changes as
// src/main/github/pr-review-draft.ts does:
// - «+» in the gutter and `c` on the lines picked open the popover of the Changes screen (LineComment.tsx); a click with
//   Shift picks a range; ⌘↵ saves the comment into the review draft (`prReview.saveComment`), never to a Session;
// - Suggest change puts a `suggestion` block with the text of the lines picked into the field;
// - a comment stands on its line: «Pending · Edit · Delete», the agent's «Written by the agent · Edit · Delete»; Edit
//   saves with a `ref`, so the comment is the person's from then on; Delete is `prReview.deleteComment`;
// - a delete or a move of one comment leaves the Edit and the Move open on another (worfy-polish ticket 348);
// - a comment on a line the diff of the PR lacks stands in «Not on a changed line» above the diff, with Move to line
//   and Delete;
// - the bar: «N pending comments on M files», «(K by the agent)»; Discard asks «Discard N pending comments?» first;
//   Finish review opens the dialog of Submit review (ticket 11), and is inactive while the Session of an Agent review writes;
// - a Submit that did not go through shows on the bar, in Discard and in the dialog opened again (worfy-polish ticket 348);
// - the keys: `c` is not taken in a field the person types in, and is taken from a checkbox; Escape keeps a changed
//   popover and does not close Review mode under it;
// - nothing is written while the draft could not be read, and a Linked machine gets no «+»;
// - the chip `Review draft` of a list row, from `prReview.drafts`.
// Every repository, login, path and text is invented. Nothing here reaches GitHub.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangedFile, FileDiff } from '../../src/shared/changes/types'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { PrInboxRow } from '../../src/shared/ipc/pr-inbox'
import { commentPlace, UNCONFIRMED, type ReviewComment, type ReviewCommentRef, type ReviewDraft } from '../../src/shared/ipc/pr-review'
import { ms } from '../time-scale'

const PROJECT = 'web-00000001'
/** A move of the pointer with its main button held: a drag of «+». */
const PRESSED = { buttons: 1 }
const REPO = 'example-org/web'
const NUMBER = 77
const HEAD = '3f2a9c1e5b7d4a6c8e0f1a2b3c4d5e6f7a8b9c0d'
/** The head after a push of the author. */
const NEW_HEAD = '7d0e4b2c1a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d'
const BASE = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0'
const RETRY = 'src/net/retry.ts'

const row = (over: Partial<PrInboxRow> = {}): PrInboxRow => ({
  repo: REPO,
  number: NUMBER,
  title: 'Retry on 429',
  url: `https://github.com/${REPO}/pull/${NUMBER}`,
  isDraft: false,
  author: 'dev-bo',
  headRefName: 'fix/retry-429',
  headRefOid: HEAD,
  baseRefName: 'main',
  baseRefOid: BASE,
  createdAt: '2026-11-19T10:00:00Z',
  updatedAt: '2026-11-20T10:00:00Z',
  ci: 'passing',
  reviewDecision: 'REVIEW_REQUIRED',
  mergeStateStatus: 'BLOCKED',
  additions: 3,
  deletions: 1,
  viaTeam: false,
  unresolvedThreads: 0,
  newSinceSeen: 0,
  lastActivityAt: '2026-11-20T10:00:00Z',
  threads: [],
  comments: [],
  ...over,
})

const file = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({
  path,
  oldPath: null,
  status: 'M',
  additions: 2,
  deletions: 1,
  binary: false,
  oldMode: '100644',
  newMode: '100644',
  oldBlob: `old-${path}`,
  newBlob: `new-${path}`,
  untracked: false,
  workflow: false,
  fold: null,
  ...over,
})

const FILES = [file(RETRY), file('src/net/backoff.ts', { status: 'A', oldBlob: null, oldMode: null, additions: 1, deletions: 0 })]

const hunks = (path: string): FileDiff => ({
  kind: 'hunks',
  path,
  oldPath: null,
  oldMode: null,
  newMode: null,
  whole: false,
  hunks: [
    {
      header: '@@ -1,2 +1,3 @@',
      oldStart: 1,
      oldLines: 2,
      newStart: 1,
      newLines: 3,
      section: '',
      lines: [
        { kind: 'context', text: 'const MAX = 3', oldLine: 1, newLine: 1, crlf: false, noNewline: false },
        { kind: 'del', text: 'const WAIT = 100', oldLine: 2, newLine: null, crlf: false, noNewline: false },
        { kind: 'add', text: 'const WAIT = [100, 400]', oldLine: null, newLine: 2, crlf: false, noNewline: false },
        { kind: 'add', text: 'const JITTER = 0.1', oldLine: null, newLine: 3, crlf: false, noNewline: false },
      ],
    },
  ],
})

/** retry.ts with a second hunk, new lines 19–21: a range from line 3 to line 20 crosses hunks. */
const twoHunks = (path: string): FileDiff => {
  const first = hunks(path) as Extract<FileDiff, { kind: 'hunks' }>
  return {
    ...first,
    hunks: [
      ...first.hunks,
      {
        header: '@@ -18,2 +19,3 @@',
        oldStart: 18,
        oldLines: 2,
        newStart: 19,
        newLines: 3,
        section: '',
        lines: [
          { kind: 'context', text: 'export function retry() {', oldLine: 18, newLine: 19, crlf: false, noNewline: false },
          { kind: 'del', text: '  return once()', oldLine: 19, newLine: null, crlf: false, noNewline: false },
          { kind: 'add', text: '  return withBackoff()', oldLine: null, newLine: 20, crlf: false, noNewline: false },
          { kind: 'add', text: '  // capped', oldLine: null, newLine: 21, crlf: false, noNewline: false },
        ],
      },
    ],
  }
}

const draftOf = (over: Partial<ReviewDraft> = {}): ReviewDraft => ({ schema: 1, repo: REPO, pr: NUMBER, startedOn: HEAD, payload: { body: '', comments: [] }, anchors: [], viewed: {}, state: 'draft', ...over })
const on = (line: number, body: string, path = RETRY): ReviewComment => ({ path, line, side: 'RIGHT', body })
const withComments = (comments: { comment: ReviewComment; by: 'person' | 'agent' }[], over: Partial<ReviewDraft> = {}): ReviewDraft =>
  draftOf({ payload: { body: '', comments: comments.map((each) => each.comment) }, anchors: comments.map((each) => ({ text: 'x', by: each.by })), ...over })

interface Fake {
  calls: { channel: string; input: Record<string, unknown> }[]
  draft: ReviewDraft | null
  emit: (channel: string, payload: unknown) => void
}

let main: Fake

type Answers = Record<string, (input: Record<string, unknown>) => IpcResult<unknown>>

function preload(start: { draft?: ReviewDraft | null; answers?: Answers } = {}): void {
  const handlers = new Map<number, { channel: string; handler: (payload: unknown) => void }>()
  let next = 0
  const fake: Fake = {
    calls: [],
    draft: start.draft ?? null,
    emit: (channel, payload) => {
      for (const each of handlers.values()) if (each.channel === channel) each.handler(payload)
    },
  }
  const draftAnswer = () => ({ ok: true as const, value: { repo: REPO, pr: NUMBER, draft: fake.draft, problem: null } })
  /** The comment a `ref` names, as main finds it. */
  const locate = (ref: unknown): number => commentPlace(fake.draft!.payload.comments, ref as ReviewCommentRef)
  const answer = (channel: string, input: Record<string, unknown>): IpcResult<unknown> => {
    const own = start.answers?.[channel]
    if (own !== undefined) return own(input)
    switch (channel) {
      case 'changes.list':
        return { ok: true, value: { repos: [{ repo: REPO, kind: 'pr', branch: `#${NUMBER}`, scope: (input.scope as { kind: string }).kind, base: null, headSha: HEAD, workTree: false, files: FILES, additions: 3, deletions: 1, error: null, source: 'github', truncatedAt: null }] } }
      case 'changes.file':
        return { ok: true, value: { file: hunks(input.path as string) } }
      case 'changes.commits':
        return { ok: true, value: { base: null, commits: [] } }
      case 'prReview.draft':
        return draftAnswer()
      case 'prReview.start':
        fake.draft ??= draftOf({ startedOn: input.head as string })
        // As main: a draft with nothing in it starts again on the head, when the view asks.
        if (input.restart === true && fake.draft.payload.comments.length === 0 && fake.draft.payload.body === '' && fake.draft.agent === undefined) fake.draft = { ...fake.draft, startedOn: input.head as string }
        return draftAnswer()
      case 'prReview.saveComment': {
        if (fake.draft !== null && fake.draft.startedOn !== input.head) return { ok: false, error: `The review draft is on ${fake.draft.startedOn.slice(0, 7)} now` }
        const draft = structuredClone(fake.draft ?? draftOf({ startedOn: input.head as string }))
        fake.draft = draft
        const ref = input.ref as { index: number; path: string; body: string } | undefined
        // putComment's check: the anchor has exactly the lines the comment covers.
        const { line: last, start_line: first } = input.comment as ReviewComment
        const size = last - (first ?? last) + 1
        const lines = (input.anchor as string).split(/\r?\n/u)
        const count = lines.length === size + 1 && lines.at(-1) === '' ? size : lines.length
        if (count !== size) return { ok: false, error: `The text of the commented lines has ${count} lines, the comment covers ${size} lines` }
        const anchor = { text: input.anchor as string, by: 'person' as const }
        if (ref === undefined) {
          draft.payload.comments.push(input.comment as ReviewComment)
          draft.anchors.push(anchor)
        } else {
          const index = locate(ref)
          if (index < 0) return { ok: false, error: 'The comment changed meanwhile' }
          draft.payload.comments[index] = input.comment as ReviewComment
          draft.anchors[index] = anchor
        }
        return draftAnswer()
      }
      case 'prReview.deleteComment': {
        const draft = structuredClone(fake.draft!)
        fake.draft = draft
        const index = locate(input.ref)
        if (index < 0) return { ok: false, error: 'The comment changed meanwhile' }
        draft.payload.comments.splice(index, 1)
        draft.anchors.splice(index, 1)
        return draftAnswer()
      }
      case 'prReview.discard':
        fake.draft = null
        return draftAnswer()
      case 'prReview.drafts':
        return { ok: true, value: { drafts: fake.draft === null ? [] : [{ repo: REPO, pr: NUMBER, comments: fake.draft.payload.comments.length, startedOn: fake.draft.startedOn, state: fake.draft.state }], problem: null } }
      default:
        return { ok: true, value: null }
    }
  }
  const bridge: WorfyBridge = {
    invoke: (channel, input) => {
      fake.calls.push({ channel, input: input as Record<string, unknown> })
      return Promise.resolve(answer(channel, input as Record<string, unknown>) as never)
    },
    on: (channel, handler) => {
      next += 1
      handlers.set(next, { channel, handler: handler as (payload: unknown) => void })
      return next
    },
    off: (id) => void handlers.delete(id),
  }
  main = fake
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

const calls = (channel: string): Record<string, unknown>[] => main.calls.filter((call) => call.channel === channel).map((call) => call.input)
/** The channels that change the draft. */
const writes = (): string[] => main.calls.map((call) => call.channel).filter((channel) => ['prReview.saveComment', 'prReview.deleteComment', 'prReview.discard', 'prReview.setViewed'].includes(channel))

beforeEach(() => {
  vi.resetModules()
  globalThis.localStorage.clear()
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 20))
  })

/** Review mode on the PR, opened as Start review opens it, its draft in place and the lines of retry.ts drawn. */
async function mountReview(options: { how?: 'myself' | 'agent'; readOnly?: string | null; draftless?: boolean } = {}) {
  const mode = { ...(await import('../../src/renderer/pr-review/ReviewMode')), ...(await import('../../src/renderer/pr-review/review-store')) }
  const readOnly = options.readOnly ?? null
  mode.openReviewMode({ projectId: PROJECT, repo: REPO, number: NUMBER }, options.how ?? 'myself', readOnly !== null)
  const view = render(<mode.ReviewMode projectId={PROJECT} row={row()} readOnly={readOnly} onRefresh={vi.fn()} />)
  await waitFor(() => expect(screen.getAllByTestId('changes-tree-file')).toHaveLength(2))
  await screen.findAllByTestId('changes-line')
  if (readOnly === null && options.draftless !== true) await waitFor(() => expect(screen.getByTestId('pr-review-bar')).toBeTruthy())
  await settle()
  return { mode, view }
}

/** Holds the answers of a channel until `release`: main has done its part, the window does not know yet. */
function hold(held: string): { release: () => void } {
  const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
  const invoke = bridge.invoke
  const waiting: (() => void)[] = []
  bridge.invoke = (async (channel: string, input: unknown) => {
    const answer = await (invoke as (channel: string, input: unknown) => Promise<unknown>)(channel, input)
    if (channel === held) await new Promise<void>((done) => waiting.push(done))
    return answer
  }) as WorfyBridge['invoke']
  return { release: () => { for (const done of waiting.splice(0)) done() } }
}

/** The row of a line of retry.ts, the new side by default. */
const line = (number: number, side: 'old' | 'new' = 'new', path = RETRY): HTMLElement =>
  screen.getAllByTestId('changes-line').find((each) => each.dataset.side === side && each.dataset.line === String(number) && each.closest<HTMLElement>('[data-testid="changes-hunk"]')?.dataset.path === path)!
const popover = (): HTMLElement => screen.getByTestId('changes-comment-popover')
const field = (): HTMLTextAreaElement => within(popover()).getByTestId('changes-comment-text') as HTMLTextAreaElement
/** ⌘↵: the document of the test is a Mac's (`data-platform="mac"`). */
const saveKey = () => fireEvent.keyDown(field(), { key: 'Enter', metaKey: true })
const boxes = (): HTMLElement[] => screen.queryAllByTestId('pr-review-comment')

describe('a comment on a line of the PR', () => {
  it('«+» opens the popover on its line; ⌘↵ saves it into the review draft on the commit shown; it stands on the line, Pending, with Edit and Delete', async () => {
    preload()
    await mountReview()
    fireEvent.click(within(line(2)).getByTestId('changes-line-plus'))
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${RETRY}:2 · new side`)
    expect(within(popover()).getByTestId('changes-comment-code').textContent).toBe('const WAIT = [100, 400]')
    // Images do not go to GitHub in a review comment: no Add image here.
    expect(within(popover()).queryByTestId('changes-comment-add-image')).toBeNull()
    fireEvent.change(field(), { target: { value: '  Should this read Retry-After first?  ' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]).toEqual({ projectId: PROJECT, repo: REPO, number: NUMBER, head: HEAD, comment: { path: RETRY, line: 2, side: 'RIGHT', body: 'Should this read Retry-After first?' }, anchor: 'const WAIT = [100, 400]' })
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    // Under its line, the person's: Pending, Edit and Delete.
    const box = (await screen.findAllByTestId('pr-review-comment'))[0]!
    expect(box.dataset.by).toBe('person')
    expect(box.textContent).toContain('Pending')
    expect(box.textContent).toContain('Should this read Retry-After first?')
    expect(line(2).parentElement!.contains(box) || box.compareDocumentPosition(line(2)) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(within(box).getByTestId('pr-review-comment-edit').textContent).toBe('Edit')
    expect(within(box).getByTestId('pr-review-comment-delete').textContent).toBe('Delete')
    // Never to a Session: the comments of Changes go there, these do not.
    expect(main.calls.some((call) => call.channel.startsWith('agent.') || call.channel.startsWith('sessions.') || call.channel === 'changes.targets')).toBe(false)
  })

  it('the old side is LEFT; a click with Shift picks a range and `c` comments on it, with start_line and start_side', async () => {
    preload()
    await mountReview()
    fireEvent.click(within(line(2, 'old')).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Why was it 100?' } })
    fireEvent.click(within(popover()).getByTestId('changes-comment-save'))
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]!.comment).toEqual({ path: RETRY, line: 2, side: 'LEFT', body: 'Why was it 100?' })
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())

    fireEvent.click(line(2).querySelector('.w-changes__code')!)
    fireEvent.click(line(3).querySelector('.w-changes__code')!, { shiftKey: true })
    expect(line(2).classList.contains('is-picked') && line(3).classList.contains('is-picked')).toBe(true)
    fireEvent.keyDown(document.body, { key: 'c' })
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${RETRY}:2–3 · new side`)
    fireEvent.change(field(), { target: { value: 'One block' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
    expect(calls('prReview.saveComment')[1]).toMatchObject({ comment: { path: RETRY, line: 3, side: 'RIGHT', start_line: 2, start_side: 'RIGHT', body: 'One block' }, anchor: 'const WAIT = [100, 400]\nconst JITTER = 0.1' })
  })

  it('Suggest change puts a `suggestion` block with the text of the lines picked into the field, after what is typed', async () => {
    preload()
    await mountReview()
    fireEvent.click(line(2).querySelector('.w-changes__code')!)
    fireEvent.click(line(3).querySelector('.w-changes__code')!, { shiftKey: true })
    fireEvent.keyDown(document.body, { key: 'c' })
    await screen.findByTestId('changes-comment-popover')
    fireEvent.click(within(popover()).getByTestId('changes-comment-suggest'))
    expect(field().value).toBe('```suggestion\nconst WAIT = [100, 400]\nconst JITTER = 0.1\n```')
    fireEvent.change(field(), { target: { value: 'Shorter:' } })
    fireEvent.click(within(popover()).getByTestId('changes-comment-suggest'))
    expect(field().value).toBe('Shorter:\n\n```suggestion\nconst WAIT = [100, 400]\nconst JITTER = 0.1\n```')
  })

  it('Suggest change on lines that hold a code fence: the block is one, with every line picked in it (worfy-polish 348)', async () => {
    const { unified } = await import('unified')
    const parse = (await import('remark-parse')).default
    for (const [lines, fence] of [
      [['Run it:', '```sh', 'pnpm test', '```', 'Then push.'], '````'],
      [['`````md', '```', '`````', 'end', '~~~'], '``````'],
      [['a `b` c', '``d``', '', '', ''], '```'],
    ] as const) {
      const markdown: FileDiff = {
        ...(hunks(RETRY) as Extract<FileDiff, { kind: 'hunks' }>),
        hunks: [{ header: '@@ -0,0 +1,5 @@', oldStart: 0, oldLines: 0, newStart: 1, newLines: 5, section: '', lines: lines.map((text, at) => ({ kind: 'add', text, oldLine: null, newLine: at + 1, crlf: false, noNewline: false })) }],
      }
      preload({ answers: { 'changes.file': () => ({ ok: true, value: { file: markdown } }) } })
      const { view } = await mountReview()
      fireEvent.click(line(1).querySelector('.w-changes__code')!)
      fireEvent.click(line(5).querySelector('.w-changes__code')!, { shiftKey: true })
      fireEvent.keyDown(document.body, { key: 'c' })
      await screen.findByTestId('changes-comment-popover')
      fireEvent.click(within(popover()).getByTestId('changes-comment-suggest'))
      expect(field().value).toBe(`${fence}suggestion\n${lines.join('\n')}\n${fence}`)
      const tree = unified().use(parse).parse(field().value) as { children: { type: string; lang?: string; value?: string }[] }
      expect(tree.children.map(({ type, lang, value }) => ({ type, lang, value }))).toEqual([{ type: 'code', lang: 'suggestion', value: lines.join('\n') }])
      view.unmount()
    }
  })

  it('`c` is not taken in a field the person types in, and is taken from a checkbox (Viewed)', async () => {
    preload()
    await mountReview()
    fireEvent.click(line(3).querySelector('.w-changes__code')!)
    fireEvent.keyDown(screen.getByTestId('changes-filter'), { key: 'c' })
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    const viewed = screen.getAllByTestId('pr-review-viewed')[0]!
    fireEvent.keyDown(viewed, { key: 'c' })
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${RETRY}:3 · new side`)
  })

  // worfy-changes-view ticket 09 (D2): the range is picked as on GitHub, by dragging «+», and a hint says how to comment.
  it('dragging «+» over lines picks a range and opens the popover on it; the hint «Comment on lines N–M (c)» opens it too; Escape takes the pick first', async () => {
    preload()
    const { mode } = await mountReview()
    fireEvent.mouseDown(within(line(1)).getByTestId('changes-line-plus'))
    fireEvent.mouseMove(line(2).querySelector('.w-changes__code')!, PRESSED)
    fireEvent.mouseMove(line(3).querySelector('.w-changes__code')!, PRESSED)
    fireEvent.mouseUp(line(3).querySelector('.w-changes__code')!)
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${RETRY}:1–3 · new side`)
    // While the popover is open the hint stands aside.
    expect(screen.queryByTestId('changes-pick-hint')).toBeNull()
    fireEvent.click(within(popover()).getByTestId('changes-comment-cancel'))
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())

    const hint = screen.getByTestId('changes-pick-hint')
    expect(hint.textContent).toBe('Comment on lines 1–3 (c)')
    // Under the last line picked.
    expect(line(3).compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(line(2).compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(hint)
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${RETRY}:1–3 · new side`)
    fireEvent.change(field(), { target: { value: 'One block' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]).toMatchObject({ comment: { path: RETRY, line: 3, side: 'RIGHT', start_line: 1, start_side: 'RIGHT', body: 'One block' } })
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())

    // Shift with «+» stretches a pick without a popover; Escape takes the pick away and leaves Review mode open, the next closes it.
    fireEvent.click(line(1).querySelector('.w-changes__code')!)
    fireEvent.mouseDown(within(line(2)).getByTestId('changes-line-plus'), { shiftKey: true })
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(screen.getByTestId('changes-pick-hint').textContent).toBe('Comment on lines 1–2 (c)')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByTestId('changes-pick-hint')).toBeNull()
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(mode.useReviewMode.getState().open).toBeNull()
  })

  it('Escape keeps a changed popover and does not close Review mode under it; on an unchanged one it closes the popover only', async () => {
    preload()
    const { mode } = await mountReview()
    fireEvent.click(within(line(2)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Keep me' } })
    fireEvent.keyDown(field(), { key: 'Escape' })
    await settle()
    expect(field().value).toBe('Keep me')
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    fireEvent.change(field(), { target: { value: '' } })
    fireEvent.keyDown(field(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    expect(calls('prReview.saveComment')).toEqual([])
  })
})

describe('the comments of the draft', () => {
  it('the agent\'s: «Written by the agent»; Edit saves it with its ref and it is the person\'s from then on; Delete removes it', async () => {
    preload({ draft: withComments([{ comment: on(3, 'Jitter of 0.1 is a guess.'), by: 'agent' }, { comment: on(1, 'Why three?'), by: 'person' }], { agent: { sessionId: 's-1', state: 'done' } }) })
    await mountReview({ how: 'agent' })
    await waitFor(() => expect(boxes()).toHaveLength(2))
    const agent = boxes().find((box) => box.dataset.by === 'agent')!
    expect(agent.textContent).toContain('Written by the agent')
    expect(agent.textContent).not.toContain('Pending')
    fireEvent.click(within(agent).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    expect(field().value).toBe('Jitter of 0.1 is a guess.')
    fireEvent.change(field(), { target: { value: 'Jitter of 0.1 is a guess: name the source.' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]).toEqual({
      projectId: PROJECT,
      repo: REPO,
      number: NUMBER,
      head: HEAD,
      ref: { index: 0, path: RETRY, line: 3, side: 'RIGHT', body: 'Jitter of 0.1 is a guess.' },
      comment: { path: RETRY, line: 3, side: 'RIGHT', body: 'Jitter of 0.1 is a guess: name the source.' },
      anchor: 'x',
    })
    await waitFor(() => expect(boxes().every((box) => box.dataset.by === 'person')).toBe(true))
    const edited = boxes().find((box) => box.textContent?.includes('name the source'))!
    expect(edited.textContent).toContain('Pending')

    fireEvent.click(within(boxes().find((box) => box.textContent?.includes('Why three?'))!).getByTestId('pr-review-comment-delete'))
    await waitFor(() => expect(calls('prReview.deleteComment')).toHaveLength(1))
    expect(calls('prReview.deleteComment')[0]).toEqual({ projectId: PROJECT, repo: REPO, number: NUMBER, ref: { index: 1, path: RETRY, line: 1, side: 'RIGHT', body: 'Why three?' } })
    await waitFor(() => expect(boxes()).toHaveLength(1))
  })

  it('a comment on a line the diff lacks: «Not on a changed line» above the diff, not on a line; Move to line puts it on the line picked; Delete removes it', async () => {
    preload({ draft: withComments([{ comment: on(40, 'The client retries too.'), by: 'agent' }, { comment: on(5, 'Gone file.', 'src/net/client.ts'), by: 'agent' }, { comment: on(2, 'On its line.'), by: 'person' }]) })
    await mountReview()
    const off = await screen.findByTestId('pr-review-not-on-line')
    await waitFor(() => expect(within(off).getAllByTestId('pr-review-comment')).toHaveLength(2))
    expect(off.textContent).toContain('Not on a changed line')
    expect(within(off).getAllByTestId('pr-review-comment').map((box) => box.textContent?.includes(`${RETRY}:40`) || box.textContent?.includes('src/net/client.ts:5'))).toEqual([true, true])
    // The one on a changed line is not in the list.
    expect(off.textContent).not.toContain('On its line.')
    const first = within(off).getAllByTestId('pr-review-comment')[0]!
    fireEvent.click(within(first).getByTestId('pr-review-comment-move'))
    expect(screen.getByTestId('pr-review-moving').textContent).toContain('Click a changed line')
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]).toEqual({
      projectId: PROJECT,
      repo: REPO,
      number: NUMBER,
      head: HEAD,
      ref: { index: 0, path: RETRY, line: 40, side: 'RIGHT', body: 'The client retries too.' },
      comment: { path: RETRY, line: 3, side: 'RIGHT', body: 'The client retries too.' },
      anchor: 'const JITTER = 0.1',
    })
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    await waitFor(() => expect(within(screen.getByTestId('pr-review-not-on-line')).getAllByTestId('pr-review-comment')).toHaveLength(1))
    fireEvent.click(within(within(screen.getByTestId('pr-review-not-on-line')).getByTestId('pr-review-comment')).getByTestId('pr-review-comment-delete'))
    await waitFor(() => expect(calls('prReview.deleteComment')).toHaveLength(1))
    expect(calls('prReview.deleteComment')[0]!.ref).toEqual({ index: 1, path: 'src/net/client.ts', line: 5, side: 'RIGHT', body: 'Gone file.' })
    await waitFor(() => expect(screen.queryByTestId('pr-review-not-on-line')).toBeNull())
  })
})

describe('an Edit or a Move open while another comment is deleted or moved (worfy-polish 348)', () => {
  const TEXTS = ['const MAX = 3', 'const WAIT = [100, 400]', 'const JITTER = 0.1']
  const three = (bodies: [string, string, string]): ReviewDraft =>
    draftOf({ payload: { body: '', comments: bodies.map((body, at) => on(at + 1, body)) }, anchors: TEXTS.map((text) => ({ text, by: 'person' as const })) })
  const box = (text: string): HTMLElement => boxes().find((each) => each.textContent?.includes(text))!
  const boxOn = (number: number): HTMLElement => boxes().find((each) => each.dataset.line === String(number))!
  const press = (on: HTMLElement, what: 'edit' | 'delete' | 'move') => fireEvent.click(within(on).getByTestId(`pr-review-comment-${what}`))
  const editing = async (on: HTMLElement, text: string) => {
    press(on, 'edit')
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: text } })
  }

  it('the one before it and then the one after it deleted: the text typed stays, the box is the same, Save changes that comment', async () => {
    preload({ draft: three(['One.', 'Two.', 'Three.']) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    const edited = box('Two.')
    await editing(edited, 'Two, a long new text.')
    press(box('One.'), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(2))
    press(box('Three.'), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(1))
    await settle()
    expect(field().value).toBe('Two, a long new text.')
    // The popover stands on this box: drawn anew it would lose its place.
    expect(boxes()).toEqual([edited])
    saveKey()
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(2, 'Two, a long new text.')]))
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
  })

  it('the same words on two lines: Save and Delete take the comment that was opened', async () => {
    preload({ draft: three(['One.', 'Same here.', 'Same here.']) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    await editing(boxOn(2), 'Same here: read Retry-After.')
    press(box('One.'), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(2))
    // Its neighbour with the same words goes, the Edit stays.
    press(boxOn(3), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(1))
    await settle()
    expect(field().value).toBe('Same here: read Retry-After.')
    saveKey()
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(2, 'Same here: read Retry-After.')]))
  })

  it('the same words on one line and on a range that ends there are two comments', async () => {
    const range: ReviewComment = { path: RETRY, start_line: 2, start_side: 'RIGHT', line: 3, side: 'RIGHT', body: 'Same here.' }
    preload({ draft: draftOf({ payload: { body: '', comments: [on(1, 'One.'), range, on(3, 'Same here.')] }, anchors: [{ text: TEXTS[0]!, by: 'person' }, { text: `${TEXTS[1]}\n${TEXTS[2]}`, by: 'person' }, { text: TEXTS[2]!, by: 'person' }] }) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    await editing(boxes().find((each) => each.textContent?.includes('lines 2–3'))!, 'The range.')
    press(box('One.'), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(2))
    saveKey()
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([{ ...range, body: 'The range.' }, on(3, 'Same here.')]))
  })

  it('the edited comment itself deleted, by its box or in the popover: the Edit ends, also with one just like it left', async () => {
    preload({ draft: three(['One.', 'Two.', 'Three.']) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    await editing(box('Two.'), 'Two, new.')
    press(box('Two.'), 'delete')
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    main.draft = withComments([on(1, 'One.'), on(3, 'Three.'), on(3, 'Three.')].map((comment) => ({ comment, by: 'person' as const })))
    fireEvent.click(screen.getByTestId('pr-review-refresh'))
    await waitFor(() => expect(boxes()).toHaveLength(3))
    await editing(box('Three.'), 'Three, new.')
    fireEvent.click(within(popover()).getByTestId('changes-comment-delete'))
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    expect(main.draft!.payload.comments).toEqual([on(1, 'One.'), on(3, 'Three.')])
  })

  it('another Edit opened before the answer to a delete is not closed by it', async () => {
    preload({ draft: three(['One.', 'Two.', 'Three.']) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    press(box('Two.'), 'edit')
    await screen.findByTestId('changes-comment-popover')
    const invoke = (globalThis as { worfy?: WorfyBridge }).worfy!.invoke
    let release = (): void => undefined
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = async (channel, input) => {
      const answer = await invoke(channel, input)
      if (channel === 'prReview.deleteComment') await new Promise<void>((done) => (release = done))
      return answer
    }
    press(box('Two.'), 'delete')
    fireEvent.click(within(popover()).getByTestId('changes-comment-cancel'))
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    await editing(box('Three.'), 'Three, new.')
    release()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await settle()
    expect(field().value).toBe('Three, new.')
  })

  it('another comment moved: the Edit stays and Save changes its own', async () => {
    preload({ draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }, { comment: on(2, 'Two.'), by: 'person' }]) })
    await mountReview()
    await screen.findByTestId('pr-review-not-on-line')
    await editing(box('Two.'), 'Two, new.')
    press(box('Off.'), 'move')
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(3, 'Off.'), on(2, 'Two.')]))
    await settle()
    expect(field().value).toBe('Two, new.')
    saveKey()
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(3, 'Off.'), on(2, 'Two, new.')]))
  })

  it('the edited comment itself moved: Save keeps its new lines', async () => {
    preload({ draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }]) })
    await mountReview()
    await screen.findByTestId('pr-review-not-on-line')
    await editing(box('Off.'), 'Off, new.')
    press(box('Off.'), 'move')
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(3, 'Off.')]))
    await waitFor(() => expect(within(popover()).getByTestId('changes-comment-where').textContent).toContain('3'))
    expect(field().value).toBe('Off, new.')
    saveKey()
    await waitFor(() => expect(main.draft).toMatchObject({ payload: { comments: [on(3, 'Off, new.')] }, anchors: [{ text: 'const JITTER = 0.1' }] }))
  })

  it('one of two just alike moved: the Edit stays on the other', async () => {
    preload({ draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }, { comment: on(40, 'Off.'), by: 'agent' }]) })
    await mountReview()
    await screen.findByTestId('pr-review-not-on-line')
    await editing(boxes()[0]!, 'Off, new.')
    press(boxes()[1]!, 'move')
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(40, 'Off.'), on(3, 'Off.')]))
    await settle()
    saveKey()
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(40, 'Off, new.'), on(3, 'Off.')]))
  })

  it('a Move waiting for its line goes on after others are deleted, and ends when its comment is', async () => {
    preload({ draft: withComments([{ comment: on(1, 'One.'), by: 'person' }, { comment: on(40, 'Off.'), by: 'agent' }, { comment: on(2, 'Two.'), by: 'person' }, { comment: on(41, 'Off too.'), by: 'agent' }]) })
    await mountReview()
    await screen.findByTestId('pr-review-not-on-line')
    press(box('Off.'), 'move')
    press(box('One.'), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(3))
    press(box('Two.'), 'delete')
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await settle()
    expect(screen.getByTestId('pr-review-moving').textContent).toContain(`${RETRY}:40`)
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(3, 'Off.'), on(41, 'Off too.')]))
    await waitFor(() => expect(within(screen.getByTestId('pr-review-not-on-line')).getAllByTestId('pr-review-comment')).toHaveLength(1))
    press(box('Off too.'), 'move')
    expect(screen.getByTestId('pr-review-moving')).toBeTruthy()
    press(box('Off too.'), 'delete')
    await waitFor(() => expect(screen.queryByTestId('pr-review-moving')).toBeNull())
  })

  it('a delete main refuses (another window moved the comment) says why and reads the draft again', async () => {
    preload({ draft: three(['One.', 'Two.', 'Three.']) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    main.draft = draftOf({ ...main.draft!, payload: { body: '', comments: [on(1, 'One.'), on(3, 'Two.'), on(3, 'Three.')] } })
    press(box('Two.'), 'delete')
    await waitFor(() => expect(screen.getByTestId('pr-review-notice').textContent).toContain('The comment changed meanwhile'))
    await waitFor(() => expect(box('Two.').dataset.line).toBe('3'))
    press(box('Two.'), 'delete')
    await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(1, 'One.'), on(3, 'Three.')]))
  })

  describe('the edited comment deleted or changed in another window (worfy-polish 485)', () => {
    const shownToasts = async () => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts
    /** Another window leaves only these comments in the draft, and main says the draft changed. */
    const elsewhere = async (comments: ReviewComment[]) => {
      main.draft = withComments(comments.map((comment) => ({ comment, by: 'person' as const })))
      act(() => main.emit('prReview.changed', { projectId: PROJECT, repo: REPO, number: NUMBER }))
      await settle()
    }
    const open = async (text?: string) => {
      preload({ draft: three(['One.', 'Two.', 'Three.']) })
      await mountReview()
      await waitFor(() => expect(boxes()).toHaveLength(3))
      press(box('Two.'), 'edit')
      await screen.findByTestId('changes-comment-popover')
      if (text !== undefined) fireEvent.change(field(), { target: { value: text } })
    }

    it('nothing typed: the popover closes and a toast says why', async () => {
      await open()
      await elsewhere([on(1, 'One.'), on(3, 'Three.')])
      expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
      expect((await shownToasts()).map((toast) => [toast.kind, toast.text])).toEqual([['info', `The comment on ${RETRY}:2 was deleted or changed elsewhere.`]])
    })

    it.each([
      ['deleted', [on(1, 'One.'), on(3, 'Three.')]],
      ['changed', [on(1, 'One.'), on(2, 'Two, by another window.'), on(3, 'Three.')]],
    ])('%s, with text typed: the popover closes and the toast gives the text back', async (_how, comments) => {
      const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { clipboard: { writeText } }))
      try {
        await open('Two, a long new text.')
        await elsewhere(comments)
        expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
        const [toast] = await shownToasts()
        expect(toast).toMatchObject({ kind: 'action', text: `The comment on ${RETRY}:2 was deleted or changed elsewhere. Your text was not saved.` })
        expect(toast!.actions!.map((action) => action.label)).toEqual(['Copy your text'])
        const { pressToastAction } = await import('../../src/renderer/toast/toasts')
        // A clipboard that refuses does not take the text away: the toast is there again.
        writeText.mockRejectedValueOnce(new Error('Document is not focused'))
        pressToastAction(toast!.id, 0)
        await settle()
        expect((await shownToasts()).map((each) => each.text)).toEqual([toast!.text])
        pressToastAction(toast!.id, 0)
        await settle()
        expect(writeText.mock.calls).toEqual([['Two, a long new text.'], ['Two, a long new text.']])
        expect(await shownToasts()).toEqual([])
        expect(main.draft!.payload.comments).toEqual(comments)
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('a Save main refuses for it ends the same way', async () => {
      await open('Two, new.')
      main.draft = withComments([{ comment: on(1, 'One.'), by: 'person' }])
      saveKey()
      await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
      expect((await shownToasts()).map((toast) => toast.text)).toEqual([`The comment on ${RETRY}:2 was deleted or changed elsewhere. Your text was not saved.`])
    })

    it('another comment deleted there, and a new one being written: the popover stays', async () => {
      await open('Two, new.')
      await elsewhere([on(2, 'Two.'), on(3, 'Three.')])
      expect(field().value).toBe('Two, new.')
      fireEvent.click(within(popover()).getByTestId('changes-comment-cancel'))
      fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
      await screen.findByTestId('changes-comment-popover')
      fireEvent.change(field(), { target: { value: 'A new one.' } })
      await elsewhere([])
      expect(field().value).toBe('A new one.')
      expect(await shownToasts()).toEqual([])
    })

    it.each<[string, Partial<ReviewDraft>]>([
      ['started again on another commit', { startedOn: NEW_HEAD }],
      ['submitted', { state: 'submitted' }],
    ])('a draft %s there: the popover keeps the text, and its Save says why it cannot go', async (_what, over) => {
      await open('Two, new.')
      main.draft = withComments([], over)
      act(() => main.emit('prReview.changed', { projectId: PROJECT, repo: REPO, number: NUMBER }))
      await settle()
      expect(field().value).toBe('Two, new.')
      saveKey()
      await waitFor(() => expect(popover().textContent).toContain('Copy your text'))
      expect(await shownToasts()).toEqual([])
    })

    it('deleted there while a delete of another comment runs here: looked at again once that one has ended', async () => {
      await open('Two, new.')
      const deletes = hold('prReview.deleteComment')
      // The other window's delete reaches main first, so the answer to this one has neither comment.
      main.draft = withComments([on(1, 'One.'), on(3, 'Three.')].map((comment) => ({ comment, by: 'person' as const })))
      press(box('One.'), 'delete')
      act(() => main.emit('prReview.changed', { projectId: PROJECT, repo: REPO, number: NUMBER }))
      await settle()
      expect(field().value).toBe('Two, new.')
      deletes.release()
      await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
      expect((await shownToasts()).map((toast) => toast.text)).toEqual([`The comment on ${RETRY}:2 was deleted or changed elsewhere. Your text was not saved.`])
    })

    describe('the comment a Move waits with (worfy-polish 493)', () => {
      const LOST = `The comment on ${RETRY}:40 was deleted or changed elsewhere.`
      const moving = async () => {
        preload({ draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }, { comment: on(41, 'Off too.'), by: 'agent' }]) })
        await mountReview()
        await screen.findByTestId('pr-review-not-on-line')
      }

      it.each([
        ['deleted', [on(41, 'Off too.')]],
        ['changed', [on(40, 'Off, by another window.'), on(41, 'Off too.')]],
      ])('%s there: the Move ends with the toast of a closed Edit, and the next «+» writes a new comment', async (_how, comments) => {
        await moving()
        press(box('Off.'), 'move')
        await elsewhere(comments)
        expect(screen.queryByTestId('pr-review-moving')).toBeNull()
        expect((await shownToasts()).map((toast) => [toast.kind, toast.text])).toEqual([['info', LOST]])
        fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
        expect(await screen.findByTestId('changes-comment-popover')).toBeTruthy()
        expect(calls('prReview.saveComment')).toEqual([])
      })

      it('another comment deleted there: the Move goes on', async () => {
        await moving()
        press(box('Off.'), 'move')
        await elsewhere([on(40, 'Off.')])
        expect(screen.getByTestId('pr-review-moving').textContent).toContain(`${RETRY}:40`)
        expect(await shownToasts()).toEqual([])
      })

      it('the draft could not be read for a moment: the Move goes on', async () => {
        let broken = false
        preload({
          draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }]),
          answers: { 'prReview.draft': () => (broken ? { ok: false, error: 'the disk is busy' } : { ok: true, value: { repo: REPO, pr: NUMBER, draft: main.draft, problem: null } }) },
        })
        await mountReview()
        await screen.findByTestId('pr-review-not-on-line')
        press(box('Off.'), 'move')
        broken = true
        await elsewhere([on(40, 'Off.')])
        expect(screen.queryByTestId('pr-review-bar')).toBeNull()
        broken = false
        await elsewhere([on(40, 'Off.')])
        expect(screen.getByTestId('pr-review-moving').textContent).toContain(`${RETRY}:40`)
        expect(await shownToasts()).toEqual([])
      })

      it('its own Delete is not another window\'s, also when the draft is read before the answer', async () => {
        await moving()
        press(box('Off.'), 'move')
        const deletes = hold('prReview.deleteComment')
        press(box('Off.'), 'delete')
        await settle()
        await elsewhere([on(41, 'Off too.')])
        deletes.release()
        await waitFor(() => expect(screen.queryByTestId('pr-review-moving')).toBeNull())
        expect(await shownToasts()).toEqual([])
      })

      it('deleted there while a delete of another comment runs here: looked at again once that one has ended', async () => {
        await moving()
        press(box('Off.'), 'move')
        const deletes = hold('prReview.deleteComment')
        // The other window's delete reaches main first, so the answer to this one has neither comment.
        main.draft = withComments([{ comment: on(41, 'Off too.'), by: 'person' }])
        press(box('Off too.'), 'delete')
        act(() => main.emit('prReview.changed', { projectId: PROJECT, repo: REPO, number: NUMBER }))
        await settle()
        expect(screen.getByTestId('pr-review-moving')).toBeTruthy()
        deletes.release()
        await waitFor(() => expect(screen.queryByTestId('pr-review-moving')).toBeNull())
        expect((await shownToasts()).map((toast) => toast.text)).toEqual([LOST])
      })

      it('of two just alike the other one saved: the Move stays with its own', async () => {
        preload({ draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }, { comment: on(40, 'Off.'), by: 'agent' }]) })
        await mountReview()
        await screen.findByTestId('pr-review-not-on-line')
        await editing(boxes()[0]!, 'Off, new.')
        press(boxes()[1]!, 'move')
        saveKey()
        await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
        await settle()
        fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
        await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(40, 'Off, new.'), on(3, 'Off.')]))
      })

      it('the Edit of another comment saved here meanwhile: the Move stays with its own', async () => {
        await moving()
        await editing(box('Off too.'), 'Off too, new.')
        press(box('Off.'), 'move')
        saveKey()
        await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
        await settle()
        fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
        await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(3, 'Off.'), on(41, 'Off too, new.')]))
      })

      it('its Edit open too, with text typed: one toast, with the text', async () => {
        await moving()
        await editing(box('Off.'), 'Off, new.')
        press(box('Off.'), 'move')
        await elsewhere([on(41, 'Off too.')])
        expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
        expect(screen.queryByTestId('pr-review-moving')).toBeNull()
        expect((await shownToasts()).map((toast) => toast.text)).toEqual([`${LOST} Your text was not saved.`])
      })

      it('its text saved here meanwhile: the Move takes the comment as saved', async () => {
        await moving()
        await editing(box('Off.'), 'Off, new.')
        press(box('Off.'), 'move')
        saveKey()
        await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
        await settle()
        expect(await shownToasts()).toEqual([])
        fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
        await waitFor(() => expect(main.draft!.payload.comments).toEqual([on(3, 'Off, new.'), on(41, 'Off too.')]))
      })
    })

    it('its own Move is not another window\'s, also when the draft is read before the answer', async () => {
      preload({ draft: withComments([{ comment: on(40, 'Off.'), by: 'agent' }]) })
      await mountReview()
      await screen.findByTestId('pr-review-not-on-line')
      press(box('Off.'), 'edit')
      await screen.findByTestId('changes-comment-popover')
      fireEvent.change(field(), { target: { value: 'Off, new.' } })
      press(box('Off.'), 'move')
      const saves = hold('prReview.saveComment')
      fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
      await settle()
      await elsewhere([on(3, 'Off.')])
      expect(field().value).toBe('Off, new.')
      saves.release()
      await waitFor(() => expect(within(popover()).getByTestId('changes-comment-where').textContent).toContain('3'))
      expect(field().value).toBe('Off, new.')
      expect(await shownToasts()).toEqual([])
    })

    it('its own Delete and Save are not another window\'s, also when the draft is read before their answer', async () => {
      await open('Two, new.')
      const saves = hold('prReview.saveComment')
      saveKey()
      await settle()
      await elsewhere([on(1, 'One.'), on(2, 'Two, new.'), on(3, 'Three.')])
      expect(field().value).toBe('Two, new.')
      saves.release()
      await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
      press(box('Three.'), 'edit')
      await screen.findByTestId('changes-comment-popover')
      const deletes = hold('prReview.deleteComment')
      fireEvent.click(within(popover()).getByTestId('changes-comment-delete'))
      await settle()
      await elsewhere([on(1, 'One.'), on(2, 'Two, new.')])
      expect(popover()).toBeTruthy()
      deletes.release()
      await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
      expect(await shownToasts()).toEqual([])
    })
  })
})

describe('typing on while a Save runs (worfy-polish 354)', () => {
  const two = (): ReviewDraft => withComments([{ comment: on(1, 'One.'), by: 'person' }, { comment: on(2, 'Two.'), by: 'person' }])
  const box = (text: string): HTMLElement => boxes().find((each) => each.textContent?.includes(text))!
  const edit = async (text: string, typed?: string) => {
    fireEvent.click(within(box(text)).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    if (typed !== undefined) fireEvent.change(field(), { target: { value: typed } })
  }
  const cancel = () => fireEvent.click(within(popover()).getByTestId('changes-comment-cancel'))
  /** Save pressed: main has the comment, its answer and those of later Saves are held until the function returned is called. */
  const pressSave = async () => {
    const held = hold('prReview.saveComment')
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    await settle()
    return async () => {
      held.release()
      await settle()
    }
  }

  it('in an Edit: the popover stays, the same field, on the comment as saved; the next Save changes that comment', async () => {
    preload({ draft: two() })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await edit('One.', 'One, better.')
    const answer = await pressSave()
    fireEvent.change(field(), { target: { value: 'One, better still.' } })
    const typedIn = field()
    await answer()
    expect(field()).toBe(typedIn)
    expect(field().value).toBe('One, better still.')
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
    await settle()
    await answer()
    expect(main.draft!.payload.comments).toEqual([on(1, 'One, better still.'), on(2, 'Two.')])
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('the popover then stands on the box of the comment as drawn anew, not on the one gone from the page', async () => {
    preload({ draft: two() })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await edit('One.', 'One, better.')
    const old = box('One.')
    const answer = await pressSave()
    fireEvent.change(field(), { target: { value: 'One, better still.' } })
    await answer()
    expect(old.isConnected).toBe(false)
    const measured = new Set<Element>()
    const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      measured.add(this)
      return new DOMRect(0, 0, 10, 10)
    })
    try {
      fireEvent(window, new Event('resize'))
      await settle()
    } finally {
      measure.mockRestore()
    }
    expect(measured.has(box('One, better.'))).toBe(true)
    expect(measured.has(old)).toBe(false)
  })

  it('in a new comment: the popover becomes its Edit, the same field; Save changes it, Delete is offered', async () => {
    preload({ draft: two() })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Three.' } })
    const answer = await pressSave()
    fireEvent.change(field(), { target: { value: 'Three, and why.' } })
    const typedIn = field()
    await answer()
    expect(field()).toBe(typedIn)
    expect(within(popover()).getByTestId('changes-comment-delete')).toBeTruthy()
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
    await settle()
    await answer()
    expect(main.draft!.payload.comments).toEqual([on(1, 'One.'), on(2, 'Two.'), on(3, 'Three, and why.')])
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('typed on and taken back to what was saved: nothing is left to save, the popover closes', async () => {
    preload({ draft: two() })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await edit('One.', 'One, better.')
    const answer = await pressSave()
    fireEvent.change(field(), { target: { value: 'One, better. And' } })
    fireEvent.change(field(), { target: { value: 'One, better.' } })
    await answer()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
  })

  it('Cancel, then the Edit of another comment: it stays, and its Save changes that other one', async () => {
    preload({ draft: two() })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await edit('One.', 'One, better.')
    const answer = await pressSave()
    cancel()
    await edit('Two.', 'Two, better.')
    await answer()
    expect(field().value).toBe('Two, better.')
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
    await settle()
    await answer()
    expect(main.draft!.payload.comments).toEqual([on(1, 'One, better.'), on(2, 'Two, better.')])
  })

  it('Cancel, then a new comment: it stays a new one', async () => {
    preload({ draft: two() })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    await edit('One.', 'One, better.')
    const answer = await pressSave()
    cancel()
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Three.' } })
    await answer()
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
    await settle()
    await answer()
    expect(main.draft!.payload.comments).toEqual([on(1, 'One, better.'), on(2, 'Two.'), on(3, 'Three.')])
  })

  it('Cancel, then the Edit of the same comment again: it is on the comment as saved, untouched it shows the saved text', async () => {
    for (const typed of [undefined, 'One, otherwise.']) {
      preload({ draft: two() })
      const { view } = await mountReview()
      await waitFor(() => expect(boxes()).toHaveLength(2))
      await edit('One.', 'One, better.')
      const answer = await pressSave()
      cancel()
      await edit('One.', typed)
      await answer()
      expect(field().value).toBe(typed ?? 'One, better.')
      fireEvent.change(field(), { target: { value: 'One, at last.' } })
      saveKey()
      await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
      await settle()
      await answer()
      expect(main.draft!.payload.comments).toEqual([on(1, 'One, at last.'), on(2, 'Two.')])
      view.unmount()
    }
  })

  it('of two just alike one saved, the Edit of the other opened meanwhile: it stays on the other', async () => {
    preload({ draft: withComments([{ comment: on(1, 'Same.'), by: 'person' }, { comment: on(1, 'Same.'), by: 'person' }]) })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(2))
    const both = boxes()
    fireEvent.click(within(both[0]!).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'First.' } })
    const answer = await pressSave()
    cancel()
    fireEvent.click(within(both[1]!).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Second.' } })
    await answer()
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(2))
    await settle()
    await answer()
    expect(main.draft!.payload.comments).toEqual([on(1, 'First.'), on(1, 'Second.')])
  })
})

describe('the lines a comment stands on', () => {
  const toastTexts = async (): Promise<string[]> => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.map((toast) => toast.text)
  const withAnchors = (comments: { comment: ReviewComment; by: 'person' | 'agent'; text: string }[], over: Partial<ReviewDraft> = {}): ReviewDraft =>
    draftOf({ payload: { body: '', comments: comments.map((each) => each.comment) }, anchors: comments.map(({ text, by }) => ({ text, by })), ...over })

  it('a folded file (lock, generated, too large) is read whole: its comment on a changed line is neither «Not on a changed line» nor left out of «on M files»', async () => {
    const BACKOFF = 'src/net/backoff.ts'
    preload({
      draft: withComments([{ comment: on(2, 'A.', BACKOFF), by: 'person' }]),
      answers: { 'changes.file': (input) => ({ ok: true, value: { file: input.path === BACKOFF && input.expand !== true ? { kind: 'folded', path: BACKOFF, reason: 'lock', lines: 9000 } : hunks(input.path as string) } }) },
    })
    await mountReview()
    await waitFor(() => expect(calls('changes.file').some((input) => input.path === BACKOFF && input.expand === true && input.hideWhitespace === false)).toBe(true))
    await settle()
    expect(screen.queryByTestId('pr-review-not-on-line')).toBeNull()
    expect(screen.getByTestId('pr-review-bar-count').textContent).toBe('1 pending comment on 1 file')
  })

  it('Hide whitespace: «+» on a file not read for comments yet reads it without -w and opens the popover, not nothing', async () => {
    preload()
    await mountReview()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hide whitespace' }))
    // Refresh drops what was read before: the diff is read again with -w only.
    fireEvent.click(screen.getByTestId('pr-review-refresh'))
    await settle()
    await screen.findAllByTestId('changes-line')
    const before = calls('changes.file').length
    fireEvent.click(within(line(2)).getByTestId('changes-line-plus'))
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-code').textContent).toBe('const WAIT = [100, 400]')
    expect(calls('changes.file').slice(before).some((input) => input.path === RETRY && input.hideWhitespace === false)).toBe(true)
  })

  it('Edit of the agent\'s range whose stored text is empty sends the text of its lines from the diff, and main takes it', async () => {
    const range: ReviewComment = { path: RETRY, start_line: 2, start_side: 'RIGHT', line: 3, side: 'RIGHT', body: 'Two lines.' }
    preload({ draft: withAnchors([{ comment: range, by: 'agent', text: '' }], { agent: { sessionId: 's-1', state: 'done' } }) })
    await mountReview({ how: 'agent' })
    fireEvent.click(within((await screen.findAllByTestId('pr-review-comment'))[0]!).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Two lines, both new.' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]!.anchor).toBe('const WAIT = [100, 400]\nconst JITTER = 0.1')
    await waitFor(() => expect(boxes().map((box) => box.dataset.by)).toEqual(['person']))
  })

  it('Edit of the agent\'s range off the diff with no stored text sends empty lines as many as it covers, and main takes it', async () => {
    const range: ReviewComment = { path: RETRY, start_line: 40, start_side: 'RIGHT', line: 41, side: 'RIGHT', body: 'Off.' }
    preload({ draft: withAnchors([{ comment: range, by: 'agent', text: '' }], { agent: { sessionId: 's-1', state: 'done' } }) })
    await mountReview({ how: 'agent' })
    const off = await screen.findByTestId('pr-review-not-on-line')
    fireEvent.click(within(await within(off).findByTestId('pr-review-comment')).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Off, edited.' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]!.anchor).toBe('\n')
    await waitFor(() => expect(boxes().map((box) => box.dataset.by)).toEqual(['person']))
  })

  it('Edit keeps the lines it was opened on: a comment deleted meanwhile does not pair it with a neighbour\'s text', async () => {
    preload({
      draft: withAnchors([
        { comment: on(1, 'One.'), by: 'person', text: 'const MAX = 3' },
        { comment: on(2, 'Two.'), by: 'person', text: 'const WAIT = [100, 400]' },
        { comment: on(3, 'Three.'), by: 'person', text: 'const JITTER = 0.1' },
      ]),
    })
    await mountReview()
    await waitFor(() => expect(boxes()).toHaveLength(3))
    fireEvent.click(within(boxes().find((box) => box.textContent?.includes('Two.'))!).getByTestId('pr-review-comment-edit'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'Two, edited.' } })
    fireEvent.click(within(boxes().find((box) => box.textContent?.includes('One.'))!).getByTestId('pr-review-comment-delete'))
    await waitFor(() => expect(boxes()).toHaveLength(2))
    saveKey()
    await waitFor(() => expect(calls('prReview.saveComment')).toHaveLength(1))
    expect(calls('prReview.saveComment')[0]).toMatchObject({ comment: on(2, 'Two, edited.'), anchor: 'const WAIT = [100, 400]' })
  })

  it('Suggest change is offered on the new side only', async () => {
    preload()
    await mountReview()
    fireEvent.click(within(line(2, 'old')).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    expect(within(popover()).queryByTestId('changes-comment-suggest')).toBeNull()
  })

  it('Suggest change is offered on a blank added line too, in its Edit as well; not in the Edit of lines the diff lacks (worfy-polish 541)', async () => {
    const [hunk] = (hunks(RETRY) as Extract<FileDiff, { kind: 'hunks' }>).hunks
    const blank: FileDiff = { ...(hunks(RETRY) as Extract<FileDiff, { kind: 'hunks' }>), hunks: [{ ...hunk!, lines: hunk!.lines.map((each) => (each.newLine === 3 ? { ...each, text: '' } : each)) }] }
    preload({
      draft: draftOf({ payload: { body: '', comments: [on(40, 'Off the diff.')] }, anchors: [{ text: '', by: 'agent' }] }),
      answers: { 'changes.file': (input) => ({ ok: true, value: { file: input.path === RETRY ? blank : hunks(input.path as string) } }) },
    })
    await mountReview()
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.click(within(popover()).getByTestId('changes-comment-suggest'))
    expect(field().value).toBe('```suggestion\n\n```')
    saveKey()
    await waitFor(() => expect(boxes()).toHaveLength(2), { timeout: ms(10_000) })
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull(), { timeout: ms(10_000) })
    const edit = async (at: string) => {
      fireEvent.click(within(boxes().find((box) => box.dataset.line === at)!).getByTestId('pr-review-comment-edit'))
      await screen.findByTestId('changes-comment-popover')
    }
    await edit('3')
    expect(within(popover()).getByTestId('changes-comment-suggest')).toBeTruthy()
    fireEvent.click(within(popover()).getByTestId('changes-comment-cancel'))
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull(), { timeout: ms(10_000) })
    await edit('40')
    expect(within(popover()).queryByTestId('changes-comment-suggest')).toBeNull()
  })

  it('a person\'s save and Delete tell the lists of drafts to read again (the chip Review draft)', async () => {
    preload()
    await mountReview()
    const store = await import('../../src/renderer/pr-review/review-store')
    function Probe() {
      store.useReviewDrafts(PROJECT)
      return null
    }
    render(<Probe />)
    await waitFor(() => expect(calls('prReview.drafts').length).toBeGreaterThan(0))
    await settle()
    const read = calls('prReview.drafts').length
    fireEvent.click(within(line(2)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'A.' } })
    saveKey()
    await waitFor(() => expect(calls('prReview.drafts')).toHaveLength(read + 1))
    fireEvent.click(within((await screen.findAllByTestId('pr-review-comment'))[0]!).getByTestId('pr-review-comment-delete'))
    await waitFor(() => expect(calls('prReview.drafts')).toHaveLength(read + 2))
  })

  it('an agent\'s range across hunks is «Not on a changed line» (GitHub: start_line must be in the hunk of line); a range in one hunk stands on its line', async () => {
    preload({
      draft: withComments([
        { comment: { path: RETRY, start_line: 3, start_side: 'RIGHT', line: 20, side: 'RIGHT', body: 'Across.' }, by: 'agent' },
        { comment: { path: RETRY, start_line: 2, start_side: 'RIGHT', line: 3, side: 'RIGHT', body: 'Within.' }, by: 'agent' },
      ]),
      answers: { 'changes.file': (input) => ({ ok: true, value: { file: input.path === RETRY ? twoHunks(RETRY) : hunks(input.path as string) } }) },
    })
    await mountReview()
    const off = await screen.findByTestId('pr-review-not-on-line')
    await waitFor(() => expect(within(off).getAllByTestId('pr-review-comment').map((box) => box.textContent?.includes('Across.'))).toEqual([true]))
    expect(off.textContent).not.toContain('Within.')
  })

  it('the base of the PR changed without a push: a comment on a deleted line stands on it only while the line reads as it did (worfy-polish 541)', async () => {
    const left = (line: number, body: string, over: Partial<ReviewComment> = {}): ReviewComment => ({ path: RETRY, line, side: 'LEFT', body, ...over })
    const comments = [left(2, 'Same line.'), left(2, 'Was another.'), left(2, 'Range moved.', { start_line: 1, start_side: 'LEFT' }), left(2, 'By the agent.'), on(2, 'New side.')]
    preload({
      draft: draftOf({
        payload: { body: '', comments },
        // The agent keeps no text for the old side, and the new side is of the same head: neither says anything of the base.
        anchors: ['const WAIT = 100', 'const WAIT = 250', 'const MAX = 5\nconst WAIT = 100', '', 'x'].map((text, at) => ({ text, by: at === 3 ? ('agent' as const) : ('person' as const) })),
      }),
    })
    await mountReview()
    const off = await screen.findByTestId('pr-review-not-on-line')
    await waitFor(() => expect(within(off).getAllByTestId('pr-review-comment')).toHaveLength(2), { timeout: ms(10_000) })
    for (const text of ['Was another.', 'Range moved.']) expect(off.textContent).toContain(text)
    expect(boxes()).toHaveLength(comments.length)
    // Move to line puts it on a line again, with the text it has now.
    fireEvent.click(within(within(off).getAllByTestId('pr-review-comment')[0]!).getByTestId('pr-review-comment-move'))
    fireEvent.click(within(line(2, 'old')).getByTestId('changes-line-plus'))
    await waitFor(() => expect(calls('prReview.saveComment')[0]).toMatchObject({ comment: left(2, 'Was another.'), anchor: 'const WAIT = 100' }), { timeout: ms(10_000) })
    await waitFor(() => expect(within(off).getAllByTestId('pr-review-comment')).toHaveLength(1), { timeout: ms(10_000) })
  })

  // Review round 3 of worfy-changes-view 09: a click with Shift or Shift with «+» on a line of another hunk picked across
  // hunks, the hint promised that range, and `c` refused it. A pick now stays in the hunk it began in.
  it('a click with Shift or Shift with «+» on a line of another hunk picks that line alone; `c` opens it, with no refusal', async () => {
    preload({ answers: { 'changes.file': (input) => ({ ok: true, value: { file: input.path === RETRY ? twoHunks(RETRY) : hunks(input.path as string) } }) } })
    await mountReview()
    fireEvent.click(line(3).querySelector('.w-changes__code')!)
    fireEvent.click(line(20).querySelector('.w-changes__code')!, { shiftKey: true })
    expect(screen.getByTestId('changes-pick-hint').textContent).toBe('Comment on line 20 (c)')
    fireEvent.click(line(2).querySelector('.w-changes__code')!)
    fireEvent.mouseDown(within(line(21)).getByTestId('changes-line-plus'), { shiftKey: true })
    expect(screen.getByTestId('changes-pick-hint').textContent).toBe('Comment on line 21 (c)')
    fireEvent.mouseDown(within(line(20)).getByTestId('changes-line-plus'), { shiftKey: true })
    expect(screen.getByTestId('changes-pick-hint').textContent).toBe('Comment on lines 20–21 (c)')
    fireEvent.keyDown(document.body, { key: 'c' })
    expect(within(await screen.findByTestId('changes-comment-popover')).getByTestId('changes-comment-where').textContent).toBe(`${RETRY}:20–21 · new side`)
    expect(await toastTexts()).not.toContain('A comment covers lines of one hunk: GitHub refuses a range across hunks. Pick lines of one hunk.')
    expect(writes()).toEqual([])
  })

  // Review round 4: a hunk is known by its place among the file's hunks; a pick that outlived Hide whitespace could
  // stretch into another hunk that now had its old place.
  it('Hide whitespace reads the diff again and takes the pick away', async () => {
    preload({ answers: { 'changes.file': (input) => ({ ok: true, value: { file: input.path === RETRY ? twoHunks(RETRY) : hunks(input.path as string) } }) } })
    await mountReview()
    fireEvent.click(line(20).querySelector('.w-changes__code')!)
    expect(screen.getByTestId('changes-pick-hint').textContent).toBe('Comment on line 20 (c)')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Hide whitespace' }))
    await waitFor(() => expect(line(20)).toBeTruthy())
    await settle()
    expect(screen.queryByTestId('changes-pick-hint')).toBeNull()
  })
})

describe('the bar Your review', () => {
  it('«N pending comments on M files», «(K by the agent)»; Finish review opens the dialog of Submit review, ⌘⇧↵ too', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }, { comment: on(1, 'B.', 'src/net/backoff.ts'), by: 'person' }]) })
    await mountReview()
    await waitFor(() => expect(screen.getByTestId('pr-review-bar-count').textContent).toBe('2 pending comments on 2 files'))
    const finish = screen.getByTestId('pr-review-finish')
    expect(finish.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(finish)
    const dialog = await screen.findByTestId('pr-review-finish-dialog')
    expect(within(dialog).getAllByTestId('pr-review-dialog-comment')).toHaveLength(2)
    fireEvent.click(within(dialog).getByTestId('pr-review-dialog-cancel'))
    await waitFor(() => expect(screen.queryByTestId('pr-review-finish-dialog')).toBeNull())
    fireEvent.keyDown(document.body, { key: 'Enter', metaKey: true, shiftKey: true })
    await screen.findByTestId('pr-review-finish-dialog')
    expect(calls('prReview.submit')).toEqual([])
    cleanup()
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'agent' }, { comment: on(3, 'B.'), by: 'person' }], { agent: { sessionId: 's-1', state: 'done' } }) })
    await mountReview({ how: 'agent' })
    await waitFor(() => expect(screen.getByTestId('pr-review-bar-count').textContent).toBe('2 comments (1 by the agent) on 1 file'))
  })

  it('Submit review that GitHub took: a toast, the PR read again, Review mode closes; the commit is the one the draft is numbered on', async () => {
    const anchored = '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b'
    const draft = withComments([{ comment: on(2, 'A.'), by: 'person' }], { anchoredOn: anchored })
    preload({
      draft,
      answers: {
        'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }),
        'prReview.submit': () => ({ ok: true, value: { outcome: 'submitted', reason: null, reviewUrl: `https://github.com/${REPO}/pull/${NUMBER}#pullrequestreview-1`, head: null, draft: { ...draft, state: 'submitted' } } }),
      },
    })
    const mode = { ...(await import('../../src/renderer/pr-review/ReviewMode')), ...(await import('../../src/renderer/pr-review/review-store')) }
    mode.openReviewMode({ projectId: PROJECT, repo: REPO, number: NUMBER }, 'myself', false)
    const onRefresh = vi.fn()
    render(<mode.ReviewMode projectId={PROJECT} row={row({ headRefOid: anchored })} readOnly={null} onRefresh={onRefresh} viewer="dev-me" />)
    fireEvent.click(await screen.findByTestId('pr-review-finish'))
    const dialog = await screen.findByTestId('pr-review-finish-dialog')
    await waitFor(() => expect(calls('prReview.check').length).toBeGreaterThan(0))
    onRefresh.mockClear()
    fireEvent.click(within(dialog).getByTestId('pr-review-submit'))
    await waitFor(() => expect(mode.useReviewMode.getState().open).toBeNull())
    expect(calls('prReview.submit')).toEqual([{ projectId: PROJECT, repo: REPO, number: NUMBER, event: 'COMMENT', body: '', comments: [on(2, 'A.')], commit: anchored, head: anchored }])
    expect(onRefresh).toHaveBeenCalled()
    const toasts = (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.map((toast) => toast.text)
    expect(toasts).toContain(`Review sent to ${REPO}#${NUMBER} · Comment · 1 comment`)
  })

  it('a submitted review: the bar says so with its link and offers Start a new review, no Finish review', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }], { state: 'submitted', payload: { event: 'APPROVE', body: '', comments: [on(2, 'A.')] }, reviewUrl: 'https://github.com/example-org/web/pull/77#pullrequestreview-1' }) })
    await mountReview()
    const bar = screen.getByTestId('pr-review-bar')
    expect(bar.dataset.state).toBe('submitted')
    expect(bar.textContent).toContain('You reviewed this pull request · Approve')
    expect(within(bar).getByTestId('pr-review-open-review').getAttribute('href')).toBe('https://github.com/example-org/web/pull/77#pullrequestreview-1')
    expect(within(bar).queryByTestId('pr-review-finish')).toBeNull()
    // Its comments are on GitHub: not Pending any more.
    const posted = await screen.findByTestId('pr-review-comment')
    expect(posted.textContent).toContain('Submitted')
    expect(posted.textContent).toContain('on GitHub')
    expect(posted.textContent).not.toContain('Pending')
    expect(posted.textContent).not.toContain('not on GitHub yet')
    fireEvent.click(within(bar).getByTestId('pr-review-new'))
    await waitFor(() => expect(calls('prReview.discard')).toHaveLength(1))
    await waitFor(() => expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('person'))
  })

  it('the reason a Submit failed stays on the bar', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }], { error: 'GitHub did not confirm the review: gh: Server Error (HTTP 502)' }) })
    await mountReview()
    expect(screen.getByTestId('pr-review-bar-error').textContent).toBe('GitHub did not confirm the review: gh: Server Error (HTTP 502)')
  })

  it('Discard of a draft whose Submit GitHub did not confirm warns that the review may be on GitHub already', async () => {
    preload({ draft: withComments([], { error: `${UNCONFIRMED}: gh: Not Found (HTTP 404)`, payload: { event: 'APPROVE', body: 'Ship it.', comments: [] } }) })
    await mountReview()
    const discard = screen.getByTestId('pr-review-discard')
    expect(discard.hasAttribute('disabled')).toBe(false)
    fireEvent.click(discard)
    const ask = await screen.findByTestId('pr-review-discard-confirm')
    expect(within(ask).getByRole('heading').textContent).toBe('Discard this review?')
    expect(within(ask).getByTestId('pr-review-discard-text').textContent).toContain('may be on GitHub already')
    fireEvent.click(within(ask).getByTestId('pr-review-discard-ok'))
    await waitFor(() => expect(calls('prReview.discard')).toEqual([{ projectId: PROJECT, repo: REPO, number: NUMBER }]))
  })

  it('a draft whose Submit GitHub did not confirm keeps the texts that went: no Edit, no Delete, no «+», no agent; Finish review submits them again', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }], { error: `${UNCONFIRMED}: gh: Server Error (HTTP 502)` }) })
    await mountReview()
    const bar = screen.getByTestId('pr-review-bar')
    expect(bar.dataset.state).toBe('unconfirmed')
    expect(screen.getByTestId('pr-review-bar-count').textContent).toContain('worfy first looks whether GitHub has it already')
    const shown = await screen.findByTestId('pr-review-comment')
    expect(within(shown).queryByTestId('pr-review-comment-edit')).toBeNull()
    expect(within(shown).queryByTestId('pr-review-comment-delete')).toBeNull()
    expect(screen.queryByTestId('changes-line-plus')).toBeNull()
    expect(within(bar).queryByTestId('pr-review-ask-agent')).toBeNull()
    expect(within(bar).queryByTestId('pr-review-take-over')).toBeNull()
    expect(screen.getByTestId('pr-review-finish').getAttribute('aria-disabled')).toBe('false')
  })

  it('while the Session of an Agent review writes: Finish review inactive with its reason, and no Discard', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'agent' }], { agent: { sessionId: 's-1', state: 'writing' } }) })
    await mountReview({ how: 'agent' })
    await waitFor(() => expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('writing'))
    const finish = screen.getByTestId('pr-review-finish')
    expect(finish.getAttribute('aria-disabled')).toBe('true')
    expect(finish.getAttribute('title')).toBe('Waits until the agent finishes or you stop it')
    expect(screen.queryByTestId('pr-review-discard')).toBeNull()
  })

  it('Discard asks «Discard N pending comments?»: Cancel keeps the draft; Discard removes it and Review mode closes', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }, { comment: on(3, 'B.'), by: 'person' }, { comment: on(1, 'C.'), by: 'agent' }]) })
    const { mode } = await mountReview()
    fireEvent.click(await screen.findByTestId('pr-review-discard'))
    const ask = await screen.findByTestId('pr-review-discard-confirm')
    expect(within(ask).getByRole('heading').textContent).toBe('Discard 3 pending comments?')
    fireEvent.click(within(ask).getByTestId('pr-review-discard-cancel'))
    await waitFor(() => expect(screen.queryByTestId('pr-review-discard-confirm')).toBeNull())
    expect(calls('prReview.discard')).toEqual([])
    expect(mode.useReviewMode.getState().open).not.toBeNull()

    fireEvent.click(screen.getByTestId('pr-review-discard'))
    fireEvent.click(within(await screen.findByTestId('pr-review-discard-confirm')).getByTestId('pr-review-discard-ok'))
    await waitFor(() => expect(calls('prReview.discard')).toEqual([{ projectId: PROJECT, repo: REPO, number: NUMBER }]))
    await waitFor(() => expect(mode.useReviewMode.getState().open).toBeNull())
  })

  it('Discard is inactive with no comment', async () => {
    preload()
    await mountReview()
    expect(screen.getByTestId('pr-review-discard').hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('pr-review-bar-count').textContent).toContain('No comments yet')
  })
})

describe('a Submit that did not go through, then Cancel in the dialog (worfy-polish 348)', () => {
  const REASON = `${UNCONFIRMED}: gh: Server Error (HTTP 502). Submit again: worfy first looks whether it is on GitHub already`
  /** Finish review → Approve → Submit, answered by `submit`; the dialog is then closed. */
  async function failed(submit: (input: Record<string, unknown>) => IpcResult<unknown>, said: string) {
    preload({
      draft: withComments([{ comment: on(2, 'A.'), by: 'person' }]),
      answers: { 'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }), 'prReview.submit': submit },
    })
    await mountReview()
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    const dialog = await screen.findByTestId('pr-review-finish-dialog')
    fireEvent.click(within(dialog).getByTestId('pr-review-event-APPROVE'))
    fireEvent.change(within(dialog).getByTestId('pr-review-summary'), { target: { value: 'Ship it.' } })
    fireEvent.click(within(dialog).getByTestId('pr-review-submit'))
    await waitFor(() => expect(within(dialog).getByTestId('pr-review-dialog-reason').textContent).toContain(said))
    fireEvent.click(within(dialog).getByTestId('pr-review-dialog-cancel'))
    await waitFor(() => expect(screen.queryByTestId('pr-review-finish-dialog')).toBeNull())
    await settle()
  }
  /** main after GitHub answered 502: the texts that went, with UNCONFIRMED. */
  const unconfirmed = (input: Record<string, unknown>): ReviewDraft => ({
    ...main.draft!,
    error: REASON,
    submittingAt: new Date().toISOString(),
    payload: { event: input.event as 'APPROVE', body: input.body as string, comments: input.comments as ReviewComment[] },
  })

  it('GitHub did not confirm it: the bar and Discard say so, and the dialog opens again on the texts that went, Approve', async () => {
    await failed((input) => ({ ok: true, value: { outcome: 'failed', reason: REASON, reviewUrl: null, head: null, draft: (main.draft = unconfirmed(input)) } }), UNCONFIRMED)
    expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('unconfirmed')
    expect(screen.getByTestId('pr-review-bar-error').textContent).toBe(REASON)
    fireEvent.click(screen.getByTestId('pr-review-discard'))
    expect((await screen.findByTestId('pr-review-discard-text')).textContent).toContain('may be on GitHub already')
    fireEvent.click(screen.getByTestId('pr-review-discard-cancel'))
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    const again = await screen.findByTestId('pr-review-finish-dialog')
    expect(within(again).getByTestId('pr-review-event-APPROVE').getAttribute('aria-checked')).toBe('true')
    expect((within(again).getByTestId('pr-review-summary') as HTMLTextAreaElement).value).toBe('Ship it.')
    expect(within(again).getByTestId('pr-review-dialog-unfinished').textContent).toContain('GitHub did not confirm this review')
  })

  it('an answer without the draft, or none at all: the draft is read again', async () => {
    for (const answer of [
      (): IpcResult<unknown> => ({ ok: true, value: { outcome: 'refused', reason: 'Not submitted: gone', reviewUrl: null, head: null, draft: null } }),
      (): IpcResult<unknown> => ({ ok: false, error: 'Not submitted: gone' }),
    ]) {
      await failed((input) => {
        main.draft = unconfirmed(input)
        return answer()
      }, 'Not submitted: gone')
      expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('unconfirmed')
      cleanup()
    }
  })

  it('Review mode closed and opened again while the Submit runs: its answer shows there too', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }]), answers: { 'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }) } })
    const { view } = await mountReview()
    const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
    const invoke = bridge.invoke
    let answer = (): void => undefined
    bridge.invoke = ((channel, input) => {
      if (channel !== 'prReview.submit') return invoke(channel, input)
      return new Promise((done) => {
        answer = () => {
          main.draft = unconfirmed(input as Record<string, unknown>)
          done({ ok: true, value: { outcome: 'failed', reason: REASON, reviewUrl: null, head: null, draft: main.draft } } as never)
        }
      })
    }) as WorfyBridge['invoke']
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    const dialog = await screen.findByTestId('pr-review-finish-dialog')
    await waitFor(() => expect(within(dialog).getByTestId('pr-review-dialog-lint').textContent).toContain('Checked'))
    fireEvent.click(within(dialog).getByTestId('pr-review-submit'))
    fireEvent.click(within(dialog).getByTestId('pr-review-dialog-cancel'))
    view.unmount()
    await mountReview()
    expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('person')
    answer()
    await waitFor(() => expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('unconfirmed'))
  })

  it('the dialog opened again before the answer: it says GitHub did not confirm it, on the texts that went, the summary typed since beside them (worfy-polish 354)', async () => {
    preload({
      draft: withComments([{ comment: on(2, 'A.'), by: 'person' }]),
      answers: {
        'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }),
        'prReview.submit': (input) => ({ ok: true, value: { outcome: 'failed', reason: REASON, reviewUrl: null, head: null, draft: (main.draft = unconfirmed(input)) } }),
      },
    })
    await mountReview()
    const held = hold('prReview.submit')
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.click(await screen.findByTestId('pr-review-event-APPROVE'))
    fireEvent.change(screen.getByTestId('pr-review-summary'), { target: { value: 'What went.' } })
    fireEvent.click(screen.getByTestId('pr-review-submit'))
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    await waitFor(() => expect(screen.queryByTestId('pr-review-finish-dialog')).toBeNull())
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.change(await screen.findByTestId('pr-review-summary'), { target: { value: 'Typed since.' } })
    await settle()
    held.release()
    expect((await screen.findByTestId('pr-review-dialog-unfinished')).textContent).toContain('GitHub did not confirm this review')
    expect((screen.getByTestId('pr-review-summary') as HTMLTextAreaElement).value).toBe('What went.')
    expect(screen.getByTestId('pr-review-event-APPROVE').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByTestId('pr-review-typed-since').textContent).toContain('Typed since.')
  })

  it('refused before the POST: the bar stays, with the draft main has now', async () => {
    await failed(() => {
      main.draft = withComments([{ comment: on(2, 'A.'), by: 'person' }, { comment: on(3, 'From another window.'), by: 'person' }])
      return { ok: true, value: { outcome: 'refused', reason: 'Not submitted: the draft changed meanwhile', reviewUrl: null, head: null, draft: main.draft } }
    }, 'the draft changed meanwhile')
    expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('person')
    expect(screen.getByTestId('pr-review-bar-count').textContent).toBe('2 pending comments on 1 file')
  })
})

describe('a Submit GitHub took after its Review mode was closed (worfy-polish 354)', () => {
  /** Submit, Cancel, Review mode closed; main has submitted it, the answer is held. */
  async function submitAndLeave() {
    const review = withComments([{ comment: on(2, 'A.'), by: 'person' }])
    preload({
      draft: review,
      answers: {
        'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }),
        'prReview.submit': () => ({ ok: true, value: { outcome: 'submitted', reason: null, reviewUrl: null, head: null, draft: { ...review, state: 'submitted' } } }),
      },
    })
    const { mode, view } = await mountReview()
    const held = hold('prReview.submit')
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.click(await screen.findByTestId('pr-review-submit'))
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    mode.closeReviewMode()
    view.unmount()
    return { mode, held, review }
  }
  const toastTexts = async (): Promise<string[]> => (await import('../../src/renderer/toast/toasts')).toasts.getState().toasts.map((toast) => toast.text)

  it('another PR open since stays open, its file and all; the toast says the review went', async () => {
    const { mode, held } = await submitAndLeave()
    mode.openReviewMode({ projectId: PROJECT, repo: REPO, number: NUMBER + 1 }, 'myself', false)
    mode.useReviewMode.setState({ file: 'chosen', unsaved: true })
    held.release()
    await waitFor(async () => expect(await toastTexts()).toEqual([`Review sent to ${REPO}#${NUMBER} · Comment · 1 comment`]))
    expect(mode.useReviewMode.getState()).toMatchObject({ open: { number: NUMBER + 1 }, file: 'chosen', over: false })
  })

  it('the same PR open again closes; with a comment being written it waits for it, and its bar says the review is submitted', async () => {
    const first = await submitAndLeave()
    await mountReview()
    first.held.release()
    await waitFor(() => expect(first.mode.useReviewMode.getState().open).toBeNull())
    cleanup()
    vi.resetModules()

    const { mode, held, review } = await submitAndLeave()
    await mountReview()
    fireEvent.click(within(line(3)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'B.' } })
    main.draft = { ...review, state: 'submitted' }
    held.release()
    await waitFor(() => expect(screen.getByTestId('pr-review-bar').dataset.state).toBe('submitted'))
    expect(mode.useReviewMode.getState()).toMatchObject({ open: { number: NUMBER }, over: true })
    expect((await toastTexts())[0]).toContain('The comment you were writing is not in it')
    expect(field().value).toBe('B.')
  })
})

describe('a summary typed while a Submit runs (worfy-polish 354)', () => {
  it('GitHub took the review: a toast says it did not go, and copies it', async () => {
    const review = withComments([{ comment: on(2, 'A.'), by: 'person' }])
    preload({
      draft: review,
      answers: {
        'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }),
        'prReview.submit': () => ({ ok: true, value: { outcome: 'submitted', reason: null, reviewUrl: null, head: null, draft: (main.draft = { ...review, state: 'submitted' }) } }),
      },
    })
    await mountReview()
    const held = hold('prReview.submit')
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.click(await screen.findByTestId('pr-review-submit'))
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.change(await screen.findByTestId('pr-review-summary'), { target: { value: 'Typed since.' } })
    held.release()
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await waitFor(() => expect(toasts.getState().toasts).toHaveLength(2))
    const told = toasts.getState().toasts[1]!
    expect(told).toMatchObject({ kind: 'action', text: `The summary you typed since is not in the review of ${REPO}#${NUMBER}` })
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...globalThis.navigator, clipboard: { writeText } })
    try {
      told.actions![0].run()
    } finally {
      vi.unstubAllGlobals()
    }
    expect(writeText).toHaveBeenCalledWith('Typed since.')
  })
})

describe('a change main could not write yet (worfy-polish 354)', () => {
  it('the notice stands while it is so: the draft is read again until main has written it', async () => {
    const problem = 'The review draft is not written yet: ENOSPC. worfy tries again every 5 s, and when it quits'
    let unwritten = true
    preload({
      draft: withComments([{ comment: on(2, 'A.'), by: 'person' }]),
      answers: { 'prReview.draft': () => ({ ok: true, value: { repo: REPO, pr: NUMBER, draft: main.draft, problem: unwritten ? problem : null } }) },
    })
    const { DRAFT_RETRY_MS } = await import('../../src/shared/ipc/pr-review')
    const { view } = await mountReview()
    vi.useFakeTimers()
    try {
      const read = async () => act(async () => void (await vi.advanceTimersByTimeAsync(DRAFT_RETRY_MS)))
      // The answer of a change starts the reading: Refresh reads the draft here.
      fireEvent.click(screen.getByTestId('pr-review-refresh'))
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(screen.getByTestId('pr-review-notice').textContent).toBe(problem)
      await read()
      expect(screen.getByTestId('pr-review-notice').textContent).toBe(problem)
      unwritten = false
      await read()
      expect(screen.queryByTestId('pr-review-notice')).toBeNull()
      const reads = calls('prReview.draft').length
      await read()
      expect(calls('prReview.draft')).toHaveLength(reads)
      view.unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the summary typed in Finish review and the end of the review (worfy-polish 326)', () => {
  const summary = (): HTMLTextAreaElement => screen.getByTestId('pr-review-summary') as HTMLTextAreaElement
  const answers: Answers = { 'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }) }
  const mine = (body = ''): ReviewDraft => withComments([{ comment: on(2, 'One.'), by: 'person' }], { payload: { body, comments: [on(2, 'One.')] } })
  /** Finish review, a summary typed, Cancel. */
  const typeAndCancel = async () => {
    fireEvent.click(await screen.findByTestId('pr-review-finish'))
    fireEvent.change(await screen.findByTestId('pr-review-summary'), { target: { value: 'The old review.' } })
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    await waitFor(() => expect(screen.queryByTestId('pr-review-finish-dialog')).toBeNull())
  }
  const openedSummary = async (): Promise<string> => {
    fireEvent.click(await screen.findByTestId('pr-review-finish'))
    await screen.findByTestId('pr-review-finish-dialog')
    return summary().value
  }

  it('Discard: the next review of the PR opens without it', async () => {
    preload({ draft: mine(), answers })
    const first = await mountReview()
    await typeAndCancel()
    expect(await openedSummary()).toBe('The old review.')
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    fireEvent.click(screen.getByTestId('pr-review-discard'))
    fireEvent.click(within(await screen.findByTestId('pr-review-discard-confirm')).getByTestId('pr-review-discard-ok'))
    await waitFor(() => expect(first.mode.useReviewMode.getState().open).toBeNull())
    first.view.unmount()
    main.draft = mine()
    await mountReview()
    expect(await openedSummary()).toBe('')
  })

  it('a review submitted or discarded elsewhere, then Start a new review: the summary of the old one is gone', async () => {
    preload({ draft: mine(), answers })
    const first = await mountReview()
    await typeAndCancel()
    first.view.unmount()
    // Another window submitted it.
    main.draft = { ...mine('Sent.'), state: 'submitted' }
    await mountReview()
    fireEvent.click(await screen.findByTestId('pr-review-new'))
    expect(await openedSummary()).toBe('')
    fireEvent.change(summary(), { target: { value: 'The second review.' } })
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    cleanup()
    // Another window discarded it: Start review makes a new one.
    main.draft = null
    await mountReview()
    expect(await openedSummary()).toBe('')
  })

  describe('a scheduled run that wrote nothing takes its draft away (worfy-polish 372)', () => {
    const changed = () => main.emit('prReview.changed', { projectId: PROJECT, repo: REPO, number: NUMBER })
    const runs = (over: Partial<ReviewDraft> = {}): ReviewDraft => draftOf({ agent: { sessionId: 's-1', state: 'stopped', run: 'run-1' }, ...over })

    it('the person reads on: Review mode starts a draft of theirs, with the summary and the comment they typed', async () => {
      preload({ draft: runs(), answers })
      await mountReview()
      await typeAndCancel()
      fireEvent.click(within(line(2)).getByTestId('changes-line-plus'))
      await screen.findByTestId('changes-comment-popover')
      fireEvent.change(field(), { target: { value: 'A long careful comment' } })
      expect(calls('prReview.start')).toHaveLength(1)
      main.draft = null
      // Twice: the second word of main comes before the answer of the start.
      act(() => {
        changed()
        changed()
      })
      await waitFor(() => expect(calls('prReview.start')).toHaveLength(2))
      expect(calls('prReview.start')[1]).toMatchObject({ head: HEAD, files: [expect.anything(), expect.anything()] })
      await waitFor(() => expect(main.draft).toEqual(draftOf()))
      await settle()
      expect(field().value).toBe('A long careful comment')
      expect(screen.getAllByTestId('pr-review-viewed').length).toBeGreaterThan(0)
      fireEvent.click(within(popover()).getByTestId('changes-comment-save'))
      await waitFor(() => expect(main.draft?.payload.comments).toEqual([on(2, 'A long careful comment')]))
      expect(await openedSummary()).toBe('The old review.')
      expect(calls('prReview.start')).toHaveLength(2)
    })

    it('that Start review refused: Refresh asks again, and the summary they typed is still there (worfy-polish 431)', async () => {
      let refuse = false
      const start = (input: Record<string, unknown>): IpcResult<unknown> => {
        if (refuse) return { ok: false, error: 'the profile script did not answer within 15 s' }
        main.draft ??= draftOf({ startedOn: input.head as string })
        return { ok: true, value: { repo: REPO, pr: NUMBER, draft: main.draft, problem: null } }
      }
      preload({ draft: runs(), answers: { ...answers, 'prReview.start': start } })
      await mountReview()
      await typeAndCancel()
      main.draft = null
      refuse = true
      act(changed)
      await waitFor(() => expect(screen.getByTestId('pr-review-notice').textContent).toContain('did not answer'))
      refuse = false
      fireEvent.click(screen.getByTestId('pr-review-refresh'))
      await screen.findByTestId('pr-review-bar')
      await settle()
      expect(screen.queryByTestId('pr-review-notice')).toBeNull()
      expect(await openedSummary()).toBe('The old review.')
    })

    it('Discard of such a draft starts none, whatever main says first', async () => {
      preload({
        draft: runs({ startedOn: NEW_HEAD }),
        answers: {
          ...answers,
          'prReview.discard': () => {
            main.draft = null
            changed()
            return { ok: true, value: { repo: REPO, pr: NUMBER, draft: null, problem: null } }
          },
        },
      })
      const { mode } = await mountReview()
      fireEvent.click(screen.getByTestId('pr-review-discard'))
      fireEvent.click(within(await screen.findByTestId('pr-review-discard-confirm')).getByTestId('pr-review-discard-ok'))
      await waitFor(() => expect(mode.useReviewMode.getState().open).toBeNull())
      await settle()
      expect(calls('prReview.start')).toHaveLength(1)
      expect(main.draft).toBeNull()
    })
  })

  it('a review not finished keeps it: Review mode closed and opened again gives it back', async () => {
    preload({ draft: mine(), answers })
    const first = await mountReview()
    await typeAndCancel()
    first.view.unmount()
    await mountReview()
    expect(await openedSummary()).toBe('The old review.')
  })

  it('a draft that could not be read is not a review that is over: the summary is kept', async () => {
    let broken = false
    const read = (): IpcResult<unknown> => ({ ok: true, value: { repo: REPO, pr: NUMBER, draft: broken ? null : main.draft, problem: broken ? 'The draft file could not be read' : null } })
    preload({ draft: mine(), answers: { ...answers, 'prReview.draft': read, 'prReview.start': read } })
    const first = await mountReview()
    await typeAndCancel()
    first.view.unmount()
    broken = true
    const second = await mountReview({ draftless: true })
    expect(screen.getByTestId('pr-review-notice').textContent).toContain('could not be read')
    second.view.unmount()
    broken = false
    await mountReview()
    expect(await openedSummary()).toBe('The old review.')
  })
})

describe('a push of the author while the review is open (worfy-polish 327)', () => {
  type Mounted = Awaited<ReturnType<typeof mountReview>>
  /** «+» on line 2 and a text typed into its popover. */
  const typeOn2 = async (text = 'A long careful comment') => {
    fireEvent.click(within(line(2)).getByTestId('changes-line-plus'))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: text } })
  }
  /** The read every 2 minutes brings a new head. */
  const push = async ({ mode, view }: Mounted, head = NEW_HEAD) => {
    view.rerender(<mode.ReviewMode projectId={PROJECT} row={row({ headRefOid: head })} readOnly={null} onRefresh={vi.fn()} />)
    await screen.findAllByTestId('changes-line')
    await settle()
  }
  const plus = (): number => screen.queryAllByTestId('changes-line-plus').length
  const told = (): string => screen.queryByTestId('changes-comment-error')?.textContent ?? ''
  const saveButton = () => fireEvent.click(within(popover()).getByTestId('changes-comment-save'))
  const cancelButton = () => fireEvent.click(within(popover()).getByTestId('changes-comment-cancel'))
  const checked: Answers = { 'prReview.check': () => ({ ok: true, value: { findings: [], reason: null } }) }
  /** Main has marked the draft before it answers. */
  const submitAnswer = (): IpcResult<unknown> => ({ ok: true, value: { outcome: 'submitted', reason: null, reviewUrl: null, head: null, draft: (main.draft = { ...main.draft!, state: 'submitted' }) } })
  const restarts = (): Record<string, unknown>[] => calls('prReview.start').filter((input) => input.head === NEW_HEAD)

  it('a comment typed before the push is saved on the commit of the draft, and Submit sends it on its line there', async () => {
    preload({ answers: { ...checked, 'prReview.submit': submitAnswer } })
    const mounted = await mountReview()
    await typeOn2()
    await push(mounted)
    expect(field().value).toBe('A long careful comment')
    saveKey()
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    expect(calls('prReview.saveComment')).toEqual([{ projectId: PROJECT, repo: REPO, number: NUMBER, head: HEAD, comment: on(2, 'A long careful comment'), anchor: 'const WAIT = [100, 400]' }])
    expect(main.draft).toMatchObject({ startedOn: HEAD, payload: { comments: [on(2, 'A long careful comment')] } })
    expect(screen.getByTestId('pr-review-off-lines').textContent).toContain('A long careful comment')
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.click(await screen.findByTestId('pr-review-submit'))
    await waitFor(() => expect(calls('prReview.submit')).toHaveLength(1))
    expect(calls('prReview.submit')[0]).toMatchObject({ commit: HEAD, comments: [on(2, 'A long careful comment')] })
  })

  it('an edit typed before the push is saved too', async () => {
    preload({ draft: withComments([{ comment: on(2, 'One.'), by: 'person' }]) })
    const mounted = await mountReview()
    fireEvent.click(within(boxes()[0]!).getByRole('button', { name: 'Edit' }))
    await screen.findByTestId('changes-comment-popover')
    fireEvent.change(field(), { target: { value: 'One, and two.' } })
    await push(mounted)
    saveButton()
    await waitFor(() => expect(main.draft?.payload.comments).toEqual([on(2, 'One, and two.')]))
  })

  it.each<[string, () => ReviewDraft | null, string]>([
    ['the draft is gone', () => null, 'The review draft is gone'],
    ['a Submit of the draft is on its way', () => withComments([{ comment: on(1, 'One.'), by: 'person' }], { state: 'submitting' }), UNCONFIRMED],
    ['the review is submitted', () => withComments([{ comment: on(1, 'One.'), by: 'person' }], { state: 'submitted' }), 'submitted already'],
    ['the draft started again on another commit', () => draftOf({ startedOn: NEW_HEAD, payload: { body: 'Mine.', comments: [] } }), 'The review is on 7d0e4b2 now'],
  ])('it cannot be saved: %s — the popover says why and keeps the text', async (_name, now, why) => {
    preload()
    await mountReview()
    await typeOn2()
    main.draft = now()
    fireEvent.click(screen.getByTestId('pr-review-refresh'))
    await settle()
    saveButton()
    await waitFor(() => expect(told()).toContain(why))
    expect(field().value).toBe('A long careful comment')
    expect(calls('prReview.saveComment')).toEqual([])
  })

  it('main refuses it (another window started the draft again): the reason is in the popover, with the text; the draft is read again, so the next comment is saved', async () => {
    preload()
    const mounted = await mountReview()
    await typeOn2()
    main.draft = draftOf({ startedOn: NEW_HEAD })
    saveButton()
    await waitFor(() => expect(told()).toContain('The review draft is on 7d0e4b2 now'))
    expect(field().value).toBe('A long careful comment')
    // This window knows it now, without a Refresh: with the head it is on read too, a comment goes there.
    await waitFor(() => expect(screen.getByTestId('pr-review-new-commits').textContent).toContain('you started on 7d0e4b2'))
    await push(mounted)
    cancelButton()
    await typeOn2('Again')
    saveButton()
    await waitFor(() => expect(main.draft?.payload.comments).toEqual([on(2, 'Again')]))
    expect(calls('prReview.saveComment').at(-1)).toMatchObject({ head: NEW_HEAD })
  })

  it('Close keeps a comment typed and not saved, as Escape does, and says so; after Cancel it closes', async () => {
    preload()
    const { mode } = await mountReview()
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await typeOn2()
    fireEvent.click(screen.getByTestId('pr-review-close'))
    await settle()
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    expect(field().value).toBe('A long careful comment')
    expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual(['Save or cancel the comment you are writing first'])
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await settle()
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    expect(field().value).toBe('A long careful comment')
    cancelButton()
    fireEvent.click(screen.getByTestId('pr-review-close'))
    expect(mode.useReviewMode.getState().open).toBeNull()
  })

  it('Close with a popover nothing was typed into closes at once', async () => {
    preload()
    const { mode } = await mountReview()
    await typeOn2('')
    fireEvent.click(screen.getByTestId('pr-review-close'))
    expect(mode.useReviewMode.getState().open).toBeNull()
  })

  it.each<['Submit' | 'Discard']>([['Submit'], ['Discard']])('%s ends the review with a comment typed: Review mode stays with the text and closes once it is cancelled', async (how) => {
    preload({ draft: withComments([{ comment: on(1, 'One.'), by: 'person' }]), answers: { ...checked, 'prReview.submit': submitAnswer } })
    const { mode } = await mountReview()
    await typeOn2()
    if (how === 'Submit') {
      fireEvent.click(screen.getByTestId('pr-review-finish'))
      fireEvent.click(await screen.findByTestId('pr-review-submit'))
    } else {
      fireEvent.click(screen.getByTestId('pr-review-discard'))
      fireEvent.click(await screen.findByTestId('pr-review-discard-ok'))
    }
    await waitFor(() => expect(calls(how === 'Submit' ? 'prReview.submit' : 'prReview.discard')).toHaveLength(1))
    await settle()
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    expect(field().value).toBe('A long careful comment')
    saveButton()
    await waitFor(() => expect(told()).toContain(how === 'Submit' ? 'submitted already' : 'The review draft is gone'))
    cancelButton()
    await waitFor(() => expect(mode.useReviewMode.getState().open).toBeNull())
  })

  it.each<['Save' | 'Cancel']>([['Save'], ['Cancel']])('Submit with a comment typed, then Start a new review: %s in the popover leaves the new review open', async (how) => {
    preload({
      draft: withComments([{ comment: on(1, 'One.'), by: 'person' }]),
      answers: {
        ...checked,
        'prReview.submit': submitAnswer,
      },
    })
    const { mode } = await mountReview()
    await typeOn2()
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.click(await screen.findByTestId('pr-review-submit'))
    fireEvent.click(await screen.findByTestId('pr-review-new'))
    await waitFor(() => expect(main.draft).toMatchObject({ state: 'draft', payload: { comments: [] } }))
    await screen.findByTestId('pr-review-discard')
    await settle()
    if (how === 'Save') saveButton()
    else cancelButton()
    await waitFor(() => expect(screen.queryByTestId('changes-comment-popover')).toBeNull())
    await settle()
    expect(mode.useReviewMode.getState().open).not.toBeNull()
    expect(main.draft?.payload.comments).toEqual(how === 'Save' ? [on(2, 'A long careful comment')] : [])
  })

  it('a draft with nothing in it starts again on the new head by itself: «+» is back, no strip of new commits', async () => {
    preload()
    const mounted = await mountReview()
    expect(plus()).toBeGreaterThan(0)
    await push(mounted)
    await waitFor(() => expect(plus()).toBeGreaterThan(0))
    expect(restarts()).toHaveLength(1)
    expect(restarts()[0]).toMatchObject({ restart: true })
    expect(main.draft?.startedOn).toBe(NEW_HEAD)
    expect(screen.queryByTestId('pr-review-new-commits')).toBeNull()
    expect(screen.getByTestId('pr-review-discard').hasAttribute('disabled')).toBe(true)
    await typeOn2()
    saveButton()
    await waitFor(() => expect(calls('prReview.saveComment')[0]).toMatchObject({ head: NEW_HEAD }))
  })

  it('so does one left from an earlier head, when Review mode opens on the new one', async () => {
    preload({ draft: draftOf({ startedOn: NEW_HEAD }) })
    await mountReview()
    await waitFor(() => expect(plus()).toBeGreaterThan(0))
    expect(main.draft?.startedOn).toBe(HEAD)
  })

  it.each<[string, Partial<ReviewDraft>]>([
    ['a comment', { payload: { body: '', comments: [on(2, 'One.')] }, anchors: [{ text: 'x', by: 'person' }] }],
    ['a summary', { payload: { body: 'Mine.', comments: [] } }],
    ['an agent at work', { agent: { sessionId: 's-1', state: 'writing' } }],
    ['an agent that was stopped', { agent: { sessionId: 's-1', state: 'stopped' } }],
    ['a Submit GitHub did not confirm', { error: `${UNCONFIRMED}: gh timed out` }],
  ])('a draft with %s does not start again by itself', async (_name, over) => {
    preload({ draft: draftOf(over) })
    await push(await mountReview())
    await screen.findByTestId('pr-review-new-commits')
    expect(restarts()).toEqual([])
    expect(main.draft?.startedOn).toBe(HEAD)
  })

  it('nor one with a summary typed in Finish review and not submitted, there or on opening again: Discard is the way on', async () => {
    preload({ answers: checked })
    const mounted = await mountReview()
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    fireEvent.change(await screen.findByTestId('pr-review-summary'), { target: { value: 'Typed.' } })
    await push(mounted)
    expect(restarts()).toEqual([])
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    await settle()
    expect(restarts()).toEqual([])
    mounted.view.unmount()
    render(<mounted.mode.ReviewMode projectId={PROJECT} row={row({ headRefOid: NEW_HEAD })} readOnly={null} onRefresh={vi.fn()} />)
    await screen.findByTestId('pr-review-new-commits')
    await settle()
    expect(restarts().every((input) => input.restart === false)).toBe(true)
    expect(main.draft?.startedOn).toBe(HEAD)
    expect(screen.getByTestId('pr-review-discard').hasAttribute('disabled')).toBe(false)
  })

  it('a popover open on its lines holds it back, and its comment lands on the old commit; cancelled, the draft starts again', async () => {
    preload()
    const mounted = await mountReview()
    await typeOn2('')
    await push(mounted)
    expect(restarts()).toEqual([])
    fireEvent.change(field(), { target: { value: 'Typed after the push' } })
    cancelButton()
    await waitFor(() => expect(main.draft?.startedOn).toBe(NEW_HEAD))
    expect(restarts()).toHaveLength(1)
  })

  it('the Finish review dialog open holds it back, so what it shows is what goes; closed, the draft starts again', async () => {
    preload({ answers: checked })
    const mounted = await mountReview()
    fireEvent.click(screen.getByTestId('pr-review-finish'))
    await screen.findByTestId('pr-review-finish-dialog')
    await push(mounted)
    expect(restarts()).toEqual([])
    fireEvent.click(screen.getByTestId('pr-review-dialog-cancel'))
    await waitFor(() => expect(main.draft?.startedOn).toBe(NEW_HEAD))
  })

  it('it did not start again: Discard is active and asks «Discard this review?», the bar says what to do; it is not tried in a loop, Refresh tries again', async () => {
    let refuse = false
    preload({
      answers: {
        'prReview.start': (input) => {
          if (refuse) return { ok: false, error: 'The disk is full' }
          main.draft ??= draftOf({ startedOn: input.head as string })
          return { ok: true, value: { repo: REPO, pr: NUMBER, draft: main.draft, problem: null } }
        },
      },
    })
    const mounted = await mountReview()
    refuse = true
    await push(mounted)
    await waitFor(() => expect(screen.getByTestId('pr-review-notice').textContent).toContain('The disk is full'))
    await settle()
    expect(restarts()).toHaveLength(1)
    fireEvent.click(screen.getByTestId('pr-review-refresh'))
    await screen.findAllByTestId('changes-line')
    await settle()
    expect(restarts()).toHaveLength(2)
    expect(screen.getByTestId('pr-review-bar-count').textContent).toContain('Discard')
    fireEvent.click(screen.getByTestId('pr-review-discard'))
    const ask = await screen.findByTestId('pr-review-discard-confirm')
    expect(ask.textContent).toContain('Discard this review?')
    fireEvent.click(within(ask).getByTestId('pr-review-discard-ok'))
    await waitFor(() => expect(main.draft).toBeNull())
  })
})

describe('nothing to write to', () => {
  it('the draft could not be read and Start review failed: no «+», `c` opens nothing, nothing is written', async () => {
    preload({ answers: { 'prReview.draft': () => ({ ok: false, error: 'disk' }), 'prReview.start': () => ({ ok: false, error: 'disk' }) } })
    await mountReview({ draftless: true })
    await waitFor(() => expect(calls('prReview.start')).toHaveLength(1))
    await settle()
    expect(screen.queryAllByTestId('changes-line-plus')).toEqual([])
    fireEvent.click(line(2).querySelector('.w-changes__code')!)
    fireEvent.keyDown(document.body, { key: 'c' })
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(writes()).toEqual([])
  })

  it('a Linked machine: no «+», no `c`, no prReview call', async () => {
    preload()
    await mountReview({ readOnly: 'Review on the machine of the Project' })
    expect(screen.queryAllByTestId('changes-line-plus')).toEqual([])
    fireEvent.click(line(2).querySelector('.w-changes__code')!)
    fireEvent.keyDown(document.body, { key: 'c' })
    await settle()
    expect(screen.queryByTestId('changes-comment-popover')).toBeNull()
    expect(main.calls.filter((call) => call.channel.startsWith('prReview.'))).toEqual([])
  })
})

describe('the chip Review draft of a list row', () => {
  it('a row with a draft of comments: «Review draft», «3 pending comments, started on 3f2a9c1»; none without one', async () => {
    preload()
    const { PrListItem } = await import('../../src/renderer/pr-inbox/PrInboxView')
    const props = { group: 'needs-review' as const, row: row(), ticket: undefined, viewer: 'dev-me', now: Date.parse('2026-11-20T12:00:00Z'), selected: false, onSelect: vi.fn() }
    const first = render(<PrListItem {...props} draft={{ repo: REPO, pr: NUMBER, comments: 3, startedOn: HEAD, state: 'draft' }} />)
    const chip = screen.getByTestId('pr-review-draft-chip')
    expect(chip.textContent).toBe('Review draft')
    expect(chip.getAttribute('title')).toBe('3 pending comments, started on 3f2a9c1')
    first.unmount()
    render(<PrListItem {...props} />)
    expect(screen.queryByTestId('pr-review-draft-chip')).toBeNull()
  })

  it('useReviewDrafts reads prReview.drafts for the Project, and again after a change of a draft', async () => {
    preload({ draft: withComments([{ comment: on(2, 'A.'), by: 'person' }]) })
    const store = await import('../../src/renderer/pr-review/review-store')
    function Probe() {
      const drafts = store.useReviewDrafts(PROJECT)
      return <span data-testid="probe">{JSON.stringify([...drafts.values()].map((each) => `${each.repo}#${each.pr}:${each.comments}`))}</span>
    }
    render(<Probe />)
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe(JSON.stringify([`${REPO}#${NUMBER}:1`])))
    expect(calls('prReview.drafts')).toEqual([{ projectId: PROJECT }])
    main.draft = withComments([{ comment: on(2, 'A.'), by: 'person' }, { comment: on(3, 'B.'), by: 'person' }])
    act(() => store.draftChanged())
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe(JSON.stringify([`${REPO}#${NUMBER}:2`])))
  })
})
