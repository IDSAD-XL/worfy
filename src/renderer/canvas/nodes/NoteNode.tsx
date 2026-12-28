import { useCallback, useEffect, useRef, useState } from 'react'
import type { CanvasNodeProps } from './index'
import { windowMachine } from '../../ipc'
import { writeAction } from '../../projects/read-only'
import { followedNow, useReadOnly } from '../../projects/useProjects'
import { withReturned } from '../../session/drafts'
import { Button } from '../../theme/Button'
import { Chip } from '../../theme/Chip'
import { hintProps } from '../../theme/kit/hint'
import { NodeResizeClamp } from '../NodeResizeClamp'
import { NODE_HEADER } from '../node-header'
import { useLayoutOps } from '../useLayout'
import { changedElsewhere, keepUnsaved, newWrite, noteKey, noteSaved, resendUnsaved, taken, textData, toldSaved, unsavedNote, useUnsavedNote, whyUnsaved, type UnsavedNote } from './note-unsaved'

// A plain text note. It is the debug Node type: a double click on an empty spot of the Canvas
// creates one, and tests use it to exercise the Layout.
export const kind = 'note'
export const defaultWidth = 220
export const defaultHeight = 120
export const minimapColor = 'var(--border-strong)'

/** How long typing must pause before the text is sent to main. */
export const NOTE_SEND_DELAY_MS = 200

/** With this many sends unanswered the next one waits for an answer: each names the texts of those before it. */
const UNANSWERED_MAX = 2

/** The line of a note whose text someone else changed while the one typed here was not saved. */
function Elsewhere({ readOnly, keepBoth }: { readOnly: string | null; keepBoth: () => void }) {
  return (
    <div className="w-note__elsewhere" data-testid="note-elsewhere">
      <span>Changed elsewhere</span>
      <Button variant="link" className="nodrag" {...writeAction(readOnly, keepBoth, 'Put the other text above yours and save both')}>
        Keep both
      </Button>
    </div>
  )
}

