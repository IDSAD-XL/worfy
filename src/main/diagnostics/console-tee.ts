// A copy of what main prints through console, for the logs that keep some of its lines: the link journal
// (src/main/link/log-file.ts) and worfy's own log (app-log.ts). Several copies stand at once, each a wrapper around the
// one before it, and they may be undone in any order: a wrapper undone under another one only passes the lines on, and
// goes with the last one above it, so console ends as it was. A wrapper of anyone else on top stays, with ours under it.

export type ConsoleMethod = 'log' | 'info' | 'warn' | 'error'

type Print = (...args: unknown[]) => void

/** Our wrappers: what each one covers, and whether it still copies. */
const wrappers = new WeakMap<Print, { print: Print; active: boolean }>()

/** Calls `copy` after each print of one of `methods`; console still prints. Answers the undo. `copy` must not throw. */
export function teeConsole(methods: readonly ConsoleMethod[], copy: (method: ConsoleMethod, args: unknown[]) => void): () => void {
  const installed = methods.map((method) => {
    const print = console[method] as Print
    const state = { print, active: true }
    const wrapper: Print = (...args) => {
      print.apply(console, args)
      if (state.active) copy(method, args)
    }
    wrappers.set(wrapper, state)
    console[method] = wrapper
    return { method, state }
  })
  return () => {
    for (const { method, state } of installed) {
      state.active = false
      for (let top = wrappers.get(console[method]); top !== undefined && !top.active; top = wrappers.get(console[method])) console[method] = top.print
    }
  }
}
