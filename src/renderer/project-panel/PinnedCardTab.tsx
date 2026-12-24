// The tab Pinned Card of the Project panel (worfy-results ticket 09; ADR-0120, points 6 and 7; the spec's adviser
// decision «Pinned Card»): the one Card the Project pins, live beside the conversation. The same iframe as a Card Node on
// the Canvas — useCard, frameUrl and CARD_SANDBOX of canvas/nodes/card-frame.ts — held in an element marked
// `data-card-id`, so the window's Card API bridge (canvas/overlays/CardBridge.tsx) answers it as it answers a Node, with
// the same rights. The Card's Nodes on the Canvas do not change. Unpin takes the tab away; a window of a Linked machine
// shows the Card but does not unpin, and says why.
import { useState } from 'react'
import { CARD_SANDBOX, frameUrl, useCard, useFrameReloads } from '../canvas/nodes/card-frame'
import { windowMachine } from '../ipc'
import { pinRefusal, setPinnedCard } from './pinned-card'

/**
 * Pin of a Card's details (Results, and Library that opens Cards the same way, open-result.tsx): pins the Card in place
 * of the one pinned before and opens the tab Pinned Card. A window of a Linked machine gets it inactive, with the reason.
 */
export function PinAction({ projectId, cardId }: PinnedCardTabProps) {
  const [failed, setFailed] = useState<string | null>(null)
  const refusal = pinRefusal()
  const pin = () => {
    setFailed(null)
    void setPinnedCard(projectId, cardId).then((reason) => {
      if (reason !== undefined) setFailed(reason)
    })
  }
  return (
    <>
      <div className="w-in-work__actions">
        <button type="button" className="w-link w-in-work__action" disabled={refusal !== null} onClick={pin}>
          Pin
        </button>
      </div>
      {refusal === null && failed === null ? null : (
        <p className="w-in-work__gone" role="status" data-testid="pin-refused">
          {refusal ?? failed}
        </p>
      )}
    </>
  )
}

export interface PinnedCardTabProps {
  projectId: string
  cardId: string
}

export function PinnedCardTab({ projectId, cardId }: PinnedCardTabProps) {
  const { info, error } = useCard(projectId, cardId)
  const [failed, setFailed] = useState<string | null>(null)
  const refusal = pinRefusal()
  const { reloads, frameRef } = useFrameReloads()
  const title = info?.title ?? 'Card'
  const src = info === undefined ? null : frameUrl(info.url, windowMachine())

  let body
  if (error !== undefined) body = <p className="w-pinned-card__message">{error}</p>
  else if (info === undefined) body = null
  else if (src === null) body = <p className="w-pinned-card__message">{`"${info.url}" is not the address of a Card`}</p>
  else if (!info.exists)
    body = (
      <p className="w-pinned-card__message" data-testid="pinned-card-missing">
        Card files missing
      </p>
    )
  else
    body = (
      <iframe
        // A new frame for every revision and reload, as on the Canvas: reloading means a fresh document from the protocol.
        key={`${src}#${info.revision}#${reloads}`}
        ref={frameRef}
        className="w-pinned-card__frame"
        src={src}
        sandbox={CARD_SANDBOX}
        referrerPolicy="no-referrer"
        title={title}
        data-testid="pinned-card-frame"
        data-revision={info.revision}
      />
    )

  const unpin = () => {
    setFailed(null)
    void setPinnedCard(projectId, null).then((reason) => {
      if (reason !== undefined) setFailed(reason)
    })
  }

  return (
    <div className="w-pinned-card" data-testid="pinned-card" data-card-id={cardId}>
      <div className="w-pinned-card__head">
        <h2 className="w-pinned-card__title" title={title}>
          {title}
        </h2>
        <button type="button" className="w-link w-in-work__action" disabled={refusal !== null} onClick={unpin}>
          Unpin
        </button>
      </div>
      {refusal === null && failed === null ? null : (
        <p className="w-in-work__gone" role="status" data-testid="pinned-card-refused">
          {refusal ?? failed}
        </p>
      )}
      <div className="w-pinned-card__body">{body}</div>
    </div>
  )
}
