// Find in a Session's transcript (⌘F in the Session view, worfy-ui ticket 26): the matches of a
// query over the whole history of the Session, not only the rows on screen.
//
// - The rows the view holds are searched here, over the rows of fold.ts: the parts of each row
//   find looks in (findParts) are the fields src/shared/transcript/find.ts names. A match inside a
//   step of a line of icons or a closed thinking, hook or notice row says what to open (`reveal`).
// - The part of the file before them (behind «Load earlier», ticket 21) is searched by main
//   (`claudeHome.transcriptFind`): it answers the lines with matches and their counts. Going to such
//   a match loads windows until its line is read; then it is a match of the rows like the others.
//
// Matches are in the order of the transcript, oldest first: «1 of M» is the oldest. The Transcript
// (Transcript.tsx) paints them with the CSS Custom Highlight API and scrolls to the current one; the
// bar is SessionFind.tsx. Everything here only reads.
//
// With Masking the rows are searched as they are drawn, with the real values in place of the placeholders, or with the
// placeholders while «As the model saw it» is on (worfy-polish ticket 524): the Transcript hands over what it shows
// (`setMasking`). The values stay in this window: main puts its own table in the part of the file it searches, and is
// told only which of the two the chat shows (`asModel`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { foldTranscript, rowOrder, type ToolCall } from '../../shared/chat/fold'
import { compactRows, type TranscriptRow } from '../../shared/chat/work-rows'
import { SHORTCUTS } from '../../shared/shortcuts'
import { TRANSCRIPT_FIND } from '../../shared/ipc/claude-home'
import { clipText, findNeedle, hookOutput, promptShowsValues, textMatches, toolSummary, type FindText } from '../../shared/transcript/find'
import { stepMatch } from '../find/search-index'
import { invoke } from '../ipc'
import { pollTexts, type PollReveal, type PollText } from '../polls/poll-find'
import { EMPTY_DRAFT, pollKey, usePollDrafts, type PollDraft } from '../polls/poll-store'
import type { PollsHere } from '../polls/polls'
import { matches as matchesShortcut } from '../shortcuts/match'
import { useNavigation } from './navigation'
import { shownInProductChat } from './product-session'
import { rowTypes } from './rows/index'
import { NO_VALUES, type MaskedValues, type MaskingView } from './transcript-view'

/** The event types drawn by a row file (rows/index.ts): the same set the Transcript folds with. */
export const extensionTypes: ReadonlySet<string> = new Set(rowTypes.keys())

/**
 * The rows find looks in: the rows of the events, as the Transcript folds them; of a Product Session's
 * chat, only the ones it draws (product-session.ts, shownInProductChat; worfy-product-session ticket 19). `compact`:
 * the work between two messages is one row (work-rows.ts), and a match in it belongs to that row.
 */
export function findItems(events: readonly AgentEvent[], firstIndex: number, product: boolean, compact = false): readonly TranscriptRow[] {
  const items = foldTranscript(events, extensionTypes, firstIndex)
  if (product) return items.filter(shownInProductChat)
  return compact ? compactRows(items) : items
}

/** The find bar's note in a Product Session's chat whose earlier messages are not read (findItems). */
export const EARLIER_NOT_LOADED = 'Earlier messages not loaded'

/** Pause after typing before main is asked about the history the view has not read. */
export const FIND_DEBOUNCE_MS = 150

/** Matches painted at most; the current one always is. */
const PAINTED = 5000

/** The id of one searched part of a row: `data-find` of its element. */
export const partId = (row: string, part: string): string => `${row}:${part}`

/**
 * What a match in a part needs opened to be seen: `fold` — the row's closed line (thinking, hook,
 * notice); `step:<key>` — that step of a line of icons (work-rows.ts, WorkPart); `poll` — a folded poll
 * (../polls/poll-find.ts); null — nothing.
 */
export type Reveal = 'fold' | `step:${string}` | PollReveal

export interface FindPart extends FindText {
  id: string
  reveal: Reveal
}

/** The texts of a message that is a poll, by its anchor; undefined for any other message. */
export type PollFinds = (anchor: string) => readonly PollText[] | undefined

