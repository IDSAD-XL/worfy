// The comments on the lines of someone else's PR in Review mode (worfy-pr-review ticket 10; spec, implementation
// decisions, 7): the popover and the keys of the comments of the Changes screen (changes/LineComment.tsx, worfy-changes-view
// ticket 05), but the comment goes into the review draft of the PR (`prReview.saveComment`), never to a Session.
//
// - A comment is made on a line or a range of one file and one side, picked as on the Changes screen
//   (changes/line-pick.tsx, worfy-changes-view ticket 09): «+» in the gutter, dragged over lines for a range; the key `c`
//   or the hint under the lines picked (a click picks a line, a click with Shift, Shift with «+» or a selection across
//   lines picks a range). ⌘↵ saves it. Suggest change puts a `suggestion` block with the text of the lines picked into
//   the field, its fence longer than any in the lines. No images: GitHub takes none in a review comment.
// - New comments are numbered on the commit of the draft (draftCommitOf), so they are made only while the diff shown is
//   that commit's: All changes on a head the draft is on. A head past it lists the comments above the diff (ReviewMode).
//   A popover opened before that head came keeps its commit and its lines, and saves on them. What cannot be saved — the
//   draft gone, submitted, being submitted, on another commit — says why in the popover, which keeps the text
//   (worfy-polish ticket 327).
// - A comment stands under its last line: «Pending · Edit · Delete», the agent's «Written by the agent · Edit · Delete».
//   Edit saves it with its `ref`, which makes it the person's (main sets `by: 'person'`).
// - A comment is known by its file, lines, side and text (commentPlace), not by its place in the draft: a delete or a move
//   of one leaves the Edit and the Move open on another as they are (worfy-polish ticket 348). An Edit or a Move whose
//   comment another window deleted or changed ends with a toast (worfy-polish tickets 485, 493).
// - A Save ends only the popover it was pressed in, and only when nothing was typed there since; else that popover is the
//   Edit of the comment as saved (worfy-polish ticket 354).
// - The Edit of a comment that another window or an Agent review deleted or changed closes, and a toast says so; text
//   typed there can be copied from it (worfy-polish ticket 485).
// - A comment on a line the diff of the PR lacks (an agent took a wrong line, a file not in the PR) stands in
//   «Not on a changed line» above the diff: GitHub refuses it (422). Move to line puts it on the line the person takes
//   next («+» or `c`); Delete removes it. Which lines the diff has is read for the files with comments (`changes.file`,
//   which main keeps in memory per head). So does a comment on a deleted line whose text is another one now: the PR moved to
//   another base without a push, and the same number is another line (worfy-polish ticket 541).
// - A popover with text not saved yet stays open: «+», `c` and Edit do not replace it, and Escape keeps it (the rule of
//   the Changes screen, worfy-polish 136); no way out of Review mode takes it away (leaveReviewMode).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { ChangesPrRef, DiffHunk, DiffLine, FileDiff } from '../../shared/changes/types'
import { failureReason } from '../../shared/ipc/channels'
import '../../shared/ipc/changes'
import '../../shared/ipc/pr-review'
import { commentPlace, commentRefOf, oldLinesChanged, submitPending, TEXTS_LOCKED, type PrReviewDraftAnswer, type ReviewComment, type ReviewCommentRef, type ReviewDraft } from '../../shared/ipc/pr-review'
import { SHORTCUTS } from '../../shared/shortcuts'
import type { DiffPaneProps, FileReadOf, LineSide } from '../changes/DiffPane'
import { lineNumber, type DiffLayout, type FileEntry } from '../changes/diff-window'
import { LineCommentPopover, type LinePopover } from '../changes/LineComment'
import { useLinePick } from '../changes/line-pick'
import { invoke } from '../ipc'
import { label as shortcutLabel } from '../shortcuts/match'
import { offerCopy } from '../toast/offer-copy'
import { showToast } from '../toast/toasts'
import { DraftComment, type PlacedComment } from './DraftComment'
import { draftChanged, draftCommitOf, sameCommit, sayUnsaved, short } from './review-store'

