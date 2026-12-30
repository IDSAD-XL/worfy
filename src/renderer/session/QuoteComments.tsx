import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { SHORTCUTS } from '../../shared/shortcuts'
import type { Attachment } from '../../shared/agent/attachments'
import { anchorRange, chipWords, composeRound, imageRefusal, inTextOrder, linesLabel, NOT_WAITING, onMessages, overlapping, squash, trimRange, type CommentImage, type PendingRound, type QuoteComment } from '../../shared/chat/quote-comments'
import { invoke, windowMachine } from '../ipc'
import { label as shortcutLabel, matches as matchesShortcut } from '../shortcuts/match'
import { dismissToast, showToast } from '../toast/toasts'
import { WAIT_FOR_IMAGES } from './attach-files'
import { readCommentImage } from './comment-image'
import type { OutgoingMessage } from './MessageInput'
import { MoveAllToBackground } from './MoveToBackground'
import { ClockIcon, CommentPopover, ContextMenu, HoverCard, ImageIcon, QuoteIcon, SelectionButton, type Menu, type MenuItem, type Popover, type Selected, type Selection } from './QuoteCommentParts'
import { onQueuedMessageRemoved } from './queue-removals'
import { crossesMovedRows, quoteOffset, quoteRange, quoteText, touchesPoll } from './quote-text'
import { addDraft, changeQuotePopover, editDraft, imageDataOf, keepImageData, markPending, noteLiveQuotes, onQuoteStoreError, openedQuotePopover, putQuotePopover, quotePopover, readQuotes, removeDrafts, settlePending, useQuotePopover, useQuotes, type OpenPopover } from './quote-store'
import { typedText } from '../../shared/agent/attachments'
import type { SentQuotes } from './sent-quotes'
import { useSessionControls } from './store'
import type { TranscriptJump } from './Transcript'
import './quote-comments.css'

// Comments on quotes of the agent's messages in the Session view (worfy-polish ticket 102), built
// against the owner's prototype (Card card-b7c9cf09). The text of an agent's answer is selected; a
// right click (a two-finger click on a trackpad) opens «Comment» / «Copy», a button next to the
// selection says «Comment ⌘⇧M», and ⌘⇧M (Ctrl+Shift+M) does the same. The popover takes the comment
// and up to three images (a file, a paste, a drop). The quote is lit — a light green ground and a green
// underline — and the tray above the input field lists the round; Send sends the round as one message
// (quote-comments.ts, agentText) and the quotes stay dim for good (owner, answer 2).
//
// The light is painted with the CSS Custom Highlight API, as find is (transcript-find.ts): the
// transcript's markdown is React's, and wrapping its text in elements would fight React's own updates.
// A highlight is no element, so the pointer finds the comment under it by the rectangles of its range
// (hitAt), and the keyboard reaches a comment through its chip in the tray. A text row the transcript
// lets be commented carries `data-quote-anchor` and `data-quote-at` (Transcript.tsx, quoteTarget).
//
// The view of another Session is this same hook with another key: the popover belongs to the Session it was opened in
// (quote-store.ts), so it is not seen in another one, Save writes into its own, and it is there again on the way back
// (worfy-polish ticket 359).

/** The names of the highlights in CSS (quote-comments.css). */
const HIGHLIGHT = { draft: 'worfy-quote', sent: 'worfy-quote-sent', pending: 'worfy-quote-pending', hover: 'worfy-quote-hover', flash: 'worfy-quote-flash' } as const

/** What to select in place of a selection no quote can hold (Selection.cross). */
const CROSS = { messages: 'Select text inside one agent message', rows: 'Select text inside one row: the table is sorted' } as const

/** How long the pointer rests on a light before its card shows, and leaves it before the card goes, in ms. */
const HOVER_IN_MS = 280
const HOVER_OUT_MS = 220
/** How long a flash lasts, in ms; the CSS fades nothing, the light just goes back. */
const FLASH_MS = 1300
/** How long Undo of a deletion is offered, in ms. */
const UNDO_MS = 6000
/** How far a prompt's time may be before its round was sent and still be its prompt, in ms (two clocks of one Machine, a transcript's rounding). */
const PROMPT_SKEW_MS = 60_000

/** The prompts with the text of a round. */
const withText = (prompts: QuoteCommentsOptions['prompts'], text: string): QuoteCommentsOptions['prompts'] => prompts.filter((prompt) => typedText(prompt.text) === text)

/**
 * Whether the prompt of `round` is among `prompts`. In this Machine's window it is told from an earlier message with the
 * same text by its time. The transcript of a Linked machine has the times of that Machine's clock, which may be minutes
 * off: there it is one more message with that text than the transcript showed when the round went (worfy-polish ticket 523).
 * shortcut: an earlier message with the very same text and quotes that the transcript shows only after the round went, or
 * no longer shows after a reload (it is read from its tail), miscounts by one; know the messages by their ids when seen.
 */
function hasPrompt(round: PendingRound, prompts: QuoteCommentsOptions['prompts']): boolean {
  const same = withText(prompts, round.message)
  if (windowMachine() !== null) return same.length > (round.before ?? 0)
  return same.some((prompt) => prompt.at === null || prompt.at >= round.at - PROMPT_SKEW_MS)
}

