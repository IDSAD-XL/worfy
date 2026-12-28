// What the page of a Browser loaded by itself, without a Session's call (worfy-polish ticket 548): the person signs in,
// or goes on, in the Browser's own page, and Health check hears that the sign-in of its profile works
// (browserPageLoaded, src/main/mcp/browser-server.ts). The debugger that tells a Session the status of a document
// (documentStatus of cdp.ts) is attached only once a Session drives, so the status comes from Electron's own events here.
import type { WebContents } from 'electron'

/** What is read of a page: Electron's WebContents, as far as it matters here. */
export type LoadingPage = Pick<WebContents, 'on' | 'getURL' | 'isDestroyed' | 'isLoadingMainFrame'>

/** The HTTP status of the document each page shows; none for a page that failed to load, or before its first document. */
const statuses = new WeakMap<LoadingPage, number>()
const watched = new WeakSet<LoadingPage>()

/** Chromium's net::ERR_ABORTED: the load stopped and the old document stays. */
const ERR_ABORTED = -3

/** Keeps the status of each document of `page`, from its first one on: called when the page is made (installWebPolicy, src/main/window.ts). */
export function noteDocumentStatus(page: LoadingPage): void {
  page.on('did-navigate', (_event, _url, status) => void statuses.set(page, status))
  page.on('did-fail-provisional-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) statuses.delete(page)
  })
}

/**
 * Tells `loaded` the address and the status of what `page` shows, now and each time it has loaded or changed its address
 * inside the document (an app that signs in without a new page). While it loads nothing is told: a page may send itself
 * on to its sign-in page first. Asked again for the same page, it tells what is there now and listens no second time.
 */
export function onPageLoaded(page: LoadingPage, loaded: (url: string, status: number) => void): void {
  const tell = (): void => {
    if (page.isDestroyed() || page.isLoadingMainFrame()) return
    const status = statuses.get(page)
    if (status !== undefined) loaded(page.getURL(), status)
  }
  tell()
  if (watched.has(page)) return
  watched.add(page)
  page.on('did-stop-loading', tell)
  page.on('did-navigate-in-page', tell)
}
