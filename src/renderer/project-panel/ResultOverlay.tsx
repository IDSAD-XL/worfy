// What a Result opened over the window shows (open-result.tsx, ResultOverlay): a screenshot, a clip playing, or a
// prototype in its viewer (worfy-results ticket 12) with «Open in the default program». Results and Library both hold
// one. A Linked machine's prototype (ticket 13) has no default program here: that button says «File is on <Machine>».
// A screenshot or a clip that does not come says why in its place, and shows once it is there (useResultFile,
// worfy-polish ticket 495).
import { useFileElsewhere } from '../machines/useFileElsewhere'
import { PrototypeViewer } from '../results/PrototypeViewer'
import { Dialog } from '../theme/kit/Dialog'
import type { ResultOverlay } from './open-result'
import { useResultFile } from './result-files'
import type { ResultsActions } from './results-actions'

export interface ResultOverlayViewProps {
  overlay: ResultOverlay
  projectId: string
  /** Where «Open in the default program» of a prototype's viewer leads. */
  actions: Pick<ResultsActions, 'openPrototype'>
  onClose: () => void
}

/**
 * A screenshot at full size, or a clip playing, muted, with its controls; one that did not load, the reason in its place.
 * One window of the kit all along, only its content changes: a new window would give the focus back to the page, not to
 * the tile that opened it. A click on it closes it; not one on the clip, which is the player's.
 */
function MediaOverlay({ overlay: { kind, src, name }, onClose }: { overlay: Extract<ResultOverlay, { kind: 'image' | 'clip' }>; onClose: () => void }) {
  const { failed, reason, onError } = useResultFile(true)
  const clip = kind === 'clip'
  const content = clip ? (
    <video className="w-image-overlay__image" src={src} controls muted autoPlay aria-label={name} data-testid="clip-overlay-video" onError={() => onError(src)} />
  ) : (
    <img className="w-image-overlay__image" src={src} alt={name} data-testid="image-overlay-image" onError={() => onError(src)} />
  )
  return (
    <Dialog open onClose={onClose} label={name} className="w-image-overlay" backdropClassName="w-image-overlay__backdrop" data-testid={clip ? 'clip-overlay' : 'image-overlay'} onClick={clip && !failed ? undefined : onClose}>
      {failed ? (
        <p className="w-results__overlay-failed" role="status" data-testid="result-overlay-failed">
          {reason ?? ''}
        </p>
      ) : (
        content
      )}
      <button type="button" className="w-image-overlay__close" aria-label="Close" data-testid="image-overlay-close" onClick={onClose}>
        ×
      </button>
    </Dialog>
  )
}

/** Draws `overlay` over the window. */
export function ResultOverlayView({ overlay, projectId, actions, onClose }: ResultOverlayViewProps) {
  const elsewhere = useFileElsewhere()
  switch (overlay.kind) {
    case 'clip':
    case 'image':
      return <MediaOverlay overlay={overlay} onClose={onClose} />
    case 'prototype': {
      const { machine } = overlay
      return (
        <PrototypeViewer
          projectId={projectId}
          topic={overlay.topic}
          file={overlay.file}
          name={overlay.name}
          machine={machine}
          onClose={onClose}
          onOpenOutside={() => (machine === null ? actions.openPrototype(overlay.path) : elsewhere.show())}
        />
      )
    }
  }
}
