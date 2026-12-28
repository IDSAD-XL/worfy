// The errors of this window in worfy's log (worfy-insights ticket 01): what React could not render, an error nothing
// caught and a rejection nothing handled go to main over `diagnostics.windowError`, which writes them into
// <data folder>/diagnostics/app.log (src/main/diagnostics/app-log.ts) and keeps the limit of 20 a minute. They stay on
// the console of the window as before.
//
// `ResizeObserver loop …` is not reported: Chromium says so when an observer needs one more frame, and nothing is wrong.
// A call that fails is dropped: an error about an error would only come here again.
import type { WindowError } from '../../shared/ipc/diagnostics'
import { invoke } from '../ipc'
import { errorText, topComponent } from '../shell/error-text'

const RESIZE_OBSERVER = 'ResizeObserver loop'

/** What was thrown: an error's name and message with its stack. Of an object that is no error only that: it may hold anything. */
function described(thrown: unknown): Pick<WindowError, 'message' | 'stack'> {
  if (thrown instanceof Error) return { message: `${thrown.name}: ${thrown.message}`, stack: thrown.stack ?? '' }
  return { message: typeof thrown === 'object' && thrown !== null ? 'an object that is no Error' : errorText(thrown), stack: '' }
}

function report(kind: WindowError['kind'], { message, stack }: Pick<WindowError, 'message' | 'stack'>, component?: string | null): void {
  const error: WindowError = { kind, message: message.slice(0, 1_000), stack: stack.slice(0, 8_000), ...(component ? { component: component.slice(0, 200) } : {}) }
  try {
    // invoke answers {ok: false} when main refuses; the catch is for a bridge that is not there.
    void Promise.resolve(invoke('diagnostics.windowError', error)).catch(() => undefined)
  } catch {
    // The same, thrown at once.
  }
}

/** An error an ErrorBoundary caught, with React's component stack. */
export function reportReactError(error: unknown, componentStack: string | null | undefined): void {
  report('react', described(error), topComponent(componentStack))
}

/** Reports the uncaught errors and unhandled rejections of `target`, once per window (src/renderer/main.tsx). Answers the undo. */
export function installWindowErrors(target: Window = window): () => void {
  const onError = (event: ErrorEvent): void => {
    if (event.message.startsWith(RESIZE_OBSERVER)) return
    report('error', event.error === null || event.error === undefined ? { message: event.message, stack: '' } : described(event.error))
  }
  const onRejection = (event: PromiseRejectionEvent): void => report('rejection', described(event.reason))
  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
  }
}