/**
 * The parts of a row find looks in, in the order the row draws them, with the text the row shows
 * (src/shared/transcript/find.ts). `partial`: the rows start after the beginning of the file, which
 * main searches; a Subagent row whose Agent call lies there is left out then, as main counts the
 * call and not the Subagent. `polls`: the messages that are polls, which draw other texts than their Markdown.
 */
export function findParts(item: TranscriptRow, partial = false, polls?: PollFinds): FindPart[] {
  const part = (name: string, text: string, reveal: Reveal = null, drawn: Pick<FindText, 'markdown' | 'masked'> = {}): FindPart => ({ id: partId(item.key, name), text, reveal, ...drawn })
  const callParts = (call: ToolCall): FindPart[] => [part(`${call.id}:name`, call.name), part(`${call.id}:line`, call.subagent?.description ?? toolSummary(call.input))]
  switch (item.kind) {
    case 'prompt':
      return [part('prompt', item.text, null, { masked: promptShowsValues(item.text) })]
    case 'text': {
      // As the Transcript asks for a poll (pollAnchor): not while the message is written, nor for Claude Code's own text.
      const poll = item.streaming || item.synthetic || item.anchor === undefined ? undefined : polls?.(item.anchor)
      if (poll !== undefined) return poll.map(({ part: name, text, reveal, ...drawn }) => part(name, text, reveal, drawn))
      return [part('text', item.text, null, { markdown: true, masked: true })]
    }
    case 'thinking':
      return [part('thinking', item.text, 'fold', { masked: true })]
    case 'tools':
      return item.calls.flatMap((call) => callParts(call))
    case 'work':
      return item.parts.flatMap((step) => (step.call !== undefined ? callParts(step.call) : findParts(step.item)).map((each) => ({ ...each, reveal: `step:${step.key}` as const })))
    case 'subagent':
      return item.run.description === null || (partial && item.toolUseId !== undefined) ? [] : [part('subagent', item.run.description)]
    case 'hook': {
      const output = hookOutput(item.event)
      return [part('hook-name', item.event.hookName), ...(output === '' ? [] : [part('hook-output', clipText(output), 'fold')])]
    }
    case 'notice':
      return item.noticeKind === 'synthetic' ? [part('notice', clipText(item.text), 'fold')] : [part('notice', item.text)]
    case 'error':
      return [part('error', item.text)]
    default:
      return []
  }
}

/** One match among the rows the view holds: its row, its part, which occurrence in the part. */
export interface RowMatch {
  row: string
  part: string
  occurrence: number
  reveal: Reveal
}

/** Every match of `needle` (findNeedle) in the rows, oldest first; `partial` as for findParts, `values`: the real values the rows show. */
export function rowMatches(items: readonly TranscriptRow[], needle: string, partial = false, values: MaskedValues = NO_VALUES, polls?: PollFinds): RowMatch[] {
  const found: RowMatch[] = []
  if (needle === '') return found
  for (const item of items) {
    for (const each of findParts(item, partial, polls)) {
      const count = textMatches(each, needle, values)
      for (let occurrence = 0; occurrence < count; occurrence += 1) found.push({ row: item.key, part: each.id, occurrence, reveal: each.reveal })
    }
  }
  return found
}

/** What the Transcript draws of find: the query, the parts with matches, the current match. */
export interface TranscriptFind {
  /** Empty while the query is too short: nothing is painted, and the tables stand in the order find counts in. */
  needle: string
  parts: ReadonlySet<string>
  current: RowMatch | null
  /**
   * Grows on each step and each ⌘F: the current match is scrolled to, and its step of a line of icons or closed
   * row opens, again even when the match is the same one (the reader may have closed the row).
   */
  seq: number
}

// ── the part of the file the view has not read ──────────────────────────────

