// What main did not catch, handed to worfy's own log (app-log.ts) as well as to stderr (uncaught-stderr.ts, which is
// there from the first line of the start; this one once the data folder is known).
//
// - An uncaught exception comes by `uncaughtExceptionMonitor`: it only watches, Electron's error box stays as it was
//   (uncaught-stderr.ts says why).
// - An unhandled rejection never gets there. Electron runs main with `unhandled_rejections = "warn-with-error-code"`
//   (shell/browser/electron_browser_main_parts.cc, read at v44.10.2): Node prints an UnhandledPromiseRejectionWarning
//   and goes on. A listener of `unhandledRejection` would end that warning and the exit code it sets
//   (lib/internal/process/promises.js), so this listens to `warning` instead, which every warning passes besides being
//   printed. Node sends two of them for one rejection: the first one's message is the stack of the reason (its text,
//   when it is no Error), the second is general advice and is dropped.
//
// Written with no import: test/contract/uncaught-log.test.ts loads this file in a node child as it is.

/** The part of `process` reportUncaught uses; the unit test passes an EventEmitter. */
export interface UncaughtEvents {
  on(event: 'uncaughtExceptionMonitor', listener: (error: unknown, origin: string) => void): unknown
  on(event: 'warning', listener: (warning: Error) => void): unknown
  off(event: 'uncaughtExceptionMonitor', listener: (error: unknown, origin: string) => void): unknown
  off(event: 'warning', listener: (warning: Error) => void): unknown
}

const REJECTION_WARNING = 'UnhandledPromiseRejectionWarning'
const REJECTION_ADVICE = 'Unhandled promise rejection. This error originated either by throwing'

/** Calls `report` at once with every uncaught exception (the value) and unhandled rejection (its stack, as text). Answers the undo. */
export function reportUncaught(source: UncaughtEvents, report: (origin: string, what: unknown) => void): () => void {
  const exception = (error: unknown, origin: string): void => report(origin, error)
  const warning = (warned: Error): void => {
    if (warned.name === REJECTION_WARNING && !warned.message.startsWith(REJECTION_ADVICE)) report('unhandledRejection', warned.message)
  }
  source.on('uncaughtExceptionMonitor', exception)
  source.on('warning', warning)
  return () => {
    source.off('uncaughtExceptionMonitor', exception)
    source.off('warning', warning)
  }
}
