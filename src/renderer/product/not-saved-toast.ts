// The toast of a Product Session that was closed or archived while its files may not be saved (worfy-polish ticket 453):
// main could not ask the Project's Orchestrator to save them (`product.notSaved`, src/main/agent/app-node-sessions.ts) and
// says why. An error toast: it stays until it is closed, one per Project, shown while that Project is active. Subscribed
// once per window (main.tsx): the Node it is about may be off the Canvas by then.
import { showSubscribeError, subscribe } from '../ipc'
import { showToast } from '../toast/toasts'

/** `data-testid` of the toast. */
export const NOT_SAVED_TEST_ID = 'product-not-saved-toast'

/** Subscribes the window; returns the unsubscribe. */
export function installNotSavedToasts(): () => void {
  try {
    return subscribe('product.notSaved', ({ projectId, answer }) =>
      showToast({ kind: 'error', key: `product-not-saved:${projectId}`, projectId, testId: NOT_SAVED_TEST_ID, text: `The Product Session ended, and its files may not be saved. ${answer}` }),
    )
  } catch (error) {
    showSubscribeError('product.notSaved', error)
    return () => undefined
  }
}
