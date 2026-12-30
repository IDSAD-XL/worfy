import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { invoke } from '../../ipc'
import { label } from '../../shortcuts/match'
import { failureReason } from '../../../shared/ipc/channels'
import { MAX_REQUEST_CHARS, REQUEST_CANCELLED } from '../../../shared/ipc/terminal-ai-request'
import { SHORTCUTS } from '../../../shared/shortcuts'
import { refusalHere } from '../../../shared/terminal-ai/limits-note'
import { focusIsNowhere } from './terminal-focus'
import { keepRequestDraft, readRequestDraft } from './terminal-request-draft'

// Command request of Terminal AI from the keyboard: ⌘I in a Terminal Node opens this small panel
// over its screen (the key and the state of the panel are in TerminalNode.tsx). The user writes
// what the command should do; Enter asks the model (the Machine of the Terminal asks, on its
// subscription), and the command lands in the line of the shell — it never runs, Enter in the
// terminal stays the user's. Esc closes the panel and gives the focus back to the terminal; so does
// the answer, unless the user went on to another field while it was asked for.
// While a command runs in the Terminal the panel says so and sends nothing. With the words goes the
// line typed in the shell as the Terminal reads it when Enter is pressed (terminal-line.ts).
//
// The words and the note live in a draft beside the panel too (terminal-request-draft.ts): a panel
// whose Node left the screen comes back with them. Its request is cancelled when it goes, and the
// panel that comes back says so.

const BUSY_TEXT = 'Terminal is busy'

interface TerminalAiRequestProps {
  projectId: string
  nodeId: string
  busy: boolean
  /** How far below the top of the screen the panel hangs, in CSS pixels: under its first row. Undefined — the place of TerminalNode.css. */
  top?: number | undefined
  /** The key of its draft (terminal-request-draft.ts). */
  draftKey: string
  /**
   * How many times the user pressed its key: each press takes the focus into the field. 0 for a panel
   * that came back with its Node, which leaves the focus where it is.
   */
  asked: number
  /** The line typed in the shell now. */
  line: () => string
  /** The panel is done: the answer is in the line, or the user closed it. `toTerminal`: the focus goes back to the terminal. */
  onClose: (toTerminal: boolean) => void
}

export default function TerminalAiRequest({ projectId, nodeId, busy, top, draftKey, asked, line, onClose }: TerminalAiRequestProps) {
  const [text, setText] = useState(() => readRequestDraft(draftKey)?.text ?? '')
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<string | null>(() => readRequestDraft(draftKey)?.message ?? null)
  const panel = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const pending = useRef(false)

  const say = (note: string | null) => {
    setMessage(note)
    keepRequestDraft(draftKey, { message: note })
  }

  useEffect(() => {
    if (asked > 0) field.current?.focus()
  }, [asked])
  // A panel that goes while its request waits (the Node off the screen or closed, the zsh gone) puts
  // nothing into the line; the one that comes back in its place says so.
  useEffect(
    () => () => {
      if (!pending.current) return
      pending.current = false
      void invoke('terminalAi.request.cancel', { projectId, nodeId })
      keepRequestDraft(draftKey, { message: REQUEST_CANCELLED })
    },
    [projectId, nodeId, draftKey],
  )

  const send = async () => {
    const words = text.trim()
    if (words === '' || sending) return
    if (busy) {
      say(BUSY_TEXT)
      return
    }
    setSending(true)
    say(null)
    pending.current = true
    const result = await invoke('terminalAi.request', { projectId, nodeId, text: words, line: line() })
    pending.current = false
    setSending(false)
    if (result.ok && result.value.ok) {
      // The user may have gone on to another field meanwhile: the focus stays there.
      onClose(focusIsNowhere(panel.current) || panel.current?.contains(document.activeElement) === true)
    } else if (panel.current !== null) {
      say(result.ok ? (result.value.ok ? null : refusalHere(result.value)) : failureReason('terminalAi.request', result.error))
    }
  }

  const close = () => {
    if (pending.current) void invoke('terminalAi.request.cancel', { projectId, nodeId })
    pending.current = false
    onClose(true)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void send()
    }
  }

  // The command that makes the Terminal busy is the one that cancelled the request: both are said.
  const note = busy ? (message === REQUEST_CANCELLED ? `${REQUEST_CANCELLED}. ${BUSY_TEXT}` : BUSY_TEXT) : sending ? 'Asking Claude…' : message
  const refused = busy || (!sending && message !== null)
  // The outer box has no height: the panel hangs from it over the screen (TerminalNode.css).
  return (
    <div className="w-terminal-request">
      <div
        ref={panel}
        className="w-terminal-request__panel nodrag nowheel nopan nokey"
        role="dialog"
        aria-label="Command request"
        data-testid="terminal-ai-request"
        style={top === undefined ? undefined : { top }}
      >
        <div className="w-terminal-request__row">
          <span className="w-terminal-request__key" aria-hidden="true">
            {label(SHORTCUTS.terminalRequest)}
          </span>
          <input
            ref={field}
            className="w-terminal-request__field"
            type="text"
            aria-label="Describe the command"
            placeholder="Describe the command, Enter to ask Claude"
            maxLength={MAX_REQUEST_CHARS}
            value={text}
            readOnly={sending}
            onChange={(event) => {
              setText(event.target.value)
              keepRequestDraft(draftKey, { text: event.target.value })
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div className={`w-terminal-request__note${refused ? ' w-terminal-request__note--refused' : ''}`} role="status" aria-live="polite">
          {note ?? 'The command goes into the line; it does not run. Esc closes.'}
        </div>
      </div>
    </div>
  )
}