/** The sha256 of base64 bytes in hex: the ref main names its copy of an image by (agent/attachments.ts, imageRef). */
async function refOf(data: string): Promise<string> {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

type Registry = { set: (name: string, highlight: unknown) => void; delete: (name: string) => void }

/** The CSS highlight registry and its Highlight class; undefined where the API is missing (jsdom). */
function highlights(): { registry: Registry; Highlight: new (...ranges: Range[]) => { priority: number } } | undefined {
  const css = (globalThis as { CSS?: { highlights?: Registry } }).CSS
  const Highlight = (globalThis as { Highlight?: new (...ranges: Range[]) => { priority: number } }).Highlight
  return css?.highlights !== undefined && Highlight !== undefined ? { registry: css.highlights, Highlight } : undefined
}

function clearHighlights(): void {
  const api = highlights()
  for (const name of Object.values(HIGHLIGHT)) api?.registry.delete(name)
}

/** The text-row element of a node inside an agent's message that may be commented on; null outside one. */
function anchorElement(node: Node | null): HTMLElement | null {
  const element = node === null ? null : node.nodeType === 1 ? (node as Element) : node.parentElement
  return element?.closest<HTMLElement>('[data-quote-anchor]') ?? null
}


interface Painted {
  id: string
  sent: boolean
  range: Range
  element: HTMLElement
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`

let made = 0
/** A new comment's id: unique in this window, and across restarts by the time. */
const newId = (): string => `q${Date.now().toString(36)}${(made += 1).toString(36)}`

/** Copies text, quietly: a refused clipboard only goes to the console. */
function copy(text: string): void {
  void globalThis.navigator?.clipboard?.writeText(text).catch((error: unknown) => console.error('[quotes] copy failed', error))
}

export interface QuoteCommentsOptions {
  /** The key of the Session's comments (quote-store.ts, quoteKey); null: nothing can be commented on. */
  storeKey: string | null
  /** The live Session, which checks the images (agent.attach); null while none runs. */
  sessionId: string | null
  /** The transcript's log element. */
  log: RefObject<HTMLDivElement | null>
  /** How the agent's rows are labelled: `claude`, `codex`, `orch`. */
  assistant: string
  /** Why comments cannot be made now (a read-only screen); null when they can. */
  refusal: string | null
  /**
   * The user's prompts the transcript shows, their text as it is there (a Codex transcript keeps the
   * attachment lines) and their time: a waiting round becomes sent when its prompt is among them.
   */
  prompts: readonly { text: string; at: number | null }[]
}

export interface QuoteCommentsLayer {
  /** The floating parts: the button, the menu, the popover, the card. */
  overlay: ReactNode
  /** The tray above the input field; null with no comment in the round. */
  tray: ReactNode
  /** Comments in the round. */
  count: number
  /** The message as it goes with the round's comments, its images read back from main, or why it cannot go. */
  compose: (message: OutgoingMessage, to?: string) => Promise<{ message: OutgoingMessage; round: QuoteComment[] } | { error: string }>
  /** The round went in a message with this text: it leaves the tray and waits for its prompt, under `key` (followQuotes). */
  sent: (round: readonly QuoteComment[], text: string, key?: string | null) => void
  /** For the Transcript: the row to bring into view, and what to do once it is there. */
  jump: TranscriptJump | null
  onJump: (row: HTMLElement, jump: TranscriptJump) => void
  /** For the bubbles of sent messages (QuotedPrompt.tsx). */
  sentQuotes: SentQuotes
}

/** The comments on quotes of one Session view. */
export function useQuoteComments({ storeKey, sessionId, log: logRef, assistant, refusal, prompts }: QuoteCommentsOptions): QuoteCommentsLayer {
  const quotes = useQuotes(storeKey)
  const { sent, rounds } = quotes
  // A held queue sends no round: nothing is gained by moving the command that holds the turn.
  const { queue } = useSessionControls(sessionId)
  // Every comment of the round: the ones on code too (worfy-changes-view ticket 04), which the tray
  // lists and Send sends; the transcript lights, selects and edits the ones on messages alone.
  const all = quotes.drafts
  const drafts = useMemo(() => onMessages(all), [all])
  // A waiting round is lit as a sent one: it is on its way, and no longer the tray's.
  const waiting = useMemo(() => onMessages(quotes.pending.flatMap((round) => round.comments)), [quotes.pending])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [menu, setMenu] = useState<Menu | null>(null)
  const popover = useQuotePopover(storeKey)
  // The comment under the pointer (its light, or its chip in the tray: `card` false, no card for it).
  const [hover, setHover] = useState<{ id: string; rect: DOMRect; card: boolean } | null>(null)
  const [card, setCard] = useState<{ id: string; rect: DOMRect } | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [jump, setJump] = useState<TranscriptJump | null>(null)
  const [said, setSaid] = useState('')
  const [shake, setShake] = useState(0)
  const painted = useRef<Painted[]>([])
  const then = useRef<((row: HTMLElement) => void) | null>(null)
  const cardTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The popover as it is now, ahead of the next render: a key or a click outside reads it in a listener.
  const popoverNow = useCallback(() => quotePopover(storeKey), [storeKey])
  const setPopover = useCallback(
    (next: OpenPopover | null | ((open: OpenPopover | null) => OpenPopover | null)) => {
      if (storeKey !== null) putQuotePopover(storeKey, typeof next === 'function' ? next(quotePopover(storeKey)) : next)
    },
    [storeKey],
  )
  // Another Session is shown: what floats over the messages of the last one, and would comment on them, goes.
  const [shownKey, setShownKey] = useState(storeKey)
  if (shownKey !== storeKey) {
    setShownKey(storeKey)
    setSelection(null)
    setMenu(null)
    setCard(null)
    setHover(null)
  }
  // Whose comments these are, should main give the live Session its real id (quotesRenamed).
  useEffect(() => {
    if (sessionId !== null && storeKey !== null) noteLiveQuotes(sessionId, storeKey)
  }, [sessionId, storeKey])
  const enabled = storeKey !== null && refusal === null
  const commentKeys = shortcutLabel(SHORTCUTS.quoteComment)
  const saveKeys = shortcutLabel(SHORTCUTS.quoteSave)

  // The same words twice are still news to a screen reader: the second time ends in a no-break space.
  const say = useCallback((text: string) => setSaid((was) => (was === text ? `${text}\u00a0` : text)), [])

  // ── the light ───────────────────────────────────────────────────────────────────────────────
  const paint = useCallback(() => {
    const element = logRef.current
    const api = highlights()
    const found: Painted[] = []
    const ranges = { draft: [] as Range[], sent: [] as Range[], pending: [] as Range[], hover: [] as Range[], flash: [] as Range[] }
    if (element !== null) {
      for (const message of Array.from(element.querySelectorAll<HTMLElement>('[data-quote-anchor]'))) {
        const anchor = message.dataset['quoteAnchor'] ?? ''
        const text = quoteText(message)
        const lit = (kept: { start: number; end: number; quote: string }): Range | null => {
          const at = anchorRange(text, kept)
          return at === null ? null : quoteRange(message, at.start, at.end)
        }
        for (const each of [...sent, ...waiting]) {
          if (each.anchor !== anchor) continue
          const range = lit(each)
          if (range === null) continue
          found.push({ id: each.id, sent: true, range, element: message })
          ranges.sent.push(range)
          if (hover?.id === each.id) ranges.hover.push(range)
          if (flash === each.id) ranges.flash.push(range)
        }
        for (const each of drafts) {
          if (each.anchor !== anchor) continue
          const range = lit(each)
          if (range === null) continue
          found.push({ id: each.id, sent: false, range, element: message })
          ranges.draft.push(range)
          if (hover?.id === each.id || popover?.id === each.id) ranges.hover.push(range)
          if (flash === each.id) ranges.flash.push(range)
        }
        if (popover !== null && popover.id === null && popover.anchor === anchor) {
          const range = lit(popover)
          if (range !== null) ranges.pending.push(range)
        }
      }
    }
    painted.current = found
    if (api === undefined) return
    const order: (keyof typeof HIGHLIGHT)[] = ['sent', 'draft', 'pending', 'hover', 'flash']
    order.forEach((name, priority) => {
      const highlight = new api.Highlight(...ranges[name])
      highlight.priority = priority + 1
      api.registry.set(HIGHLIGHT[name], highlight)
    })
  }, [logRef, drafts, sent, waiting, hover, flash, popover])

  useLayoutEffect(() => {
    paint()
    const element = logRef.current
    if (element === null || typeof MutationObserver === 'undefined') return
    let frame = 0
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(paint)
    })
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [paint, logRef])
  useEffect(() => clearHighlights, [])

  /** The comment whose light is under the point; null when none is. */
  const hitAt = useCallback((x: number, y: number): Painted | null => {
    for (const each of painted.current) {
      for (const box of Array.from(each.range.getClientRects?.() ?? [])) if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return each
    }
    return null
  }, [])

  const flashOn = useCallback((id: string) => {
    if (flashTimer.current !== null) clearTimeout(flashTimer.current)
    setFlash(id)
    flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS)
  }, [])
  useEffect(
    () => () => {
      if (flashTimer.current !== null) clearTimeout(flashTimer.current)
      if (cardTimer.current !== null) clearTimeout(cardTimer.current)
    },
    [],
  )

  // ── the selection ───────────────────────────────────────────────────────────────────────────
  const readSelection = useCallback((): Selection | null => {
    const element = logRef.current
    const chosen = globalThis.getSelection?.()
    if (element === null || !enabled || chosen === null || chosen === undefined || chosen.rangeCount === 0 || chosen.isCollapsed) return null
    const range = chosen.getRangeAt(0)
    const first = anchorElement(range.startContainer)
    const last = anchorElement(range.endContainer)
    if ((first === null && last === null) || !element.contains(first ?? last)) return null
    // Inside a poll the buttons and its own field answer (polls/Poll.tsx).
    if (first !== null && first === last && touchesPoll(first, range)) return null
    const boxes = Array.from(range.getClientRects?.() ?? [])
    const rect = boxes.at(-1) ?? range.getBoundingClientRect?.() ?? new DOMRect()
    if (first !== last || first === null) return { cross: 'messages', rect }
    if (crossesMovedRows(first, range)) return { cross: 'rows', rect }
    // The quote is kept as the model got it: a hidden value Masking shows real counts as its placeholder (quote-text.ts).
    const text = quoteText(first)
    const trimmed = trimRange(text, quoteOffset(first, range.startContainer, range.startOffset, 'start'), quoteOffset(first, range.endContainer, range.endOffset, 'end'))
    if (trimmed === null) return null
    const anchor = first.dataset['quoteAnchor'] ?? ''
    const at = Number(first.dataset['quoteAt'])
    return { anchor, ...trimmed, quote: text.slice(trimmed.start, trimmed.end), messageAt: Number.isFinite(at) && first.dataset['quoteAt'] !== undefined ? at : null, overlap: overlapping(drafts, anchor, trimmed.start, trimmed.end), rect }
  }, [logRef, enabled, drafts])

  // The button follows the selection: after the mouse lets go, or a moment after a keyboard selection changes.
  useEffect(() => {
    let down = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const update = () => setSelection(popoverNow() === null ? readSelection() : null)
    const onDown = (event: MouseEvent) => {
      if (event.button !== 0 || (event.target instanceof Element && event.target.closest('[data-quote-float]') !== null)) return
      down = true
      setSelection(null)
    }
    const onUp = () => {
      if (!down) return
      down = false
      setTimeout(update, 10)
    }
    const onChange = () => {
      if (down) return
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(update, 140)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('mouseup', onUp)
    document.addEventListener('selectionchange', onChange)
    return () => {
      if (timer !== null) clearTimeout(timer)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [readSelection, popoverNow])

  // ── the popover ─────────────────────────────────────────────────────────────────────────────
  const openNew = useCallback((chosen: Selected) => {
    setMenu(null)
    setCard(null)
    setSelection(null)
    globalThis.getSelection?.()?.removeAllRanges()
    setPopover({ opened: newId(), id: null, anchor: chosen.anchor, start: chosen.start, end: chosen.end, quote: chosen.quote, messageAt: chosen.messageAt, text: '', images: [], reading: 0, error: null, was: { text: '', images: 0 } })
  }, [setPopover])

  const openEdit = useCallback(
    (id: string) => {
      const comment = drafts.find((each) => each.id === id)
      if (comment === undefined) return
      setMenu(null)
      setCard(null)
      setSelection(null)
      globalThis.getSelection?.()?.removeAllRanges()
      setPopover({ ...comment, opened: newId(), id, reading: 0, error: null, was: { text: comment.text, images: comment.images.length } })
    },
    [drafts, setPopover],
  )

  const close = () => setPopover(null)

  const save = () => {
    const open = popoverNow()
    if (open === null || storeKey === null) return
    const text = open.text.trim()
    if (text === '' && open.images.length === 0) {
      setPopover({ ...open, error: 'Write a comment or add an image.' })
      return
    }
    if (open.reading > 0) {
      setPopover({ ...open, error: WAIT_FOR_IMAGES })
      return
    }
    // The comment of an edit may be sent or deleted while its popover is open: from Changes, or with its Session out of sight.
    const waits = open.id !== null && readQuotes(storeKey).drafts.some((each) => each.id === open.id)
    if (open.id !== null && !waits && open.gone !== true) {
      setPopover({ ...open, gone: true, error: NOT_WAITING })
      return
    }
    const id = open.id !== null && waits ? open.id : newId()
    if (!waits) addDraft(storeKey, { id, anchor: open.anchor, start: open.start, end: open.end, quote: open.quote, text, images: open.images, messageAt: open.messageAt, at: Date.now() })
    else editDraft(storeKey, id, { text, images: open.images })
    setPopover(null)
    flashOn(id)
    say(!waits ? `Comment saved. ${plural(all.length + 1, 'comment')} in the reply.` : 'Comment updated.')
  }

  const remove = useCallback(
    (ids: readonly string[]) => {
      if (storeKey === null) return
      const gone = removeDrafts(storeKey, ids)
      if (gone.length === 0) return
      setCard(null)
      setPopover((open) => (open !== null && open.id !== null && ids.includes(open.id) ? null : open))
      const toast = showToast({
        kind: 'action',
        key: `quote-undo:${storeKey}`,
        text: gone.length === 1 ? 'Comment deleted' : `${plural(gone.length, 'comment')} cleared`,
        testId: 'quote-undo-toast',
        actions: [{ label: 'Undo', run: () => gone.forEach((each) => addDraft(storeKey, each)) }],
      })
      setTimeout(() => dismissToast(toast), UNDO_MS)
      say(gone.length === 1 ? 'Comment deleted.' : 'Comments cleared.')
    },
    [storeKey, say, setPopover],
  )

  /** Images from a file, a paste or a drop, scaled and checked by main, within the limits (owner, answer 3). */
  const addImages = async (files: readonly File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'))
    // The images are this popover's, wherever it is by the time they are read: its Session may be out of sight, or have
    // got its real id. One closed meanwhile gets none.
    const opened = popoverNow()?.opened
    if (opened === undefined) return
    if (files.length > 0 && images.length === 0) {
      changeQuotePopover(opened, () => ({ error: 'Only images can be attached here.' }))
      return
    }
    if (sessionId === null) {
      changeQuotePopover(opened, () => ({ error: 'The Session is not running: images cannot be attached.' }))
      return
    }
    for (const file of images) {
      const open = openedQuotePopover(opened)?.[1]
      if (open === undefined) return
      const others = all.filter((each) => each.id !== open.id).reduce((sum, each) => sum + each.images.length, 0)
      const refused = imageRefusal(open.images.length + open.reading, others)
      if (refused !== null) {
        changeQuotePopover(opened, () => ({ error: refused }))
        return
      }
      changeQuotePopover(opened, () => ({ reading: open.reading + 1, error: null }))
      let image: CommentImage | null = null
      let error: string | null = null
      try {
        // main keeps a copy of the image: the comment names it by its ref, and no bytes go into the window's storage.
        const result = await invoke('agent.attach', { sessionId, sources: [await readCommentImage(file)], keep: true })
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
        console.error('[quotes] an image could not be read', reason)
      }
      changeQuotePopover(opened, (now) => ({ reading: Math.max(0, now.reading - 1), images: image === null ? now.images : [...now.images, image], error: error ?? now.error }))
    }
  }

  // ── the menu, the key, the pointer ──────────────────────────────────────────────────────────
  const goToReply = useCallback((id: string) => {
    const quote = sent.find((each) => each.id === id)
    const round = quote === undefined ? undefined : rounds.find((each) => each.id === quote.round)
    if (quote === undefined || round === undefined) return
    setCard(null)
    setMenu(null)
    then.current = (row) => {
      const block = row.querySelector<HTMLElement>(`[data-quote-number="${quote.number}"]`) ?? row
      block.scrollIntoView?.({ block: 'center' })
      block.classList.remove('w-qprompt__block--flash')
      void block.offsetWidth
      block.classList.add('w-qprompt__block--flash')
      block.focus({ preventScroll: true })
    }
    setJump((was) => ({ seq: (was?.seq ?? 0) + 1, prompt: round.message }))
  }, [sent, rounds])

  /** Brings a comment's light into view and flashes it; `open` shows its card too, for the keyboard. */
  const goToLight = useCallback(
    (id: string, open: boolean) => {
      const quote = drafts.find((each) => each.id === id) ?? sent.find((each) => each.id === id)
      if (quote === undefined) return
      then.current = () => {
        const found = painted.current.find((each) => each.id === id)
        const box = found?.range.getBoundingClientRect?.()
        const element = logRef.current
        if (found !== undefined && box !== undefined && element !== null) {
          const view = element.getBoundingClientRect()
          element.scrollTop += box.top - view.top - (element.clientHeight - box.height) / 2
          if (open) setCard({ id, rect: box })
        }
        flashOn(id)
      }
      setJump((was) => ({ seq: (was?.seq ?? 0) + 1, anchor: quote.anchor }))
    },
    [drafts, sent, logRef, flashOn],
  )

  const onJump = useCallback((row: HTMLElement) => {
    const run = then.current
    then.current = null
    run?.(row)
  }, [])

  const commentItems = (id: string, isSent: boolean, quote: string): MenuItem[] =>
    isSent
      ? [
          { label: 'Go to my reply', testId: 'quote-menu-reply', run: () => goToReply(id) },
          { label: 'Copy quote', testId: 'quote-menu-copy-quote', run: () => copy(quote) },
        ]
      : [
          { label: 'Edit comment', testId: 'quote-menu-edit', run: () => openEdit(id) },
          { label: 'Delete comment', testId: 'quote-menu-delete', run: () => remove([id]) },
          { label: 'Copy quote', testId: 'quote-menu-copy-quote', run: () => copy(quote) },
        ]

  useEffect(() => {
    const element = logRef.current
    if (element === null || !enabled) return
    const onMenu = (event: MouseEvent) => {
      const chosen = readSelection()
      const hit = hitAt(event.clientX, event.clientY)
      const quote = hit === null ? null : (drafts.find((each) => each.id === hit.id)?.quote ?? sent.find((each) => each.id === hit.id)?.quote ?? '')
      const inMessage = anchorElement(event.target as Node) !== null
      const items: MenuItem[] = []
      if (chosen !== null && inMessage && !(hit !== null && !('cross' in chosen) && chosen.overlap?.id === hit.id)) {
        const text = globalThis.getSelection?.()?.toString() ?? ''
        if ('cross' in chosen) items.push({ label: 'Comment', keys: commentKeys, disabled: true, note: `${CROSS[chosen.cross]}.`, testId: 'quote-menu-comment', run: () => undefined })
        else if (chosen.overlap !== null) {
          const overlap = chosen.overlap
          items.push(
            { label: 'Comment', keys: commentKeys, disabled: true, note: 'Overlaps a comment you have not sent yet.', testId: 'quote-menu-comment', run: () => undefined },
            { label: 'Open that comment', testId: 'quote-menu-open', run: () => openEdit(overlap.id) },
          )
        } else items.push({ label: 'Comment', keys: commentKeys, testId: 'quote-menu-comment', run: () => openNew(chosen) })
        items.push({ label: 'Copy', keys: shortcutLabel({ id: 'copy', title: 'Copy', group: 'Session', scope: 'session view', keys: { primary: true, key: 'C' } }), testId: 'quote-menu-copy', run: () => copy(text) })
        if (hit !== null && quote !== null) items.push('separator', ...commentItems(hit.id, hit.sent, quote))
      } else if (hit !== null && quote !== null) {
        items.push(...commentItems(hit.id, hit.sent, quote))
      }
      if (items.length === 0) return
      event.preventDefault()
      setSelection(null)
      setCard(null)
      setMenu({ x: event.clientX, y: event.clientY, items })
    }
    let frame = 0
    const onMove = (event: MouseEvent) => {
      if (event.buttons !== 0) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const hit = hitAt(event.clientX, event.clientY)
        setHover((was) => (hit === null ? (was === null ? was : null) : was?.id === hit.id ? was : { id: hit.id, rect: hit.range.getBoundingClientRect?.() ?? new DOMRect(), card: true }))
      })
    }
    const onLeave = () => setHover(null)
    const onClick = (event: MouseEvent) => {
      // A button over the text — Copy of a code block — is pressed for its own sake.
      if (event.target instanceof Element && event.target.closest('button') !== null) return
      const chosen = globalThis.getSelection?.()
      if (chosen !== null && chosen !== undefined && !chosen.isCollapsed) return
      const hit = hitAt(event.clientX, event.clientY)
      if (hit === null) return
      setCard(null)
      if (hit.sent) goToReply(hit.id)
      else openEdit(hit.id)
    }
    element.addEventListener('contextmenu', onMenu)
    element.addEventListener('mousemove', onMove)
    element.addEventListener('mouseleave', onLeave)
    element.addEventListener('click', onClick)
    return () => {
      cancelAnimationFrame(frame)
      element.removeEventListener('contextmenu', onMenu)
      element.removeEventListener('mousemove', onMove)
      element.removeEventListener('mouseleave', onLeave)
      element.removeEventListener('click', onClick)
    }
  })

  // The card of the comment under the pointer, after a short rest.
  useEffect(() => {
    if (cardTimer.current !== null) clearTimeout(cardTimer.current)
    if (hover !== null && hover.card && popover === null && menu === null) cardTimer.current = setTimeout(() => setCard({ id: hover.id, rect: hover.rect }), HOVER_IN_MS)
    else if (hover === null) cardTimer.current = setTimeout(() => setCard(null), HOVER_OUT_MS)
  }, [hover, popover, menu])

  // ⌘⇧M (Ctrl+Shift+M): the selection's comment, new or the one it overlaps; Esc closes what floats.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const element = logRef.current
      if (element === null || element.clientHeight === 0) return
      if (matchesShortcut(event, SHORTCUTS.quoteComment)) {
        if (!enabled || popoverNow() !== null) return
        const chosen = readSelection()
        if (chosen === null) {
          const inLog = element.contains(globalThis.getSelection?.()?.anchorNode ?? null)
          if (!inLog) return
        }
        event.preventDefault()
        if (chosen !== null && !('cross' in chosen)) {
          if (chosen.overlap !== null) openEdit(chosen.overlap.id)
          else openNew(chosen)
          return
        }
        showToast({ kind: 'info', key: 'quote-hint', text: chosen === null ? 'Select text in an agent message first' : CROSS[chosen.cross] })
        return
      }
      // One press, one action: an Esc somebody took is spent, and the one that closes something here goes no further.
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
        if (menu !== null || card !== null || selection !== null) event.preventDefault()
        if (menu !== null) setMenu(null)
        else if (card !== null) setCard(null)
        else if (selection !== null) {
          setSelection(null)
          globalThis.getSelection?.()?.removeAllRanges()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  // A scroll or a resize moves the text under what floats: the menu and the card close, the button follows.
  useEffect(() => {
    const element = logRef.current
    if (element === null) return
    const onScroll = () => {
      setMenu(null)
      setCard(null)
      setHover(null)
      setSelection((was) => (was === null ? was : readSelection()))
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    globalThis.addEventListener('resize', onScroll)
    return () => {
      element.removeEventListener('scroll', onScroll)
      globalThis.removeEventListener('resize', onScroll)
    }
  }, [logRef, readSelection])

  // ── sending ─────────────────────────────────────────────────────────────────────────────────
  /** The prompts the transcript showed when the message with the last round was put together, before it went. */
  const promptsBefore = useRef<QuoteCommentsOptions['prompts']>([])
  const compose = useCallback(
    async (message: OutgoingMessage, to: string | null = sessionId): Promise<{ message: OutgoingMessage; round: QuoteComment[] } | { error: string }> => {
      promptsBefore.current = prompts
      // The bytes of images this window did not read (before a restart) come back from main's copies.
      const missing = all.flatMap((each) => each.images).filter((image) => imageDataOf(image.ref) === undefined)
      if (missing.length > 0 && to !== null) {
        const result = await invoke('agent.attach', { sessionId: to, sources: missing.map((image) => ({ kind: 'kept' as const, name: image.name, ref: image.ref, mediaType: image.mediaType })) })
        if (!result.ok) return { error: result.error }
        for (const [index, answer] of result.value.results.entries()) {
          const image = missing[index]
          if (image === undefined) continue
          if (!answer.ok) return { error: answer.error }
          if (answer.attachment.kind === 'image') keepImageData(image.ref, answer.attachment.data)
        }
      }
      const imageOf = (image: CommentImage): Attachment | undefined => {
        const data = imageDataOf(image.ref)
        return data === undefined ? undefined : { kind: 'image', name: image.name, mediaType: image.mediaType, size: image.size, data }
      }
      return composeRound(all, message, imageOf)
    },
    [all, sessionId, prompts],
  )

  const markRoundSent = useCallback(
    (round: readonly QuoteComment[], text: string, key: string | null = storeKey) => {
      if (key === null || round.length === 0) return
      const before = windowMachine() === null ? {} : { before: withText(promptsBefore.current, text).length }
      markPending(key, { id: newId(), message: text, at: Date.now(), ...before, comments: [...round] })
      say(`Sent with ${plural(round.length, 'quote')}.`)
    },
    [storeKey, say],
  )

  // A waiting round becomes sent when its prompt shows in the transcript. It goes back to the tray
  // only when the user removed its message from the queue in this window (queue-removals.ts): an
  // empty queue is no proof (Start now keeps the queue aside for later, a relaunch hands it over), nor
  // is a prompt missing from a transcript read from its tail after a restart.
  useEffect(() => {
    if (storeKey === null) return
    for (const round of quotes.pending) {
      if (hasPrompt(round, prompts)) settlePending(storeKey, round.id, 'sent')
    }
  }, [storeKey, quotes.pending, prompts])
  useEffect(() => {
    if (storeKey === null || sessionId === null) return
    return onQueuedMessageRemoved((from, text) => {
      if (from !== sessionId) return
      const round = readQuotes(storeKey).pending.find((each) => each.message === typedText(text))
      if (round === undefined || settlePending(storeKey, round.id, 'back') === null) return
      showToast({ kind: 'info', key: `quote-back:${round.id}`, text: `The message left the queue unsent: ${plural(round.comments.length, 'comment')} back in the tray`, testId: 'quote-back-toast' })
    })
  }, [storeKey, sessionId])

  // A write the window's storage refused is the user's to know: the comments stay in this window only.
  useEffect(
    () => {
      return onQuoteStoreError(() =>
        showToast({ kind: 'error', key: 'quote-store-error', text: 'Comments could not be saved: they stay in this window until it closes', testId: 'quote-store-error-toast' }),
      )
    },
    [],
  )

  const sentQuotes = useMemo<SentQuotes>(
    () => ({
      sentIn: (message) => {
        // A Codex transcript keeps the attachment lines main adds at the end of the text.
        const typed = typedText(message)
        const round = rounds.find((each) => each.message === typed)
        const found = round === undefined ? [] : sent.filter((each) => each.round === round.id)
        return found.length === 0 ? undefined : new Map(found.map((each) => [each.number, each]))
      },
      showQuote: (id) => goToLight(id, false),
    }),
    [sent, rounds, goToLight],
  )

  // ── drawing ─────────────────────────────────────────────────────────────────────────────────
  const ordered = useMemo(() => inTextOrder(all), [all])
  const messages = new Set(drafts.map((each) => each.anchor)).size
  const onCode = ordered.length - drafts.length
  // A round sent and not gone to the agent yet: one line each, with «Back to drafts» for a message
  // that will not go (its queue went with a closed Session, or another window removed it). A prompt
  // that comes after that finds no waiting round: the comments stay drafts, counted once.
  const waitingLines =
    storeKey === null || quotes.pending.length === 0
      ? null
      : quotes.pending.map((round) => (
          <div key={round.id} className="w-qwait" role="status" data-testid="quote-waiting">
            <ClockIcon />
            <span>
              Waiting to send · <b>{plural(round.comments.length, 'comment')}</b>
            </span>
            <span className="w-qtray__spacer" />
            {queue?.paused === true ? null : <MoveAllToBackground className="w-qtray__link" text />}
            <button type="button" className="w-qtray__link" data-testid="quote-waiting-back" onClick={() => settlePending(storeKey, round.id, 'back')}>
              Back to drafts
            </button>
          </div>
        ))
  const draftsTray =
    ordered.length === 0 ? null : (
      <div className="w-qtray" data-testid="quote-tray">
        <div className="w-qtray__head">
          <QuoteIcon />
          <span>
            <b>{plural(ordered.length, 'comment')}</b> {onCode > 0 ? `· ${onCode} on code` : messages === 1 ? 'on this message' : `on ${messages} messages`} — sent together with your text
          </span>
          <span className="w-qtray__spacer" />
          <button type="button" className="w-qtray__link" data-testid="quote-tray-clear" onClick={() => remove(ordered.map((each) => each.id))}>
            Clear
          </button>
        </div>
        <ul className="w-qtray__chips" aria-label="Comments in this reply">
          {ordered.map((each, index) => (
            <li key={each.id} className={`w-qtray__chip${hover?.id === each.id ? ' w-qtray__chip--hover' : ''}`} data-testid="quote-chip" onMouseEnter={() => setHover({ id: each.id, rect: new DOMRect(), card: false })} onMouseLeave={() => setHover(null)}>
              {each.kind === 'code' ? (
                // A comment on code names its file and lines; the way to them in Changes is worfy-changes-view ticket 05.
                <span className="w-qtray__go" title={each.text || 'Image only'} aria-label={`Comment ${index + 1} on ${linesLabel(each.path, each.startLine, each.endLine)}`} data-testid="quote-chip-code">
                  <span className="w-qtray__n w-mono">{index + 1}</span>
                  <span className="w-qtray__q w-mono">{linesLabel(each.path, each.startLine, each.endLine)}</span>
                  {each.images.length > 0 ? <ImageIcon /> : null}
                </span>
              ) : (
                <button
                  type="button"
                  className="w-qtray__go"
                  title={each.text || 'Image only'}
                  aria-label={`Comment ${index + 1} on «${squash(each.quote).slice(0, 50)}». Show it.`}
                  data-testid="quote-chip-go"
                  onClick={() => goToLight(each.id, true)}
                >
                  <span className="w-qtray__n w-mono">{index + 1}</span>
                  <span className="w-qtray__q">«{chipWords(each.quote)}»</span>
                  {each.images.length > 0 ? <ImageIcon /> : null}
                </button>
              )}
              <button type="button" className="w-qtray__x" aria-label={`Remove comment ${index + 1}`} data-testid="quote-chip-remove" onClick={() => remove([each.id])}>
                ×
              </button>
            </li>
          ))}
        </ul>
      </div>
    )
  const tray =
    waitingLines === null && draftsTray === null ? null : (
      <>
        {waitingLines}
        {draftsTray}
      </>
    )

  const cardComment = card === null ? null : (drafts.find((each) => each.id === card.id) ?? null)
  const cardSent = card === null || cardComment !== null ? null : (sent.find((each) => each.id === card.id) ?? null)

  const overlay = (
    <>
      {selection !== null && popover === null && menu === null ? (
        <SelectionButton
          selection={selection}
          commentKeys={commentKeys}
          onComment={() => {
            if ('cross' in selection) return
            if (selection.overlap !== null) openEdit(selection.overlap.id)
            else openNew(selection)
          }}
        />
      ) : null}
      {menu !== null ? <ContextMenu menu={menu} onClose={() => setMenu(null)} /> : null}
      {popover !== null ? (
        <CommentPopover
          key={popover.opened}
          popover={popover}
          shake={shake}
          assistant={assistant}
          saveKeys={saveKeys}
          rect={() => painted.current.find((each) => each.id === popover.id)?.range.getBoundingClientRect?.() ?? pendingRect(logRef.current, popover)}
          onText={(text) => setPopover((open) => open && { ...open, text })}
          onRemoveImage={(index) => setPopover((open) => open && { ...open, images: open.images.filter((_, at) => at !== index) })}
          onFiles={(files) => void addImages(files)}
          onSave={save}
          onCancel={close}
          onDelete={popover.id === null ? null : () => remove([popover.id as string])}
          onOutside={() => {
            const open = popoverNow()
            if (open === null) return
            const changed = open.text.trim() !== open.was.text.trim() || open.images.length !== open.was.images
            if (!changed) close()
            else {
              setPopover({ ...open, error: `Save (${saveKeys}) or Cancel first.` })
              setShake((was) => was + 1)
            }
          }}
        />
      ) : null}
      {card !== null && (cardComment !== null || cardSent !== null) && popover === null && menu === null ? (
        <HoverCard
          rect={card.rect}
          comment={cardComment}
          sent={cardSent}
          onEnter={() => {
            if (cardTimer.current !== null) clearTimeout(cardTimer.current)
          }}
          onLeave={() => setCard(null)}
          onEdit={() => cardComment !== null && openEdit(cardComment.id)}
          onDelete={() => cardComment !== null && remove([cardComment.id])}
          onReply={() => cardSent !== null && goToReply(cardSent.id)}
        />
      ) : null}
      <div className="w-qsr" aria-live="polite" data-testid="quote-announce">
        {said}
      </div>
    </>
  )

  return {
    overlay: typeof document === 'undefined' ? overlay : createPortal(overlay, document.body),
    tray,
    count: all.length,
    compose,
    sent: markRoundSent,
    jump,
    onJump,
    sentQuotes,
  }
}

/** Where a new comment's quote is on screen while its popover is open. */
function pendingRect(log: HTMLElement | null, popover: Popover): DOMRect | null {
  const message = Array.from(log?.querySelectorAll<HTMLElement>('[data-quote-anchor]') ?? []).find((each) => each.dataset['quoteAnchor'] === popover.anchor)
  if (message === undefined) return null
  const at = anchorRange(quoteText(message), popover)
  const range = at === null ? null : quoteRange(message, at.start, at.end)
  return range?.getBoundingClientRect?.() ?? null
}

