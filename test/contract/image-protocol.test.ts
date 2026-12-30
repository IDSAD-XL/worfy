// The worfy-image:// protocol (src/main/images/protocol.ts, worfy-ui ticket 28) on a temporary data
// folder: the copy of a sent image is served with its type and the headers; nothing else is — no
// name outside the store's pattern, nothing up a `..`, nothing through a symlink (the file or the
// store's folder), no other store, no image of a Linked machine, no folder, nothing over the
// store's size limit. On Windows a link to a
// share is refused before realpath is asked about it (the file system is replaced, the path rules
// are path.win32: the cases run on any machine). The schemes get their privileges in one call.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IMAGE_FILE_NAME_PATTERN } from '../../src/shared/agent/attachments'
import {
  ATTACHMENT_IMAGE_LIMIT_BYTES,
  attachmentImageStore,
  createImageHandler,
  encodeRendition,
  IMAGE_CONTENT_TYPES,
  IMAGE_HEADERS,
  IMAGE_PROTOCOL_LABEL,
  installImageProtocol,
  COPY_FALLBACK_LOG_INTERVAL_MS,
  copyOutcomes,
  CopyTimeout,
  offMainOnlyResizer,
  parseImageUrl,
  PICTURE_COPY_TIME_LIMIT_MS,
  pictureResizerFor,
  pngSize,
  readImageFile,
  RENDITION_JPEG_QUALITY,
  resolveImageFile,
  thumbnailResizer,
  type ImageStore,
  type ImageStoreLocator,
} from '../../src/main/images/protocol'
import { CopyLarger, CopyNotReady, CopyRendererGone } from '../../src/main/images/copy-renderer'
import { startWatchdog, type Block } from '../../src/main/perf/watchdog'
import { ATTACHMENT_IMAGES_STORE, attachmentImageUrl, IMAGE_SCHEME, imageHost, parseImageHost } from '../../src/shared/images'
import { removeTestTree } from '../remove'

const electron = vi.hoisted(() => ({ registered: [] as unknown[][], handled: [] as string[], handlers: [] as ((request: { url: string; method: string }) => Promise<Response>)[] }))

vi.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: (schemes: unknown[]) => electron.registered.push(schemes),
    handle: (scheme: string, handler: (request: { url: string; method: string }) => Promise<Response>) => {
      electron.handled.push(scheme)
      electron.handlers.push(handler)
    },
  },
  app: { on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
  session: {},
}))

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 5)])
const REF = 'ab'.repeat(32)
const MACHINE = '0123456789abcdef0123456789abcdef'
const NAME = `${REF}.png`

let scratch: string
let dataRoot: string
let images: string
let outside: string
let store: ImageStore
let handle: ReturnType<typeof createImageHandler>

const locate: ImageStoreLocator = (name) => (name === ATTACHMENT_IMAGES_STORE ? store : null)
const get = (url: string) => handle({ url, method: 'GET' })
const url = (name: string) => `${IMAGE_SCHEME}://${ATTACHMENT_IMAGES_STORE}/${name}`

beforeEach(() => {
  // The long spelling resolveImageFile answers with: realpath of node:fs/promises turns an 8.3
  // short name of TEMP (C:\Users\RUNNER~1 on the Windows runner) into the long one, realpathSync keeps it.
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-image-protocol-')))
  dataRoot = join(scratch, 'data')
  images = join(dataRoot, 'attachments', 'images')
  outside = join(scratch, 'outside')
  mkdirSync(images, { recursive: true })
  mkdirSync(outside)
  writeFileSync(join(images, NAME), PNG)
  writeFileSync(join(outside, 'secret.png'), 'not yours')
  store = attachmentImageStore(images)
  handle = createImageHandler(locate)
})

afterEach(async () => {
  await removeTestTree(scratch)
})

