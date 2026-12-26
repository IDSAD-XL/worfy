import { useState } from 'react'
import { imageNodeDataSchema } from '../../../shared/ipc/canvas-images'
import type { ImageStatus } from '../../../shared/ipc/images'
import { windowMachine } from '../../ipc'
import { activeProject, useLinked, useProjects } from '../../projects/useProjects'
import { IMAGE_MIN_SIDE } from '../image-drop'
import { NodeResizeClamp } from '../NodeResizeClamp'
import { useLayoutOps } from '../useLayout'
import { useAskAgain } from './ask-again'
import type { CanvasNodeProps } from './index'
import { imageFailure, imageSrc, imagesOfLinkedMachine } from './image-url'
import './ImageNode.css'

// An image pasted or dropped on the Canvas (worfy-canvas ticket 23; ../overlays/ImageDrop.tsx).
// The card's width and height change freely and apart; the image inside never stretches: it is
// fitted into the card whole, centred (object-fit: contain), and the card's own background fills
// the rest. Its bytes are a file in the Project's data folder; the Layout keeps
// `data: { file, width, height, mime }` (src/shared/ipc/canvas-images.ts).
//
// On the Canvas of a Linked machine (worfy-canvas ticket 24) the image comes from that Machine over
// the link and is only shown: no resize handles, and the selection's Delete leaves it alone
// (deletableNodes, ../history.ts). An image that does not load says why, as main tells it
// (images.status): not there, too large, or the Linked machine did not answer.
//
// After a short drop of the link the window goes on without loading again (the epoch stays,
// src/main/link/remote-calls.ts), so an image that failed in it loads again here, when `linked.changed`
// tells that something of the link changed and the Machine is there (worfy-polish ticket 412). A Machine that was silent
// while the link held gives no such news: main asks it for the image again every SILENT_RETRY_MS (ticket 485).
// IMAGE_NODE_KIND of src/shared/ipc/canvas-images.ts; a literal, as the registry's files have it.
export const kind = 'image'
export const defaultWidth = 240
export const defaultHeight = 180
export const minimapColor = 'var(--border-strong)'

/** The text of the plate shown instead of an image that did not load, by what main says of it. */
const IMAGE_FAILURE_TEXT: Readonly<Record<ImageStatus, string>> = {
  ok: 'Image not available',
  missing: 'Image not available',
  'too-large': 'Image too large',
  unreachable: 'Image not available: the Linked machine is not reachable',
}

/** How long after a silent Machine's failure it is asked for the image again: as long as main waits for an answer over the link. */
const SILENT_RETRY_MS = 30_000

/** Fitted whole and centred, at any size of the card: never stretched. */
const FIT = { width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center' } as const

export default function ImageNode({ id, data, selected }: CanvasNodeProps) {
  const ops = useLayoutOps()
  const projectId = activeProject(useProjects())?.id
  const image = imageNodeDataSchema.safeParse(data.node.data)
  const src = image.success && projectId !== undefined ? imageSrc(projectId, image.data.file) : null
  const linked = useLinked()
  // The address a failed load was for, why it failed once main has told, and what the window knew of the link then:
  // a Node whose file changes tries again. `again`: main serves the image by now, so it loads once more.
  const [failed, setFailed] = useState<{ src: string; status: ImageStatus | 'again'; revision: number | undefined } | null>(null)
  // `ok` counts too: the second load may have failed as the link broke off again.
  const lostLink = failed !== null && (failed.status === 'unreachable' || failed.status === 'ok')
  const there = linked?.machines.some((each) => each.id === windowMachine() && each.online && each.sharing !== 'no') === true
  if (lostLink && failed.revision !== linked?.revision && there) setFailed(null)
  const plate = failed !== null && failed.src === src && failed.status !== 'again' ? failed.status : null
  // Silent, with the link held: its return is no news of the link.
  useAskAgain(plate === 'unreachable' && there ? src : null, SILENT_RETRY_MS, (status) => setFailed((current) => (status === 'ok' || current === null ? null : { ...current, status })))
  const shown = src !== null && plate === null
  const failure = IMAGE_FAILURE_TEXT[plate ?? 'missing']
  const onError = (address: string) => {
    // A Linked machine may be back between the failure and the question why; one more load per failure, so a broken image does not go on for ever.
    const once = imagesOfLinkedMachine() && !(failed?.src === address && failed.status === 'again')
    setFailed({ src: address, status: 'missing', revision: linked?.revision })
    void imageFailure(address).then((status) => setFailed((current) => (current?.src === address ? { ...current, status: status === 'ok' && once ? 'again' : status } : current)))
  }
  return (
    <div className="w-node-surface w-image" data-testid="image-node" data-node-id={id}>
      {imagesOfLinkedMachine() ? null : (
        <NodeResizeClamp
          isVisible={selected}
          minWidth={IMAGE_MIN_SIDE}
          minHeight={IMAGE_MIN_SIDE}
          onResizeEnd={(_event, { x, y, width, height }) => ops.apply({ op: 'resize', id, x, y, w: width, h: height })}
        />
      )}
      {shown ? (
        // eslint-disable-next-line jsx-a11y/img-redundant-alt -- "Image" is the kind of the Node (CONTEXT.md), not a word about the picture; the app knows nothing else about it.
        <img className="w-image__img" style={FIT} src={src} alt="Image" draggable={false} onError={() => onError(src)} />
      ) : (
        <div className="w-image__missing" role="img" aria-label={failure}>
          {failure}
        </div>
      )}
    </div>
  )
}
