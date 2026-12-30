// The hidden renderer that makes the copies of pictures a tile asks for outside main (worfy-polish ticket 228): Chromium's
// own decoder, in a renderer process of its own, scales a picture of up to 8 MB to the width of a tile, while main only
// copies the bytes into a message. Used on every system for any picture but a PNG on macOS, which QuickLook scales
// (thumbnailResizer of protocol.ts); main's own nativeImage stays the fallback (offMainResizer).
//
// It is a WebContentsView never put in a window, not a hidden BrowserWindow: a window, even hidden, would keep
// `window-all-closed` from coming on Windows and Linux, so closing the last worfy window would no longer quit the app,
// and macOS would no longer open a window on a click of the Dock icon. One per app, made on the first copy; sandboxed,
// without Node, on an in-memory session of its own whose every request is cancelled and every permission refused. Its
// page is a data: URL with one script and a CSP that allows nothing else; it has the app's preload, whose calls the
// app's IPC handlers refuse (registerIpc's isTrustedSender takes the app's own page only), and it answers on channels
// only this view's IPC handles. It is given the bytes main read from the descriptor it checked (readChecked) and the
// width — never a path.
//
// The page says it is ready once its bridge exists (COPY_READY_CHANNEL). Until then a copy is not sent to it: it is
// refused at once (CopyNotReady), and main makes it without waiting. A page that is not ready within
// COPY_RENDERER_READY_LIMIT_MS, or does not load, gets no job again; only a renderer whose process is gone, or that was
// closed, is made again, on the next copy. It is closed when the app quits.
import { join } from 'node:path'
import { app, session, WebContentsView, type WebContents } from 'electron'
import { IPC_CHANNEL_PREFIX } from '../../shared/ipc/channels'
import type { OffMainResize, Rendition } from './protocol'

/** The session of the hidden renderer: in memory (no `persist:`), shared with nothing. */
export const COPY_RENDERER_PARTITION = 'worfy-picture-copies'

/** The channel of a job, main to the page: a CopyJob. */
export const COPY_JOB_CHANNEL = 'picture-copies.job'

/** The channel of an answer, the page to main: a CopyAnswer. */
export const COPY_ANSWER_CHANNEL = 'picture-copies.answer'

/** The channel the page says it is ready on, once it listens for jobs. */
export const COPY_READY_CHANNEL = 'picture-copies.ready'

/** How long a new hidden renderer may take to say it is ready; past it, it gets no job. */
export const COPY_RENDERER_READY_LIMIT_MS = 10_000

/** A picture to copy: its bytes, and the width the copy is no wider than. */
export interface CopyJob {
  id: number
  width: number
  bytes: Uint8Array
}

/** The page's answer: the copy, null for a picture no wider than the width, or why there is none. */
export type CopyAnswer = { id: number; copy: Rendition | null } | { id: number; error: string }

/** A copy the hidden renderer was not asked for: it is not ready, never got ready, or the app quits. Main makes it at once. */
export class CopyNotReady extends Error {}

/** The hidden renderer ended before it answered: the next copy gets a new one. */
export class CopyRendererGone extends Error {}

/** A copy of more bytes than its picture: a small flat PNG may grow as a JPEG. It is not taken. */
export class CopyLarger extends Error {}

/** The types a copy may have: those encodeRendition gives in main. */
const COPY_TYPES = new Set(['image/jpeg', 'image/png'])

/**
 * The script of the page, for `quality` (RENDITION_JPEG_QUALITY): what encodeRendition does in main, done by Chromium.
 * A picture no wider than the width has no copy; a wider one is drawn at the width in its proportions and encoded as a
 * JPEG, or as a PNG when a pixel of the copy is not opaque. A picture Chromium cannot decode, or an empty one, is an error.
 * Once it listens for jobs, it says it is ready.
 */