const sideOf = (side: LineSide): ReviewComment['side'] => (side === 'old' ? 'LEFT' : 'RIGHT')
const lineSideOf = (side: ReviewComment['side']): LineSide => (side === 'LEFT' ? 'old' : 'new')
const refOf = ({ index, comment }: PlacedComment): ReviewCommentRef => commentRefOf(index, comment)
/** The two are one comment for main (commentPlace), whatever their places in the draft are now. */
const sameComment = (a: PlacedComment | null, b: PlacedComment): boolean => a !== null && commentPlace([a.comment], refOf(b)) === 0
const whereOf = (comment: ReviewComment): string => `${comment.path}:${comment.start_line === undefined ? comment.line : `${comment.start_line}–${comment.line}`}`
const lostText = ({ comment }: PlacedComment): string => `The comment on ${whereOf(comment)} was deleted or changed elsewhere.`

/** The comment stands under this line: its last line, on its side. Inline draws a context line once, on the new side. */
function commentOnLine(comment: ReviewComment, line: DiffLine, side: LineSide, layout: DiffLayout): boolean {
  if (comment.side === 'RIGHT') return side === 'new' && line.kind !== 'del' && line.newLine === comment.line
  return line.kind !== 'add' && line.oldLine === comment.line && (side === 'old' || (layout === 'inline' && line.kind === 'context'))
}

/** The text of each line of a side in a file's hunks, by its number. */
function sideLines(hunks: readonly DiffHunk[], side: LineSide): Map<number, string> {
  const lines = new Map<number, string>()
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      const number = lineNumber(line, side)
      if (number !== null) lines.set(number, line.text)
    }
  }
  return lines
}

/** The hunk each line of a side is in, by its number: GitHub takes a range only within one hunk. */
function sideHunks(hunks: readonly DiffHunk[], side: LineSide): Map<number, number> {
  const lines = new Map<number, number>()
  hunks.forEach((hunk, index) => {
    for (const line of hunk.lines) {
      const number = lineNumber(line, side)
      if (number !== null) lines.set(number, index)
    }
  })
  return lines
}

/** The text of the lines a comment is made on, or why it cannot be made there. */
type LinesOf = { ok: true; code: string } | { ok: false; why: string }

const ACROSS_HUNKS = 'A comment covers lines of one hunk: GitHub refuses a range across hunks. Pick lines of one hunk.'

/** The popover of Review mode. `known` — the text of its lines is: an empty `code` is a blank line then, not lines not read. */
type ReviewPopover = LinePopover & { known: boolean }

/** The popover holds a text that Save has not kept: other than the comment had when it opened. */
const holdsText = (open: LinePopover | null): boolean => open !== null && open.text.trim() !== open.was.text.trim()

/**
 * The block of Suggest change: a fence longer than any run of backticks in the lines, so a fence of their own (a Markdown
 * file) does not end the block before its last line, which GitHub would then delete.
 */
