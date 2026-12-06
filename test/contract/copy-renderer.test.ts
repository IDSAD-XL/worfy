// The hidden renderer that makes the copies of pictures outside main (src/main/images/copy-renderer.ts, worfy-polish
// ticket 228), over a replaced Electron: it is made on the first copy and only once, sandboxed, without Node, on a
// session of its own that lets no request out; it gets the bytes and the width, never a path; its answers are checked;
// a job past its time limit is forgotten; a renderer gone fails what it had and is made again on the next copy; it is
// closed when the app quits. The page's script runs here too, over a replaced Chromium. What only a real Electron
// proves — that Chromium decodes and scales in that page — is left to the app (the ticket's result section).
import { serialize } from 'node:v8'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNEL_PREFIX } from '../../src/shared/ipc/channels'

type Listener = (...args: unknown[]) => void

/** A WebContents that records what main does with it. */
class FakeContents {
  sent: { channel: string; payload: unknown }[] = []
  handlers = new Map<string, (event: unknown, payload: unknown) => unknown>()
  listeners = new Map<string, Listener[]>()
  loaded: string[] = []
  destroyed = false
  openHandler: (() => unknown) | null = null
  ipc = { handle: (channel: string, handler: (event: unknown, payload: unknown) => unknown) => void this.handlers.set(channel, handler) }
  send(channel: string, payload: unknown): void {
    this.sent.push({ channel, payload })
  }
  loadURL(url: string): Promise<void> {
    this.loaded.push(url)
    return Promise.resolve()
  }
  on(event: string, listener: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    return this
  }
  once(event: string, listener: Listener): this {
    return this.on(event, listener)
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }
  setWindowOpenHandler(handler: () => unknown): void {
    this.openHandler = handler
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
  close(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroyed')
  }
  /** What the page answers, as its `worfy.invoke` of the answer channel would. */
  answer(payload: unknown): unknown {
    return this.handlers.get(`${IPC_CHANNEL_PREFIX}picture-copies.answer`)!({}, payload)
  }
}

const electron = vi.hoisted(() => ({
  views: [] as { options: { webPreferences: Record<string, unknown> }; webContents: unknown }[],
  partitions: [] as string[],
  quit: [] as (() => void)[],
  beforeRequest: null as ((details: { url: string }, callback: (answer: { cancel: boolean }) => void) => void) | null,
  permission: null as ((contents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null,
  Contents: null as unknown as new () => unknown,
}))

vi.mock('electron', () => {
  const fakeSession = {
    webRequest: { onBeforeRequest: (listener: typeof electron.beforeRequest) => void (electron.beforeRequest = listener) },
    setPermissionRequestHandler: (handler: typeof electron.permission) => void (electron.permission = handler),
  }
  return {
    app: { once: (event: string, listener: () => void) => void (event === 'will-quit' && electron.quit.push(listener)) },
    session: {
      fromPartition: (name: string) => {
        electron.partitions.push(name)
        return fakeSession
      },
    },
    WebContentsView: class {
      webContents: unknown
      options: { webPreferences: Record<string, unknown> }
      constructor(options: { webPreferences: Record<string, unknown> }) {
        this.options = options
        this.webContents = new electron.Contents()
        electron.views.push(this)
      }
    },
  }
})

electron.Contents = FakeContents

const { COPY_RENDERER_PARTITION, copyRendererScript, createCopyRenderer } = await import('../../src/main/images/copy-renderer')

const contentsOf = (index: number) => electron.views[index]!.webContents as FakeContents
const jobs = (contents: FakeContents) => contents.sent.filter(({ channel }) => channel === `${IPC_CHANNEL_PREFIX}picture-copies.job`).map(({ payload }) => payload as { id: number; width: number; bytes: Uint8Array })
/** Lets the awaits of a resize that is under way run up to its message. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  electron.views.length = 0
  electron.partitions.length = 0
  electron.quit.length = 0
  electron.beforeRequest = null
  electron.permission = null
})

describe('the hidden renderer of the picture copies (worfy-polish ticket 228)', () => {
  it('is made on the first copy only, once, sandboxed, without Node, on a session of its own that lets no request out', async () => {
    const renderer = createCopyRenderer(80)
    expect(electron.views).toHaveLength(0)
    const signal = new AbortController().signal
    const first = renderer.resize(new Uint8Array([1, 2, 3]), 480, signal)
    const second = renderer.resize(new Uint8Array([4, 5]), 480, signal)
    await settle()
    expect(electron.views).toHaveLength(1)
    const contents = contentsOf(0)
    const [a, b] = jobs(contents)
    contents.answer({ id: a!.id, copy: { bytes: new Uint8Array([9]), type: 'image/jpeg' } })
    contents.answer({ id: b!.id, copy: null })
    expect(await first).toEqual({ bytes: new Uint8Array([9]), type: 'image/jpeg' })
    expect(await second).toBeNull()
    expect(electron.views).toHaveLength(1)

    const { webPreferences } = electron.views[0]!.options
    expect(webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false })
    expect(webPreferences.nodeIntegrationInWorker).not.toBe(true)
    expect(webPreferences.session).toBeDefined()
    // An in-memory partition of its own: nothing of it is written to the disk, nothing shared with the window.
    expect(electron.partitions).toEqual([COPY_RENDERER_PARTITION])
    expect(COPY_RENDERER_PARTITION.startsWith('persist:')).toBe(false)
    // The page itself is the only thing loaded: every request leaving it is cancelled.
    expect(contents.loaded).toHaveLength(1)
    expect(contents.loaded[0]!.startsWith('data:text/html')).toBe(true)
    const cancelled = (url: string) => {
      let answer: boolean | undefined
      electron.beforeRequest!({ url }, ({ cancel }) => (answer = cancel))
      return answer
    }
    for (const url of ['https://example.com/', 'http://127.0.0.1:9/', 'file:///etc/hosts', 'worfy-image://attachments/a.png', 'blob:null/1', 'ws://127.0.0.1:9/']) expect(cancelled(url), url).toBe(true)
    expect(cancelled(contents.loaded[0]!)).toBe(false)
    let granted: boolean | undefined
    electron.permission!(contents, 'media', (answer) => (granted = answer))
    expect(granted).toBe(false)
    expect(contents.openHandler!()).toEqual({ action: 'deny' })
    const navigation = { preventDefault: vi.fn() }
    contents.emit('will-navigate', navigation, 'https://example.com/')
    expect(navigation.preventDefault).toHaveBeenCalled()
  })

  it('gives the page the bytes and the width, never a path, and only the bytes of a view into a larger buffer', async () => {
    const renderer = createCopyRenderer(80)
    const whole = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7])
    const copy = renderer.resize(whole.subarray(2, 5), 320, new AbortController().signal)
    await settle()
    const [job] = jobs(contentsOf(0))
    expect(Object.keys(job!).sort()).toEqual(['bytes', 'id', 'width'])
    expect(job!.width).toBe(320)
    expect([...job!.bytes]).toEqual([2, 3, 4])
    expect(job!.bytes.buffer.byteLength).toBe(3)
    contentsOf(0).answer({ id: job!.id, copy: null })
    await copy
  })

  it('takes a copy of a JPEG or a PNG only: an error, another type, no bytes, and a page gone are failures', async () => {
    const renderer = createCopyRenderer(80)
    const signal = new AbortController().signal
    const asked = [renderer.resize(new Uint8Array([1]), 480, signal), renderer.resize(new Uint8Array([2]), 480, signal), renderer.resize(new Uint8Array([3]), 480, signal)]
    const failed = asked.map((each) => each.catch((error: Error) => error.message))
    await settle()
    const contents = contentsOf(0)
    const [a, b, c] = jobs(contents)
    contents.answer({ id: a!.id, error: 'The source image could not be decoded.' })
    contents.answer({ id: b!.id, copy: { bytes: new Uint8Array([1]), type: 'text/html' } })
    contents.answer({ id: c!.id, copy: { bytes: 'not bytes', type: 'image/png' } })
    expect(await Promise.all(failed)).toEqual(['The source image could not be decoded.', expect.any(String), expect.any(String)])

    // The page's process is gone: what it had fails, and the next copy gets a new renderer.
    const lost = renderer.resize(new Uint8Array([4]), 480, signal).catch((error: Error) => error.message)
    await settle()
    contents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(await lost).toEqual(expect.any(String))
    expect(contents.isDestroyed()).toBe(true)
    const again = renderer.resize(new Uint8Array([5]), 480, signal)
    await settle()
    expect(electron.views).toHaveLength(2)
    contentsOf(1).answer({ id: jobs(contentsOf(1))[0]!.id, copy: null })
    expect(await again).toBeNull()
  })

  it('forgets a job whose time ran out: it rejects with the reason, and a late answer changes nothing', async () => {
    const renderer = createCopyRenderer(80)
    const limit = new AbortController()
    const copy = renderer.resize(new Uint8Array([1]), 480, limit.signal).catch((error: Error) => error.message)
    await settle()
    limit.abort(new Error('no copy in time'))
    expect(await copy).toBe('no copy in time')
    expect(() => contentsOf(0).answer({ id: jobs(contentsOf(0))[0]!.id, copy: null })).not.toThrow()
    // A signal already aborted sends nothing at all.
    const late = await renderer.resize(new Uint8Array([2]), 480, limit.signal).catch((error: Error) => error.message)
    expect(late).toBe('no copy in time')
    expect(jobs(contentsOf(0))).toHaveLength(1)
  })

  it('is closed when the app quits', async () => {
    const renderer = createCopyRenderer(80)
    const copy = renderer.resize(new Uint8Array([1]), 480, new AbortController().signal).catch(() => 'failed')
    await settle()
    expect(electron.quit).toHaveLength(1)
    electron.quit[0]!()
    expect(contentsOf(0).isDestroyed()).toBe(true)
    expect(await copy).toBe('failed')
  })

  it('the main side of one copy is the bytes put into the message: timed for a screenshot of 7.5 MB', () => {
    // Electron's IPC serializes a message with V8's serializer, in main, before it leaves: that copy is what main still
    // does for a copy made outside it. The time is logged for the ticket's result section (the Windows job of CI prints it); no
    // limit is set on it.
    const bytes = new Uint8Array(7.5 * 1024 * 1024).map((_, at) => (at * 7) & 0xff)
    const started = performance.now()
    const message = serialize({ id: 1, width: 480, bytes })
    const spent = performance.now() - started
    console.log(`[picture-copies] ${process.platform}: the message of a copy of 7.5 MB serialized in ${spent.toFixed(1)} ms`)
    expect(message.byteLength).toBeGreaterThan(bytes.byteLength)
  })
})

describe('the page of the hidden renderer, over a replaced Chromium', () => {
  /** Runs the page's script with a `worfy` bridge, createImageBitmap and OffscreenCanvas of the test. */
  const page = (picture: { width: number; height: number } | Error, alpha = 255) => {
    const answers: unknown[] = []
    const drawn: unknown[] = []
    const encoded: unknown[] = []
    let job: ((payload: unknown) => Promise<void>) | null = null
    const worfy = {
      on: (channel: string, handler: (payload: unknown) => Promise<void>) => {
        expect(channel).toBe('picture-copies.job')
        job = handler
      },
      invoke: async (channel: string, payload: unknown) => {
        expect(channel).toBe('picture-copies.answer')
        answers.push(payload)
      },
    }
    const closed = vi.fn()
    const createImageBitmap = vi.fn(async (blob: Blob) => {
      if (picture instanceof Error) throw picture
      expect(blob).toBeInstanceOf(Blob)
      return { ...picture, close: closed }
    })
    class OffscreenCanvas {
      constructor(
        readonly width: number,
        readonly height: number,
      ) {}
      getContext() {
        const { width, height } = this
        return {
          imageSmoothingQuality: 'low',
          drawImage(...args: unknown[]) {
            drawn.push({ quality: this.imageSmoothingQuality, args: args.slice(1) })
          },
          getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4).map((_, at) => (at % 4 === 3 ? alpha : 10)) }),
        }
      }
      async convertToBlob(options: { type: string; quality?: number }) {
        encoded.push(options)
        return new Blob([`${options.type}:${this.width}x${this.height}`], { type: options.type })
      }
    }
    new Function('worfy', 'createImageBitmap', 'OffscreenCanvas', copyRendererScript(80))(worfy, createImageBitmap, OffscreenCanvas)
    return { answers, drawn, encoded, closed, run: (payload: unknown) => job!(payload) }
  }

  it('scales a wider picture to the width, in its proportions, and encodes a JPEG at the quality main gives', async () => {
    const { answers, drawn, encoded, closed, run } = page({ width: 1600, height: 1000 })
    await run({ id: 7, width: 480, bytes: new Uint8Array([1, 2]) })
    expect(drawn).toEqual([{ quality: 'high', args: [0, 0, 480, 300] }])
    expect(encoded).toEqual([{ type: 'image/jpeg', quality: 0.8 }])
    const [answer] = answers as { id: number; copy: { bytes: Uint8Array; type: string } }[]
    expect([answer!.id, Buffer.from(answer!.copy.bytes).toString(), answer!.copy.type]).toEqual([7, 'image/jpeg:480x300', 'image/jpeg'])
    expect(closed).toHaveBeenCalled()
  })

  it('encodes a PNG when a pixel is not opaque, answers no copy for a picture no wider, and an error for one it cannot read or that is empty', async () => {
    const transparent = page({ width: 1600, height: 1000 }, 254)
    await transparent.run({ id: 1, width: 480, bytes: new Uint8Array([1]) })
    expect(transparent.encoded).toEqual([{ type: 'image/png' }])
    expect((transparent.answers[0] as { copy: { type: string } }).copy.type).toBe('image/png')

    const narrow = page({ width: 480, height: 2000 })
    await narrow.run({ id: 2, width: 480, bytes: new Uint8Array([1]) })
    expect(narrow.answers).toEqual([{ id: 2, copy: null }])
    expect(narrow.encoded).toEqual([])

    const broken = page(new Error('The source image could not be decoded.'))
    await broken.run({ id: 3, width: 480, bytes: new Uint8Array([1]) })
    expect(broken.answers).toEqual([{ id: 3, error: 'The source image could not be decoded.' }])

    const empty = page({ width: 0, height: 0 })
    await empty.run({ id: 4, width: 480, bytes: new Uint8Array([1]) })
    expect(empty.answers).toEqual([{ id: 4, error: expect.any(String) }])
  })
})