/** The transcript file a view reads from its end, and how to read more of it (useClaudeHome.ts). */
export interface FindSource {
  root: string
  sessionId: string
  agentId?: string | undefined
  /** Where the line of the view's first event starts (TranscriptState.earlier); 0 or null: nothing before. */
  earlier: number | null
  /** Reads one more window before the shown events («Load earlier»). */
  loadEarlier: () => Promise<void>
  /** `earlier` now, outside React. */
  earlierNow: () => number | null
  /** TranscriptState.opening: a new one is a new file, and what main said of the old one is dropped. */
  opening?: number | undefined
  /**
   * False while the part before `earlier` may hold turns the view shows from other events: a
   * resumed Session whose window holds only turns since Resume (its live events show them, and
   * where they start in the file is not known yet). Main is not asked then; `settle` reads on.
   * Absent: true.
   */
  settled?: boolean
  /** Reads windows until `settled` (SessionView: until one shows a turn from before Resume). */
  settle?: () => void
}

/**
 * FindSource.settled of a resumed Session's view (SessionView.tsx): the file before the window
 * holds only turns from before Resume once the window shows one of those for sure (`beforeResume`,
 * store.ts keepsTurnBeforeResume of the events joinPastAndLive keeps), or starts at the file's
 * start, or there are no live events. Otherwise the window may lie wholly after Resume: the live
 * part starts before it then, at a byte not known, and main would count its turns a second time.
 */
export function pastSettled(beforeResume: boolean, live: number, earlier: number | null): boolean {
  return live === 0 || beforeResume || (earlier ?? 0) === 0
}

interface EarlierAnswer {
  /** Which file and query the answer is for. */
  key: string
  needle: string
  /** The bytes searched: [0, before). */
  before: number
  hits: readonly { offset: number; count: number }[]
  skipped: number
}

/**
 * `answer` with the lines of [answer.before, before) added: the window gave them up since (the
 * cap of the events dropped its oldest rows). The latest TRANSCRIPT_FIND.hits lines are kept, as
 * main keeps them; the matches of the older ones go to `skipped`.
 */
export function extendAnswer<T extends EarlierAnswer>(answer: T, before: number, more: { hits: readonly { offset: number; count: number }[]; skipped: number }): T {
  const hits = [...answer.hits, ...more.hits]
  const dropped = hits.splice(0, Math.max(0, hits.length - TRANSCRIPT_FIND.hits))
  return { ...answer, before, hits, skipped: answer.skipped + more.skipped + dropped.reduce((sum, hit) => sum + hit.count, 0) }
}

/** The answer for the part before `earlier`: lines past `earlier` are now rows of the view. */
function earlierCount(answer: EarlierAnswer | null, earlier: number | null): number {
  if (answer === null || earlier === null || earlier <= 0) return 0
  let count = answer.skipped
  for (const hit of answer.hits) if (hit.offset < earlier) count += hit.count
  return count
}

/** The byte of the line of match `index` (counted from the oldest) before `earlier`; the oldest line known for a skipped one. */
function lineOf(answer: EarlierAnswer, index: number): number {
  let seen = answer.skipped
  for (const hit of answer.hits) {
    if (index < seen + hit.count) return hit.offset
    seen += hit.count
  }
  return answer.hits.at(-1)?.offset ?? 0
}

type Current = { kind: 'row'; match: RowMatch } | { kind: 'earlier'; index: number } | null

const sameMatch = (a: RowMatch, b: RowMatch): boolean => a.part === b.part && a.occurrence === b.occurrence

/**
 * The match a new query starts on: the last one whose row begins above the bottom of the log, so a
 * reader at the bottom starts on the newest; the first one when every row with a match is below.
 */
export function startingMatch(log: HTMLElement | null, found: readonly RowMatch[]): RowMatch | null {
  if (found.length === 0) return null
  // A log with no height (hidden, or not laid out) tells nothing of where the reader is: the newest.
  if (log !== null && log.getBoundingClientRect().height > 0) {
    const bottom = log.getBoundingClientRect().bottom
    const rows = new Map<string, Element>()
    for (const row of Array.from(log.querySelectorAll('[data-row]'))) rows.set(row.getAttribute('data-row') ?? '', row)
    if (rows.size > 0) {
      // The Transcript draws only the rows around the visible part (worfy-ui ticket 22): a row not
      // drawn is above the reader when it comes before the first drawn one, below otherwise.
      const firstDrawn = Math.min(...Array.from(rows.keys(), rowOrder))
      for (let index = found.length - 1; index >= 0; index -= 1) {
        const row = rows.get(found[index]!.row)
        if (row === undefined ? rowOrder(found[index]!.row) < firstDrawn : row.getBoundingClientRect().top < bottom) return found[index]!
      }
      return found[0]!
    }
  }
  return found.at(-1) ?? null
}