function suggestionBlock(code: string): string {
  const longest = (code.match(/`+/gu) ?? []).reduce((most, run) => Math.max(most, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}suggestion\n${code}\n${fence}`
}

/** A click on these is theirs, not a pick of the line. */
const OWN_CONTROLS = 'button, a, input, textarea, .w-cl, .w-pr-review-comment'

export type { PlacedComment }

export interface ReviewCommentsOptions {
  projectId: string
  repo: string
  number: number
  subject: ChangesPrRef | null
  draft: ReviewDraft | null
  /** The draft's comments may be changed: this machine holds the draft, it was read, and it is not submitted. */
  canChange: boolean
  /** The diff shown is All changes of the commit the draft is numbered on: the comments stand on their lines. */
  onLines: boolean
  /** New comments may be made and moved: canChange and onLines. */
  canAdd: boolean
  layout: DiffLayout
  /** Every file of the PR, filtered or not. */
  entries: readonly FileEntry[]
  /** The files were read without an error: a comment on a file not among them is not on a changed line. */
  filesRead: boolean
  generation: number
  /** The read of the diff shown (head, scope, Hide whitespace, Refresh): a new one takes the lines picked away. */
  diffView: string
  /** Where the rows of the diff and the comments are looked for. */
  body: RefObject<HTMLElement | null>
  /** The draft main answered with after a change. */
  onAnswer: (answer: PrReviewDraftAnswer) => void
  /** Main refused a comment: the draft is not what this window shows (another one changed it). */
  onRefused: () => void
  onNotice: (text: string) => void
}

export interface ReviewCommentsLayer {
  diff: Pick<DiffPaneProps, 'renderGutter' | 'renderBelow' | 'isPicked' | 'lineEvents' | 'onFileRead'>
  /** The key `c`: the comment of the lines picked; false when it is not Review mode's to take. */
  commentKey: () => boolean
  /** Escape: true when it took the lines picked away (Review mode stays then). */
  clearPick: () => boolean
  /** The comments of the draft, in its order. */
  comments: readonly PlacedComment[]
  /** The comments on lines the diff of the PR lacks, known so far. */
  offLines: readonly PlacedComment[]
  /** «Not on a changed line» above the diff; null without such a comment. */
  offList: ReactNode
  /** What a comment listed apart from its lines shows (Edit, Delete). */
  listed: (placed: PlacedComment) => ReactNode
  /** The popover. */
  overlay: ReactNode
  /** The popover is open, and it holds a text not saved. */
  open: boolean
  unsaved: boolean
}

/** The hunks a file's diff has, and the hunk of each line of each side; `none` — no hunks at all (binary, too large for GitHub). */
type FileLines = { old: ReadonlyMap<number, number>; new: ReadonlyMap<number, number>; hunks: readonly DiffHunk[] } | 'none'

export function useReviewComments(options: ReviewCommentsOptions): ReviewCommentsLayer {
  const { projectId, repo, number, subject, draft, canChange, onLines, canAdd, layout, entries, filesRead, generation, body, onAnswer, onRefused, onNotice } = options
  const saveKeys = shortcutLabel(SHORTCUTS.quoteSave)
  const draftCommit = draft === null ? null : draftCommitOf(draft)
  const comments = useMemo<PlacedComment[]>(() => (draft === null ? [] : draft.payload.comments.map((comment, index) => ({ index, comment, by: draft.anchors[index]?.by ?? 'person' }))), [draft])

  /**
   * The key of a comment's box and of its popover: the comment and which of the same ones it is, not its place, which a
   * delete of another one shifts — the box would be drawn anew and the popover on it lose its anchor.
   */
  const boxKey = (placed: PlacedComment): string => {
    const twins = comments.filter((each) => each.index < placed.index && sameComment(each, placed)).length
    return JSON.stringify(commentRefOf(twins, placed.comment))
  }

  // ── which lines the diff has, for the files with comments ──
  const readFor = JSON.stringify([projectId, subject, generation])
  const [lines, setLines] = useState<{ of: string; map: ReadonlyMap<string, FileLines> }>({ of: readFor, map: new Map() })
  const known = lines.of === readFor ? lines.map : null
  // The hunks of All changes by file, read without -w and unfolded: the text of the lines a comment is made or moved on.
  const read = useRef<{ of: string; map: Map<string, FileDiff> }>({ of: readFor, map: new Map() })
  /** The reads asked for, by file: each file is read once per readFor. */
  const reading = useRef<{ of: string; map: Map<string, Promise<void>> }>({ of: readFor, map: new Map() })
  const keep = useCallback(
    (path: string, diff: FileDiff) => {
      const lineSets: FileLines = diff.kind === 'hunks' ? { old: sideHunks(diff.hunks, 'old'), new: sideHunks(diff.hunks, 'new'), hunks: diff.hunks } : 'none'
      setLines((previous) => ({ of: readFor, map: new Map(previous.of === readFor ? previous.map : []).set(path, lineSets) }))
    },
    [readFor],
  )
  /**
   * Reads a file of All changes for the comments: without -w (Hide whitespace changes the lines a hunk has) and unfolded
   * (a lock, generated or too large file comes folded without `expand`, with no lines at all).
   */
  const readFile = (entry: FileEntry): Promise<void> => {
    if (reading.current.of !== readFor) reading.current = { of: readFor, map: new Map() }
    const asked = reading.current.map.get(entry.key)
    if (asked !== undefined) return asked
    const of = readFor
    const next =
      subject === null
        ? Promise.resolve()
        : invoke('changes.file', { projectId, subject, repo: entry.repo, scope: { kind: 'all' }, path: entry.file.path, oldPath: entry.file.oldPath, untracked: entry.file.untracked, hideWhitespace: false, expand: true }).then((result) => {
            if (reading.current.of !== of || !result.ok) return
            // A file main still answers folded has its lines unknown: neither on a changed line nor off one.
            if (result.value.file.kind === 'folded') return
            if (read.current.of !== of) read.current = { of, map: new Map() }
            read.current.map.set(entry.key, result.value.file)
            keep(entry.file.path, result.value.file)
          })
    reading.current.map.set(entry.key, next)
    return next
  }
  const readLatest = useRef(readFile)
  useEffect(() => {
    readLatest.current = readFile
  })
  const commented = [...new Set(comments.map(({ comment }) => comment.path))].sort().join('\n')
  useEffect(() => {
    if (subject === null || !canChange) return
    for (const path of commented === '' ? [] : commented.split('\n')) {
      const entry = entries.find((each) => each.file.path === path)
      if (entry !== undefined) void readLatest.current(entry)
    }
    // The paths with comments, the files and what they are read for start a read; readFile asks once per readFor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commented, entries, readFor, canChange])
  const onFileRead = useCallback(
    (entry: FileEntry, diff: FileDiff, readOf: FileReadOf) => {
      // A read with -w has other hunks, a folded one no lines: the comments read the file themselves (readFile).
      if (readOf.scope.kind !== 'all' || readOf.hideWhitespace || readOf.generation !== generation || diff.kind === 'folded') return
      if (read.current.of !== readFor) read.current = { of: readFor, map: new Map() }
      read.current.map.set(entry.key, diff)
    },
    [generation, readFor],
  )

  /**
   * Whether the comment is on lines the diff of the PR lacks, on a range across hunks (GitHub: «start_line must be
   * part of the same hunk as the line»), or on deleted lines that are others now; a file not read yet is not known to be.
   */
  const isOff = ({ comment, index }: PlacedComment): boolean => {
    if (!entries.some((entry) => entry.file.path === comment.path)) return filesRead
    const file = known?.get(comment.path)
    if (file === undefined) return false
    if (file === 'none') return true
    const hunkOf = (side: ReviewComment['side'], at: number): number | undefined => file[lineSideOf(side)].get(at)
    const last = hunkOf(comment.side, comment.line)
    if (last === undefined) return true
    if (comment.start_line !== undefined && hunkOf(comment.start_side ?? comment.side, comment.start_line) !== last) return true
    return oldLinesChanged(comment, draft?.anchors[index]?.text ?? '', file.hunks)
  }
  const offLines = onLines ? comments.filter(isOff) : []

  // ── the popover ──
  const [popover, setPopover] = useState<ReviewPopover | null>(null)
  const popoverNow = useRef<ReviewPopover | null>(null)
  const putPopover = useCallback((next: ReviewPopover | null | ((open: ReviewPopover | null) => ReviewPopover | null)) => {
    popoverNow.current = typeof next === 'function' ? next(popoverNow.current) : next
    setPopover(popoverNow.current)
  }, [])
  /** The comment the popover edits, as main finds it again. */
  const [editing, setEditing] = useState<PlacedComment | null>(null)
  /** The commit whose lines the popover is on: its comment is saved there, whatever head came since. */
  const [openedOn, setOpenedOn] = useState<string | null>(null)
  /** The comment Move to line waits to put on the next line taken. */
  const [moving, setMoving] = useState<PlacedComment | null>(null)
  /** `editing` as it is when an answer of main comes: the person may have closed that Edit and opened another. */
  const editingNow = useRef<PlacedComment | null>(null)
  useEffect(() => {
    editingNow.current = editing
  })
  const [saving, setSaving] = useState(false)
  /** The changes of a comment by this window that run now: until one has settled the Edit, its comment missing in the draft is its doing. */
  const own = useRef(0)
  /** Grows when the last of them has ended. */
  const [ownEnded, setOwnEnded] = useState(0)
  const asOwn = async (change: () => Promise<void>): Promise<void> => {
    own.current += 1
    try {
      await change()
    } finally {
      own.current -= 1
      if (own.current === 0) setOwnEnded((count) => count + 1)
    }
  }
  /** Which opening of the popover this is: it stays drawn, with its caret, when a new comment becomes the Edit of a saved one. */
  const [opening, setOpening] = useState(0)
  /**
   * The box of the comment the popover edits, with the opening it is of. A Save with more typed since draws it anew (its
   * key is the comment's text): the popover moves to the new one, not left on an element no longer on the page.
   */
  const [box, setBox] = useState<{ of: number; element: Element } | null>(null)
  const boxDrawn = useCallback((element: Element | null) => {
    if (element !== null) setBox({ of: opening, element })
  }, [opening])

  /** Whether the popover open now holds text not saved: another one does not replace it then. */
  const keepsOpen = (): boolean => {
    if (!holdsText(popoverNow.current)) return false
    sayUnsaved()
    return true
  }

  /** The text of lines `from`…`to` of a side of a file, all of one hunk; null while the file is not read. */
  const codeOf = (key: string, side: LineSide, from: number, to: number): LinesOf | null => {
    const diff = read.current.of === readFor ? read.current.map.get(key) : undefined
    if (diff === undefined) return null
    if (diff.kind !== 'hunks') return { ok: false, why: 'This file has no lines to comment on in the diff of the PR' }
    const hunk = diff.hunks.find((each) => each.lines.some((line) => lineNumber(line, side) === to))
    if (hunk === undefined) return { ok: false, why: `Line ${to} is not in the diff of the PR` }
    // Within a hunk the numbers of a side follow each other: `from` in it means every line up to `to` is.
    const lines = sideLines([hunk], side)
    if (!lines.has(from)) return { ok: false, why: ACROSS_HUNKS }
    const code: string[] = []
    for (let at = from; at <= to; at += 1) code.push(lines.get(at) ?? '')
    return { ok: true, code: code.join('\n') }
  }
  /** codeOf, reading the file first when it is not read yet (Hide whitespace, a folded file, a Refresh). */
  const linesOf = async (key: string, side: LineSide, from: number, to: number): Promise<LinesOf> => {
    const now = codeOf(key, side, from, to)
    if (now !== null) return now
    const entry = entries.find((each) => each.key === key)
    if (entry !== undefined) await readFile(entry)
    return codeOf(key, side, from, to) ?? { ok: false, why: 'The lines of this file could not be read: press Refresh and try again' }
  }
  const refuse = (why: string) => showToast({ kind: 'info', key: 'pr-review-lines', text: why })

  /** Saves a comment on the lines of `head`, the commit its popover was opened on; the comments after it, null when it was not saved. */
  const save = async (open: ReviewPopover, input: { head: string; ref?: ReviewCommentRef; comment: ReviewComment; anchor: string }): Promise<readonly ReviewComment[] | null> => {
    if (saving) return null
    setSaving(true)
    try {
      const answer = await invoke('prReview.saveComment', { projectId, repo, number, ...input })
      if (!answer.ok) {
        const reason = failureReason('prReview.saveComment', answer.error)
        if (popoverNow.current === open) putPopover({ ...open, error: reason })
        else onNotice(reason)
        onRefused()
        return null
      }
      onAnswer(answer.value)
      draftChanged()
      return answer.value.draft?.payload.comments ?? []
    } finally {
      setSaving(false)
    }
  }

  /** Move to line: the comment waiting goes on lines `from`…`to`, its text as it is. */
  const moveTo = async (key: string, side: LineSide, from: number, to: number) => {
    const placed = moving
    const entry = entries.find((each) => each.key === key)
    if (placed === null || entry === undefined || draftCommit === null) return
    const lines = await linesOf(key, side, from, to)
    if (!lines.ok) {
      refuse(lines.why)
      return
    }
    const comment: ReviewComment = { path: entry.file.path, line: to, side: sideOf(side), ...(to > from ? { start_line: from, start_side: sideOf(side) } : {}), body: placed.comment.body }
    setMoving(null)
    setPicked(null)
    const on = { key, path: entry.file.path, side, startLine: from, endLine: to, code: lines.code, known: true }
    const left = await save({ id: null, ...on, text: '', images: [], reading: 0, error: null, was: { text: '', images: 0 } }, { head: draftCommit, ref: refOf(placed), comment, anchor: lines.code })
    // Its own Edit open meanwhile goes along: Save keeps the new lines. With one just like it left, the Edit is of that one.
    if (left === null || !sameComment(editingNow.current, placed) || commentPlace(left, refOf(placed)) !== -1) return
    setEditing({ ...placed, comment })
    putPopover((open) => open && { ...open, ...on })
  }

  /** Opens the popover of a new comment on lines `from`…`to` of a side of a file, or moves the comment waiting there. */
  const openNew = async (key: string, side: LineSide, from: number, to: number) => {
    if (moving !== null) {
      await asOwn(() => moveTo(key, side, from, to))
      return
    }
    if (keepsOpen()) return
    const entry = entries.find((each) => each.key === key)
    if (entry === undefined) return
    const lines = await linesOf(key, side, from, to)
    if (!lines.ok) {
      refuse(lines.why)
      return
    }
    // A popover opened while the file was read is not replaced.
    if (keepsOpen()) return
    setEditing(null)
    setOpenedOn(draftCommit)
    setOpening((count) => count + 1)
    putPopover({ id: null, key, path: entry.file.path, side, startLine: from, endLine: to, code: lines.code, known: true, text: '', images: [], reading: 0, error: null, was: { text: '', images: 0 } })
  }

  const pick = useLinePick({
    enabled: canAdd,
    view: options.diffView,
    commenting: popover !== null,
    open: (key, side, from, to) => void openNew(key, side, from, to),
    held: () => false,
    ownControls: OWN_CONTROLS,
    toastKey: 'pr-review-pick-hint',
    plusLabel: (at, path) => `${moving === null ? 'Comment on' : 'Move the comment to'} line ${at} of ${path}`,
  })
  const { setPicked } = pick

  /** The lines of a comment as it stands: from its file's diff, when that has them all in one hunk. */
  const codeOfComment = (comment: ReviewComment, key: string): string | null => {
    const lines = codeOf(key, lineSideOf(comment.side), comment.start_line ?? comment.line, comment.line)
    return lines?.ok === true ? lines.code : null
  }

  const openEdit = (placed: PlacedComment) => {
    if (!canChange || keepsOpen()) return
    const { comment } = placed
    setEditing(placed)
    setOpenedOn(draftCommit)
    setOpening((count) => count + 1)
    setMoving(null)
    const entry = entries.find((each) => each.file.path === comment.path)
    const key = entry?.key ?? ''
    // The text kept with the comment; an agent keeps none for the old side and for a file git did not give it, so the
    // diff's text stands in. It is taken now: the index of the comment shifts when another one is deleted meanwhile.
    const stored = draft?.anchors[placed.index]?.text ?? ''
    const code = stored !== '' ? stored : codeOfComment(comment, key)
    putPopover({
      id: boxKey(placed),
      key,
      path: comment.path,
      side: lineSideOf(comment.side),
      startLine: comment.start_line ?? comment.line,
      endLine: comment.line,
      code: code ?? '',
      known: code !== null,
      text: comment.body,
      images: [],
      reading: 0,
      error: null,
      was: { text: comment.body, images: 0 },
    })
  }

  /** `edited` — Delete of the popover itself: it closes also when the draft holds another comment just like this one. */
  const remove = (placed: PlacedComment, edited = false) => {
    if (!canChange) return
    void asOwn(async () => {
      const answer = await invoke('prReview.deleteComment', { projectId, repo, number, ref: refOf(placed) })
      if (!answer.ok) {
        onNotice(failureReason('prReview.deleteComment', answer.error))
        onRefused()
        return
      }
      // Only the Edit and the Move of the comment that is gone end; those of another one stay, wherever it is now.
      const left = answer.value.draft?.payload.comments ?? []
      const gone = (open: PlacedComment | null): boolean => sameComment(open, placed) && commentPlace(left, refOf(placed)) === -1
      if (gone(editingNow.current) || (edited && sameComment(editingNow.current, placed))) {
        setEditing(null)
        putPopover(null)
      }
      setMoving((was) => (gone(was) ? null : was))
      onAnswer(answer.value)
      draftChanged()
    })
  }

  /** Why the comment of the popover cannot be saved; null when it can. */
  const whyNot = (on: string | null): string | null => {
    if (draft === null || draftCommit === null || on === null) return 'The review draft is gone: discarded, or not read. Copy your text before you cancel'
    if (draft.state === 'submitted') return 'This review is submitted already. Copy your text before you cancel: Start a new review takes it'
    if (submitPending(draft)) return TEXTS_LOCKED
    if (!sameCommit(on, draftCommit)) return `The review is on ${short(draftCommit)} now, and your comment on the lines of ${short(on)}. Copy your text, cancel, and write it on the new lines`
    return canChange ? null : 'The pull request is being read: try again in a moment'
  }

  const saveOpen = async () => {
    const open = popoverNow.current
    if (open === null || open.text.trim() === '') return
    const why = whyNot(openedOn)
    if (why !== null || openedOn === null) {
      putPopover({ ...open, error: why })
      return
    }
    const text = open.text.trim()
    const edited = editing
    let input: { head: string; ref?: ReviewCommentRef; comment: ReviewComment; anchor: string }
    if (edited !== null) {
      // The lines captured at Edit; with none known (a comment off the diff, its file not read yet), empty lines as many
      // as it covers: main takes an anchor of exactly its lines.
      const size = edited.comment.line - (edited.comment.start_line ?? edited.comment.line) + 1
      const anchor = open.code !== '' ? open.code : '\n'.repeat(size - 1)
      input = { head: openedOn, ref: refOf(edited), comment: { ...edited.comment, body: text }, anchor }
    } else {
      const side = sideOf(open.side)
      input = { head: openedOn, comment: { path: open.path, line: open.endLine, side, ...(open.endLine > open.startLine ? { start_line: open.startLine, start_side: side } : {}), body: text }, anchor: open.code }
    }
    const left = await save(open, input)
    if (left === null) return
    const saved: PlacedComment = { index: commentPlace(left, commentRefOf(edited?.index ?? left.length, input.comment)), comment: input.comment, by: 'person' }
    // A Move waiting with this comment goes on with it as saved.
    if (edited !== null && commentPlace(left, refOf(edited)) === -1) setMoving((was) => (sameComment(was, edited) ? saved : was))
    const now = popoverNow.current
    if (now === null) return
    // `was` is made once for each opening: this popover, whatever was typed in it since Save.
    const same = now.was === open.was
    if (same && now.text.trim() === text) {
      setEditing(null)
      putPopover(null)
      setPicked(null)
      return
    }
    // More typed meanwhile, or this comment's Edit opened anew: it is on the comment as saved, and Save changes that one.
    // Any other popover is not this Save's, nor the Edit of a comment just like the one saved.
    if (!same && (edited === null || !sameComment(editingNow.current, edited) || commentPlace(left, refOf(edited)) !== -1)) return
    if (saved.index === -1) return
    setEditing(saved)
    putPopover({ ...now, id: boxKey(saved), text: same || holdsText(now) ? now.text : text, error: null, was: { ...now.was, text } })
  }

  /** Suggest change: a `suggestion` block replaces lines of the new side, so it is offered there only. */
  const suggest = () =>
    putPopover((open) => {
      if (open === null) return open
      const block = suggestionBlock(open.code)
      return { ...open, text: open.text.trim() === '' ? block : `${open.text.replace(/\s+$/u, '')}\n\n${block}` }
    })

  // ── the diff's parts ──
  /** Where a comment is in the draft now; -1 for none, and for one the draft does not have. */
  const placeNow = (placed: PlacedComment | null): number => (placed === null ? -1 : commentPlace(comments.map(({ comment }) => comment), refOf(placed)))
  /** Where the comment of the open Edit is now. */
  const editedAt = placeNow(editing)
  // Another window or an Agent review deleted or changed the comment of the open Edit: its Save and Delete would only be
  // refused. The popover closes, and the text typed is in the toast. On another commit, or in a draft that takes no
  // change, the Save says so itself and the popover keeps the text (whyNot).
  const lost = editing !== null && editedAt === -1 && canChange && openedOn !== null && draftCommit !== null && sameCommit(openedOn, draftCommit) ? editing : null
  useEffect(() => {
    const open = popoverNow.current
    if (lost === null || open === null || own.current > 0) return
    const text = lostText(lost)
    if (holdsText(open)) offerCopy({ key: `pr-review-comment-lost:${open.text}`, text: `${text} Your text was not saved.`, label: 'Copy your text' }, open.text)
    else showToast({ kind: 'info', key: 'pr-review-comment-lost', text })
    setEditing(null)
    putPopover(null)
    // `ownEnded`: what was left alone while a change of this window ran is looked at again.
  }, [lost, ownEnded, putPopover])
  // The same for the comment Move to line waits with: main would only refuse the line picked for it.
  const lostMove = moving !== null && placeNow(moving) === -1 && canChange ? moving : null
  /** The open Edit of the same comment has its own toast. */
  const alone = lostMove !== null && !sameComment(lost, lostMove)
  useEffect(() => {
    if (lostMove === null || own.current > 0) return
    if (alone) showToast({ kind: 'info', key: 'pr-review-comment-lost', text: lostText(lostMove) })
    setMoving(null)
  }, [lostMove, alone, ownEnded])
  const offSet = new Set(offLines.map(({ index }) => index))
  const listed = (placed: PlacedComment): ReactNode => (
    <DraftComment
      key={boxKey(placed)}
      placed={placed}
      repo={repo}
      where={whereOf(placed.comment)}
      onEdit={canChange ? () => openEdit(placed) : null}
      onDelete={canChange ? () => remove(placed) : null}
      onMove={canAdd && offSet.has(placed.index) ? () => setMoving(placed) : null}
      submitted={draft?.state === 'submitted'}
      boxRef={placed.index === editedAt ? boxDrawn : undefined}
    />
  )
  const renderGutter = pick.plus
  const renderBelow = (line: DiffLine, side: LineSide, entry: FileEntry): ReactNode => {
    if (!onLines) return null
    const hint = pick.hint(line, side, entry)
    const here = comments.filter(({ comment, index }) => !offSet.has(index) && comment.path === entry.file.path && commentOnLine(comment, line, side, layout))
    if (here.length === 0) return hint
    return (
      <>
        {hint}
        {here.map((placed) => (
          <DraftComment key={boxKey(placed)} placed={placed} repo={repo} onEdit={canChange ? () => openEdit(placed) : null} onDelete={canChange ? () => remove(placed) : null} submitted={draft?.state === 'submitted'} boxRef={placed.index === editedAt ? boxDrawn : undefined} />
        ))}
      </>
    )
  }
  const { isPicked, lineEvents } = pick

  // ── drawing ──
  const anchorOf = (open: LinePopover): Element | null => {
    if (open.id !== null) {
      return body.current?.querySelector(`[data-testid="pr-review-comment"][data-index="${editedAt}"]`) ?? null
    }
    const hunks = Array.from(body.current?.querySelectorAll<HTMLElement>('[data-testid="changes-hunk"]') ?? []).filter((each) => each.dataset.key === open.key)
    for (const hunk of hunks) {
      const cell = hunk.querySelector(`[data-side="${open.side}"][data-line="${open.endLine}"]`)
      if (cell !== null) return cell
    }
    return null
  }
  const overlay =
    popover !== null ? (
      <LineCommentPopover
        key={opening}
        popover={popover}
        saveKeys={saveKeys}
        anchor={box?.of === opening ? box.element : () => anchorOf(popover)}
        placeholder="Markdown. It goes into your review draft, not to GitHub."
        onText={(text) => putPopover((open) => open && { ...open, text })}
        onSave={() => void asOwn(saveOpen)}
        onCancel={() => {
          setEditing(null)
          putPopover(null)
        }}
        onDelete={popover.id === null || editing === null || !canChange ? null : () => remove(editing, true)}
        onSuggest={popover.known && popover.side === 'new' ? suggest : undefined}
      />
    ) : null

  const offList =
    offLines.length === 0 && moving === null ? null : (
      <section className="w-pr-review-off w-pr-review-off--lines" data-testid="pr-review-not-on-line" aria-label="Not on a changed line">
        {offLines.length > 0 ? (
          <p>
            <b>Not on a changed line</b> <span className="w-mono w-changes__muted">{offLines.length}</span>
            <span className="w-changes__muted"> · GitHub refuses these, or would put them under another line; move one to a changed line or delete it. It is not posted until then.</span>
          </p>
        ) : null}
        {moving !== null ? (
          <p className="w-pr-review-moving" role="status" data-testid="pr-review-moving">
            Click a changed line&apos;s «+», or pick lines and press c: the comment <span className="w-mono">{whereOf(moving.comment)}</span> moves there.{' '}
            <button type="button" className="w-link w-changes__link" data-testid="pr-review-moving-cancel" onClick={() => setMoving(null)}>
              Cancel
            </button>
          </p>
        ) : null}
        {offLines.map(listed)}
      </section>
    )

  return { diff: { renderGutter, renderBelow, isPicked, lineEvents, onFileRead }, commentKey: pick.commentKey, clearPick: pick.clear, comments, offLines, offList, listed, overlay, open: popover !== null, unsaved: holdsText(popover) }
}
