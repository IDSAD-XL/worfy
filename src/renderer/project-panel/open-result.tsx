// Opening a Result where it belongs (worfy-results ticket 05; ADR-0120, point 4; the spec's adviser decision on opening):
// a Card — its details in place of the sections of the tab Work, «← Work» back, with its picture, Open on Canvas and Pin
// (ticket 09); a
// screenshot — over the window, in worfy's theme; a clip — playing over the window; a prototype — inside worfy, in the
// prototype viewer over the window (ticket 12), whose second button opens it in the default program, main asking
// first; a Code story — its Story view. In a Linked machine's window a file that opens only on its own Machine says
// «File is on <Machine>» (machines/useFileElsewhere.ts). The one way a tile of Results opens, and the one Library and
// the line of Code stories (ticket 06) take.
import type { Result } from '../../shared/results/result'
import { prototypeOf } from '../../shared/results/rules'
import { evidenceFileAt } from '../../shared/workflow/evidence'
import { CardDetail } from './ResultPicture'
import { PinAction } from './PinnedCardTab'
import type { ResultsActions } from './results-actions'
import { DARK_THEME } from './results-tiles'
import type { WorkDetail } from './work-sections'

/**
 * What is open over the window (ResultOverlay.tsx draws it): a screenshot, a clip, or a prototype in its viewer — its
 * topic and file, and its path for «Open in the default program».
 */
export type ResultOverlay =
  | { kind: 'image' | 'clip'; src: string; name: string }
  | { kind: 'prototype'; topic: string; file: string; path: string; name: string }

export interface OpenResultContext {
  projectId: string
  now: number
  actions: ResultsActions
  /** The window shows a Linked machine, and the toast that says a file is on it (useFileElsewhere). */
  elsewhere: { elsewhere: boolean; show: () => void }
  openDetail: (detail: WorkDetail) => void
  /** Shows a screenshot, a clip or a prototype's viewer over the window. */
  showOverlay: (overlay: ResultOverlay) => void
}

const darkNow = (): boolean => typeof matchMedia === 'function' && matchMedia(DARK_THEME).matches

/** Opens `result` where it belongs. */
export function openResult(result: Result, context: OpenResultContext): void {
  const { projectId, actions, elsewhere } = context
  const { image } = result
  switch (result.open.kind) {
    case 'card':
      // Pin under the details (worfy-results ticket 09): the Card becomes the tab Pinned Card of the panel.
      context.openDetail({
        title: result.title,
        body: (
          <>
            <CardDetail projectId={projectId} result={result} now={context.now} actions={actions} />
            <PinAction projectId={projectId} cardId={result.open.cardId} />
          </>
        ),
      })
      return
    case 'file': {
      if (elsewhere.elsewhere) {
        elsewhere.show()
        return
      }
      const prototype = prototypeOf(result)
      if (prototype === null) actions.openPrototype(result.open.path)
      else context.showOverlay({ kind: 'prototype', ...prototype, path: result.open.path, name: result.title })
      return
    }
    case 'evidence': {
      if (image.status !== 'evidence') {
        elsewhere.show()
        return
      }
      const path = result.kind === 'screenshot' && image.darkPath !== null && darkNow() ? image.darkPath : image.path
      const src = evidenceFileAt(projectId, path, image.commit)
      if (src !== null) context.showOverlay({ kind: result.kind === 'clip' ? 'clip' : 'image', src, name: result.title })
      return
    }
    case 'story':
      actions.openStoryFile(result.open.path)
      return
    case 'saved-story':
      actions.openSavedStory(result.open.key)
  }
}
