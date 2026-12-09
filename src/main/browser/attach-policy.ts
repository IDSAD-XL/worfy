// The check of every <webview> that asks to attach to a page of worfy (ADR-0078 item 3). The guest
// page of a Browser is any site, so it attaches with none of the app's powers: no preload, no Node
// in the page or its frames, an isolated and sandboxed renderer, and only on a Browser partition,
// never on the app's own session. Nor with anything that weakens the page itself: web security
// stays on, and no insecure content, Blink or experimental features, plugins or nested <webview>s. main runs it in `will-attach-webview` (installWebPolicy,
// src/main/window.ts) and destroys the guest when it refuses.
//
// The one other <webview> is the page a Card's picture is taken from (ADR-0121; ADR-0078, Amendment of 2026-12-06):
// the same walls, on the in-memory snapshot partition, and only with the address main awaits for the picture under way
// (snapshotAttachRefusal). The third is the prototype viewer (worfy-results ticket 12): the same walls, on its own
// in-memory partition, and only with the address of the prototype the window opens (viewerAttachRefusal). The fourth is
// the PDF viewer of the Epic overview (worfy-epic-overview ticket 07): the same walls, its own in-memory partition, no
// `plugins` attribute, and only the address of the PDF the window opens (pdfAttachRefusal).
//
// A pure function of what Electron hands to the event, so it is tested without Electron.

/** The preferences of `will-attach-webview` the check reads: Electron's WebPreferences, as far as they matter here. */
export interface WebviewPreferences {
  preload?: string
  nodeIntegration?: boolean
  nodeIntegrationInSubFrames?: boolean
  contextIsolation?: boolean
  sandbox?: boolean
  partition?: string
  webSecurity?: boolean
  allowRunningInsecureContent?: boolean
  enableBlinkFeatures?: string
  experimentalFeatures?: boolean
  plugins?: boolean
  webviewTag?: boolean
}

/** The preferences that weaken the guest page unless they are absent or false. */
const OFF_ONLY = ['allowRunningInsecureContent', 'experimentalFeatures', 'plugins', 'webviewTag'] as const

/**
 * What `will-attach-webview` gives the check: the guest's preferences and the <webview> element's parameters. Electron
 * types the parameters as strings, but its WebViewImpl.buildParams puts every attribute of the element there: a
 * boolean one (`allowpopups`, `nodeintegration`, …) as hasAttribute() — false when the element has none.
 */
export interface WebviewAttach {
  webPreferences: WebviewPreferences
  params: Record<string, string | boolean>
}

/**
 * Why the <webview> may not attach, or null when it may. `partitions` are the partitions of the
 * Browsers; the guest's own partition must be one of them. The partition and the security options
 * are read from the preferences, which are what the guest really gets (the `webpreferences`
 * attribute can override the `partition` attribute). A missing contextIsolation or sandbox counts
 * as off: Electron sets both from the embedder, so a guest without them did not inherit them.
 *
 * The preferences that weaken the page pass only with their safe value or when absent (Electron's
 * default is then the safe one), never with anything else: the `webpreferences` attribute can hand
 * them any string, and Electron reads a string as a truthy or falsy boolean, so `webSecurity=` would
 * turn web security off and `plugins=maybe` would turn plugins on.
 */
export function webviewAttachRefusal(attach: WebviewAttach, partitions: readonly string[]): string | null {
  const refusal = wallRefusal(attach)
  if (refusal !== null) return refusal
  const partition = attach.webPreferences.partition ?? ''
  if (!partitions.includes(partition)) return `a <webview> may attach only on a Browser partition, not ${JSON.stringify(partition)}`
  return null
}

/**
 * The partition of the snapshot page of a Card (worfy-results ticket 07; ADR-0121, ADR-0078 item 3 as amended): in
 * memory — no `persist:` — so its localStorage and IndexedDB are its own and never the Canvas's; never a Browser's.
 */
export const SNAPSHOT_PARTITION = 'worfy-card-snapshot'

/**
 * Why the <webview> of a Card's snapshot page may not attach, or null when it may: the walls of a Browser's page
 * (wallRefusal), on SNAPSHOT_PARTITION, at `expectedSrc` — the address of the snapshot main is waiting for; null when it
 * waits for none, and then nothing attaches there. No `allowpopups` either. main sets `disableDialogs` on the
 * preferences of one it lets attach (installWebPolicy, src/main/window.ts).
 */
