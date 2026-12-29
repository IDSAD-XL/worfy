// Takes the listeners off the window that the modules of a test put on it. A test file that loads the renderer anew for each
// test (`vi.resetModules()`) keeps every copy of it in memory by them: 6 to 40 MB a test, and CI, which runs a changed test ten
// times over, ran out of 4 GB (worfy-polish ticket 581). Not for a file whose modules live on from one test to the next.
type Listening = Parameters<Window['addEventListener']>

/** From now on notes what is put on the window; the function it gives takes all of that off again. Call it at the top of the file. */
export function noteWindowListeners(): () => void {
  const noted: Listening[] = []
  const add = window.addEventListener.bind(window)
  window.addEventListener = (...listening: Listening) => {
    add(...listening)
    noted.push(listening)
  }
  return () => {
    for (const [type, listener, options] of noted.splice(0)) window.removeEventListener(type, listener, options)
  }
}
