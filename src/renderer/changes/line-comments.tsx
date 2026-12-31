import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react'
import type { z } from 'zod'
import type { Attachment } from '../../shared/agent/attachments'
import type { ChangedFile, ChangesScope, ChangesTicketRef, DiffHunk, DiffLine, FileDiff } from '../../shared/changes/types'
import { anchorLines, composeRound, imageRefusal, inTextOrder, LINE_CHANGED, NOT_WAITING, type CodeComment, type CommentImage } from '../../shared/chat/quote-comments'
import type { changesTargetSchema } from '../../shared/ipc/changes'
import { sendProblem } from '../../shared/ipc/linked'
// The channels Send starts a Session with must be declared in this window too (ipc.ts).
import '../../shared/ipc/orchestrator'
import '../../shared/ipc/sessions'
import { SHORTCUTS } from '../../shared/shortcuts'
import { invoke } from '../ipc'
import { readCommentImage } from '../session/comment-image'
import { addDraft, bringCode, codeElsewhere, editDraft, followQuotes, imageDataOf, isTemporaryId, keepImageData, markPending, quoteKey, readQuotes, removeDrafts, useCodeMoves, useQuotes } from '../session/quote-store'
import { label as shortcutLabel } from '../shortcuts/match'
import { ContextMenu } from '../theme/kit/ContextMenu'
import { MenuItem } from '../theme/kit/Menu'
import type { AnchorBox } from '../theme/kit/Popover'
import { dismissToast, showToast } from '../toast/toasts'
import type { DiffPaneHandle, DiffPaneProps, FileReadOf, LineSide } from './DiffPane'
import { lineNumber, type FileEntry } from './diff-window'
import { LineCommentBox, LineCommentPopover, SentLineBox } from './LineComment'
import { lineAt, pickRange, useLinePick } from './line-pick'
import { addSeenHeads, seenHead, seenHeadsKey } from './seen-heads'
import { changesWritingFor, changeWriting, isSendingTo, lineRequestFor, sendKeyOf, useChangesView, useLineRequests, type ChangesSubject, type ChangesWriting, type OpenComment } from './open'
import type { RepoList, RepoScopes } from './ScopeBar'
import { addSentLines, changeSentLines, SENT_LINE_CHARS, sentCode, sentCodeLine, sentLinesKey, useSentLines, type SentLine } from './sent-lines'
import { Tray } from './Tray'

// The comments on lines of the Changes view (worfy-changes-view tickets 05 and 08; the spec's part on comments on lines): what
// the diff, the popover, the tray and the list «To» do together.
//
// - A comment is made on a line or a range of one file and one side (line-pick.tsx, ticket 09): «+» in the gutter of a
//   line under the pointer, dragged over lines for a range; the key `c` or the hint under the lines picked (a click picks
//   a line, a click with Shift, Shift with «+» or a selection across lines picks a range); or Comment in the right
//   click's menu. The popover takes its text and images; it goes into the store of the Session
//   in «To» (session/quote-store.ts, quoteKey), the store that Session's input field lists too.
// - «To» is main's list (`changes.targets`, src/main/changes/targets.ts): the Sessions bound to the Ticket and the
//   Orchestrator; its default is main's (Q2) until the Session shown holds comments or takes a Send: «To» keeps it
//   then. A Session that never reported its id keeps its comments under NOT_STARTED until it does; they move to its id
//   then. So do they when another Session took its place on the Node («New Orchestrator Session»; worfy-polish ticket 359),
//   in this view or in the Session view, whichever saw it first. Another Session picked takes the comments on code of this Ticket with it; the comments on its messages stay
//   with each Session.
// - Send does what that Session's Send does (SessionView.tsx): starts it when it runs no more, composes the round
//   (composeRound) and sends it with `agent.send`, where a busy agent's queue keeps it; the round waits for its prompt
//   (markPending). The comments on lines that went stay dim on their lines (sent-lines.ts). While it runs, «To», the
//   tray's field, Edit and removing a comment are locked.
// - After a Refresh each comment not sent yet is looked for again in its file's lines (anchorLines), in the reads of
//   the scope and Hide whitespace the Refresh was pressed in, and only a comment on the commit that read shows on its
//   side (the work tree for null); one whose lines are gone is marked «Line changed» and stays in the tray. On the new
//   side of All changes and Compare against a comment on no commit or on a head of the Ticket this view has read is
//   looked for too, and takes the commit of the new read: the agent committed its file, or edited it again (ticket 09).
//   The comments that went move by the same rules; one whose lines are gone is not drawn (worfy-polish ticket 384).
// - A comment, sent or not, is drawn under its line only where the view shows its commit on that side, or where it
//   follows the file as above: in another scope the same number is another line (commitShown, one rule for both). On the
//   old side its text decides too (isShownAt).
// - A popover with text or images not saved yet stays open: «+», `c`, Comment and Edit do not replace it. It and the
//   tray's text are kept per Ticket in the window's store (open.ts, ChangesWriting), so another Ticket shown loses
//   neither (worfy-polish ticket 340).
// - A popover is of the repository, the commit and the lines it was opened on, and Save keeps the comment there, whatever
//   scope was picked since. A Refresh moves it as it moves the comments not sent yet. An edit of a comment that was sent
//   or deleted meanwhile stays open and says so; the next Save adds its text as a new comment.
// - A read-only screen (a Linked machine with Read only, ADR-0066) shows no «+», no `c`, no Comment and no tray: the diff
//   reads as it is.

export type ChangesTarget = z.infer<typeof changesTargetSchema>

/** The Session id the comments of a Session that has not reported its own yet are kept under. */
export const NOT_STARTED = 'not-started'

/** The popover whose lines a Refresh read and did not find. */
const LINES_GONE = `${LINE_CHANGED}: the file no longer has these lines as the comment quotes them. Save keeps the comment as it is quoted.`

/** The popover's place from the corner of the view while its lines are not drawn, in px. */
const TOP_GAP = 16

