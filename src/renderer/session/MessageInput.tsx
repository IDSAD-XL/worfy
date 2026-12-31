import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import type { Attachment, AttachResult } from '../../shared/agent/attachments'
import { stepHistory } from '../../shared/chat/history'
import { lineFeeds } from '../../shared/chat/line-ends'
import type { MessageMaskingChoice } from '../../shared/ipc/agent'
import { MAY_HAVE_BEEN_SENT, mayHaveBeenSent, PREVIOUS_MAY_HAVE_BEEN_SENT, QUEUE_MAY_BE_LOST } from '../../shared/ipc/linked'
import { isNotMasked } from '../../shared/masking/unreadable'
import { SHORTCUTS } from '../../shared/shortcuts'
import { invoke, windowMachine } from '../ipc'
import { writeAction } from '../projects/read-only'
import { useReadOnly } from '../projects/useProjects'
import { ariaKeys, label as shortcutLabel } from '../shortcuts/match'
import { Button } from '../theme/Button'
import { Tooltip } from '../theme/kit/Tooltip'
import { attachFiles as attachFilesIn, pastedImages, takeAttached, WAIT_FOR_MASK, WAIT_FOR_PASTE, type FileKind } from './attach-files'
import { CacheLine } from './CacheLine'
import { dropRefusal } from './chat-drop'
import { composerItems } from './composer/index'
import { MaskedPieceMenu, MaskingBoundary, MaskSelection } from './composer/Masking'
import { MaskingSheet } from './MaskingSheet'
import { chipOf, GONE_NOT_SENT, mustRead, readChips, type Chip } from './draft-attachments'
import { imageSrc } from './image-src'
import { ImageGallery } from './MessageAttachments'
import { hideKnown, MASKING_OFF, opensSheet, pieceAt, useInputMasking, useMaskingPreview, type HeldPaste, type MaskedPiece } from './composer/masking-input'
import { formatSize } from './attachment-format'
import { ApartMessages } from './ApartMessage'
import { clearDraft, draftHolder, giveBack, keepPlace, listen, placeNow, putAt, readDraft, readMayBeSent, textAround, useAttachments, useDraft, useFieldKey, useFieldProblem, useMayBeSent, useQueueLost, whereBack, type FieldAttachments } from './drafts'
import { takeFieldFocus } from './field-focus'
import { useGrowingField } from './growing-field'
import { composerHint } from './hints'
import { markField, takePendingInput, usePendingInput } from './pending-input'
import { PRODUCT_SESSION_HIDDEN_COMPOSER_ITEMS } from './product-session'
import { useSlashMenu } from './SlashMenu'
import { typeInto } from './type-into'

