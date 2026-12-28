// Prepare (worfy-assistant ticket 14; stories 21 and 22; ADR-0114, boundary 3): the exact text of the Session the Assistant
// — or worfy, for the fix of a red main branch — would start, shown before anything starts. The user may edit it; the
// Session starts only on Start, with exactly the text in the window.
//
// Over an edited text Esc and Cancel ask first (projects/useDiscardQuestion.ts; worfy-polish ticket 400) and a press beside
// the window does not close it; the text as it came is closed at once. While the Session starts nothing closes the window:
// a refused start leaves the text in it.
import { useContext, useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { DiscardQuestion } from '../projects/DiscardQuestion'
import { useDiscardQuestion } from '../projects/useDiscardQuestion'
import { Button } from '../theme/Button'
import { Dialog } from '../theme/kit/Dialog'
import { canvasOf, HomeContext, machineNameOf } from './home'
import { Icon, Spark } from './icons'
import { startPrepared, useAssistant, type PrepareRequest } from './useAssistant'

/** The text as a text box gives it back: a line of a text from outside may end with \r\n. */
const boxText = (text: string): string => text.replace(/\r\n?/g, '\n')

export function PrepareDialog(): ReactElement | null {
  const request = useAssistant((state) => state.prepare)
  // A new request is a new window: its text, not the edit of the one before.
  const [opened, setOpened] = useState(0)
  const [shown, setShown] = useState(request)
  if (shown !== request) {
    setShown(request)
    setOpened(opened + 1)
  }
  return request === null ? null : <PrepareWindow key={opened} request={request} />
}

function PrepareWindow({ request }: { request: PrepareRequest }): ReactElement {
  const home = useContext(HomeContext)
  // As the window opened: a pair that ends meanwhile leaves no name of the other Machine.
  const [{ canvas, machine }] = useState(() => ({ canvas: canvasOf(request.projectId, home), machine: machineNameOf(request.projectId, home) }))
  const [text, setText] = useState(request.text)
  const [editing, setEditing] = useState(false)
  const [starting, setStarting] = useState(false)
  /** A Session was made, and its text may not be in it: the text stays to be copied, and nothing starts a second one. */
  const [made, setMade] = useState(false)
  const titleId = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (editing) box.current?.focus()
  }, [editing])
  const done = () => useAssistant.setState({ prepare: null })
  const edited = boxText(text) !== boxText(request.text)
  const { asking, close: closeOrAsk, keep, answerByEdit, cancelButton } = useDiscardQuestion({ edited, onClose: done })
  const close = () => {
    if (!starting) closeOrAsk()
  }
  const start = () => {
    if (text.trim() === '' || starting || made) return
    setStarting(true)
    void startPrepared(request, text, machine).then((outcome) => {
      if (outcome === 'started') return done()
      setStarting(false)
      setMade(outcome === 'textless')
    })
  }
  return (
    <Dialog open onClose={close} closeOnBackdrop={!edited} labelledBy={titleId} className="w-asst-prepare" backdropTestId="assistant-prepare-backdrop" data-testid="assistant-prepare">
      <div className="w-asst-prepare__head">
        <span className="w-asst-avatar">
          <Spark />
        </span>
        <div className="w-asst-prepare__title">
          <h3 id={titleId}>Prepare a Session</h3>
          <p>
            {request.by === 'assistant' ? 'Assistant' : 'worfy'} wrote this from “{request.title}”. Read it before you start.
          </p>
        </div>
      </div>
      <div className="w-asst-prepare__facts">
        <span>Project</span>
        <span>Where</span>
        <span>Agent</span>
        <b className="w-mono">{request.projectName ?? request.projectId}</b>
        <b>New Session on {canvas}</b>
        <b>Claude Code</b>
      </div>
      <div className="w-asst-prepare__exact-head">
        <Icon name="doc" size={12} />
        The exact text the Session starts with
        <span className="w-asst-prepare__gap" />
        {editing ? null : (
          <button type="button" className="w-asst-button w-asst-button--ghost" onClick={() => setEditing(true)}>
            Edit
          </button>
        )}
      </div>
      <div className="w-asst-prepare__exact">
        {editing ? (
          <textarea
            ref={box}
            aria-label="The exact text of the Session"
            value={text}
            // What is typed after Start would not reach the Session.
            readOnly={starting}
            onChange={(event) => {
              answerByEdit()
              setText(event.target.value)
            }}
          />
        ) : (
          <pre data-testid="assistant-prepare-text">{text}</pre>
        )}
        <div className="w-asst-prepare__tag">
          <Icon name="lock" size={12} />
          Text from outside is quoted as data, with its source and author.
        </div>
      </div>
      <div className="w-asst-prepare__foot">
        {asking ? (
          <DiscardQuestion onKeep={keep} onDiscard={done} Answer={Button} />
        ) : (
          <>
            <span className="w-asst-prepare__hint">
              {made ? (
                `The Session is on ${canvas}. Check it, and send this text there if it has none.`
              ) : (
                <>
                  Nothing starts until you press Start.
                  <br />
                  The Session gets exactly this text.
                </>
              )}
            </span>
            <Button ref={cancelButton} aria-disabled={starting} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" icon={<Icon name="term" />} disabled={text.trim() === '' || starting || made} onClick={start}>
              Start Session
            </Button>
          </>
        )}
      </div>
    </Dialog>
  )
}