describe('worfy-image:// serves the copy of a sent image', () => {
  it('at the address the renderer builds, with its type and the headers', async () => {
    expect(attachmentImageUrl(REF, 'image/png', null)).toBe(url(NAME))
    const response = await get(attachmentImageUrl(REF, 'image/png', null))
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
  })

  it.each([
    ['image/jpeg', 'jpg', 'image/jpeg'],
    ['image/gif', 'gif', 'image/gif'],
    ['image/webp', 'webp', 'image/webp'],
  ] as const)('serves %s as .%s', async (mediaType, ext, type) => {
    writeFileSync(join(images, `${REF}.${ext}`), PNG)
    const response = await get(attachmentImageUrl(REF, mediaType, null))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(type)
  })

  it('answers HEAD with the headers and no body, and refuses other methods', async () => {
    const head = await handle({ url: url(NAME), method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('image/png')
    expect(await head.text()).toBe('')
    const post = await handle({ url: url(NAME), method: 'POST' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET, HEAD')
    expect(post.headers.get('x-content-type-options')).toBe('nosniff')
    expect(post.headers.get('content-security-policy')).toBe("default-src 'none'")
    expect(post.headers.get('cache-control')).toBe('no-store')
  })

  it('takes the content types from the extensions images are stored under', () => {
    expect(IMAGE_CONTENT_TYPES).toEqual({ '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' })
    expect(attachmentImageStore(images).names).toBe(IMAGE_FILE_NAME_PATTERN)
  })
})

describe('worfy-image:// serves nothing else', () => {
  it.each([
    ['another store', `${IMAGE_SCHEME}://canvas.0a1b2c3d/${NAME}`],
    ['the store of a Linked machine', attachmentImageUrl(REF, 'image/png', MACHINE)],
    ['another store of a Linked machine', `${IMAGE_SCHEME}://canvas.0a1b2c3d.${MACHINE}/${NAME}`],
    ['no host', `${IMAGE_SCHEME}:///${NAME}`],
    ['another scheme', `worfy-card://${ATTACHMENT_IMAGES_STORE}/${NAME}`],
    ['a port', `${IMAGE_SCHEME}://${ATTACHMENT_IMAGES_STORE}:81/${NAME}`],
    ['a user', `${IMAGE_SCHEME}://me@${ATTACHMENT_IMAGES_STORE}/${NAME}`],
    ['a password', `${IMAGE_SCHEME}://:pw@${ATTACHMENT_IMAGES_STORE}/${NAME}`],
    ['a name outside the pattern', url('notes.txt')],
    ['a hash in capitals', url(`${REF.toUpperCase()}.png`)],
    ['a hash too short', url(`${REF.slice(2)}.png`)],
    ['an extension not served', url(`${REF}.svg`)],
    ['the temporary file of a copy being written', url(`${NAME}.1234.tmp`)],
    ['two segments', url(`x/${NAME}`)],
    ['the folder itself', url('')],
    ['.. up the tree', `${IMAGE_SCHEME}://${ATTACHMENT_IMAGES_STORE}/../../outside/secret.png`],
    ['an encoded ..', url('..%2F..%2Foutside%2Fsecret.png')],
    ['an encoded backslash', url(`..%5C${NAME}`)],
    ['broken percent-encoding', url('%E0%A4%A')],
    ['a missing file', url(`${'cd'.repeat(32)}.png`)],
  ])('answers 404 for %s', async (_case, address) => {
    const response = await get(address)
    expect(response.status).toBe(404)
    expect(response.headers.get('x-content-type-options')).toBe(IMAGE_HEADERS['X-Content-Type-Options'])
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
  })

  it('answers 404 for a file in the store whose name is outside the pattern', async () => {
    for (const name of ['secret.png', `${REF.toUpperCase()}.png`, `${NAME.slice(0, -4)}x.png`]) {
      writeFileSync(join(images, name), PNG)
      expect((await get(url(name))).status, name).toBe(404)
    }
  })

  it('answers 404 for a folder of a name the pattern takes, to GET and to HEAD', async () => {
    const folder = `${'ef'.repeat(32)}.png`
    mkdirSync(join(images, folder))
    expect((await get(url(folder))).status).toBe(404)
    expect((await handle({ url: url(folder), method: 'HEAD' })).status).toBe(404)
  })

  it('answers 404 for an image of a Linked machine, though this Machine has a copy of that name', async () => {
    expect(attachmentImageUrl(REF, 'image/png', MACHINE)).toBe(`${IMAGE_SCHEME}://${ATTACHMENT_IMAGES_STORE}.${MACHINE}/${NAME}`)
    const asked: string[] = []
    const response = await createImageHandler((name) => (asked.push(name), store))({ url: attachmentImageUrl(REF, 'image/png', MACHINE), method: 'GET' })
    expect(response.status).toBe(404)
    expect(asked).toEqual([])
  })

  it('answers 404 for an extension not served, whatever names the store takes', async () => {
    writeFileSync(join(images, 'x.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    writeFileSync(join(images, 'x.png'), PNG)
    store = { dir: images, names: /.*/, limit: ATTACHMENT_IMAGE_LIMIT_BYTES }
    expect((await get(url('x.svg'))).status).toBe(404)
    expect((await get(url('x.png'))).status).toBe(200)
  })

  it('answers 404 to an address without a host or with a password, and to a name with a path, even from a store that takes any name', async () => {
    store = { dir: images, names: /.*/, limit: ATTACHMENT_IMAGE_LIMIT_BYTES }
    const anyStore = createImageHandler(() => store)
    writeFileSync(join(images, 'x.png'), PNG)
    for (const address of [
      `${IMAGE_SCHEME}:///x.png`,
      `${IMAGE_SCHEME}://:pw@${ATTACHMENT_IMAGES_STORE}/x.png`,
      // From the store's folder up to the file outside it: data/attachments/images → ../../../outside.
      url('..%2F..%2F..%2Foutside%2Fsecret.png'),
      url('..%5C..%5C..%5Coutside%5Csecret.png'),
      url('sub%2Fx.png'),
    ]) {
      expect((await anyStore({ url: address, method: 'GET' })).status, address).toBe(404)
    }
    expect((await anyStore({ url: url('x.png'), method: 'GET' })).status).toBe(200)
  })

  it('answers 404 when the file cannot be read', async () => {
    const failing = createImageHandler(locate, { read: () => Promise.reject(new Error('EACCES')) })
    const response = await failing({ url: url(NAME), method: 'GET' })
    expect(response.status).toBe(404)
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
  })

  it('answers 404 for a symlink in the store, to a file outside it or to a copy inside it', async () => {
    const out = `${'01'.repeat(32)}.png`
    symlinkSync(join(outside, 'secret.png'), join(images, out))
    expect((await get(url(out))).status).toBe(404)
    const alias = `${'02'.repeat(32)}.png`
    symlinkSync(join(images, NAME), join(images, alias))
    expect((await get(url(alias))).status).toBe(404)
    // The copy itself is still served.
    expect((await get(url(NAME))).status).toBe(200)
  })

  it('answers 404 when the store folder is a symlink to another folder', async () => {
    const elsewhere = join(scratch, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, NAME), PNG)
    const linked = join(dataRoot, 'attachments', 'linked')
    symlinkSync(elsewhere, linked, 'dir')
    store = attachmentImageStore(linked)
    expect((await get(url(NAME))).status).toBe(404)
  })

  it('answers 404 when there is no store folder yet', async () => {
    store = attachmentImageStore(join(dataRoot, 'nothing', 'images'))
    expect((await get(url(NAME))).status).toBe(404)
  })

  it("serves nothing over the store's size limit", async () => {
    const sized = (size: number) => resolveImageFile(store, NAME, { fileSize: async () => size })
    expect(await sized(ATTACHMENT_IMAGE_LIMIT_BYTES)).toBe(join(images, NAME))
    expect(await sized(ATTACHMENT_IMAGE_LIMIT_BYTES + 1)).toBeNull()
    // Each store has its own limit.
    store = { ...attachmentImageStore(images), limit: PNG.length - 1 }
    expect((await get(url(NAME))).status).toBe(404)
    store = { ...attachmentImageStore(images), limit: PNG.length }
    expect((await get(url(NAME))).status).toBe(200)
  })

  it('parses only an address of one file name', () => {
    expect(parseImageUrl(url(NAME))).toEqual({ host: ATTACHMENT_IMAGES_STORE, name: NAME, commit: null, width: null, version: null })
    expect(parseImageUrl(url('a%20b.png'))).toEqual({ host: ATTACHMENT_IMAGES_STORE, name: 'a b.png', commit: null, width: null, version: null })
    // A tile's copy no wider than the width (worfy-polish ticket 225).
    expect(parseImageUrl(`${url(NAME)}?width=480`)).toEqual({ host: ATTACHMENT_IMAGES_STORE, name: NAME, commit: null, width: 480, version: null })
    expect(parseImageUrl('not a url')).toBeNull()
    expect(parseImageUrl(url(`a/${NAME}`))).toBeNull()
  })

  it('reads the commit of an address (worfy-results ticket 04): one full SHA, nothing else', async () => {
    const commit = 'c'.repeat(40)
    expect(parseImageUrl(`${url(NAME)}?commit=${commit}`)).toEqual({ host: ATTACHMENT_IMAGES_STORE, name: NAME, commit, width: null, version: null })
    expect(parseImageUrl(`${url(NAME)}?commit=${'d'.repeat(64)}`)?.commit).toBe('d'.repeat(64))
    // 41 to 63 hex digits are no full SHA: git would read them as a ref name.
    for (const bad of ['HEAD', 'c'.repeat(39), 'c'.repeat(41), 'c'.repeat(63), 'c'.repeat(65), 'C'.repeat(40), `${commit}^`, '']) expect(parseImageUrl(`${url(NAME)}?commit=${encodeURIComponent(bad)}`)).toBeNull()
    expect(parseImageUrl(`${url(NAME)}?commit=${commit}&commit=${commit}`)).toBeNull()
    // A store that reads no commit serves its file as before.
    const response = await get(`${url(NAME)}?commit=${commit}`)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG)
    expect((await get(`${url(NAME)}?commit=HEAD`)).status).toBe(404)
  })

  it('reads the store and the Linked machine from a host, and builds the host back', () => {
    expect(parseImageHost('attachments')).toEqual({ store: 'attachments', machineLabel: null })
    expect(parseImageHost(`attachments.${MACHINE}`)).toEqual({ store: 'attachments', machineLabel: MACHINE })
    expect(parseImageHost(`canvas.0a1b2c3d.${MACHINE}`)).toEqual({ store: 'canvas.0a1b2c3d', machineLabel: MACHINE })
    // A last part that is no machine label is part of the store's name.
    expect(parseImageHost('canvas.0a1b2c3d')).toEqual({ store: 'canvas.0a1b2c3d', machineLabel: null })
    expect(parseImageHost(MACHINE)).toEqual({ store: MACHINE, machineLabel: null })
    for (const host of ['attachments', `attachments.${MACHINE}`, `canvas-0a1b2c3d.${MACHINE}`, 'canvas-0a1b2c3d']) expect(imageHost(parseImageHost(host))).toBe(host)
    // The Canvas store is spelled canvas-<label> in a host (worfy-evidence ticket 12); the older canvas.<label> still reads as the same store.
    expect(parseImageHost('canvas-0a1b2c3d')).toEqual({ store: 'canvas.0a1b2c3d', machineLabel: null })
    expect(parseImageHost(`canvas-0a1b2c3d.${MACHINE}`)).toEqual({ store: 'canvas.0a1b2c3d', machineLabel: MACHINE })
    expect(imageHost(parseImageHost('canvas.0a1b2c3d'))).toBe('canvas-0a1b2c3d')
    // Only a Canvas store is respelled: another name with a dash is a store of that name.
    expect(parseImageHost('evidence-0a1b2c3d')).toEqual({ store: 'evidence-0a1b2c3d', machineLabel: null })
    expect(parseImageHost('canvas-0a1b2c3')).toEqual({ store: 'canvas-0a1b2c3', machineLabel: null })
  })
})

describe('resolveImageFile and a link that leads to a share (Windows rules)', () => {
  const STORE = 'C:\\data\\attachments\\images'
  const FILE = `${STORE}\\${NAME}`

  /** `links` maps a link to its target as written; realpath answers with the path it was asked. */
  function fakeSystem(links: Record<string, string>) {
    const asked: string[] = []
    const table = new Map(Object.entries(links).map(([path, target]) => [path.toLowerCase(), target]))
    return {
      asked,
      options: {
        paths: win32,
        links: {
          isLink: async (path: string): Promise<boolean | null> => table.has(path.toLowerCase()),
          readlink: async (path: string): Promise<string> => table.get(path.toLowerCase())!,
        },
        real: async (path: string): Promise<string> => {
          asked.push(path)
          return path
        },
        fileSize: async (): Promise<number> => PNG.length,
      },
    }
  }

  it('serves a plain copy', async () => {
    const system = fakeSystem({})
    expect(await resolveImageFile(attachmentImageStore(STORE), NAME, system.options)).toBe(FILE)
  })

  it('serves a store under an 8.3 short name at the long name realpath answers with', async () => {
    const short = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\data\\attachments\\images'
    const long = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\data\\attachments\\images'
    const system = fakeSystem({})
    const real = async (path: string): Promise<string> => {
      system.asked.push(path)
      return path.replace('C:\\Users\\RUNNER~1', 'C:\\Users\\runneradmin')
    }
    expect(await resolveImageFile(attachmentImageStore(short), NAME, { ...system.options, real })).toBe(`${long}\\${NAME}`)
  })

  it.each([
    ['the copy', { [FILE]: '\\\\evil\\share\\x.png' }],
    ['the store folder', { [STORE]: '\\\\evil\\share\\images' }],
  ])('answers null when %s is a link to a share, and realpath is asked nothing', async (_case, links) => {
    const system = fakeSystem(links)
    expect(await resolveImageFile(attachmentImageStore(STORE), NAME, system.options)).toBeNull()
    expect(system.asked).toEqual([])
  })
})

describe('the schemes of the app', () => {
  it('get their privileges in one call: worfy-card, worfy-image, worfy-prototype and worfy-pdf, standard and secure, worfy-image and worfy-pdf streamed', async () => {
    const { registerAppSchemes } = await import('../../src/main/schemes')
    registerAppSchemes()
    expect(electron.registered).toEqual([
      [
        { scheme: 'worfy-card', privileges: { standard: true, secure: true } },
        { scheme: 'worfy-image', privileges: { standard: true, secure: true, stream: true } },
        // The page a prototype's picture is taken from (worfy-results ticket 08): nothing more than a Card's.
        { scheme: 'worfy-prototype', privileges: { standard: true, secure: true } },
        // The PDF viewer of the Epic overview (worfy-epic-overview ticket 07): a file streamed, no fetch, CORS or CSP bypass.
        { scheme: 'worfy-pdf', privileges: { standard: true, secure: true, stream: true } },
      ],
    ])
  })

  it('the window loads images from worfy-image:, itself and object URLs (blob:) only, media from worfy-image: only', async () => {
    const { readFileSync } = await import('node:fs')
    const html = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'renderer', 'index.html'), 'utf8')
    const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? ''
    // blob:: the thumbnails of images attached in the input field, object URLs of their bytes (worfy-polish ticket 223).
    expect(csp.split('; ')).toContain("img-src 'self' worfy-image: blob:")
    expect(csp).not.toMatch(/img-src[^;]*(data:|https?:)/)
    // A clip of the Evidence matrix (worfy-evidence ticket 12): without media-src a <video> loads nothing.
    expect(csp.split('; ')).toContain('media-src worfy-image:')
  })
})

describe('the copy of a picture a tile asks for (worfy-polish ticket 227)', () => {
  /** The first bytes of a PNG of `width` × `height`: the signature and the IHDR chunk, the rest of it zeros. */
  const pngOf = (width: number, height: number): Uint8Array => {
    const bytes = Buffer.alloc(64)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    bytes.writeUInt32BE(13, 8)
    bytes.write('IHDR', 12, 'latin1')
    bytes.writeUInt32BE(width, 16)
    bytes.writeUInt32BE(height, 20)
    return new Uint8Array(bytes)
  }
  /** A scaled picture of `pixels` (4 bytes each, alpha last) that answers its encodings by name. */
  const scaled = (pixels: number[], empty = false) => ({
    toBitmap: () => Buffer.from(pixels),
    toJPEG: (quality: number) => Buffer.from(`jpeg:${quality}`),
    toPNG: () => Buffer.from('png'),
    isEmpty: () => empty,
  })
  const OPAQUE = [10, 20, 30, 255, 40, 50, 60, 255]

  it('reads the width and height of a PNG from its header, and nothing from other bytes', () => {
    expect(pngSize(pngOf(1600, 1000))).toEqual({ width: 1600, height: 1000 })
    expect(pngSize(new Uint8Array(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.alloc(40)])))).toBeNull()
    expect(pngSize(pngOf(1600, 1000).subarray(0, 20))).toBeNull()
    expect(pngSize(pngOf(0, 1000))).toBeNull()
  })

  it('encodes a copy as a JPEG of RENDITION_JPEG_QUALITY, and as a PNG when a pixel is not opaque', () => {
    expect(RENDITION_JPEG_QUALITY).toBe(80)
    const jpeg = encodeRendition(scaled(OPAQUE))
    expect([Buffer.from(jpeg.bytes).toString(), jpeg.type]).toEqual(['jpeg:80', 'image/jpeg'])
    const png = encodeRendition(scaled([...OPAQUE, 0, 0, 0, 254]))
    expect([Buffer.from(png.bytes).toString(), png.type]).toEqual(['png', 'image/png'])
  })

  describe('on macOS, QuickLook outside main (thumbnailResizer)', () => {
    let temp: string
    beforeEach(() => {
      temp = join(scratch, 'temp')
      mkdirSync(temp)
    })

    const system = (thumbnail: Parameters<typeof thumbnailResizer>[0]['thumbnail']) => {
      const fallback = vi.fn((_bytes: Uint8Array, width: number) => ({ bytes: new Uint8Array(Buffer.from(`main:${width}`)), type: 'image/png' }))
      return { fallback, resize: thumbnailResizer({ thumbnail, temp: () => temp, fallback }) }
    }

    it('gives QuickLook a private copy of the bytes read, never the store’s path, in the picture’s proportions, and removes it', async () => {
      const picture = pngOf(1600, 1000)
      const asked: { path: string; size: unknown; bytes: Buffer; mode: number }[] = []
      const { fallback, resize } = system(async (path, size) => {
        asked.push({ path, size, bytes: readFileSync(path), mode: statSync(path).mode & 0o777 })
        return scaled(OPAQUE)
      })
      const copy = await resize(picture, 480)
      expect(copy).toEqual({ bytes: Buffer.from('jpeg:80'), type: 'image/jpeg' })
      expect(asked).toHaveLength(1)
      expect(asked[0]!.size).toEqual({ width: 480, height: 300 })
      expect(asked[0]!.bytes).toEqual(Buffer.from(picture))
      expect(dirname(dirname(asked[0]!.path))).toBe(temp)
      if (process.platform !== 'win32') expect(asked[0]!.mode).toBe(0o600)
      expect(readdirSync(temp)).toEqual([])
      expect(fallback).not.toHaveBeenCalled()
    })

    it('makes no copy of a PNG no wider than the width, and leaves any other picture to the resizer in main', async () => {
      const thumbnail = vi.fn(async () => scaled(OPAQUE))
      const { fallback, resize } = system(thumbnail)
      expect(await resize(pngOf(480, 2000), 480)).toBeNull()
      const jpeg = new Uint8Array(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.alloc(40)]))
      expect(Buffer.from((await resize(jpeg, 480))!.bytes).toString()).toBe('main:480')
      expect(thumbnail).not.toHaveBeenCalled()
      expect(fallback).toHaveBeenCalledTimes(1)
    })

    it('falls back to the resizer in main when QuickLook fails or gives an empty picture, and leaves no file behind', async () => {
      for (const thumbnail of [() => Promise.reject(new Error('unable to retrieve thumbnail')), async () => scaled(OPAQUE, true)]) {
        const { fallback, resize } = system(thumbnail)
        expect(Buffer.from((await resize(pngOf(1600, 1000), 480))!.bytes).toString()).toBe('main:480')
        expect(fallback).toHaveBeenCalledTimes(1)
        expect(readdirSync(temp)).toEqual([])
      }
    })

    it('serves the copy an asynchronous resizer makes, with the type it gives', async () => {
      const { resize } = system(async () => scaled(OPAQUE))
      writeFileSync(join(images, NAME), Buffer.concat([Buffer.from(pngOf(1600, 1000)), Buffer.alloc(100)]))
      const tiles = createImageHandler(locate, { resize })
      const response = await tiles({ url: `${url(NAME)}?width=480`, method: 'GET' })
      expect([response.status, response.headers.get('Content-Type'), Buffer.from(await response.arrayBuffer()).toString()]).toEqual([200, 'image/jpeg', 'jpeg:80'])
    })
  })
})

