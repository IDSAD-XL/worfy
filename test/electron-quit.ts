// Electron's quit as its browser.cc does it (Browser::Quit, NotifyAndShutdown, OnWindowAllClosed), for the tests of what
// holds worfy's quit and asks for it again (worfy-polish ticket 608).
//
// What a plain stub of `app.quit()` does not show: Electron runs the microtasks the listeners queued before its dispatch
// returns, and only then stores whether the app is quitting. An `app.quit()` that comes from such a microtask
// - during `before-quit` goes through and begins to close the windows, and then the outer quit, which a listener held,
//   stores "not quitting" over it: the windows go, `window-all-closed` comes in place of `will-quit`, and the app stays;
// - during `will-quit` does nothing, as the app still counts as quitting.
// JavaScript cannot run its own microtasks in the middle of a call, so the dispatch of the model lasts until the next
// timer turn: all microtasks have run by then, and a timer they set comes after it.
// That is stricter than Electron, where the dispatch is over once quit() returns: a quit of its own event (a key press)
// that comes before the next timer turn counts as one within the dispatch here.
type QuitEvent = 'before-quit' | 'will-quit'
type QuitListener = (event: { preventDefault(): void }) => void

export class ElectronQuit {
  private readonly listeners: Record<QuitEvent, QuitListener[]> = { 'before-quit': [], 'will-quit': [] }
  private quitting = false
  /** A dispatch of `before-quit` has not returned yet. */
  private dispatching = false
  /** The process is gone. */
  exited = false
  /** `window-all-closed` came: the windows went without a quit, and on macOS worfy lives on. */
  leftWithoutWindows = false

  constructor(private windows = 1) {}

  on(event: QuitEvent, listener: QuitListener): this {
    this.listeners[event].push(listener)
    return this
  }

  quit(): void {
    if (this.quitting || this.exited) return
    const held = this.emit('before-quit')
    const returned = (): void => {
      this.quitting = !held
      if (held) return
      if (this.windows === 0) this.shutdown()
      else setTimeout(() => this.allClosed(), 1)
    }
    // A quit within the dispatch of another one is called by a microtask of it, and none runs inside another.
    if (this.dispatching) return returned()
    this.dispatching = true
    setTimeout(() => {
      this.dispatching = false
      returned()
    }, 0)
  }

  /** Whether a listener called preventDefault. */
  private emit(event: QuitEvent): boolean {
    let held = false
    for (const listener of this.listeners[event]) listener({ preventDefault: () => (held = true) })
    return held
  }

  private allClosed(): void {
    this.windows = 0
    if (this.quitting) this.shutdown()
    else this.leftWithoutWindows = true
  }

  private shutdown(): void {
    if (this.exited) return
    if (this.emit('will-quit')) setTimeout(() => (this.quitting = false), 0)
    else this.exited = true
  }
}