/** How long Undo of a deletion is offered, in ms. */
const UNDO_MS = 6000

const nn = (num: number): string => String(num).padStart(2, '0')
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

let made = 0
/** A new comment's id: unique in this window, and across restarts by the time. */
const newId = (): string => `c${Date.now().toString(36)}${(made += 1).toString(36)}`

/** The sha256 of base64 bytes in hex: the ref main names its copy of an image by (agent/attachments.ts, imageRef). */
async function refOf(data: string): Promise<string> {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Copies text, quietly: a refused clipboard only goes to the console. */
function copy(text: string): void {
  void globalThis.navigator?.clipboard?.writeText(text).catch((error: unknown) => console.error('[changes] copy failed', error))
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

/** A side of a file as anchorLines reads it: the lines the diff shows at their numbers, a line that matches none between them. */
function sideText(lines: ReadonlyMap<number, string>, asKept: (line: string) => string): string {
  const last = Math.max(0, ...lines.keys())
  return Array.from({ length: last }, (_, index) => asKept(lines.get(index + 1) ?? '\u0000')).join('\n')
}

/** A view of the diff, as the reads of one compare: the scope and Hide whitespace. */
const viewOf = (scope: ChangesScope, hideWhitespace: boolean): string => JSON.stringify([scope, hideWhitespace])

/** What a file's lines were read for: the view, and the Refresh pressed before. */
const readForOf = (scope: ChangesScope, hideWhitespace: boolean, generation: number): string => `${viewOf(scope, hideWhitespace)} ${String(generation)}`

/** What a comment of a repository names: its checkout and worktree, its branch, and the commit each side was read at. */
interface RepoFacts {
  repository: string
  worktree: string
  branch: string
  commit: (side: LineSide, file: Pick<ChangedFile, 'uncommitted'>) => string | null
}

const hex = (sha: string | null | undefined): string | null => (typeof sha === 'string' && /^[0-9a-f]{4,64}$/u.test(sha) ? sha : null)

/**
 * The commit the lines of a side of a file were read at, for the scope: null for the work tree, not committed yet.
 * All changes and Compare against: the new side of a file with uncommitted edits in a worktree is the work tree, of
 * any other file the head (`headSha`; worfy-changes-view ticket 09, D3: in a clean worktree every line is in HEAD);
 * the old side is the base. Uncommitted: the work tree against HEAD. Commit: that commit, on both sides. A file of an
 * answer that does not say (a build before ticket 09) is taken as uncommitted in a worktree, as before.
 */
function commitOf(scope: ChangesScope, side: LineSide, file: Pick<ChangedFile, 'uncommitted'>, scopes: RepoScopes | undefined, list: RepoList | undefined): string | null {
  const head = list?.headSha ?? scopes?.headSha ?? null
  if (scope.kind === 'commit') return hex(scope.sha)
  if (scope.kind === 'uncommitted') return side === 'new' ? null : hex(head)
  if (side === 'new') return list?.workTree === true && file.uncommitted !== false ? null : hex(head)
  return hex(list?.base?.mergeBase ?? scopes?.base?.mergeBase) ?? hex(head)
}

/** What a comment on lines is placed by, sent or not. */
type Placed = Pick<CodeComment, 'repository' | 'path' | 'side' | 'startLine' | 'endLine' | 'code' | 'commit'>

/** Whether a sent comment keeps what it is placed by; one of a build before ticket 384 does not. */
const isPlaced = (sent: SentLine): sent is SentLine & Placed => sent.commit !== undefined && sent.code !== undefined

/** What the view shows: its scope, the answers it was read by, and the key of the heads read before. */
interface Shown {
  scope: ChangesScope
  scopes: readonly RepoScopes[]
  lists: readonly RepoList[] | undefined
  headsKey: string
}

/**
 * The commit at which the view shows the lines of a comment on a file, as `commit`; null when its side there is of
 * another commit: the comment belongs to another scope then, its lines are true at its commit, and it is neither drawn
 * nor looked for. On the new side of All changes and Compare against a comment on the work tree or on a head of this
 * Ticket read before follows the file: the agent committed it, or edited it again, after the comment was made.
 */
function commitShown(comment: Pick<Placed, 'side' | 'commit'>, entry: FileEntry, { scope, scopes, lists, headsKey }: Shown): { commit: string | null } | null {
  const scoped = scopes.find((each) => each.repo === entry.repo)
  const list = lists?.find((each) => each.repo === entry.repo)
  const commit = commitOf(scope, comment.side, entry.file, scoped, list)
  const follows = comment.side === 'new' && (scope.kind === 'all' || scope.kind === 'compare') && (comment.commit === null || seenHead(headsKey, entry.repo, comment.commit))
  return comment.commit === commit || follows ? { commit } : null
}

/** Whether the lines of a comment are shown at the very commit it was made on. */
const isAtItsCommit = (comment: Pick<Placed, 'commit'>, shown: { commit: string | null }): boolean => comment.commit !== null && comment.commit === shown.commit

/**
 * Whether `text` is the last line of a comment's code. Spaces do not count: with Hide whitespace the old side shows the
 * spaces of the new one. A sent comment keeps a long line cut.
 */
function isLastLine(code: string, text: string): boolean {
  const bare = (line: string) => line.replace(/\s+/gu, '')
  const last = code.split(/\r?\n/u).at(-1) ?? ''
  return bare(text) === bare(last) || (last.length >= SENT_LINE_CHARS && bare(text).startsWith(bare(last)))
}

/**
 * Whether the view shows the line of a comment at its number, where `text` stands: what is drawn under it, and where a
 * click in the tray goes. `text` undefined — the file is not read yet, and the commit alone decides.
 * - On the old side the text decides too. A comment on the old side of Commit names that commit, though its lines are of
 *   the parent, and Uncommitted with that commit as HEAD has the same name for other lines. In All changes and Compare
 *   against the merge-base is another one after a rebase or a merge, and the line may stand where it was.
 * - One that went and whose lines a Refresh did not find is shown at its commit alone, and only on its text: a file listed
 *   as clean may be read after the agent edited it.
 */
function isShownAt(comment: Placed & Pick<SentLine, 'lost'>, entry: FileEntry, view: Shown, text: string | undefined): boolean {
  const shown = commitShown(comment, entry, view)
  const isItsText = text !== undefined && isLastLine(comment.code, text)
  if (comment.lost === true) return shown !== null && isAtItsCommit(comment, shown) && isItsText
  if (comment.side === 'new' || text === undefined) return shown !== null
  return isItsText && (shown !== null || view.scope.kind === 'all' || view.scope.kind === 'compare')
}

/** Whether the popover holds what Save has not kept: text or images other than the comment had, or an image being read. */
const isUnsaved = (open: OpenComment): boolean => open.text.trim() !== open.was.text.trim() || open.images.length !== open.was.images || open.reading > 0

export interface LineCommentsOptions {
  projectId: string
  subject: ChangesSubject
  /** What the diff is read by: the Ticket with its `Branch:` and `Repo:` lines, so an edit of them is another view. */
  ticket: ChangesTicketRef
  scope: ChangesScope
  /** The answer of `changes.scopes` and of `changes.list`, per repository. */
  scopes: readonly RepoScopes[]
  lists: readonly RepoList[] | undefined
  /** The files, in the order of the tree. */
  entries: readonly FileEntry[]
  /** Why nothing can be commented on (a read-only screen); null when it can. */
  readOnly: string | null
  pane: RefObject<DiffPaneHandle | null>
  /** The view's body: where the rows of the diff are looked for. */
  body: RefObject<HTMLElement | null>
  /** The view's Hide whitespace: with the scope, the view a Refresh is pressed in. */
  hideWhitespace: boolean
  /** Grows with every Refresh: the comments are looked for again in the lines read after it. */
  generation: number
}

export interface LineCommentsLayer {
  /** What the diff draws and hears (DiffPane.tsx). */
  diff: Pick<DiffPaneProps, 'renderGutter' | 'renderBelow' | 'isPicked' | 'lineEvents' | 'onFileRead'>
  /** The key `c`: the comment of the lines picked; false when it is not the view's to take. */
  commentKey: () => boolean
  /** Escape: true when it took the lines picked away (the view stays then). */
  clearPick: () => boolean
  /** The tray at the bottom of the view; null on a read-only screen and without a Session to send to. */
  tray: ReactNode
  /** The popover and the menu of a line. */
  overlay: ReactNode
}

/** A click on these is theirs, not a pick of the line. */
const OWN_CONTROLS = 'button, a, input, textarea, .w-cl'

export function useLineComments({ projectId, subject, ticket, scope, scopes, lists, entries, readOnly, pane, body, hideWhitespace, generation }: LineCommentsOptions): LineCommentsLayer {
  const saveKeys = shortcutLabel(SHORTCUTS.quoteSave)

  // ── what is written and not saved or sent: kept per Ticket past this view (open.ts) ───────
  const { epic, num } = subject
  const { popover, general, to: chosen, sending: sendingTo, sendError } = useChangesView((state) => changesWritingFor(state.writing, projectId, subject))
  /** As it is now, ahead of the next render: reading images and Send are async. */
  const writingNow = useCallback((): ChangesWriting => changesWritingFor(useChangesView.getState().writing, projectId, { epic, num }), [projectId, epic, num])
  const write = useCallback((change: Partial<ChangesWriting>) => changeWriting(projectId, { epic, num }, () => change), [projectId, epic, num])
  const putPopover = useCallback(
    (next: OpenComment | null | ((open: OpenComment | null) => OpenComment | null)) => changeWriting(projectId, { epic, num }, (now) => ({ popover: typeof next === 'function' ? next(now.popover) : next })),
    [projectId, epic, num],
  )
  // An untouched popover does not come back with the Ticket.
  useEffect(() => () => putPopover((open) => (open !== null && isUnsaved(open) ? open : null)), [putPopover])

  // ── «To» ──────────────────────────────────────────────────────────────────────────────────
  const [answer, setAnswer] = useState<{ targets: ChangesTarget[]; defaultNodeId: string | null; autopilot: boolean } | null>(null)
  const [asked, setAsked] = useState(0)
  /** The comments went to another Session of their Node, as the Session view saw it: the list here names the one before it. */
  const moves = useCodeMoves()
  /** «To» was looked at once in this visit to the Ticket. */
  const visited = useRef(false)
  useEffect(() => {
    if (readOnly !== null) return
    let current = true
    void invoke('changes.targets', { projectId, ticket: { epic: subject.epic, num: subject.num } }).then((result) => {
      if (!current) return
      if (!result.ok) {
        console.error('[changes] changes.targets failed:', result.error)
        return
      }
      const value = result.value as Partial<typeof result.value> | undefined
      const listed = Array.isArray(value?.targets) ? value.targets : []
      if (!visited.current) {
        visited.current = true
        // The Ticket is opened (again): «To» stays where it was only for what waits there — a text, a comment, a Send.
        const { general: text, popover: open, sending: busy, to } = writingNow()
        const kept = listed.find((each) => each.nodeId === to)
        const keptKey = kept === undefined ? null : quoteKey(projectId, kept.nodeId, kept.sessionId ?? NOT_STARTED)
        const waits = keptKey !== null && (readQuotes(keptKey).drafts.length > 0 || codeElsewhere(keptKey).length > 0)
        if (to !== null && !waits && busy === null && text.trim() === '' && open === null) write({ to: null, sendError: null })
      }
      setAnswer({ targets: listed, defaultNodeId: value?.defaultNodeId ?? null, autopilot: value?.autopilot === true })
    })
    return () => {
      current = false
    }
  }, [projectId, subject.epic, subject.num, readOnly, generation, asked, moves, write, writingNow])
  const targets = useMemo(() => answer?.targets ?? [], [answer])
  // The Session «To» keeps: the one the user picked, or the one shown once it held comments, was written to or took a
  // Send. Main's default may name another Session on the next read of the list (a Refresh, after a Send, the Ticket
  // opened again); «To» does not follow it then, or the comments would stay in the store of a Session the tray no longer
  // shows, and the text would go to another agent. A Session gone from the list gives its place to the one shown.
  const target = targets.find((each) => each.nodeId === chosen) ?? targets.find((each) => each.nodeId === answer?.defaultNodeId) ?? targets[0] ?? null
  const storeKey = target === null ? null : quoteKey(projectId, target.nodeId, target.sessionId ?? NOT_STARTED)
  const quotes = useQuotes(storeKey)
  const all = quotes.drafts
  const isWritten = all.length > 0 || general.trim() !== '' || (popover !== null && isUnsaved(popover))
  const holds = target !== null && target.nodeId !== chosen && isWritten ? target.nodeId : null
  useEffect(() => {
    if (holds !== null) write({ to: holds })
  }, [holds, write])
  const ordered = useMemo(() => inTextOrder(all), [all])
  const isMine = useCallback((comment: { kind?: string; subject?: CodeComment['subject'] }): comment is CodeComment => comment.kind === 'code' && comment.subject?.epic === subject.epic && Number(comment.subject.number) === subject.num, [subject.epic, subject.num])
  const mine = useMemo(() => all.filter(isMine), [all, isMine])
  const sentKey = sentLinesKey(projectId, subject.epic, subject.num)
  const sent = useSentLines(sentKey)
  const canComment = readOnly === null && target !== null
  // While a Send is on its way — of this Ticket, or of another one to the same Session — «To», Edit and removing a comment wait for it.
  const targetKey = target === null ? null : sendKeyOf(projectId, target.nodeId)
  const locked = useChangesView((state) => sendingTo !== null || (targetKey !== null && isSendingTo(state.writing, targetKey)))

  // The comments on code kept before the Session reported its id, or for the Session its Node ran before, go to it.
  useEffect(() => {
    // Not while a Send takes them from where they are, nor to an id a starting process has for a moment.
    if (target === null || storeKey === null || locked || isTemporaryId(target.sessionId ?? '')) return
    bringCode(storeKey)
  }, [target, storeKey, locked])

  /** Another Session in «To»: the comments on code of this Ticket go with the choice. */
  const pickTarget = (nodeId: string) => {
    const next = targets.find((each) => each.nodeId === nodeId)
    if (next === undefined || next.nodeId === target?.nodeId) return
    const nextKey = quoteKey(projectId, next.nodeId, next.sessionId ?? NOT_STARTED)
    if (storeKey !== null && mine.length > 0) {
      removeDrafts(storeKey, mine.map((each) => each.id))
      for (const each of mine) addDraft(nextKey, each)
    }
    write({ to: nodeId })
  }

  // ── the files' lines ──────────────────────────────────────────────────────────────────────
  /** What was read of each file last, and what for: the view and the Refresh of the read. */
  const read = useRef(new Map<string, { diff: FileDiff; readFor: string }>())
  const facts = useCallback(
    (repo: string): RepoFacts => {
      const scoped = scopes.find((each) => each.repo === repo)
      const list = lists?.find((each) => each.repo === repo)
      return {
        repository: scoped?.checkout ?? repo,
        worktree: scoped?.worktree ?? '',
        branch: list?.branch ?? scoped?.branch ?? '',
        commit: (side, file) => commitOf(scope, side, file, scoped, list),
      }
    },
    [scopes, lists, scope],
  )
  const entryOf = useCallback((key: string) => entries.find((each) => each.key === key), [entries])
  /** Whether a comment is on a file of this entry: its repository (or the repository's name) and its path. */
  const onEntry = useCallback((comment: Pick<CodeComment, 'repository' | 'path'>, entry: FileEntry) => comment.path === entry.file.path && (comment.repository === entry.repo || comment.repository === facts(entry.repo).repository), [facts])

  // The heads of the repositories this view has read, kept per Ticket across a restart (seen-heads.ts): a comment on one
  // of them is on lines of this Ticket's work tree, and after the agent commits again it is looked for in the new read
  // (onFileRead).
  const headsKey = seenHeadsKey(projectId, subject.epic, subject.num)
  useEffect(() => {
    addSeenHeads(
      headsKey,
      (lists ?? []).flatMap((each) => (hex(each.headSha) === null ? [] : [{ repo: each.repo, sha: each.headSha }])),
    )
  }, [lists, headsKey])

  // ── the lines picked ──────────────────────────────────────────────────────────────────────
  const [menu, setMenu] = useState<{ x: number; y: number; key: string; side: LineSide; block: string | null; line: number; text: string | null } | null>(null)
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set())

  /** Whether the popover open now holds what Save has not kept. Another popover does not replace it then; the user saves or cancels it first. */
  const keepsOpen = (): boolean => {
    const open = writingNow().popover
    if (open === null || !isUnsaved(open)) return false
    showToast({ kind: 'info', key: 'changes-comment-open', text: 'Save or cancel the comment you are writing first' })
    return true
  }

  /** Opens the popover of a new comment on lines `from`…`to` of a side of a file; they have to be read and next to each other. */
  const openNew = (key: string, side: LineSide, from: number, to: number) => {
    if (keepsOpen()) return
    const entry = entryOf(key)
    const diff = read.current.get(key)?.diff
    if (entry === undefined || diff?.kind !== 'hunks') return
    const lines = sideLines(diff.hunks, side)
    const code: string[] = []
    let end = from
    for (let at = from; at <= to && lines.has(at); at += 1) {
      code.push(lines.get(at)!)
      end = at
    }
    if (code.length === 0) return
    setMenu(null)
    const repo = facts(entry.repo)
    const comment: CodeComment = {
      kind: 'code',
      id: newId(),
      path: entry.file.path,
      repository: repo.repository,
      side,
      startLine: from,
      endLine: end,
      code: code.join('\n'),
      commit: repo.commit(side, entry.file),
      subject: { kind: 'ticket', epic: subject.epic, number: nn(subject.num) },
      worktree: repo.worktree,
      branch: repo.branch,
      text: '',
      images: [],
      at: Date.now(),
    }
    putPopover({ comment, kind: 'new', key, text: '', images: [], reading: 0, error: null, was: { text: '', images: 0 }, lineChanged: false })
  }

  const pick = useLinePick({
    enabled: canComment,
    // A click picks a line on any view that is not read only, as before the hook; «+», the hint and `c` need a Session.
    pickable: readOnly === null,
    // Keyed by what the diff is read by: a `Branch:` or `Repo:` line edited while the view is open reads another diff.
    view: JSON.stringify([ticket, viewOf(scope, hideWhitespace), generation]),
    commenting: popover !== null,
    open: openNew,
    held: keepsOpen,
    ownControls: OWN_CONTROLS,
    toastKey: 'changes-pick-hint',
    plusLabel: (line, path) => `Comment on line ${line} of ${path}`,
  })
  const { picked, setPicked, openOn } = pick

  const openEdit = (comment: CodeComment) => {
    // A comment is not edited while Send takes it: the message would go with the text it had.
    if (locked || keepsOpen()) return
    const entry = entries.find((each) => onEntry(comment, each))
    putPopover({ comment, kind: 'edit', key: entry?.key ?? '', text: comment.text, images: comment.images, reading: 0, error: null, was: { text: comment.text, images: comment.images.length }, lineChanged: changed.has(comment.id) })
  }

  /** Deletes comments. `withText` — with what is typed in the Edit of one of them: Delete of that popover itself. */
  const remove = (ids: readonly string[], withText = false) => {
    // While Send runs the round is taken: a comment removed and then put back by Undo would wait twice.
    if (storeKey === null || locked) return
    const gone = removeDrafts(storeKey, ids)
    if (gone.length === 0) return
    // The Edit of a comment removed: what was typed there stays, as for a comment that was sent. An untouched one closed with the press.
    putPopover((open) => {
      if (open === null || open.kind !== 'edit' || !ids.includes(open.comment.id)) return open
      return !withText ? { ...open, kind: 'gone', error: NOT_WAITING } : null
    })
    const key = storeKey
    const toast = showToast({
      kind: 'action',
      key: `changes-undo:${key}`,
      text: gone.length === 1 ? 'Comment deleted' : `${plural(gone.length, 'comment')} cleared`,
      testId: 'changes-undo-toast',
      actions: [{ label: 'Undo', run: () => gone.forEach((each) => addDraft(key, each)) }],
    })
    setTimeout(() => dismissToast(toast), UNDO_MS)
  }

  /** Whether the comment the popover edits is still among the ones to send; a Send or the Session's own field may have taken it. */
  const stillWaits = (open: OpenComment): boolean => open.kind !== 'new' && storeKey !== null && readQuotes(storeKey).drafts.some((each) => each.id === open.comment.id)

  const save = () => {
    const open = writingNow().popover
    if (open === null || storeKey === null) return
    const written = { text: open.text.trim(), images: open.images }
    // An image still being read would be lost: the button is locked then, and its keys are too.
    if ((written.text === '' && written.images.length === 0) || open.reading > 0) return
    if (stillWaits(open)) {
      if (locked) {
        putPopover({ ...open, error: 'Send is taking this comment with the text it had; it cannot change now.' })
        return
      }
      editDraft(storeKey, open.comment.id, written)
      putPopover(null)
      return
    }
    if (open.kind === 'edit') {
      putPopover({ ...open, kind: 'gone', error: NOT_WAITING })
      return
    }
    const comment: CodeComment = { ...open.comment, ...written, id: open.kind === 'gone' ? newId() : open.comment.id, at: Date.now() }
    if (!addDraft(storeKey, comment)) {
      putPopover({ ...open, error: 'This comment could not be kept: its file or commit does not read.' })
      return
    }
    if (open.lineChanged) setChanged((was) => new Set([...was, comment.id]))
    putPopover(null)
    setPicked(null)
  }

  /** Delete in the popover of an edit: a comment that no longer waits cannot be taken back, and the popover says so. */
  const removeOpen = (open: OpenComment) => {
    if (stillWaits(open)) remove([open.comment.id], true)
    else putPopover({ ...open, kind: 'gone', error: NOT_WAITING })
  }

  /** The live Session of the target: started when it runs no more, as its Node's Start does; its id for `agent.*`. */
  const liveSession = async (to: ChangesTarget): Promise<{ id: string } | { error: string }> => {
    const result = to.kind === 'orchestrator' ? await invoke('orchestrator.open', { projectId }) : await invoke('sessions.start', { projectId, nodeId: to.nodeId })
    if (!result.ok) return { error: result.error }
    const id = result.value.sessionId
    return id === null ? { error: `${to.title} did not start` } : { id }
  }

  /** Images from a file, a paste or a drop, scaled and checked by main within the limits, as a comment on a quote takes them. */
  const addImages = async (files: readonly File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'))
    const id = writingNow().popover?.comment.id
    if (id === undefined || target === null) return
    /** Changes the popover the images were given to, while it is open. */
    const putInto = (change: (open: OpenComment) => Partial<OpenComment>) => putPopover((open) => (open !== null && open.comment.id === id ? { ...open, ...change(open) } : open))
    if (files.length > 0 && images.length === 0) {
      putInto(() => ({ error: 'Only images can be attached here.' }))
      return
    }
    if (images.length === 0) return
    // Being read from now on: a Session may take a while to start, and Save or another Ticket shown must not drop the image.
    putInto((open) => ({ reading: open.reading + 1 }))
    const live = await liveSession(target)
    putInto((open) => ({ reading: open.reading - 1 }))
    if ('error' in live) {
      putInto(() => ({ error: `Images cannot be attached: ${live.error}` }))
      return
    }
    for (const file of images) {
      const open = writingNow().popover
      if (open === null || open.comment.id !== id) return
      const others = all.filter((each) => each.id !== id).reduce((sum, each) => sum + each.images.length, 0)
      const refused = imageRefusal(open.images.length + open.reading, others)
      if (refused !== null) {
        putInto(() => ({ error: refused }))
        return
      }
      putInto(() => ({ reading: open.reading + 1, error: null }))
      let image: CommentImage | null = null
      let error: string | null = null
      try {
        // main keeps a copy of the image: the comment names it by its ref, and no bytes go into the window's storage.
        const result = await invoke('agent.attach', { sessionId: live.id, sources: [await readCommentImage(file)], keep: true })
        const first = result.ok ? result.value.results[0] : undefined
        if (!result.ok) error = result.error
        else if (first === undefined) error = `${file.name || 'The image'} could not be attached.`
        else if (!first.ok) error = first.error
        else if (first.attachment.kind !== 'image') error = `${first.attachment.name} is not an image.`
        else {
          const { name, mediaType, size, data } = first.attachment
          const ref = await refOf(data)
          keepImageData(ref, data)
          image = { kind: 'image', name, mediaType, size, ref }
        }
      } catch (reason) {
        error = `${file.name || 'The image'} could not be read.`
        console.error('[changes] an image could not be read', reason)
      }
      putInto((now) => ({ reading: now.reading - 1, images: image === null ? now.images : [...now.images, image], error: error ?? now.error }))
    }
  }

  // ── Send ──────────────────────────────────────────────────────────────────────────────────
  const setError = (reason: string) => write({ sendError: reason })
  const send = async () => {
    if (target === null || targetKey === null || storeKey === null || writingNow().sending !== null || isSendingTo(useChangesView.getState().writing, targetKey)) return
    // «To» is locked while Send runs (Tray.tsx): the round goes to this Session and waits in its store.
    const to = target
    write({ sending: targetKey, sendError: null })
    try {
      const live = await liveSession(to)
      if ('error' in live) {
        setError(live.error)
        return
      }
      // The Session that runs may be another one than «To» was read with («New Orchestrator Session»): the comments on code
      // go to it and wait in its store; the ones on messages of the other Session stay there.
      const key = isTemporaryId(live.id) ? storeKey : quoteKey(projectId, to.nodeId, live.id)
      bringCode(key)
      // The comments as the store holds them now: one removed while the Session started does not go.
      const drafts = readQuotes(key).drafts
      // The bytes of images this window did not read (before a restart) come back from main's copies.
      const missing = drafts.flatMap((each) => each.images).filter((image) => imageDataOf(image.ref) === undefined)
      if (missing.length > 0) {
        const result = await invoke('agent.attach', { sessionId: live.id, sources: missing.map((image) => ({ kind: 'kept' as const, name: image.name, ref: image.ref, mediaType: image.mediaType })) })
        if (!result.ok) {
          setError(result.error)
          return
        }
        for (const [index, back] of result.value.results.entries()) {
          const image = missing[index]
          if (image === undefined) continue
          if (!back.ok) {
            setError(back.error)
            return
          }
          if (back.attachment.kind === 'image') keepImageData(image.ref, back.attachment.data)
        }
      }
      const imageOf = (image: CommentImage): Attachment | undefined => {
        const data = imageDataOf(image.ref)
        return data === undefined ? undefined : { kind: 'image', name: image.name, mediaType: image.mediaType, size: image.size, data }
      }
      const composed = composeRound(drafts, { text: general, attachments: [] }, imageOf)
      if ('error' in composed) {
        setError(composed.error)
        return
      }
      const { text, attachments } = composed.message
      if (text.trim() === '' && attachments.length === 0) return
      const follow = followQuotes(live.id, key)
      const result = await invoke('agent.send', { sessionId: live.id, text, ...(attachments.length > 0 ? { attachments } : {}), ...(composed.round.length > 0 ? { answerText: true } : {}) }).finally(follow.stop)
      if (!result.ok) {
        // The comments and the text stay, also when the link lost the answer and the message may have been sent.
        setError(sendProblem(result.error))
        return
      }
      const round = composed.round
      // As the store holds them now: a Refresh while Send ran moved them with their lines.
      const placed = new Map(readQuotes(follow.key()).drafts.filter(isMine).map((each) => [each.id, each]))
      if (round.length > 0) markPending(follow.key(), { id: newId(), message: result.value?.text ?? text, at: Date.now(), comments: [...round] })
      addSentLines(
        sentKey,
        round.filter(isMine).map((each): SentLine => {
          const { startLine, endLine, commit } = placed.get(each.id) ?? each
          return { id: each.id, repository: each.repository, path: each.path, side: each.side, startLine, endLine, code: sentCode(each.code), commit, lost: latest.current.changed.has(each.id), text: each.text, images: each.images.length, to: to.title, at: Date.now() }
        }),
      )
      // The field was locked while Send ran (Tray.tsx): what it held is what went. «To» kept the Session since it was written to.
      write({ general: '' })
      showToast({ kind: 'success', key: `changes-sent:${sentKey}`, text: round.length === 0 ? `Sent to ${to.title}` : `Sent ${plural(round.length, 'comment')} to ${to.title}`, testId: 'changes-sent-toast' })
      // The Session may report its id now: the list is read again.
      setAsked((value) => value + 1)
    } finally {
      write({ sending: null })
    }
  }

  // ── after a Refresh, the lines again ──────────────────────────────────────────────────────
  // The view a Refresh was pressed in: the scope and Hide whitespace the view showed when the count grew. Only the reads
  // of that view and that Refresh look for the comments again; a read of another scope, or with the other Hide
  // whitespace, shows other hunks and, in another scope, other line numbers.
  const [refreshedIn, setRefreshedIn] = useState({ generation, view: viewOf(scope, hideWhitespace) })
  if (refreshedIn.generation !== generation) setRefreshedIn({ generation, view: viewOf(scope, hideWhitespace) })
  const latest = useRef({ mine, storeKey, sentKey, changed, refreshedIn, onEntry, scopes, lists, headsKey })
  useEffect(() => {
    latest.current = { mine, storeKey, sentKey, changed, refreshedIn, onEntry, scopes, lists, headsKey }
  })
  const onFileRead = useCallback((entry: FileEntry, diff: FileDiff, readOf: FileReadOf) => {
    read.current.set(entry.key, { diff, readFor: readForOf(readOf.scope, readOf.hideWhitespace, readOf.generation) })
    const { mine: drafts, storeKey: key, sentKey: sentTo, refreshedIn: refresh, onEntry: isOn, scopes: scoped, lists: listed, headsKey: seen } = latest.current
    if (refresh.generation === 0 || readOf.generation !== refresh.generation || viewOf(readOf.scope, readOf.hideWhitespace) !== refresh.view) return
    if (diff.kind !== 'hunks') return
    const shown: Shown = { scope: readOf.scope, scopes: scoped, lists: listed, headsKey: seen }
    /**
     * The comment as this read shows it, moved with its lines and on the commit of this read; `lost` — the read shows its
     * place without them; null — not looked for, or not shown. `asKept` — a line as the comment's text keeps it.
     */
    const inThisRead = <T extends Placed>(comment: T, asKept: (line: string) => string = (line) => line): T | 'lost' | null => {
      const here = isOn(comment, entry) ? commitShown(comment, entry, shown) : null
      if (here === null) return null
      const lines = sideLines(diff.hunks, comment.side)
      const kept = comment.code.split(/\r?\n/u)
      // The first line of the text kept: a sent comment keeps the last ones of a long range.
      const from = comment.endLine - kept.length + 1
      // The lines of a commit do not change: with nothing else at their place, an equal line elsewhere is not theirs. Other
      // text on the new side is of a file listed as clean and read after the agent edited it: they are looked for. On the
      // old side it is of another scope with the same name of the commit (isShownAt), and says nothing of these lines.
      const isOther = kept.some((line, index) => lines.has(from + index) && asKept(lines.get(from + index)!) !== line)
      if (isAtItsCommit(comment, here) && (comment.side === 'old' || !isOther)) return comment
      const at = anchorLines(sideText(lines, asKept), { startLine: from, code: comment.code })
      if ('mark' in at) {
        // Lines this view does not show are no news: they may stand there unchanged.
        let isShown = true
        for (let number = from; number <= comment.endLine; number += 1) isShown &&= lines.has(number)
        return isShown ? 'lost' : null
      }
      const by = at.startLine - from
      return by !== 0 || comment.commit !== here.commit ? { ...comment, startLine: Math.max(1, comment.startLine + by), endLine: comment.endLine + by, commit: here.commit } : comment
    }
    changeSentLines(sentTo, (each) => {
      if (!isPlaced(each)) return each
      const now = inThisRead(each, sentCodeLine)
      // At its commit, its lines not looked for: whether the file still has its lines stays as it was.
      if (now === null || (now === each && each.commit !== null)) return each
      if (now === 'lost') return each.lost === true ? each : { ...each, lost: true }
      return now === each && each.lost !== true ? each : { ...now, lost: false }
    })
    if (key === null) return
    const open = writingNow().popover
    const openNow = open === null ? null : inThisRead(open.comment)
    if (open !== null && openNow !== null) putPopover({ ...open, comment: openNow === 'lost' ? open.comment : openNow, lineChanged: openNow === 'lost' })
    const ids = { lost: [] as string[], found: [] as string[] }
    for (const comment of drafts) {
      const now = inThisRead(comment)
      if (now === null) continue
      ;(now === 'lost' ? ids.lost : ids.found).push(comment.id)
      if (now !== 'lost' && now !== comment) addDraft(key, now)
    }
    if (ids.lost.length === 0 && ids.found.length === 0) return
    setChanged((was) => {
      const next = new Set(was)
      for (const id of ids.found) next.delete(id)
      for (const id of ids.lost) next.add(id)
      return next
    })
  }, [putPopover, writingNow])

  // ── a line asked for by a block of a sent message ─────────────────────────────────────────
  // The view handles a request once its files are read; another opening of the view drops it (open.ts).
  const request = useLineRequests((store) => store.request)
  const handled = useRef<number | null>(null)
  useEffect(() => {
    const asked = lineRequestFor(request, projectId, subject)
    if (asked === null || handled.current === asked.seq) return
    const entry = entries.find((each) => each.file.path === asked.path)
    if (entry === undefined) return
    handled.current = asked.seq
    pane.current?.scrollToLine(entry.key, asked.side, asked.line)
  }, [request, entries, projectId, subject, pane])

  const goTo = (comment: CodeComment) => {
    const entry = entries.find((each) => onEntry(comment, each))
    if (entry === undefined) return
    const last = read.current.get(entry.key)
    // Lines read for another scope or before the Refresh are not the ones the view shows.
    const lines = last?.diff.kind === 'hunks' && last.readFor === readForOf(scope, hideWhitespace, generation) ? sideLines(last.diff.hunks, comment.side) : null
    // Where its line is not shown, the click goes nowhere, as with a file the scope does not have.
    if (isShownAt(comment, entry, { scope, scopes, lists, headsKey }, lines?.get(comment.endLine))) pane.current?.scrollToLine(entry.key, comment.side, comment.startLine)
  }

  // ── the diff's parts ──────────────────────────────────────────────────────────────────────
  const renderGutter = pick.plus
  const renderBelow = (line: DiffLine, side: LineSide, entry: FileEntry): ReactNode => {
    const number = lineNumber(line, side)
    if (readOnly !== null || number === null) return null
    const isOnNumber = (each: Pick<Placed, 'repository' | 'path' | 'side' | 'endLine'>) => each.side === side && each.endLine === number && onEntry(each, entry)
    const isHere = (each: Placed & Pick<SentLine, 'lost'>) => isShownAt(each, entry, { scope, scopes, lists, headsKey }, line.text)
    const drafts = mine.filter((each) => isOnNumber(each) && isHere(each))
    const gone = sent.filter((each) => {
      if (!isOnNumber(each) || mine.some((draft) => draft.id === each.id)) return false
      // Of a build before ticket 384: nothing to check it by.
      return !isPlaced(each) || isHere(each)
    })
    const hint = pick.hint(line, side, entry)
    if (drafts.length === 0 && gone.length === 0 && hint === null) return null
    return (
      <>
        {hint}
        {gone.map((each) => (
          <SentLineBox key={each.id} text={each.text} imageCount={each.images} to={each.to} />
        ))}
        {drafts.map((each) => (
          <LineCommentBox key={each.id} comment={each} lineChanged={changed.has(each.id)} onEdit={() => openEdit(each)} onDelete={() => remove([each.id])} />
        ))}
      </>
    )
  }
  const isPicked = pick.isPicked
  const lineEvents: LineCommentsLayer['diff']['lineEvents'] = {
    ...pick.lineEvents,
    onContextMenu: (event: ReactMouseEvent<HTMLDivElement>) => {
      const at = lineAt(event.target)
      if (at === null || (event.target as Element).closest?.('.w-cl, .w-cl-hint')) return
      event.preventDefault()
      if (canComment && !(picked !== null && picked.key === at.key && picked.side === at.side && at.line >= pickRange(picked).from && at.line <= pickRange(picked).to)) setPicked({ key: at.key, side: at.side, block: at.block, start: at.line, end: at.line })
      const diff = read.current.get(at.key)?.diff
      setMenu({ x: event.clientX, y: event.clientY, ...at, text: diff?.kind === 'hunks' ? (sideLines(diff.hunks, at.side).get(at.line) ?? null) : null })
    },
  }


  // ── drawing ───────────────────────────────────────────────────────────────────────────────
  // The popover stands under the last of its lines; at the top of the view while they are not drawn — a Refresh, a scope
  // without the file, the Ticket shown again — so what is written stays in sight. The rows come and go with the diff's
  // window, which this hook does not hear of: it watches them while the popover is open.
  const [row, setRow] = useState<Element | null>(null)
  const rowKey = popover?.key
  const rowAt = popover === null ? '' : `[data-side="${popover.comment.side}"][data-line="${popover.comment.endLine}"]`
  useLayoutEffect(() => {
    const box = body.current
    if (rowKey === undefined || box === null) return
    const find = () => {
      const hunks = Array.from(box.querySelectorAll<HTMLElement>('[data-testid="changes-hunk"]')).filter((each) => each.dataset.key === rowKey)
      setRow(hunks.map((hunk) => hunk.querySelector(rowAt)).find((cell) => cell !== null) ?? null)
    }
    find()
    const drawn = new MutationObserver(find)
    drawn.observe(box, { childList: true, subtree: true })
    return () => drawn.disconnect()
  }, [body, rowKey, rowAt])
  const [topOfView] = useState<AnchorBox>(() => ({
    getBoundingClientRect: () => {
      const box = body.current?.getBoundingClientRect()
      return new DOMRect((box?.left ?? 0) + TOP_GAP, (box?.top ?? 0) + TOP_GAP, 0, 0)
    },
  }))
  const menuLine = menu?.text ?? null
  const overlay = (
    <>
      <ContextMenu at={menu === null ? null : { x: menu.x, y: menu.y }} onClose={() => setMenu(null)} label="Line" testId="changes-line-menu" inNode>
        {canComment && menu !== null ? (
          <MenuItem testId="changes-menu-comment" onClick={() => openOn(menu.key, menu.side, menu.line, menu.block)}>
            Comment
          </MenuItem>
        ) : null}
        <MenuItem testId="changes-menu-copy" disabled={menuLine === null} onClick={() => menuLine !== null && copy(menuLine)}>
          Copy line
        </MenuItem>
      </ContextMenu>
      {popover !== null && canComment ? (
        <LineCommentPopover
          key={popover.comment.id}
          popover={{
            id: popover.kind === 'edit' ? popover.comment.id : null,
            key: popover.key,
            path: popover.comment.path,
            side: popover.comment.side,
            startLine: popover.comment.startLine,
            endLine: popover.comment.endLine,
            code: popover.comment.code,
            text: popover.text,
            images: popover.images,
            reading: popover.reading,
            error: popover.error ?? (popover.lineChanged ? LINES_GONE : null),
            was: popover.was,
          }}
          saveKeys={saveKeys}
          anchor={row ?? topOfView}
          onText={(text) => putPopover((open) => open && { ...open, text })}
          onRemoveImage={(index) => putPopover((open) => open && { ...open, images: open.images.filter((_, at) => at !== index) })}
          onFiles={(files) => void addImages(files)}
          onSave={save}
          onCancel={() => putPopover(null)}
          onDelete={popover.kind === 'edit' ? () => removeOpen(popover) : null}
        />
      ) : null}
    </>
  )

  const tray =
    readOnly !== null || targets.length === 0 ? null : (
      <Tray
        comments={ordered}
        changed={changed}
        targets={targets}
        target={target}
        onTarget={pickTarget}
        autopilot={answer?.autopilot === true}
        general={general}
        onGeneral={(text) => write({ general: text })}
        onGo={goTo}
        onRemove={remove}
        onSend={() => void send()}
        sending={sendingTo !== null}
        locked={locked}
        error={sendError}
        sendKeys={saveKeys}
      />
    )

  return { diff: { renderGutter, renderBelow, isPicked, lineEvents, onFileRead }, commentKey: pick.commentKey, clearPick: pick.clear, tray, overlay }
}