// The input field of a Session: Return sends, Shift+Return starts a new line, ↑ and ↓ in an empty
// field step through the prompts sent before, and the field grows with its text (growing-field.ts). While the
// Session runs a turn, Return still sends: main puts the message in the Session's queue and sends
// it after the turn (ticket 19); only "Interrupt" stops the turn: Escape closes what is open over the
// field and never stops it (worfy-polish ticket 560). Items of the bottom bar
// come from composer/ (composer/index.ts): the model, effort and permission pickers and the queue
// chip (ticket 19).
//
// Ticket 20: `/` at the start of the field or after a space opens the slash menu (SlashMenu.tsx;
// anywhere in the field since polish ticket 49: the menu follows the caret). Files come in by
// "+" (main's file dialog), by dropping them on the chat (the Session view hands them over with
// `drop`, chat-drop.tsx; worfy-ui ticket 28), and by pasting an image; main checks each
// one (`agent.attach`, src/main/agent/attachments.ts) and the field shows it — an image as a square
// thumbnail of its bytes (worfy-polish ticket 223), any other file as a chip — until the
// message is sent, or the chip is removed. A refused file is named under the field; the message
// itself can still be sent. A message takes MAX_ATTACHMENTS at most: what comes past that is left
// out, and named under the field.
//
// In a window on a Linked machine (worfy-link ticket 12; ADR-0053) the file dialog is this
// Machine's: "+" opens a hidden <input type="file">, and the chosen files go to the Project's
// Machine as bytes, the way dropped files do: the same size limit and the same count. That
// Machine's own dialog (`agent.attachPick`) would open on a screen nobody here sees; it refuses
// the call anyway.
//
// A ready text left for the field's Node (pending-input.ts; Getting started, worfy-onboarding
// ticket 07) is taken as soon as it is there, and put in only when the field is empty. It is never
// sent: the user sends it, as anything typed (decision 4 of the onboarding spec). The field tells
// pending-input.ts whether that text lies in it or was sent (markField), and its Send button is a
// target of the Getting started ring (worfy-onboarding ticket 14, getting-started/highlight.ts).
//
// A Product Session's field (`product`; worfy-product-session ticket 19, Q4) is one line under the text:
// attaching and an icon Send. Its bar has no MCP chip, context meter, queue, pickers or hints
// (PRODUCT_SESSION_HIDDEN_COMPOSER_ITEMS), and no Interrupt: the view's header has one (worfy-polish ticket 133).
// Return still sends, and while a turn runs main still queues.
//
// What is typed and not sent is the field's draft (`draft`, drafts.ts; worfy-polish ticket 95): a field
// made again — another Session picked and back, another Project, a restart — opens with it, and a
// send clears it. A failed send puts the text back, and so the draft too. When the link to a Linked machine lost the
// answer to a send, the message may have been sent: the field says so, and the mark lives with the draft until the text
// goes (worfy-polish ticket 319). The attachments are the draft's too (useAttachments; ticket 368): a field made again
// has them, and asks main for what the storage does not hold, the bytes of the images, and whether each file is still
// there. What is gone says why under the field, and the message does not go with it. Nor does it go while something is
// still being attached, or a pasted text masked: it would arrive after the message, for the next one (worfy-polish ticket 432).
//
// Over the field, once the Session's prompt cache is gone (a pause longer than it lives, a model switch), a line says
// what the next message re-reads (CacheLine.tsx, worfy-limits-ledger ticket 11). It asks nothing: the message goes
// as typed.
//
// Every text comes into the field with `\n` line ends, as the textarea counts them (line-ends.ts), and a paste goes in as
// typed, so ⌘Z takes it out (type-into.ts; worfy-polish ticket 524).
//
// Masking (composer/Masking.tsx, worfy-prompt-privacy ticket 06): a pasted text is masked in main before it is put in,
// so the field and its draft hold placeholders, not the values; the shield stands on Send. A click on a placeholder
// opens its menu (Send as is, Always mask), a selection offers Mask, and Preview for the model shows over the field
// what the driver gets. The send carries the shield's level and the placeholders sent as is and takes them out of the
// field at once; they live with the draft (drafts.ts, worfy-polish ticket 309) and come back with a failed send. A paste
// from LONG_PASTE characters opens the review sheet first (MaskingSheet.tsx, ticket 07), which puts it in or nothing.
// A message main refused because the Masking settings cannot be read is back in the field with the reason and «Send as
// is», which sends all of it unmasked (worfy-polish ticket 427).
// Under the attachments stand the boundary hints (MaskingBoundary, ticket 09): a pasted image is not checked, and a
// file named with `@` is read by the agent itself, without Masking.

/** A message as the field sends it. */
export interface OutgoingMessage {
  text: string
  attachments: Attachment[]
  /** The shield's level and the placeholders sent as is (composer/Masking.tsx); none when the person chose nothing. */
  masking?: MessageMaskingChoice
}

export interface MessageInputProps {
  /** The Node the Session is on: the key of a ready text for the field (pending-input.ts). */
  nodeId?: string
  /** The live Session's id; null while none runs, and the field is disabled. */
  sessionId: string | null
  /**
   * The Session's conversation (the SDK session id): it stays over a restart, when a resumed Session has a temporary
   * id. The placeholders sent as is go by it (drafts.ts). Absent or null: the Session's id.
   */
  conversation?: string | null
  /** The Session is running a turn. */
  busy: boolean
  /** The prompts sent to this Session, oldest first. */
  history: readonly string[]
  /** Who the message goes to, for the field's label. */
  recipient: string
  /** The key of the field's draft (drafts.ts, draftKey); none: what is typed goes with the field. */
  draft?: string
  /** A Product Session's field: one line with attaching and an icon Send; Interrupt is the header's. */
  product?: boolean
  /**
   * What stands above the field: the tray of comments on quotes (worfy-polish ticket 102,
   * QuoteComments.tsx). None: nothing.
   */
  above?: ReactNode
  /** Comments on quotes that go with the next message: with any, an empty field sends too. */
  comments?: number
  /** Sends a message; resolves to an error text when it was not sent, or its answer was lost (mayHaveBeenSent). */
  onSend: (message: OutgoingMessage) => Promise<string | null>
  onInterrupt: () => void
  /** What the chat around the field calls with the files dropped on it. */
  ref?: Ref<MessageInputHandle>
}

/** What the chat around the field asks of it. */
export interface MessageInputHandle {
  /** Files dropped on the chat: attached, or the reason they are not when the field is off. */
  drop(files: readonly File[]): void
}

/** The items of the bar's two lines (composer/index.ts): the hint line's, and the controls line's. */
const hintItems = composerItems.filter((item) => item.line === 'hint')
const controlItems = composerItems.filter((item) => item.line === 'controls')
/** The items on the Send button, over its corner: the Masking shield. */
const sendItems = composerItems.filter((item) => item.line === 'send')
/** The items a Product Session's field keeps, in one line; its send group keeps the send items. */
const productItems = composerItems.filter((item) => item.line !== 'send' && !PRODUCT_SESSION_HIDDEN_COMPOSER_ITEMS.includes(item.id))

function SendIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" />
    </svg>
  )
}

function StopIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

function FileIcon({ image }: { image: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {image ? (
        <>
          <rect x="2" y="3" width="12" height="10" rx="1.5" />
          <path d="M2.5 11.5l3.5-3.5 3 3 2-2 2.5 2.5" />
        </>
      ) : (
        <path d="M4 1.75h5L12.5 5.25v9H4zM9 1.75v3.5h3.5" />
      )}
    </svg>
  )
}

type ImageAttachment = Extract<Attachment, { kind: 'image' }>
type ImageChip = Chip & { attachment: ImageAttachment }

/**
 * An object URL of an attached image's own bytes (the base64 `data` main gave back from `agent.attach`),
 * or null when they do not decode or the window makes no object URLs: the thumbnail shows an icon then.
 */
function imageObjectUrl(image: ImageAttachment): string | null {
  try {
    const bytes = Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0))
    return URL.createObjectURL(new Blob([bytes], { type: image.mediaType }))
  } catch {
    return null
  }
}

/**
 * The object URLs of the images among `chips`, by the chip's key (worfy-polish ticket 223). A URL is
 * made once for a chip, and revoked when its chip leaves — removed with ×, or the message sent — and
 * when the chips are taken off the screen. No bytes leave the renderer for it: no IPC, no copy in main. An image
 * whose bytes main has not given back yet (a draft read from the storage) has none.
 */
function useImageUrls(chips: readonly Chip[]): ReadonlyMap<number, string> {
  const made = useRef(new Map<number, string>())
  const [urls, setUrls] = useState<ReadonlyMap<number, string>>(() => new Map())
  useEffect(() => {
    const current = made.current
    const images = chips.filter((chip): chip is ImageChip => chip.attachment.kind === 'image' && chip.attachment.data !== '')
    const kept = new Set(images.map((chip) => chip.key))
    for (const [key, url] of current) {
      if (kept.has(key)) continue
      URL.revokeObjectURL(url)
      current.delete(key)
    }
    for (const chip of images) {
      if (current.has(chip.key)) continue
      const url = imageObjectUrl(chip.attachment)
      if (url !== null) current.set(chip.key, url)
    }
    setUrls(new Map(current))
  }, [chips])
  useEffect(() => {
    const current = made.current
    return () => {
      for (const url of current.values()) URL.revokeObjectURL(url)
      current.clear()
    }
  }, [])
  return urls
}

/**
 * The attachments of a message being written, each with its "×"; the Session Node shows them too. An
 * image is a square thumbnail of itself, its name and size on hover, "×" in its corner; a click opens it
 * at full size, ← and → go through the others (ImageGallery). Any other file is a chip: icon, name, size. An image of a
 * draft read from the storage shows main's copy until its bytes are here; `onGone` hears of one whose copy does not load.
 * One that is gone (`problem`) is outlined, with the reason on hover; the field says it in words.
 */
export function AttachmentChips({ chips, onRemove, onGone }: { chips: readonly Chip[]; onRemove: (key: number) => void; onGone: (key: number) => void }) {
  const made = useImageUrls(chips)
  const urlOf = ({ key, attachment, ref, problem }: Chip): string | undefined =>
    made.get(key) ?? (attachment.kind === 'image' && ref !== undefined && problem === undefined ? (imageSrc({ ref, mediaType: attachment.mediaType }) ?? undefined) : undefined)
  // Which of the images with a thumbnail is open at full size.
  const [open, setOpen] = useState<number | null>(null)
  const shown = chips.flatMap((chip) => {
    const src = chip.attachment.kind === 'image' ? urlOf(chip) : undefined
    return src === undefined ? [] : [{ key: chip.key, src, name: chip.attachment.name }]
  })
  const remove = (key: number, name: string) => (
    <button type="button" className="w-attachment__remove" aria-label={`Remove ${name}`} data-testid="attachment-remove" onClick={() => onRemove(key)}>
      ×
    </button>
  )
  return (
    <>
      <ul className="w-attachments" aria-label="Attachments">
        {chips.map((chip) => {
          const { key, attachment, problem } = chip
          const gone = problem === undefined ? undefined : 'true'
          if (attachment.kind === 'image') {
            const src = urlOf(chip)
            const size = formatSize(attachment.size)
            return (
              <li key={key} className="w-attachment-thumb" data-testid="attachment-chip" data-kind="image" data-gone={gone} title={problem ?? `${attachment.name} · ${size}`}>
                <button
                  type="button"
                  className="w-attachment-thumb__open"
                  aria-label={`Open ${attachment.name}`}
                  data-testid="attachment-thumbnail"
                  disabled={src === undefined}
                  onClick={() => setOpen(shown.findIndex((each) => each.key === key))}
                >
                  {src === undefined ? <FileIcon image /> : <img src={src} alt="" onError={() => onGone(key)} />}
                </button>
                {/* The name and the size, for a screen reader; the eye has the thumbnail and the hover. */}
                <span className="w-attachment-thumb__label">
                  <span>{attachment.name}</span>
                  <span>{size}</span>
                </span>
                {remove(key, attachment.name)}
              </li>
            )
          }
          return (
            <li key={key} className="w-attachment" data-testid="attachment-chip" data-kind="file" data-gone={gone} title={problem ?? attachment.path}>
              <FileIcon image={false} />
              <span className="w-attachment__name">{attachment.name}</span>
              <span className="w-attachment__size w-mono">{formatSize(attachment.size)}</span>
              {remove(key, attachment.name)}
            </li>
          )
        })}
      </ul>
      {open === null ? null : <ImageGallery images={shown} at={open} onAt={setOpen} onClose={() => setOpen(null)} />}
    </>
  )
}