export function copyRendererScript(quality: number): string {
  return `'use strict'
const answer = (reply) => void worfy.invoke(${JSON.stringify(COPY_ANSWER_CHANNEL)}, reply)
worfy.on(${JSON.stringify(COPY_JOB_CHANNEL)}, async (job) => {
  try {
    const picture = await createImageBitmap(new Blob([job.bytes]))
    try {
      if (!(picture.width > 0 && picture.height > 0)) throw new Error('an empty picture')
      if (picture.width <= job.width) return answer({ id: job.id, copy: null })
      const width = job.width
      const height = Math.max(1, Math.round((picture.height * width) / picture.width))
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d')
      context.imageSmoothingQuality = 'high'
      context.drawImage(picture, 0, 0, width, height)
      const pixels = context.getImageData(0, 0, width, height).data
      let opaque = true
      for (let at = 3; at < pixels.length; at += 4) {
        if (pixels[at] !== 255) {
          opaque = false
          break
        }
      }
      const blob = await canvas.convertToBlob(opaque ? { type: 'image/jpeg', quality: ${quality / 100} } : { type: 'image/png' })
      answer({ id: job.id, copy: { bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type } })
    } finally {
      picture.close()
    }
  } catch (error) {
    answer({ id: job.id, error: String(error instanceof Error ? error.message : error) })
  }
})
void worfy.invoke(${JSON.stringify(COPY_READY_CHANNEL)})
`
}