export interface TranscriptFindOptions {
  events: readonly AgentEvent[]
  firstIndex: number
  /** The transcript is shown as «Compact» (work-rows.ts). */
  compact: boolean
  /** A Product Session's chat: find looks only in the rows it draws (findItems). */
  product?: boolean | undefined
  /** The transcript file behind the events, when the view reads one; undefined without. */
  source: FindSource | undefined
  /** The Transcript's log (Transcript.tsx, `logRef`): where a new query starts. */
  log: RefObject<HTMLDivElement | null>
  /** The polls of the chat (../polls/polls.ts); null or absent: it has none. */
  polls?: PollsHere | null
}

const NO_DRAFTS: Readonly<Record<string, PollDraft>> = {}

export interface TranscriptFindState {
  open: boolean
  query: string
  setQuery: (query: string) => void
  /** Grows each time ⌘F asks for the field: the bar focuses it and selects its text. */
  focusSeq: number
  close: () => void
  /** Goes to the next match, or the previous one with `back`, around the ends. */
  step: (back: boolean) => void
  /** «3 of 12», «12 matches», «No matches»; empty for a query too short. */
  count: string
  /** Why the count may miss matches; null when it counts them all. */
  note: string | null
  /**
   * Shown in the bar: a Product Session's chat with messages before the ones read, which find does not
   * search (EARLIER_NOT_LOADED); null otherwise.
   */
  limit: string | null
  /** True while windows are loaded to reach a match. */
  loading: boolean
  /** What the Transcript draws; undefined while the bar is closed. */
  transcript: TranscriptFind | undefined
  /** The Transcript says which real values of Masking its rows show (Transcript.tsx, `onMasking`). */
  setMasking: (view: MaskingView) => void
}

/**
 * Find in the Session view's transcript: the bar's state, ⌘F (Ctrl+F on Windows and Linux) while
 * the Session view is on screen, the matches of the rows and of the file before them.
 */
