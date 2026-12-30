// Where a tile of Results leads (worfy-results ticket 05; ADR-0120, point 4; the spec's adviser decision on opening),
// the ways that leave the panel: a Card's Node on the Canvas (Open on Canvas of its details), a prototype in the
// default program — «Open in the default program» of its viewer; main asks first, as for any `.html`
// (src/main/ipc/shell.ts) — and a Code story in its Story view. A Card's details, a screenshot over the window, a clip
// playing over it and a prototype's viewer (ticket 12) are the panel's own (open-result.tsx).
// Nothing here writes to the workflow (ADR-0002): only views open.
import { shownReason } from '../../shared/ipc/channels'
import type { LayoutNode } from '../../shared/layout/types'
import { shownOnCanvas } from '../../shared/layout/derived'
import { showNode } from '../canvas/show-node'
import { currentLayout } from '../canvas/useLayout'
import { focusCanvasNode } from '../find/canvas-requests'
import { invoke } from '../ipc'
import { setView } from '../session/navigation'
import { openMadeStory, openStoryFile } from '../stories/open'
import { settleToast, showToast } from '../toast/toasts'

/** What a tile and a Card's details lead to; the section's own by default (resultsActions), a test's in a test. */
export interface ResultsActions {
  /** Shows the Canvas centered on the Card's Node; false when no Node of the Canvas shows that Card. */
  openCardOnCanvas: (cardId: string) => boolean
  /** Opens a prototype file, as `shell.openInEditor` takes it, in the default program. */
  openPrototype: (path: string) => void
  /** Opens a Code story committed with the Tickets, by its file below the Tickets root. */
  openStoryFile: (path: string) => void
  /** Opens a Code story made by the button, by its key. */
  openSavedStory: (key: string) => void
}

/** The Card a Node of kind `card` shows: `data.cardId` when it is set, otherwise the Node's own id (CardNode.tsx). */
const cardOf = (node: LayoutNode): string => (typeof node.data.cardId === 'string' ? node.data.cardId : node.id)

/** The Node of Card `cardId` on the Canvas, a shown one before a hidden or archived one; undefined when none. */
export function cardNodeOf(nodes: readonly LayoutNode[] | undefined, cardId: string): LayoutNode | undefined {
  const showing = (nodes ?? []).filter((node) => node.kind === 'card' && cardOf(node) === cardId)
  return showing.find(shownOnCanvas) ?? showing[0]
}

/** `what` (a Card, a file, a story) did not open, and why; opened() takes the words away. */
const failed = (what: string, text: string): void => {
  showToast({ kind: 'error', key: 'result-open', about: what, text, testId: 'result-open-failed' })
}
const opened = (what: string): void => settleToast('result-open', what)

/** The section's own actions in Project `projectId`. */
export function resultsActions(projectId: string): ResultsActions {
  return {
    // As a "go to" command of the palette: the Canvas centered on the Node, brought back first when archived or hidden.
    openCardOnCanvas: (cardId) => {
      const node = cardNodeOf(currentLayout(projectId)?.nodes, cardId)
      if (node === undefined) return false
      setView('canvas')
      const focus = (): void => {
        opened(cardId)
        focusCanvasNode(projectId, node.id)
      }
      if (shownOnCanvas(node)) focus()
      else
        void showNode(projectId, node).then((refused) => {
          if (refused === undefined) focus()
          else failed(cardId, `The Card could not be shown: ${refused}`)
        })
      return true
    },
    openPrototype: (path) => {
      void invoke('shell.openInEditor', { projectId, path }).then((result) => {
        if (result.ok) opened(path)
        else failed(path, `The prototype could not be opened: ${shownReason('shell.openInEditor', result.error)}`)
      })
    },
    openStoryFile: (path) => {
      void openStoryFile(projectId, path).then((reason) => {
        if (reason === undefined) opened(path)
        else failed(path, `The Code story could not be opened: ${shownReason('stories.read', reason)}`)
      })
    },
    openSavedStory: (key) => {
      void invoke('stories.saved', { projectId, key }).then((result) => {
        if (result.ok && result.value !== null) {
          opened(key)
          openMadeStory(projectId, result.value.story, key)
        } else failed(key, `The Code story could not be opened: ${result.ok ? 'it is no longer kept' : shownReason('stories.saved', result.error)}`)
      })
    },
  }
}