export default function NoteNode({ id, data, selected }: CanvasNodeProps) {
  const ops = useLayoutOps()
  // On a read-only screen (worfy-link ticket 25) the note can be read, not edited.
  const readOnly = useReadOnly()
  const text = typeof data.node.data.text === 'string' ? data.node.data.text : ''
  const textarea = useRef<HTMLTextAreaElement>(null)
  // What was typed and not yet sent to main; undefined when main has everything.
  const unsent = useRef<string | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Sends main has not answered yet. An answer to an earlier send can arrive after newer typing
  // went out, and its text is older than what the textarea shows.
  const inFlight = useRef(0)
  // Bumped when a send is answered: what waited for an answer goes then, and after the last one the
  // text from main that was held back while sends were on their way is taken.
  const [settled, setSettled] = useState(0)
  // The text main did not take (note-unsaved.ts): it stays in the textarea in place of main's.
  const projectId = ops.projectId ?? ''
  const key = noteKey(projectId, id)
  const kept = useUnsavedNote(key)
  // What was typed last, and the texts main may have that it was typed over: main's own and those sent since.
  const last = useRef('')
  const known = useRef<readonly string[]>([text])
  // The text sent last, with the id of its write.
  const sent = useRef<{ text: string; write: string | undefined } | undefined>(undefined)
  // The text main last told of, also while the textarea keeps what is typed.
  const told = useRef(text)

  /** What was typed last, as the text main is not known to have. */
  const unsavedNow = useCallback((): UnsavedNote => ({ text: last.current, known: [...known.current], write: sent.current?.text === last.current ? sent.current.write : undefined }), [])

  const send = useCallback((leaving = false) => {
    clearTimeout(timer.current)
    timer.current = undefined
    const value = unsent.current
    unsent.current = undefined
    if (value === undefined) return
    const before = unsavedNote(key)
    // Someone else may have changed the note unseen while its Machine was away: the resend reads it first.
    if (before !== undefined || !followedNow()) {
      keepUnsaved(key, { ...before, text: value, known: [...(before?.known ?? known.current)], write: undefined })
      return
    }
    if (inFlight.current >= UNANSWERED_MAX && !leaving) {
      unsent.current = value
      return
    }
    const textOver = [...known.current]
    known.current = [...textOver, value]
    const write = newWrite()
    sent.current = { text: value, write }
    inFlight.current += 1
    void ops
      .apply({ op: 'patchData', id, data: textData(value, write), textOver }, undefined, { said: true })
      .catch((error: unknown) => String(error))
      .then((refusal) => {
        inFlight.current -= 1
        if (typeof refusal === 'string') keepUnsaved(key, { ...unsavedNow(), reason: refusal })
        else {
          // What main had before it is gone. Of a text sent twice the answer may be to the first.
          known.current = known.current.slice(Math.max(0, known.current.indexOf(value)))
          noteSaved(key, value)
        }
        setSettled((count) => count + 1)
      })
  }, [ops, id, key, unsavedNow])

  // Typing that is still in its pause has a timer of its own.
  useEffect(() => {
    if (timer.current === undefined) send()
  }, [settled, send])

  // A change that arrives from main replaces the text, unless the user has typed something that
  // is not sent yet or a send is still unanswered; then it waits until the last send is answered.
  // The textarea is not remounted, so an echo of what was typed keeps the focus and the caret.
  // A text main did not take stays until it is saved.
  useEffect(() => {
    told.current = text
    if (kept !== undefined && (toldSaved(kept, text) || taken(kept, data.node))) {
      // main has it after all, or had it before someone else changed the note: the answer alone was lost. What is typed
      // meanwhile was typed over it, not over their text.
      known.current = [kept.text]
      noteSaved(key, kept.text)
      return
    }
    // What the resend sent counts for what is typed meanwhile.
    if (kept !== undefined) known.current = kept.known
    const element = textarea.current
    if (!element || unsent.current !== undefined || inFlight.current !== 0) return
    if (kept === undefined) known.current = [text]
    const shown = kept?.text ?? text
    if (element.value !== shown) element.value = shown
  }, [text, settled, kept, key, data.node])

  // Typing is sent after a short pause, on blur, and when the window goes away: quitting the app
  // with the focus still in the note fires no blur, and main saves only what it has received.
  useEffect(() => {
    const leave = () => {
      send(true)
      // Nobody would be left to hear a refusal: the link may be broken without worfy knowing yet, or someone else changed
      // the note while this was typed.
      if (inFlight.current > 0 && (windowMachine() !== null || !known.current.includes(told.current))) keepUnsaved(key, unsavedNow())
    }
    window.addEventListener('beforeunload', leave)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      window.removeEventListener('pagehide', leave)
      send(true)
    }
  }, [send, key, unsavedNow])

  const elsewhere = kept !== undefined && changedElsewhere(kept, text)
  const keepBoth = () => {
    // What was typed last counts too.
    send()
    const mine = unsavedNote(key)
    const element = textarea.current
    if (mine === undefined || element === null) return
    const both = withReturned(text, mine.text)
    // At once, not when main has answered: what is typed next, and a refusal still on its way, go by the two texts.
    last.current = both
    const above = both.length - mine.text.length
    const { selectionStart, selectionEnd } = element
    element.value = both
    element.setSelectionRange(above + selectionStart, above + selectionEnd)
    keepUnsaved(key, { text: both, known: [text] })
    void resendUnsaved(projectId)
  }

  return (
    <div className="w-node-surface w-note" data-testid="note-node" data-node-id={id}>
      <NodeResizeClamp
        isVisible={selected}
        minWidth={120}
        minHeight={64}
        onResizeEnd={(_event, { x, y, width, height }) => ops.apply({ op: 'resize', id, x, y, w: width, h: height })}
      />
      <div className="w-note__header" {...NODE_HEADER}>
        <span>Note</span>
        {kept !== undefined ? (
          <Chip variant="blocked" label="Not saved" className="w-note__unsaved" role="status" data-testid="note-unsaved" {...hintProps(elsewhere ? 'The note was changed elsewhere meanwhile' : whyUnsaved(kept))} />
        ) : null}
      </div>
      {elsewhere ? (
        <Elsewhere readOnly={readOnly} keepBoth={keepBoth} />
      ) : null}
      <textarea
        ref={textarea}
        className="w-note__text nodrag nowheel"
        aria-label="Note text"
        placeholder={readOnly === null ? 'Write a note…' : ''}
        readOnly={readOnly !== null}
        title={readOnly ?? undefined}
        defaultValue={kept?.text ?? text}
        onChange={(event) => {
          unsent.current = last.current = event.target.value
          clearTimeout(timer.current)
          timer.current = setTimeout(send, NOTE_SEND_DELAY_MS)
        }}
        onBlur={() => send()}
      />
    </div>
  )
}