export function MessageInput({ nodeId, sessionId, conversation = null, busy, history, recipient, draft, product = false, above = null, comments = 0, onSend, onInterrupt, ref }: MessageInputProps) {
  const key = useFieldKey(draft)
  const [text, setText] = useDraft(key)
  // The field's selection, as the textarea reports it: a caret when both ends meet (the slash menu follows it).
  const [caret, setCaret] = useState(0)
  const [caretEnd, setCaretEnd] = useState(0)
  // Where the caret goes once the field shows its next text: after a command picked in the slash menu.
  const placeCaret = useRef<number | null>(null)
  // Where ↑/↓ are in the history, and how long it was then; null while the field holds the user's own text.
  const [at, setAt] = useState<{ index: number; of: number } | null>(null)
  const [error, setError] = useFieldProblem(key, text)
  // The text in the field may have been sent already: the link lost the answer to its send.
  const doubted = useMayBeSent(key)
  const queueLost = useQueueLost(key)
  const [sending, setSending] = useState(false)
  // The key of the field a message Masking could not check came back into: «Send as is» stands there beside the refusal.
  const [unmasked, setUnmasked] = useState<string | null>(null)
  const files = useAttachments(key)
  const { chips, check } = files
  const field = useRef<HTMLTextAreaElement>(null)
  const chooser = useRef<HTMLInputElement>(null)
  // A window on a Linked machine picks files with this Machine's dialog (the hidden input). The
  // window's Machine never changes: another Machine loads the window again (useProjects.ts).
  const [pickHere] = useState(() => windowMachine() !== null)
  // On a read-only screen (worfy-link ticket 25) the field is off as when no Session runs, and says why.
  const readOnly = useReadOnly()
  const disabled = sessionId === null || readOnly !== null
  // A window on a Linked machine has no shield, and main there refuses a choice: it neither reads nor sends a kept one.
  const masking = useInputMasking(sessionId, conversation ?? sessionId, pickHere ? undefined : key, { text: text !== '', files: chips.length > 0 })
  const preview = useMaskingPreview(sessionId, text, masking)
  // A field made again has the attachments of its draft: main says which are still there, and gives the images' bytes.
  const live = disabled ? null : sessionId
  useEffect(() => {
    if (live !== null) void check(live)
  }, [live, check])
  // The masked piece whose menu is open; it closes when the piece leaves the field.
  const [piece, setPiece] = useState<MaskedPiece | null>(null)
  const openPiece = piece !== null && text.includes(piece.placeholder) ? piece : null
  // A long paste the review sheet holds (MaskingSheet.tsx): nothing of it is in the field yet.
  const [held, setHeld] = useState<HeldPaste | null>(null)

  useGrowingField(field, text)

  /** Reads the selection from the field: after a click, a key or a selection change moved it. */
  const readCaret = (element: HTMLTextAreaElement | null = field.current) => {
    if (!element) return
    setCaret(element.selectionStart)
    setCaretEnd(element.selectionEnd)
  }

  // A text set from outside the field (the history, a ready text, a failed send) moves the caret to
  // its end, and a picked command puts it after the command: either way, read it again here.
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    const place = placeCaret.current
    placeCaret.current = null
    if (place !== null) element.setSelectionRange(place, place)
    setCaret(element.selectionStart)
    setCaretEnd(element.selectionEnd)
  }, [text])

  // A refused message that comes back before the typed text, from whichever field sent it: the caret stays in its place.
  useLayoutEffect(() => {
    let since = keepPlace(key, 0)
    return listen(key, () => {
      const element = field.current
      const now = keepPlace(key, 0)
      if (element !== null && element.value !== '' && now.since > since.since) placeCaret.current = placeNow(key, { ...since, start: element.selectionStart, end: element.selectionStart }).start
      since = now
    })
  }, [key])

  const edit = (value: string) => {
    setText(value)
    setAt(null)
  }

  // A field emptied without sending no longer holds the offered text. Before the effect below, so the
  // text that effect puts in at mount is not taken for gone in the same commit.
  useEffect(() => {
    if (nodeId !== undefined && text.trim() === '' && usePendingInput.getState().fields[nodeId] === 'ready') markField(nodeId, 'offered')
  }, [nodeId, text])

  // A ready text for this Node: taken when the field opens or as soon as it comes, put in only into
  // an empty field, never sent.
  useEffect(() => {
    if (nodeId === undefined) return
    const take = () => {
      const ready = takePendingInput(nodeId)
      if (ready === undefined) return
      setText((current) => (current === '' ? ready : current))
      // Put in, or the field keeps what the user has there (perhaps an edit of an earlier offer): either is what Send sends now.
      markField(nodeId, 'ready')
      setAt(null)
      field.current?.focus()
    }
    take()
    return usePendingInput.subscribe(take)
  }, [nodeId, setText])

  // A Session the person has just made (new-session.ts): its field takes the focus once it can be written in.
  useEffect(() => {
    if (nodeId !== undefined && !disabled && takeFieldFocus(nodeId)) field.current?.focus()
  }, [nodeId, disabled])

  // A prompt of the history as the field gets it: the agent's transcript has the real value of a piece sent as is, the field never has.
  const recalled = (prompt: string): string => hideKnown(prompt, masking)
  // The prompt brought back by ↑/↓ the field still shows. New ones come at the end; «Load earlier» puts older ones before.
  const shownAt = at === null ? undefined : [at.index, at.index + history.length - at.of].find((index) => history[index] !== undefined && text === recalled(history[index]))
  const browsing = shownAt !== undefined

  const slash = useSlashMenu(
    sessionId,
    text,
    { start: caret, end: caretEnd },
    (value, position) => {
      // The same text (the command was there whole, a space after it) renders nothing new: the caret moves now.
      if (value === text) field.current?.setSelectionRange(position, position)
      else placeCaret.current = position
      edit(value)
      setCaret(position)
      field.current?.focus()
    },
    browsing,
  )

  /** Shows what main made of the attached things: chips for the taken ones, the reasons for the others. */
  const took = (into: ReturnType<FieldAttachments['attach']>, results: readonly AttachResult[], refused: readonly string[] = []) => {
    const { taken, problem } = takeAttached({ results, refused }, files.room())
    if (taken.length > 0) into.add(taken.map(chipOf))
    setError(problem)
  }

  /** Whose draft the attachments are for; none for a field without one. */
  const holder = () => (draft === undefined ? undefined : draftHolder())

  /** Pasted or dropped files: read here, checked in main (attach-files.ts). */
  const attachFiles = async (chosenFiles: readonly File[], kind: FileKind) => {
    if (sessionId === null) return
    const into = files.attach()
    try {
      const { results, refused } = await attachFilesIn(chosenFiles, kind, files.room(), sessionId, invoke, holder())
      took(into, results, refused)
    } finally {
      into.end()
    }
  }

  const pick = () => {
    if (sessionId === null) return
    if (pickHere) {
      chooser.current?.click()
      return
    }
    const into = files.attach()
    const mine = holder()
    void invoke('agent.attachPick', { sessionId, ...(mine === undefined ? {} : { holder: mine }) }).then((result) => {
      if (result.ok) took(into, result.value.results)
      else setError(result.error)
      into.end()
    })
  }

  /** Files chosen in this Machine's dialog: carried as bytes, like dropped ones. */
  const chosen = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = [...(event.target.files ?? [])]
    // Emptied, so that choosing the same file again is a change too.
    event.target.value = ''
    if (disabled || picked.length === 0) return
    void attachFiles(picked, 'dropped')
  }

  /** `asIs`: the whole message goes unmasked, which the person chose after a refusal; a placeholder in it stays closed. */
  const send = async ({ asIs = false } = {}) => {
    const message = text
    if (disabled || sending) return
    const wait = files.waitFor()
    if (wait !== undefined) return setError(wait)
    if (message.trim() === '' && files.now().length === 0 && comments === 0) return
    // A send from a field a step offered a text to, whatever it sends: no ring on Send or on the step's button now (Getting started).
    const before = nodeId === undefined ? undefined : usePendingInput.getState().fields[nodeId]
    const offeredIn = nodeId !== undefined && (before === 'offered' || before === 'ready') ? nodeId : null
    if (offeredIn !== null) markField(offeredIn, 'sent')
    setSending(true)
    setError(null)
    // The doubt about an earlier send of this text: it stays when this one is refused.
    const earlier = readMayBeSent(key)
    // Its Masking choices go with it: what the person chooses from now on is the next message's.
    const taken = masking.take()
    const choice: MessageMaskingChoice | undefined = asIs ? { reveal: [], ...taken.choice, override: MASKING_OFF } : taken.choice
    setText('')
    const outgoing = files.take()
    clearDraft(key)
    setAt(null)
    let attached = outgoing.chips
    // What the storage gave back and main has not looked at yet, or did not find, is asked for now.
    if (attached.some(mustRead)) {
      const read = await readChips(attached, sessionId, invoke)
      attached = attached.map((chip) => read.get(chip.key) ?? chip)
    }
    const failure = attached.some(mustRead)
      ? GONE_NOT_SENT
      : await onSend({ text: message, attachments: attached.map((chip) => chip.attachment), ...(choice === undefined ? {} : { masking: choice }) })
    setSending(false)
    // With the Node gone its drafts went, and nothing comes back to them.
    if (failure === null || outgoing.gone()) {
      outgoing.settle()
      if (failure !== null) setError(failure)
      return
    }
    // Not sent, or not known to be: the text and the attachments come back so nothing is lost, and their Masking choices with them.
    // They go into the draft, also with this field gone.
    const lost = mayHaveBeenSent(failure)
    const back = whereBack(key, message, lost)
    taken.giveBack({ ...back, files: attached.length > 0 })
    const marked = giveBack(back, { text: message, chips: attached, turn: outgoing.turn, lost, earlier })
    outgoing.settle()
    if (offeredIn !== null && before !== undefined) markField(offeredIn, before)
    // A window of a Linked machine chooses no level: main refuses it.
    setUnmasked(isNotMasked(failure) && !pickHere ? back.key : null)
    setError(!lost ? failure : message !== '' && !back.text ? PREVIOUS_MAY_HAVE_BEEN_SENT : marked ? null : MAY_HAVE_BEEN_SENT)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (slash.keyDown(event)) return
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      event.preventDefault()
      void send()
      return
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
      // Only an empty field, or one that still shows a prompt from the history, steps through it.
      if (text !== '' && !browsing) return
      // Until main has given the Session's table, a message may hold a value the field must not get. A Linked machine's window
      // gets no table: main masked its messages already.
      if (!masking.ready && windowMachine() === null) return masking.askAgain()
      const next = stepHistory(history, shownAt ?? null, event.key === 'ArrowUp' ? 'older' : 'newer')
      if (next === null) return
      event.preventDefault()
      setText(recalled(next.text))
      setAt(next.index === null ? null : { index: next.index, of: history.length })
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return
    const images = pastedImages(event.clipboardData)
    // Text pastes as text, masked first (composer/Masking.tsx), with a picture of it beside it too; a pasted image becomes an attachment.
    if (images.length === 0) {
      if (!masking.ready) return
      const pasted = lineFeeds(event.clipboardData.getData('text/plain'))
      if (pasted === '') return
      // The real text never reaches the field, nor so its draft: main masks it, and the masked text is put in. The
      // selection goes at once; what the person types meanwhile stays, after the paste.
      event.preventDefault()
      const element = event.currentTarget
      const { selectionStart: start, selectionEnd: end } = element
      // A long one waits in the review sheet, the selection with it: the sheet puts it in, or nothing.
      if (sessionId !== null && opensSheet(pasted, masking)) {
        setHeld({ text: pasted, ...keepPlace(key, start, end) })
        return
      }
      if (start !== end) {
        const before = readDraft(key)
        if (!typeInto(element, before, start, end, '')) placeCaret.current = start
        setText(before.slice(0, start) + before.slice(end))
      }
      const place = keepPlace(key, start)
      const into = files.attach(WAIT_FOR_PASTE)
      const put = (masked: string) => {
        const caretNow = field.current?.selectionStart ?? 0
        let typed = false
        const { start: from, end: to } = putAt(key, place, masked, (before, at, until, put) => {
          typed = typeInto(field.current, before, at, until, put)
        })
        const caret = caretNow >= from ? caretNow + to - from : caretNow
        // The field shows a typed text already: no later text of it takes this caret.
        if (typed) field.current?.setSelectionRange(caret, caret)
        else placeCaret.current = caret
        setAt(null)
      }
      void masking.paste(pasted).then(put).finally(into.end)
      return
    }
    event.preventDefault()
    void attachFiles(images, 'pasted')
  }

  /** A click inside a placeholder of the field opens its menu (variant A of the Masking prototype). */
  const onFieldClick = () => {
    readCaret()
    const element = field.current
    if (!masking.ready || element === null || element.selectionStart !== element.selectionEnd) return
    setPiece(pieceAt(element.value, element.selectionStart))
  }

  useImperativeHandle(ref, () => ({
    drop: (dropped) => {
      const refusal = dropRefusal(sessionId, readOnly)
      if (refusal !== null) {
        setError(refusal)
        return
      }
      // A drop of no files (a file promise, such as a photo dragged from Photos) changes nothing: an earlier error stays.
      if (dropped.length > 0) void attachFiles(dropped, 'dropped')
    },
  }))

  const canSend = !disabled && !sending && (text.trim() !== '' || chips.length > 0 || comments > 0)

  // The parts of the bar: a plain Session's two lines and a Product Session's one line hold the same controls.
  const attach = (
    <>
      <button type="button" className="w-composer__attach" aria-label="Attach files" title={readOnly ?? 'Attach files'} data-testid="input-attach" disabled={disabled} onClick={pick}>
        <PlusIcon />
      </button>
      {pickHere ? <input ref={chooser} type="file" multiple hidden tabIndex={-1} aria-hidden="true" data-testid="input-attach-file" onChange={chosen} /> : null}
    </>
  )
  const items = (shown: typeof composerItems) =>
    shown.map(({ id, Component }) => (
      <span key={id} className="w-composer__item" data-item={id}>
        <Component sessionId={sessionId} busy={busy} text={text} setText={edit} masking={masking} />
      </span>
    ))
  // Masking of the field: the shield sits on Send, over its corner, so the send group keeps its width (variant C of the
  // prototype; test/e2e/session-controls.spec.ts); Mask for a selection stands outside the group; the preview and a
  // masked piece's menu over the field.
  const withShield = (button: ReactNode) => (
    <span className="w-masking__on-send">
      {button}
      {sendItems.map(({ id, Component }) => (
        <span key={id} className="w-masking__badge" data-item={id}>
          <Component sessionId={sessionId} busy={busy} text={text} setText={edit} masking={masking} />
        </span>
      ))}
    </span>
  )
  const maskSelection = (
    <MaskSelection
      text={text}
      start={caret}
      end={caretEnd}
      masking={masking}
      update={(change) => {
        setText(change)
        setAt(null)
      }}
      onError={setError}
      hold={() => files.attach(WAIT_FOR_MASK).end}
    />
  )
  const boundary = <MaskingBoundary text={text} images={chips.some((chip) => chip.attachment.kind === 'image')} masking={masking} />
  const maskingPreview =
    preview === null ? null : (
      <div className="w-masking__preview" data-testid="masking-preview" aria-label="Preview for the model">
        <div className="w-masking__row">
          <span className="w-masking__heading">Preview for the model: the message goes so</span>
          <button type="button" className="w-masking__action" onClick={() => masking.setPreview(false)}>
            Back to the text
          </button>
        </div>
        <pre className="w-masking__preview-text w-mono" data-testid="masking-preview-text">
          {preview}
        </pre>
      </div>
    )
  const sheet =
    held === null || sessionId === null ? null : (
      <MaskingSheet
        key={held.text}
        sessionId={sessionId}
        paste={held}
        around={() => textAround(key, held)}
        masking={masking}
        onClose={() => {
          setHeld(null)
          field.current?.focus()
        }}
        onInsert={(inserted) => {
          setHeld(null)
          placeCaret.current = putAt(key, held, inserted).end
          setAt(null)
          field.current?.focus()
        }}
      />
    )
  const pieceMenu = openPiece === null ? null : <MaskedPieceMenu key={openPiece.placeholder} piece={openPiece} masking={masking} anchor={field} onClose={() => setPiece(null)} />
  const interruptButton = busy ? (
    <button type="button" className="w-session__button" data-testid="input-interrupt" {...writeAction(readOnly, onInterrupt)}>
      <StopIcon />
      Interrupt
    </button>
  ) : null
  // A Product Session's Send (worfy-polish ticket 133): a kit icon button with the key in its tooltip. An empty
  // field leaves it aria-disabled, not disabled, so the tooltip still shows (Tooltip kit); send() checks the field.
  const sendKey = shortcutLabel(SHORTCUTS.send)
  const productSendButton = (
    <Tooltip label={busy ? `Send (${sendKey}) — queued until the turn ends` : `Send (${sendKey})`} side="top">
      <Button
        variant="icon"
        className="w-composer__send-icon"
        aria-label="Send"
        aria-keyshortcuts={ariaKeys(SHORTCUTS.send)}
        aria-disabled={canSend ? undefined : true}
        data-testid="input-send"
        data-getting-started-target={nodeId === undefined ? undefined : 'send'}
        data-getting-started-node={nodeId}
        onClick={() => void send()}
        icon={<SendIcon />}
      />
    </Tooltip>
  )
  const sendButton = (
    <button
      type="button"
      className="w-composer__send"
      aria-label={busy ? 'Queue message' : 'Send message'}
      data-testid="input-send"
      data-getting-started-target={nodeId === undefined ? undefined : 'send'}
      data-getting-started-node={nodeId}
      disabled={!canSend}
      onClick={() => void send()}
    >
      <SendIcon />
    </button>
  )

  const gone = chips.flatMap(({ problem }) => (problem === undefined ? [] : [problem]))
  // The line of the previous message speaks of its files too.
  const problems = [doubted && error !== PREVIOUS_MAY_HAVE_BEEN_SENT ? MAY_HAVE_BEEN_SENT : null, queueLost ? QUEUE_MAY_BE_LOST : null, ...gone, error === GONE_NOT_SENT && gone.length === 0 ? null : error].filter((each) => each !== null)
  const errorLine =
    problems.length > 0 ? (
      <div className="w-composer__error" role="alert" data-testid="input-error">
        {problems.join('\n')}
        {unmasked === key && error !== null && isNotMasked(error) ? (
          <Button className="w-composer__as-is" data-testid="input-send-as-is" disabled={!canSend} title="Send the message without Masking: the model gets the text as it stands here" onClick={() => void send({ asIs: true })}>
            Send as is
          </Button>
        ) : null}
      </div>
    ) : null
  const apart = <ApartMessages draft={key} onPutBack={masking.putBack} />
  const attachments = chips.length > 0 ? <AttachmentChips chips={chips} onRemove={files.remove} onGone={files.gone} /> : null
  const fieldElement = (
    <textarea
      ref={field}
      className="w-composer__field"
      aria-label={`Message ${recipient}`}
      // A combobox while the slash menu is open (SlashMenu.tsx, SlashFieldProps); a textbox otherwise.
      {...slash.fieldProps}
      placeholder={readOnly ?? (disabled ? 'The Session is not running' : `Message ${recipient}`)}
      title={readOnly ?? undefined}
      rows={1}
      value={text}
      disabled={disabled}
      // A long paste in the review sheet (MaskingSheet.tsx) goes in place of the selection: the text waits for it.
      readOnly={held !== null}
      onChange={(event) => {
        edit(event.target.value)
        readCaret(event.target)
      }}
      onSelect={() => readCaret()}
      onKeyUp={() => readCaret()}
      onClick={onFieldClick}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
    />
  )

  // A Product Session's field, as the owner's prototype has it (worfy-product-session ticket 22): one line —
  // attaching, a one-line field in the UI font and Send; the buttons are as tall as the one-line field (ticket 133).
  if (product) {
    return (
      <div className="w-composer w-composer--product" data-testid="message-input" data-toast-keep-out="">
        {above}
        <CacheLine sessionId={sessionId} busy={busy} />
        <div className="w-composer__anchor">
          {slash.element}
          {attachments}
          {boundary}
          {maskingPreview}
          {pieceMenu}
          {sheet}
          <div className="w-composer__line" data-line="product">
            {attach}
            {items(productItems)}
            <div className="w-composer__box" data-disabled={disabled || undefined} data-testid="message-input-box">
              {fieldElement}
            </div>
            {maskSelection}
            <span className="w-composer__send-group" data-testid="input-send-group">
              {withShield(productSendButton)}
            </span>
          </div>
        </div>
        {errorLine}
        {apart}
      </div>
    )
  }

  return (
    <div className="w-composer" data-testid="message-input" data-toast-keep-out="">
      {above}
      <CacheLine sessionId={sessionId} busy={busy} />
      <div className="w-composer__anchor">
        {slash.element}
        {sheet}
        <div
          className="w-composer__box"
          data-disabled={disabled || undefined}
          data-testid="message-input-box"
        >
          {attachments}
          {boundary}
          {maskingPreview}
          {pieceMenu}
          {fieldElement}
          <div className="w-composer__bar">
            {/* The hint line: attach, the hints, the items that stand there (the MCP chip, the context meter, the queue) and Interrupt. */}
            <div className="w-composer__line" data-line="hint">
              {attach}
              <span className="w-composer__hint w-mono">{composerHint()}</span>
              <span className="w-composer__spacer" />
              {maskSelection}
              {items(hintItems)}
              {interruptButton}
            </div>
            {/* The controls line: the pickers and the other items from the left, the send group at the right. */}
            <div className="w-composer__line" data-line="controls">
              {items(controlItems)}
              <span className="w-composer__send-group" data-testid="input-send-group">
                <span className="w-composer__hint w-composer__send-hint" data-reserve={busy ? 'Return to send' : 'Return to queue'}>
                  <span>{busy ? 'Return to queue' : 'Return to send'}</span>
                </span>
                {withShield(sendButton)}
              </span>
            </div>
          </div>
        </div>
      </div>
      {errorLine}
      {apart}
    </div>
  )
}