describe('copies made outside main on every system (worfy-polish ticket 228)', () => {
  /** The first bytes of a PNG of `width` × `height`, as above. */
  const pngOf = (width: number, height: number): Uint8Array => {
    const bytes = Buffer.alloc(64)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    bytes.writeUInt32BE(13, 8)
    bytes.write('IHDR', 12, 'latin1')
    bytes.writeUInt32BE(width, 16)
    bytes.writeUInt32BE(height, 20)
    return new Uint8Array(bytes)
  }
  const JPEG = new Uint8Array(Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.alloc(40)]))
  const scaled = (empty = false) => ({
    toBitmap: () => Buffer.from([1, 2, 3, 255]),
    toJPEG: () => Buffer.from('quicklook'),
    toPNG: () => Buffer.from('png'),
    isEmpty: () => empty,
  })
  let temp: string
  beforeEach(() => {
    temp = join(scratch, 'temp')
    mkdirSync(temp)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** The parts of pictureResizerFor, each counted: the hidden renderer answers `answer`, main and QuickLook by name. */
  const parts = (answer: Parameters<typeof pictureResizerFor>[1]['offMain'] = async (_bytes, width) => ({ bytes: new Uint8Array(Buffer.from(`renderer:${width}`)), type: 'image/jpeg' })) => {
    const offMain = vi.fn(answer)
    const inMain = vi.fn((_bytes: Uint8Array, width: number) => ({ bytes: new Uint8Array(Buffer.from(`main:${width}`)), type: 'image/png' }))
    const thumbnail = vi.fn(async () => scaled())
    return { offMain, inMain, thumbnail, temp: () => temp }
  }
  const text = (copy: { bytes: Uint8Array } | null) => (copy === null ? null : Buffer.from(copy.bytes).toString())

  it('on Windows and Linux every picture goes to the hidden renderer, on macOS a PNG to QuickLook and any other to the hidden renderer; main resizes none', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      const system = parts()
      const resize = pictureResizerFor(platform, system)
      expect([text(await resize(pngOf(1600, 1000), 480)), text(await resize(JPEG, 480))], platform).toEqual(['renderer:480', 'renderer:480'])
      expect(system.offMain).toHaveBeenCalledTimes(2)
      expect(system.inMain).not.toHaveBeenCalled()
      expect(system.thumbnail).not.toHaveBeenCalled()
    }
    const mac = parts()
    const resize = pictureResizerFor('darwin', mac)
    expect([text(await resize(pngOf(1600, 1000), 480)), text(await resize(JPEG, 480))]).toEqual(['quicklook', 'renderer:480'])
    expect(mac.thumbnail).toHaveBeenCalledTimes(1)
    expect(mac.offMain).toHaveBeenCalledTimes(1)
    expect(mac.inMain).not.toHaveBeenCalled()
  })

  it('serves the picture itself when the hidden renderer finds it no wider, without asking main', async () => {
    const system = parts(async () => null)
    expect(await pictureResizerFor('win32', system)(JPEG, 480)).toBeNull()
    expect(system.inMain).not.toHaveBeenCalled()
  })

  describe('for a grid of a phone, never in main (offMainOnlyResizer, worfy-mobile ticket 27)', () => {
    /** The parts, and `ready`: resolves when the test lets the hidden renderer be ready. */
    const grid = (answer?: Parameters<typeof parts>[0]) => {
      let letReady = (): void => undefined
      const promise = new Promise<void>((resolve) => (letReady = resolve))
      return { ...parts(answer), ready: vi.fn(() => promise), letReady: () => letReady() }
    }

    it('waits for the hidden renderer to be ready, and gives it no job before; a PNG on macOS goes to QuickLook without that wait', async () => {
      const system = grid()
      const asked = offMainOnlyResizer('win32', system)(pngOf(1600, 1000), 600)
      await new Promise((resolve) => setImmediate(resolve))
      expect(system.offMain).not.toHaveBeenCalled()
      system.letReady()
      expect(text(await asked)).toBe('renderer:600')

      const mac = grid()
      expect(text(await offMainOnlyResizer('darwin', mac)(pngOf(1600, 1000), 600))).toBe('quicklook')
      expect(mac.ready).not.toHaveBeenCalled()
      mac.letReady()
      expect(text(await offMainOnlyResizer('darwin', mac)(JPEG, 600))).toBe('renderer:600')
    })

    it('a picture the hidden renderer cannot read, or a renderer that is not there, is a rejection: main makes no copy', async () => {
      for (const error of [new Error('The source image could not be decoded.'), new CopyNotReady('the renderer of the copies did not get ready')]) {
        const system = grid(() => Promise.reject(error))
        system.letReady()
        await expect(offMainOnlyResizer('linux', system)(JPEG, 600)).rejects.toBe(error)
        expect(system.inMain).not.toHaveBeenCalled()
      }
    })

    it('a copy larger than its picture is no copy: the picture is served itself', async () => {
      const system = grid(() => Promise.reject(new CopyLarger('41 bytes for a picture of 40')))
      system.letReady()
      expect(await offMainOnlyResizer('win32', system)(JPEG, 600)).toBeNull()
    })

    it('a copy whose renderer is gone is tried once more, alone: the picture that ends it twice has no copy, the others at its side have theirs', async () => {
      const killer = new Uint8Array([0, 0, 0])
      /** The copies under way in the stand-in: the killer ends them all, as its renderer's end does. */
      let under: ((error: Error) => void)[] = []
      const system = grid((bytes, width) =>
        new Promise((resolve, reject) => {
          under.push(reject)
          setImmediate(() => {
            if (bytes === killer) {
              for (const each of under) each(new CopyRendererGone('the renderer of the copies is gone'))
              under = []
            } else if (under.includes(reject)) {
              under = under.filter((each) => each !== reject)
              resolve({ bytes: new Uint8Array(Buffer.from(`renderer:${width}`)), type: 'image/jpeg' })
            }
          })
        }),
      )
      system.letReady()
      const resize = offMainOnlyResizer('win32', system)
      const copies = await Promise.allSettled([killer, JPEG, pngOf(1600, 1000), JPEG].map((bytes) => resize(bytes, 600)))
      expect(copies.map((copy) => (copy.status === 'fulfilled' ? text(copy.value) : copy.reason))).toEqual([expect.any(CopyRendererGone), 'renderer:600', 'renderer:600', 'renderer:600'])
      expect(system.offMain).toHaveBeenCalledTimes(8)
      // Each try waited for a renderer that is ready.
      expect(system.ready).toHaveBeenCalledTimes(8)
      expect(system.inMain).not.toHaveBeenCalled()
      // A picture that ended it is no reason to refuse the next one.
      expect(text(await resize(JPEG, 600))).toBe('renderer:600')
    })

    it('a hidden renderer that does not answer within PICTURE_COPY_TIME_LIMIT_MS is not waited for: the copy rejects, and the job is told to stop', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let signal: AbortSignal | undefined
      const system = grid((_bytes, _width, given) => {
        signal = given
        return new Promise(() => undefined)
      })
      system.letReady()
      let ended: unknown
      void Promise.resolve(offMainOnlyResizer('win32', system)(JPEG, 600)).catch((error: unknown) => (ended = error))
      await vi.advanceTimersByTimeAsync(PICTURE_COPY_TIME_LIMIT_MS - 1)
      expect([ended, signal?.aborted]).toEqual([undefined, false])
      await vi.advanceTimersByTimeAsync(1)
      expect(ended).toBeInstanceOf(CopyTimeout)
      expect(signal?.aborted).toBe(true)
      expect(system.offMain).toHaveBeenCalledTimes(1)
    })

    it('the picture is read from the file that was checked: another file put in its place before the read is missing', async () => {
      const file = join(images, NAME)
      const picture = Buffer.from(pngOf(1600, 1000))
      writeFileSync(file, picture)
      expect(await readImageFile(store, NAME)).toEqual({ bytes: new Uint8Array(picture), mtimeMs: expect.closeTo(statSync(file).mtimeMs, 0) })
      const other = join(outside, 'other.png')
      writeFileSync(other, Buffer.from(pngOf(1600, 1000)))
      const swapped = await readImageFile(store, NAME, {
        open: async (path) => {
          renameSync(other, file)
          return open(path, 'r')
        },
      })
      expect(swapped).toBe('missing')
    })
  })

  it('falls back to main when the hidden renderer fails or gives an empty copy', async () => {
    for (const answer of [() => Promise.reject(new Error('The source image could not be decoded.')), async () => ({ bytes: new Uint8Array(), type: 'image/jpeg' })]) {
      const system = parts(answer)
      expect(text(await pictureResizerFor('linux', system)(JPEG, 480))).toBe('main:480')
      expect(system.inMain).toHaveBeenCalledTimes(1)
    }
  })

  it('falls back to main when the hidden renderer does not answer within PICTURE_COPY_TIME_LIMIT_MS, and tells it to stop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let signal: AbortSignal | undefined
    const system = parts((_bytes, _width, given) => {
      signal = given
      return new Promise(() => undefined)
    })
    let copy: string | null | undefined
    const asked = pictureResizerFor('win32', system)(JPEG, 480)
    void Promise.resolve(asked).then((made) => (copy = text(made)))
    await vi.advanceTimersByTimeAsync(PICTURE_COPY_TIME_LIMIT_MS - 1)
    expect(copy).toBeUndefined()
    expect(signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(copy).toBe('main:480')
    expect(signal?.aborted).toBe(true)
    // A limit a tile waits for at most: a few seconds, not more.
    expect(PICTURE_COPY_TIME_LIMIT_MS).toBeGreaterThan(0)
    expect(PICTURE_COPY_TIME_LIMIT_MS).toBeLessThanOrEqual(5000)
  })

  it('makes the copy in main at once, without the wait, while the hidden renderer is not ready, and tells who made each copy and why', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const told: [string, string | undefined][] = []
    const report = (outcome: string, detail?: string) => void told.push([outcome, detail])
    const notReady = parts(() => Promise.reject(new CopyNotReady('the renderer of the copies is not ready yet')))
    let copy: string | null | undefined
    void Promise.resolve(pictureResizerFor('win32', { ...notReady, report })(JPEG, 480)).then((made) => (copy = text(made)))
    // No timer has run: the answer came without waiting for PICTURE_COPY_TIME_LIMIT_MS.
    await vi.advanceTimersByTimeAsync(0)
    expect(copy).toBe('main:480')
    for (const [answer, platform] of [
      [async () => ({ bytes: new Uint8Array(Buffer.from('renderer')), type: 'image/jpeg' }), 'linux'],
      [async () => null, 'linux'],
      [() => Promise.reject(new Error('The source image could not be decoded.')), 'win32'],
      [async () => ({ bytes: new Uint8Array(), type: 'image/jpeg' }), 'linux'],
      [() => new Promise<never>(() => undefined), 'linux'],
    ] as const) {
      const made = pictureResizerFor(platform, { ...parts(answer), report })(JPEG, 480)
      await vi.advanceTimersByTimeAsync(PICTURE_COPY_TIME_LIMIT_MS)
      await made
    }
    expect(told.map(([outcome]) => outcome)).toEqual(['not-ready', 'off-main', 'off-main', 'error', 'empty', 'timeout'])
    expect(told[0]![1]).toBe('the renderer of the copies is not ready yet')
  })

  it('writes one log line per reason main made a copy, at most one each COPY_FALLBACK_LOG_INTERVAL_MS', () => {
    let now = 1_000_000
    const lines: string[] = []
    const outcomes = copyOutcomes({ now: () => now, warn: (line) => void lines.push(line) })
    outcomes.report('off-main')
    outcomes.report('not-ready', 'not ready yet')
    outcomes.report('not-ready')
    outcomes.report('timeout')
    now += COPY_FALLBACK_LOG_INTERVAL_MS - 1
    outcomes.report('not-ready')
    expect(lines).toEqual(['[picture-copies] a copy made in main: not-ready (not ready yet); 1 so far', '[picture-copies] a copy made in main: timeout; 1 so far'])
    now += 1
    outcomes.report('not-ready')
    expect(lines.at(-1)).toBe('[picture-copies] a copy made in main: not-ready; 4 so far')
    expect(lines).toHaveLength(3)
    expect(outcomes.counts()).toEqual({ 'off-main': 1, 'not-ready': 4, timeout: 1, error: 0, empty: 0 })
    expect(COPY_FALLBACK_LOG_INTERVAL_MS).toBe(60_000)
  })

  it('gives QuickLook on macOS the same time limit: past it the copy is made without it, and no file is left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const system = parts()
    let asked!: () => void
    const called = new Promise<void>((resolve) => (asked = resolve))
    system.thumbnail.mockImplementation(() => {
      asked()
      return new Promise(() => undefined)
    })
    let copy: string | null | undefined
    const made = Promise.resolve(pictureResizerFor('darwin', system)(pngOf(1600, 1000), 480)).then((each) => (copy = text(each)))
    await called
    await vi.advanceTimersByTimeAsync(PICTURE_COPY_TIME_LIMIT_MS)
    vi.useRealTimers()
    await made
    expect(copy).toBe('renderer:480')
    expect(readdirSync(temp)).toEqual([])
  })

  it('gives the hidden renderer the bytes read from the checked descriptor only: no path, and nothing of a symlink put at the path', async () => {
    const system = parts()
    const picture = Buffer.concat([Buffer.from(pngOf(1600, 1000)), Buffer.alloc(100, 7)])
    writeFileSync(join(images, NAME), picture)
    const tiles = createImageHandler(locate, { resize: pictureResizerFor('linux', system) })
    const response = await tiles({ url: `${url(NAME)}?width=480`, method: 'GET' })
    expect([response.status, response.headers.get('Content-Type'), Buffer.from(await response.arrayBuffer()).toString()]).toEqual([200, 'image/jpeg', 'renderer:480'])
    const [bytes, width, signal] = system.offMain.mock.calls[0]!
    expect([Buffer.from(bytes), width, signal]).toEqual([picture, 480, expect.any(AbortSignal)])
    expect(system.offMain.mock.calls[0]!.some((each) => typeof each === 'string')).toBe(false)

    // Just before the handler opens the file, a symlink to a file outside the store takes its place.
    const file = join(images, NAME)
    const swapping = createImageHandler(locate, {
      resize: pictureResizerFor('linux', system),
      open: async (path) => {
        renameSync(file, `${file}.old`)
        symlinkSync(join(outside, 'secret.png'), file)
        return open(path, 'r')
      },
    })
    const refused = await swapping({ url: `${url(NAME)}?width=480`, method: 'GET' })
    unlinkSync(file)
    renameSync(`${file}.old`, file)
    expect(refused.status).toBe(404)
    expect(system.offMain).toHaveBeenCalledTimes(1)
  })
})

describe('the protocol in the watchdog of the main thread (worfy-polish ticket 229)', () => {
  it('a block inside the installed handler, after an await, is written as `protocol:images`, not `unknown`', async () => {
    let now = 0
    let cpu = 0
    const written: Block[] = []
    const dog = startWatchdog({
      write: (block) => void written.push(block),
      clock: () => now,
      wallNow: () => now,
      cpuTime: () => cpu,
      histogram: { max: 0, reset: () => undefined, enable: () => true, disable: () => true },
      schedule: () => () => undefined,
    })
    try {
      installImageProtocol(async (name) => {
        await Promise.resolve()
        // A cold resize of a large picture holds the thread here.
        now += 260
        cpu += 260
        return locate(name)
      })
      expect(electron.handled.at(-1)).toBe(IMAGE_SCHEME)
      const response = await electron.handlers.at(-1)!({ url: url(NAME), method: 'GET' })
      expect(response.status).toBe(200)
      dog.tick()
      expect(written.map(({ label, ms }) => ({ label, ms }))).toEqual([{ label: IMAGE_PROTOCOL_LABEL, ms: 260 }])
      expect(IMAGE_PROTOCOL_LABEL).toBe('protocol:images')
    } finally {
      dog.stop()
    }
  })
})
