// What a Result opened over the window shows (open-result.tsx, ResultOverlay): a screenshot, a clip playing, or a
// prototype in its viewer (worfy-results ticket 12) with «Open in the default program». Results and Library both hold
// one.
import { ClipOverlay } from '../canvas/nodes/EvidencePreview'
import { PrototypeViewer } from '../results/PrototypeViewer'
import { ImageOverlay } from '../session/MessageAttachments'
import type { ResultOverlay } from './open-result'
import type { ResultsActions } from './results-actions'

export interface ResultOverlayViewProps {
  overlay: ResultOverlay
  projectId: string
  /** Where «Open in the default program» of a prototype's viewer leads. */
  actions: Pick<ResultsActions, 'openPrototype'>
  onClose: () => void
}

/** Draws `overlay` over the window. */
export function ResultOverlayView({ overlay, projectId, actions, onClose }: ResultOverlayViewProps) {
  switch (overlay.kind) {
    case 'clip':
      return <ClipOverlay src={overlay.src} name={overlay.name} onClose={onClose} />
    case 'image':
      return <ImageOverlay src={overlay.src} name={overlay.name} onClose={onClose} />
    case 'prototype':
      return <PrototypeViewer projectId={projectId} topic={overlay.topic} file={overlay.file} name={overlay.name} onClose={onClose} onOpenOutside={() => actions.openPrototype(overlay.path)} />
  }
}
