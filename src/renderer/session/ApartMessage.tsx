import { MAY_HAVE_BEEN_SENT } from '../../shared/ipc/linked'
import { Button } from '../theme/Button'
import type { InputMasking } from './composer/masking-input'
import { apartOf, mayJoin, putApartBack, readDraftMasking, useAttachments, useDraft, useMayBeSent, whereBack } from './drafts'

// The message that was not sent and waits beside its field (worfy-polish ticket 377; drafts.ts, whereBack): one of the
// two texts is a command, which goes alone. It stands under the reason, in the Session view and on a Session Node, until
// «Put back» takes it into the field. While the two still may not join, the button is off and its tooltip says why.

const GOES_ALONE = 'A command goes alone: send what is in the field first, or clear it'

export interface ApartMessageProps {
  /** The key of the field's draft. */
  draft: string
  /** What parts two texts in a field of one line; none: an empty line. */
  between?: string
  /** Joins its Masking choices to the field's; none on the Canvas, whose field has no Masking. */
  onPutBack?: InputMasking['putBack']
  /** On a Node: the smaller text, and the Node's own inset. */
  compact?: boolean
}

/** Nothing while no message waits. */
export function ApartMessage({ draft, between, onPutBack, compact = false }: ApartMessageProps) {
  const key = apartOf(draft)
  const [text] = useDraft(key)
  const { chips } = useAttachments(key)
  const doubted = useMayBeSent(key)
  const [typed] = useDraft(draft)
  if (text === '' && chips.length === 0) return null
  const joins = mayJoin(text, typed)
  const putBack = () => {
    onPutBack?.(readDraftMasking(key), { ...whereBack(draft, text, false), files: chips.length > 0 })
    putApartBack(draft, between)
  }
  const names = chips.map(({ attachment }) => attachment.name).join(', ')
  return (
    <div className="w-apart" role="group" aria-label="Message not sent" data-compact={compact || undefined} data-testid="apart-message">
      <div className="w-apart__body">
        <span className="w-apart__why" data-testid="apart-message-why">
          {doubted ? MAY_HAVE_BEEN_SENT : 'Not sent'}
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
      <Button className="w-apart__back" aria-disabled={joins ? undefined : true} title={joins ? undefined : GOES_ALONE} data-testid="apart-message-back" onClick={putBack}>
        Put back
      </Button>
    </div>
  )
}