export function snapshotAttachRefusal(attach: WebviewAttach, expectedSrc: string | null): string | null {
  const refusal = wallRefusal(attach)
  if (refusal !== null) return refusal
  if ((attach.webPreferences.partition ?? '') !== SNAPSHOT_PARTITION) return `a snapshot page attaches only on ${SNAPSHOT_PARTITION}`
  // Absent from the element, it comes as false (WebviewAttach); any other value lets the page open windows.
  if (attach.params.allowpopups !== undefined && attach.params.allowpopups !== false) return 'a snapshot page may not have allowpopups'
  if (expectedSrc === null || attach.params.src !== expectedSrc) return 'no snapshot of this page is under way'
  return null
}

/**
 * The partition of the prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): the live page of a
 * prototype opened inside worfy. In memory — no `persist:` — and never a Browser's or the snapshot's.
 */
export const VIEWER_PARTITION = 'worfy-prototype-viewer'

/**
 * Why the <webview> of the prototype viewer may not attach, or null when it may: the walls of a Browser's page
 * (wallRefusal), on VIEWER_PARTITION, with no `allowpopups`, at `expectedSrc` — the address of the prototype the window
 * that asks is opening now; null when it opens none, and then nothing attaches there. main sets `disableDialogs` on the
 * preferences of one it lets attach (installWebPolicy, src/main/window.ts).
 */
export function viewerAttachRefusal(attach: WebviewAttach, expectedSrc: string | null): string | null {
  const refusal = wallRefusal(attach)
  if (refusal !== null) return refusal
  if ((attach.webPreferences.partition ?? '') !== VIEWER_PARTITION) return `a prototype viewer attaches only on ${VIEWER_PARTITION}`
  // Absent from the element, it comes as false (WebviewAttach); any other value lets the page open windows.
  if (attach.params.allowpopups !== undefined && attach.params.allowpopups !== false) return 'a prototype viewer may not have allowpopups'
  if (expectedSrc === null || attach.params.src !== expectedSrc) return 'this window is opening no such prototype'
  return null
}

/**
 * The partition of the PDF viewer of the Epic overview (worfy-epic-overview ticket 07, as the result of ticket 01
 * proposes): a PDF of the Epic's materials shown in place. In memory — no `persist:` — and never a Browser's, the
 * snapshot's or the prototype viewer's.
 */
export const PDF_PARTITION = 'worfy-pdf-viewer'

/**
 * Why the <webview> of the PDF viewer may not attach, or null when it may: the walls of a Browser's page (wallRefusal),
 * on PDF_PARTITION, with no `allowpopups` and no `plugins` attribute — Chromium's PDF viewer needs none (the result of
 * ticket 01) — at `expectedSrc`, the address of the PDF the window that asks is opening now; null when it opens none,
 * and then nothing attaches there. main sets `disableDialogs` on the preferences of one it lets attach (installWebPolicy,
 * src/main/window.ts).
 */
export function pdfAttachRefusal(attach: WebviewAttach, expectedSrc: string | null): string | null {
  const refusal = wallRefusal(attach)
  if (refusal !== null) return refusal
  if ((attach.webPreferences.partition ?? '') !== PDF_PARTITION) return `a PDF viewer attaches only on ${PDF_PARTITION}`
  // Absent from the element, each comes as false (WebviewAttach); any other value is the attribute set.
  if (attach.params.allowpopups !== undefined && attach.params.allowpopups !== false) return 'a PDF viewer may not have allowpopups'
  if (attach.params.plugins !== undefined && attach.params.plugins !== false) return 'a PDF viewer may not have the plugins attribute'
  if (expectedSrc === null || attach.params.src !== expectedSrc) return 'this window is opening no such PDF'
  return null
}

/** The walls every <webview> keeps, whatever its partition (webviewAttachRefusal). */
function wallRefusal({ webPreferences, params }: WebviewAttach): string | null {
  if ((webPreferences.preload ?? '') !== '' || (params.preload ?? '') !== '') return 'a <webview> may not have a preload'
  if (webPreferences.nodeIntegration === true) return 'a <webview> may not have nodeIntegration'
  if (webPreferences.nodeIntegrationInSubFrames === true) return 'a <webview> may not have nodeIntegrationInSubFrames'
  if (webPreferences.contextIsolation !== true) return 'a <webview> must have contextIsolation'
  if (webPreferences.sandbox !== true) return 'a <webview> must have the sandbox'
  if (webPreferences.webSecurity !== undefined && webPreferences.webSecurity !== true) return 'a <webview> must have webSecurity'
  for (const key of OFF_ONLY) {
    if (webPreferences[key] !== undefined && webPreferences[key] !== false) return `a <webview> may not have ${key}`
  }
  if ((webPreferences.enableBlinkFeatures ?? '') !== '') return 'a <webview> may not have enableBlinkFeatures'
  return null
}