export function useTranscriptFind({ events, firstIndex, compact, product = false, source: given, log, polls = null }: TranscriptFindOptions): TranscriptFindState {
  // shortcut: main counts matches in every line of the file before the rows (tool output too), so a Product
  // Session's chat does not ask it and searches only the rows it holds; redo when claudeHome.transcriptFind
  // can be told to look in the conversation only.
  const source = product ? undefined : given
  const [open, setOpen] = useState(false)
  const [query, setQueryState] = useState('')
  const [focusSeq, setFocusSeq] = useState(0)
  const [current, setCurrent] = useState<Current>(null)
  const [answer, setAnswer] = useState<EarlierAnswer | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [seq, setSeq] = useState(0)
  // What the rows show in place of the placeholders of Masking; `asModel`: the placeholders themselves, by the person's choice.
  const [{ values, asModel }, setShown] = useState<{ values: MaskedValues; asModel: boolean }>({ values: NO_VALUES, asModel: false })
  const setMasking = useCallback((view: MaskingView) => {
    const next = { values: view.shown, asModel: view.shown.size === 0 && view.values.size > 0 }
    setShown((now) => (now.values === next.values && now.asModel === next.asModel ? now : next))
  }, [])
  const needle = open ? findNeedle(query) : ''
  const view = useNavigation((store) => store.view)
  // The rows start after the beginning of the file: main searches the part before them.
  const partial = (source?.earlier ?? 0) > 0

  // The rows are folded only while the bar is open.
  const items = useMemo(() => (open ? findItems(events, firstIndex, product, compact) : []), [open, events, firstIndex, product, compact])
  // A poll draws its questions or the line it folds into by what is filled in.
  const drafts = usePollDrafts((all) => (open && polls !== null ? all : NO_DRAFTS))
  const pollFinds = useMemo((): PollFinds | undefined => {
    if (polls === null) return undefined
    return (anchor) => {
      const shown = polls.polls.get(anchor)
      return shown && pollTexts(shown, drafts[pollKey(polls.session, anchor)] ?? EMPTY_DRAFT)
    }
  }, [polls, drafts])
  const found = useMemo(() => rowMatches(items, needle, partial, values, pollFinds), [items, needle, partial, values, pollFinds])

  // What the handlers and the effects read of the last render: the panel makes a new source each
  // render, so the effects follow its key and read the source here.
  const latest = useRef({ source, events, firstIndex, compact, product, found, open, query, values, pollFinds })
  useLayoutEffect(() => {
    latest.current = { source, events, firstIndex, compact, product, found, open, query, values, pollFinds }
  })

  /** Where a query starts: near what the reader looks at (startingMatch). */
  const begin = useCallback(
    (next: string) => {
    const wanted = findNeedle(next)
    if (wanted === '') return setCurrent(null)
    const now = latest.current
    const start = startingMatch(log.current, rowMatches(findItems(now.events, now.firstIndex, now.product, now.compact), wanted, (now.source?.earlier ?? 0) > 0, now.values, now.pollFinds))
    setCurrent(start === null ? null : { kind: 'row', match: start })
    },
    [log],
  )

  // ⌘F while the Session view is shown (the panel stays mounted under the Canvas). On Windows and
  // Linux Ctrl+F inside a Terminal stays with the shell (match.ts).
  useEffect(() => {
    if (view !== 'session') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesShortcut(event, SHORTCUTS.sessionFind)) return
      event.preventDefault()
      // Opened again on the query it had: it starts again near what the reader looks at.
      if (!latest.current.open) begin(latest.current.query)
      setOpen(true)
      setFocusSeq((seq) => seq + 1)
      setSeq((seq) => seq + 1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view, begin])

  // ── main, for the part of the file before the rows ──
  const sourceKey = source === undefined ? '' : `${source.root}\0${source.sessionId}\0${source.agentId ?? ''}\0${source.opening ?? ''}\0${asModel ? 'model' : ''}`
  const earlier = source?.earlier ?? null
  const settled = source?.settled !== false
  const searchable = needle !== '' && source !== undefined && earlier !== null && earlier > 0
  const fresh = answer !== null && answer.key === sourceKey && answer.needle === needle
  // Asked again from the start for a new query or file, or when the part before the rows shrank
  // past lines the answer left out (`skipped`); asked only for the part it gave up when it grew
  // (the cap of the events dropped old rows), so a live Session does not read its file again.
  let from: number | null = null
  if (searchable && settled) {
    if (!fresh || (answer.skipped > 0 && earlier < answer.before)) from = 0
    else if (earlier > answer.before) from = answer.before
  }
  const asked = useRef(0)
  useEffect(() => {
    const source = latest.current.source
    const start = from
    if (start === null || source === undefined || earlier === null) return
    const ask = (asked.current += 1)
    const timer = setTimeout(() => {
      const input = { projectRoot: source.root, sessionId: source.sessionId, query: needle, before: earlier, ...(start > 0 ? { from: start } : {}), ...(source.agentId === undefined ? {} : { agentId: source.agentId }), ...(asModel ? { asModel } : {}) }
      void invoke('claudeHome.transcriptFind', input).then((result) => {
        if (ask !== asked.current) return
        if (!result.ok) {
          // A main without the channel (a Linked machine on an older build) or a failed read: the rows still count.
          setFailed(result.error)
          return
        }
        setFailed(null)
        const value = result.value.found ? result.value : { hits: [], skipped: 0 }
        if (start === 0) setAnswer({ key: sourceKey, needle, before: earlier, hits: value.hits, skipped: value.skipped })
        else setAnswer((known) => (known !== null && known.key === sourceKey && known.needle === needle && known.before === start ? extendAnswer(known, earlier, value) : known))
      })
    }, FIND_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [from, sourceKey, needle, earlier, asModel])
  // A resumed Session whose window shows only turns since Resume: read on before main is asked.
  const settling = searchable && !settled ? `${sourceKey}\0${earlier}` : null
  useEffect(() => {
    if (settling !== null) latest.current.source?.settle?.()
  }, [settling])
  const before = fresh && searchable && settled ? earlierCount(answer, earlier) : 0
  const total = before + found.length

  // The current match as an index from the oldest, and as a match of the rows once its row is read.
  let at = -1
  let shown: RowMatch | null = null
  if (current?.kind === 'row') {
    const index = found.findIndex((match) => sameMatch(match, current.match))
    if (index >= 0) {
      at = before + index
      shown = found[index]!
    }
  } else if (current?.kind === 'earlier') {
    at = current.index
    if (current.index >= before) shown = found[current.index - before] ?? null
  }
  // Once read, a match of the file is a match of the rows: it keeps its place as more is read.
  if (current?.kind === 'earlier' && shown !== null) setCurrent({ kind: 'row', match: shown })

  // Going to a match before the rows: «Load earlier» until its line is read. If nothing more can
  // be read, the oldest match of the rows becomes the current one.
  const bringing = useRef(0)
  const target = current?.kind === 'earlier' && current.index < before && fresh && answer !== null ? lineOf(answer, current.index) : null
  useEffect(() => {
    const source = latest.current.source
    if (target === null || source === undefined) return
    const run = (bringing.current += 1)
    void (async () => {
      for (let round = 0; round < 1000; round += 1) {
        const now = source.earlierNow()
        if (run !== bringing.current || now === null || now <= target) return
        await source.loadEarlier()
        if (source.earlierNow() === now) break // nothing more could be read
      }
      if (run !== bringing.current) return
      const oldest = latest.current.found[0]
      setCurrent(oldest === undefined ? null : { kind: 'row', match: oldest })
    })()
    return () => {
      bringing.current += 1
    }
  }, [target, sourceKey])

  const step = (back: boolean) => {
    // The current match is not on the page any more (its poll was answered and folded): the one nearest before its place.
    const row = at < 0 && current?.kind === 'row' ? rowOrder(current.match.row) : null
    const near = row === null ? -1 : found.findLastIndex((match) => rowOrder(match.row) <= row)
    const next = near < 0 ? stepMatch(at, total, back) : before + near
    if (next < 0) return
    setSeq((seq) => seq + 1)
    if (next >= before) setCurrent({ kind: 'row', match: found[next - before]! })
    else setCurrent({ kind: 'earlier', index: next })
  }

  const close = () => setOpen(false)

  const setQuery = (next: string) => {
    setQueryState(next)
    begin(next)
  }

  let count = ''
  if (needle !== '') {
    const more = searchable && (from !== null || !settled) && failed === null ? '+' : ''
    if (total === 0) count = more === '' ? 'No matches' : 'Searching…'
    else if (at >= 0) count = `${at + 1} of ${total}${more}`
    else count = `${total}${more} ${total === 1 && more === '' ? 'match' : 'matches'}`
  }
  const note = needle !== '' && searchable && failed !== null ? `The history before the shown messages was not searched: ${failed}` : null
  // A Product Session's chat does not ask main (the shortcut above): the bar says the earlier part is left out.
  const limit = product && needle !== '' && (given?.earlier ?? 0) > 0 ? EARLIER_NOT_LOADED : null

  const parts = useMemo(() => new Set(found.map((match) => match.part)), [found])
  // One object while nothing changed: the Transcript paints again only when it does.
  const transcript = useMemo(() => (open ? { needle, parts, current: shown, seq } : undefined), [open, needle, parts, shown, seq])
  return { open, query, setQuery, focusSeq, close, step, count, note, limit, loading: target !== null, transcript, setMasking }
}

// ── painting in the log ─────────────────────────────────────────────────────

/** Names of the highlights in CSS (session.css, `::highlight(…)`). */
export const HIGHLIGHT = { all: 'worfy-find', current: 'worfy-find-current' } as const

interface Painted {
  /** The current match's text, when its part is drawn. */
  range: Range | null
  /** The element of the current match's part, or of its row when the part is not drawn. */
  element: Element | null
}

/** The occurrences of `needle` in the text of `element`, as ranges, case ignored. */
export function rangesOf(element: Element, needle: string): Range[] {
  const document = element.ownerDocument
  // The host shown beside a link (Markdown.tsx, showLinkHost) is worfy's word, not the message's: it is not counted either.
  const walker = document.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */, (node) => (node.parentElement?.className === 'w-md__link-host' ? 2 /* FILTER_REJECT */ : 1 /* FILTER_ACCEPT */))
  const nodes: { node: Text; start: number }[] = []
  let text = ''
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const data = (node as Text).data
    nodes.push({ node: node as Text, start: text.length })
    // One unit at a time, so an offset in the lower-case text is the same offset in the node.
    for (const unit of data.split('')) {
      const lower = unit.toLowerCase()
      text += lower.length === 1 ? lower : unit
    }
  }
  const ranges: Range[] = []
  if (needle === '') return ranges
  const place = (offset: number, end: boolean): { node: Text; offset: number } => {
    let index = nodes.length - 1
    while (index > 0 && (end ? nodes[index]!.start >= offset : nodes[index]!.start > offset)) index -= 1
    const at = nodes[index]!
    return { node: at.node, offset: offset - at.start }
  }
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    const range = document.createRange()
    const start = place(at, false)
    const end = place(at + needle.length, true)
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset)
    ranges.push(range)
  }
  return ranges
}

