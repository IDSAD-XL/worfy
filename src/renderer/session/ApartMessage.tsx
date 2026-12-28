import { MAY_HAVE_BEEN_SENT } from '../../shared/ipc/linked'
import { Button } from '../theme/Button'
import type { InputMasking } from './composer/masking-input'
import { hasRoom, mayJoin, putApartBack, readDraftMasking, useApart, useAttachments, useDraft, useMayBeSent, whereBack } from './drafts'

// The messages that were not sent and wait beside their field (worfy-polish ticket 377; drafts.ts, whereBack): the
// message or the text typed meanwhile is a command, which goes alone. They stand under the reason, in the Session view and
// on a Session Node, each in a frame of its own, until «Put back» takes one into the field. While that one and the text in
// the field may not join, or the field has no room for it, the button is off and its tooltip says why.

const GOES_ALONE = 'A command goes alone: send what is in the field first, or clear it'
const NO_ROOM = 'No room for it in the field: send or remove what is there first'

export interface ApartMessagesProps {
  /** The key of the field's draft. */
  draft: string
  /** Joins its Masking choices to the field's; none on the Canvas, whose field has no Masking. */
  onPutBack?: InputMasking['putBack']
  /** On a Node: the smaller text, and the Node's own inset. */
  compact?: boolean
}

/** Nothing while no message waits. */
export function ApartMessages({ compact = false, ...rest }: ApartMessagesProps) {
  const keys = useApart(rest.draft)
  if (keys.length === 0) return null
  return (
    <div className="w-aparts" data-compact={compact || undefined}>
      {keys.map((key) => (
        <ApartMessage key={key} from={key} {...rest} />
      ))}
    </div>
  )
}

/** The message that waits under the key `from`. */
function ApartMessage({ from: key, draft, onPutBack }: ApartMessagesProps & { from: string }) {
  const [text] = useDraft(key)
  const { chips } = useAttachments(key)
  const doubted = useMayBeSent(key)
  const [typed] = useDraft(draft)
  // For a render of its own: a file less in the field makes room.
  useAttachments(draft)
  const refusal = !mayJoin(text, typed) ? GOES_ALONE : !hasRoom(draft, text, chips) ? NO_ROOM : undefined
  const putBack = () => {
    onPutBack?.(readDraftMasking(key), { ...whereBack(draft, text, false), files: chips.length > 0 })
    putApartBack(key)
  }
  const names = chips.map(({ attachment }) => attachment.name).join(', ')
  const why = doubted ? MAY_HAVE_BEEN_SENT : 'Not sent'
  return (
    <div className="w-apart" role="group" aria-label="Message not sent" data-testid="apart-message">
      <div className="w-apart__body">
        <span className="w-apart__why" title={why} data-testid="apart-message-why">
          {why}
        </span>
        {text === '' ? null : (
          <span className="w-apart__line" title={text} data-testid="apart-message-text">
            {text}
          </span>
        )}
        {names === '' ? null : (
          <span className="w-apart__line w-apart__files" title={names} data-testid="apart-message-files">
            {names}
          </span>
        )}
      </div>
      <Button className="w-apart__back" aria-disabled={refusal === undefined ? undefined : true} title={refusal} data-testid="apart-message-back" onClick={putBack}>
        Put back
      </Button>
    </div>
  )
}
