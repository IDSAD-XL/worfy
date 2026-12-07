// Opening a Result where it belongs (worfy-results ticket 05; ADR-0120, point 4; the spec's adviser decision on opening):
// a Card — its details in place of the sections of the tab Work, «← Work» back, with its picture, Open on Canvas and Pin
// (ticket 09); a
// screenshot — over the window, in worfy's theme; a clip — playing over the window; a prototype — inside worfy, in the
// prototype viewer over the window (ticket 12), whose second button opens it in the default program, main asking
// first; a Code story — its Story view. In a Linked machine's window (ticket 13) a screenshot, a clip and a prototype
// come from that Machine and open as here — the prototype in this Machine's viewer — and a file that opens only on its
// own Machine says «File is on <Machine>» (machines/useFileElsewhere.ts), as everything does when the worfy there is
// older and sends no pictures. The one way a tile of Results opens, and the one Library and the line of Code stories
// (ticket 06) take.
import { resultFileUrl } from '../../shared/images'
import type { Result } from '../../shared/results/result'
import { prototypeOf } from '../../shared/results/rules'
import { evidenceFileAt } from '../../shared/workflow/evidence'
import { windowMachine } from '../ipc'
import { CardDetail } from './ResultPicture'
import { PinAction } from './PinnedCardTab'
import { linkedMachineLabel } from './result-files'
import type { ResultsActions } from './results-actions'
import { DARK_THEME } from './results-tiles'
import type { WorkDetail } from './work-sections'

/**
 * What is open over the window (ResultOverlay.tsx draws it): a screenshot, a clip, or a prototype in its viewer — its
 * topic and file, and its path for «Open in the default program».
 */
export type ResultOverlay =
  | { kind: 'image' | 'clip'; src: string; name: string }
  /** `machine` — the Linked machine whose Project's prototype it is (ticket 13); null — this Machine's. */
  | { kind: 'prototype'; topic: string; file: string; path: string; name: string; machine: string | null }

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

/** A Result of a Linked machine whose worfy is older than ticket 13: its list holds no pictures (`other-machine`). */
const olderMachine = (result: Result): boolean => result.image.status === 'none' && result.image.reason === 'other-machine'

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
      const prototype = prototypeOf(result)
      // A Linked machine's prototype opens in this Machine's viewer, fetched from that Machine (ticket 13); unless the
      // worfy there is older and sends no pictures — then it does not know `results.file` either.
      const machine = windowMachine()
      if (elsewhere.elsewhere && (prototype === null || machine === null || olderMachine(result))) {
        elsewhere.show()
        return
      }
      if (prototype === null) actions.openPrototype(result.open.path)
      else context.showOverlay({ kind: 'prototype', ...prototype, path: result.open.path, name: result.title, machine })
      return
    }
    case 'evidence': {
      const label = linkedMachineLabel()
      if (image.status !== 'evidence' || label === undefined) {
        elsewhere.show()
        return
      }
      const dark = result.kind === 'screenshot' && image.darkPath !== null && darkNow()
      const path = dark ? image.darkPath! : image.path
      // A Linked machine's file comes from it, by the Result (ticket 13, result-files.ts).
      const src = label === null ? evidenceFileAt(projectId, path, image.commit) : resultFileUrl(projectId, result.id, dark ? 'dark' : 'light', label, image.commit ?? result.at)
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
