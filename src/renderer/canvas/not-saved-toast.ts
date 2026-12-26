// The toast of a Canvas main could not write to the disk (worfy-polish ticket 464; `layout.saving`, src/main/layout/store.ts):
// what a person changes there looks saved, and is lost once worfy has quit; the quit asks first (src/main/quit-grace.ts). An error toast, which stays until it is closed:
// one per Project, whichever Project the window shows, with the reason. main tries the write again by itself; when it
// succeeds, the same toast says so and goes away by itself, also after the person closed the error.
//
// Subscribed once per window, before the first render (main.tsx). A window that opens while a write fails asks for it
// (`layout.unsaved`); a Project main has spoken of since the subscription keeps what was said last.
import type { LayoutSavingEvent } from '../../shared/ipc/layout'
import { invoke, showSubscribeError, subscribe } from '../ipc'
import { dismissToast, showToast } from '../toast/toasts'

/** `data-testid` of the toast. */
export const CANVAS_NOT_SAVED_TEST_ID = 'canvas-not-saved-toast'

const keyOf = (projectId: string): string => `canvas-not-saved:${projectId}`

function show(saving: LayoutSavingEvent): void {
  const key = keyOf(saving.projectId)
  if (saving.state === 'dropped') return dismissToast(key)
  const toast = { key, testId: CANVAS_NOT_SAVED_TEST_ID }
  if (saving.state === 'saved') showToast({ ...toast, kind: 'success', text: `The Canvas of ${saving.name} is saved.` })
  else showToast({ ...toast, kind: 'error', text: `The Canvas of ${saving.name} could not be saved: ${saving.reason}. worfy tries again by itself; until then, quitting worfy asks first, as the last changes would be lost.` })
}

/** Subscribes the window; returns the unsubscribe. */
export function installCanvasNotSavedToasts(): () => void {
  /** The Projects main has spoken of since the subscription; null once uninstalled. */
  let heard: Set<string> | null = new Set()
  let stop: () => void
  try {
    stop = subscribe('layout.saving', (saving) => {
      heard?.add(saving.projectId)
      show(saving)
    })
  } catch (error) {
    showSubscribeError('layout.saving', error)
    return () => undefined
  }
  void invoke('layout.unsaved').then((answer) => {
    if (heard === null) return
    if (!answer.ok) return console.warn('layout.unsaved: which Canvases are not saved is not known', answer.error)
    for (const unsaved of answer.value) if (!heard.has(unsaved.projectId)) show({ ...unsaved, state: 'failed' })
  })
  return () => {
    heard = null
    stop()
  }
}