type Registry = { set: (name: string, highlight: unknown) => void; delete: (name: string) => void }

/** The CSS highlight registry and its Highlight class; undefined where the API is missing. */
function highlights(): { registry: Registry; Highlight: new (...ranges: Range[]) => unknown } | undefined {
  const css = (globalThis as { CSS?: { highlights?: Registry } }).CSS
  const Highlight = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  return css?.highlights !== undefined && Highlight !== undefined ? { registry: css.highlights, Highlight } : undefined
}

/** Paints the matches drawn in `log` and says where the current one is. */
export function paintMatches(log: HTMLElement, find: TranscriptFind): Painted {
  const ranges: Range[] = []
  let range: Range | null = null
  let element: Element | null = null
  const current = find.current
  for (const each of Array.from(log.querySelectorAll('[data-find]'))) {
    const id = each.getAttribute('data-find') ?? ''
    if (!find.parts.has(id)) continue
    const isCurrent = current !== null && current.part === id
    if (ranges.length >= PAINTED && !isCurrent) continue
    const found = rangesOf(each, find.needle)
    for (const one of found) if (ranges.length < PAINTED) ranges.push(one)
    if (isCurrent) {
      element = each
      range = found[Math.min(current.occurrence, found.length - 1)] ?? null
    }
  }
  if (current !== null && element === null) element = Array.from(log.querySelectorAll('[data-row]')).find((row) => row.getAttribute('data-row') === current.row) ?? null
  const api = highlights()
  if (api !== undefined) {
    api.registry.set(HIGHLIGHT.all, new api.Highlight(...ranges))
    if (range !== null) api.registry.set(HIGHLIGHT.current, new api.Highlight(range))
    else api.registry.delete(HIGHLIGHT.current)
  }
  return { range, element }
}

/** Takes the paint of find away. */
export function clearMatches(): void {
  const api = highlights()
  api?.registry.delete(HIGHLIGHT.all)
  api?.registry.delete(HIGHLIGHT.current)
}

/** Scrolls `log` so the current match is in the middle of it, unless it is in sight already. */
export function scrollToMatch(log: HTMLElement, painted: Painted): void {
  const box = (typeof painted.range?.getBoundingClientRect === 'function' ? painted.range.getBoundingClientRect() : null) ?? painted.element?.getBoundingClientRect()
  if (box === undefined) return
  const view = log.getBoundingClientRect()
  if (box.top >= view.top && box.bottom <= view.bottom && (box.width > 0 || box.height > 0)) return
  log.scrollTop += box.top - view.top - (log.clientHeight - box.height) / 2
}