/** The page of the hidden renderer: its script, and a CSP that lets nothing else run or load. */
function copyRendererPage(quality: number): string {
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"><script>${copyRendererScript(quality)}</script>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

/**
 * The hidden renderer of one app: `resize` sends it a job, `close` closes it, `pending` counts the jobs it waits for.
 * `ready` makes it when there is none, and resolves once its page is ready, or never will be: a copy that main must not
 * make itself waits for it (offMainOnlyResizer of protocol.ts); it rejects when the renderer ends meanwhile. After `close`,
 * at the end of the app, no renderer is made any more: `ready` and `resize` reject.
 */
export interface CopyRenderer {
  resize: OffMainResize
  ready(): Promise<void>
  close(): void
  pending(): number
}

/** The bytes of `bytes` alone: a view into a larger buffer would carry that whole buffer into the message. */
const own = (bytes: Uint8Array): Uint8Array => (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice())

/**
 * The hidden renderer: its view, kept here so it is not collected while it lives, and whether its page said it is
 * ready (`ready`), has not yet (`starting`), or never will (`failed`: it did not load, or not in time). `started`
 * resolves once it is not `starting` any more, and rejects when it ends before.
 */
interface OpenRenderer {
  view: WebContentsView
  contents: WebContents
  state: 'starting' | 'ready' | 'failed'
  started: Promise<void>
}

/**
 * The hidden renderer of the copies, for JPEGs of `quality`; nothing is made before the first copy. `preload` is the
 * app's preload: the one bridge a sandboxed page gets to main (window.ts loads the same file).
 */
export function createCopyRenderer(quality: number, preload = join(import.meta.dirname, '../preload/index.cjs')): CopyRenderer {
  let open: OpenRenderer | null = null
  let closeOnQuit = false
  let closed = false
  const jobs = new Map<number, { resolve: (copy: Rendition | null) => void; reject: (error: Error) => void; limit: number }>()
  let next = 1

  const settle = (answer: unknown): void => {
    if (typeof answer !== 'object' || answer === null || typeof (answer as { id?: unknown }).id !== 'number') return
    const { id } = answer as { id: number }
    const job = jobs.get(id)
    if (job === undefined) return
    jobs.delete(id)
    if ('error' in answer) return job.reject(new Error(String(answer.error)))
    const copy = 'copy' in answer ? (answer.copy as Partial<Rendition> | null) : undefined
    if (copy === null) return job.resolve(null)
    if (typeof copy !== 'object' || !(copy.bytes instanceof Uint8Array) || typeof copy.type !== 'string' || !COPY_TYPES.has(copy.type)) {
      return job.reject(new Error('the renderer of the copies answered something other than a JPEG or a PNG'))
    }
    // A copy is smaller than its picture: a larger answer is no copy main asked for.
    if (copy.bytes.byteLength > job.limit) return job.reject(new CopyLarger(`the renderer of the copies answered ${copy.bytes.byteLength} bytes for a picture of ${job.limit}`))
    job.resolve({ bytes: copy.bytes, type: copy.type })
  }

  const start = (): OpenRenderer => {
    const copies = session.fromPartition(COPY_RENDERER_PARTITION)
    copies.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith('data:') }))
    // As guardBrowserSession (window.ts) does for a Browser's session; that module is not imported here, it imports the IPC of the app.
    copies.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    copies.setPermissionCheckHandler(() => false)
    const view = new WebContentsView({
      webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, session: copies, backgroundThrottling: false, spellcheck: false },
    })
    const contents = view.webContents
    let startEnded = (): void => undefined
    let endedEarly: (gone: CopyRendererGone) => void = () => undefined
    const started = new Promise<void>((resolve, reject) => {
      startEnded = resolve
      endedEarly = reject
    })
    // Nobody may be waiting for it (resize does not).
    started.catch(() => undefined)
    const made: OpenRenderer = { view, contents, state: 'starting', started }
    const fail = (): void => {
      if (made.state === 'starting') made.state = 'failed'
      startEnded()
    }
    const late = setTimeout(fail, COPY_RENDERER_READY_LIMIT_MS)
    late.unref?.()
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.ipc.handle(IPC_CHANNEL_PREFIX + COPY_ANSWER_CHANNEL, (_event, answer: unknown) => settle(answer))
    contents.ipc.handle(IPC_CHANNEL_PREFIX + COPY_READY_CHANNEL, () => {
      clearTimeout(late)
      if (made.state === 'starting') made.state = 'ready'
      startEnded()
    })
    contents.on('render-process-gone', () => contents.close())
    contents.once('destroyed', () => {
      clearTimeout(late)
      if (open === made) open = null
      const gone = new CopyRendererGone('the renderer of the copies is gone')
      endedEarly(gone)
      for (const [id, job] of jobs) {
        jobs.delete(id)
        job.reject(gone)
      }
    })
    if (!closeOnQuit) {
      closeOnQuit = true
      app.once('will-quit', () => renderer.close())
    }
    // A page that does not load never gets ready: it gets no job, and is not made again for every copy.
    contents.loadURL(copyRendererPage(quality)).catch(fail)
    return made
  }

  /** The renderer, made when there is none; throws once closed: one made while the app quits would be closed by nobody. */
  const opened = (): OpenRenderer => {
    if (closed) throw new CopyNotReady('the renderer of the copies is closed')
    return (open ??= start())
  }

  const renderer: CopyRenderer = {
    async resize(bytes, width, signal) {
      signal.throwIfAborted()
      const current = opened()
      if (current.state !== 'ready' || current.contents.isDestroyed()) {
        throw new CopyNotReady(current.state === 'failed' ? 'the renderer of the copies did not get ready' : 'the renderer of the copies is not ready yet')
      }
      const id = next++
      return new Promise<Rendition | null>((resolve, reject) => {
        jobs.set(id, { resolve, reject, limit: bytes.byteLength })
        signal.addEventListener('abort', () => jobs.delete(id) && reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason))), { once: true })
        current.contents.send(IPC_CHANNEL_PREFIX + COPY_JOB_CHANNEL, { id, width, bytes: own(bytes) } satisfies CopyJob)
      })
    },
    ready: async () => opened().started,
    close() {
      closed = true
      const current = open
      open = null
      if (current !== null && !current.contents.isDestroyed()) current.contents.close()
    },
    pending: () => jobs.size,
  }
  return renderer
}
